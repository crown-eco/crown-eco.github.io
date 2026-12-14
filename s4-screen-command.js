'use strict';
(function (root) {
  const contract = 'f5-command-fake-v1';
  const basePath = '/interface/f5/command/';
  const inProgress = new Set(['accepted', 'validated', 'domain_committed', 'effects_pending']);
  const resumable = new Set(['report', 'expense', 'reservation']);
  const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  const wait = Object.freeze({ state: 'waiting' });
  const blocked = Object.freeze({ state: 'blocked' });
  const relogin = Object.freeze({ state: 'relogin' });
  const halted = new Set(['terminated','conflict','manual','rejected','legacy_completed','legacy_unknown']);
  const recordKey = (actor, operation) => `ecopita_s4_command_v1:${actor}:${operation}`;

  function mode(config, formSite, session, screen) {
    const requested = config?.[screen] || 'gas';
    if (requested === 'gas' || formSite && formSite.siteSlot !== 'main' || session?.groupId && session.groupId !== 'main') return 'gas';
    if (Array.isArray(config?.pilotStaff) && config.pilotStaff.length && session?.staffId &&
        !config.pilotStaff.map(String).includes(String(session.staffId))) return 'gas';
    if (requested !== 'cloud') return 'gas';
    return formSite?.siteSlot === 'main' ? 'cloud' : 'unavailable';
  }

  function hasPending(storage, session, operation, expenseGroup='main') {
    const group=operation==='expense' && typeof expenseGroup==='string' && expenseGroup!=='main' && /^[a-z][a-z0-9_]{0,31}$/.test(expenseGroup) ? expenseGroup : 'main';
    if (session?.groupId !== group || !/^\d{4}$/.test(String(session.staffId)) || !resumable.has(operation)) return false;
    const prefix = recordKey(group==='main' ? session.staffId : group+':'+session.staffId, operation);
    if (storage.getItem(prefix) !== null) return true;
    for (let i=0;i<storage.length;i++) {
      if (storage.key(i)?.startsWith(prefix+':')) return true;
    }
    return false;
  }

  function create({ baseUrl, getSession, storage, fetch, crypto, locks, expenseGroup = 'main', timeoutMs = 10_000 }) {
    const base = new URL(baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.origin + '/' !== base.href) throw Error('configuration');
    const running = new Set();
    const scope = operation => {
      const session = getSession();
      const group=operation==='expense' && typeof expenseGroup==='string' && expenseGroup!=='main' && /^[a-z][a-z0-9_]{0,31}$/.test(expenseGroup) ? expenseGroup : 'main';
      if (!resumable.has(operation) || session?.groupId !== group || !/^\d{4}$/.test(String(session.staffId)) || !session.token) return null;
      return { actor: String(session.staffId), token: session.token, key: recordKey(group==='main' ? session.staffId : group+':'+session.staffId, operation) };
    };
    const current = (operation, session) => {
      const actual = scope(operation);
      return actual?.actor === session.actor && actual.token === session.token;
    };
    const load = key => {
      const raw = storage.getItem(key);
      if (raw === null) return null;
      const entry = JSON.parse(raw);
      if (!entry || !uuid.test(entry.operationId) || !uuid.test(entry.clientRequestId) || !/^[0-9a-f]{64}$/.test(entry.digest) ||
          !['pending','accepted','legacy_started','duplicate_warning',...halted].includes(entry.phase)) throw Error('command_record');
      return entry;
    };
    const save = (key, entry) => storage.setItem(key, JSON.stringify(entry));
    async function digest(payload) {
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(payload)));
      return Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2, '0')).join('');
    }

    async function draft(session,identity) {
      const hash = await digest(identity);
      return {...session,legacyKey:session.key,key:session.key+':'+hash,hash};
    }
    function entryFor(session, migrate=false) {
      const selected = load(session.key);
      if (selected) return selected;
      const previous = load(session.legacyKey);
      if (previous?.digest !== session.hash) return null;
      if (migrate) {
        save(session.key,previous);
        storage.removeItem(session.legacyKey);
      }
      return previous;
    }
    function reportRecord(session, clientRequestId) {
      if (!uuid.test(clientRequestId ?? '')) return null;
      const legacy = load(session.legacyKey);
      if (legacy?.clientRequestId === clientRequestId) return {session:{...session,key:session.legacyKey},entry:legacy};
      // Older releases keyed drafts by content. Keep the original command ID
      // when a restored preview now contains different content for that token.
      for (let i=0;i<storage.length;i++) {
        const key=storage.key(i);
        if (!key?.startsWith(session.legacyKey+':')) continue;
        const entry=load(key);
        if (entry?.clientRequestId === clientRequestId) return {session:{...session,key},entry};
      }
      return null;
    }
    function commandInput(entry,payload) {
      if (!payload?.expenseSource) return payload;
      const stamp=new Date(entry.expenseStartedAt+9*3600_000).toISOString().slice(0,19).replace(/[^\d]/g,'');
      return {expenseSource:{...payload.expenseSource,anchor:[stamp,entry.clientRequestId,payload.expenseSource.caseId].join('|')}};
    }

    async function request(token, tail, body, reportStatusHeaders) {
      const control = new AbortController();
      let timer;
      try {
        const headers = { authorization: `Bearer ${token}`, 'x-command-contract': contract, ...reportStatusHeaders };
        if (body) headers['content-type'] = 'application/json';
        const result = (async () => {
          const reply = await fetch(base.origin + basePath + tail, { method: body ? 'POST' : 'GET', headers,
            ...(body ? { body: JSON.stringify(body) } : {}), credentials: 'omit', redirect: 'error', signal: control.signal });
          const data = await reply.json();
          return data?.contract === contract ? { status: reply.status, data } : null;
        })();
        const timeout = new Promise(resolve => { timer = setTimeout(() => { control.abort(); resolve(null); }, timeoutMs); });
        return await Promise.race([result, timeout]);
      } catch { return null; }
      finally { clearTimeout(timer); }
    }

    function interpret(operation, session, entry, reply, readOnly = false) {
      if (reply?.status === 401) return relogin;
      if (reply?.status === 403) return { state: 'denied' };
      if (!reply || reply.data.operationId !== entry.operationId) return wait;
      if (reply.status === 409) {
        if (readOnly) return wait;
        save(session.key, { ...entry, phase: 'conflict', retryAfterRead: false });
        return { state: 'conflict' };
      }
      const value = reply.data.state;
      if (!readOnly && operation==='expense' && reply.status===428 && value==='duplicate_warning' &&
          /^v1\.\d{13}\.[A-Za-z0-9_-]{43}$/.test(reply.data.confirmationRef??'')) {
        save(session.key,{...entry,phase:'duplicate_warning',confirmationRef:reply.data.confirmationRef,retryAfterRead:false});
        return {state:value,confirmationRef:reply.data.confirmationRef};
      }
      if (!readOnly && reply.status === 423 && value === 'hold' &&
          (operation === 'report' && reply.data.reason === 'input_invalid' ||
           operation === 'reservation' && ['input_invalid','source_changed'].includes(reply.data.reason))) {
        save(session.key,{...entry,phase:'rejected',retryAfterRead:false});
        return {state:'rejected'};
      }
      if (!readOnly && operation === 'reservation' && reply.status === 423 && value === 'hold' &&
          reply.data.reason === 'command_conflict') {
        save(session.key,{...entry,phase:'accepted',retryAfterRead:false});
        return wait;
      }
      if (readOnly && reply.status === 423 && value === 'hold') {
        const reason = reply.data.reason;
        if (reason === 'command_terminated' || reason === 'manual_required') {
          const phase = reason === 'command_terminated' ? 'terminated' : 'manual';
          save(session.key, { ...entry, phase, retryAfterRead: false });
          return { state: phase };
        }
        if (operation !== 'expense') return wait;
        if (reason === undefined) {
          save(session.key, { ...entry, retryAfterRead: true });
          return { state: 'retry' };
        }
        if (entry.retryAfterRead) save(session.key, { ...entry, retryAfterRead: false });
        if (reason === 'awaiting_recover' || reason === 'recover_attempted') return { state: 'accepted' };
        return wait;
      }
      if (reply.status === 200 && value === 'completed') {
        if (operation === 'expense' && typeof reply.data.settled !== 'boolean') return wait;
        storage.removeItem(session.key);
        return operation === 'expense' ? { state: 'completed', settled: reply.data.settled } : { state: 'completed' };
      }
      if ((reply.status === 200 || reply.status === 202) && inProgress.has(value)) {
        if (entry.phase !== 'accepted' || entry.retryAfterRead) save(session.key, { ...entry, phase: 'accepted', retryAfterRead: false });
        return { state: 'accepted' };
      }
      return wait;
    }

    async function exclusive(operation, identity, action, clientRequestId) {
      const principal = scope(operation);
      if (!principal) return relogin;
      const session = await draft(principal,identity);
      const lockKey = operation === 'report' && uuid.test(clientRequestId ?? '') ?
        session.legacyKey + ':request:' + clientRequestId : session.key;
      if (running.has(lockKey)) return wait;
      running.add(lockKey);
      try {
        const run = () => current(operation, session) ? action(session) : relogin;
        return await (locks?.request ? locks.request(lockKey, { ifAvailable: true }, lock => lock ? run() : wait) : run());
      } catch { return blocked; }
      finally { running.delete(lockKey); }
    }

    async function dispatchReportLegacy(session,entry,legacy,fromPost=false) {
      save(session.key,{...entry,phase:'legacy_started',legacyPostRetry:false});
      let result;
      try { result=await legacy(); } catch { /* An exception cannot prove the request was unsent. */ }
      if (result?.ok===true) {
        save(session.key,{...entry,phase:'legacy_completed'});
        return {state:'completed',legacy:true};
      }
      if (result?.notSent===true) {
        save(session.key,{...entry,legacyPostRetry:fromPost});
        if (result.reason==='session_invalid') return relogin;
        return typeof result.message==='string' ? {state:'legacy_rejected',message:result.message} : {state:'legacy_not_sent'};
      }
      save(session.key,{...entry,phase:'legacy_unknown'});
      return {state:'legacy_unknown'};
    }

    function allowsLegacyPost(reply,entry) {
      return reply?.status===423 && reply.data.operationId===entry.operationId &&
        reply.data.state==='hold' && reply.data.reason==='legacy_allowed';
    }

    async function status(operation, session, entry, reportExit) {
      if(operation==='expense'&&entry.phase==='duplicate_warning'){
        return {state:'duplicate_warning',confirmationRef:entry.confirmationRef};
      }
      if (entry.phase==='legacy_completed') return {state:'completed',legacy:true};
      if (halted.has(entry.phase)) return { state: entry.phase };
      if (!current(operation, session)) return relogin;
      const source=reportExit?.source, report=source?.reportSource;
      let headers;
      if (operation==='report' && entry.phase==='pending' && entry.digest===session.hash &&
          typeof reportExit?.legacy==='function' && report?.report_submission_token===entry.clientRequestId &&
          typeof entry.reportProof==='string' && report.case_id===report.report_submission_case_id && typeof report.case_id==='string' &&
          /^\d{14}$/.test(report.report_submission_at ?? '') && await digest(source)===entry.wireDigest) {
        headers={'x-report-window-proof':entry.reportProof};
      }
      if (!current(operation, session)) return relogin;
      const reply=await request(session.token,`operations/${entry.operationId}`,undefined,headers);
      if (!current(operation, session)) return relogin;
      if (headers && reply?.status===200 && reply.data.state==='legacy_allowed' && reply.data.operationId===undefined) {
        const latest=load(session.key);
        if (!latest || latest.phase!=='pending' || latest.operationId!==entry.operationId ||
            latest.clientRequestId!==entry.clientRequestId || latest.digest!==entry.digest) return blocked;
        return dispatchReportLegacy(session,latest,reportExit.legacy);
      }
      if (headers && entry.legacyPostRetry===true && reply?.status===423 && reply.data.operationId===entry.operationId &&
          reply.data.state==='hold' && reply.data.reason===undefined) {
        const latest=load(session.key);
        if (!latest || latest.phase!=='pending' || !latest.legacyPostRetry || latest.operationId!==entry.operationId ||
            latest.clientRequestId!==entry.clientRequestId || latest.digest!==entry.digest) return blocked;
        // Consume the retry before transport. Only another confirmed unsent GAS attempt can restore it.
        const next={...latest,legacyPostRetry:false};
        save(session.key,next);
        const answer=await request(session.token,operation,{operationId:next.operationId,clientRequestId:next.clientRequestId,payload:source});
        if (!current(operation,session)) return relogin;
        if (allowsLegacyPost(answer,next)) return dispatchReportLegacy(session,next,reportExit.legacy,true);
        return interpret(operation,session,next,answer);
      }
      return interpret(operation, session, entry, reply, true);
    }

    return {
      async hasPending(operation, identity, clientRequestId) {
        const session = scope(operation);
        if (!session) return false;
        const draftSession=await draft(session,identity);
        return Boolean(entryFor(draftSession) || operation === 'report' && reportRecord(draftSession,clientRequestId));
      },
      async wasRejected(operation, identity) {
        const session = scope(operation);
        return Boolean(session && entryFor(await draft(session,identity))?.phase === 'rejected');
      },
      dismissExpenseWarning(identity,confirmationRef) {
        return exclusive('expense',identity,async session=>{
          const entry=entryFor(session,true);
          if(entry?.phase!=='duplicate_warning'||entry.confirmationRef!==confirmationRef)return;
          const {confirmationRef: _unused,...pending}=entry;
          save(session.key,{...pending,phase:'pending',retryAfterRead:true});
        });
      },
      submit({ operation, payload, allowLegacy, legacy, inputIdentity = payload, clientRequestId, confirmationRef }) {
        return exclusive(operation, inputIdentity, async session => {
          const hash = session.hash;
          const wireHash = inputIdentity === payload ? hash : await digest(payload);
          let entry = entryFor(session,true);
          if (clientRequestId !== undefined && !uuid.test(clientRequestId)) return blocked;
          if (operation === 'report' && !entry) {
            const prior=reportRecord(session,clientRequestId);
            if (prior) return prior.entry.phase==='legacy_started' ? blocked : status(operation,prior.session,prior.entry);
          }
          const firstAttempt = !entry;
          if (entry && (entry.digest !== hash || entry.phase === 'legacy_started' ||
              clientRequestId !== undefined && entry.clientRequestId !== clientRequestId)) return blocked;
          if (operation === 'report' && entry) return status(operation, session, entry);
          if (entry && entry.wireDigest !== wireHash) return blocked;
          if (confirmationRef!==undefined && (operation!=='expense'||entry?.phase!=='duplicate_warning'||
              entry.confirmationRef!==confirmationRef)) return blocked;
          if (entry?.phase==='duplicate_warning') {
            if (confirmationRef===undefined)return status(operation,session,entry);
            const {confirmationRef: _used,...pending}=entry;
            entry={...pending,phase:'pending'};
            save(session.key,entry);
          }
          if (halted.has(entry?.phase)) return { state: entry.phase };
          if (entry?.phase === 'accepted') return status(operation, session, entry);
          if (!current(operation, session)) return relogin;
          if (!entry) {
            entry = { operationId: crypto.randomUUID(), clientRequestId: clientRequestId ?? crypto.randomUUID(), digest: hash,
              wireDigest: wireHash, phase: 'pending' };
            if (operation==='expense' && payload?.expenseSource) entry.expenseStartedAt=Date.now();
            if (operation === 'expense' && payload?.logicalKind === 'expense.submit' && Object.keys(payload).length === 2 &&
                /^[a-f0-9]{64}$/.test(payload.submissionDigest ?? '')) entry.expenseDigest = payload.submissionDigest;
            save(session.key, entry);
          }
          const reply = await request(session.token, operation, { operationId: entry.operationId, clientRequestId: entry.clientRequestId,
            payload:commandInput(entry,payload),...(confirmationRef===undefined?{}:{confirmationRef}) });
          if (!current(operation, session)) return relogin;
          if (operation==='report' && reply?.data?.operationId===entry.operationId &&
              typeof reply.data.reportProof==='string' && /^[A-Za-z0-9_-]{40,2048}$/.test(reply.data.reportProof)) {
            entry={...entry,reportProof:reply.data.reportProof};
            save(session.key,entry);
          }
          if (allowLegacy === true && operation !== 'expense' && firstAttempt &&
              typeof legacy === 'function' && allowsLegacyPost(reply,entry)) {
            if (operation === 'report') return dispatchReportLegacy(session,entry,legacy,true);
            // Persist the server-authorized transition before dispatching to GAS.
            save(session.key, { ...entry, phase: 'legacy_started' });
            const result = await legacy();
            if (result?.ok === true) {
              storage.removeItem(session.key);
              return { state: 'completed', legacy: true };
            }
            return { state: 'legacy_failed', error: result?.error };
          }
          return interpret(operation, session, entry, reply);
        },clientRequestId);
      },
      readStatus(operation, expectedPayload, clientRequestId, reportExit) {
        return exclusive(operation, expectedPayload, async session => {
          const entry = entryFor(session,true);
          if (entry) {
            if (entry.phase==='legacy_started') return operation==='report' ? {state:'legacy_unknown'} : blocked;
            return status(operation, session, entry,reportExit);
          }
          const prior=operation==='report' ? reportRecord(session,clientRequestId) : null;
          if (!prior) return blocked;
          return prior.entry.phase==='legacy_started' ? {state:'legacy_unknown'} : status(operation,prior.session,prior.entry);
        },clientRequestId);
      },
      resumeExpense(inputIdentity, allowRetry, sourcePayload) {
        return exclusive('expense', inputIdentity, async session => {
          const entry = entryFor(session,true);
          if (!entry || entry.phase === 'legacy_started') return blocked;
          if (halted.has(entry.phase) || allowRetry !== true || !entry.retryAfterRead) return status('expense', session, entry);
          const payload = Number.isSafeInteger(entry.expenseStartedAt) && sourcePayload?.expenseSource ? sourcePayload :
            /^[a-f0-9]{64}$/.test(entry.expenseDigest ?? '') ? {logicalKind:'expense.submit',submissionDigest:entry.expenseDigest} : null;
          if (!payload) return status('expense',session,entry);
          if (entry.wireDigest !== await digest(payload) || !current('expense', session)) return blocked;
          const pending = { ...entry, retryAfterRead: false };
          save(session.key, pending);
          const reply = await request(session.token, 'expense', { operationId: entry.operationId, clientRequestId: entry.clientRequestId,
            payload:commandInput(entry,payload) });
          return current('expense', session) ? interpret('expense', session, pending, reply) : relogin;
        });
      },
    };
  }

  function poll({ read, report, document, schedule = setTimeout, cancel = clearTimeout }) {
    let timer, stopped = false, inFlight = false, wake = false;
    const visible = () => document.visibilityState === 'visible';
    const clear = () => { if (timer !== undefined) cancel(timer); timer = undefined; };
    function stop() {
      stopped = true;
      clear();
      document.removeEventListener('visibilitychange', visibility);
    }
    async function run() {
      clear();
      if (stopped || !visible() || inFlight) return;
      inFlight = true;
      try {
        const result = await read();
        if (stopped) return;
        if (!['waiting', 'accepted'].includes(result.state)) stop();
        report(result);
      } finally {
        inFlight = false;
        if (!stopped && visible()) {
          const delay = wake ? 0 : 60_000;
          wake = false;
          timer = schedule(() => { void run(); }, delay);
        }
      }
    }
    function visibility() {
      clear();
      if (!visible() || stopped) { wake = false; return; }
      if (inFlight) wake = true;
      else void run();
    }
    document.addEventListener('visibilitychange', visibility);
    if (visible()) timer = schedule(() => { void run(); }, 60_000);
    return stop;
  }

  const api = Object.freeze({ mode, hasPending, create, poll });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ECOPITA_S4_COMMAND = api;
})(globalThis);
