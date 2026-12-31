window.ECOPITA_SITE = {"group":"crown","baseUrl":"https://crown-eco.github.io","reportPhotoEnabled":true};
window.ECOPITA_SITE.orderDocumentRead = true;
if (window.ECOPITA_SITE.group === 'main') window.ECOPITA_DOCUMENT_COMMAND = {enabled:true,siteSlot:'main',groupId:'main'};
if (window.ECOPITA_SITE.group === 'main') window.ECOPITA_LATENCY_CLOUD_URL = 'https://portal-shadow-mhfanijn6a-an.a.run.app/v1/latency-browser';
if (window.ECOPITA_SITE?.group === 'main') window.ECOPITA_ORDER_COMMAND = {enabled:true, mode:'primary', baseUrl:'https://portal-shadow-mhfanijn6a-an.a.run.app'};
if (window.ECOPITA_SITE?.group === 'main') window.CONSENT_PHOTO_STAGE_BASE_URL = 'https://db-read-68jgmyu8.an.gateway.dev';
if (window.ECOPITA_SITE?.group === 'main') window.CONSENT_PHOTO_CLOUD_STAGE = true;
if (window.ECOPITA_SITE && window.ECOPITA_SITE.group === 'main') window.ECOPITA_FORM_READ_SITE = {baseUrl:'https://portal-shadow-mhfanijn6a-an.a.run.app',siteSlot:'main',timeoutMs:5000,enabled:{quote_lookup:true,reserve_lookup:true,receipt_lookup:false,lookup:true,duplicate_guard_lookup:true,staff_lookup:true}};

