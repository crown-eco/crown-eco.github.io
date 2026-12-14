'use strict';
(function(root){
  const contract='f5-command-fake-v1';
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/i;
  function create({baseUrl,fetch,crypto,getSession}) {
    const base=new URL(baseUrl);
    if (base.protocol!=='https:' || base.href!==base.origin+'/') throw Error('expense_photo_site');
    async function request(state,step,payload) {
      const session=getSession();
      if (session?.groupId!=='main' || session.staffId!==state.staffId || !session.token) return null;
      try {
        const response=await fetch(base.origin+'/interface/f5/command/expense-photo-'+step,{method:'POST',
          headers:{authorization:'Bearer '+session.token,'content-type':'application/json','x-command-contract':contract},
          body:JSON.stringify({operationId:state.operationId,clientRequestId:state.uploadRequestId,payload}),
          signal:AbortSignal.timeout(30_000),redirect:'error',credentials:'omit'});
        const reply=await response.json();
        return reply?.contract===contract && reply.operationId===state.operationId ? reply:null;
      } catch {return null;}
    }
    return {
      select(payload) {
        return {operationId:crypto.randomUUID(),uploadRequestId:crypto.randomUUID(),staffId:getSession()?.staffId,
          payload,ticket:null,started:false,working:false,until:0};
      },
      async advance(state,isCurrent=()=>true) {
        if (state.working || !isCurrent()) return null;
        state.working=true;
        try {
          if (!state.ticket) {
            const result=await request(state,'stage',state.payload);
            if (result?.state!=='staged' || typeof result.photoTicket!=='string' || !isCurrent()) return null;
            state.ticket=result.photoTicket;
            state.until=Date.now()+3_600_000;
            state.payload=null;
          }
          if (Date.now()>=state.until) return null;
          const start=!state.started;
          state.started=true;
          const ready=await request(state,'advance',{photoTicket:state.ticket,start});
          return isCurrent() && ready?.state==='ready' && uuid.test(ready.receiptId??'') ? ready.receiptId:null;
        } finally {state.working=false;}
      },
    };
  }
  if (typeof module!=='undefined' && module.exports) module.exports={create};
  else root.ECOPITA_EXPENSE_PHOTO={create};
})(globalThis);
