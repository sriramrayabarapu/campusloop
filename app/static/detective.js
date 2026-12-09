const $=id=>document.getElementById(id);
const modal=$('dialog'), dialogBody=$('dialog-body');
const labels={OPEN:'Open',MATCH_PROPOSED:'Match proposed',VERIFICATION_PENDING:'Verification pending',VERIFIED:'Verified',
  HANDOVER_SCHEDULED:'Handover scheduled',LOCKED_OUT:'Staff review needed',RECOVERED:'Recovered',REJECTED:'Rejected',EXPIRED:'Expired'};
let config, persona=sessionStorage.getItem('campusloop-persona') || 'reporter', filter='All', offset=null, browseVersion=0, activityVersion=0;
let authUser=null, staffToken='', focusReturn, polling=false;

function el(tag,attrs={},...children){
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attrs)){
    if(key==='onClick')node.addEventListener('click',value);
    else if(key==='class')node.className=value;
    else if(value!==false&&value!==null&&value!==undefined)node.setAttribute(key,value===true?'':String(value));
  }
  node.append(...children.flat().filter(child=>child!==null&&child!==undefined));
  return node;
}
const btn=(caption,onClick,main=false)=>el('button',{type:'button',class:main?'primary':'outline',onClick},caption);
const p=(text,classname)=>el('p',{class:classname},text);
const heading=(text,level=3)=>el('h'+level,{},text);
const tag=text=>el('span',{class:'tag'},text);
const date=r=>r.date+(r.time?' · '+r.time:'');
function showError(error){
  $('global-error').textContent=error.message;
  $('global-error').hidden=false;
}
function clearError(){$('global-error').hidden=true;}
async function requestHeaders(){
  const headers={};
  if(config?.demo)headers['X-Demo-Persona']=persona;
  if(authUser)headers.Authorization='Bearer '+await authUser.getIdToken();
  return headers;
}
async function api(path,data,staff=false){
  const headers=await requestHeaders();
  if(staff&&staffToken)headers['X-Staff-Token']=staffToken;
  if(data!==undefined)headers['Content-Type']='application/json';
  const response=await fetch('/api/'+path,{headers,method:data===undefined?'GET':'POST',
    body:data===undefined?undefined:JSON.stringify(data)});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error || 'Try again.');
  return result;
}
function open(title,...content){
  const fresh=!modal.open;
  if(fresh)focusReturn=document.activeElement;
  const label=el('h2',{id:'dialog-title',tabindex:'-1'},title);
  dialogBody.replaceChildren(label,...content.filter(Boolean));
  if(fresh)modal.showModal();
  modal.scrollTop=0;
  label.focus({preventScroll:true});
}
modal.querySelector('.close').onclick=()=>modal.close();
modal.addEventListener('close',()=>{
  if(location.hash.startsWith('#match='))history.replaceState(null,'','#activity');
  if(focusReturn?.isConnected)focusReturn.focus();
});
function section(){
  const name=location.hash.slice(1);
  return ['activity','workflow','staff'].includes(name)?name:name.startsWith('match=')?'activity':'browse';
}
function go(name){
  if(location.hash==='#'+name)void navigate();
  else location.hash=name;
}
function matchLink(m,copy){
  return el('a',{class:'outline link-button',href:'#match='+encodeURIComponent(m.id)},copy || 'Review match');
}
function notificationCount(total){
  const badge=$('badge');
  badge.hidden=!total;
  badge.textContent=total;
  $('bell').setAttribute('aria-label',total?'Notifications, '+total+' unread':'Notifications');
}
function reportPhoto(report){
  const fallback=el('span',{'aria-hidden':'true'},'◎');
  const box=el('div',{class:'photo'},fallback,el('span',{class:'pill '+report.type.toLowerCase()},report.type));
  if(report.photo){
    void requestHeaders().then(headers=>fetch('/api/reports/'+report.id+'/photo',{headers}))
      .then(response=>response.ok && response.headers.get('Content-Type')?.startsWith('image/')?response.blob():null)
      .then(blob=>{
        if(!blob || !box.isConnected)return;
        const img=el('img',{alt:'Photo of '+report.name,decoding:'async',hidden:true});
        const src=URL.createObjectURL(blob);
        img.onload=()=>{
          URL.revokeObjectURL(src);
          img.hidden=false;
          fallback.hidden=true;
        };
        img.onerror=()=>{URL.revokeObjectURL(src);img.remove();};
        box.prepend(img);
        img.src=src;
      }).catch(()=>{});
  }
  return box;
}
async function browse(append=false){
  const version=++browseVersion;
  const args=new URLSearchParams({type:filter,category:$('category').value,sort:$('sort').value,q:$('query').value,offset:append?offset:0});
  try{
    const result=await api('reports?'+args);
    if(version!==browseVersion)return;
    const cards=result.items.map(r=>el('article',{class:'card'},reportPhoto(r),
      el('div',{class:'info'},el('span',{class:'category'},r.category),heading(r.name),
        p(r.zoneLabel+' · '+date(r),'meta'),btn('View report',()=>void detail(r.id)))));
    if(append)$('cards').append(...cards);
    else $('cards').replaceChildren(...(cards.length?cards:[p('No reports match your filters.','empty')]));
    $('count').textContent=$('cards').querySelectorAll('article').length+' reports shown';
    offset=result.next;
    $('more').hidden=offset===null;
  }catch(error){if(version===browseVersion)showError(error);}
}
async function detail(id){
  try{
    const {report:r,matches}=await api('reports/'+id);
    const actions=[];
    if(r.mine&&r.status==='OPEN')actions.push(btn('Edit report',()=>editForm(r)));
    if(r.type==='Lost'&&r.status==='OPEN'){
      if(r.mine)actions.push(p('If someone finds this item, they can send details from this report.'),
        btn('I found it myself',()=>confirmSelf(r)));
      else actions.push(el('div',{class:'form'},btn('I found this item',()=>reportForm(r),true),
        p('Tell the reporter where and when you found it.')));
    }
    if(r.flagged)actions.push(p('Potentially sensitive content was redacted or held back from the board.','error'));
    open(r.name,p(r.type+' · '+r.category+' · '+r.zoneLabel+' · '+date(r),'meta'),
      tag(labels[r.status]),!r.mine&&r.type==='Lost'?actions.shift():null,reportPhoto(r),p(r.description),r.location?p(r.location,'meta'):null,
      matches.length?heading('Finder responses and matches'):null,
      ...matches.map(m=>el('div',{class:'entry'},p(m.item+' · '+labels[m.status]),matchLink(m))),...actions);
  }catch(error){showError(error);}
}
const choice=(name,items)=>el('select',{name},Object.entries(items).map(([key,value])=>el('option',{value:key},value)));
const field=(label,control)=>el('label',{},label,control);
const input=(name,attrs={})=>el('input',{name,...attrs});
function formBlock(handler,caption,id){
  const status=p('','error');
  status.id=id+'-error';
  status.setAttribute('role','alert');
  const submit=el('button',{class:'primary',type:'submit'},caption);
  const form=el('form',{class:'form','aria-describedby':status.id});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    submit.disabled=true;
    status.textContent='';
    try{await handler(new FormData(form),form,status);}
    catch(error){status.textContent=error.message;}
    finally{submit.disabled=false;}
  });
  return {form,submit,status};
}
function confirmSelf(r){
  const node=formBlock(async()=>{
    await api('actions/'+r.id+'/self-recover',{});
    modal.close();
    await browse();
    if(section()==='activity')await activity();
  },'Mark recovered','recover');
  node.form.append(p('This closes the lost report and any pending matches.'),node.submit,node.status);
  open('Mark '+r.name+' as recovered?',node.form);
}
function editForm(r){
  const node=formBlock(async(data)=>{
    await api('reports/'+r.id+'/edit',Object.fromEntries(data));
    await detail(r.id);
    if(section()==='browse')void browse();
    void poll();
  },'Save changes','edit-report');
  const zones=choice('zone',Object.fromEntries(Object.entries(config.zones).map(([id,z])=>[id,z.label])));
  zones.value=r.zone;
  node.form.append(field('Item name',input('name',{required:true,maxlength:90,value:r.name})),
    field('Description',el('textarea',{name:'description',required:true,maxlength:600},r.description)),
    field('Campus zone',zones),field('Location details (optional)',input('location',{maxlength:100,value:r.location})),
    ...(config.pickupContact?[pickupPhoneField(r.phone)]:[]),
    el('div',{class:'pair'},field('Date',input('date',{type:'date',required:true,value:r.date})),
      field('Time (optional)',input('time',{type:'time',value:r.time}))),node.submit,node.status);
  open('Edit report',node.form);
}
function pickupPhoneField(value=''){
  return el('div',{},field('Pickup phone number (optional)',input('phone',{
    type:'tel',autocomplete:'tel',maxlength:28,value,'aria-describedby':'pickup-phone-help'
  })),el('small',{id:'pickup-phone-help'},'Only the other person on a verified match can see this after pickup is confirmed. Leave blank to keep your number private.'));
}
function fileData(file){
  const limit=config.photoLimitMB || 5;
  if(file.size>limit*1024*1024)throw new Error('Choose a photo up to '+limit+' MB.');
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Choose a JPEG, PNG, or WebP photo.');
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(new Error('Could not read the selected photo.'));
    reader.readAsDataURL(file);
  });
}
function reportForm(target){
  const {form,submit,status}=formBlock(async(data)=>{
    const photo=data.get('photo'), payload=Object.fromEntries(data);
    delete payload.photo;
    payload.details=[];
    for(let i=0;i<3;i++){
      const label=payload['label'+i],answer=payload['answer'+i];
      delete payload['label'+i];delete payload['answer'+i];
      if(payload.type==='Found' && (label || answer))payload.details.push({label,answer});
    }
    if(payload.type==='Lost')delete payload.custody;
    if(photo.size)payload.photo=await fileData(photo);
    if(target)payload.responseTo=target.id;
    const result=await api('reports',payload);
    open(target?'Details sent':'Report submitted',
      p(result.flagged?'Potentially sensitive content was redacted or hidden.':'Your report has been saved.'),
      p('Check My activity for responses, suggested matches, and pickup updates.'),
      btn('Go to My activity',()=>{modal.close();go('activity');},true));
    if(section()==='browse')void browse();
    void poll();
  },target?'Send details':'Submit report','report-form');
  const type=target?input('type',{type:'hidden',value:'Found'}):choice('type',{Lost:'Lost',Found:'Found'});
  const name=input('name',{required:true,maxlength:90,value:target?.name || ''});
  const cats=choice('category',Object.fromEntries(config.categories.map(c=>[c,c])));
  if(target)cats.value=target.category;
  const zones=choice('zone',Object.fromEntries(Object.entries(config.zones).map(([id,z])=>[id,z.label])));
  const today=new Date().toISOString().slice(0,10);
  const found=el('fieldset',{},el('legend',{},'Finder details'),
    field('Where is the item now?',choice('custody',config.custody)),
    p('Add up to three private clues, such as a marking or sticker. With fewer than two usable clues, a match requires staff review.'));
  for(let i=0;i<3;i++)found.append(field('Feature '+(i+1)+' label',input('label'+i,{maxlength:60,placeholder:'Sticker inside the case'})),
    field('Feature '+(i+1)+' private answer',input('answer'+i,{maxlength:100,autocomplete:'off'})));
  const photo=input('photo',{type:'file',accept:'image/jpeg,image/png,image/webp','aria-describedby':'photo-help '+status.id});
  const preview=el('img',{alt:'Preview of the selected item photo',hidden:true});
  photo.onchange=async()=>{
    preview.hidden=true;
    status.textContent='';
    try {
      const file=photo.files[0];
      if(file){const src=await fileData(file);if(file===photo.files[0]){preview.src=src;preview.hidden=false;}}
    }catch(error){status.textContent=error.message;photo.value='';}
  };
  const toggle=()=>{found.hidden=type.value!=='Found';found.disabled=found.hidden;};
  type.onchange=toggle;
  toggle();
  form.append(target?type:field('Report type',type),field('Item name',name),field('Category',cats),field(target?'Where did you find it?': 'Campus zone',zones),
    field(target?'Specific place it was found (optional)':'Location details (optional)',input('location',{maxlength:100})),
    el('div',{class:'pair'},field(target?'Date found':'Date',input('date',{type:'date',required:true,max:today,value:today})),
      field(target?'Time found (optional)':'Time (optional)',input('time',{type:'time'}))),
    field(target?'How did you find it?':'Description',el('textarea',{name:'description',required:true,maxlength:600,rows:3})),
    field('Photo (optional)',photo),el('p',{id:'photo-help'},'Use a photo of the item. Leave out faces, IDs, addresses, and contact details.'),
    preview,found,...(config.pickupContact?[pickupPhoneField()]:[]),submit,status);
  for(const control of form.querySelectorAll('input,select,textarea'))if(!control.hasAttribute('aria-describedby'))control.setAttribute('aria-describedby',status.id);
  open(target?'Send found item details':'Report an item',target?p('Responding to '+target.name):null,form);
}
function signals(m){
  const names={semantic:'Description',attributes:'Attributes',image:'Photo',time:'Time',location:'Location'};
  return el('ul',{class:'signals'},Object.entries(m.signals).map(([key,value])=>{
    const name=names[key];
    return el('li',{},el('span',{},name),value===null?el('span',{},'Unavailable'):
      el('meter',{min:0,max:1,value,'aria-label':name+' similarity'}),el('span',{},value===null?'':Math.round(value*100)+'%'));
  }));
}
function ownCheck(m){
  const {form,submit,status}=formBlock(async data=>{
    const result=await api('actions/'+m.id+'/answer',{answers:m.questions.map((_,i)=>data.get('answer'+i) || '')});
    await showMatch(m.id,result.pass?'Ownership verified.':'Answers did not verify. Attempts left: '+result.attemptsLeft+'.');
    void poll();
  },'Check answers','verification-form');
  form.append(p('Attempts left: '+m.attemptsLeft+'. Leave any answer blank if you don’t remember.'));
  m.questions.forEach((question,i)=>form.append(field(question,input('answer'+i,{maxlength:180,autocomplete:'off','aria-describedby':status.id}))));
  form.append(submit,status);
  return form;
}
function matchAction(m,action,caption,control=null){
  const {form,submit,status}=formBlock(async(data)=>{
    await api('actions/'+m.id+'/'+action,action==='confirm'?{window:data.get('window')}:{});
    await showMatch(m.id);
    void poll();
  },caption,'handover-'+action);
  if(control)form.append(control);
  form.append(submit,status);
  return form;
}
async function showMatch(id,notice=''){
  try{
    const m=await api('matches/'+id);
    if(location.hash!=='#match='+encodeURIComponent(id)&&section()!=='activity')return;
    const actions=[];
    if(m.status==='VERIFICATION_PENDING'&&m.role==='claimant')actions.push(heading('Ownership check'),ownCheck(m));
    if(m.status==='LOCKED_OUT'||m.status==='MATCH_PROPOSED')actions.push(p('This match is waiting for staff review.'));
    if(m.status==='VERIFIED' && !m.handover){
      actions.push(m.role==='finder'?matchAction(m,'propose','Approve and propose pickup'):p('Waiting for the finder to approve the pickup plan.'));
    }
    if(m.handover){
      actions.push(heading('Pickup plan'),p(m.handover.point),
        el('ul',{},m.handover.checklist.map(item=>el('li',{},item))));
      if(m.handover.selected)actions.push(p(m.handover.selected));
      if(m.pickupPhone)actions.push(el('a',{class:'outline link-button',href:'tel:'+m.pickupPhone},'Call '+m.pickupPhone));
      if(m.status==='VERIFIED'&&m.role==='claimant')actions.push(matchAction(m,'confirm','Confirm pickup window',
        field('Pickup window',choice('window',Object.fromEntries(m.handover.windows.map(x=>[x,x]))))));
      if(m.status==='VERIFIED'&&m.role==='finder')actions.push(p('Waiting for the claimant to choose a time.'));
      if(m.status==='HANDOVER_SCHEDULED'&&m.role==='claimant')actions.push(matchAction(m,'collect','I picked up the item'));
    }
    open(m.kind==='response'?'Finder response':'Item match',p(m.lost.name+' · '+m.found.name),
      tag(labels[m.status]),notice?el('p',{role:'status'},notice):null,
      m.score===null?null:heading('Match score '+Math.round(m.score*100)+' / 100'),
      signals(m),p(m.summary),el('ul',{},m.evidence.map(item=>el('li',{},item))),
      m.conflicts.length?el('div',{},heading('Differences'),el('ul',{},m.conflicts.map(item=>el('li',{},item)))):null,
      btn('View found report',()=>void detail(m.found.id)),...actions,heading('How the agents worked on this'),
      el('ol',{class:'timeline'},m.timeline.map(event=>el('li',{},el('strong',{},event.agent),' · '+event.input+' · '+event.output,
        ' ',el('time',{datetime:event.at},new Date(event.at).toLocaleString())))));
  }catch(error){showError(error);}
}
async function activity(more=0){
  const version=++activityVersion;
  try{
    const data=await api('activity?offset='+more);
    if(version!==activityVersion)return;
    notificationCount(data.unread);
    const notifications=data.notifications.items.map(n=>el('article',{class:'entry'},p(n.message),
      el('a',{href:n.href},'Open related match'),!n.read?btn('Mark read',async()=>{
        try{await api('notifications/read',{ids:[n.id]});await activity(more);}
        catch(error){showError(error);}
      }):null));
    const matches=data.matches.items.map(m=>el('article',{class:'entry'},heading(m.item),p(labels[m.status]),matchLink(m,m.kind==='response'?'View finder response':null)));
    const reports=data.reports.items.map(r=>el('article',{class:'entry'},heading(r.name),p(r.type+' · '+labels[r.status]),btn('View report',()=>void detail(r.id))));
    const next=[data.notifications.next,data.matches.next,data.reports.next].find(value=>value!==null);
    $('activity-content').replaceChildren(...[heading('Notifications'),...(notifications.length?notifications:[p('No notifications on this page.')]),
      heading('Matches'),...(matches.length?matches:[p('No matches on this page.')]),
      heading('Your reports'),...(reports.length?reports:[p('No reports on this page.')]),
      more?btn('Previous page',()=>void activity(Math.max(0,more-24))):null,
      next===undefined?null:btn('Next page',()=>void activity(next))].filter(Boolean));
  }catch(error){if(version===activityVersion)showError(error);}
}
async function staff(){
  const panel=$('staff-content');
  const access=formBlock(async(data)=>{staffToken=data.get('token');await load();},'Open staff queue','staff-form');
  access.form.append(field('Staff access token',input('token',{required:true,type:'password',autocomplete:'off'})),access.submit,access.status);
  panel.replaceChildren(access.form);
  async function load(){
    const data=await api('staff',undefined,true);
    const staticQueue=data.queue.items.map(r=>el('article',{class:'entry'},heading(r.lost+' · '+r.found),p(labels[r.status]),
      ...[true,false].map(approve=>btn(approve?'Approve':'Reject',async()=>{
        try{await api('actions/'+r.id+'/review',{approve},true);await load();}catch(error){showError(error);}
      }))));
    const manual=formBlock(async(form)=>{
      await api('actions/'+form.get('lost')+'/override',{found:form.get('found')},true);await load();
    },'Link reports','staff-link');
    const optionsFor=type=>Object.fromEntries(data.open.items.filter(r=>r.type===type).map(r=>[r.id,r.name]));
    manual.form.append(field('Lost report',choice('lost',optionsFor('Lost'))),field('Found report',choice('found',optionsFor('Found'))),manual.submit,manual.status);
    panel.replaceChildren(heading('Verification queue'),...staticQueue,heading('Flagged reports'),
      ...data.flagged.items.map(r=>p(r.name+' · '+r.zoneLabel)),
      heading('Manual match'),manual.form,btn('Run reminders and expiry',async()=>{
        try{await api('staff/sweep',{},true);await load();}catch(error){showError(error);}
      }));
  }
  if(staffToken)try{await load();}catch(error){access.status.textContent=error.message;staffToken='';}
}
async function poll(){
  if(polling||document.hidden||!config||(!config.demo&&!authUser))return;
  polling=true;
  try{notificationCount((await api('activity')).unread);}catch{}finally{polling=false;}
}
async function navigate(){
  const active=section();
  for(const id of ['browse','activity','workflow','staff'])$(id).hidden=id!==active;
  for(const button of document.querySelectorAll('[data-page]')){
    if(button.dataset.page===active){button.classList.add('active');button.setAttribute('aria-current','page');}
    else{button.classList.remove('active');button.removeAttribute('aria-current');}
  }
  if(!config || (!config.demo&&!authUser))return;
  clearError();
  if(active==='browse')await browse();
  if(active==='staff')await staff();
  if(active==='activity'){
    await activity();
    if(location.hash.startsWith('#match='))await showMatch(decodeURIComponent(location.hash.slice(7)));
  }
}
async function start(){
  try{
    config=await api('config');
    $('mode').textContent=config.demo?(config.ai?'Demo board · Gemini enabled':'Demo mode · Rule-based matching'):(config.ai?'Campus board · Gemini enabled':'Campus board · Rule-based matching');
    $('category').append(...config.categories.map(value=>el('option',{value},value)));
    if(config.demo){
      const switcher=choice('persona',{reporter:'Lost reporter',finder:'Finder'});
      switcher.value=persona;
      switcher.onchange=async()=>{
        persona=switcher.value;
        sessionStorage.setItem('campusloop-persona',persona);
        if(modal.open)modal.close();
        await navigate();void poll();
      };
      $('identity').replaceChildren(field('Demo role',switcher));
      $('report').disabled=false;
      await navigate();
      void poll();
    }else{
      $('report').disabled=true;
      const {initializeApp}=await import('https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js');
      const sdk=await import('https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js');
      const auth=sdk.getAuth(initializeApp(config.web));
      sdk.onAuthStateChanged(auth,user=>{
        authUser=user;
        $('report').disabled=!user;
        $('identity').replaceChildren(user?btn('Sign out',async()=>{await sdk.signOut(auth);location.reload();}):
          btn('Sign in with Google',async()=>{try{await sdk.signInWithPopup(auth,new sdk.GoogleAuthProvider());}catch{showError(new Error('Google sign-in could not finish. Try again.'));}},true));
        void navigate();void poll();
      });
    }
  }catch(error){showError(error);}
}
$('search').onsubmit=event=>{event.preventDefault();void browse();$('results-title').focus();};
$('report').onclick=()=>{if(config&&(config.demo||authUser))reportForm();};
$('more').onclick=()=>void browse(true);
$('category').onchange=$('sort').onchange=()=>void browse();
$('bell').onclick=()=>go('activity');
for(const button of document.querySelectorAll('[data-page]'))button.onclick=()=>go(button.dataset.page);
for(const button of document.querySelectorAll('[data-type]'))button.onclick=()=>{
  filter=button.dataset.type;
  for(const tab of document.querySelectorAll('[data-type]'))tab.setAttribute('aria-pressed',String(tab===button));
  void browse();
};
window.addEventListener('hashchange',()=>{void navigate();});
setInterval(()=>void poll(),15000);
void start();
