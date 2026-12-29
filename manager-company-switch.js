// Included only in generated company settings. No write or reward page opens this picker.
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
})(window, /*MANAGED_SITES*/[]);
