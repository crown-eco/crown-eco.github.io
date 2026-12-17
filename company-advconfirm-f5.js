(function(root){
  'use strict';
  var path='/interface/f5/read/company_dashboard_advconfirm', contract='f5-fake-v1';
  var exact=function(value,keys){
    return !!value&&typeof value==='object'&&!Array.isArray(value)&&
      Object.keys(value).length===keys.length&&keys.every(function(key){return Object.hasOwn(value,key);});
  };
  function valid(value,p){
    return exact(value,['ok','period','daily','by_kind','by_staff'])&&value.ok===true&&
      exact(value.period,['type','start','end'])&&value.period.type===p.type&&value.period.start===p.from&&value.period.end===p.to&&
      [['daily',[]],['by_kind',['kind']],['by_staff',['staff']]].every(function([key,extra]){
        return Array.isArray(value[key])&&value[key].every(function(item){
          return exact(item,['date','total','reached'].concat(extra))&&typeof item.date==='string'&&
            /^\d{4}-\d{2}-\d{2}$/.test(item.date)&&item.date>=p.from&&item.date<=p.to&&
            Number.isSafeInteger(item.total)&&item.total>0&&Number.isSafeInteger(item.reached)&&item.reached>=0&&item.reached<=item.total&&
            extra.every(function(field){return typeof item[field]==='string';});
        });
      });
  }
  async function load(p,token,isCurrent,gas,budget){
    var origin=root.ECOPITA_FORM_READ_SITE?.baseUrl;
    var active=function(){
      if(!isCurrent())return false;
      try{return JSON.parse(root.localStorage.getItem('ecopita_session')||'null')?.token===token;}catch(_){return false;}
    };
    if(!isCurrent())return null;
    if(root.ECOPITA_COMPANY_DASHBOARD_ADVCONFIRM_MODE!=='primary'||!origin)return gas();
    if(!active())return null;
    var abort=new AbortController(), timer;
    var timeout=new Promise(function(resolve){timer=root.setTimeout(function(){abort.abort();resolve(null);},budget??18000);});
    async function get(){
      try{
        var response=await root.fetch(origin+path,{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:abort.signal,
          headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Read-Contract':contract,'X-Request-ID':root.crypto.randomUUID()},
          body:JSON.stringify({operation:'company_dashboard_advconfirm',payload:p})});
        return {status:response.status,body:await response.json().catch(function(){return null;})};
      }catch(_){return null;}
    }
    var answer;
    try{
      answer=await Promise.race([get(),timeout]);
      if(answer?.status===503&&active()&&!abort.signal.aborted)answer=await Promise.race([get(),timeout]);
    }finally{root.clearTimeout(timer);}
    if(!active())return null;
    if(answer?.status===200&&exact(answer.body,['contract','state','value'])&&answer.body.contract===contract&&
       answer.body.state==='ready'&&valid(answer.body.value,p))return answer.body.value;
    try{var fallback=await gas();return active()?fallback:null;}
    catch(error){if(!active())return null;throw error;}
  }
  root.ECOPITA_COMPANY_ADVCONFIRM={load:load};
})(typeof window==='object'?window:globalThis);
