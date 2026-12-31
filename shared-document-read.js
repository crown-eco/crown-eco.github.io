(function(root){
  'use strict';
  // Pin the site's pair at startup. Company Pages also publish an independent
  // slot/group pair in the order configuration before loading this helper.
  const initialSite=root.ECOPITA_FORM_READ_SITE?.siteSlot;
  const initialGroup=root.ECOPITA_SITE?.group;
  const orderRequired=root.ECOPITA_SITE?.baseUrl!==undefined || root.ECOPITA_ORDER_COMMAND!==undefined;
  function validSite(site,group){
    const config=root.ECOPITA_FORM_READ_SITE, order=root.ECOPITA_ORDER_COMMAND;
    if(site!==initialSite || group!==initialGroup || config?.siteSlot!==site ||
       root.ECOPITA_SITE?.group!==group) return false;
    if(site==='main') return group==='main' && (config.groupId===undefined || config.groupId===group) &&
      order?.siteSlot===undefined && order?.groupId===undefined;
    return ['site_2','site_3','site_4'].includes(site) && typeof group==='string' &&
      /^[a-z][a-z0-9_-]{0,63}$/.test(group) && group!=='main' && config.groupId===group &&
      ((!orderRequired && !order && root.ECOPITA_SITE?.baseUrl===undefined) ||
       (order?.siteSlot===site && order.groupId===group));
  }
  const version='f5-fake-v1';
  function requireValid(condition){if(!condition) throw Error('document_read_unavailable');}
  function privateText(value){
    const folded=value.normalize('NFKC').replace(/[\p{M}\p{Cf}\s\p{Pd}_./:ー−]/gu,'');
    return /(?:AC|AF|AG|AP|AR|AT|ES|GP)\p{Nd}/iu.test(folded);
  }
  function checked(op,dto){
    requireValid(dto && typeof dto.ok==='boolean');
    if(!dto.ok){
      const safe=['該当なし','担当者番号が空です','無効なクーポンコードです','このクーポンは期限切れです','割引金額が設定されていません','コードが空です'];
      requireValid(safe.includes(dto.error));
      return {ok:false,error:dto.error};
    }
    if(op==='staff_flags'){
      requireValid(typeof dto.customDiagFee==='boolean' && typeof dto.consent_photo_required==='boolean');
      return {ok:true,customDiagFee:dto.customDiagFee,consent_photo_required:dto.consent_photo_required};
    }
    if(op==='staff_lookup'){
      requireValid(typeof dto.staff_name==='string' && dto.staff_name.trim() && !privateText(dto.staff_name));
      return {ok:true,staff_name:dto.staff_name};
    }
    requireValid(Number.isFinite(dto.discount) && dto.discount>0);
    return {ok:true,discount:dto.discount};
  }
  async function read(operation,payload,gas){
    const config=root.ECOPITA_FORM_READ_SITE, site=config?.siteSlot, group=root.ECOPITA_SITE?.group;
    requireValid(validSite(site,group));
    const url=new URL(config.baseUrl);
    requireValid(url.protocol==='https:' && !url.username && !url.password);
    const {token,staffId,expiresAt}=root.ECOPITA_SESSION||{};
    function current(){
      const session=root.ECOPITA_SESSION;
      requireValid(token && staffId && session?.token===token && staffId===session.staffId &&
        expiresAt===session.expiresAt && (Number(expiresAt)||Date.parse(expiresAt))>Date.now() &&
        validSite(site,group));
    }
    current();
    const keys=Object.keys(payload);
    requireValid(operation==='staff_flags' && !keys.length ||
      operation==='staff_lookup' && keys.length===1 && typeof payload.staff_id==='string' && /^\d{4}$/.test(payload.staff_id) ||
      operation==='coupon_lookup' && keys.length===1 && typeof payload.code==='string' && payload.code.length<=128 && payload.code.trim() &&
        payload.code.trim()===payload.code && !privateText(payload.code));
    const id=root.crypto.randomUUID(), controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),5000);
    async function rescue(){
      current();
      requireValid(root.ECOPITA_DOCUMENT_GAS_FALLBACK===undefined || root.ECOPITA_DOCUMENT_GAS_FALLBACK===true);
      const result=await gas();
      current();
      return checked(operation,result);
    }
    try {
      let response;
      try {
        response=await root.fetch(url.origin+'/interface/f5/read/'+operation,{
          method:'POST',credentials:'omit',mode:'cors',cache:'no-store',redirect:'error',signal:controller.signal,
          headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-request-id':id,'x-read-contract':version},
          body:JSON.stringify({operation,payload})
        });
      } catch(error) {
        requireValid(error instanceof TypeError || controller.signal.aborted);
        return rescue();
      }
      current();
      if([502,504].includes(response.status)) return rescue();
      requireValid(response.status===200 || response.status===503);
      let body;
      try { body=await response.json(); }
      catch(error){
        requireValid(controller.signal.aborted && response.status===200);
        return rescue();
      }
      current();
      requireValid(body?.contract===version && body.control?.request_id===id &&
        body.control.operation===operation && body.control.site===site);
      if(body.state==='material_stale')return rescue();
      requireValid(response.status===200 && body.state==='ready');
      return checked(operation,body.dto);
    } finally {clearTimeout(timer);}
  }
  // Missing entries retain the existing page handler.
  const counters=Object.create(null);
  const known=['quote_lookup','coupon_lookup','staff_lookup','staff_flags','lookup','contract_list',
    'report_attachment_status','invoice_sales_progress','write_async_status'];
  const retry=()=>{throw Error('読み取れませんでした。もう一度お試しください。');};
  function mode(op){
    if(!known.includes(op))return retry();
    const group=root.ECOPITA_SITE?.group, session=root.ECOPITA_SESSION;
    if(group!==initialGroup)return retry();
    const flags=root.ECOPITA_DOCUMENT_SCREEN_READS;
    if(!flags||!Object.hasOwn(flags,group))return 'current';
    if(!flags[group]||typeof flags[group]!=='object')return retry();
    if(!Object.hasOwn(flags[group],op))return 'current';
    const value=flags[group][op];
    return ['gas','compare','db'].includes(value)?value:retry();
  }
  function count(op,reason,n=1){
    const key=op+'.'+reason;
    counters[key]=(counters[key]||0)+n;
    // Telemetry never owns the result or the rendering lifecycle.
    try {
      const config=root.ECOPITA_FORM_READ_SITE, session=root.ECOPITA_SESSION;
      if(!validSite(config?.siteSlot,initialGroup)||!session?.token)return;
      const origin=new URL(config.baseUrl);
      if(origin.protocol!=='https:'||origin.username||origin.password)return;
      void root.fetch(origin.origin+'/interface/f5/read/document_compare',{
        method:'POST',credentials:'omit',mode:'cors',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(4000),
        headers:{'content-type':'application/json',authorization:'Bearer '+session.token,
          'x-request-id':root.crypto.randomUUID(),'x-read-contract':version},
        body:JSON.stringify({operation:op,reason,count:n})
      }).catch(()=>{});
    } catch {}
  }
  function canonical(x){
    if(Array.isArray(x))return x.map(canonical);
    if(x&&typeof x==='object')return Object.keys(x).sort().map(k=>[k,canonical(x[k])]);
    return x;
  }
  function compare(op,a,b){
    if(op==='report_attachment_status'&&[a,b].some(v=>v?.ok!==true&&v?.reason!=='invoice_number_unavailable')){
      count(op,'unreadable');
      return;
    }
    if(op==='quote_lookup'&&a?.registered===false){
      const keys=['name','address','email','tel','staff_id'];
      if(b?.unregistered!==true||!b.fields||!keys.every(k=>Object.hasOwn(b.fields,k)&&
        typeof b.fields[k]==='string'&&typeof a[k]==='string')||!a.staff_id||a.staff_id!==b.fields.staff_id){
        count(op,b?.outcome==='none'?'unregistered_none':b?.outcome==='unavailable'?'unregistered_unreadable':'unregistered_uncomparable');
        return;
      }
      for(const k of keys){
        const outcome=a[k]===b.fields[k]?(a[k]===''?'empty':'equal'):'different';
        count(op,k+'_'+outcome);
      }
      return;
    }
    count(op,JSON.stringify(canonical(a))===JSON.stringify(canonical(b))?'equal':'different');
  }
  function retained(op,payload){
    return ['write_async_status','invoice_sales_progress'].includes(op) ||
      ['contract_list','quote_lookup','lookup','report_attachment_status'].includes(op)&&/^(RM|CPD|CPM)-/.test(payload.case_id||'') ||
      op==='report_attachment_status'&&!!payload.issue_as_staff_id;
  }
  function gasActor(){
    const s=root.ECOPITA_SESSION;
    return s?.role==='admin'||s?.isAdmin===true||s?.companyRole==='company_admin'||s?.admin_group_ids?.length>0;
  }
  async function choose(op,gas,cloud,current=gas,payload={}){
    const route=mode(op);
    if(route==='current')return current();
    if(route==='gas')return gas();
    const who=root.ECOPITA_SESSION, identity=who?.token, staff=who?.staffId, expiry=who?.expiresAt;
    const unchanged=()=>root.ECOPITA_SITE?.group===initialGroup&&root.ECOPITA_SESSION?.token===identity&&
      root.ECOPITA_SESSION?.staffId===staff&&root.ECOPITA_SESSION?.expiresAt===expiry&&mode(op)===route;
    const keep=retained(op,payload)||(!['staff_flags','staff_lookup','coupon_lookup'].includes(op)&&gasActor());
    if(route==='compare'){
      const answer=await current();
      void Promise.resolve().then(async()=>{
        if(!unchanged())return;
        if(keep){count(op,'retained');return;}
        try{
          const copy=await cloud();
          if(unchanged()){
            if(copy?.documentGas)count(op,'retained');
            else compare(op,answer,copy);
          }
        }catch{
          if(unchanged())count(op,op==='quote_lookup'&&answer?.registered===false?'unregistered_uncomparable':'unreadable');
        }
      }).catch(()=>{});
      return answer;
    }
    if(keep)return gas();
    let answer;
    try{answer=await cloud();}catch{
      if(op==='report_attachment_status'&&unchanged())
        return {ok:false,reason:'unknown',error:'送信状況を確認できません。入力を残してもう一度確認してください'};
      return retry();
    }
    if(!unchanged())return retry();
    if(['contract_list','quote_lookup','lookup'].includes(op)&&answer?.documentGas===true){
      const originalAnswer=await gas();
      return unchanged()?originalAnswer:retry();
    }
    if(op==='quote_lookup'&&answer?.unregistered===true){
      const result=await gas();
      if(!unchanged())return retry();
      const fields=answer.fields;
      if(answer.outcome!=='found'||result?.ok!==true||result.registered!==false||
        result.case_id!==payload.case_id||gasActor()||!staff||fields?.staff_id!==staff||
        (result.staff_id&&result.staff_id!==staff)||
        !['name','address','email','tel','staff_id'].every(k=>typeof fields[k]==='string'&&!privateText(fields[k])))return result;
      return {...result,name:fields.name,address:fields.address};
    }
    return answer;
  }
  function invoiceAttachment(dto,payload){
    const exact=(v,keys)=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
    if(!['issue','doc_invoice'].includes(payload.route)||!payload.case_id||!payload.client_submission_id)return retry();
    if(dto?.ok===false&&exact(dto,['ok','error','reason'])&&dto.reason==='invoice_number_unavailable')
      return {ok:false,reason:'invoice_number_unavailable',error:'この番号は使えません。入力を残したまま運営へ連絡してください'};
    if(dto?.ok!==true)return retry();
    if(dto.found===false){
      if(!exact(dto,['ok','found','can_start_new','can_retry','file_ready'])||
        dto.can_start_new!==true||dto.can_retry!==false||dto.file_ready!==false)return retry();
      return dto;
    }
    if(Object.keys(dto).some(k=>!['ok','found','state','file_ready','can_retry','can_start_new','restart_after_ms','result'].includes(k))||
      dto.found!==true||!['preparing','available','accepted','working','done','manual','rejected','failed'].includes(dto.state)||
      typeof dto.file_ready!=='boolean'||typeof dto.can_start_new!=='boolean'||
      dto.can_retry!==['preparing','accepted','working','available'].includes(dto.state)||
      (dto.can_start_new ? dto.state!=='failed'||!Number.isSafeInteger(dto.restart_after_ms)||dto.restart_after_ms<=0 :
        dto.restart_after_ms!==undefined))return retry();
    const safe={ok:true,found:true,state:dto.state,can_start_new:dto.can_start_new,can_retry:dto.can_retry,file_ready:dto.file_ready};
    if(dto.can_start_new)safe.restart_after_ms=dto.restart_after_ms;
    if(dto.result!==undefined){
      const allowed=['ok','case_id','status','uriage_queued','report_id','write_async_status','write_async_status_enabled','report_attachment_operation_id','attachment_state'];
      if(!dto.result||typeof dto.result!=='object'||Array.isArray(dto.result)||
        dto.result.case_id!==undefined&&dto.result.case_id!==payload.case_id||
        Object.keys(dto.result).some(k=>!allowed.includes(k)))return retry();
      safe.result=dto.result;
    }
    return safe;
  }
  async function request(op,payload){
    const config=root.ECOPITA_FORM_READ_SITE, site=config?.siteSlot, group=root.ECOPITA_SITE?.group;
    requireValid(validSite(site,group));
    const url=new URL(config.baseUrl), {token,staffId,expiresAt}=root.ECOPITA_SESSION||{};
    requireValid(url.protocol==='https:'&&!url.username&&!url.password);
    function current(){
      const now=root.ECOPITA_SESSION;
      requireValid(token&&staffId&&now?.token===token&&now.staffId===staffId&&now.expiresAt===expiresAt&&
        (Number(expiresAt)||Date.parse(expiresAt))>Date.now()&&validSite(site,group)&&
        url.origin===new URL(root.ECOPITA_FORM_READ_SITE.baseUrl).origin);
    }
    current();
    const id=root.crypto.randomUUID(), company=op==='contract_list'&&group!=='main';
    const path=company?'/interface/f5/company/read/':'/interface/f5/read/';
    const status=['report_attachment_status','invoice_sales_progress','write_async_status'].includes(op);
    const endpoint=status?'invoice_status':
      op==='quote_lookup'&&mode(op)==='compare'?'document_compare_quote_lookup':company||op==='quote_lookup'||op==='lookup'?'document_'+op:op;
    const response=await root.fetch(url.origin+path+endpoint,{
      method:'POST',credentials:'omit',mode:'cors',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(19000),
      headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-request-id':id,'x-read-contract':version},
      body:JSON.stringify({operation:op,payload})
    });
    requireValid(response.status===200);
    const body=await response.json();
    current();
    requireValid(body?.contract===version);
    if(op==='contract_list'){
      if(company&&body.state==='document_gas'&&body.value===undefined)return {documentGas:true};
      const v=body.value;
      requireValid(body.state==='ready'&&typeof v?.case_id_valid==='boolean'&&
        ((v.ok===true&&v.case_id_valid&&Array.isArray(v.contracts)&&Array.isArray(v.versions)&&typeof v.has_completion==='boolean')||
        (v.ok===false&&(!v.case_id_valid||v.error==='該当する契約・見積書が見つかりません'))));
      return v;
    }
    requireValid(body.control?.request_id===id&&body.control.site===site&&body.control.operation===op);
    if((op==='lookup'&&body.state==='document_gas'||op==='quote_lookup'&&body.state==='unsupported'&&body.reason==='document_gas')&&body.dto===undefined)
      return {documentGas:true};
    if(op==='quote_lookup'&&body.state==='unsupported'&&body.reason==='unregistered'&&body.dto===undefined)
      return {unregistered:true,fields:body.verifiedFields,outcome:body.outcome};
    requireValid(body.state==='ready'&&typeof body.dto?.ok==='boolean');
    const v=body.dto;
    if(op==='quote_lookup')return root.S2FormRead.project(v,op,payload.case_id);
    if(op==='report_attachment_status')return invoiceAttachment(v,payload);
    if(status&&v.ok!==true&&v.state!=='unknown')return retry();
    if(op==='lookup'){
      requireValid(v.ok===true?typeof v.case_id==='string'&&v.case_id.trim()!==''&&v.case_id_valid===true&&
        (payload.case_id?v.case_id===payload.case_id:!!payload.contract_id):
        v.case_id_valid===false||v.code==='busy_caseid_check'||
        (!payload.contract_id&&v.case_id_valid===true&&v.error==='案件が見つかりません'));
    }
    return v;
  }
  function auxiliary(op,payload,gas){
    return choose(op,async()=>{
      const session=root.ECOPITA_SESSION;
      const verify=()=>requireValid(validSite(root.ECOPITA_FORM_READ_SITE?.siteSlot,root.ECOPITA_SITE?.group)&&
        session?.token&&session?.staffId&&session.token===root.ECOPITA_SESSION?.token&&
        session.staffId===root.ECOPITA_SESSION?.staffId&&(Number(session.expiresAt)||Date.parse(session.expiresAt))>Date.now());
      verify();const answer=await gas();verify();return checked(op,answer);
    },()=>read(op,payload,retry),()=>read(op,payload,gas),payload);
  }
  function invoice(payload,gas,current=gas){
    const op=payload.invoice_sales_progress===true?'invoice_sales_progress':payload.form_type;
    const query=op==='lookup'?{case_id:payload.case_id,contract_id:payload.contract_id}:
      op==='contract_list'?{case_id:payload.case_id}:Object.fromEntries(Object.entries(payload).filter(([k])=>k!=='form_type'));
    return choose(op,gas,()=>request(op,query),current,payload);
  }
  root.ECOPITA_DOCUMENT_SCREEN=Object.freeze({invoice,auxiliary,mode,
    counts:()=>({...counters}),quote:(case_id,gas,current)=>choose('quote_lookup',gas,()=>request('quote_lookup',{case_id}),current,{case_id})});
  root.ECOPITA_DOCUMENT_READ=Object.freeze({read});
})(window);
