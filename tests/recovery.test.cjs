const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {search, match, candidates, verify} = require('../dist/match');

const lost = {id:'lost',type:'Lost',name:'Olive rucksack',category:'Bags',location:'Student Union',date:'2026-10-08',description:'Olive canvas with two front pockets'};
const found = {...lost,id:'found',type:'Found',name:'Olive canvas backpack',date:'2026-10-09',question:'What is the patch inside?',answer:'Blue moon'};

test('search handles aliases, location, status, category, sorting and empty results', () => {
  assert.deepEqual(search([lost,found],'backpack student','All','Bags','Newest first'),[found,lost]);
  assert.deepEqual(search([lost,found],'rucksack','Found','Bags','Oldest first'),[found]);
  assert.deepEqual(search([lost,found],'backpack','All','Keys','Newest first'),[]);
  assert.deepEqual(search([lost,found],'umbrella','All','All categories','Newest first'),[]);
});

test('matching ranks eligible pairs once and respects date, time and category', () => {
  assert.ok(match(lost,found)>=52);
  assert.equal(match(lost,{...found,type:'Lost'}),0);
  assert.equal(match(lost,{...found,category:'Other'}),0);
  assert.equal(match(lost,{...found,date:'2026-09-30'}),0);
  assert.equal(match(lost,{...found,date:'2027-01-15'}),0);
  assert.equal(match({...lost,time:'16:00'},{...found,date:lost.date,time:'14:00'}),0);
  assert.ok(match({...lost,time:'14:00'},{...found,date:lost.date,time:'16:00'})>=52);
  const pairs=candidates([found,lost],new Set(['lost','found']));
  assert.equal(pairs.length,1);
  assert.equal(pairs[0].found.id,'found');
  assert.equal(pairs[0].lost.id,'lost');
  assert.deepEqual(candidates([lost,found],new Set()),[]);
});

test('photos add evidence while identical colors alone cannot establish a match', () => {
  const signature=Array(192).fill(90);
  assert.ok(match({...lost,signature},{...found,signature})>match(lost,found));
  const unrelated={...found,name:'School bag',description:'Blue travel bag',location:'North Library',signature};
  assert.equal(match({...lost,signature},unrelated),0);
  assert.equal(match({...lost,signature:[90]},found),match(lost,found));
});

test('ownership answer rejects wrong and empty answers and tolerates case and punctuation', () => {
  assert.equal(verify('red circle',found.answer),false);
  assert.equal(verify('',''),false);
  assert.equal(verify('  BLUE moon! ',found.answer),true);
});

function browser(initial) {
  const nodes=new Map();
  const node=id=>{
    if(!nodes.has(id)) nodes.set(id,{value:'',innerHTML:'',textContent:'',focus(){},insertAdjacentHTML(){},querySelector:()=>node('message')});
    return nodes.get(id);
  };
  const listeners={};
  node('category').value='All categories';
  node('sort').value='Newest first';
  node('dialog').showModal=()=>{node('dialog').open=true;};
  let stored=JSON.stringify(initial);
  const location={hash:'#browse'};
  const context=vm.createContext({
    document:{getElementById:node,querySelectorAll:()=>[],addEventListener:(type,callback)=>{listeners[type]=callback;}},
    window:{addEventListener(){}},location,
    localStorage:{getItem:()=>stored,setItem:(key,value)=>{stored=value;}},
    FormData:class {constructor(form){this.form=form;} get(){return this.form.answer;}}
  });
  for(const file of ['match','app'])vm.runInContext(fs.readFileSync(require.resolve('../dist/'+file+'.js'),'utf8'),context);
  const click=dataset=>listeners.click({target:{closest:()=>({dataset,classList:{contains:()=>false}})}});
  return {node,click,location,page:()=>vm.runInContext('page()',context),stored:()=>JSON.parse(stored)};
}

test('old browser state loads and a lost/found pair advances through activity, claim and pickup', () => {
  const ui=browser({reports:[found,lost],claims:{},seen:[]});
  assert.match(ui.node('feed').innerHTML,/data-open="found" data-lost="lost"/);
  assert.equal(ui.node('badge').textContent,1);
  ui.location.hash='#activity';
  ui.page();
  assert.equal(ui.node('badge').hidden,true);
  ui.click({open:'found',lost:'lost'});
  assert.match(ui.node('dialog-body').innerHTML,/data-claim="found" data-lost="lost"/);
  ui.click({claim:'found',lost:'lost'});
  const form=ui.node('claim-form');
  form.answer='wrong';
  form.onsubmit({preventDefault(){},currentTarget:form});
  assert.equal(ui.stored().claims.found,undefined);
  assert.match(ui.node('message').textContent,/did not match/);
  form.answer='blue moon';
  form.onsubmit({preventDefault(){},currentTarget:form});
  assert.equal(ui.stored().claims.found,'verified');
  assert.equal(ui.stored().links.found,'lost');
  assert.doesNotMatch(ui.node('cards').innerHTML,/data-open="found"|data-open="lost"/);
  assert.match(ui.node('feed').innerHTML,/Pickup pending/);
  ui.click({collect:'found'});
  assert.equal(ui.stored().claims.found,'collected');
  assert.match(ui.node('feed').innerHTML,/Recovered/);
  assert.doesNotMatch(ui.node('feed').innerHTML,/Review found item/);
});

test('self-recovery closes only the local lost report and pickup requires verification', () => {
  const ui=browser({reports:[found,lost],claims:{},seen:[]});
  ui.click({collect:'found'});
  assert.equal(ui.stored().claims.found,undefined);
  ui.click({recover:'lost'});
  assert.deepEqual(ui.stored().recovered,['lost']);
  assert.doesNotMatch(ui.node('cards').innerHTML,/data-open="lost"/);
  assert.match(ui.node('cards').innerHTML,/data-open="found"/);
});
