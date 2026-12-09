import {readFileSync} from 'node:fs';
import {calculate} from './agents/matching.mjs';
import {randomUUID} from 'node:crypto';

const fixtures=JSON.parse(readFileSync(new URL('data/demo.json',import.meta.url),'utf8'));

/** Seed a fresh, isolated demonstration board for this browser. */
export function seed(state){
  if(Object.keys(state.reports).length)return;
  const reports=fixtures.map(item=>{
    const {days,details,...r}=item;
    const date=new Date(Date.now()-days*86400000).toISOString().slice(0,10);
    const owner=item.type==='Lost'?'reporter':'finder';
    const questions=(details || []).map(detail=>({text:'Describe this feature: '+detail.label+'.',expected:detail.answer}));
    if(questions.length===2)questions.push({text:'Any other distinctive feature? You can skip this question.',expected:null});
    return {...r,date,time:'',location:'',id:randomUUID(),owner,status:'OPEN',created:new Date().toISOString(),
      photo:false,publicPhoto:false,questions,responseTo:null};
  });
  for(const report of reports)state.reports[report.id]=report;
  const [lost,found]=reports, id=lost.id+'~'+found.id, result=calculate(lost,found);
  state.matches[id]={id,lost:lost.id,found:found.id,claimant:lost.owner,finder:found.owner,status:'VERIFICATION_PENDING',
    created:new Date().toISOString(),...result,kind:'automatic',attempts:0,questions:found.questions,grading:null,plan:null,reminded:false};
  for(const who of ['reporter','finder']){
    const key=randomUUID();
    state.notifications[key]={id:key,who,event:'MATCH_PROPOSED',message:'A possible item match is ready to review.',
      href:'#match='+id,at:new Date().toISOString(),read:false};
  }
  const timeline=[['Intake','Validated fictional reports'],['Matching','MATCH_PROPOSED'],['Verification','VERIFICATION_PENDING']];
  for(const [order,[agent,output]] of timeline.entries()){
    const key=randomUUID();
    state.audit[key]={id:key,match:id,agent,input:'Fictional demo data',output,order,at:new Date().toISOString()};
  }
}
