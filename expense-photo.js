'use strict';
(function(root){
  const contract='f5-command-fake-v1';
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[0-9a-f]{12}$/i;
  const photoLifetime=3_600_000;
  const driveWindow=60_000;
  let queue=Promise.resolve(), nextAdvance=0;
  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

  function paced(isCurrent,work) {
    const pending=queue.then(async()=>{
      if (!isCurrent()) return null;
      const delay=nextAdvance-Date.now();
      if (delay>0) await pause(delay);
      if (!isCurrent()) return null;
      try { return await work(); }
      finally { nextAdvance=Date.now()+driveWindow; }
    });
    queue=pending.catch(()=>{});
    return pending;
  }
  async function waitForSubmitWindow() {
    let scheduled;
    do {
      scheduled=queue;
      await scheduled;
      const delay=nextAdvance-Date.now();
      if (delay>0) await pause(delay);
    } while (scheduled!==queue);
  }
  function create({baseUrl,fetch,crypto,getSession,groupId,getGroup}) {
    const base=new URL(baseUrl);
    if (base.protocol!=='https:' || base.href!==base.origin+'/') throw Error('expense_photo_site');
    async function request(state,step,payload) {
      const session=getSession();
      if (!session || getGroup(session)!==groupId || session.staffId!==state.staffId || !session.token) return null;
      try {
        const response=await fetch(base.origin+'/interface/f5/command/expense-photo-'+step,{method:'POST',
          headers:{authorization:'Bearer '+session.token,'content-type':'application/json','x-command-contract':contract},
          body:JSON.stringify({operationId:state.operationId,clientRequestId:state.uploadRequestId,payload}),
          signal:AbortSignal.timeout(30_000),redirect:'error',credentials:'omit'});
        const reply=await response.json();
        if (reply?.contract!==contract || reply.operationId!==state.operationId) return null;
        if (reply.reason==='rm_forbidden' && (response.status!==403 || reply.state!=='rejected' || !/^RM-\d+$/.test(state.caseId))) return null;
        if (['photo_reselect','photo_unconfirmed'].includes(reply.reason) &&
            (response.status!==423 || reply.state!=='hold')) return null;
        return reply;
      } catch {return null;}
    }
    return {
      select(payload) {
        return {operationId:crypto.randomUUID(),uploadRequestId:crypto.randomUUID(),staffId:getSession()?.staffId,
          caseId:payload.caseId,payload,ticket:null,working:false,stageAttempts:0,until:Date.now()+photoLifetime};
      },
      async advance(state,isCurrent=()=>true) {
        if (state.working || !isCurrent()) return null;
        if (state.terminal) return state.terminal;
        function terminal(reply) {
          if (!isCurrent()) return null;
          const reason=reply?.state==='rejected'&&reply.reason==='rm_forbidden'?'rm_forbidden':
            reply?.state==='hold'&&['photo_reselect','photo_unconfirmed'].includes(reply.reason)?reply.reason:null;
          if (!reason) return null;
          state.ticket=null;
          state.payload=null;
          state.until=0;
          state.terminal={state:reason};
          return state.terminal;
        }
        if (Date.now()>=state.until) return terminal({state:'hold',reason:'photo_reselect'});
        state.working=true;
        try {
          return await paced(()=>isCurrent()&&Date.now()<state.until,async()=>{
            if (!state.ticket) {
              state.stageAttempts++;
              const result=await request(state,'stage',state.payload);
              const refused=terminal(result);
              if (refused) return refused;
              if (result?.state!=='staged' || typeof result.photoTicket!=='string' || !isCurrent()) return null;
              state.ticket=result.photoTicket;
              state.until=Date.now()+photoLifetime;
              state.payload=null;
            }
            // Portal checks the authoritative status before accepting the same operation again.
            const ready=await request(state,'advance',{photoTicket:state.ticket,start:true});
            const refused=terminal(ready);
            if (refused) return refused;
            return isCurrent() && ready?.state==='ready' && uuid.test(ready.receiptId??'') ? ready.receiptId:null;
          });
        } finally {state.working=false;}
      },
    };
  }
  if (typeof module!=='undefined' && module.exports) module.exports={create,waitForSubmitWindow};
  else root.ECOPITA_EXPENSE_PHOTO={create,waitForSubmitWindow};
})(globalThis);
