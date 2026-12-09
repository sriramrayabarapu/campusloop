const categories = ['Electronics','Bags','Keys','Books & stationery','Wallets & IDs','Accessories','Other'];
const $ = id => document.getElementById(id);
const dialog = $('dialog'), body = $('dialog-body');
const esc = value => String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const options = categories.map(c=>'<option>'+esc(c)+'</option>').join('');
const when = r => new Date(r.date+'T00:00:00Z').toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'})+
  (r.time?' · '+r.time:'');
const currentPage = () => ['activity','workflow'].includes(location.hash.slice(1))?location.hash.slice(1):'browse';
let state = {reports:[],matches:[]}, filter = 'All', loading = true, loadError = '', version = 0;
let readBusy = false;
$('category').insertAdjacentHTML('beforeend',options);

async function api(path,data){
  const response=await fetch('/api/'+path,data===undefined?{}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  });
  const result=await response.json().catch(()=>({error:'The server did not respond as expected.'}));
  if(!response.ok) throw new Error(result.error || 'Something went wrong. Try again.');
  return result;
}
async function refresh(){
  const request=++version;
  try {
    const next=await api('state');
    if(request!==version)return;
    state=next;
    loadError='';
  } catch(error){
    if(request!==version)return;
    loadError=error.message;
  } finally {
    if(request===version){loading=false;render();}
  }
}
const find = id => state.reports.find(r=>r.id===id);
function photo(r){
  return '<div class="photo">'+(r.photo?'<img src="'+esc(r.photo)+'" alt="" loading="lazy">':'◎')+
    '<span class="pill '+r.type.toLowerCase()+'">'+r.type+'</span></div>';
}
function button(label,id,lost){
  return '<button class="outline" data-open="'+id+'"'+(lost?' data-lost="'+lost+'"':'')+'>'+esc(label)+'</button>';
}
function render(){
  const openReports=state.reports.filter(r=>r.status==='open' && !r.responseTo);
  const reports=Loop.search(openReports,$('query').value,filter,$('category').value,$('sort').value);
  $('count').textContent=loading?'Loading…':reports.length+' '+(reports.length===1?'report':'reports');
  $('cards').innerHTML=loadError?'<div class="empty"><p>'+esc(loadError)+'</p><button class="outline" data-retry>Retry</button></div>':
    reports.map(r=>'<article class="card">'+photo(r)+'<div class="info"><span class="category">'+esc(r.category)+
      '</span><h3>'+esc(r.name)+'</h3><p class="meta">'+esc(r.location)+' · '+when(r)+'</p>'+button('View report',r.id)+'</div></article>').join('') ||
    (loading?'<p class="empty">Loading reports…</p>':
      openReports.length?'<div class="empty"><p>No reports match your search.</p><button class="outline" data-reset>Clear search and filters</button></div>':
      '<div class="empty"><p>No open reports yet.</p><button class="primary" data-report>Report an item</button></div>');
  renderActivity();
}
function renderActivity(){
  const unread=state.matches.filter(m=>!m.seen);
  $('badge').hidden=!unread.length;
  $('badge').textContent=unread.length;
  const matches=state.matches.map(m=>{
    const found=find(m.found), lost=find(m.lost);
    if(!found || !lost)return '';
    const response=m.kind==='response';
    return '<article class="entry"><h3>'+(response?'Finder response':'Possible match · '+m.score+' / 100')+'</h3><p>Lost: '+esc(lost.name)+
      ' · Found: '+esc(found.name)+'</p>'+button(response?'View finder details':'Review found item',found.id,lost.mine?lost.id:null)+'</article>';
  });
  const reports=state.reports.filter(r=>r.mine || r.claimant).map(r=>{
    const label={open:r.responseTo?'Finder response sent':r.type+' report',pickup:'Pickup pending',collected:'Collected',recovered:'Recovered',closed:'Lost report closed'}[r.status];
    return '<article class="entry"><h3>'+esc(r.name)+'</h3><p>'+esc(label)+' · '+esc(r.location)+'</p>'+
      button(r.status==='pickup'?'View pickup':'View report',r.id)+'</article>';
  });
  $('feed').innerHTML=loadError?'<div class="empty"><p>'+esc(loadError)+'</p><button class="outline" data-retry>Retry</button></div>':
    matches.concat(reports).join('') || '<p class="empty">'+(loading?'Loading activity…':'Your reports, match alerts, and pickups will appear here.')+'</p>';
  if(currentPage()==='activity' && unread.length && !readBusy){
    readBusy=true;
    api('seen',{pairs:unread.map(m=>m.pair)}).then(()=>{
      const pairs=new Set(unread.map(m=>m.pair));
      for(const match of state.matches) if(pairs.has(match.pair)) match.seen=true;
      renderActivity();
    }).catch(()=>{}).finally(()=>{readBusy=false;});
  }
}
function page(){
  const selected=currentPage();
  for(const name of ['browse','activity','workflow']) $(name).hidden=name!==selected;
  document.querySelectorAll('[data-page]').forEach(control=>{
    const active=control.dataset.page===selected;
    control.classList.toggle('active',active);
    if(active)control.setAttribute('aria-current','page');
    else control.removeAttribute('aria-current');
  });
  renderActivity();
  if(selected==='activity')void refresh();
}
function heading(title){return '<h2 id="dialog-title" tabindex="-1">'+esc(title)+'</h2>';}
function open(html){
  body.innerHTML=html;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;
  body.querySelector('h2')?.focus({preventScroll:true});
}
function message(form,error){form.querySelector('[role=status]').textContent=error.message;}
function actionForm(id,action,label,field){
  return '<form class="form" id="action-form">'+field+'<button class="primary">'+label+'</button><p role="status"></p></form>';
}
function submitAction(id,action,data,next){
  const form=$('action-form');
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('button');
    if(submit.disabled)return;
    submit.disabled=true;
    try {
      await api('reports/'+id+'/'+action,data(new FormData(form)));
      await refresh();
      if(form.isConnected && dialog.open)next();
    } catch(error){message(form,error);}
    finally{submit.disabled=false;}
  };
}
function detail(id,lost){
  const r=find(id);
  if(!r){open(heading('Report unavailable')+'<p>Try refreshing Browse or My activity.</p>');return;}
  let actions='';
  if(r.status==='pickup'){
    if(r.type==='Lost') {
      const linked=state.reports.find(other=>other.linked===id && other.status==='pickup');
      actions='<p><strong>Pickup pending</strong></p>'+(linked?button('View pickup details',linked.id):'');
    } else if(r.claimant){
      actions='<p><strong>Pickup ready</strong></p><p>Arrange collection at Student Services. Show the finder or desk attendant your pickup code when the item is handed over.</p><p class="pickup-code">'+esc(r.code)+'</p>';
    } else if(r.mine){
      actions='<p><strong>Pickup pending</strong></p><p>Enter the claimant’s code after handing over the item at Student Services.</p>'+
        actionForm(id,'collect','Confirm handoff','<label>Pickup code<input name="code" required minlength="8" maxlength="8" autocomplete="off"></label>');
    }
  } else if(r.status==='collected' || r.status==='recovered'){
    actions='<p><strong>'+(r.status==='collected'?'Collected':'Recovered')+'</strong></p>';
  } else if(r.status==='closed'){
    actions='<p><strong>The original lost report is closed.</strong></p>';
  } else if(r.type==='Found' && !r.mine){
    actions='<button class="primary" data-claim="'+id+'"'+(lost?' data-lost="'+lost+'"':'')+'>This might be mine</button>';
  } else if(r.type==='Lost'){
    const matches=state.matches.filter(m=>m.lost===id);
    const list=(items,label)=>items.length?'<h3>'+label+'</h3><div class="form">'+items.map(m=>{
      const found=find(m.found);
      return button(found?found.name+' · '+found.location:'Found item',m.found,id);
    }).join('')+'</div>':'';
    if(r.mine){
      actions=list(matches.filter(m=>m.kind==='response'),'Finder responses')+
        list(matches.filter(m=>m.kind!=='response'),'Possible matches')+
        (!matches.length?'<p>No finder responses or likely matches yet. If someone finds this item, they can send details from this report.</p>':'')+
        '<div class="form"><button class="outline" data-recover="'+id+'">I found it myself</button><p role="status"></p></div>';
    } else {
      actions='<div class="form"><button class="primary" data-pair="'+id+'">I found this item</button>'+
        '<p>Send the reporter details about when and where you found it.</p></div>';
    }
  } else if(r.mine){
    actions=r.responseTo?'<p>Your details were sent to the person who reported the loss. Pickup updates will appear in My activity.</p>':
      '<p>Claim and pickup updates will appear in My activity.</p>';
  }
  open(heading(r.name)+'<p class="meta">'+esc(r.type+' · '+r.category+' · '+r.location)+' · '+when(r)+'</p>'+
    photo(r)+'<p>'+esc(r.description)+'</p>'+actions);
  if(r.status==='pickup' && r.type==='Found' && r.mine) submitAction(id,'collect',form=>({code:form.get('code')}),()=>detail(id));
}
function ownership(id,lost){
  const found=find(id);
  if(!found || !found.question || found.mine || found.status!=='open')return;
  const related=state.matches.filter(m=>m.found===id).map(m=>find(m.lost)).filter(r=>r?.mine);
  const choices=!found.responseTo && related.length?'<label>Link your lost report<select name="lost"><option value="">No linked report</option>'+
    related.map(r=>'<option value="'+r.id+'"'+(r.id===lost?' selected':'')+'>'+esc(r.name)+' · '+when(r)+'</option>').join('')+'</select></label>':'';
  open(heading('Ownership check')+'<p>'+esc(found.name)+'</p>'+
    actionForm(id,'claim','Check answer','<label>'+esc(found.question)+'<input name="answer" required maxlength="100" autocomplete="off"></label>'+choices));
  submitAction(id,'claim',form=>({answer:form.get('answer'),lost:form.get('lost')}),()=>detail(id));
}
function report(related){
  const typeField=related?'<input type="hidden" name="type" value="Found">':
    '<label>Report type<select name="type"><option>Lost</option><option>Found</option></select></label>';
  open(heading(related?'Send found item details':'Report an item')+
    (related?'<p>Responding to <strong>'+esc(related.name)+'</strong></p>':'')+
    '<form class="form" id="report-form">'+typeField+
    '<label>Item name<input name="name" required maxlength="80"></label><div class="pair"><label>Category<select name="category">'+options+'</select></label>'+
    '<label>Date<input name="date" type="date" required></label></div><label>Approximate time (optional)<input name="time" type="time"></label>'+
    '<label>'+ (related?'Where did you find it?':'Campus location') +'<input name="location" required maxlength="85"></label><label>'+
    (related?'How did you find it?':'Description')+'<textarea name="description" rows="2" required maxlength="500"></textarea></label>'+
    '<label>Item photo (optional)<input name="file" type="file" accept="image/jpeg,image/png,image/webp"><small>Keep faces, ID numbers, and contact details out of reports and photos.</small></label>'+
    '<div class="form" id="ownership" hidden><label>Ownership question<input name="question" maxlength="120" placeholder="What marking is on the underside?"></label>'+
    '<label>Expected answer<input name="answer" maxlength="100"><small>Choose a detail that is absent from the description and photo.</small></label></div>'+
    '<button class="primary">'+(related?'Send details':'Submit report')+'</button><p role="status"></p></form>');
  const form=$('report-form'), fields=form.elements;
  const toggle=()=>{
    const found=fields.type.value==='Found';
    $('ownership').hidden=!found;
    fields.question.required=fields.answer.required=found;
  };
  const now=new Date();
  fields.date.max=fields.date.value=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  if(related){fields.category.value=related.category;fields.name.value=related.name;}
  fields.type.onchange=toggle;
  toggle();
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('button');
    if(submit.disabled)return;
    submit.disabled=true;
    try {
      const data=new FormData(form), file=data.get('file');
      data.delete('file');
      const payload=Object.fromEntries(data);
      if(related)payload.responseTo=related.id;
      if(file.size)Object.assign(payload,await analyzePhoto(file));
      if(!form.isConnected || !dialog.open)return;
      const {id}=await api('reports',payload);
      await refresh();
      if(!form.isConnected || !dialog.open)return;
      const count=state.matches.filter(m=>m.lost===id || m.found===id).length;
      open(heading(related?'Details sent':'Report submitted')+'<p>'+esc(payload.name)+'</p><p>'+
        (related?'The original reporter can review your details in My activity.':
          count?count+' possible '+(count===1?'match':'matches')+' in My activity.':'New matches will appear in My activity.')+
        '</p><div class="form"><button class="primary" data-activity>Go to My activity</button>'+button('View report',id)+'</div>');
    } catch(error){message(form,error);}
    finally{submit.disabled=false;}
  };
}
async function analyzePhoto(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>10*1024*1024)
    throw new Error('Choose a JPEG, PNG, or WebP up to 10 MB.');
  const image=await createImageBitmap(file).catch(()=>{throw new Error('This photo could not be opened.');});
  try{
    const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
    const scale=Math.min(1,480/Math.max(image.width,image.height));
    canvas.width=Math.max(1,Math.round(image.width*scale));
    canvas.height=Math.max(1,Math.round(image.height*scale));
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    let photo=canvas.toDataURL('image/jpeg',.7);
    if(photo.length>180000)photo=canvas.toDataURL('image/jpeg',.4);
    if(photo.length>180000)throw new Error('Try a smaller photo.');
    canvas.width=canvas.height=8;
    ctx.fillStyle='#fff';
    ctx.fillRect(0,0,8,8);
    ctx.drawImage(image,0,0,8,8);
    const pixels=ctx.getImageData(0,0,8,8).data;
    return {photo,signature:Array.from(pixels).filter((_,i)=>i%4!==3)};
  } finally{image.close();}
}
document.addEventListener('click',async event=>{
  const control=event.target.closest('button');
  if(!control)return;
  const d=control.dataset;
  if(d.page)location.hash=d.page;
  if('activity' in d){dialog.close();if(currentPage()==='activity')page();else location.hash='activity';}
  if('reset' in d){$('query').value='';$('category').selectedIndex=0;document.querySelector('[data-filter=All]').click();$('results-title').focus();}
  if('retry' in d)void refresh();
  if('report' in d)report();
  if(d.open)detail(d.open,d.lost);
  if(d.claim)ownership(d.claim,d.lost);
  if(d.pair)report(find(d.pair));
  if(d.recover){
    control.disabled=true;
    try{await api('reports/'+d.recover+'/recover',{});await refresh();if(control.isConnected && dialog.open)detail(d.recover);}
    catch(error){message(body,error);}
    finally{control.disabled=false;}
  }
  if(d.filter){
    filter=d.filter;
    document.querySelectorAll('[data-filter]').forEach(tab=>tab.setAttribute('aria-pressed',String(tab===control)));
    render();
  }
  if(control.classList.contains('close'))dialog.close();
});
$('report').onclick=()=>report();
$('search').onsubmit=event=>{event.preventDefault();render();$('results-title').focus({preventScroll:true});$('results').scrollIntoView({block:'start'});};
$('query').oninput=render;
$('category').onchange=$('sort').onchange=render;
window.addEventListener('hashchange',()=>{
  page();
  window.scrollTo(0,0);
  document.querySelector('main > section:not([hidden]) h2')?.focus({preventScroll:true});
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh();});
setInterval(()=>{if(!document.hidden)void refresh();},15000);
page();
void refresh();
