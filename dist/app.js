const categories = ['Electronics', 'Bags', 'Keys', 'Books & stationery', 'Wallets & IDs', 'Accessories', 'Other'];
const seed = [
  ['Found','Black wireless headphones',0,'North Library','2026-12-09','Black over-ear wireless headphones in a soft case.','What sticker is inside the case?','yellow star'],
  ['Lost','Olive canvas backpack',1,'Student Union','2026-12-08','Olive green canvas backpack with two front pockets.'],
  ['Found','Silver keyring',2,'Sports Centre','2026-12-07','Two silver keys with a black fob.','What letter is engraved on the back of the fob?','k'],
  ['Found','Navy notebook',3,'Engineering Block','2026-12-06','Navy hardcover notebook.','What is written on the first page?','field notes'],
  ['Lost','White earbud case',0,'East Cafeteria','2026-12-05','White wireless earbud charging case.'],
  ['Found','Tan leather wallet',4,'Student Union','2026-12-04','Small tan leather wallet.','What color is the interior lining?','navy blue']
].map(([type,name,category,location,date,description,question,answer], image) =>
  ({id:'sample-'+image,type,name,category:categories[category],location,date,description,question,answer,image}));
const $ = id => document.getElementById(id);
const dialog = $('dialog'), body = $('dialog-body'), key = 'campusloop-v1';
const emptyState = {reports:[], claims:{}, seen:[], links:{}, recovered:[]};
function readState() {
  try { return {...emptyState,...JSON.parse(localStorage.getItem(key))}; }
  catch { return emptyState; }
}
let state = readState();
let filter = 'All';
const all = () => [...state.reports, ...seed];
const isRecovered = id => state.recovered.includes(id) ||
  Object.entries(state.links).some(([found,lost]) => id===lost && state.claims[found]==='collected');
const pendingPickup = id => Object.keys(state.links).find(found =>
  state.links[found]===id && state.claims[found]==='verified');