// Site identity is a display hint; the server independently authorizes every group read.
(function(root) {
  'use strict';
  var MAIN_URL = '';
  var AUTH_URL = 'https://script.google.com/macros/s/AKfycbyvjri6i0fe11hzfoqfhSxWCsn1aP2WyT9ELZOzNMrVyEOx-ZsKqlhJQONzlaFLmPw/exec';
  var revoked = Object.create(null);
  var siteFetch = root.fetch;
  if (siteFetch) root.fetch = function(url, options) {
    if (root.ECOPITA_SITE_BLOCKED) return Promise.reject(new Error('このサイトは使えません。'));
    return siteFetch.call(this, url, options);
  };

  // Explicit user logout only. Keep site-mismatch and auth-error guards unchanged.
  var logoutToken = null, logoutPending = null;
  root.ECOPITA_LOGOUT_DIRECT_ENABLED = function() { return root.ECOPITA_LOGOUT_DIRECT === true; };
  root.ECOPITA_LOGOUT_UNCONFIRMED = function() {
    root.alert('ログアウトを確認できませんでした。もう一度お試しください。');
  };
  function logoutPost_(url,body,milliseconds,redirect) {
    var timer, controller = new AbortController();
    var timeout = new Promise(function(resolve) {
      timer = setTimeout(function() { resolve({outage:true}); controller.abort(); }, milliseconds);
    });
    var request = Promise.resolve().then(function() {
      return siteFetch.call(root,url,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},
        body:JSON.stringify(body),cache:'no-store',credentials:'omit',redirect:redirect,
        referrerPolicy:'no-referrer',keepalive:true,signal:controller.signal});
    }).then(async function(response) {
      if (response.status >= 500) return {outage:true};
      if (!response.ok) return {confirmed:false};
      try {
        var result=await response.json();
        return {confirmed:result && result.ok === true && (redirect === 'follow' || result.status === 'revoked'),
          linked:result && result.ok === true && result.status === 'linked',
          family:result && result.ok === true && result.family_status === 'revoked'};
      } catch (_) { return {confirmed:false}; }
    },function() { return {confirmed:false}; });
    return Promise.race([request,timeout]).finally(function() { clearTimeout(timer); });
  }
  root.ECOPITA_LINK_BROWSER_TOKENS=async function(previous,token){
    try{
      var target=new URL(root.ECOPITA_LOGOUT_CLOUD_URL);
      if(target.protocol!=='https:' || target.username || target.password || target.search || target.hash ||
         target.pathname!=='/v1/logout' || !/^[a-f0-9]{64}$/.test(previous) || !/^[a-f0-9]{64}$/.test(token)) return false;
      var result=await logoutPost_(target.href,{previous:previous,token:token},5500,'error');
      return result.linked===true;
    }catch(_){return false;}
  };
  async function directLogout_(token) {
    var start=performance.now(), outcome='unconfirmed';
    try {
      var target=new URL(root.ECOPITA_LOGOUT_CLOUD_URL);
      if(target.protocol!=='https:' || target.username || target.password || target.search || target.hash ||
         target.pathname!=='/v1/logout') return false;
      if(typeof token!=='string' || !token || token.length>4096) return false;
      var result=await logoutPost_(target.href,{token:token},5500,'error');
      if (result.confirmed === true) { outcome='cloud'; return true; }
      if (!result.outage || root.ECOPITA_LOGOUT_OUTAGE_FALLBACK === false) return false;
      var portalUrl='https://script.google.com/macros/s/AKfycbyWAsYrvJs4ihH046NL-tIzUBsPM7rOdm0MSdKjptR9KliR6Et0SvS_2z_egd4I7476FQ/exec';
      var body={form_type:'portal_login',action:'logout',sessionToken:token};
      outcome='fallback_unconfirmed';
      var system=await logoutPost_(AUTH_URL,body,7500,'follow');
      var portal=await logoutPost_(portalUrl,{form_type:'portal_login',action:'browser_logout',sessionToken:token,site:root.ECOPITA_SITE.group},7500,'follow');
      if (system.confirmed === true && portal.confirmed === true && (system.family === true || portal.family === true)) {
        outcome='fallback_confirmed';
        return true;
      }
      return false;
    } catch (_) { return false; }
    finally {
      try { root.dispatchEvent(new CustomEvent('ecopita:logout-completion',{detail:{
        outcome:outcome,site:root.ECOPITA_SITE.group,elapsed_ms:Math.round(performance.now()-start)
      }})); } catch (_) {}
    }
  }

  root.ECOPITA_LOGOUT_SERVERS = function(token) {
    if (!token) return Promise.resolve();
    if (logoutPending && logoutToken === token) return logoutPending;
    logoutToken = token;
    if (root.ECOPITA_LOGOUT_DIRECT_ENABLED()) {
      logoutPending=directLogout_(token).finally(function(){ if (logoutToken===token) {logoutToken=null;logoutPending=null;} });
      return logoutPending;
    }
    var portalUrl = 'https://script.google.com/macros/s/AKfycbyWAsYrvJs4ihH046NL-tIzUBsPM7rOdm0MSdKjptR9KliR6Et0SvS_2z_egd4I7476FQ/exec';
    // A timeout releases the browser wait; it cannot stop a running GAS handler.
    function send(url) {
      return new Promise(function(resolve) {
        var settled = false;
        var timer = setTimeout(done, 7500);
        function done() { if (settled) return; settled = true; clearTimeout(timer); resolve(); }
        try { Promise.resolve(siteFetch.call(root, url, {redirect:'follow', keepalive:true})).then(done, done); }
        catch (e) { done(); }
      });
    }
    try {
      var payload = {action:'logout', sessionToken:token};
      var encoded = root.btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
      logoutPending = send(AUTH_URL + '?_portal_data=' + encodeURIComponent(encoded)).then(function() {
        return send(portalUrl + '?mode=logout&token=' + encodeURIComponent(token));
      });
    } catch (e) { logoutPending = Promise.resolve(); }
    return logoutPending;
  };
  root.ECOPITA_SITE_URL = function(value) {
    if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return '';
    value = value.trim().replace(/\/+$/, '');
    if (/[\s\\?#]/.test(value)) return '';
    var parts = /^https:\/\/([A-Za-z0-9.-]+)(?::([0-9]+))?((?:\/[A-Za-z0-9_~.-]+)*)$/.exec(value);
    if (!parts || parts[1].length > 253 || parts[1].split('.').some(function(label) { return label.length > 63 || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label); }) ||
        parts[2] && (Number(parts[2]) < 1 || Number(parts[2]) > 65535) || /\/(?:\.|\.\.)(?:\/|$)/.test(parts[3])) return '';
    try {
      var url = new URL(value);
      if (url.hostname !== parts[1].toLowerCase()) return '';
      return url.origin + url.pathname.replace(/\/+$/, '');
    } catch(e) { return ''; }
  };
  root.ECOPITA_SITE_ADMIN_GROUPS = function(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(function(id, index, all) {
      return typeof id === 'string' && /^[a-z0-9_]+$/.test(id) && id !== 'main' && all.indexOf(id) === index;
    });
  };
  root.ECOPITA_SITE_GROUP_ADMIN = function(session) {
    if (!session) return false;
    if (Array.isArray(session.adminGroupIds) && root.ECOPITA_SITE.group !== 'main') {
      return root.ECOPITA_SITE_ADMIN_GROUPS(session.adminGroupIds).indexOf(root.ECOPITA_SITE.group) >= 0;
    }
    return session.groupAdmin === true;
  };
  root.ECOPITA_SITE_NOTICE = function(session) {
    if (!session) return false;
    var admin = session.isAdmin === true || String(session.role || '').toLowerCase() === 'admin';
    var group = typeof session.groupId === 'string' ? session.groupId.trim().toLowerCase() : 'main';
    if (!/^[a-z0-9_]+$/.test(group)) group = 'main';
    var managed = root.ECOPITA_SITE_ADMIN_GROUPS(session.adminGroupIds).indexOf(root.ECOPITA_SITE.group) >= 0;
    if (!root.ECOPITA_SITE_BLOCKED && (admin || group === root.ECOPITA_SITE.group || managed)) return false;
    root.ECOPITA_SITE_BLOCKED = true;
    root.ECOPITA_SESSION = null;
    try { root.localStorage.removeItem('ecopita_session'); } catch(e) {}
    // Both deployments use the same session ledger. Revoke once, even if several
    // pending login responses or initialization paths reach this guard.
    if (session.token && !revoked[session.token]) {
      revoked[session.token] = true;
      try {
        var payload = { action: 'logout', sessionToken: session.token };
        var encoded = root.btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
        siteFetch.call(root, AUTH_URL + '?_portal_data=' + encodeURIComponent(encoded), { redirect: 'follow', keepalive: true }).catch(function() {});
      } catch(e) {}
    }
    var doc = root.document;
    if (!doc.getElementById('ecopita-site-block-style')) {
      var style = doc.createElement('style');
      style.id = 'ecopita-site-block-style';
      style.textContent = 'body > :not(#ecopita-site-notice){display:none!important}body > #ecopita-site-notice{display:block!important}';
      doc.head.appendChild(style);
    }
    var target = group === 'main' ? MAIN_URL : root.ECOPITA_SITE_URL(session.groupSiteUrl);
    function render() {
      if (doc.getElementById('ecopita-site-notice')) return;
      var box = doc.createElement('div');
      box.id = 'ecopita-site-notice';
      box.setAttribute('role', 'status');
      box.style.cssText = 'position:relative;z-index:100000;padding:18px;margin:12px;border:2px solid #0f766e;border-radius:12px;background:#fff;color:#18212f;font:16px/1.6 sans-serif;';
      var message = doc.createElement('p');
      message.textContent = target ? 'このサイトは使えません。こちらからログインしてください。' : 'このサイトは使えません。ログイン先のURLを管理者に確認してください。';
      box.appendChild(message);
      if (target) {
        var link = doc.createElement('a');
        link.href = target + '/login.html';
        link.textContent = target + '/login.html';
        box.appendChild(link);
      }
      doc.body.insertBefore(box, doc.body.firstChild);
    }
    if (root.document.body) render();
    else root.document.addEventListener('DOMContentLoaded', render, { once: true });
    return true;
  };
})(window);

