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
