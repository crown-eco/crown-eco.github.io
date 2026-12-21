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
  root.ECOPITA_DOCUMENT_READ=Object.freeze({read});
})(window);
