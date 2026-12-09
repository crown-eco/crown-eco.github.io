// The saved choice is a preference. Only a fresh server response can enable it.
window.ECOPITA_PORTAL_COMPANY = (function () {
  var initialized = false, saved = '', groups = [], enabled = false, suspended = false;

  function preferenceKey() {
    return 'ecopita_portal_company_v1:' + STATE.id;
  }

  function save(id) {
    try {
      if (id) sessionStorage.setItem(preferenceKey(), id);
      else sessionStorage.removeItem(preferenceKey());
    } catch (e) {}
  }

  function prepare() {
    if (!initialized && window.ECOPITA_SITE.group === 'main' && STATE.id) {
      initialized = true;
      STATE.companyGroup = '';
      try { saved = sessionStorage.getItem(preferenceKey()) || ''; } catch (e) {}
      if (saved) {
        STATE.viewAs = '';
        STATE.previewAs = '';
        clearDisplayCache_();
      }
    }
    return !!saved;
  }

  function reject(recheckMain) {
    if (window.ECOPITA_SITE.group !== 'main') return;
    enabled = false;
    groups = [];
    var select = document.getElementById('companySelect');
    select.onchange = null;
    select.textContent = '';
    document.getElementById('companyControls').style.display = 'none';
    document.getElementById('companyStatus').textContent = '';
    if (recheckMain) {
      // Keep the in-flight request's scope until its error is displayed. The
      // retry button starts on main and obtains a fresh authorized list.
      initialized = false;
      saved = '';
      save('');
    }
  }

  function change(id) {
    if (window.ECOPITA_SITE.group !== 'main' || (id && !groups.some(function (group) { return group.id === id; }))) return;
    STATE.companyGroup = id;
    save(id);
    STATE.viewAs = '';
    STATE.previewAs = '';
    clearDisplayCache_();
    discardCompanyDisplay_();
    document.getElementById('companySelect').value = id;
    document.getElementById('companyStatus').textContent = '';
    fetchData();
  }

  function accept(json, request) {
    if (window.ECOPITA_SITE.group !== 'main') return true;
    var wrap = document.getElementById('companyControls');
    var select = document.getElementById('companySelect');
    enabled = json.is_admin === true && Array.isArray(json.groups);
    if (enabled && !request.companyGroup && json.groupId && json.groupId !== 'main') {
      reject(true);
      discardCompanyDisplay_();
      clearDisplayCache_();
      request.cached = null;
      throw new Error('表示する会社を確認できませんでした。');
    }
    groups = enabled ? json.groups : [];
    wrap.style.display = enabled ? 'flex' : 'none';
    select.onchange = null;
    select.textContent = '';
    function option(id, name) {
      var entry = document.createElement('option');
      entry.value = id;
      entry.textContent = name;
      select.appendChild(entry);
    }
    if (enabled) {
      option('', '本体');
      groups.forEach(function (group) { option(group.id, group.display_name); });
      select.onchange = function () { change(select.value); };
    }
    var pending = saved;
    saved = '';
    if (pending) {
      if (groups.some(function (group) { return group.id === pending; })) {
        change(pending);
        return false;
      }
      save('');
    }
    var current = groups.find(function (group) { return group.id === request.companyGroup; });
    if (request.companyGroup && (!current || json.groupId !== request.companyGroup)) {
      change('');
      return false;
    }
    select.value = request.companyGroup;
    document.getElementById('companyStatus').textContent = current ? current.display_name + 'の数字を表示中' : '';
    return true;
  }

  // A history traversal can revive a whole document without DOMContentLoaded.
  window.addEventListener('pagehide', function (event) {
    if (!event.persisted || (!enabled && !saved)) return;
    suspended = true;
    ++DISPLAY_SEQ_;
    initialized = enabled = false;
    groups = [];
    saved = STATE.companyGroup = STATE.viewAs = STATE.previewAs = '';
    discardCompanyDisplay_();
    document.getElementById('companyControls').style.display = 'none';
    document.getElementById('companyStatus').textContent = '';
  });
  window.addEventListener('pageshow', function (event) {
    if (!event.persisted || !suspended) return;
    suspended = false;
    clearDisplayCache_();
    fetchData();
  });

  return {prepare:prepare, accept:accept, reject:reject};
})();
