window.ECOPITA_IS_AUTH_ERROR=function(msg){return typeof msg==='string'&&(/セッション(?:が)?(?:無効|切れ|期限切れ)|セッション.*(?:有効期限|失効)|再ログイン|ログインし直|権限.*(?:変更|変わ)/.test(msg)||msg==='invalid_session_token'||msg==='invalid_pass_token'||msg==='SESSION_EXPIRED'||msg==='PERMISSION_CHANGED');};
/**
 * shared-auth.js — 全ページ共通認証チェック
 *
 * 各HTMLの <head> 内または <body> 冒頭で読み込む。
 * セッションが無ければ login.html にリダイレクト。
 * ログイン済みなら window.ECOPITA_SESSION にセッション情報をセット。
 *
 * 使い方:
 *   <script src="./shared-auth.js"></script>
 *
 * ページ側から参照:
 *   window.ECOPITA_SESSION.staffId
 *   window.ECOPITA_SESSION.displayName
 *   window.ECOPITA_SESSION.token
 *   window.ECOPITA_SESSION.rewardHidden
 *   window.ECOPITA_SESSION.canUseRm
 *   window.ECOPITA_SESSION.casePrefixes
 *   window.ECOPITA_SESSION.groupId
 *   window.ECOPITA_SESSION.groupAdmin
 */