const isAvailable = report => !state.claims[report.id] && !isRecovered(report.id) && !pendingPickup(report.id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const dateLabel = date => new Date(date+'T00:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const whenLabel = report => dateLabel(report.date)+(report.time?' · '+report.time:'');
const options = categories.map(c=>'<option>'+esc(c)+'</option>').join('');
$('category').insertAdjacentHTML('beforeend',options);
function save(next) {
  localStorage.setItem(key, JSON.stringify(next));
  state = next;
}
function photo(r) {
  const position = (r.image % 3)*50 + '% ' + Math.floor(r.image/3)*100 + '%';
  const style = r.photo ? 'background-image:url('+esc(r.photo)+')' : 'background-position:'+position;
  const sprite = Number.isInteger(r.image);
  return '<div class="photo '+(sprite?'sprite':'')+'" style="'+(sprite||r.photo?style:'')+'">'+
    (!sprite&&!r.photo?'◎':'')+'<span class="pill '+r.type.toLowerCase()+'">'+r.type+'</span></div>';
}
function render() {
  const reports = Loop.search(all().filter(isAvailable),$('query').value,filter,$('category').value,$('sort').value);
  $('count').textContent = reports.length+' '+(reports.length===1?'report':'reports');
  $('cards').innerHTML = reports.map(r=>'<article class="card">'+photo(r)+'<div class="info"><span class="category">'+esc(r.category)+
    '</span><h3>'+esc(r.name)+'</h3><p class="meta">'+esc(r.location)+' · '+whenLabel(r)+
    '</p><button class="outline" data-open="'+r.id+'">View report</button></div></article>').join('') || '<div class="empty"><p>No reports match your search.</p><button class="outline" data-reset>Clear search and filters</button></div>';
  renderActivity();
}
function matched() {
  return Loop.candidates(all().filter(isAvailable),new Set(state.reports.map(report=>report.id)));
}
function renderActivity() {
  const matches = matched();
  const unseen = matches.filter(m=>!state.seen.includes(m.pair)).length;
  $('badge').hidden = !unseen;
  $('badge').textContent = unseen;
  const entry = (title,copy,id,matchLost) => '<article class="entry"><h3>'+esc(title)+'</h3><p>'+esc(copy)+
    '</p><button class="outline" data-open="'+id+'"'+(matchLost?' data-lost="'+matchLost+'"':'')+'>'+
    (matchLost?'Review found item':'View report')+'</button></article>';
  const statuses = Object.entries(state.claims).map(([id,status]) => {
    const item=all().find(r=>r.id===id);
    return entry(item.name,status==='collected'?'Collected':'Ownership answer accepted · Ready for demo pickup',id);
  });
  $('feed').innerHTML = matches.map(({found,lost,score})=>entry('Possible match · '+score+' / 100',
    'Lost: '+lost.name+' · Found: '+found.name,found.id,lost.id)).concat(statuses,
    state.reports.filter(r=>!state.claims[r.id]).map(r=>entry(r.name,isRecovered(r.id)?'Recovered':
      pendingPickup(r.id)?'Pickup pending':r.type+' report · '+r.location,r.id)))
    .join('') || '<p class="empty">Reports, match alerts, and pickup updates will appear here.</p>';
}
function page() {
  const selected = ['activity','workflow'].includes(location.hash.slice(1))?location.hash.slice(1):'browse';
  for (const name of ['browse','activity','workflow']) $(name).hidden=name!==selected;
  document.querySelectorAll('[data-page]').forEach(button=>{
    button.classList.toggle('active',button.dataset.page===selected);
    button.setAttribute('aria-current',button.dataset.page===selected?'page':'false');
  });
  if (selected==='activity') {
    const seen=[...new Set([...state.seen,...matched().map(m=>m.pair)])];
    try {save({...state,seen});} catch {}
  }
  renderActivity();
}
function open(html) {
  body.innerHTML=html;
  if(!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  body.querySelector('h2')?.focus({preventScroll:true});
}
function title(text) {return '<h2 id="dialog-title" tabindex="-1">'+esc(text)+'</h2>';}
function detail(id,lostId) {
  const r=all().find(item=>item.id===id);
  if (!r) return;
  const status=state.claims[id];
  const pickup=pendingPickup(id);
  const own=state.reports.some(report=>report.id===id);
  const matches=r.type==='Lost'?matched().filter(candidate=>candidate.lost.id===id):[];
  const suggestions=matches.length
    ? '<h3>Possible matches</h3><div class="form">'+matches.map(({found,score})=>
      '<button class="outline" data-open="'+found.id+'" data-lost="'+id+'">'+esc(found.name)+' · '+score+' / 100</button>').join('')+'</div>'
    : own && r.type==='Lost'?'<p>No likely matches yet. New matches will appear in My activity.</p>':'';
  open(title(r.name)+'<p class="meta">'+esc(r.type+' · '+r.category+' · '+r.location)+' · '+whenLabel(r)+'</p>'+
    photo(r)+'<p>'+esc(r.description)+'</p>'+
    (isRecovered(id)?'<p><strong>Recovered</strong></p>':
      pickup?'<p><strong>Pickup pending</strong></p><button class="primary" data-open="'+pickup+'">View pickup details</button>':
      status==='collected'?'<p><strong>Collected</strong></p>':
      status==='verified'?'<p><strong>Ready for demo pickup</strong></p><p>Visit the Student Services desk during campus opening hours. Show report reference <strong>'+esc(id)+'</strong> to the desk attendant.</p><button class="primary" data-collect="'+id+'">Mark as collected</button><p role="status"></p>':
      r.type==='Found'?'<button class="primary" data-claim="'+id+'"'+(lostId?' data-lost="'+lostId+'"':'')+'>This might be mine</button>':
        suggestions+'<div class="form"><button class="primary" data-pair="'+id+'">Report a found match</button>'+
        (own?'<button class="outline" data-recover="'+id+'">I found it myself</button><p role="status"></p>':'')+'</div>'));
}
function claim(id,lostId) {
  const r=all().find(item=>item.id===id);
  if (!r || r.type!=='Found' || !isAvailable(r)) return;
  open(title('Ownership check')+'<p>'+esc(r.name)+'</p><form class="form" id="claim-form"><label>'+esc(r.question)+
    '<input name="answer" required maxlength="100" autocomplete="off"></label><button class="primary">Check answer</button><p role="status"></p></form>');
  $('claim-form').onsubmit=event=>{
    event.preventDefault();
    const form=event.currentTarget;
    if(!Loop.verify(new FormData(form).get('answer'),r.answer)) {
      form.querySelector('[role=status]').textContent='That answer did not match. Check the item details and try again.';
      return;
    }
    const linked=lostId && matched().some(candidate=>candidate.found.id===id && candidate.lost.id===lostId);
    if (!isAvailable(r) || (lostId && !linked)) {
      form.querySelector('[role=status]').textContent='This match is no longer available. Reopen the report for the latest status.';
      return;
    }
    try {
      save({...state,claims:{...state.claims,[id]:'verified'},links:linked?{...state.links,[id]:lostId}:state.links});
    }
    catch {form.querySelector('[role=status]').textContent='Could not save the claim in this browser.';return;}
    render(); detail(id);
  };
}
function report(related) {
  open(title('Report an item')+'<form class="form" id="report-form"><label>Report type<select name="type"><option>Lost</option><option>Found</option></select></label>'+
  '<label>Item name<input name="name" required maxlength="80"></label><div class="pair"><label>Category<select name="category">'+options+'</select></label>'+
  '<label>Date<input name="date" type="date" required></label></div><label>Approximate time (optional)<input name="time" type="time"></label><label>Campus location<input name="location" required maxlength="85"></label>'+
  '<label>Description<textarea name="description" rows="2" required maxlength="500"></textarea></label><label>Item photo (optional)<input name="file" type="file" accept="image/jpeg,image/png,image/webp"><small>Use a photo of the item without faces, ID numbers, or contact details.</small></label>'+
  '<div class="form" id="ownership" hidden><label>Ownership question<input name="question" maxlength="120" placeholder="What marking is on the underside?"></label>'+
  '<label>Expected answer<input name="answer" maxlength="100"><small>Choose a short detail that is absent from the description and photo.</small></label></div>'+
  '<button class="primary">Submit report</button><p role="status"></p></form>');
  const form=$('report-form'), fields=form.elements;
  const toggle=()=>{
    const found=fields.type.value==='Found';
    $('ownership').hidden=!found;
    fields.question.required=fields.answer.required=found;
  };
  fields.type.onchange=toggle;
  const now=new Date();
  const today=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  fields.date.max=fields.date.value=today;
  if(related){fields.type.value='Found';fields.category.value=related.category;fields.name.value=related.name;fields.location.value=related.location;}
  toggle();
  form.onsubmit=async event=>{
    event.preventDefault();
    const status=form.querySelector('[role=status]'), submit=form.querySelector('button');
    submit.disabled=true;
    status.textContent='';
    try {
      const data=new FormData(form), r={id:crypto.randomUUID()};
      for(const name of ['type','name','category','date','time','location','description','question','answer'])r[name]=data.get(name).trim();
      if(!r.name||!r.location||!r.description||(r.type==='Found'&&(!r.question||!Loop.verify(r.answer,r.answer)))) throw new Error('Fill in each required detail.');
      if(r.type==='Lost'){delete r.question;delete r.answer;}
      const file=data.get('file');
      if(file.size) Object.assign(r,await analyzePhoto(file));
      if(!form.isConnected || !dialog.open) return;
      save({...state,reports:[r,...state.reports]});
      render();
      const count=matched().filter(candidate=>candidate.found.id===r.id || candidate.lost.id===r.id).length;
      open(title('Report submitted')+'<p>'+esc(r.name)+'</p><p>'+
        (count?count+' possible '+(count===1?'match':'matches')+' in My activity.':'We’ll show new matches in My activity.')+
        '</p><div class="form"><button class="primary" data-activity>Go to My activity</button><button class="outline" data-open="'+r.id+'">View report</button></div>');
    } catch(error) { status.textContent=error.name==='QuotaExceededError'?'Browser storage is full. Try a smaller photo.':error.message; }
    finally {submit.disabled=false;}
  };
}
async function analyzePhoto(file) {
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024) throw new Error('Choose a JPEG, PNG or WebP photo up to 10 MB.');
  const image=await createImageBitmap(file).catch(()=>{throw new Error('This photo could not be opened.');});
  try {
    const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
    const scale=Math.min(1,640/Math.max(image.width,image.height));
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const photo=canvas.toDataURL('image/jpeg',.76);
    canvas.width=canvas.height=8;
    ctx.drawImage(image,0,0,8,8);
    const pixels=ctx.getImageData(0,0,8,8).data;
    return {photo,signature:Array.from(pixels).filter((_,i)=>i%4!==3)};
  } finally {image.close();}
}
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button)return;
  const d=button.dataset;
  if(d.page) location.hash=d.page;
  if('reset' in d){
    $('query').value='';
    $('category').selectedIndex=0;
    document.querySelector('[data-filter=All]').click();
    $('results-title').focus();
  }
  if('activity' in d){
    dialog.close();
    if(location.hash==='#activity') page();
    else location.hash='activity';
  }
  if(d.open) detail(d.open,d.lost);
  if(d.claim) claim(d.claim,d.lost);
  if(d.pair) report(all().find(r=>r.id===d.pair));
  if(d.collect && state.claims[d.collect]==='verified'){
    try{save({...state,claims:{...state.claims,[d.collect]:'collected'}});render();detail(d.collect);}
    catch{body.querySelector('[role=status]').textContent='Could not save the pickup update.';}
  }
  if(d.recover && state.reports.some(report=>report.id===d.recover && report.type==='Lost' && isAvailable(report))){
    try{save({...state,recovered:[...state.recovered,d.recover]});render();detail(d.recover);}
    catch{body.querySelector('[role=status]').textContent='Could not save the recovery update.';}
  }
  if(d.filter){
    filter=d.filter;
    document.querySelectorAll('[data-filter]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===button)));
    render();
  }
  if(button.classList.contains('close'))dialog.close();
});
$('report').onclick=()=>report();
$('search').onsubmit=event=>{
  event.preventDefault();
  render();
  $('results-title').focus({preventScroll:true});
  $('results').scrollIntoView({block:'start'});
};
$('query').oninput=render;
$('category').onchange=$('sort').onchange=render;
window.addEventListener('hashchange',()=>{
  page();
  window.scrollTo(0,0);
  document.querySelector('main > section:not([hidden]) h2')?.focus({preventScroll:true});
});
window.addEventListener('storage',event=>{
  if(event.key===key || event.key===null){state=readState();render();}
});
render();page();
