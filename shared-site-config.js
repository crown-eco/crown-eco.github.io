window.ECOPITA_SITE = {"group":"crown","baseUrl":"https://crown-eco.github.io","reportPhotoEnabled":true};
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
  root.ECOPITA_LOGOUT_SERVERS = function(token) {
    if (!token) return Promise.resolve();
    if (logoutPending && logoutToken === token) return logoutPending;
    logoutToken = token;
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
window.ECOPITA_ORDER_COMMAND = JSON.parse("{\"enabled\":true,\"mode\":\"shadow\",\"siteSlot\":\"site_2\",\"groupId\":\"crown\",\"baseUrl\":\"https://portal-shadow-mhfanijn6a-an.a.run.app\"}");
window.ECOPITA_FORM_READ_SITE = JSON.parse("{\"enabled\":{\"quote_lookup\":true,\"reserve_lookup\":true},\"siteSlot\":\"site_2\",\"groupId\":\"crown\",\"baseUrl\":\"https://portal-shadow-mhfanijn6a-an.a.run.app\",\"timeoutMs\":5000}");
window.ECOPITA_DOCUMENT_COMMAND = JSON.parse("{\"enabled\":true,\"siteSlot\":\"site_2\",\"groupId\":\"crown\",\"quote\":true,\"receipt\":false}");
