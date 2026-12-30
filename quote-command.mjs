const pending = new Set(['accepted', 'validated', 'domain_committed', 'effects_pending', 'hold', 'unknown']);

function documentSite(site, group) {
  return site === 'main' ? group === 'main' :
    ['site_2','site_3'].includes(site) && typeof group === 'string' &&
    group !== 'main' && /^[a-z][a-z0-9_-]{0,31}$/.test(group);
}

export async function issueDocument({enabled, site, group = site, ownCase, envelope, submit, readStatus,
  legacy, wait, clock = Date.now}) {
  if (!enabled || !documentSite(site,group) || ownCase !== true) return legacy(envelope);
  const {operationId} = envelope;
  const deadline = clock() + 60_000;
  let result;
  try { result = await submit(envelope); } catch {}
  // Only the adapter's explicit proof of pre-admission refusal permits a legacy send.
  if (result?.preAdmissionRefused === true) return legacy(envelope);
  while (clock() < deadline) {
    if (envelope.payload?.operation==='quote' && result?.operationId === operationId && result.state==='legacy' && result.reason==='gas_fallback') return {state:'pending',operationId};
    if (result?.operationId === operationId && result.state === 'completed') return {state:'completed'};
    if (result?.operationId === operationId && pending.has(result.state) && result.reason === 'manual_required') break;
    const remaining = deadline - clock();
    if (remaining <= 0) break;
    await wait(Math.min(1_000, remaining));
    if (clock() >= deadline) break;
    try { result = await readStatus(operationId, deadline - clock()); } catch { result = undefined; }
  }
  return {state:'pending', operationId};
}

export async function submitSavedDocument({operation,saved,payload,legacy,session,baseUrl,site='main',group=site,fetcher,makeId,
  wait = ms => new Promise(resolve => setTimeout(resolve,ms)), clock = Date.now}) {
  const old = async () => { const sent=await legacy(); return operation==='quote' ? {state:'legacy',sent:sent===true} : {state:'legacy'}; };
  const reference = operation==='quote' && Number.isSafeInteger(saved.version) && saved.version>0 ?
    {case_id:payload.case_id,doc_type:payload.doc_type,version:saved.version} :
    operation==='receipt' && typeof saved.receipt_id==='string' && saved.receipt_id ?
      {case_id:payload.case_id,receipt_id:saved.receipt_id} : null;
  if (!reference || typeof baseUrl!=='string' || !/^https:\/\/[^/]+$/.test(baseUrl)) return old();
  const input = {...payload,email:payload.email ?? '',cc_emails:payload.cc_emails ?? []};
  // Never put a browser session or an original case number into the sealed body.
  delete input.sessionToken;
  delete input.orig_case_id;
  delete input.original_case_id;
  const envelope={operationId:makeId(),clientRequestId:makeId(),payload:{
    operation,reference,email:input.email,cc_emails:input.cc_emails,input}};
  const headers={authorization:'Bearer '+session.token,'x-command-contract':'f5-command-fake-v1'};
  const endpoint=baseUrl+'/interface/f5/command/';
  const parse=async response=>{
    const value=await response.json();
    if (value?.contract!=='f5-command-fake-v1'||value.operationId!==envelope.operationId) return null;
    return value;
  };
  let receiptProcessing = false;
  const result = await issueDocument({enabled:true, site, group, ownCase:true, envelope, wait, clock, legacy:old,
    async submit(body) {
      const response=await fetcher(endpoint+'document',{method:'POST',headers:{...headers,'content-type':'application/json'},
        body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(25_000)});
      const value=await response.json();
      if (value?.contract!=='f5-command-fake-v1') return null;
      const bound=value.operationId===envelope.operationId;
      if (operation==='quote' && bound && value.state==='hold' && value.preAdmissionRefused===true &&
          [423,503].includes(response.status) && typeof value.quoteFallbackProof==='string' &&
          /^[A-Za-z0-9_-]{40,2048}$/.test(value.quoteFallbackProof)) {
        try { sessionStorage.setItem('quote:last-fallback',JSON.stringify({id:envelope.operationId,
          proof:value.quoteFallbackProof,until:clock()+900000})); } catch {}
      }
      const early=[400,401,403,404].includes(response.status) && value.operationId===undefined;
      if (value.state==='hold' && value.preAdmissionRefused===true &&
          (early || bound && [423,503].includes(response.status))) return {preAdmissionRefused:true};
      return bound && (operation!=='quote' || value.preAdmissionRefused!==true) ? value : null;
    },
    async readStatus(id,remaining) {
      // A previous successful GET is no longer evidence if the last read fails.
      receiptProcessing = false;
      const timeout = Math.min(5_000,remaining);
      const until = operation === 'receipt' ? clock() + timeout : 0;
      const signal = AbortSignal.timeout(timeout);
      const response = await fetcher(endpoint+'operations/'+encodeURIComponent(id),
        {method:'GET',headers:operation==='quote'?quoteStatusHeaders(id,headers,clock):headers,signal});
      const value = await parse(response);
      receiptProcessing = operation === 'receipt' && response.status === 200 &&
        value?.state === 'effects_pending' && value.reason === 'receipt_processing' &&
        Object.keys(value).sort().join(',') === 'contract,operationId,reason,state' &&
        !signal.aborted && clock() < until;
      return value;
    }});
  return result.state === 'pending' && receiptProcessing ? {...result,receiptProcessing:true} : result;
}

