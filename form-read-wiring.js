(function (root) {
  'use strict';
  const site = root.ECOPITA_FORM_READ_SITE, f5 = root.SharedCloudCall;
  if (!site || !f5 || typeof site.siteSlot !== 'string' || !/^(?:main|site_[2-8])$/.test(site.siteSlot)) return;
  try { if (new URL(site.baseUrl).protocol !== 'https:') return; } catch (_) { return; }
  const page = root.location.pathname.split('/').pop();
  const operationForPage = { 'quote.html':'quote_lookup', 'reserve.html':'reserve_lookup', 'receipt.html':'receipt_lookup' };
  const orderOps = ['lookup','duplicate_guard_lookup','staff_lookup','staff_flags'];
  const allowed = new Set(['unsupported','material_stale','timeout','temporary_5xx','stage_off','cloud_refused','transport_failed']);
  const ids = new Map();
  const original = /(?:^|[^\p{L}\p{N}])(?:AC|AR|ES|AP|AT|GP|AG)\s*[-_]?\s*\d{4,}/iu;
  let previousToken, clearSession = () => ids.clear();
  function context() {
    const session = root.ECOPITA_SESSION;
    if (previousToken !== session?.token) {
      previousToken = session?.token;
      clearSession();
    }
    const expiry = Number(session?.expiresAt) || Date.parse(session?.expiresAt);
    if (!session?.token || !session.staffId || !(expiry > Date.now())) return null;
    return {token:session.token,actor:String(session.staffId),site:site.siteSlot,scope:'form',epoch:String(expiry),authVersion:1,conditionKey:page};
  }
  function unknownControl() { return Object.assign(Error('control_unknown'), {reason:'control_unknown'}); }
  const rejected = new Map();
  async function request(url, init, timing) {
    const target = new URL(url), operation = target.pathname.split('/').pop();
    if (target.origin !== new URL(site.baseUrl).origin || !init.signal || init.signal.aborted) throw unknownControl();
    const headers = new Headers(init.headers), id = headers.get('x-request-id');
    const token = context()?.token;
    if (headers.get('authorization') !== 'Bearer '+token || !id || ids.size >= 64) throw unknownControl();
    ids.set(id,operation);
    init.signal.addEventListener('abort',()=>{ ids.delete(id); rejected.delete(id); },{once:true});
    const latency = root.ECOPITA_SCREEN_LATENCY;
    const record = latency?.startCall?.(timing?.operation);
    if (timing) timing.path = 'fallback';
    const end = () => latency?.endCall?.(record);
    if (record) init.signal.addEventListener('abort', end, { once: true });
    try {
      const response=await root.fetch(url,init);
      if (response.status === 401 && !init.signal.aborted) rejected.set(id, token);
      return {status:response.status,ok:response.ok,async json(){
        try {
          const body=await response.json();
          if(body?.control&&(body.control.request_id!==id||body.control.site!==site.siteSlot||body.control.operation!==operation))throw unknownControl();
          return body;
        } finally { init.signal.removeEventListener('abort', end); end(); }
      }};
    } catch (error) { init.signal.removeEventListener('abort', end); end(); throw error; }
  }
  function control(ctx, evidence) {
    const id=evidence?.request_id;
    const operation=ids.get(id);
    if(!operation||evidence.site!==ctx.site||evidence.operation!==operation)return false;
    ids.delete(id);
    return true;
  }
  function fallbackPermit(ctx, _op, reason) {
    const current = context();
    const valid = !!current && current.token===ctx.token && current.actor===ctx.actor && current.epoch===ctx.epoch && allowed.has(reason);
    return {sessionCurrent:valid,controlCurrent:valid,compatibleValidator:valid};
  }
  let leaving = false;
  root.addEventListener?.('pageshow', event => { if (event.persisted) leaving = false; });
  function relogin() {
    if (leaving) return;
    // The shared reader also calls relogin for a body-only refusal. Only a live HTTP 401 counts.
    const token = root.ECOPITA_SESSION?.token;
    if (token && [...rejected.values()].includes(token)) {
      const key = 'ecopita_session';
      const storedToken = () => {
        const raw = root.localStorage.getItem(key);
        if (raw === null) return null;
        const saved = JSON.parse(raw)?.token;
        if (typeof saved !== 'string' || !saved.trim()) throw unknownControl();
        return saved;
      };
      try {
        if (storedToken() === token && storedToken() === token) {
          root.localStorage.removeItem(key);
          if (storedToken() === token) throw unknownControl();
        }
      } catch (_) {
        leaving = true;
        if (!root._ecopitaReloginShown) {
          root._ecopitaReloginShown = true;
          root.ECOPITA_RELOGIN();
        }
        return;
      }
    }
    leaving = true;
    const login=new URL('./login.html',root.location.href);
    login.searchParams.set('redirect',root.location.href);
    root.location.href=login.href;
  }
  const io={fetch:request,context,control,fallbackPermit,clearCache:()=>ids.clear(),relogin};
  const config={baseUrl:site.baseUrl,siteSlot:site.siteSlot,timeoutMs:site.timeoutMs};
  if(page==='index.html'||page===''){
    root.ECOPITA_ORDER_PRE_READ={enabled:Object.fromEntries(orderOps.map(op=>[op,op!=='staff_flags'&&site.enabled?.[op]===true])),config,io};
  }else if(operationForPage[page]&&root.S2FormRead){
    const enabled=operationForPage[page];
    root.ECOPITA_FORM_SESSION_READ={async read(operation,caseId,timing){
      if(operation!==enabled||site.enabled?.[operation]!==true||/^(?:CP|EC|HC)-00000000$/.test(String(caseId)))return null;
      if(operation==='quote_lookup'&&new URL(root.location.href).searchParams.has('report_id'))return null;
      let delegate=false;
      const start=context();
      const fetchRead = timing ? (url, init) => request(url, init, timing) : request;
      const one=root.S2FormRead.create({f5,config:{...config,enabled:{[operation]:true}},...io,fetch:fetchRead,
        gasCall(){delegate=true;throw Error('delegate_to_existing_page');},gasFetch:fetchRead,
        permitDto(dto,{caseId:expected}){return !original.test(JSON.stringify(dto))&&(!dto.case_id||dto.case_id===expected);}
      });
      try {return await one.read(operation,caseId);}
      catch(error){const current=context();if(delegate&&start&&current?.token===start.token&&current?.epoch===start.epoch)return null;throw error;}
    }};
  }
  root.addEventListener?.('storage',event=>{if(event.key==='ecopita_session')clearSession();});
})(window);