(function() {
  'use strict';
  if(document.currentScript&&document.currentScript.hasAttribute('data-ecopita-auth-errors-only'))return;

  var LOGIN_URL = window.ECOPITA_SITE.baseUrl + '/login.html';

  // privacy.html はログイン不要（注文フォームからリンクで飛ぶため）
  var currentPath = decodeURIComponent(location.pathname).toLowerCase();
  if (currentPath.indexOf('login.html') > -1) return; // login.html自身はスキップ
  if (currentPath.indexOf('privacy.html') > -1) {
    // privacy.html は直接アクセス → index.htmlにリダイレクト
    // ただしリファラーが同一ドメインならそのまま表示（フォーム内リンクから来た場合）
    var ref = document.referrer || '';
    var fromSite = false;
    try { var refUrl = new URL(ref); fromSite = refUrl.origin === new URL(window.ECOPITA_SITE.baseUrl).origin || refUrl.hostname === 'localhost'; } catch(e) {}
    if (!fromSite) {
      location.href = window.ECOPITA_SITE.baseUrl + '/index.html';
      return;
    }
    return; // フォームから来た場合はそのまま表示
  }

  // セッション確認
  var raw = localStorage.getItem('ecopita_session');
  var session = null;
  if (raw) {
    try { session = JSON.parse(raw); } catch(e) { session = null; }
  }

  if (!session || !session.token || !session.staffId) {
    redirectToLogin();
    return;
  }

  // フロント側の期限チェック（GAS側でも検証するが、UX改善のため）
  if (session.expiresAt && Date.now() > session.expiresAt) {
    localStorage.removeItem('ecopita_session');
    redirectToLogin();
    return;
  }

  // 所属は保存された表示用情報だけ。既存の認可・管理者判定には使わない。
  var originalGroup = session.groupId;
  var originalSiteUrl = session.groupSiteUrl === undefined ? '' : session.groupSiteUrl;
  var groupId = typeof session.groupId === 'string' ? session.groupId.trim().toLowerCase() : '';
  session.groupId = /^[a-z0-9_]+$/.test(groupId) ? groupId : 'main';
  session.groupAdmin = session.groupAdmin === true;
  if (Array.isArray(session.adminGroupIds)) session.adminGroupIds = window.ECOPITA_SITE_ADMIN_GROUPS(session.adminGroupIds);
  session.groupSiteUrl = window.ECOPITA_SITE_URL(session.groupSiteUrl);

  // サイト不一致は公開前に止め、保存済みtokenも失効要求する。
  if (window.ECOPITA_SITE_NOTICE(session)) return;
  // セッション有効 → グローバルに公開
  window.ECOPITA_SESSION = session;

  // 案件prefixはサーバーがセッション確立時に返した配列を正本にする。
  // RMだけは明示的なcanUseRm（または管理者role）のみで追加し、旧セッションはfail-closed。
  var CASE_PREFIXES_FALLBACK = ['YA', 'HM', 'CP', 'EC', 'HC'];
  function sessionCanUseRm_() {
    return session.canUseRm === true || session.isAdmin === true ||
      String(session.role || '').toLowerCase() === 'admin';
  }

  function validCasePrefixes_(value) {
    if (!Array.isArray(value) || value.length === 0) value = CASE_PREFIXES_FALLBACK;
    var result = [];
    value.forEach(function(prefix) {
      var normalized = String(prefix || '').trim().toUpperCase();
      if (normalized === 'RM') return;
      if (!/^[A-Z]{2}$/.test(normalized) || result.indexOf(normalized) >= 0) return;
      result.push(normalized);
    });
    if (!result.length) result = CASE_PREFIXES_FALLBACK.slice();
    if (sessionCanUseRm_()) result.push('RM');
    return result;
  }

  function applyCasePrefixes_() {
    var prefixes = validCasePrefixes_(session.casePrefixes);
    var selects = document.querySelectorAll('[data-ecopita-case-prefixes]');
    for (var i = 0; i < selects.length; i++) {
      var select = selects[i];
      var previous = String(select.value || '').toUpperCase();
      while (select.firstChild) select.removeChild(select.firstChild);
      prefixes.forEach(function(prefix) {
        var option = document.createElement('option');
        option.value = prefix;
        option.textContent = prefix;
        select.appendChild(option);
      });
      select.value = prefixes.indexOf(previous) >= 0 ? previous : prefixes[0];
    }
  }
  window.ECOPITA_APPLY_CASE_PREFIXES = applyCasePrefixes_;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyCasePrefixes_);
  } else {
    applyCasePrefixes_();
  }

  window.ECOPITA_LOGOUT_USER = function() {
    if (window.ECOPITA_LOGOUT_USER.pending) return;
    window.ECOPITA_LOGOUT_USER.pending = true;
    var button = document.querySelector('#ecopita-user-bar button');
    if (button) { button.disabled = true; button.textContent = 'ログアウト中…'; }
    function leave() {
      try { localStorage.removeItem('ecopita_session'); } catch (e) {}
      location.href = LOGIN_URL + '?redirect=' + encodeURIComponent(location.href);
    }
    window.ECOPITA_LOGOUT_SERVERS(session.token).then(function(result) {
      if(result !== false) return leave();
      window.ECOPITA_LOGOUT_USER.pending=false;
      if(button){button.disabled=false;button.textContent='ログアウト';}
      window.ECOPITA_LOGOUT_UNCONFIRMED();
    }, leave);
  };

  // ログアウトボタンとユーザー表示を挿入
  insertUserBar();

  function redirectToLogin() {
    try{for(var i=sessionStorage.length-1;i>=0;i--){var k=sessionStorage.key(i);if(k.indexOf('ecopita_display_v1:')===0)sessionStorage.removeItem(k);}sessionStorage.removeItem('portal_cache');sessionStorage.removeItem('portal_preview_as');}catch(e){}
    var redirect = encodeURIComponent(location.href);
    location.href = LOGIN_URL + '?redirect=' + redirect;
  }

  function insertUserBar() {
    // ページのDOMが準備できてから挿入
    function doInsert() {
      // 既に挿入済みなら何もしない
      if (document.getElementById('ecopita-user-bar')) return;

      var bar = document.createElement('div');
      bar.id = 'ecopita-user-bar';
      bar.style.cssText = 'background:#f0f4f8;padding:8px 16px;display:flex;justify-content:space-between;align-items:center;font-size:13px;font-family:-apple-system,BlinkMacSystemFont,"Noto Sans JP",sans-serif;border-bottom:1px solid #dce1e8;';
      bar.innerHTML = '<span style="color:#333;font-weight:600">' + escHtml(session.displayName) + '（' + escHtml(session.staffId) + '）</span>'
        + '<button onclick="window.ECOPITA_LOGOUT_USER()" '
        + 'style="background:#e0e0e0;border:none;border-radius:6px;padding:5px 14px;font-size:12px;font-weight:600;cursor:pointer;color:#555">ログアウト</button>';

      // hero要素の直後、またはbodyの先頭に挿入
      var hero = document.querySelector('.hero, .header, .topbar, .lcard-hdr');
      if (hero && hero.parentElement) {
        hero.parentElement.insertBefore(bar, hero.nextSibling);
      } else {
        document.body.insertBefore(bar, document.body.firstChild);
      }
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', doInsert);
    } else {
      doInsert();
    }
  }

  function escHtml(s) {
    var d = document.createElement('div');
    d.textContent = s || '';
    return d.innerHTML;
  }

  // 別タブでの入り直しは同じ担当・同じサイトに限定する。認可は従来の起動処理に任せる。
  var reloading = false, edited = false, inFlight = 0, reloadNotice = null, loginWindowShown = false;
  var initialDates = new WeakMap();
  function sameLoginOwner_() {
    try {
      var latest = JSON.parse(localStorage.getItem('ecopita_session'));
      if (!latest || typeof session.staffId !== 'string' || !session.staffId.trim() ||
          latest.staffId !== session.staffId || !originalGroup || originalGroup !== session.groupId ||
          latest.groupId !== originalGroup || originalGroup !== window.ECOPITA_SITE.group ||
          typeof session.token !== 'string' || !session.token.trim() ||
          typeof latest.token !== 'string' || !latest.token.trim() || latest.token === session.token ||
          !Number.isFinite(latest.expiresAt) || latest.expiresAt <= Date.now()) return false;
      // groupId がサイト識別子。任意の案内先URLがある場合は、そちらの矛盾も除く。
      if (originalSiteUrl === '' && (latest.groupSiteUrl === undefined || latest.groupSiteUrl === '')) return true;
      return !!session.groupSiteUrl && session.groupSiteUrl === window.ECOPITA_SITE_URL(window.ECOPITA_SITE.baseUrl) &&
        session.groupSiteUrl === window.ECOPITA_SITE_URL(latest.groupSiteUrl);
    } catch (_) { return false; }
  }

  function rememberEdit_() { edited = true; }
  document.addEventListener('input', rememberEdit_, true);
  document.addEventListener('change', rememberEdit_, true);
  // 注文の翌日とポータルの当日は画面が自動設定する。復元値全般を初期値にしない。
  window.addEventListener('load', function() {
    ['service_date_picker', 'dateFrom', 'dateTo'].forEach(function(id) {
      var el = document.getElementById(id);
      if (!el || el.type !== 'date') return;
      var d = new Date();
      if (id === 'service_date_picker') d.setDate(d.getDate() + 1);
      var value = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      if (el.value === value) initialDates.set(el, value);
    });
  }, {once:true});

  function hasInput_() {
    if (edited || document.getElementById('draft_restored_banner')) return true;
    var fields = document.querySelectorAll('input,select,textarea');
    for (var i = 0; i < fields.length; i++) {
      var el = fields[i];
      if (el.type === 'file') {
        if (!el.files || el.files.length || el.value) return true;
      } else if (el.type === 'checkbox' || el.type === 'radio') {
        if (el.checked !== el.defaultChecked || el.indeterminate) return true;
      } else if (el.tagName === 'SELECT') {
        var hasDefault = false;
        for (var j = 0; j < el.options.length; j++) {
          if (el.options[j].defaultSelected) hasDefault = true;
        }
        for (var k = 0; k < el.options.length; k++) {
          var expected = hasDefault ? el.options[k].defaultSelected : !el.multiple && el.size <= 1 && k === 0;
          if (el.options[k].selected !== expected) return true;
        }
      } else if (el.value !== (initialDates.has(el) ? initialDates.get(el) : el.defaultValue)) return true;
    }
    return false;
  }

  function pickUpLogin_(manual) {
    if (reloading) return true;
    if (!sameLoginOwner_()) {
      if (reloadNotice) { reloadNotice.remove(); reloadNotice = null; }
      return false;
    }
    if (manual || (!reloadNotice && !inFlight && !window.ECOPITA_LOGOUT_USER.pending &&
        !(window.doLogout && window.doLogout.pending) && !hasInput_())) {
      reloading = true;
      location.reload();
    } else if (!reloadNotice) {
      var line = document.createElement('div');
      line.setAttribute('role', 'status');
      line.style.cssText = 'position:fixed;inset:0 0 auto;z-index:1000000;background:#fff3cd;color:#463200;padding:10px;text-align:center;font:14px/1.5 sans-serif;';
      line.textContent = '別の画面でログインし直しています。読み込み直すと使えます（入力中の内容は消えます）。送信中の時は、結果が出るまで押さないでください。';
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = '読み込み直す';
      button.style.cssText = 'margin-left:8px;background:#0055a4;color:white;padding:8px 12px;border:0;border-radius:6px;cursor:pointer;';
      button.addEventListener('click', function() { pickUpLogin_(true); });
      line.appendChild(button);
      (document.body || document.documentElement).appendChild(line);
      reloadNotice = line;
    }
    return true;
  }
  window.addEventListener('pageshow', function() { pickUpLogin_(false); });
  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') pickUpLogin_(false);
  });

  // 観測用の枝だけで数える。呼出元には元の Promise と Response を返す。
  function trackRequest_(promise, watchBody) {
    inFlight++;
    function done() { inFlight--; }
    promise.then(function(response) {
      done();
      // fetch はヘッダー到着で完了する。画面が実際に本文を読む間も保護し、先読みや複製はしない。
      if (!watchBody || !response || !response.body) return;
      ['json', 'text', 'blob', 'arrayBuffer', 'formData', 'bytes'].forEach(function(name) {
        try {
          var read = response[name];
          if (typeof read !== 'function') return;
          Object.defineProperty(response, name, {
            configurable: true, writable: true,
            value: function() { return trackRequest_(read.apply(this, arguments), false); }
          });
        } catch (_) {}
      });
    }, done);
    return promise;
  }

  // GAS API呼び出し時にsessionTokenを自動注入＋セッション切れ自動検出
  // 最適化: GAS URL のみ介入（zipcloud 等外部APIには触らない）
  var _origFetch = window.fetch;
  function _isGasApiUrl(url) {
    if (!url) return false;
    var s = typeof url === 'string' ? url : (url.url || '');
    return s.indexOf('script.google.com') !== -1 || s.indexOf('googleusercontent') !== -1;
  }
  window.fetch = function(url, opts) {
    var isGas = _isGasApiUrl(url);
    if (isGas && opts && opts.body && typeof opts.body === 'string' && session.token) {
      try {
        var body = JSON.parse(opts.body);
        if (body.form_type && !body.sessionToken) {
          body.sessionToken = session.token;
          opts = Object.assign({}, opts, { body: JSON.stringify(body) });
        }
      } catch(e) {}
    }
    var p = trackRequest_(_origFetch.call(window, url, opts), true);
    if (!isGas) return p; // 外部APIには後処理挟まず即return
    return p.then(function(res) {
      // GAS側がセッション無効を返した時、自動で再ログインモーダル表示
      try {
        var ct = (res.headers && res.headers.get('content-type')) || '';
        if (ct.indexOf('json') !== -1) {
          trackRequest_(res.clone().json()).then(function(data) {
            var msg = (data && (data.error || data.reason || data.message)) || '';
            if (!window.ECOPITA_DISPLAY_HANDLES_AUTH && window.ECOPITA_IS_AUTH_ERROR(msg)) {
              if (window.ECOPITA_RELOGIN && !window._ecopitaReloginShown) {
                window.ECOPITA_RELOGIN();
              }
            }
          }).catch(function(){});
        }
      } catch(e) {}
      return res;
    });
  };

  // セッション切れ時のモーダル再ログイン
  window.ECOPITA_RELOGIN = function(callback) {
    if (pickUpLogin_(false)) {
      if (!loginWindowShown) window._ecopitaReloginShown = false;
      return;
    }
    // APIレスポンスで「セッション切れ」が返った時に呼ぶ
    // モーダルでログインフォームを表示し、ログイン成功後にcallbackを呼ぶ
    var overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:999999;display:flex;align-items:center;justify-content:center;';
    var modal = document.createElement('div');
    modal.style.cssText = 'background:#fff;border-radius:16px;padding:24px;width:90%;max-width:380px;text-align:center;font-family:-apple-system,BlinkMacSystemFont,"Noto Sans JP",sans-serif;';
    modal.innerHTML = '<h3 style="margin-bottom:16px;color:#c62828">セッションが切れました</h3>'
      + '<p style="font-size:14px;color:#555;margin-bottom:16px">もう一度ログインしてください</p>'
      + '<button '
      + 'style="background:#0055a4;color:#fff;border:none;border-radius:10px;padding:12px 32px;font-size:15px;font-weight:700;cursor:pointer">ログイン画面へ</button>';
    modal.querySelector('button').addEventListener('click', function() {
      if (pickUpLogin_(true)) return;
      localStorage.removeItem('ecopita_session');
      location.href = LOGIN_URL + '?redirect=' + encodeURIComponent(location.href);
    });
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    window._ecopitaReloginShown = loginWindowShown = true;
  };
})();
