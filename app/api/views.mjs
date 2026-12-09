import {custody,maxAttempts,settings} from '../config.mjs';
import {InputError} from '../models.mjs';

export const visible=(report,state,user)=>{
  if(report.owner===user)return true;
  for(const m of Object.values(state.matches))if([m.lost,m.found].includes(report.id) && [m.claimant,m.finder].includes(user))return true;
  return report.status==='OPEN'&&!report.responseTo;
};
export function publicReport(report,user){
  return {
    id:report.id,type:report.type,name:report.name,category:report.category,description:report.description,
    date:report.date,time:report.time,zone:report.zone,zoneLabel:settings.zones[report.zone]?.label,
    location:report.type==='Lost'||report.owner===user?report.location:'',
    status:report.status,mine:report.owner===user,photo:report.photo&&(report.publicPhoto||report.owner===user),
    flagged:report.owner===user&&Boolean(report.flagged),responseTo:report.responseTo,
    custody:report.owner===user?custody[report.custody]||null:null
  };
}
export function matchView(m,state,user){
  const role=m.claimant===user?'claimant':'finder';
  const other=state.reports[role==='claimant'?m.found:m.lost];
  const timeline=Object.values(state.audit).filter(entry=>entry.match===m.id)
    .sort((a,b)=>a.at.localeCompare(b.at)||(a.order??0)-(b.order??0))
    .map(({agent,input,output,at})=>({agent,input,output,at}));
  return {
    id:m.id,lost:publicReport(state.reports[m.lost],user),found:publicReport(state.reports[m.found],user),role,
    status:m.status,score:m.score,signals:m.signals,evidence:m.evidence,conflicts:m.conflicts,summary:m.summary,
    kind:m.kind,attemptsLeft:maxAttempts-m.attempts,questions:role==='claimant'&&m.status==='VERIFICATION_PENDING'?m.questions.map(q=>q.text):[],
    handover:m.plan, pickupPhone:m.status==='HANDOVER_SCHEDULED'?other.phone || null:null,timeline
  };
}
export function reportFor(state,id,user){
  const report=state.reports[id];
  if(!report || !visible(report,state,user))throw new InputError('Report unavailable.',404);
  return report;
}
