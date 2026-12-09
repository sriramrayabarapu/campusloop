import {randomUUID} from 'node:crypto';
import {maxAttempts,settings} from './config.mjs';
import {InputError,reportInput} from './models.mjs';
import {normalizePhoto,intakeAgent} from './agents/intake.mjs';
import {calculate,matchingAgent} from './agents/matching.mjs';
import {makeQuestions,gradeQuestions} from './agents/verification.mjs';
import {notify} from './agents/notification.mjs';
import {proposeHandover} from './agents/recovery.mjs';

const transitions={
  OPEN:['MATCH_PROPOSED','EXPIRED'], MATCH_PROPOSED:['VERIFICATION_PENDING','VERIFIED','REJECTED','EXPIRED'],
  VERIFICATION_PENDING:['VERIFIED','LOCKED_OUT','REJECTED','EXPIRED'],
  LOCKED_OUT:['VERIFIED','REJECTED','EXPIRED'], VERIFIED:['HANDOVER_SCHEDULED','REJECTED','EXPIRED'],
  HANDOVER_SCHEDULED:['RECOVERED','EXPIRED'], RECOVERED:[], REJECTED:[], EXPIRED:[]
};
const active=status=>!['RECOVERED','REJECTED','EXPIRED'].includes(status);
export function transition(match,next){
  if(!transitions[match.status]?.includes(next))throw new InputError('This action is unavailable at the current stage.',409);
  match.status=next;
}
const now=()=>new Date().toISOString();
const missing=()=>new InputError('This item is unavailable.',404);
const denied=()=>new InputError('This action belongs to the other participant.',403);
function audit(state,match,agent,input,output){
  const id=randomUUID();
  const order=Object.values(state.audit).filter(entry=>entry.match===match.id).length;
  state.audit[id]={id,match:match.id,agent,input,output,order,at:now()};
}
function event(state,match,agent,next,input,deliver){
  transition(match,next);
  audit(state,match,agent,input,next);
  deliver.push(...notify(state,match,next));
}
export function limit(state,key,max,period){
  const time=Date.now(), latest=state.limits[key];
  const current=latest && latest.until>time?latest:{until:time+period,count:0};
  if(current.count>=max)throw new InputError('Too many requests. Try again later.',429);
  state.limits[key]={...current,count:current.count+1};
}
function link(state,comparison,questions,deliver,kind='automatic'){
  const {lost,found}=comparison, id=lost.id+'~'+found.id;
  if(state.matches[id] || state.reports[lost.id]?.status!=='OPEN'||state.reports[found.id]?.status!=='OPEN')return;
  if(state.reports[lost.id].revision!==lost.revision || state.reports[found.id].revision!==found.revision)return;
  const {score,signals,evidence,conflicts,summary}=comparison;
  const match={id,lost:lost.id,found:found.id,claimant:lost.owner,finder:found.owner,status:'OPEN',created:now(),
    score,signals,evidence,conflicts,summary,kind,questions,attempts:0,grading:null,plan:null,reminded:false};
  state.matches[id]=match;
  audit(state,match,'Intake','Two candidate reports','Validated item evidence');
  event(state,match,'Matching','MATCH_PROPOSED','Compared opposite reports',deliver);
  if(questions.filter(q=>q.expected).length>=2)event(state,match,'Verification','VERIFICATION_PENDING','Prepared neutral ownership prompts',deliver);
}
export function orchestrator({repo,photos,ai,notifier}){
  const intake=intakeAgent(ai);
  const deliver=async records=>{for(const record of records)try{await notifier.send(record);}catch{console.warn('Optional notification delivery failed');}};
  return {
    async update(scope,user,id,data,ip){
      const state=await repo.read(scope);
      const original=state.reports[id];
      if(!original)throw missing();
      if(original.owner!==user)throw denied();
      const associated=m=>m.lost===id || m.found===id;
      const editable=(report,matches)=>report.status==='OPEN' && !matches.some(m=>associated(m)&&active(m.status)&&
        (m.grading || m.attempts || !['MATCH_PROPOSED','VERIFICATION_PENDING'].includes(m.status)));
      if(!editable(original,Object.values(state.matches)))throw new InputError('This report is already in verification or recovery.',409);
      const valid=reportInput({type:original.type,category:original.category,custody:original.custody,responseTo:original.responseTo,phone:original.phone,...data});
      await repo.transact(scope,s=>{limit(s,'report-user:'+user,8,3600000);limit(s,'report-ip:'+ip,35,3600000);});
      const changed=original.name!==valid.name || original.description!==valid.description;
      const photo=changed&&original.photo?{jpeg:await photos.get(id),features:original.signature}:null;
      const analysis=changed?await intake(valid,photo):{};
      const updated={...original,...analysis,name:valid.name,description:valid.description,location:valid.location,zone:valid.zone,
        time:valid.time,date:valid.date,phone:valid.phone,flagged:valid.textFlag || original.flagged || Boolean(analysis.flagged),revision:(original.revision || 0)+1};
      const pending=[];
      await repo.transact(scope,s=>{
        const latest=s.reports[id], matches=Object.values(s.matches);
        if(latest.revision!==original.revision || !editable(latest,matches))throw new InputError('This report changed. Reload and try again.',409);
        s.reports[id]=updated;
        for(const m of matches.filter(m=>associated(m)&&active(m.status)&&m.kind==='automatic')){
          const evidence=calculate(s.reports[m.lost],s.reports[m.found]);
          if(!evidence || evidence.score<settings.threshold)event(s,m,'Matching','EXPIRED','An edited report no longer meets the threshold',pending);
          else {Object.assign(m,evidence);audit(s,m,'Matching','Report edited','Comparison updated');}
        }
        if(!updated.responseTo){
          const pairs=Object.values(s.reports).filter(other=>other.status==='OPEN'&&!other.responseTo&&other.type!==updated.type)
            .map(other=>{
              const [lost,found]=updated.type==='Lost'?[updated,other]:[other,updated];
              return {lost,found,...calculate(lost,found)};
            }).filter(pair=>pair.score>=settings.threshold).sort((a,b)=>b.score-a.score).slice(0,settings.topK);
          for(const pair of pairs)link(s,pair,pair.found.questions,pending);
        }
      });
      await deliver(pending);
      return {id,flagged:updated.flagged};
    },
    async create(scope,user,data,ip){
      const report=reportInput(data), id=randomUUID(), pending=[];
      await repo.transact(scope,s=>{
        limit(s,'report-user:'+user,8,3600000);
        limit(s,'report-ip:'+ip,35,3600000);
        if(report.photo)limit(s,'photo:'+user,6,3600000);
        if(Object.keys(s.reports).length>=250)throw new InputError('This board reached its report capacity.',409);
        if(report.responseTo){
          const lost=s.reports[report.responseTo];
          if(!lost || lost.type!=='Lost' || lost.status!=='OPEN'||lost.owner===user)throw new InputError('Only another user can respond to this open lost report.',409);
        }
      });
      const photo=await normalizePhoto(report.photo);
      const analysis=await intake(report,photo);
      const questions=report.type==='Found'?await makeQuestions(report.details,ai):[];
      const {photo:unusedPhoto,details:unusedDetails,textFlag:unusedText,...clean}=report;
      const record={...clean,...analysis,id,owner:user,status:'OPEN',photo:Boolean(photo),created:now(),questions};
      const current=await repo.read(scope);
      const candidates=record.responseTo?[]:await matchingAgent(record,Object.values(current.reports).filter(r=>r.type!==record.type&&!r.responseTo),ai,r=>photos.get(r.id).catch(()=>null));
      if(photo)await photos.put(id,photo.jpeg);
      try{
        await repo.transact(scope,s=>{
          if(Object.keys(s.reports).length>=250)throw new InputError('This board reached its report capacity.',409);
          const target=record.responseTo?s.reports[record.responseTo]:null;
          if(record.responseTo && target?.status!=='OPEN')throw new InputError('This lost report is no longer open.',409);
          if(target)record.category=target.category;
          s.reports[id]=record;
          if(target)link(s,{lost:target,found:record,score:null,signals:{},evidence:['Finder responded to this report directly'],conflicts:[],summary:'Direct finder response.'},questions,pending,'response');
          for(const pair of candidates)if(pair.score>=settings.threshold)link(s,pair,pair.found.questions,pending);
        });
      }catch(error){if(photo)await photos.remove(id).catch(()=>{});throw error;}
      // Reconcile concurrent reports that committed after the initial read without repeating model calls.
      if(!record.responseTo){
        const state=await repo.read(scope);
        const newer=Object.values(state.reports).filter(r=>r.type!==record.type&&!r.responseTo&&!current.reports[r.id]);
        if(newer.length){
          const extra=await matchingAgent(record,newer,{enabled:false},()=>null);
          await repo.transact(scope,s=>{for(const pair of extra)if(pair.score>=settings.threshold)link(s,pair,pair.found.questions,pending);});
        }
      }
      await deliver(pending);
      return {id,flagged:record.flagged,analyzed:record.analyzed};
    },
    async act(scope,user,id,action,data,ip,staff=false){
      const pending=[];
      if(action==='answer'){
        const job=randomUUID();
        const claimed=await repo.transact(scope,s=>{
          const m=s.matches[id];
          if(!m)throw missing();
          if(user!==m.claimant)throw denied();
          if(m.status!=='VERIFICATION_PENDING'||m.attempts>=maxAttempts || (m.grading && Date.now()-m.grading.at<60000))
            throw new InputError('Verification is currently unavailable.',409);
          if(data.answers.length!==m.questions.length)throw new InputError('Answer each question or choose to skip it.');
          limit(s,'grade-user:'+user,12,900000);
          limit(s,'grade-ip:'+ip,40,900000);
          m.grading={id:job,at:Date.now()};
          return structuredClone(m.questions);
        });
        let result;
        try{result=await gradeQuestions(claimed,data.answers,ai);}
        catch(error){await repo.transact(scope,s=>{if(s.matches[id]?.grading?.id===job)s.matches[id].grading=null;});throw error;}
        const outcome=await repo.transact(scope,s=>{
          const m=s.matches[id];
          if(m.grading?.id!==job||m.status!=='VERIFICATION_PENDING')throw new InputError('This verification changed while grading.',409);
          m.grading=null;
          m.attempts++;
          m.grades=result.graded;
          if(result.pass)event(s,m,'Verification','VERIFIED','Ownership answers accepted',pending);
          else if(m.attempts>=maxAttempts)event(s,m,'Verification','LOCKED_OUT','Attempt limit reached',pending);
          else {
            audit(s,m,'Verification','Answers graded','Not enough evidence');
            pending.push(...notify(s,m,'VERIFICATION_FAILED'));
          }
          return {pass:result.pass,attemptsLeft:maxAttempts-m.attempts};
        });
        await deliver(pending);
        return outcome;
      }
      const outcome=await repo.transact(scope,s=>{
        if(action==='self-recover'){
          const report=s.reports[id];
          if(!report)throw missing();
          if(report.owner!==user)throw denied();
          if(report.type!=='Lost'||report.status!=='OPEN')throw new InputError('Only open lost reports can be closed this way.',409);
          report.status='RECOVERED';
          for(const item of Object.values(s.matches))if(item.lost===id && active(item.status))event(s,item,'Recovery','EXPIRED','Reporter recovered the item independently',pending);
          return {ok:true};
        }
        if(action==='override'){
          if(!staff)throw denied();
          const lost=s.reports[id], found=s.reports[data.found];
          if(!lost||!found||lost.type!=='Lost'||found.type!=='Found'||lost.owner===found.owner||
            (found.responseTo && found.responseTo!==id))throw new InputError('Choose an eligible lost and found pair.');
          link(s,{lost,found,score:null,signals:{},evidence:['Staff linked these reports'],conflicts:[],summary:'Reviewed by staff.'},
            found.questions,pending,'staff');
          return {ok:true};
        }
        const m=s.matches[id];
        if(!m)throw missing();
        if(!staff && ![m.finder,m.claimant].includes(user))throw denied();
        if(action==='review'){
          if(!staff)throw denied();
          event(s,m,'Staff review',data.approve?'VERIFIED':'REJECTED','Staff decision recorded',pending);
        }else if(action==='propose'){
          if(user!==m.finder)throw denied();
          if(m.status!=='VERIFIED'||m.plan)throw new InputError('Verify ownership before proposing handover.',409);
          m.plan=proposeHandover(s.reports[m.found]);
          audit(s,m,'Recovery','Finder confirmed availability','Pickup windows proposed');
          pending.push(...notify(s,m,'HANDOVER_PROPOSED'));
        }else if(action==='confirm'){
          if(user!==m.claimant)throw denied();
          if(!m.plan?.windows.includes(data.window))throw new InputError('Choose one of the proposed pickup times.');
          if(Object.values(s.matches).some(x=>x.id!==m.id && x.status==='HANDOVER_SCHEDULED' && (x.lost===m.lost||x.found===m.found)))
            throw new InputError('One of these reports already has a handover.',409);
          m.plan.selected=data.window;
          event(s,m,'Recovery','HANDOVER_SCHEDULED','Claimant accepted a pickup window',pending);
        }else if(action==='collect'){
          if(user!==m.claimant)throw denied();
          event(s,m,'Recovery','RECOVERED','Claimant confirmed collection',pending);
          s.reports[m.lost].status=s.reports[m.found].status='RECOVERED';
          for(const item of Object.values(s.matches))if(item.id!==m.id && active(item.status) &&
            (item.lost===m.lost || item.found===m.found))event(s,item,'Recovery','EXPIRED','Item collected through another match',pending);
        }else throw missing();
        return {ok:true};
      });
      await deliver(pending);
      return outcome;
    },
    async sweep(scope){
      const pending=[];
      const count=await repo.transact(scope,s=>{
        const before=Date.now()-settings.expiryDays*86400000;
        let changed=0;
        for(const r of Object.values(s.reports))if(r.status==='OPEN' && Date.parse(r.created)<before){r.status='EXPIRED';changed++;}
        for(const m of Object.values(s.matches)){
          if(!active(m.status))continue;
          if(s.reports[m.lost].status==='EXPIRED'||s.reports[m.found].status==='EXPIRED'){
            event(s,m,'Recovery','EXPIRED','A report reached its expiry date',pending);changed++;
          }else if(!m.reminded && ['MATCH_PROPOSED','VERIFICATION_PENDING'].includes(m.status) && Date.parse(m.created)<Date.now()-86400000){
            m.reminded=true;audit(s,m,'Notification','Match pending for a day','Reminder queued');
            pending.push(...notify(s,m,'REMINDER'));changed++;
          }
        }
        return changed;
      });
      await deliver(pending);
      return {changed:count};
    }
  };
}