// Company quotes branch before GAS saves a version. A lost POST reply may
// already have committed. A refusal answers one copy of the POST only.
// Keep one number per case and document type until its fate is known, across
// reloads and logins. The number is resent, never replaced. Store no address or case.
const f4Cases = /^(?:HM-|YA-C|CP-|CPD-|CPM-|HC-|EC-|RM-)[A-Za-z0-9-]{1,100}$/;
const f4Uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const f4Active = new Map();
const f4QuoteReleaseMs = 600_000;

export async function submitF4Document({operation,payload,flags,session,baseUrl,site,group,storage,openStorage=storage,
  fetcher=globalThis.fetch,makeId=()=>crypto.randomUUID(),onAccepted=()=>{},
  wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),clock=Date.now}) {
  if (operation!=='quote' || payload?.form_type!=='quote' || !f4Cases.test(payload.case_id || '') ||
      !['見積書','診断見積書'].includes(payload.doc_type) ||
      ['contract_id','contract_ids','issue_as_staff_id','version','async_version'].some(k=>Object.hasOwn(payload,k)) ||
      !['site_2','site_3','site_4'].includes(site) || group==='main' || !/^[a-z][a-z0-9_-]{0,31}$/.test(group || '') ||
      !session?.token || session.role!=='member' || session.isAdmin===true || session.groupAdmin===true ||
      session.groupId!==group || !/^\d{4}$/.test(session.staffId || '') || payload.staff_id!==session.staffId ||
      typeof baseUrl!=='string' || !/^https:\/\/[^/?#]+$/.test(baseUrl) || !storage) return {state:'invalid'};
  const input = {...payload,email:payload.email ?? '',cc_emails:payload.cc_emails ?? []};
  delete input.sessionToken;
  delete input.orig_case_id;
  delete input.original_case_id;
  delete input.doc_f4_fallback_permit;
  delete input.doc_f4_operation_id;
  const reference = {case_id:input.case_id,doc_type:input.doc_type};
  const selection = {operation,reference,email:input.email,cc_emails:input.cc_emails,input};
  const sha = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');
  const owner = [site,group,session.staffId], fingerprint = await sha([...owner,selection]);
  const key = 'ecopita_doc_f4:quote:' + fingerprint;
  const slot = 'ecopita_doc_f4:quote:open:' + await sha([...owner,reference]);
  const active = f4Active.get(slot);
  if (active) return active.fingerprint===fingerprint ? active.request : {state:'retry'};
  const read = (store,name) => { try { return JSON.parse(store?.getItem(name) || 'null'); } catch { return null; } };
  const write = (store,name,value) => {
    try { store.setItem(name,JSON.stringify(value)); return store.getItem(name)===JSON.stringify(value); } catch { return false; }
  };
  const valid = value => f4Uuid.test(value?.operationId || '') && f4Uuid.test(value?.clientRequestId || '');
  const request = (async () => {
    const enabled = flags?.quote===true, done = read(storage,key);
    let accepted = valid(done) && done.accepted===true;
    const earlier = accepted ? null : [read(openStorage,slot),read(storage,slot)].find(valid);
    // Only a case without an open number may take the old route after U is lowered.
    if (!enabled && !accepted && !earlier) return {state:'legacy'};
    const {operationId,clientRequestId} = accepted ? done : earlier || {operationId:makeId(),clientRequestId:makeId()};
    const before = Array.isArray(earlier?.inputs) ? earlier.inputs : [];
    const only = !earlier || before.length>0 && before.every(value=>value===fingerprint);
    // The last time a copy was sent. Any copy may still be on its way for a while after it.
    const at = Number.isFinite(earlier?.at) && earlier.at <= clock() ? earlier.at : clock();
    const drop = () => {
      for (const store of [openStorage,storage]) {
        try { if (read(store,slot)?.operationId===operationId) store.removeItem(slot); } catch {}
      }
    };
    const settle = () => {
      if (accepted) return;
      accepted = true;
      // Keep the number visible across tabs until completion.
      write(storage,key,{operationId,clientRequestId,accepted});
      onAccepted();
    };
    if (accepted) onAccepted();
    const headers={authorization:'Bearer '+session.token,'x-command-contract':'f5-command-fake-v1'};
    const endpoint=baseUrl+'/interface/f5/command/';
    const deadline=clock()+60_000;
    const parse=async response=>{
      const value=await response.json();
      return value?.contract==='f5-command-fake-v1' && value.operationId===operationId ? value : null;
    };
    const status = async () => {
      const response=await fetcher(endpoint+'operations/'+encodeURIComponent(operationId),
        {method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(5000,deadline-clock())))});
      const reply=[200,423].includes(response.status)?await parse(response):null;
      return response.status===200 || (reply?.state==='hold' && reply.reason==='manual_required') ? reply : null;
    };
    const stopped = value => value?.reason==='manual_required' || value?.state==='manual';
    const known = value => stopped(value) ||
      ['accepted','validated','domain_committed','effects_pending','completed'].includes(value?.state);
    // The number is taken, but not certainly by this input. excluded: this input was never sent with it.
    const other = (value,excluded) => {
      if (stopped(value)) return halted();
      drop();
      return {state:'earlier',operationId,excluded,stopped:false};
    };
    const keep = value => write(openStorage,slot,value) || write(storage,slot,value);
    // Stopped after acceptance: the mail may already be out, and no worker resumes it.
    // The number stays until a person says OK.
    const keepStopped = () => {
      const open = [read(openStorage,slot),read(storage,slot)].find(valid);
      if (!open) keep({operationId,clientRequestId,inputs:[fingerprint],at});
    };
    const halted = () => {
      keepStopped();
      return {state:'earlier',operationId,stopped:true,release:ok => {
        if (ok!==true) return;
        drop();
        try { if (read(storage,key)?.operationId===operationId) storage.removeItem(key); } catch {}
      }};
    };
    // Still unknown long after the last copy was sent. Only a person who checked the documents may give
    // this number up. Otherwise the next press sends the same number again.
    const unknown = () => ({state:'pending',operationId,accepted});
    const asking = () => ({...unknown(),release:ok => {
      if (ok===true) drop();
      else keep({operationId,clientRequestId,inputs:before,at,resend:true});
    }});
    const resumed=accepted;
    let state=null, found=false;
    if (earlier) {
      state=await status().catch(()=>null);
      found=known(state);
      if (found && !only) return other(state,!before.includes(fingerprint));
    }
    if (!accepted && !found) {
      if (earlier && clock()-at>=f4QuoteReleaseMs && (!enabled || earlier.resend!==true)) return asking();
      if (!enabled) return unknown();
      // Never POST if a reload could issue a fresh operation instead of this one.
      if (!keep({operationId,clientRequestId,inputs:[...new Set([...before,fingerprint])],at:clock()})) return {state:'invalid'};
      state=null;
      try {
        const response=await fetcher(endpoint+'document',{method:'POST',headers:{...headers,'content-type':'application/json'},
          body:JSON.stringify({operationId,clientRequestId,payload:selection}),redirect:'error',signal:AbortSignal.timeout(Math.max(1,deadline-clock()-4000))});
        state=await parse(response);
        // A bound, explicit refusal allows new input under the same number.
        // Even if a fallback flag is set, a direct quote never moves to GAS.
        if (state?.state==='hold') {
          const keys=Object.keys(state).sort().join(',');
          const retry=state.retryInput===true && (
            response.status===423 && state.admission==='not_dispatched' && keys==='admission,contract,operationId,retryInput,state' ||
            response.status===503 && keys==='contract,operationId,retryInput,state');
          const invalid=[403,422].includes(response.status) && keys==='contract,operationId,state';
          const refused=response.status===403 && keys==='contract,operationId,reason,state' &&
            ['assignment','quote_company'].includes(state.reason);
          if (refused) return {state:'refused',reason:state.reason};
          if (retry || invalid) return {state:retry?'retry':'invalid'};
        }
        // The database compared this exact input before it answered 200 or 202.
        if (![200,202].includes(response.status)) state=null;
        else if (known(state) && !stopped(state)) settle();
      } catch { state=null; }
    }
    for (let first=true;clock()<deadline;first=false) {
      if (!first || state===null) {
        if (!first || !accepted || !done) await wait(Math.min(1000,deadline-clock()));
        if (clock()>=deadline) break;
        state=await status().catch(()=>null);
      }
      if (!known(state)) { state=null; continue; }
      if (!accepted && !only) return other(state,false);
      if (stopped(state) && (resumed || found)) return halted();
      if (stopped(state)) { settle(); keepStopped(); return {state:'manual',operationId,accepted}; }
      settle();
      if (state.state==='completed') {
        drop();
        try { storage.removeItem(key); } catch {}
        return {state:'completed',operationId,...(found ? {earlier:true} : {})};
      }
    }
    return unknown();
  })();
  f4Active.set(slot,{fingerprint,request});
  try { return await request; }
  finally { f4Active.delete(slot); }
}

