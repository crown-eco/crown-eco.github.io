(function(root) {
  'use strict';
  var path = '/interface/f5/read/company_dashboard';
  var contract = 'f5-fake-v1';
  var fields = ['period','kpi','ranking','cross_table','loss_detail','groups','koukoku_rieki_by_group',
    'company_group_profit_basis','kameikin_included','read_source','snapshot_as_of'];

  function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(function(key) {
      return [key,canonical(value[key])];
    }));
    return value;
  }

  function compare(legacy, cloud) {
    return fields.filter(function(field) {
      return JSON.stringify(canonical(legacy[field])) !== JSON.stringify(canonical(cloud[field]));
    });
  }

  function transport(origin, token, suffix, payload, budget) {
    var controller = new AbortController();
    var timer = root.setTimeout(function() { controller.abort(); },budget);
    return root.fetch(origin+path+suffix,{
      method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Read-Contract':contract,
        'X-Request-ID':root.crypto.randomUUID()},
      body:JSON.stringify({operation:'company_dashboard',payload:payload})
    }).then(async function(response) {
      if (response.status === 204) return {status:204};
      // Preserve real auth denial even if an intermediary strips its body.
      var body = await response.json().catch(function() { return null; });
      return {status:response.status,body:body};
    }).finally(function() { root.clearTimeout(timer); });
  }

  async function load(payload, legacy, stillCurrent) {
    var config = root.ECOPITA_COMPANY_DASHBOARD_F5, session = root.ECOPITA_SESSION;
    if (!config || !['shadow','primary'].includes(config.mode) ||
        root.ECOPITA_SITE?.group !== 'main' || payload.siteGroup || payload.group !== 'all' ||
        !session?.token || session.token !== payload.token || !(session.isAdmin === true || session.role === 'admin')) return legacy();
    var origin;
    try {var url=new URL(config.origin);if(url.protocol==='https:'&&url.origin===config.origin)origin=url.origin;} catch (_) {}
    if (!origin) return legacy();
    var token=session.token;
    var valid = function() {
      return stillCurrent() && root.ECOPITA_SESSION?.token===token;
    };
    var period = {type:payload.period_type,from:payload.start_date,to:payload.end_date};
    var cloud = Promise.resolve().then(function() { return transport(origin, token, '', period, 19000); })
      .catch(function() { return {status:503,body:null}; });
    var ready = function(result) { return result.status===200 && result.body?.contract===contract &&
      result.body.state==='ready' && result.body.value?.ok===true; };
    if (config.mode==='shadow') {
      var original=await legacy();
      if (original?.ok===true) {
        void cloud.then(function(result) {
          if (!valid() || !ready(result)) return;
          return transport(origin,token,'/compare',{differences:compare(original,result.body.value)},5000);
        }).catch(function() {});
      }
      return original;
    }
    var result=await cloud;
    if (!valid()) return {ok:false,error:'session_invalid'};
    if (ready(result)) return result.body.value;
    if (result.status>=500 || (result.status===403 && result.body?.contract===contract &&
        result.body.state==='blocked' && result.body.reason==='viewer_not_listed')) return legacy();
    return {ok:false,error:result.status===401?'session_invalid':'permission_denied'};
  }
  root.ECOPITA_COMPANY_DASHBOARD=Object.freeze({load:load});
})(window);