// Form beacon (stage I): after a form lookup the page sends one observation request. Remove this line to stop.
window.ECOPITA_FORM_BEACON = { enabled: true, mode: 'pilot', limit: 20 };
window.ECOPITA_LOGIN_CLOUD_URL = "https://plan2-control-68jgmyu8.an.gateway.dev/v1/login";
if (window.ECOPITA_SITE && window.ECOPITA_SITE.group !== 'main') window.ECOPITA_COMPANY_LOGIN_CLOUD_URL = "https://plan2-control-68jgmyu8.an.gateway.dev/v1/login";
// Report photo (paper slip): stage the photo to db-write when selected; main site only. Remove this line to stop.
if (window.ECOPITA_SITE && window.ECOPITA_SITE.reportPhotoEnabled === true) window.REPORT_PHOTO_CLOUD_STAGE = true;
window.ECOPITA_CARD_PAY = { mode: 'live', endpoint: 'https://portal-shadow-mhfanijn6a-an.a.run.app/v1/card-pay' };

window.ECOPITA_COMPANY_DASHBOARD_F5 = {mode:'shadow',origin:'https://portal-shadow-mhfanijn6a-an.a.run.app'};

window.ECOPITA_MAIN_SCREEN_READS = Object.freeze({
  portal: {mode:'off',origin:''}, reward: {mode:'off',origin:''},
  cases: {mode:'off',origin:''}, contract_list: {mode:'off',origin:''}
});

(function(root) {
  'use strict';
  var LABEL = "Crown";
  function mark() {
    try {
    var doc = root.document;
    if (doc.title.indexOf('【' + LABEL + '】') !== 0) doc.title = '【' + LABEL + '】' + doc.title;
    if (!doc.body || doc.getElementById('ecopita-group-site-band')) return;
    var band = doc.createElement('div');
    band.id = 'ecopita-group-site-band';
    band.textContent = LABEL + ' 用のサイトです';
    band.style.cssText = 'display:block;margin:0;padding:6px 12px;background:#7c2d12;color:#fff;font:bold 14px/1.4 sans-serif;text-align:center;letter-spacing:.05em;';
    doc.body.insertBefore(band, doc.body.firstChild);
    } catch (e) {}
  }
  try {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', mark, { once: true });
    else mark();
  } catch (e) {}
})(window);
window.ECOPITA_ORDER_COMMAND = JSON.parse("{\"enabled\":true,\"mode\":\"primary\",\"siteSlot\":\"site_2\",\"groupId\":\"crown\",\"baseUrl\":\"https://portal-shadow-mhfanijn6a-an.a.run.app\"}");
window.CONSENT_PHOTO_STAGE_BASE_URL = JSON.parse("\"https://db-read-68jgmyu8.an.gateway.dev\"");
window.CONSENT_PHOTO_CLOUD_STAGE = JSON.parse("true");
window.ECOPITA_FORM_READ_SITE = JSON.parse("{\"enabled\":{\"quote_lookup\":true,\"reserve_lookup\":true},\"siteSlot\":\"site_2\",\"groupId\":\"crown\",\"baseUrl\":\"https://portal-shadow-mhfanijn6a-an.a.run.app\",\"timeoutMs\":5000}");
window.ECOPITA_DOCUMENT_SCREEN_READS = JSON.parse("{\"crown\":{\"quote_lookup\":\"compare\",\"staff_lookup\":\"compare\",\"staff_flags\":\"compare\",\"coupon_lookup\":\"compare\",\"contract_list\":\"compare\"}}");

