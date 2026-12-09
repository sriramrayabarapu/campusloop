const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {DatabaseSync} = require('node:sqlite');
const {search, match, candidates} = require('../dist/match');

const today = new Date().toISOString().slice(0,10);
const lost = {type:'Lost',name:'Olive rucksack',category:'Bags',location:'Student Union',date:today,time:'14:00',description:'Olive canvas with two front pockets'};
const found = {...lost,type:'Found',name:'Olive canvas backpack',time:'16:00',question:'What is the patch inside?',answer:'Blue moon'};
const origin='https://campusloop.test';

async function setup(){
  const db=new DatabaseSync(':memory:');
  db.exec(readFileSync(require.resolve('../drizzle/0000_reports.sql'),'utf8'));
  db.exec(readFileSync(require.resolve('../drizzle/0001_finder_responses.sql'),'utf8'));
  const DB={
    prepare(sql){
      return {bind(...params){
        const stmt=db.prepare(sql);
        return {
          run:async()=>({meta:{changes:stmt.run(...params).changes}}),
          first:async()=>stmt.get(...params) ?? null,
          execute:()=>sql.startsWith('SELECT')?{results:stmt.all(...params)}:{meta:{changes:stmt.run(...params).changes}}
        };
      }};
    },
    async batch(statements){
      db.exec('BEGIN');
      try{const result=statements.map(stmt=>stmt.execute());db.exec('COMMIT');return result;}
      catch(error){db.exec('ROLLBACK');throw error;}
    }
  };
  const {default:worker}=await import('../worker/index.mjs');
  const request=(user,path,data,override={})=>worker.fetch(new Request(origin+'/api/'+path,{
    method:data===undefined?'GET':'POST',
    headers:{...(user?{'oai-authenticated-user-id':user}:{}),'Content-Type':'application/json',Origin:origin,...override},
    body:data===undefined?undefined:JSON.stringify(data)
  }),{DB});
  async function call(user,path,data,status=200){
    const response=await request(user,path,data);
    const json=await response.json();
    assert.equal(response.status,status,JSON.stringify(json));
    return json;
  }
  return {request,call};
}

test('search and matching compare aliases, category, dates, times and photo evidence',()=>{
  const sampleLost={...lost,id:'lost'}, sampleFound={...found,id:'found'};
  assert.deepEqual(search([sampleLost,sampleFound],'rucksack student','Found','Bags','Newest first'),[sampleFound]);
  assert.deepEqual(search([sampleLost,sampleFound],'umbrella','All','All categories','Newest first'),[]);
  assert.equal(match(sampleLost,{...sampleFound,time:'13:00'}),0);
  assert.equal(match(sampleLost,{...sampleFound,category:'Keys'}),0);
  const signature=Array(192).fill(90);
  assert.ok(match({...sampleLost,signature},{...sampleFound,signature})>match(sampleLost,sampleFound));
  assert.equal(match({...sampleLost,signature},{...sampleFound,signature,name:'Passport',description:'Paper document',location:'Library'}),0);
  assert.equal(candidates([sampleFound,sampleLost],new Set(['lost','found'])).length,1);
});

test('separate accounts match, verify ownership, and complete a linked handoff', async()=>{
  const {call}=await setup();
  const {id:lostId}=await call('claimant','reports',lost,201);
  assert.equal((await call('claimant','state')).matches.length,0);
  const {id:foundId}=await call('finder','reports',found,201);
  const path='reports/'+foundId;
  const claimantState=await call('claimant','state');
  assert.equal(claimantState.matches.length,1);
  assert.equal(claimantState.matches[0].found,foundId);
  assert.equal(claimantState.matches[0].lost,lostId);
  assert.equal(claimantState.matches[0].seen,false);
  assert.equal((await call('finder','state')).matches.length,1);
  assert.equal((await call('visitor','state')).matches.length,0);
  assert.doesNotMatch(JSON.stringify(claimantState),/Blue moon|answer_hash|claim_owner/);
  await call('claimant','seen',{pairs:[claimantState.matches[0].pair]});
  assert.equal((await call('claimant','state')).matches[0].seen,true);
  assert.equal((await call('finder','state')).matches[0].seen,false);
  await call('claimant',path+'/claim',{answer:'wrong',lost:lostId},422);
  await call('finder',path+'/claim',{answer:'blue moon'},409);
  await call('visitor',path+'/claim',{answer:'blue moon',lost:lostId},409);
  await call('claimant',path+'/claim',{answer:' BLUE moon! ',lost:lostId});
  const pickup=(await call('claimant','state')).reports.find(r=>r.id===foundId);
  assert.match(pickup.code,/^[A-F0-9]{8}$/);
  assert.equal((await call('finder','state')).reports.find(r=>r.id===foundId).code,null);
  const visitor=await call('visitor','state');
  assert.equal(visitor.reports.length,0);
  await call('claimant',path+'/collect',{code:pickup.code},409);
  await call('finder',path+'/collect',{code:'FFFFFFFF'},409);
  await call('finder',path+'/collect',{code:pickup.code});
  const after=await call('claimant','state');
  assert.equal(after.reports.find(r=>r.id===foundId).status,'collected');
  assert.equal(after.reports.find(r=>r.id===lostId).status,'recovered');
  assert.equal(after.matches.length,0);
});

