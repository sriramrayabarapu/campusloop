import {object,text,InputError} from '../models.mjs';
import {categories,custody,maxPhoto,settings} from '../config.mjs';
import {publicReport,matchView,reportFor} from './views.mjs';
import {seed} from '../seed.mjs';
import {limit} from '../orchestrator.mjs';
import Loop from '../../dist/match.js';

async function body(req,limitBytes=maxPhoto){
  const maxBody=Math.ceil(limitBytes/3)*4+8192;
  if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new InputError('Use JSON for this request.',415);
  if(Number(req.headers['content-length'])>maxBody)throw new InputError('Upload exceeds the size limit.',413);
  const chunks=[];
  let size=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    size+=chunk.length;
    if(size>maxBody){req.resume();throw new InputError('Upload exceeds the size limit.',413);}
    chunks.push(chunk);
  }
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
  catch{throw new InputError('Send valid JSON.');}
}
const idPattern='[a-f0-9-]{36}';
const paging=(url,data)=>{
  const raw=url.searchParams.get('offset') || '0';
  if(!/^\d{1,5}$/.test(raw))throw new InputError('Invalid page cursor.');
  const offset=Number(raw), limit=24;
  return {items:data.slice(offset,offset+limit),next:offset+limit<data.length?offset+limit:null};
};
const owns=(match,user)=>[match.finder,match.claimant].includes(user);
const newest=(items,field)=>items.sort((a,b)=>b[field].localeCompare(a[field])||a.id.localeCompare(b.id));
const secured=(req,origin)=>{
  if(req.headers.origin!==origin)throw new InputError('This change must come from the CampusLoop website.',403);
};
export function routes({repo,photos,logic,sessions,config}){
  const photoLimitMB=config.vercel?3:5;
  return async function api(req,res,url,origin){
    const path=url.pathname, post=req.method==='POST';
    if(post)secured(req,origin);
    if(path==='/api/config'&&req.method==='GET')return {demo:!config.firebase,ai:config.ai,web:config.firebase,zones:settings.zones,categories,custody,pickupContact:true,photoLimitMB};
    const {scope,user,fresh}=await sessions.identity(req,res);
    const ip=sessions.ip(req.socket.remoteAddress || 'local');
    const staff=sessions.staff(req);
    if(fresh){
      await repo.transact('demo-abuse',s=>limit(s,ip,60,3600000));
      await repo.transact(scope,seed);
    }
    if(post && path==='/api/reports')return logic.create(scope,user,await body(req,photoLimitMB*1024*1024),ip);
    const edit=path.match(new RegExp('^/api/reports/('+idPattern+')/edit$'));
    if(post && edit)return logic.update(scope,user,edit[1],object(await body(req),['name','description','zone','location','date','time','phone']),ip);
    if(post && path==='/api/notifications/read'){
      const data=object(await body(req),['ids']);
      if(!Array.isArray(data.ids)||data.ids.length>100||data.ids.some(id=>typeof id!=='string'||!new RegExp('^'+idPattern+'$').test(id)))
        throw new InputError('Invalid notification selection.');
      await repo.transact(scope,s=>{for(const id of data.ids)if(s.notifications[id]?.who===user)s.notifications[id].read=true;});
      return {ok:true};
    }
    if(post && path==='/api/staff/sweep'){
      if(!staff)throw new InputError('Staff access is required.',403);
      object(await body(req),[]);
      return logic.sweep(scope);
    }
    const op=path.match(new RegExp('^/api/actions/('+idPattern+'(?:~'+idPattern+')?)/(answer|self-recover|propose|confirm|collect|review|override)$'));
    if(post&&op){
      const [,id,action]=op;
      const keys={answer:['answers'],confirm:['window'],review:['approve'],override:['found']}[action] || [];
      const data=object(await body(req),keys);
      if(action==='answer'){
        if(!Array.isArray(data.answers)||data.answers.length>3||data.answers.some(v=>typeof v!=='string'))throw new InputError('Send up to three text answers.');
        data.answers=data.answers.map(v=>text(v,180,false));
      }
      if(action==='confirm')data.window=text(data.window,50);
      if(action==='review'&&typeof data.approve!=='boolean')throw new InputError('Choose approve or reject.');
      if(action==='override'&&(!new RegExp('^'+idPattern+'$').test(data.found)))throw new InputError('Choose a found report.');
      return logic.act(scope,user,id,action,data,ip,staff);
    }
    if(req.method!=='GET')throw new InputError('Route unavailable.',404);
    const state=await repo.read(scope);
    if(path==='/api/reports'){
      const type=url.searchParams.get('type') || 'All', category=url.searchParams.get('category') || 'All categories';
      const query=text(url.searchParams.get('q'),100,false), sort=url.searchParams.get('sort')==='oldest'?'Oldest first':'Newest first';
      const open=Object.values(state.reports).filter(r=>r.status==='OPEN'&&!r.responseTo)
        .map(r=>({...publicReport(r,user),location:settings.zones[r.zone].label+(r.type==='Lost'?' '+r.location:'')}));
      return paging(url,Loop.search(open,query,type,category,sort));
    }
    if(path==='/api/activity'){
      return {
        reports:paging(url,newest(Object.values(state.reports).filter(r=>r.owner===user),'created').map(r=>publicReport(r,user))),
        matches:paging(url,newest(Object.values(state.matches).filter(m=>owns(m,user)),'created').map(m=>({
          id:m.id,kind:m.kind,status:m.status,score:m.score,item:state.reports[m.lost].name}))),
        notifications:paging(url,newest(Object.values(state.notifications).filter(n=>n.who===user),'at').map(({who,...n})=>n)),
        unread:Object.values(state.notifications).filter(n=>n.who===user&&!n.read).length
      };
    }
    if(path==='/api/staff'){
      if(!staff)throw new InputError('Staff access is required.',403);
      return {
        flagged:paging(url,Object.values(state.reports).filter(r=>r.flagged).map(r=>publicReport(r,user))),
        queue:paging(url,Object.values(state.matches).filter(m=>['LOCKED_OUT','MATCH_PROPOSED'].includes(m.status))
          .map(m=>({id:m.id,status:m.status,lost:state.reports[m.lost].name,found:state.reports[m.found].name}))),
        open:paging(url,Object.values(state.reports).filter(r=>r.status==='OPEN').map(r=>publicReport(r,user)))
      };
    }
    const report=path.match(new RegExp('^/api/reports/('+idPattern+')(?:/(photo))?$'));
    if(report){
      const item=reportFor(state,report[1],user);
      if(report[2]){
        if(!item.photo || (!item.publicPhoto&&item.owner!==user))throw new InputError('This photo is restricted.',403);
        return {image:await photos.get(item.id)};
      }
      const matches=Object.values(state.matches).filter(m=>owns(m,user)&&[m.lost,m.found].includes(item.id))
        .map(m=>({id:m.id,kind:m.kind,status:m.status,score:m.score,item:state.reports[m.found].name}));
      return {report:{...publicReport(item,user),...(item.owner===user?{phone:item.phone || ''}:{})},matches};
    }
    const match=path.match(new RegExp('^/api/matches/('+idPattern+'~'+idPattern+')$'));
    if(match){
      const item=state.matches[match[1]];
      if(!item)throw new InputError('Match unavailable.',404);
      if(!owns(item,user))throw new InputError('This match is private.',403);
      return matchView(item,state,user);
    }
    throw new InputError('Route unavailable.',404);
  };
}
