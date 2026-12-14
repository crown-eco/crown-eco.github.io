(function(root){
  'use strict';
  var ops=['portal','reward','cases','contract_list'], contract='f5-fake-v1';

  function canonical(value){
    if(Array.isArray(value))return value.map(canonical);
    if(value && typeof value==='object'){
      return Object.fromEntries(Object.keys(value).sort().map(function(key){return [key,canonical(value[key])];}));
    }
    return value;
  }

  async function send(origin,op,token,payload,compare){
    var signal=AbortSignal.timeout(compare?5000:19000);
    var response=await root.fetch(origin+'/interface/f5/read/'+op+(compare?'/compare':''),{
      method:'POST',credentials:'omit',cache:'no-store',redirect:'error',signal:signal,
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Read-Contract':contract,
        'X-Request-ID':root.crypto.randomUUID()},
      body:JSON.stringify({operation:op,payload:payload})
    });
    var body=response.status===204?null:await response.json().catch(function(){return null;});
    return {status:response.status,body:body};
  }

  async function load(options){
    var op=options.operation,config=options.config,token=options.token;
    if(!ops.includes(op)||!config||!['shadow','primary'].includes(config.mode)||
        root.ECOPITA_SITE?.group!=='main'||!token) return options.legacy();
    var origin;
    try{
      var url=new URL(config.origin);
      if(url.protocol==='https:'&&url.origin===config.origin)origin=url.origin;
    }catch(_){}
    if(!origin)return options.legacy();
    var active=function(){return options.isCurrent()&&options.currentToken()===token;};
    if(!active())return options.blocked('session_invalid');
    var loading=send(origin,op,token,options.payload,false).catch(function(){return {status:503,body:null};});
    var ready=function(result){
      return result.status===200&&result.body?.contract===contract&&
        result.body.state==='ready'&&options.acceptValue(result.body.value);
    };
    if(config.mode==='shadow'){
      var baseline=await options.legacy();
      if(op==='contract_list'){
        void loading.then(function(result){
          if(!active())return;
          if(result.status===503&&result.body?.contract===contract&&result.body.state==='blocked'&&
              result.body.reason==='source_unavailable')
            return send(origin,op,token,{outcome:'cloud_503',reason:'source_unavailable'},true);
          if(!ready(result))return;
          var equal=options.acceptValue(baseline)&&options.comparisonFields.every(function(key){
            return JSON.stringify(canonical(baseline[key]))===JSON.stringify(canonical(result.body.value[key]));
          });
          return send(origin,op,token,{outcome:equal?'match':'differ'},true);
        }).catch(function(){});
      }else if(options.acceptValue(baseline)){
        void loading.then(function(result){
          if(!active()||!ready(result))return;
          var fields=options.comparisonFields.filter(function(key){
            return JSON.stringify(canonical(baseline[key]))!==JSON.stringify(canonical(result.body.value[key]));
          });
          return send(origin,op,token,{differences:fields},true);
        }).catch(function(){});
      }
      return baseline;
    }
    var result=await loading;
    if(!active())return options.blocked('session_invalid');
    if(ready(result))return result.body.value;
    if(result.status===401||result.status===403||result.status>=500)return options.legacy();
    if(op==='contract_list'&&result.status===400&&result.body?.contract===contract&&
        result.body.state==='blocked'&&result.body.reason==='input_invalid')return options.legacy();
    if(result.status===409)return options.blocked('write_visibility_hold');
    // contract_list only: every other non-ready answer goes to GAS, which authorizes again.
    if(op==='contract_list')return options.legacy();
    return options.blocked('forbidden_scope');
  }
  root.ECOPITA_MAIN_SCREEN_F5=Object.freeze({load:load});
})(window);
