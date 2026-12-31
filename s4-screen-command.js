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
  const closedPhases = new Set(['manual','terminated']);
  const halted = new Set(['terminated','conflict','manual','rejected','legacy_completed','legacy_unknown']);
  const recordKey = (actor, operation) => `ecopita_s4_command_v1:${actor}:${operation}`;

  function companySite(site) {
    if (site?.siteSlot === 'site_4') return site.groupId === 'btl';
    return ['site_2','site_3'].includes(site?.siteSlot) && site.groupId !== 'btl';
  }

  function reservationCompany(config, formSite = root.ECOPITA_FORM_READ_SITE) {
    const group = config?.groupId;
    return companySite(config) && typeof group === 'string' &&
      /^[a-z][a-z0-9_]{0,31}$/.test(group) && group !== 'main' && formSite?.groupId === group &&
      formSite.siteSlot === config.siteSlot && root.ECOPITA_SITE?.group === group ? group : null;
  }

  function reservationSession(session, group) {
    return Boolean(group && session && (session.groupId === group || session.isAdmin === true ||
      String(session.role || '').toLowerCase() === 'admin' ||
      Array.isArray(session.adminGroupIds) && session.adminGroupIds.includes(group)));
  }

  function reservationUuid(crypto) {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }

  function reservationGasError(result) {
    const publicErrors = ['案件番号が必要です','予約情報が見つかりません','権限がありません',
      '予約の更新は現在受け付けていません','予約日を入力してください'];
    return publicErrors.includes(result?.error) ? result.error : undefined;
  }

  function screenGroup(formSite, session) {
    if (!session?.token || !/^\d{4}$/.test(String(session.staffId))) return null;
    if (formSite?.siteSlot === 'main' && session.groupId === 'main') return 'main';
    const group = formSite?.groupId;
    return companySite(formSite) && typeof group === 'string' &&
      /^[a-z][a-z0-9_]{0,31}$/.test(group) && group !== 'main' &&
      root.ECOPITA_SITE?.group === group && (session.groupId === group ||
        session.isAdmin !== true && String(session.role || '').toLowerCase() !== 'admin' &&
        Array.isArray(session.adminGroupIds) && session.adminGroupIds.includes(group)) ? group : null;
  }

  // Anyone who can open this site can own a saved report record here. Only the
  // roles that the Cloud endpoint admits may start a new Cloud report.
  function reportGroup(formSite, session) {
    const group = screenGroup(formSite,session);
    if (group) return group;
    const admin = session?.isAdmin === true || String(session?.role || '').toLowerCase() === 'admin';
    return admin && formSite?.groupId !== 'main' ? screenGroup(formSite,{...session,groupId:formSite?.groupId}) : null;
  }

  function reportsByCloud(session, group) {
    const managed = session.adminGroupIds;
    return session.groupId === group && session.isAdmin !== true && String(session.role || '').toLowerCase() !== 'admin' &&
      (Array.isArray(managed) ? managed.every(id => id === group) : session.groupAdmin !== true);
  }

  function mode(config, formSite, session, screen) {
    const requested = config?.[screen] || 'gas';
    if (requested === 'cloud' && (root.ECOPITA_SITE?.group === 'btl' ||
        [config,formSite].some(site => site?.siteSlot === 'site_4' || site?.groupId === 'btl')) &&
        !(root.ECOPITA_SITE?.group === 'btl' && [config,formSite].every(site =>
          site?.siteSlot === 'site_4' && site.groupId === 'btl'))) return 'unavailable';
    if (screen === 'reserve' && requested === 'cloud' && (config.siteSlot || config.groupId)) {
      const group = reservationCompany(config, formSite);
      if (group && !reservationSession(session,group)) return 'gas';
      return group && session?.token && /^\d{4}$/.test(String(session.staffId)) &&
        Array.isArray(config.pilotStaff) && config.pilotStaff.length === 0 ? 'cloud' : 'unavailable';
    }
    if (requested === 'cloud' && ['estimate','expense'].includes(screen) && companySite(formSite)) {
      // Keep the original pilot and fallback order on the two earlier sites.
      if (screen === 'estimate' && formSite.siteSlot !== 'site_4') {
        if (Array.isArray(config.pilotStaff) && config.pilotStaff.length &&
            !config.pilotStaff.map(String).includes(String(session?.staffId))) return 'gas';
        const group = reportGroup(formSite,session);
        return group && reportsByCloud(session,group) ? 'cloud' : 'gas';
      }
      const group = screen === 'estimate' ? reportGroup(formSite,session) : screenGroup(formSite,session);
      if (!group) return 'unavailable';
      if (screen === 'estimate' && !reportsByCloud(session,group)) return 'gas';
      if (Array.isArray(config.pilotStaff) && config.pilotStaff.length && !config.pilotStaff.map(String).includes(String(session.staffId))) return 'gas';
      return 'cloud';
    }
    if (requested === 'gas' || formSite && formSite.siteSlot !== 'main' || session?.groupId && session.groupId !== 'main') return 'gas';
    if (Array.isArray(config?.pilotStaff) && config.pilotStaff.length && session?.staffId &&
        !config.pilotStaff.map(String).includes(String(session.staffId))) return 'gas';
    if (requested !== 'cloud') return 'gas';
    return formSite?.siteSlot === 'main' ? 'cloud' : 'unavailable';
  }

  const operationGroup = (operation, formSite, session) =>
    operation === 'report' ? reportGroup(formSite,session) : screenGroup(formSite,session);

  function hasPending(storage, session, operation, screenSite) {
    const group = typeof screenSite === 'object' && screenSite && ['report','expense'].includes(operation) ? operationGroup(operation,screenSite,session) :
      operation === 'expense' && typeof screenSite === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(screenSite) ? screenSite : 'main';
    if (!group) return false;
    const screenScoped=typeof screenSite==='object' && screenSite && ['report','expense'].includes(operation);
    if ((!screenScoped && session?.groupId !== group) || !/^\d{4}$/.test(String(session?.staffId)) || !resumable.has(operation)) return false;
    const prefix = recordKey(group==='main' ? session.staffId : group+':'+session.staffId, operation);
    if (storage.getItem(prefix) !== null) return true;
    for (let i=0;i<storage.length;i++) {
      if (storage.key(i)?.startsWith(prefix+':')) return true;
    }
    return false;
  }

  function create({ baseUrl, chooseRecentReport, retakeReportSecond, getSession, storage, fetch, crypto, locks, indexedDB, expenseGroup = 'main', screenSite, reservationConfig, timeoutMs = 10_000, reportTimeoutMs = 12_000 }) {
    const base = new URL(baseUrl);
    if (base.protocol !== 'https:' || base.username || base.password || base.origin + '/' !== base.href) throw Error('configuration');
    const running = new Set();
    const reservationNotices = new Map();
    const reservationAdmissions = new Map();
    const reservationRestartKey = key => 'ecopita_s4_reservation_restart_v1:' + key;
    let restartLeaseDatabase;

    async function withRestartLock(key,run) {
      if (locks?.request) return locks.request(key,{ifAvailable:true},lock=>lock ? run() : wait);
      if (!indexedDB) return {state:'restart_unavailable'};
      if (!restartLeaseDatabase) restartLeaseDatabase = new Promise((resolve,reject)=>{
        const open = indexedDB.open('ecopita_command_restart',1);
        open.onupgradeneeded = ()=>open.result.createObjectStore('locks');
        open.onsuccess = ()=>resolve(open.result);
        open.onerror = open.onblocked = ()=>reject(Error('command_restart_storage'));
      });
      const db = await restartLeaseDatabase;
      const owner = crypto.randomUUID();
      const change = release => new Promise((resolve,reject)=>{
        const transaction = db.transaction('locks','readwrite');
        const store = transaction.objectStore('locks');
        const read = store.get(key);
        let acquired = false;
        read.onsuccess = ()=>{
          const lease = read.result;
          if (release) {
            if (lease?.owner === owner) store.delete(key);
          } else if (!lease || lease.until <= Date.now()) {
            store.put({owner,until:Date.now()+60_000},key);
            acquired = true;
          }
        };
        transaction.oncomplete = ()=>resolve(acquired);
        transaction.onabort = ()=>reject(Error('command_restart_storage'));
      });
      if (!await change(false)) return wait;
      try { return await run(); }
      finally { try { await change(true); } catch { /* A lease expires on its own. */ } }
    }
    const reservationWatches = new WeakMap();
    const companyCloud = () => reservationConfig?.reserve === 'cloud';

    function previousCompanyCompletion(session, entry) {
      return {state:'reservation_previous_completed',acknowledge() {
        const stored = load(session.key);
        if (current('reservation',session) && stored?.phase === 'cloud_completed' && sameReservationEntry(stored,entry))
          save(session.key,{...stored,completionAcknowledged:true});
      }};
    }
    const scope = operation => {
      const session = getSession();
      const group=operation==='reservation' && reservationConfig ? reservationCompany(reservationConfig) :
        ['report','expense'].includes(operation) && screenSite ? operationGroup(operation,screenSite,session) :
        operation==='expense' && typeof expenseGroup==='string' && expenseGroup!=='main' && /^[a-z][a-z0-9_]{0,31}$/.test(expenseGroup) ? expenseGroup : 'main';
      if (!group) return null;
      const companyReservation = operation === 'reservation' && group !== 'main';
      const eligible=companyReservation ? reservationSession(session,group) :
        ['report','expense'].includes(operation) && screenSite ? operationGroup(operation,screenSite,session)===group : session?.groupId===group;
      if (!resumable.has(operation) || !eligible ||
          !/^\d{4}$/.test(String(session.staffId)) || !session.token) return null;
      return { actor: String(session.staffId), token: session.token, companyReservation, group,
        slot:companyReservation ? reservationConfig.siteSlot : undefined,
        key: recordKey(group==='main' ? session.staffId : group+':'+session.staffId, operation) };
    };
    const current = (operation, session) => {
      const actual = scope(operation);
      return actual?.actor === session.actor && actual.token === session.token && actual.group === session.group &&
        (!session.companyReservation || actual.companyReservation && actual.group === session.group && actual.slot === session.slot);
    };
    const load = key => {
      const raw = storage.getItem(key);
      if (raw === null) return null;
      const entry = JSON.parse(raw);
      if (!entry || !uuid.test(entry.operationId) || !uuid.test(entry.clientRequestId) || !/^[0-9a-f]{64}$/.test(entry.digest) ||
          !['pending','accepted','recent_cancelled','legacy_ready','legacy_started','device_legacy_started','duplicate_warning','cloud_completed','refused','source_rejected',...halted].includes(entry.phase) ||
          entry.replacement && !(uuid.test(entry.replacement.operationId) && uuid.test(entry.replacement.clientRequestId) && Number.isSafeInteger(entry.replacement.postedAt))) throw Error('command_record');
      return entry;
    };
    const save = (key, entry) => storage.setItem(key, JSON.stringify(entry));
    function sameReservationEntry(actual, expected) {
      return actual?.operationId === expected.operationId && actual.clientRequestId === expected.clientRequestId &&
        actual.digest === expected.digest;
    }
    function watchCompanyReservation(result, session, entry) {
      if (!['accepted','waiting'].includes(result.state)) return result;
      const view = {...result};
      reservationWatches.set(view,{session,entry});
      return view;
    }
    function isPastCompanyCompletion(entry) {
      return ['cloud_completed','legacy_completed'].includes(entry?.phase);
    }
    function hasNoCompanyAcceptance(entry) {
      return ['rejected','refused','source_rejected'].includes(entry?.phase);
    }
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
        const timeout = new Promise(resolve => { timer = setTimeout(() => { control.abort(); resolve(null); }, tail === 'report' ? reportTimeoutMs : timeoutMs); });
        return await Promise.race([result, timeout]);
      } catch { return null; }
      finally { clearTimeout(timer); }
    }

    // Called inside the same submission lock. No confirmation is stored or replayed by status reads.
    function reportSourceShape(source) {
      const keys=Object.keys(source).sort().join(',');
      return keys==='reportSource' || keys==='replacesOperationId,reportSource' &&
        source.reportSource?.report_attachment?.mode==='selected_invoice' && uuid.test(source.replacesOperationId??'');
    }
    async function recentReport(session, entry, source, data) {
      const recent=data?.recent;
      if (!session.group || session.group==='main' || entry.phase!=='pending' ||
          typeof chooseRecentReport!=='function' || data?.operationId!==entry.operationId ||
          Object.keys(data).sort().join(',')!=='contract,ok,operationId,reason,recent,window_minutes' ||
          data.ok!==false || data.reason!=='recent_report_exists' ||
          !Number.isFinite(data.window_minutes) || data.window_minutes<=0 ||
          !recent || Object.keys(recent).sort().join(',')!=='amount,date,payment_method,status' ||
          !Number.isFinite(recent.amount) || recent.amount<=0 ||
          typeof recent.date!=='string' || !Number.isFinite(Date.parse(recent.date)) ||
          new Date(recent.date).toISOString()!==recent.date ||
          ![recent.status,recent.payment_method].every(v=>typeof v==='string' && !/[\x00-\x1F\x7F]/.test(v)) ||
          source?.reportSource?.report_submission_token!==entry.clientRequestId ||
          !reportSourceShape(source) || session.hash!==entry.digest) return blocked;
      const snapshot=JSON.stringify(source);
      const live=()=>current('report',session) && storage.getItem(session.key)===JSON.stringify(entry) &&
        JSON.stringify(source)===snapshot;
      if (await digest(source)!==entry.wireDigest || !live()) return blocked;
      const choice=await chooseRecentReport(recent,data.window_minutes,snapshot);
      if (!live()) return blocked;
      if (choice==='cancel') {
        const report=source.reportSource;
        const recentBinding=await digest([report.case_id,report.report_submission_at]);
        if (!live()) return blocked;
        save(session.key,{operationId:entry.operationId,clientRequestId:entry.clientRequestId,
          digest:entry.digest,wireDigest:entry.wireDigest,phase:'recent_cancelled',recentBinding});
        return {state:'recent_cancelled'};
      }
      if (choice!=='continue') return blocked;
      const next={...entry,postedAt:Date.now(),legacyPostRetry:false};
      save(session.key,next);
      const answer=await request(session.token,'report',{operationId:entry.operationId,
        clientRequestId:entry.clientRequestId,payload:{...source,confirm_new_report:true}});
      if (!current('report',session)) return relogin;
      const taken=reply=>reply?.status===428 && reply.data?.operationId===entry.operationId &&
        reply.data.state==='hold' && reply.data.reason==='submission_second_taken' &&
        Object.keys(reply.data).sort().join(',')==='contract,operationId,reason,state';
      if (storage.getItem(session.key)!==JSON.stringify(next)) return blocked;
      if (taken(answer)) {
        const report=source.reportSource, at=report.report_submission_at;
        if (typeof retakeReportSecond!=='function' || !/^\d{14}$/.test(at) ||
            JSON.stringify(source)!==snapshot || report.report_submission_case_id!==report.case_id) return blocked;
        const jst=ms=>new Date(ms+9*3600_000).toISOString().slice(0,19).replace(/\D/g,'');
        const old=Date.UTC(+at.slice(0,4),+at.slice(4,6)-1,+at.slice(6,8),+at.slice(8,10)-9,+at.slice(10,12),+at.slice(12,14));
        const now=Date.now();
        if (!Number.isFinite(old) || jst(old)!==at || now-old>48*3600_000 || old+1000>now+300_000) return blocked;
        const stamp=jst(Math.max(now,old+1000));
        const retry={...source,reportSource:{...report,report_submission_at:stamp}};
        const wireDigest=await digest(retry);
        if (!current('report',session) || storage.getItem(session.key)!==JSON.stringify(next) ||
            JSON.stringify(source)!==snapshot || retakeReportSecond(snapshot,stamp)!==true) return blocked;
        const attempt={...next,wireDigest,postedAt:Date.now()};
        save(session.key,attempt);
        const reply=await request(session.token,'report',{operationId:attempt.operationId,
          clientRequestId:attempt.clientRequestId,payload:{...retry,confirm_new_report:true}});
        if (!current('report',session)) return relogin;
        if (storage.getItem(session.key)!==JSON.stringify(attempt)) return blocked;
        if (taken(reply)) {
          const recentBinding=await digest([report.case_id,stamp]);
          if (!current('report',session) || storage.getItem(session.key)!==JSON.stringify(attempt)) return blocked;
          save(session.key,{operationId:attempt.operationId,clientRequestId:attempt.clientRequestId,
            digest:attempt.digest,wireDigest,phase:'recent_cancelled',recentBinding});
          return {state:'submission_second_taken'};
        }
        if (reply?.status===428) return blocked;
        return interpret('report',session,attempt,reply);
      }
      if (answer?.status===428) return blocked;
      return interpret('report',session,next,answer);
    }

    // The server stopped a report that it had taken, because another report on the same case came first.
    // The answer says nothing about that report. Reading it never changes the record or sends anything.
    const stoppedByRecent = (session, entry, reply) => session.group!=='main' && entry.reportHasAttachment===true &&
      ['accepted','pending'].includes(entry.phase) && entry.observedPrevious!==true && reply?.status===423 &&
      Object.keys(reply.data).sort().join(',')==='contract,operationId,reason,state' &&
      reply.data.operationId===entry.operationId && reply.data.state==='hold' && reply.data.reason==='recent_confirm';
    const askStopped = (session, options) => options?.askStopped===true && current('report',session) && options.current?.()===true ?
      {state:'recent_confirm',stopped:storage.getItem(session.key)} : wait;
    const holdsReport = reply => [200,202].includes(reply?.status) && (inProgress.has(reply.data.state) || reply.data.state==='completed');
    const knowsReport = (reply, operationId) => reply?.data.operationId===operationId &&
      (holdsReport(reply) || reply.status===423 && reply.data.state==='hold' && typeof reply.data.reason==='string');

    // The server holds the report that was sent in place of a stopped one. From here on only its number is read.
    function takeReplacement(session, entry) {
      const {replacement,...rest}=entry;
      const taken={...rest,operationId:replacement.operationId,postedAt:replacement.postedAt,phase:'accepted',deferredSelection:true};
      if (storage.getItem(session.key)===JSON.stringify(entry)) {
        try { save(session.key,taken); } catch { /* The record already holds the number. A later read does this again. */ }
      }
      return taken;
    }
    // A stopped number that has been replaced only answers that a person must look at it. Read the new number first.
    async function readReplacement(session, entry) {
      const {operationId,postedAt}=entry.replacement, resending={result:{state:'waiting',resending:true}};
      const read=async id=>{
        const reply=await request(session.token,'operations/'+id);
        return !current('report',session) || reply?.status===401 ? null : {reply,known:knowsReport(reply,id)};
      };
      const next=await read(operationId);
      if (!next) return {result:relogin};
      if (next.known) return {entry:takeReplacement(session,entry),reply:next.reply};
      // Ask again only after the server says it does not know the number and an earlier POST can no longer be running.
      if (next.reply?.status!==423 || Math.abs(Date.now()-postedAt)<30_000) return resending;
      const old=await read(entry.operationId);
      if (!old) return {result:relogin};
      if (!old.known) return resending;
      if (old.reply.data.reason!=='manual_required') return {entry,reply:old.reply};
      // It has been replaced. Look for the new number once more before a person is sent to the office. Keep both numbers.
      const again=await read(operationId);
      if (!again) return {result:relogin};
      return again.known ? {entry:takeReplacement(session,entry),reply:again.reply} : {result:{state:'manual',deferredSelection:true}};
    }

    function interpret(operation, session, entry, reply, readOnly = false) {
      if (reply?.status === 401) return relogin;
      if (!readOnly && operation==='expense' && reply?.status===403 && reply.data?.operationId===entry.operationId &&
          reply.data.state==='rejected' && reply.data.reason==='rm_forbidden') {
        if (storage.getItem(session.key)===JSON.stringify(entry)) storage.removeItem(session.key);
        return {state:'rm_forbidden'};
      }
      if (reply?.status === 403) return { state: 'denied' };
      if (!reply || reply.data.operationId !== entry.operationId) return wait;
      // A receipt can outlive this tab's local record. Never change a replacement record.
      const recordPresent = !session.companyReservation || sameReservationEntry(load(session.key),entry);
      if (reply.status === 409) {
        if (readOnly || !recordPresent) return wait;
        save(session.key, { ...entry, phase: 'conflict', retryAfterRead: false });
        return { state: 'conflict' };
      }
      const value = reply.data.state;
      if (!readOnly && operation==='expense' && reply.status===423 && value==='hold' && reply.data.reason==='photo_reselect') {
        if (storage.getItem(session.key)===JSON.stringify(entry)) storage.removeItem(session.key);
        return {state:'photo_reselect'};
      }
      if (!readOnly && operation==='report' && reply.status===423 && value==='hold' && reply.data.reason==='photo_reselect') {
        save(session.key,{...entry,photoRejected:true});
        return {state:'photo_reselect'};
      }
      if (!readOnly && operation==='expense' && reply.status===428 && value==='duplicate_warning' &&
          /^v1\.\d{13}\.[A-Za-z0-9_-]{43}$/.test(reply.data.confirmationRef??'')) {
        save(session.key,{...entry,phase:'duplicate_warning',confirmationRef:reply.data.confirmationRef,retryAfterRead:false});
        return {state:value,confirmationRef:reply.data.confirmationRef};
      }
      if (!readOnly && reply.status === 423 && value === 'hold' &&
          (operation === 'report' && reply.data.reason === 'input_invalid' ||
           operation === 'reservation' && ['input_invalid','source_changed'].includes(reply.data.reason))) {
        if (session.companyReservation) {
          if (recordPresent) storage.removeItem(session.key);
        }
        else save(session.key,{...entry,phase:'rejected',retryAfterRead:false});
        return {state:'rejected'};
      }
      if (!readOnly && operation === 'reservation' && reply.status === 423 && value === 'hold' &&
          reply.data.reason === 'command_conflict') {
        if (recordPresent) save(session.key,{...entry,phase:'accepted',retryAfterRead:false});
        return wait;
      }
      if (readOnly && reply.status === 423 && value === 'hold') {
        const reason = reply.data.reason;
        if (reason === 'command_terminated' || reason === 'manual_required') {
          if (session.companyReservation && reason === 'command_terminated') {
            if (recordPresent) storage.removeItem(session.key);
            return {state:'reservation_closed'};
          }
          const phase = reason === 'command_terminated' ? 'terminated' : 'manual';
          if (recordPresent) save(session.key, { ...entry, phase, retryAfterRead: false });
          return { state: phase };
        }
        if (session.companyReservation) {
          if (!recordPresent) return wait;
          return entry.phase==='legacy_started' ? {state:'legacy_unknown'} :
            entry.phase==='accepted' ? {state:'reservation_status_hold'} : {state:'reservation_unconfirmed'};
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
        if (recordPresent) {
          if (session.companyReservation && companyCloud()) {
            const stored = load(session.key);
            if (stored.phase !== 'cloud_completed') save(session.key,{...entry,phase:'cloud_completed'});
          }
          else storage.removeItem(session.key);
        }
        if (session.companyReservation && companyCloud() && recordPresent)
          return {state:'completed',acknowledge:previousCompanyCompletion(session,entry).acknowledge};
        return operation === 'expense' ? { state: 'completed', settled: reply.data.settled } : { state: 'completed' };
      }
      if ((reply.status === 200 || reply.status === 202) && inProgress.has(value)) {
        const deferredSelection=operation==='report' && session.group!=='main' && entry.reportHasAttachment===true &&
          (entry.deferredSelection===true || !readOnly && reply.status===202 && value==='accepted');
        if (recordPresent && (entry.phase !== 'accepted' || entry.retryAfterRead))
          save(session.key, { ...entry, phase: 'accepted', retryAfterRead: false, ...(deferredSelection?{deferredSelection:true}:{}) });
        return { state: 'accepted', ...(deferredSelection?{deferredSelection:true}:{}) };
      }
      if (session.companyReservation && !readOnly && reply.status===423 && value==='hold') {
        return {state:'reservation_unconfirmed'};
      }
      return wait;
    }

    const companyReservationLock = async (group,caseId,action) =>
      'ecopita_company_reservation:'+group+':'+await digest([caseId,action]);

    async function exclusive(operation, identity, action, clientRequestId) {
      const principal = scope(operation);
      if (!principal) return relogin;
      const session = await draft(principal,identity);
      const lockKey = session.companyReservation ? await companyReservationLock(session.group,identity.case_id,identity.action) :
        operation === 'report' && uuid.test(clientRequestId ?? '') ?
        session.legacyKey + ':request:' + clientRequestId : session.key;
      const busy = session.companyReservation ? {state:'reservation_busy'} : wait;
      if (running.has(lockKey)) return busy;
      running.add(lockKey);
      try {
        const run = () => current(operation, session) ? action(session) : relogin;
        return await (locks?.request ? locks.request(lockKey, { ifAvailable: true }, lock => lock ? run() : busy) : run());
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

    // Only a scoped POST refusal may retire this exact Cloud request. A
    // status lookup, generic hold, or late reply can never allocate a number.
    function renewExpiredReport(session, entry, reply, renew) {
      if (session.group==='main' || !screenSite || screenGroup(screenSite,getSession())!==session.group ||
          reply?.status!==423 ||
          reply.data?.state!=='hold' || reply.data.reason!=='anchor_expired' ||
          reply.data.operationId!==entry.operationId ||
          Object.keys(reply.data).sort().join(',')!=='contract,operationId,reason,state') return;
      if (typeof renew!=='function' || !locks?.request || entry.phase!=='pending' ||
          !current('report',session) || !reportsByCloud(getSession(),session.group) ||
          storage.getItem(session.key)!==JSON.stringify(entry) ||
          renew(entry.clientRequestId)!==true) return wait;
      storage.removeItem(session.key);
      return {state:'renewed'};
    }

    function allowsLegacyPost(reply,entry) {
      return reply?.status===423 && reply.data.operationId===entry.operationId &&
        reply.data.state==='hold' && reply.data.reason==='legacy_allowed';
    }

    function restoreEditedConflict(session, entry, reply) {
      if (!entry.editOrigin || reply?.status!==409 || reply.data.operationId!==entry.operationId) return false;
      const latest=load(session.key);
      if (latest?.phase==='pending' && latest.operationId===entry.operationId &&
          latest.clientRequestId===entry.clientRequestId && latest.digest===entry.digest &&
          latest.postedAt===entry.postedAt) {
        const {editOrigin,reportProof:_proof,...rest}=latest;
        save(session.key,{...rest,digest:editOrigin.digest,wireDigest:editOrigin.wireDigest,reportHasAttachment:editOrigin.reportHasAttachment});
      }
      return true;
    }

    // Reconcile only fresh proof for the exact record under the normal write lock.
    // A background poll still records the closed phase and stops as before.
    function reconcileClosed(operation, session, entry, reply, options) {
      if (!options || session.companyReservation) return null;
      if (operation==='report' && session.group!=='main' && reply?.status===423 &&
          reply.data.operationId===entry.operationId && reply.data.state==='hold' && reply.data.reason==='invoice_reselect') {
        if (!['accepted','pending'].includes(entry.phase) || !entry.reportHasAttachment ||
            options.selectionToken!==entry.clientRequestId || typeof options.releaseSelection!=='function' ||
            !current(operation,session) || options.current?.()!==true ||
            JSON.stringify(load(session.key))!==JSON.stringify(entry)) return wait;
        storage.removeItem(session.key);
        let released=false;
        try { released=options.releaseSelection(entry.operationId)===true; }
        finally { if (!released && !storage.getItem(session.key)) save(session.key,entry); }
        return released ? {state:'invoice_reselect'} : wait;
      }
      if (options.selectionOnly) return null;
      const closed = closedPhases.has(entry.phase);
      const termination = reply?.status === 423 && reply.data.operationId === entry.operationId &&
        reply.data.state === 'hold' && reply.data.reason === 'command_terminated';
      if (!termination && !closed) return null;
      if (!current(operation,session) || options.current?.() === false ||
          JSON.stringify(load(session.key)) !== JSON.stringify(entry)) return {state:closed ? entry.phase : 'waiting'};
      const completed = reply?.status === 200 && reply.data.operationId === entry.operationId &&
        reply.data.state === 'completed' && (operation !== 'expense' || typeof reply.data.settled === 'boolean');
      if (termination || completed) {
        if (termination && options.rememberTermination && !options.rememberTermination(entry.digest))
          return {state:entry.phase};
        const restartKey = termination && operation === 'reservation' ? reservationRestartKey(session.legacyKey+':'+entry.digest) : null;
        if (restartKey) {
          const notice = crypto.randomUUID();
          save(restartKey,{notice});
          reservationNotices.set(restartKey,notice);
        }
        if (completed && options.rememberCompletion &&
            !options.rememberCompletion(entry.digest,entry.operationId,reply.data.settled)) return {state:entry.phase};
        storage.removeItem(session.key);
        if (operation === 'report') {
          let cleared = false;
          try { cleared = options.clearReport?.(termination ? 'previous_terminated' : 'closed_completed') === true; }
          finally { if (!cleared) save(session.key,entry); }
          if (!cleared) return {state:termination ? 'terminated' : entry.phase};
        }
        return termination ? {state:'previous_terminated'} : {state:'closed_completed',settled:reply.data.settled};
      }
      return {state:entry.phase};
    }

    async function sendCompanyGas(legacy, session) {
      let result;
      try { result=await legacy(); }
      catch { return {state:'legacy_unknown'}; }
      if (result?.ok === true || result?.ok === false) {
        storage.removeItem(session.key);
        if (result.ok === true) return {state:'completed',legacy:true};
        return {state:'legacy_failed',error:reservationGasError(result)};
      }
      return {state:'legacy_unknown'};
    }

    async function companyReservationSubmit(session, payload, {legacy, allowLegacy, gas = false}) {
      let entry = entryFor(session,true);
      const useLegacy = {state:'reservation_use_legacy'};
      if (hasNoCompanyAcceptance(entry)) {
        storage.removeItem(session.key);
        entry = null;
      }
      if (isPastCompanyCompletion(entry)) {
        if (!gas && companyCloud() && entry.phase === 'cloud_completed') {
          if (!locks?.request) return {state:'reservation_device'};
          if (entry.completionAcknowledged !== true)
            return previousCompanyCompletion(session,entry);
          storage.removeItem(session.key);
          entry = null;
        } else {
          storage.removeItem(session.key);
          return {state:'reservation_previous_completed'};
        }
      }
      if (entry && entry.wireDigest !== session.hash) return blocked;
      if (entry && !['pending','legacy_ready'].includes(entry.phase)) {
        const result = await status('reservation',session,entry);
        return result.state === 'completed' ? {...result,state:'reservation_previous_completed'} :
          watchCompanyReservation({...result,previous:true},session,entry);
      }
      if (!entry && gas) return useLegacy;
      if (!locks?.request) return {state:'reservation_device'};
      const first = !entry;
      if (!entry) {
        entry = {operationId:reservationUuid(crypto),clientRequestId:reservationUuid(crypto),
          digest:session.hash,wireDigest:session.hash,caseKey:await digest(payload.case_id),phase:'pending'};
        if (!current('reservation',session)) return relogin;
        save(session.key,entry);
      }
      const fallback = () => {
        save(session.key,{...entry,phase:'legacy_started'});
        return sendCompanyGas(legacy,session);
      };
      if (entry.phase === 'legacy_ready' && allowLegacy && typeof legacy === 'function') return fallback();
      if (!first) {
        const receipt = await request(session.token,'operations/'+entry.operationId);
        if (!current('reservation',session)) return relogin;
        if (receipt?.data.operationId === entry.operationId &&
            (receipt.status === 200 && receipt.data.state === 'completed' ||
             receipt.status === 423 && receipt.data.state === 'hold' &&
               ['command_terminated','manual_required'].includes(receipt.data.reason) ||
             [200,202].includes(receipt.status) && inProgress.has(receipt.data.state))) {
          const prior = interpret('reservation',session,entry,receipt,true);
          return prior.state === 'completed' ? {...prior,state:'reservation_previous_completed'} :
            watchCompanyReservation({...prior,previous:true},session,entry);
        }
      }
      const reply = await request(session.token,'reservation',{
        operationId:entry.operationId,clientRequestId:entry.clientRequestId,payload,
      });
      if (!current('reservation',session)) return relogin;
      if (allowLegacy && typeof legacy === 'function' && allowsLegacyPost(reply,entry)) {
        if (gas || first) return fallback();
        save(session.key,{...entry,phase:'legacy_ready'});
        return {state:'reservation_legacy_ready'};
      }
      const result = interpret('reservation',session,entry,reply);
      if (gas && result.state === 'rejected') return useLegacy;
      if (!first && result.state === 'completed') return {...result,state:'reservation_previous_completed'};
      return watchCompanyReservation(result,session,entry);
    }

    function companyRecordKeys(session) {
      return Array.from({length:storage.length},(_, index)=>storage.key(index))
        .filter(key=>key === session.key || key?.startsWith(session.key+':'));
    }

    async function status(operation, session, entry, reportExit, closedOptions) {
      // A read outage does not cancel an acknowledged submission. This marker
      // only affects the notice, never authorization, retries or completion.
      const notice=result=>operation==='report' && session.group!=='main' && entry.deferredSelection===true &&
        ['waiting','accepted','manual'].includes(result.state) ? {...result,deferredSelection:true} : result;
      if (operation==='report' && entry.phase==='recent_cancelled') {
        // A 428 left a Cloud route claim but no saved report. Never repost on a poll.
        if (!reportExit?.retryCancelled) return {state:'recent_cancelled'};
        const source=reportExit.source, report=source?.reportSource;
        if (!session.group || session.group==='main' || !report ||
            !reportSourceShape(source) || Object.hasOwn(report,'confirm_new_report') ||
            report.report_submission_token!==entry.clientRequestId ||
            report.case_id!==report.report_submission_case_id || typeof report.case_id!=='string' ||
            !/^\d{14}$/.test(report.report_submission_at ?? '')) return blocked;
        const snapshot=JSON.stringify(source);
        const binding=await digest([report.case_id,report.report_submission_at]);
        const wireDigest=await digest(source);
        if (binding!==entry.recentBinding || !current('report',session) ||
            storage.getItem(session.key)!==JSON.stringify(entry) || snapshot!==JSON.stringify(source) ||
            !reportExit.retryCancelled()) return blocked;
        // A draft edit changes both digests. Keep the original storage key and claim IDs.
        const next={operationId:entry.operationId,clientRequestId:entry.clientRequestId,
          digest:session.hash,wireDigest,phase:'pending',postedAt:Date.now()};
        if (report.report_attachment) next.reportHasAttachment=true;
        save(session.key,next);
        const answer=await request(session.token,'report',{operationId:next.operationId,
          clientRequestId:next.clientRequestId,payload:source});
        if (!current('report',session)) return relogin;
        if (storage.getItem(session.key)!==JSON.stringify(next)) return blocked;
        if (answer?.status===428) return recentReport(session,next,source,answer.data);
        return interpret('report',session,next,answer);
      }
      if(operation==='expense'&&entry.phase==='duplicate_warning'){
        return {state:'duplicate_warning',confirmationRef:entry.confirmationRef};
      }
      if (operation==='report' && entry.phase==='accepted' && entry.digest!==session.hash)
        return entry.observedPrevious ? {state:'previous_content'} : {state:'conflict'};
      if (entry.phase==='legacy_completed') return {state:'completed',legacy:true};
      if (session.companyReservation && entry.phase==='device_legacy_started') return {state:'legacy_unknown'};
      if (halted.has(entry.phase) && !(session.companyReservation && closedPhases.has(entry.phase)) &&
          !(closedOptions && closedPhases.has(entry.phase))) return notice({ state: entry.phase });
      if (!current(operation, session)) return relogin;
      const source=reportExit?.source, report=source?.reportSource;
      const reportSource = operation==='report' && entry.phase==='pending' &&
        report?.report_submission_token===entry.clientRequestId &&
        report.case_id===report.report_submission_case_id && typeof report.case_id==='string' &&
        /^\d{14}$/.test(report.report_submission_at ?? '');
      const wireDigest = reportSource ? await digest(source) : null;
      const sameReport = reportSource && entry.digest===session.hash && wireDigest===entry.wireDigest;
      const editedReport = reportSource &&
        (entry.digest!==session.hash || wireDigest!==entry.wireDigest);
      const permitLegacy=typeof reportExit?.legacy==='function';
      const headers = sameReport && permitLegacy && typeof entry.reportProof==='string' ? {'x-report-window-proof':entry.reportProof} : undefined;
      if (!current(operation, session)) return relogin;
      let reply;
      if (operation==='report' && entry.replacement) {
        const read=await readReplacement(session,entry);
        if (read.result) return read.result;
        ({entry,reply}=read);
      } else reply=await request(session.token,`operations/${entry.operationId}`,undefined,headers);
      if (!current(operation, session)) return relogin;
      if (operation==='report' && stoppedByRecent(session,entry,reply)) return askStopped(session,closedOptions);
      const reconciled = reconcileClosed(operation,session,entry,reply,closedOptions);
      if (reconciled) return notice(reconciled);
      if (headers && reply?.status===200 && reply.data.state==='legacy_allowed' && reply.data.operationId===undefined) {
        const latest=load(session.key);
        if (!latest || latest.phase!=='pending' || latest.operationId!==entry.operationId ||
            latest.clientRequestId!==entry.clientRequestId || latest.digest!==entry.digest) return blocked;
        return dispatchReportLegacy(session,latest,reportExit.legacy);
      }
      if ((sameReport || editedReport) && !Number.isSafeInteger(entry.postedAt) &&
          reply?.status===423 && reply.data.operationId===entry.operationId &&
          reply.data.state==='hold' && reply.data.reason===undefined && !entry.photoRejected) {
        const latest=load(session.key);
        if (latest?.phase==='pending' && latest.operationId===entry.operationId &&
            latest.clientRequestId===entry.clientRequestId && latest.digest===entry.digest &&
            latest.wireDigest===entry.wireDigest && !Number.isSafeInteger(latest.postedAt))
          save(session.key,{...latest,postedAt:Date.now()});
        return wait;
      }
      if (editedReport && reply?.data.operationId===entry.operationId) {
        if (inProgress.has(reply.data.state) || reply.data.state==='completed') {
          const latest=load(session.key);
          if (latest?.phase==='pending' && latest.operationId===entry.operationId &&
              latest.clientRequestId===entry.clientRequestId && latest.digest===entry.digest)
            save(session.key,{...latest,phase:'accepted',observedPrevious:true,retryAfterRead:false});
          return {state:'previous_content'};
        }
        if (reply.data.state==='conflict' || ['awaiting_recover','recover_attempted'].includes(reply.data.reason))
          return {state:'conflict'};
        if (reply.status===423 && reply.data.state==='hold' && reply.data.reason===undefined) {
          if (!Number.isSafeInteger(entry.postedAt) || Math.abs(Date.now()-entry.postedAt)<30_000) return wait;
          const latest=load(session.key);
          if (!latest || latest.phase!=='pending' || latest.operationId!==entry.operationId ||
              latest.clientRequestId!==entry.clientRequestId || latest.digest!==entry.digest ||
              latest.wireDigest!==entry.wireDigest || latest.postedAt!==entry.postedAt) return blocked;
          const {reportProof:_proof,...unchanged}=latest;
          const editOrigin=latest.editOrigin??{digest:latest.digest,wireDigest:latest.wireDigest,reportHasAttachment:latest.reportHasAttachment};
          const next={...unchanged,digest:session.hash,wireDigest,postedAt:Date.now(),legacyPostRetry:false,photoRejected:false,
            reportHasAttachment:Boolean(report.report_attachment),editOrigin};
          save(session.key,next);
          const answer=await request(session.token,operation,{operationId:next.operationId,clientRequestId:next.clientRequestId,payload:source});
          if (!current(operation,session)) return relogin;
          const renewed=operation==='report' && renewExpiredReport(session,next,answer,reportExit?.renewExpired);
          if (renewed) return renewed;
          if (restoreEditedConflict(session,next,answer)) return {state:'conflict'};
          if (answer?.data.operationId===next.operationId && typeof answer.data.reportProof==='string' &&
              /^[A-Za-z0-9_-]{40,2048}$/.test(answer.data.reportProof)) {
            next.reportProof=answer.data.reportProof;
            save(session.key,next);
          }
          if (permitLegacy && allowsLegacyPost(answer,next)) return dispatchReportLegacy(session,next,reportExit.legacy,true);
          if (operation==='report' && session.group!=='main' && answer?.status===428)
            return recentReport(session,next,source,answer.data);
          return interpret(operation,session,next,answer);
        }
      }
      if (sameReport && entry.photoRejected && reply?.status===423 && reply.data.operationId===entry.operationId &&
          reply.data.state==='hold' && reply.data.reason===undefined) return {state:'photo_reselect'};
      // Cloud does not know this report. Send the same report again under the
      // same IDs; the server replays a saved row instead of adding another.
      // Wait until an earlier POST can no longer be running on the server.
      if (sameReport && (permitLegacy && entry.legacyPostRetry===true ||
          Number.isSafeInteger(entry.postedAt) && Math.abs(Date.now()-entry.postedAt)>=30_000) &&
          reply?.status===423 && reply.data.operationId===entry.operationId &&
          reply.data.state==='hold' && reply.data.reason===undefined) {
        const latest=load(session.key);
        if (!latest || latest.phase!=='pending' || latest.operationId!==entry.operationId ||
            latest.clientRequestId!==entry.clientRequestId || latest.digest!==entry.digest ||
            latest.wireDigest!==entry.wireDigest || latest.postedAt!==entry.postedAt) return blocked;
        const next={...latest,legacyPostRetry:false,postedAt:Date.now()};
        save(session.key,next);
        const answer=await request(session.token,operation,{operationId:next.operationId,clientRequestId:next.clientRequestId,payload:source});
        if (!current(operation,session)) return relogin;
        const renewed=operation==='report' && renewExpiredReport(session,next,answer,reportExit?.renewExpired);
        if (renewed) return renewed;
        if (restoreEditedConflict(session,next,answer)) return {state:'conflict'};
        if (permitLegacy && allowsLegacyPost(answer,next)) return dispatchReportLegacy(session,next,reportExit.legacy,true);
        if (operation==='report' && session.group!=='main' && answer?.status===428)
          return recentReport(session,next,source,answer.data);
        return interpret(operation,session,next,answer);
      }
      const result = interpret(operation, session, entry, reply, true);
      // This read may not have compared the contents. Tell the screen when the completed record holds another report.
      return operation==='report' && result.state==='completed' && entry.digest!==session.hash ?
        {...result,previousReport:true,previousAttachment:entry.reportHasAttachment===true} : notice(result);
    }

    return {
      prepareClosedReport(caseId,prepare) {
        const principal = scope('report');
        if (!principal) return relogin;
        return withRestartLock(principal.key + ':closed:' + caseId,
          ()=>current('report',principal) ? prepare() : relogin);
      },
      async withReservationRestart(identity,currentView,send) {
        const principal = scope('reservation');
        if (!principal) return relogin;
        const session = await draft(principal,identity);
        const key = reservationRestartKey(session.key);
        const marker = () => JSON.parse(storage.getItem(key));
        if (!current('reservation',session) || !currentView()) return wait;
        const existing = marker();
        if (!existing) return send();
        if (existing.startedAt === undefined && !entryFor(session) && reservationNotices.get(key) !== existing.notice) {
          reservationNotices.set(key,existing.notice);
          return {state:'previous_terminated'};
        }
        return withRestartLock(key,async ()=>{
          if (!current('reservation',session) || !currentView()) return wait;
          const restart = marker();
          if (!restart) return send();
          if (entryFor(session)) return send();
          if (restart.startedAt !== undefined) {
            const age = Math.abs(Date.now() - restart.startedAt);
            if (age < 60_000) return {state:'restart_recent'};
            storage.removeItem(key);
            return send();
          }
          if (reservationNotices.get(key) !== restart.notice) {
            reservationNotices.set(key,restart.notice);
            return {state:'previous_terminated'};
          }
          // Keep a short admission receipt if the follow-up finishes before
          // another tab acquires the lock. It contains no operation ID.
          save(key,{...restart,startedAt:Date.now()});
          reservationAdmissions.set(key,restart.notice);
          try { return await send(); }
          finally { reservationAdmissions.delete(key); }
        });
      },
      reservationGas(identity, legacy) {
        return exclusive('reservation',identity,session=>
          companyReservationSubmit(session,identity,{legacy,allowLegacy:true,gas:true}));
      },
      async hasCompanyReservation(identity) {
        const group = reservationCompany(reservationConfig);
        const login = getSession();
        if (!reservationSession(login,group) || !/^\d{4}$/.test(String(login.staffId))) return false;
        const session = {key:recordKey(group+':'+login.staffId,'reservation')};
        if (!companyRecordKeys(session).length) return false;
        const draftSession = await draft(session,identity);
        return Boolean(entryFor(draftSession));
      },
      async reconcileCompanyReservations(caseId) {
        const session = scope('reservation');
        if (!session?.companyReservation) return;
        const keys = companyRecordKeys(session);
        if (!keys.length) return;
        const caseKey = await digest(caseId);
        async function releaseLegacyRecord(key,raw) {
          if (!locks?.request) return;
          const names = await Promise.all(['set_date','snooze','cancel']
            .map(action=>companyReservationLock(session.group,caseId,action)));
          // Older records do not name the action. Skip cleanup if any other
          // tab could still be sending GAS for the case.
          function withLocks(index) {
            if (index === names.length) {
              if (current('reservation',session) && storage.getItem(key) === raw) storage.removeItem(key);
              return;
            }
            return locks.request(names[index],{ifAvailable:true},lock=>lock && withLocks(index+1));
          }
          await withLocks(0);
        }
        for (const key of keys) {
          if (!current('reservation',session)) return;
          const raw = storage.getItem(key);
          let entry;
          try { entry = load(key); } catch { continue; }
          if (!entry || entry.caseKey && entry.caseKey !== caseKey) continue;
          if (entry.phase === 'legacy_started' && entry.caseKey === caseKey) {
            await releaseLegacyRecord(key,raw);
            continue;
          }
          if (companyCloud() && entry.phase === 'cloud_completed') continue;
          if (isPastCompanyCompletion(entry) || hasNoCompanyAcceptance(entry)) {
            storage.removeItem(key);
            continue;
          }
          if (entry.phase !== 'accepted' && entry.phase !== 'pending' && !closedPhases.has(entry.phase)) continue;
          const reply = await request(session.token, 'operations/'+entry.operationId);
          if (current('reservation',session) && reply?.status === 200 && reply.data.state === 'completed' &&
              reply.data.operationId === entry.operationId && storage.getItem(key) === raw) {
            if (companyCloud()) save(key,{...entry,phase:'cloud_completed'});
            else storage.removeItem(key);
          }
        }
      },
      async hasPending(operation, identity, clientRequestId) {
        const session = scope(operation);
        if (!session) return false;
        const draftSession=await draft(session,identity);
        return Boolean(entryFor(draftSession) || operation === 'report' && reportRecord(draftSession,clientRequestId));
      },
      readPreviousReport(identity,clientRequestId,resolution,closedOptions) {
        return exclusive('report',identity,async session=>{
          const previous=reportRecord(session,clientRequestId);
          // The reply to a selected invoice can be lost and the page closed. Its state is read on open as well.
          const unanswered=previous?.entry.phase==='pending' && closedOptions?.askStopped===true;
          if (!previous || !unanswered && !['accepted','manual','terminated'].includes(previous.entry.phase)) return wait;
          if (!unanswered && previous.entry.phase!=='accepted') return status('report',previous.session,previous.entry,undefined,closedOptions);
          let reply;
          if (previous.entry.replacement) {
            const read=await readReplacement(previous.session,previous.entry);
            if (read.result) return read.result;
            previous.entry=read.entry;
            reply=read.reply;
          } else reply=await request(session.token,`operations/${previous.entry.operationId}`);
          if (!current('report',session)) return relogin;
          if (stoppedByRecent(session,previous.entry,reply)) return askStopped(previous.session,closedOptions);
          const reconciled = reconcileClosed('report',previous.session,previous.entry,reply,closedOptions);
          if (reconciled) return reconciled;
          if (reply?.status===200 && reply.data.operationId===previous.entry.operationId &&
              reply.data.state==='completed') {
            if (unanswered) save(previous.session.key,{...previous.entry,phase:'accepted'});
            if (!previous.entry.observedPrevious) return {state:'completed',previousOperationId:previous.entry.operationId};
            if (!locks?.request || typeof resolution?.choose!=='function' || typeof resolution?.replace!=='function' ||
                await resolution.choose()!=='continue') return {state:'previous_content'};
            if (!current('report',session)) return relogin;
            const latest=load(previous.session.key);
            if (!latest?.observedPrevious || latest.phase!=='accepted' ||
                latest.operationId!==previous.entry.operationId || latest.clientRequestId!==clientRequestId ||
                !resolution.replace()) return wait;
            storage.removeItem(previous.session.key);
            return {state:'new_report',previousAttachment:previous.entry.reportHasAttachment===true};
          }
          return interpret('report',previous.session,previous.entry,reply,true);
        },clientRequestId);
      },
      // A person has answered that the stopped report is another, new one. The answer is not stored, so it sends
      // at most once. The new number is kept beside the stopped one before it is sent.
      resendStoppedReport(identity,clientRequestId,{stopped,source,stamp},closedOptions) {
        return exclusive('report',identity,session=>withRestartLock(session.legacyKey+':stopped:'+clientRequestId,async ()=>{
          const prior=reportRecord(session,clientRequestId), report=source?.reportSource;
          if (!prior || report?.report_submission_token!==clientRequestId ||
              report.report_attachment?.mode!=='selected_invoice') return blocked;
          const key=prior.session.key;
          // The question was about this exact record. Another tab, another login or an edit takes the answer away.
          const asked=()=>current('report',session) && closedOptions.current()===true && storage.getItem(key)===stopped;
          const now=await status('report',prior.session,prior.entry,undefined,closedOptions);
          if (now.state!=='recent_confirm' || !asked()) return now;
          const entry=load(key);
          const payload=next=>({reportSource:{...report,report_submission_token:next.clientRequestId,report_submission_at:next.at},
            confirm_new_report:true,replacesOperationId:entry.operationId});
          const snapshot=JSON.stringify(source);
          const later=at=>{
            if (!/^\d{14}$/.test(at)) return null;
            const old=Date.UTC(+at.slice(0,4),+at.slice(4,6)-1,+at.slice(6,8),+at.slice(8,10)-9,+at.slice(10,12),+at.slice(12,14));
            const jst=ms=>new Date(ms+9*3600_000).toISOString().slice(0,19).replace(/\D/g,'');
            const now=Date.now();
            if (!Number.isFinite(old) || jst(old)!==at || old+1000>now+300_000) return null;
            return jst(Math.max(now,old+1000));
          };
          const fresh=async at=>{
            const id={operationId:crypto.randomUUID(),clientRequestId:crypto.randomUUID(),at};
            return {...id,wireDigest:await digest(payload(id))};
          };
          let next=entry.replacement;
          // Do not retire a number on a timeout or an uncertain response.
          if (!next || Math.abs(Date.now()-next.postedAt)>=86_400_000 || await digest(payload(next))!==next.wireDigest) {
            const at=entry.retakeAfter ? later(entry.retakeAfter) : stamp();
            if (!at) return blocked;
            next=await fresh(at);
          }
          if (!asked() || JSON.stringify(source)!==snapshot) return wait;
          let sending,answer;
          for (let attempt=0;attempt<2;attempt++) {
            sending={...entry,phase:'accepted',digest:session.hash,replacement:{...next,postedAt:Date.now()}};
            save(key,sending);
            answer=await request(session.token,'report',{operationId:next.operationId,clientRequestId:next.clientRequestId,payload:payload(next)});
            if (!current('report',session) || answer?.status===401) return relogin;
            const currentAttempt=()=>current('report',session) && storage.getItem(key)===JSON.stringify(sending);
            if (!currentAttempt()) return wait;
            if (!(answer?.status===428 && answer.data?.operationId===next.operationId && answer.data.state==='hold' &&
                answer.data.reason==='submission_second_taken' &&
                Object.keys(answer.data).sort().join(',')==='contract,operationId,reason,state')) break;
            // Only this refusal establishes non-acceptance. Leave the original stopped
            // report in place so a later press asks again, never replaying a refused ID.
            const {replacement,...original}=sending;
            const again={...original,retakeAfter:next.at};
            save(key,again);
            if (attempt===1) return {state:'submission_second_taken'};
            const at=later(next.at);
            if (!at || !closedOptions.current() || JSON.stringify(source)!==snapshot) return blocked;
            next=await fresh(at);
            if (!current('report',session) || !closedOptions.current() || JSON.stringify(source)!==snapshot ||
                storage.getItem(key)!==JSON.stringify(again)) return wait;
          }
          if (answer?.data.operationId!==next.operationId || !holdsReport(answer)) return answer?.status===403 ? {state:'denied'} :
            answer?.status===423 && answer.data.reason==='input_invalid' ? {state:'rejected'} : wait;
          return interpret('report',prior.session,takeReplacement(prior.session,sending),answer);
        }),clientRequestId);
      },
      forgetPreviousReport(identity,clientRequestId,operationId) {
        return exclusive('report',identity,session=>{
          const previous=reportRecord(session,clientRequestId);
          if (previous && previous.entry.operationId===operationId && previous.entry.phase==='accepted') storage.removeItem(previous.session.key);
        },clientRequestId);
      },
      async reportDraftPhase(identity, clientRequestId) {
        const session=scope('report');
        if (!session) return null;
        const draftSession=await draft(session,identity);
        const entry=reportRecord(draftSession,clientRequestId)?.entry;
        return current('report',session) && entry ? (entry.phase === 'accepted' && entry.observedPrevious ? 'previous_content' : entry.phase) : null;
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
      submit({ operation, payload, allowLegacy, legacy, inputIdentity = payload, clientRequestId, confirmationRef, closedOptions, caseScope, renewExpired }) {
        return exclusive(operation, inputIdentity, async session => {
          if (session.companyReservation) return companyReservationSubmit(session,payload,{legacy,allowLegacy});
          const hash = session.hash;
          const wireHash = inputIdentity === payload ? hash : await digest(payload);
          const caseHash = typeof caseScope === 'string' ? await digest(caseScope) : undefined;
          if (!current(operation,session)) return relogin;
          let entry = entryFor(session,true);
          if (clientRequestId !== undefined && !uuid.test(clientRequestId)) return blocked;
          const reportExit=operation==='report'?{source:payload,renewExpired,retryCancelled:()=>true,legacy:allowLegacy===true?legacy:undefined}:undefined;
          if (operation === 'report' && !entry) {
            const prior=reportRecord(session,clientRequestId);
            if (prior) return prior.entry.phase==='legacy_started' ? blocked : status(operation,prior.session,prior.entry,reportExit);
          }
          if (entry && (entry.digest !== hash || !session.companyReservation && entry.phase === 'legacy_started' ||
              clientRequestId !== undefined && entry.clientRequestId !== clientRequestId)) return blocked;
          if (operation === 'report' && entry) return status(operation,session,entry,reportExit);
          if (entry && entry.wireDigest !== wireHash) return blocked;
          if (confirmationRef!==undefined && (operation!=='expense'||entry?.phase!=='duplicate_warning'||
              entry.confirmationRef!==confirmationRef)) return blocked;
          if (entry?.phase==='duplicate_warning') {
            if (confirmationRef===undefined)return status(operation,session,entry);
            const {confirmationRef: _used,...pending}=entry;
            entry={...pending,phase:'pending'};
            save(session.key,entry);
          }
          const firstAttempt = !entry;
          if (closedPhases.has(entry?.phase) || entry?.phase === 'accepted')
            return status(operation,session,entry,undefined,closedOptions);
          if (halted.has(entry?.phase)) return { state: entry.phase };
          if (!current(operation, session)) return relogin;
          if (!entry) {
            if (operation === 'reservation' && closedOptions) {
              const key = reservationRestartKey(session.key);
              const restart = JSON.parse(storage.getItem(key));
              if (restart && reservationAdmissions.get(key) !== restart.notice) {
                reservationNotices.set(key,restart.notice);
                return {state:'previous_terminated'};
              }
            }
            entry = { operationId: crypto.randomUUID(), clientRequestId: clientRequestId ?? crypto.randomUUID(), digest: hash,
              wireDigest: wireHash, phase: 'pending' };
            if (operation==='report') {
              entry.postedAt=Date.now();
              if (payload?.reportSource?.report_attachment) entry.reportHasAttachment=true;
            }
            if (operation==='expense' && payload?.expenseSource) entry.expenseStartedAt=Date.now();
            if (operation === 'expense' && payload?.logicalKind === 'expense.submit' && Object.keys(payload).length === 2 &&
                /^[a-f0-9]{64}$/.test(payload.submissionDigest ?? '')) entry.expenseDigest = payload.submissionDigest;
            if (caseHash) entry.caseScope = caseHash;
            save(session.key, entry);
          }
          const reply = await request(session.token, operation, { operationId: entry.operationId, clientRequestId: entry.clientRequestId,
            payload:commandInput(entry,payload),...(confirmationRef===undefined?{}:{confirmationRef}) });
          if (!current(operation, session)) return relogin;
          const renewed=operation==='report' && renewExpiredReport(session,entry,reply,renewExpired);
          if (renewed) return renewed;
          if (operation==='report' && session.group!=='main' && reply?.status===428)
            return recentReport(session,entry,payload,reply.data);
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
      async readClosedOnOpen(operation, caseScope, options) {
        const principal = scope(operation);
        if (!principal || principal.companyReservation || operation === 'report') return wait;
        const caseHash = await digest(caseScope);
        const candidates = [];
        for (let i=0; i<storage.length; i++) {
          const key = storage.key(i);
          if (key !== principal.key && !key?.startsWith(principal.key+':')) continue;
          const entry = load(key);
          if (entry?.phase !== 'manual') continue;
          if (entry.caseScope === caseHash) candidates.push({key,entry});
        }
        // Old records have no case fingerprint; a press reads them by their input instead.
        if (candidates.length !== 1 || !current(operation,principal) || !options.current()) return wait;
        const {key, entry} = candidates[0];
        const run = async () => {
          if (!current(operation,principal) || !options.current() ||
              JSON.stringify(load(key)) !== JSON.stringify(entry)) return wait;
          return status(operation,{...principal,key},entry,undefined,options);
        };
        return locks?.request ? locks.request(key,{ifAvailable:true},lock => lock ? run() : wait) : run();
      },
      readStatus(operation, expectedPayload, clientRequestId, reportExit, statusContext) {
        return exclusive(operation, expectedPayload, async session => {
          // The fifth argument is the waiting view for a company reservation,
          // and closedOptions for every other caller.
          const reservationView = session.companyReservation ? statusContext : undefined;
          if (reservationView) {
            const watch = reservationWatches.get(reservationView);
            if (!session.companyReservation || !watch || watch.session.key !== session.key ||
                !current(operation,watch.session)) return relogin;
            const entry = load(session.key);
            // A waiting view owns its original receipt, even after another
            // tab has replaced the draft. Detached reads never write it.
            return status(operation,session,sameReservationEntry(entry,watch.entry) ? entry : watch.entry);
          }
          const entry = entryFor(session,true);
          if (entry) {
            if (entry.phase==='legacy_started' && !session.companyReservation) return operation==='report' ? {state:'legacy_unknown'} : blocked;
            return status(operation, session, entry,reportExit,statusContext);
          }
          const prior=operation==='report' ? reportRecord(session,clientRequestId) : null;
          if (!prior) return blocked;
          return prior.entry.phase==='legacy_started' ? {state:'legacy_unknown'} : status(operation,prior.session,prior.entry,reportExit,statusContext);
        },clientRequestId);
      },
      resumeExpense(inputIdentity, allowRetry, sourcePayload, closedOptions) {
        return exclusive('expense', inputIdentity, async session => {
          const entry = entryFor(session,true);
          if (!entry || entry.phase === 'legacy_started') return blocked;
          if (halted.has(entry.phase) || allowRetry !== true || !entry.retryAfterRead) return status('expense', session, entry,undefined,closedOptions);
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

  const api = Object.freeze({ mode, screenGroup, reportGroup, reservationCompany, reservationSession, hasPending, create, poll });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ECOPITA_S4_COMMAND = api;
})(globalThis);
