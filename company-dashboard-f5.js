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

  function transport(origin, token, suffix, payload, budget, signal, group, graph) {
    var controller = new AbortController();
    var abort = function() { controller.abort(); };
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort',abort,{once:true});
    var timer = root.setTimeout(function() { controller.abort(); },budget);
    return root.fetch(origin+(graph ? path+'_graph' : group ? '/interface/f5/company/read/company_dashboard' : path)+suffix,{
      ...(group ? {mode:'cors',referrerPolicy:'no-referrer'} : {}),
      method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Read-Contract':contract,
        'X-Request-ID':root.crypto.randomUUID(), ...(group ? {'X-Company-Group':group} : {})},
      body:JSON.stringify({operation:graph?'company_dashboard_graph':'company_dashboard',payload:payload})
    }).then(async function(response) {
      if (response.status === 204) return {status:204};
      // Preserve real auth denial even if an intermediary strips its body.
      var body = await response.json().catch(function() { return null; });
      return {status:response.status,body:body};
    }).finally(function() { root.clearTimeout(timer); signal?.removeEventListener('abort',abort); });
  }

  function retryDelay(signal) {
    return new Promise(function(resolve) {
      if (signal?.aborted) { resolve(); return; }
      function finish() {
        root.clearTimeout(timer);
        signal?.removeEventListener('abort',finish);
        resolve();
      }
      var timer=root.setTimeout(finish,750);
      signal?.addEventListener('abort',finish,{once:true});
    });
  }

  function groupShape(value, group, period) {
    var exact = function(object, fields) {
      return object && typeof object==='object' && !Array.isArray(object) &&
        Object.keys(object).length===fields.length && fields.every(function(key) { return Object.hasOwn(object,key); });
    };
    var breakdown = function(v) {
      var keys=['lost','phone_lost','hold','yoyaku'];
      return exact(v,keys) && keys.every(function(k) { return Number.isFinite(v[k]); });
    };
    // Accept both producer versions while the company dashboard rolls out.
    var withPending = function(object, fields) {
      return object && Object.hasOwn(object,'ad_cost_pending') ? fields.concat('ad_cost_pending') : fields;
    };
    var kpi=['juchu_count','loss_count','uriage_count','uriage_amount','ad_cost','keihi','co_fee','royalty_yoshida','tenokori','lost_count'];
    var amounts=['juchu_count','loss_count','uriage_count','uriage_amount','ad_cost','lost_count','yoyaku_count','hold_count'];
    var hidden=value?.kpi?.ad_cost===null && value.kpi.ad_cost_pending===null;
    var numbers = function(item, keys) {
      if (hidden && (item.ad_cost!==null || item.ad_cost_pending!==null)) return false;
      return keys.every(function(key) {
        return hidden && (key==='ad_cost' || key==='ad_cost_pending') || Number.isFinite(item[key]);
      });
    };
    kpi=withPending(value?.kpi,kpi);
    return exact(value,['ok','mode','group','built_at','period','kpi','ranking']) && value.ok===true &&
      value.mode==='group' && Number.isSafeInteger(value.built_at) &&
      exact(value.group,['id','display_name','royalty_label']) && value.group.id===group &&
      typeof value.group.display_name==='string' && typeof value.group.royalty_label==='string' &&
      exact(value.period,['type','start','end']) && value.period.type===period.period_type &&
      value.period.start===period.start_date && value.period.end===period.end_date &&
      exact(value.kpi,kpi.concat('lost_breakdown')) && breakdown(value.kpi.lost_breakdown) &&
      numbers(value.kpi,kpi) &&
      Array.isArray(value.ranking) && value.ranking.every(function(row) {
        var keys=withPending(row,amounts);
        return exact(row,keys.concat(['staff_id','staff_name','area','lost_breakdown'])) &&
          ['staff_id','staff_name','area'].every(function(key) { return typeof row[key]==='string'; }) &&
          breakdown(row.lost_breakdown) && numbers(row,keys);
      });
  }

  async function loadSelected(payload, legacy, stillCurrent, signal) {
    var session=root.ECOPITA_SESSION, group=payload.group==='group:all'?'all':payload.group;
    if(root.ECOPITA_SITE?.group!=='main' || payload.siteGroup || typeof group!=='string' ||
        group==='main' || !/^[a-z][a-z0-9_-]{0,31}$/.test(group) || !session?.token ||
        session.token!==payload.token || !(session.isAdmin===true || session.role==='admin')) return legacy();
    var mode=root.ECOPITA_COMPANY_DASHBOARD_SWITCH_MODE?.(group);
    if(mode!=='shadow' && mode!=='primary') return legacy();
    var origin=root.ECOPITA_FORM_READ_SITE?.baseUrl;
    try { var url=new URL(origin); if(url.origin!==origin || url.protocol!=='https:') return legacy(); }
    catch (_) { return legacy(); }
    var token=session.token;
    var period={period_type:payload.period_type,start_date:payload.start_date,end_date:payload.end_date};
    var valid=function() { return !signal?.aborted && stillCurrent() && root.ECOPITA_SESSION?.token===token; };
    var read=function() {
      return transport(origin,token,'',period,19000,signal,group).catch(function() { return {status:599}; });
    };
    var ready=function(result) {
      return result.status===200 && result.body?.contract===contract && result.body.state==='ready' &&
        (result.body.mode==='shadow' || result.body.mode==='primary') && groupShape(result.body.value,group,period);
    };
    var cloud=read();
    if(mode==='shadow') {
      var original=await legacy();
      if(original?.ok===true && original.mode==='group' && original.group?.id===group) {
        void cloud.then(function(result) {
          if(!valid() || !ready(result)) return;
          var differences=['mode','group','period','kpi','ranking'].filter(function(field) {
            return JSON.stringify(canonical(original[field]))!==JSON.stringify(canonical(result.body.value[field]));
          });
          return transport(origin,token,'/compare',{group_comparison:true,group_id:group,period_type:period.period_type,
            differences:differences},5000,signal);
        }).catch(function() {});
      }
      return original;
    }
    var result=await cloud;
    if(valid() && result.status===503 && !(result.body?.contract===contract && result.body.retry==='none')) {
      await retryDelay(signal);
      if(valid()) result=await read();
    }
    if(!valid()) return {ok:false,error:'session_invalid'};
    return ready(result)?result.body.value:legacy();
  }

  async function load(payload, legacy, stillCurrent, signal) {
    if(payload.group!=='all' && !payload.siteGroup) return loadSelected(payload,legacy,stillCurrent,signal);
    var config = root.ECOPITA_COMPANY_DASHBOARD_F5, session = root.ECOPITA_SESSION;
    if (!config || !['shadow','primary'].includes(config.mode) ||
        root.ECOPITA_SITE?.group !== 'main' || payload.siteGroup || payload.group !== 'all' ||
        !session?.token || session.token !== payload.token || !(session.isAdmin === true || session.role === 'admin')) return legacy();
    var origin;
    try {var url=new URL(config.origin);if(url.protocol==='https:'&&url.origin===config.origin)origin=url.origin;} catch (_) {}
    if (!origin) return legacy();
    var token=session.token;
    var valid = function() {
      return !signal?.aborted && stillCurrent() && root.ECOPITA_SESSION?.token===token;
    };
    var period = {type:payload.period_type,from:payload.start_date,to:payload.end_date};
    var cloud = Promise.resolve().then(function() { return transport(origin, token, '', period, 19000, config.mode==='primary'?signal:undefined); })
      .catch(function() { return {status:599,body:null}; });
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
    if (valid() && result.status===503 && !(result.body?.contract===contract && result.body.retry==='none')) {
      await retryDelay(signal);
      if (valid()) result=await transport(origin,token,'',period,19000,signal).catch(function(){return {status:599,body:null};});
    }
    if (!valid()) return {ok:false,error:'session_invalid'};
    if (!ready(result)) return legacy();
    var value = result.body.value;
    if (value.mode === 'group' || !value.period || Array.isArray(value.period) ||
        typeof value.period.type !== 'string' || typeof value.period.start !== 'string' ||
        typeof value.period.end !== 'string' || !value.kpi || typeof value.kpi !== 'object' ||
        Array.isArray(value.kpi) || !Array.isArray(value.ranking)) return legacy();
    return value;
  }
  async function requestGraph(payload, stillCurrent, differences, mode, signal) {
    var origin=root.ECOPITA_COMPANY_DASHBOARD_F5?.origin,session=root.ECOPITA_SESSION;
    if (!['shadow','primary'].includes(mode) || root.ECOPITA_SITE?.group!=='main' ||
        !session?.token || !(session.isAdmin===true||session.role==='admin') || !stillCurrent()) return null;
    var token=session.token;
    try {
      var url=new URL(origin);
      if(url.protocol!=='https:'||url.origin!==origin)return null;
      var comparing=Array.isArray(differences);
      if(comparing&&mode!=='shadow') return null;
      var read=function() {
        return transport(origin,token,comparing?'/compare':'',comparing?{differences}:payload,
          comparing?5000:19000,signal,undefined,true);
      };
      var response=await read();
      // Same single retry as load(): the shared reader briefly refuses concurrent reads.
      if(!comparing&&response.status===503&&!(response.body?.contract===contract&&response.body.retry==='none')&&
          stillCurrent()&&root.ECOPITA_SESSION?.token===token) {
        await retryDelay(signal);
        if(!stillCurrent()||root.ECOPITA_SESSION?.token!==token)return null;
        response=await read();
      }
      if(comparing||response.status!==200||response.body?.contract!==contract||response.body.state!=='ready'||
          !stillCurrent()||root.ECOPITA_SESSION?.token!==token)return null;
      return response.body.value;
    } catch (_) { return null; }
  }
  async function loadGraph(payload, stillCurrent, differences) {
    var value=await requestGraph(payload,stillCurrent,differences,root.ECOPITA_COMPANY_DASHBOARD_GRAPH_MODE);
    return value?.ok===true&&value.current_dashboard?.ok===true&&typeof value.generation==='string'&&value.generation&&
        ['current','month','year'].every(key=>Array.isArray(value.periods?.[key]?.labels)&&
          Array.isArray(value.periods[key].series)&&value.periods[key].notes&&value.totals?.[key])?value:null;
  }
  async function loadDetailGraph(payload, stillCurrent, signal) {
    if(root.ECOPITA_COMPANY_DASHBOARD_DETAIL_MODE!=='primary')return null;
    var from=Date.parse(payload.period.from),to=Date.parse(payload.period.to);
    if(!Number.isFinite(from)||!Number.isFinite(to)||to<from||to-from>365*86400000)return null;
    var value=await requestGraph(payload,stillCurrent,undefined,'primary',signal);
    var period=value?.period,options=value?.options,notes=value?.notes;
    if(value?.ok!==true||typeof value.generation!=='string'||!value.generation||
        period?.type!==payload.period.type||period.from!==payload.period.from||period.to!==payload.period.to||
        !Array.isArray(value.labels)||!value.labels.length||!value.labels.every(label=>typeof label==='string')||
        !Array.isArray(value.series)||!Array.isArray(options?.staffs)||
        !options.staffs.every(staff=>typeof staff?.id==='string'&&typeof staff.label==='string')||
        ![options?.prefs,options?.companies].every(list=>Array.isArray(list)&&list.every(id=>typeof id==='string'))||
        notes?.royalty_direct!==true||typeof notes.keihi_allocation!=='boolean')return null;
    var expected=payload.groups.flatMap(function(group) {
      var ids=group.type==='all'?['all']:group.type==='pref_company'?
        group.prefs.flatMap(pref=>group.companies.map(company=>pref+':'+company)):group.ids;
      return ids.flatMap(id=>payload.metrics.map(metric=>[group.type,id,metric]));
    });
    return expected.length===value.series.length&&value.series.every(function(series,index) {
      var shape=expected[index];
      return series?.group_type===shape[0]&&series.group_id===shape[1]&&series.metric===shape[2]&&
        typeof series.label==='string'&&Array.isArray(series.data)&&series.data.length===value.labels.length&&
        series.data.every(Number.isFinite);
    })?value:null;
  }
  root.ECOPITA_COMPANY_DASHBOARD=Object.freeze({load:load,loadGraph:loadGraph,loadDetailGraph:loadDetailGraph});
})(window);