// 0353 company reads. Change only the reviewed company/operation cell for rollout.
(function(root) {
  'use strict';
  var modes = {
    site_2: {portal:'primary', receipt_lookup:'primary', cases:'primary', reward:'primary', company_dashboard:'primary', contract_list:'primary'},
    site_3: {portal:'off', receipt_lookup:'off', cases:'off', reward:'off', company_dashboard:'off', contract_list:'off'}
  };
  var groups = {crown:'site_2', kusou:'site_3'};
  var service = 'https://portal-shadow-mhfanijn6a-an.a.run.app';
  function slot(group) {
    var site = root.ECOPITA_SITE, config = root.ECOPITA_FORM_READ_SITE;
    if (!site || !config || config.baseUrl !== service || site.baseUrl !== root.location.origin) return null;
    if (site.group === 'main') {
      return root.location.origin === 'https://hg-eco.github.io' && config.siteSlot === 'main'
        && Object.hasOwn(groups, group) ? groups[group] : null;
    }
    if (group && group !== site.group) return null;
    return Object.hasOwn(groups, site.group) && config.siteSlot === groups[site.group] &&
      config.groupId === site.group ? config.siteSlot : null;
  }
  function mode(op, group) {
    // This release is for crown. Invalid local site/session data must not select GAS.
    if (op === 'receipt_lookup' && ['db','paused'].includes(modes.site_2.receipt_lookup)) {
      return modes.site_2.receipt_lookup;
    }
    var target = slot(group);
    var flag = target && Object.hasOwn(modes[target], op) ? modes[target][op] : 'off';
    if (op === 'contract_list' && root.ECOPITA_SITE?.group === 'main') return 'off';
    return flag;
  }
  function liveToken(token) {
    try {
      var session = JSON.parse(root.localStorage.getItem('ecopita_session'));
      return !!token && session?.token === token && !!session.staffId && (Number(session.expiresAt) || Date.parse(session.expiresAt)) > Date.now();
    } catch (_) { return false; }
  }
  function valid(op, p, v, group) {
    if (op === 'contract_list') {
      if (v?.ok === true) return v.case_id_valid === true && Array.isArray(v.contracts) &&
        Array.isArray(v.versions) && typeof v.has_completion === 'boolean';
      return v?.ok === false && (v.case_id_valid === false ||
        v.case_id_valid === true && v.error === '該当する契約・見積書が見つかりません');
    }
    if (!v || v.ok !== true) return false;
    if (op === 'cases') return Array.isArray(v.rows) && typeof v.is_admin === 'boolean';
    if (op === 'portal') return Array.isArray(v.rows) && Array.isArray(v.viewableMembers) && typeof v.is_admin === 'boolean';
    if (op === 'company_dashboard') return v.mode === 'group' && v.group?.id === group && Array.isArray(v.ranking) && !!v.period;
    if (op === 'reward') {
      if (p.action === 'access') return typeof v.canViewGroupReward === 'boolean';
      if (p.action === 'viewReferree') return Array.isArray(v.weeks) && v.groupId === group && v.viewStaffId === p.referreeStaffId;
      return v.groupReward === true && v.groupId === group && Array.isArray(v.weeks) && typeof v.startDate === 'string';
    }
    return false;
  }
  function exactContractRecord(value, keys) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.keys(value).length === keys.length && keys.every(function(key){return Object.hasOwn(value,key);});
  }
  function companyContractPrimaryDto(value) {
    if (!valid('contract_list',null,value)) return false;
    if (!value.ok) return exactContractRecord(value,['ok','case_id_valid','error']) && typeof value.error === 'string';
    function fields(row,strings,numbers,others) {
      return exactContractRecord(row,strings.concat(numbers,others)) &&
        strings.every(function(key){return typeof row[key] === 'string';}) &&
        numbers.every(function(key){return Number.isFinite(row[key]);});
    }
    function items(rows, quoteMeta) {
      return Array.isArray(rows) && rows.every(function(row, index) {
        var extra = quoteMeta && index === 0 && row !== null && typeof row === 'object' ?
          ['_amount_snapshot','_amount_sources'].filter(function(key){return Object.hasOwn(row,key);}) : [];
        return extra.every(function(key){var meta = row[key];return meta !== null && typeof meta === 'object' && !Array.isArray(meta);}) &&
          fields(row,['name'],['price','qty','subtotal'],extra);
      });
    }
    function validSummary(summary) {
      return summary === null || (
        fields(summary,['transferTotalFormatted','splitTotalFormatted','transferDeadline','transferName'],
          ['transferTotal','settledTotal','splitTotal','totalInc','amountDiff'],['rows','hasBreakdown','hasTransfer','hasAmountMismatch']) &&
        ['hasBreakdown','hasTransfer','hasAmountMismatch'].every(function(key){return typeof summary[key] === 'boolean';}) &&
        Array.isArray(summary.rows) && summary.rows.every(function(row) {
          return fields(row,['method','label','status','amountFormatted','deadlineText','transferNameText'],
            ['amount_inc'],['deadlines','transferNames','isTransfer']) &&
            typeof row.isTransfer === 'boolean' && [row.deadlines,row.transferNames].every(function(entries) {
              return Array.isArray(entries) && entries.every(function(entry){return typeof entry === 'string';});
            });
        })
      );
    }
    return exactContractRecord(value,['ok','case_id_valid','contracts','versions','has_completion']) &&
      value.contracts.every(function(row) {
        return fields(row,['contract_id','datetime','name','items_text','payment','transfer_deadline','transfer_name'],
          ['amount','amount_ex'],['items','payment_splits','paymentSummary']) && items(row.items) &&
          Array.isArray(row.payment_splits) && row.payment_splits.every(function(split) {
            return fields(split,['method','deadline','transfer_name'],['amount_inc'],[]);
          }) && validSummary(row.paymentSummary);
      }) && value.versions.every(function(row) {
        return fields(row,['doc_type','expiry','note','coupon','staff_id','created'],['ver'],['items']) &&
          Number.isSafeInteger(row.ver) && ['見積書','診断見積書'].includes(row.doc_type) && items(row.items, true);
      });
  }
  function load(op, group, token, payload, current, existing, receiptGasBaseline) {
    var flag = mode(op, group);
    if (op === 'receipt_lookup' && (flag === 'db' || flag === 'paused')) {
      return (async function() {
        var failed = {ok:false,companyReadBlocked:true};
        function live() {
          return !root.ECOPITA_SITE_BLOCKED && slot(group) === 'site_2' && root.ECOPITA_SITE.group === 'crown' &&
            liveToken(token) && current();
        }
        try {
          if (flag === 'paused' || !live() || !root.S2FormRead.validCase(payload.case_id)) return failed;
          var response = await read();
          if (!live()) return failed;
          if (response.status === 401) {
            var refusal = await response.json();
            if (refusal?.reason === 'session_invalid' && live() && !root._ecopitaReloginShown &&
                typeof root.ECOPITA_RELOGIN === 'function') {
              root._ecopitaReloginShown = true;
              root.ECOPITA_RELOGIN();
            }
            return failed;
          }
          if (response.status === 403) return {ok:false,companyReadBlocked:true,caseDenied:true};
          if (response.status !== 200) return failed;
          var body = await response.json();
          if (!live() || body?.contract !== 'f5-fake-v1' || body.mode !== 'db' || body.state !== 'ready') return failed;
          var value = body.value;
          if (value?.ok !== true || value.case_id_valid !== true || value.case_id !== payload.case_id) return failed;
          if (value.can_issue === false && Array.isArray(value.paid_rows) && !value.paid_rows.length &&
              ['発行済み','着金確認待ち','紙伝票の確認待ち','書類が必要'].includes(value.warning)) {
            return {ok:true,case_id_valid:true,case_id:payload.case_id,can_issue:false,warning:value.warning,paid_rows:[]};
          }
          var dto = root.S2FormRead.companyReceipt(value,payload.case_id);
          // Match the DB projector. An aggregate receipt can cover multiple payment rows.
          function validReceiptRow(row) {
            if (row.already_receipted === false && row.receipt_identity_state === 'no') {
              return row.receipt_id === '' && row.receipt_originals.length === 0;
            }
            if (row.already_receipted !== true || row.receipt_identity_state !== 'yes' ||
                !Number.isSafeInteger(dto.existing_receipt_count) || dto.existing_receipt_count < 1 ||
                row.receipt_originals.length !== 1) return false;
            var original = row.receipt_originals[0];
            return typeof row.receipt_id === 'string' && /^RC-\d{6}-\d{4}-[A-Z0-9]{3}$/.test(row.receipt_id) &&
              original.receipt_id === row.receipt_id &&
              [original.tax_ex, original.tax, original.total_inc].every(function(n){ return Number.isSafeInteger(n) && n >= 0; }) &&
              original.tax_ex + original.tax === original.total_inc;
          }
          if (dto.can_issue !== true || dto.doc_requirement_met !== true || !dto.paid_rows.length ||
              !dto.paid_rows.every(validReceiptRow)) return failed;
          return dto;
        } catch (_) { return failed; }
      })();
    }
    if (op === 'receipt_lookup' && /^(?:CP|EC|HC)-00000000$/.test(payload.case_id)) return existing();
    if (flag !== 'primary' && flag !== 'shadow') return existing();
    var target = slot(group);
    function active() { return !root.ECOPITA_SITE_BLOCKED && slot(group) === target && liveToken(token) && current(); }
    function denied() { return {ok:false,error:'permission_denied',companyReadBlocked:true}; }
    if (!active()) return flag === 'shadow' ? existing() : denied();
    async function read() {
      var headers = {'Content-Type':'application/json','X-Read-Contract':'f5-fake-v1',
        'X-Request-ID':root.crypto.randomUUID(), Authorization:'Bearer '+token};
      if (root.ECOPITA_SITE.group === 'main') headers['X-Company-Site'] = target;
      return root.fetch(service+'/interface/f5/company/read/'+op, {
        method:'POST',headers:headers,mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        cache:'no-store',signal:AbortSignal.timeout(flag === 'db' ? 6000 : 10000),body:JSON.stringify({operation:op,payload:payload})
      });
    }
    if (flag === 'shadow') {
      var baseline = existing();
      if (op === 'receipt_lookup' && root.ECOPITA_SITE.group !== 'main' && ['site_2','site_3'].includes(target) &&
          typeof receiptGasBaseline === 'function') {
        var receiptFields = ['ok','case_id_valid','can_issue','doc_requirement_met','paper_slip','warning',
          'name','recipient_name','email','cc_emails','tel','address','equipment','staff_id','customer_type',
          'company_name','contact_name','contract_ids','contract_doc_nos','estimate_doc_nos','invoice_doc_nos',
          'service_date','service_date_jp','default_receipt_site','default_receipt_work','default_receipt_proviso_base',
          'paid_rows','aggregate_available','existing_receipt_count','paid_total_inc','default_payment_method'];
        function receiptSnapshot(value) {
          if (value?.ok !== true || value.case_id !== payload.case_id) return null;
          var dto = root.S2FormRead.companyReceipt(value,payload.case_id);
          return receiptFields.map(function(key){return JSON.stringify(canonical(dto[key]));});
        }
        var receiptLegacy = Promise.resolve(baseline).then(function(value) {
          if (!receiptGasBaseline()) return null;
          if (value?.ok === false && value.retryable !== true &&
              (['group_site_forbidden','permission_denied'].includes(value.reason) ||
                ['TARGET_ACCESS_REVOKED','権限がありません'].includes(value.error))) return 'denied';
          return receiptSnapshot(value);
        }).catch(function(){return null;});
        Promise.resolve().then(async function() {
          if (!active()) return;
          var response = await read();
          if (response.status !== 200) return;
          var cloud = await response.json();
          if (cloud?.contract !== 'f5-fake-v1' || cloud.state !== 'ready' || cloud.mode !== 'shadow' ||
              typeof cloud.comparison_id !== 'string' ||
              !/^[A-Za-z0-9_-]{32,1024}\.[a-f0-9]{64}$/.test(cloud.comparison_id)) return;
          var right = receiptSnapshot(cloud.value);
          var left = await receiptLegacy;
          if (!right || !left || !active()) return;
          var differences = left === 'denied' ? ['ok'] : receiptFields.filter(function(key,index) {
            return left[index] !== right[index];
          });
          await root.fetch(service+'/interface/f5/company/read/receipt_lookup/compare', {
            method:'POST',headers:{'Content-Type':'application/json','X-Read-Contract':'f5-fake-v1',
              'X-Request-ID':root.crypto.randomUUID(),Authorization:'Bearer '+token},
            mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
            signal:AbortSignal.timeout(5000),body:JSON.stringify({
              operation:op,payload:{differences:differences,comparison_id:cloud.comparison_id}
            })
          });
        }).catch(function(){});
        return baseline;
      }
      if (op === 'contract_list') {
        var contractFields = ['contracts','versions','has_completion','case_id_valid','ok','error'];
        function contractSnapshot(value) {
          return valid(op,payload,value,group)
            ? contractFields.map(function(key){return JSON.stringify(canonical(value[key]));}) : null;
        }
        var contractLegacy = Promise.resolve(baseline).then(contractSnapshot).catch(function(){return null;});
        Promise.resolve().then(async function() {
          if (!active()) return;
          var response = await read();
          if (![200,503].includes(response.status)) return;
          var cloud = await response.json();
          if (!active() || cloud?.contract !== 'f5-fake-v1') return;
          var outcome;
          if (response.status === 503 && cloud.state === 'blocked' && cloud.reason === 'source_unavailable') {
            outcome = 'cloud_503';
          } else if (response.status === 200 && cloud.state === 'ready' && cloud.mode === 'shadow') {
            var cloudSnapshot = contractSnapshot(cloud.value);
            var legacySnapshot = await contractLegacy;
            if (!legacySnapshot || !cloudSnapshot) return;
            outcome = legacySnapshot.every(function(value,index){return value===cloudSnapshot[index];}) ? 'match' : 'differ';
          }
          if (!outcome || !active()) return;
          await root.fetch(service+'/interface/f5/company/read/contract_list/compare', {
            method:'POST',headers:{'Content-Type':'application/json','X-Read-Contract':'f5-fake-v1',
              'X-Request-ID':root.crypto.randomUUID(),Authorization:'Bearer '+token},
            mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
            signal:AbortSignal.timeout(5000),body:JSON.stringify({operation:'contract_list',payload:{outcome:outcome}})
          });
        }).catch(function(){});
        return baseline;
      }
      if (op === 'reward' && root.ECOPITA_SITE.group !== 'main' &&
          ['bootstrap','changeDate','viewReferree'].includes(payload.action)) {
        var rewardAction = payload.action;
        var rewardFields = ['ok','groupReward','readOnly','groupId','groupAdmin','isAdmin','royaltyLabel',
          'groupRoyaltyLabel','referrerLabel','referreeLabel','referralSheetName','staffId','displayName',
          'viewStaffId','refName','startDate','viewableMembers','weeks','referrees','referralReward','rateIssues','rateWarnings'];
        function rewardCanonical(value) {
          if (Array.isArray(value)) return value.map(rewardCanonical);
          if (value && typeof value === 'object') return Object.fromEntries(
            Object.keys(value).sort().map(key => [key,rewardCanonical(value[key])]));
          return value;
        }
        function rewardSnapshot(value) {
          if (value?.ok === true) return rewardFields.map(key => JSON.stringify(rewardCanonical(value[key])));
          if (value?.ok !== false || value.retryable === true) return null;
          var code = value.reason || value.error;
          return ['group_site_forbidden','permission_denied','session_revoked','session_expired','auth_version_changed',
            'TARGET_ACCESS_REVOKED','セッション無効。再ログインしてください','ログインが必要です',
            'セッション期限切れ。再ログインしてください','権限が変更されました。再ログインしてください',
            '再ログインしてください'].includes(code) ? 'denied' : null;
        }
        var rewardLegacy;
        try {
          rewardLegacy = baseline && typeof baseline.then === 'function'
            ? baseline.then(rewardSnapshot).catch(function() { return null; }) : rewardSnapshot(baseline);
        } catch (_) { rewardLegacy = null; }
        Promise.resolve().then(async function() {
          if (!active()) return;
          var response = await read();
          if (response.status !== 200) return;
          var cloud = await response.json();
          if (cloud?.contract !== 'f5-fake-v1' || cloud.state !== 'ready' || cloud.mode !== 'shadow' ||
              typeof cloud.value?.f5_compare_id !== 'string' || !valid(op,payload,cloud.value,group)) return;
          var legacy = await rewardLegacy;
          if (!legacy || !active()) return;
          var binding = {action:rewardAction,comparison_id:cloud.value.f5_compare_id};
          if (legacy === 'denied') binding.outcome = 'gas_denied';
          else binding.differences = rewardFields.filter((key,index) =>
            legacy[index] !== JSON.stringify(rewardCanonical(cloud.value[key])));
          await root.fetch(service+'/interface/f5/company/read/reward/compare', {
            method:'POST',headers:{'Content-Type':'application/json','X-Read-Contract':'f5-fake-v1',
              'X-Request-ID':root.crypto.randomUUID(),Authorization:'Bearer '+token},
            mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
            cache:'no-store',signal:AbortSignal.timeout(5000),body:JSON.stringify({operation:op,payload:binding})
          });
        }).catch(function() {});
        return baseline;
      }
      var common = ['ok','is_admin','selectedStaffId','viewableMembers','rows','groupId','groupAdmin',
        'groupViewAll','royaltyLabel','groupRoyaltyLabel','preview_as','preview_viewers','groupRewardHidden'];
      var fields = op === 'portal' ? common.concat(['staff_name','summary','global_summary','payment_summary','groups']) :
        op === 'cases' ? common : null;
      if (!fields || root.ECOPITA_SITE.group === 'main') {
        Promise.resolve().then(function() { if (active()) return read(); }).catch(function(){});
        return baseline;
      }
      function canonical(value) {
        if (Array.isArray(value)) return value.map(canonical);
        if (value && typeof value === 'object') return Object.fromEntries(
          Object.keys(value).sort().map(key => [key,canonical(value[key])]));
        return value;
      }
      function snapshot(value) {
        if (value?.ok === true) return fields.map(key => JSON.stringify(canonical(value[key])));
        if (value?.ok !== false || value.retryable === true) return null;
        // Only explicit GAS access refusals; an unavailable or unknown result cannot testify to denial.
        if (value.reason) {
          return ['group_site_forbidden','permission_denied','session_revoked','session_expired','auth_version_changed']
            .includes(value.reason) ? 'denied' : null;
        }
        return ['TARGET_ACCESS_REVOKED','セッション無効。再ログインしてください','セッション期限切れ。再ログインしてください',
          '権限が変更されました。再ログインしてください','再ログインしてください'].includes(value.error) ? 'denied' : null;
      }
      // Capture before returning the original GAS answer to the renderer.
      var gasSnapshot;
      try {
        gasSnapshot = baseline && typeof baseline.then === 'function'
          ? baseline.then(snapshot).catch(function(){ return null; }) : snapshot(baseline);
      } catch (_) { gasSnapshot = null; }
      Promise.resolve().then(async function() {
        if (!active()) return;
        var response = await read();
        var status = response.status;
        if (![200,400,401,403].includes(status)) return;
        // Consume the Cloud response within its fetch deadline even when GAS takes longer.
        var cloud = status === 200 ? await response.json() : null;
        var legacy = await gasSnapshot;
        if (!legacy || !active()) return;
        var comparison;
        if (status === 200) {
          if (cloud?.contract !== 'f5-fake-v1' || cloud.state !== 'ready' || cloud.mode !== 'shadow' ||
              typeof cloud.comparison_id !== 'string' || !valid(op,payload,cloud.value,group)) return;
          if (legacy === 'denied') {
            comparison = {outcome:'gas_denied',comparison_id:cloud.comparison_id};
          } else {
            var differences = fields.filter((key, index) =>
              legacy[index] !== JSON.stringify(canonical(cloud.value[key])));
            comparison = {differences:differences,comparison_id:cloud.comparison_id};
          }
        } else {
          if (legacy === 'denied') return;
          comparison = {outcome:status === 400 ? 'cloud_invalid' : 'cloud_denied'};
        }
        await root.fetch(service+'/interface/f5/company/read/'+op+'/compare', {
          method:'POST',headers:{'Content-Type':'application/json','X-Read-Contract':'f5-fake-v1',
            'X-Request-ID':root.crypto.randomUUID(),Authorization:'Bearer '+token},
          mode:'cors',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store',
          signal:AbortSignal.timeout(5000),body:JSON.stringify({operation:op,payload:comparison})
        });
      }).catch(function(){});
      return baseline;
    }
    async function fallback() {
      if (!active()) return denied();
      var result = await existing();
      return active() ? result : denied();
    }
    if (op === 'contract_list') {
      return (async function() {
        var response;
        try { response = await read(); } catch (_) { return fallback(); }
        if (!active()) return denied();
        if (response.status >= 500) return fallback();
        // Only 409 (write visibility hold) stops here. Every other non-200 goes to GAS, which authorizes again.
        if (response.status === 409) {
          return {ok:false,companyReadBlocked:true,error:'反映の状況が確認できませんでした。もう一度確認してください。'};
        }
        if (response.status !== 200) return fallback();
        var body;
        try { body = await response.json(); } catch (_) { return fallback(); }
        if (!active()) return denied();
        return exactContractRecord(body,['contract','state','mode','value']) && body.contract === 'f5-fake-v1' &&
          body.state === 'ready' && body.mode === 'primary' && companyContractPrimaryDto(body.value) ? body.value : fallback();
      })();
    }
    return (async function() {
      var response;
      try { response = await read(); } catch (_) { return fallback(); }
      if (!active()) return denied();
      if (response.status !== 200) return fallback();
      var body;
      try { body = await response.json(); } catch (_) { return fallback(); }
      if (!active()) return denied();
      if (body?.state !== 'ready' || body.contract !== 'f5-fake-v1' || body.mode !== 'primary') return fallback();
      if (op === 'receipt_lookup') {
        try { return root.S2FormRead.companyReceipt(body.value,payload.case_id); } catch (_) { return fallback(); }
      }
      if (op === 'reward' && root.ECOPITA_SITE.group !== 'main' &&
          exactContractRecord(body.value,['ok','reason','error']) && body.value.ok === false &&
          body.value.reason === 'group_reward_forbidden' && body.value.error === 'この報酬確認は利用できません') {
        return body.value;
      }
      return valid(op,payload,body.value,group || root.ECOPITA_SITE.group)
        ? body.value : fallback();
    })();
  }
  root.ECOPITA_COMPANY_READ = Object.freeze({mode:mode,load:load});
})(window);
window.ECOPITA_DOCUMENT_COMMAND = JSON.parse("{\"enabled\":true,\"siteSlot\":\"site_2\",\"groupId\":\"crown\",\"quote\":true,\"receipt\":true}");
window.ECOPITA_S4_SCREENS = {...{"siteSlot":"site_2","estimate":"cloud","expense":"gas","reserve":"gas","pilotStaff":["0091"],"gasFallback":{"estimate":false,"expense":false,"reserve":false},"slip":true,"reportDocumentGas":true},groupId:window.ECOPITA_SITE.group};
window.ECOPITA_EXPENSE_SCREEN = {...{"siteSlot":"site_2","expense":"cloud","pilotStaff":[],"gasFallback":{"expense":false}},groupId:window.ECOPITA_SITE.group};
window.ECOPITA_RESERVATION_SCREEN = {siteSlot:window.ECOPITA_FORM_READ_SITE.siteSlot,groupId:window.ECOPITA_FORM_READ_SITE.groupId,reserve:'cloud',pilotStaff:[],gasFallback:{reserve:false}};

