import {randomUUID} from 'node:crypto';

/** Queue one durable, privacy-safe notification per user and event. */
export function notify(state,match,event){
  const messages={
    MATCH_PROPOSED:'A possible item match is ready to review.',
    VERIFICATION_PENDING:'Ownership verification is ready.',
    VERIFIED:'Ownership verified. The finder can propose a handover.',
    VERIFICATION_FAILED:'The ownership answers could not be verified.',
    LOCKED_OUT:'Verification needs staff review.',
    HANDOVER_PROPOSED:'A handover plan is ready to confirm.',
    HANDOVER_SCHEDULED:'The handover has been confirmed.',
    RECOVERED:'The item has been marked recovered.',
    REJECTED:'Staff closed this match.',
    EXPIRED:'This match has expired.',
    REMINDER:'A possible match is still waiting for review.'
  };
  const queued=[];
  for(const who of new Set([match.claimant,match.finder])){
    const id=randomUUID(), record={id,who,event,message:messages[event],href:'#match='+encodeURIComponent(match.id),at:new Date().toISOString(),read:false};
    state.notifications[id]=record;
    queued.push({id,event,who,href:record.href,message:record.message});
  }
  return queued;
}
export const logNotifier={send({id,event}){console.info(JSON.stringify({kind:'notification',id,event}));}};

/** Deliver only the generic alert and a link after the operator enables email. */
export function sendGridNotifier({key,from,origin,emailFor,fetcher=fetch}){
  return {
    async send({who,event,message,href}){
      const to=await emailFor(who);
      if(!to)return;
      const result=await fetcher('https://api.sendgrid.com/v3/mail/send',{
        method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
        signal:AbortSignal.timeout(3500),
        body:JSON.stringify({personalizations:[{to:[{email:to}]}],from:{email:from},
          subject:'CampusLoop update',content:[{type:'text/plain',value:message+'\n\n'+new URL(href,origin).href}],
          categories:[event]})
      });
      if(!result.ok)throw new Error('Email provider did not accept the notification.');
    }
  };
}
