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
  const old = async () => { await legacy(); return {state:'legacy'}; };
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
  return issueDocument({enabled:true, site, group, ownCase:true, envelope, wait, clock, legacy:old,
    async submit(body) {
      const response=await fetcher(endpoint+'document',{method:'POST',headers:{...headers,'content-type':'application/json'},
        body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15_000)});
      const value=await response.json();
      if (value?.contract!=='f5-command-fake-v1') return null;
      const bound=value.operationId===envelope.operationId;
      const early=[400,401,403,404].includes(response.status) && value.operationId===undefined;
      if (value.state==='hold' && value.preAdmissionRefused===true &&
          (early || bound && [423,503].includes(response.status))) return {preAdmissionRefused:true};
      return bound ? value : null;
    },
    async readStatus(id,remaining) {
      return parse(await fetcher(endpoint+'operations/'+encodeURIComponent(id),
        {method:'GET',headers,signal:AbortSignal.timeout(Math.min(5_000,remaining))}));
    }});
}