export function submitF4DocumentFromPage(operation,payload,onAccepted) {
  // The third company has no legacy DOCUMENT_COMMAND. Match the common
  // company endpoint to the page and session, never to a default site.
  const config=window.ECOPITA_ORDER_COMMAND || window.ECOPITA_FORM_READ_SITE;
  const group=window.ECOPITA_SITE?.group;
  const docs=window.ECOPITA_DOCUMENT_COMMAND;
  const read=window.ECOPITA_FORM_READ_SITE;
  if (!config || config.groupId!==group || docs && (docs.groupId!==group || docs.siteSlot!==config.siteSlot) ||
      read && (read.groupId!==group || read.siteSlot!==config.siteSlot || read.baseUrl!==config.baseUrl))
    return {state:'invalid'};
  let storage, openStorage;
  try { storage=window.sessionStorage; } catch {}
  try { openStorage=window.localStorage; } catch {}
  return submitF4Document({operation,payload,onAccepted,storage,...(openStorage ? {openStorage} : {}),flags:window.ECOPITA_DOCUMENT_F4,
    session:window.ECOPITA_SESSION,site:config.siteSlot,group,baseUrl:config.baseUrl});
}

// With Web Locks and writable storage, deduplicate across tabs. Otherwise guard this invocation.
// A lost reply is not authority to send again. No address, case or bearer in storage.
export async function finishSavedQuote({saved,payload,group,run,fetcher,gasUrl,show,
  storage,locks,cryptoApi=globalThis.crypto}) {
  const unknown='送信できたか確認できません。再発行せず送信状況を確認してください';
  const withMail=Boolean(payload.email);
  const resultText=state=>state==='sent'?'送信しました':state==='pdf'?'PDFを保存しました（メール送信なし）':
    withMail?unknown:'PDFの保存を確認できません。再発行せず書類の一覧を確認してください';
  show(withMail?'送信中':'PDFを保存中');
  try {
    if (!group || !payload.case_id || !payload.doc_type || !Number.isSafeInteger(saved.version) ||
        saved.version<1) throw Error();
    // Access to the properties themselves may throw in restricted contexts.
    try { if (storage===undefined) storage=globalThis.localStorage; } catch {}
    try { if (locks===undefined) locks=globalThis.navigator?.locks; } catch {}
    const encoder=new TextEncoder();
    let key;
    if (storage) {
      const bytes=encoder.encode(JSON.stringify([group,payload.case_id,payload.doc_type,saved.version]));
      const digest=await cryptoApi.subtle.digest('SHA-256',bytes);
      key='quote:v1:'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
    }
    let started=false;
    const route=async locked=>{
      // Even without a lock, respect any readable mark from an earlier visit.
      let prior=null;
      try { if (storage) prior=storage.getItem(key); } catch { storage=null; }
      if (prior!==null) { show(resultText(prior)); return prior==='sent'||prior==='pdf'; }
      // Prepare before pending. Reserve 5,536 bytes of 64 KiB for shared-auth and in-flight keepalives.
      const body=JSON.stringify({...payload,form_type:'quote_async',async_version:saved.version});
      const keepalive=encoder.encode(body).byteLength<=60_000;
      let marked=false;
      if (locked && storage) {
        try {
          storage.setItem(key,'pending');
          marked=storage.getItem(key)==='pending';
        } catch {}
      }
      const legacy=async()=>{
        if (started) return false;
        started=true;
        // A timer also works on browsers without AbortSignal.timeout.
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),60_000);
        try {
          const response=await fetcher(gasUrl,{method:'POST',body,keepalive,signal:controller.signal});
          if (!response.ok) return false;
          const data=await response.json();
          // Older system GAS also returned ok:true on PDF exceptions and quota failures.
          return data?.ok===true && (withMail?data.sent===true:data.pdfSaved===true);
        } finally { clearTimeout(timer); }
      };
      const reply=await run(legacy);
      const complete=reply?.state==='completed' ||
        reply?.state==='legacy' && reply.sent===true;
      const state=complete?(withMail?'sent':'pdf'):'unknown';
      if (marked) { try { storage.setItem(key,state); } catch {} }
      show(resultText(state));
      return complete;
    };
    if (key && locks) {
      let entered=false;
      try {
        return await locks.request(key,()=>{ entered=true; return route(true); });
      } catch (error) {
        // Only lock acquisition failure permits the unmarked path. Never repeat run().
        if (entered) throw error;
      }
    }
    return await route(false);
  } catch { show(resultText('unknown')); return false; }
}

export function quoteStatusHeaders(id,headers,clock=Date.now) {
  try {
    const last=JSON.parse(sessionStorage.getItem('quote:last-fallback'));
    if (last?.id===id && last.until>clock() && typeof last.proof==='string' &&
        /^[A-Za-z0-9_-]{40,2048}$/.test(last.proof)) return {...headers,'x-quote-fallback-proof':last.proof};
  } catch {}
  return headers;
}