// Quote read outage fallback. Set false to disable all three reads.
if (window.ECOPITA_DOCUMENT_GAS_FALLBACK === undefined) window.ECOPITA_DOCUMENT_GAS_FALLBACK = true;

(function (root) {
  const group = root.ECOPITA_SITE.group;
  const table = root.ECOPITA_RECEIPT_KINDS;
  if (!table || typeof table !== 'object' || Array.isArray(table) || !Object.hasOwn(table, group)) return;
  const row = table[group];
  if (!row || typeof row !== 'object' || Array.isArray(row)) return;
  root.ECOPITA_DOCUMENT_F4 = {...root.ECOPITA_DOCUMENT_F4, receiptKinds:{[group]:row}};
})(window);

;// Included only in generated company settings. No write or reward page opens this picker.
(function (root, companies) {
  'use strict';
  function open(session, dashboard) {
    var home = root.ECOPITA_SITE.group;
    if (!home || home === 'main' || root.ECOPITA_SITE_BLOCKED || !session?.token || !session.staffId ||
        session.isAdmin === true || session.role === 'admin') return null;
    var key = 'ecopita_manager_read_v1:' + session.staffId;
    var ids = root.ECOPITA_SITE_ADMIN_GROUPS(session.adminGroupIds);
    var choices = companies.filter(function (item) { return ids.includes(item.id); });
    function known(id) { return choices.find(function (item) { return item.id === id; }); }
    function save(id) {
      try {
        if (id === home) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, id);
      } catch (_) {}
    }
    if (!known(home) || choices.length < 2) { save(home); return null; }
    var selected = home, notice = '';
    try {
      var saved = sessionStorage.getItem(key);
      if (known(saved)) selected = saved;
      else if (saved) save(home);
    } catch (_) {}
    var field = document.getElementById(dashboard ? 'groupSelectField' : 'companyControls');
    var select = document.getElementById(dashboard ? 'groupSelect' : 'companySelect');
    var status = dashboard ? document.createElement('strong') : document.getElementById('companyStatus');
    if (dashboard) {
      field.querySelector('label').textContent = '表示する会社';
      status.setAttribute('role', 'status');
      field.appendChild(status);
    }
    select.textContent = '';
    choices.forEach(function (item) {
      var option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.displayName;
      select.appendChild(option);
    });
    function paint() {
      field.style.display = dashboard ? '' : 'flex';
      select.value = selected;
      status.textContent = notice + '表示対象は「' + known(selected).displayName + '」です';
    }
    function current() {
      try {
        var s = JSON.parse(localStorage.getItem('ecopita_session'));
        return !!s && !root.ECOPITA_SITE_BLOCKED && s.staffId === session.staffId &&
          s.token === session.token && s.expiresAt === session.expiresAt &&
          (!s.expiresAt || Date.now() < s.expiresAt) &&
          s.isAdmin !== true && s.role !== 'admin' &&
          choices.every(function (item) { return root.ECOPITA_SITE_ADMIN_GROUPS(s.adminGroupIds).includes(item.id); });
      } catch (_) { return false; }
    }
    function clear() {
      if (dashboard) {
        STATE.groupSelection = selected;
        STATE.group = STATE.kpi = STATE.period = STATE.crossTable = STATE.lossDetail = null;
        STATE.rows = [];
        STATE.region = '全体';
        document.getElementById('regionSelect').value = STATE.region;
      } else {
        ++DISPLAY_SEQ_;
        STATE.companyGroup = selected === home ? '' : selected;
        STATE.viewAs = STATE.previewAs = '';
        clearDisplayCache_();
        discardCompanyDisplay_();
      }
    }
    function change(id, reason) {
      if (!known(id) || selected === id) { paint(); return; }
      selected = id;
      notice = reason || '';
      save(id);
      clear();
      paint();
      if (dashboard) reloadDashboard_(dashboardPerformanceNow_());
      else fetchData();
    }
    function back() {
      if (selected === home) return false;
      change(home, '選択先を確認できず、このサイトの会社に戻しました。');
      return true;
    }
    function verify() {
      if (current()) return true;
      clear();
      if (dashboard) {
        ++STATE.dashboardRequestVersion;
        root.DashboardAnalytics?.invalidate();
        showState_('error', 'ログイン状態を確認してください');
        location.replace(root.ECOPITA_SITE.baseUrl + '/login.html?redirect=' + encodeURIComponent(location.href));
      } else displayLogin_(false);
      return false;
    }
    select.onchange = function () { if (verify()) change(select.value); };
    if (!dashboard) clear();
    paint();
    root.addEventListener('pagehide', function (event) {
      if (!event.persisted) return;
      clear();
      if (dashboard) {
        ++STATE.dashboardRequestVersion;
        root.DashboardAnalytics?.invalidate();
        showState_('loading');
      }
    });
    root.addEventListener('pageshow', function (event) { if (event.persisted) location.reload(); });
    return {
      id: function () { return selected; }, paint: paint, verify: verify, back: back,
      prepare: function () { return true; }, // Never render a cached result before checking its company.
      reject: function () { paint(); },
      accept: function (json, request) {
        if (!verify()) return false;
        if (json.ok === true && json.groupId === selected && (request.companyGroup || home) === selected) {
          paint();
          return true;
        }
        if (!back()) {
          clear();
          document.getElementById('loadingScreen').style.display = 'none';
          displayStatus_('表示する会社を確認できませんでした。', true);
        }
        return false;
      }
    };
  }
  root.ECOPITA_MANAGER_SWITCH = {open:open};
})(window, [{"id":"crown","displayName":"Crown"},{"id":"kusou","displayName":"株式会社空創"},{"id":"btl","displayName":"株式会社Be the light"}]);