test('sign-in, same-origin changes, invalid reports, and self recovery are enforced',async()=>{
  const {call,request}=await setup();
  await call(null,'state',undefined,401);
  assert.equal((await request('owner','reports',lost,{Origin:'https://other.test'})).status,403);
  await call('owner','reports',{...lost,date:'2026-02-30'},400);
  await call('owner','reports',{...lost,photo:'data:text/html;base64,bad'},400);
  const {id}=await call('owner','reports',lost,201);
  await call('visitor','reports/'+id+'/recover',{},409);
  await call('owner','reports/'+id+'/recover',{});
  assert.equal((await call('owner','state')).reports[0].status,'recovered');
  assert.equal((await call('visitor','state')).reports.length,0);
});

test('finder can submit first, a competing claim cannot reserve the same item, and guesses are limited',async()=>{
  const {call,request}=await setup();
  const {id}=await call('finder','reports',found,201);
  const path='reports/'+id+'/claim';
  for(let i=0;i<5;i++)await call('guesser',path,{answer:'wrong'},422);
  await call('guesser',path,{answer:'Blue moon'},429);
  const {id:lostId}=await call('owner','reports',lost,201);
  assert.equal((await call('owner','state')).matches[0].found,id);
  const attempts=await Promise.all([
    request('owner',path,{answer:'Blue moon',lost:lostId}),
    request('other',path,{answer:'Blue moon'})
  ]);
  assert.deepEqual(attempts.map(result=>result.status).sort(),[200,409]);
  const snapshot=await call('finder','state');
  assert.equal(snapshot.reports.find(r=>r.id===id).status,'pickup');
});

test('another account can send private details directly without passing the automatic match threshold',async()=>{
  const {call}=await setup();
  const {id:lostId}=await call('reporter','reports',lost,201);
  const response={...found,name:'Unlabeled item',description:'Handed to the receptionist after practice.',
    location:'Reception',responseTo:lostId};
  assert.ok(match(lost,response)<52);
  await call('reporter','reports',response,409);
  const {id:foundId}=await call('finder','reports',response,201);
  const owner=await call('reporter','state');
  assert.deepEqual(owner.matches,[{found:foundId,lost:lostId,pair:foundId+':'+lostId,kind:'response',seen:false}]);
  assert.equal(owner.reports.find(r=>r.id===foundId).description,response.description);
  assert.equal((await call('visitor','state')).reports.some(r=>r.id===foundId),false);
  await call('visitor','reports/'+foundId+'/claim',{answer:found.answer},409);
  await call('reporter','reports/'+foundId+'/claim',{answer:found.answer});
  const approved=(await call('reporter','state')).reports.find(r=>r.id===foundId);
  assert.equal(approved.linked,lostId);
  await call('finder','reports/'+foundId+'/collect',{code:approved.code});
  assert.equal((await call('reporter','state')).reports.find(r=>r.id===lostId).status,'recovered');
});

test('the original reporter alone may self-recover and a closed loss stops accepting details',async()=>{
  const {call}=await setup();
  const {id:lostId}=await call('reporter','reports',lost,201);
  const response={...found,responseTo:lostId};
  const {id:foundId}=await call('finder','reports',response,201);
  await call('finder','reports/'+lostId+'/recover',{},409);
  await call('reporter','reports/'+lostId+'/recover',{});
  assert.equal((await call('finder','state')).reports.find(r=>r.id===foundId).status,'closed');
  await call('finder','reports',response,409);
  await call('reporter','reports/'+foundId+'/claim',{answer:found.answer},409);
});
