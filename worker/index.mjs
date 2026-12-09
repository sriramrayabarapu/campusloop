import Loop from '../dist/match.js';

const MAX_PHOTO = 180000;
const CATEGORIES = ['Electronics', 'Bags', 'Keys', 'Books & stationery', 'Wallets & IDs', 'Accessories', 'Other'];
const fields = 'id, owner, type, category, name, location, date, time, description, question, signature, status, claim_owner, linked_lost, pickup_code, response_to, photo IS NOT NULL AS has_photo';
const safeReport = (r,user) => ({
  id:r.id, type:r.type, category:r.category, name:r.name, location:r.location, date:r.date,
  time:r.time, description:r.description, question:r.question, status:r.status,
  photo:r.has_photo?'/api/photo/'+r.id:null, mine:r.owner===user, claimant:r.claim_owner===user,
  linked:r.linked_lost, responseTo:r.response_to,
  code:r.claim_owner===user && r.status==='pickup'?r.pickup_code:null
});

class HttpError extends Error {
  constructor(status,message) { super(message); this.status=status; }
}
const json = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const normalize = value => String(value || '').normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') || '';
async function answerHash(id,value) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(id+'\n'+normalize(value)));
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
async function payload(request) {
  if(!request.headers.get('Content-Type')?.startsWith('application/json')) throw new HttpError(415,'Use JSON for this request.');
  const reader=request.body?.getReader();
  const decoder=new TextDecoder();
  let size=0, raw='';
  if(!reader) throw new HttpError(400,'Request data is missing.');
  try {
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_PHOTO+10000) throw new HttpError(413,'This report is too large. Try a smaller photo.');
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
    const data=JSON.parse(raw);
    if(!data || typeof data!=='object' || Array.isArray(data)) throw new Error();
    return data;
  } catch(error) {
    if(error instanceof HttpError){await reader.cancel();throw error;}
    throw new HttpError(400,'Invalid report data.');
  } finally {reader.releaseLock();}
}
function text(value,max,required=true) {
  const result=typeof value==='string'?value.trim():'';
  if(result.length>max || (required && !result)) throw new HttpError(400,'Check the required fields and text lengths.');
  return result;
}
async function createReport(db,user,data) {
  const id=crypto.randomUUID();
  const type=data.type;
  const responseTo=data.responseTo??null;
  let category=data.category;
  if(responseTo!==null){
    if(type!=='Found' || typeof responseTo!=='string' || !/^[a-f0-9-]{36}$/.test(responseTo))
      throw new HttpError(400,'Choose a valid lost report to respond to.');
    const target=await db.prepare("SELECT category FROM reports WHERE id=? AND type='Lost' AND status='open' AND owner<>?")
      .bind(responseTo,user).first();
    if(!target)throw new HttpError(409,'Only another user can respond to this open lost report.');
    category=target.category;
  }
  if(!['Lost','Found'].includes(type) || !CATEGORIES.includes(category)) throw new HttpError(400,'Choose a valid report type and category.');
  const date=text(data.date,10);
  const time=text(data.time,5,false);
  const parsedDate=new Date(date+'T00:00:00Z');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+parsedDate) || parsedDate.toISOString().slice(0,10)!==date ||
    +parsedDate>Date.now()+86400000 || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))
    throw new HttpError(400,'Enter a valid date and time.');
  const name=text(data.name,80), location=text(data.location,85), description=text(data.description,500);
  const question=type==='Found'?text(data.question,120):null;
  const answer=type==='Found'?normalize(text(data.answer,100)):null;
  if(type==='Found' && !answer) throw new HttpError(400,'Enter an ownership answer with letters or numbers.');
  const hash=answer?await answerHash(id,answer):null;
  const photo=data.photo || null;
  if(photo && (typeof photo!=='string' || photo.length>MAX_PHOTO || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(photo)))
    throw new HttpError(400,'Use a valid compressed photo.');
  const signature=photo && Array.isArray(data.signature) && data.signature.length===192 &&
    data.signature.every(channel=>Number.isInteger(channel) && channel>=0 && channel<=255)?JSON.stringify(data.signature):null;
  const result=await db.prepare("INSERT INTO reports (id,owner,type,category,name,location,date,time,description,question,answer_hash,photo,signature,created_at,response_to) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ? IS NULL OR EXISTS (SELECT 1 FROM reports WHERE id=? AND type='Lost' AND status='open' AND owner<>?)")
    .bind(id,user,type,category,name,location,date,time,description,question,hash,photo,signature,new Date().toISOString(),responseTo,responseTo,responseTo,user).run();
  if(!result.meta.changes)throw new HttpError(409,'This lost report is no longer open.');
  return id;
}
async function snapshot(db,user) {
  const [reportRows,seenRows]=await db.batch([
    db.prepare("SELECT "+fields+", (SELECT parent.status FROM reports parent WHERE parent.id=reports.response_to) AS response_status FROM reports WHERE owner=? OR claim_owner=? OR (status='open' AND (response_to IS NULL OR EXISTS (SELECT 1 FROM reports parent WHERE parent.id=reports.response_to AND parent.owner=? AND parent.status='open')))").bind(user,user,user),
    db.prepare('SELECT pair FROM seen_matches WHERE account = ?').bind(user)
  ]);
  const rows=reportRows.results;
  const open=rows.filter(r=>r.status==='open' && !r.response_to);
  const input=open.map(r=>({...r,signature:r.signature?JSON.parse(r.signature):null}));
  const relevant=new Set(input.filter(r=>r.owner===user).map(r=>r.id));
  const seen=new Set(seenRows.results.map(r=>r.pair));
  const reportsById=new Map(rows.map(report=>[report.id,report]));
  const responses=rows.filter(r=>r.response_to && r.status==='open' && r.response_status==='open' && reportsById.get(r.response_to)?.owner===user)
    .map(r=>({found:r.id,lost:r.response_to,pair:r.id+':'+r.response_to,kind:'response'}))
    .map(r=>({...r,seen:seen.has(r.pair)}));
  const matches=Loop.candidates(input,relevant)
    .map(({found,lost,score,pair})=>({found:found.id,lost:lost.id,score,pair,seen:seen.has(pair)}));
  const reports=rows.map(r=>safeReport(r.status==='open' && r.response_to && r.response_status!=='open'
    ? {...r,status:'closed'}:r,user));
  return {reports,matches:responses.concat(matches)};
}
async function claim(db,user,id,data) {
  const answer=text(data.answer,100);
  const found=await db.prepare('SELECT '+fields+', answer_hash FROM reports WHERE id=? AND type=?').bind(id,'Found').first();
  if(!found || found.status!=='open' || found.owner===user) throw new HttpError(409,'This report is unavailable to claim.');
  let lost=null;
  const lostId=found.response_to??data.lost;
  if(lostId) {
    if(typeof lostId!=='string') throw new HttpError(400,'Choose a valid lost report.');
    lost=await db.prepare('SELECT '+fields+' FROM reports WHERE id=? AND owner=? AND type=? AND status=?').bind(lostId,user,'Lost','open').first();
    if(!lost) throw new HttpError(409,'The linked lost report is no longer open.');
    const withPhoto = report => ({...report,signature:report.signature?JSON.parse(report.signature):null});
    if(!found.response_to && Loop.match(withPhoto(lost),withPhoto(found))<52) throw new HttpError(409,'This lost report is not a likely match.');
  }
  const now=Date.now(), cutoff=now-15*60*1000;
  const attempt=await db.prepare(
    'INSERT INTO claim_attempts (account,found_id,window_start,attempts) VALUES (?,?,?,1) ON CONFLICT(account,found_id) DO UPDATE SET attempts = CASE WHEN window_start <= ? THEN 1 ELSE min(attempts+1,6) END, window_start = CASE WHEN window_start <= ? THEN excluded.window_start ELSE window_start END RETURNING attempts')
    .bind(user,id,now,cutoff,cutoff).first();
  if(attempt.attempts>5) throw new HttpError(429,'Too many attempts. Try again in 15 minutes.');
  if(await answerHash(id,answer)!==found.answer_hash) throw new HttpError(422,'That answer did not match. Pickup is still locked.');
  const code=crypto.randomUUID().slice(0,8).toUpperCase();
  const linked=lost?.id??null;
  const [change]=await db.batch([
    db.prepare("UPDATE reports SET status='pickup', claim_owner=?, linked_lost=?, pickup_code=? WHERE id=? AND status='open' AND (? IS NULL OR EXISTS (SELECT 1 FROM reports WHERE id=? AND status='open' AND owner=?))")
      .bind(user,linked,code,id,linked,linked,user),
    db.prepare("UPDATE reports SET status='pickup' WHERE id=? AND status='open' AND EXISTS (SELECT 1 FROM reports WHERE id=? AND claim_owner=? AND pickup_code=? AND status='pickup')")
      .bind(linked,id,user,code)
  ]);
  if(!change.meta.changes) throw new HttpError(409,'This item or lost report is already linked to another pickup.');
}
async function complete(db,user,id,data) {
  const code=text(data.code,8).toUpperCase();
  const result=await db.batch([
    db.prepare("UPDATE reports SET status='collected' WHERE id=? AND owner=? AND type='Found' AND status='pickup' AND pickup_code=?").bind(id,user,code),
    db.prepare("UPDATE reports SET status='recovered' WHERE status='pickup' AND id=(SELECT linked_lost FROM reports WHERE id=? AND owner=? AND status='collected' AND pickup_code=?)").bind(id,user,code)
  ]);
  if(!result[0].meta.changes) throw new HttpError(409,'Check the pickup code and sender account.');
}
async function api(request,env,url,user) {
  const db=env.DB;
  if(!db) throw new HttpError(503,'Report storage is temporarily unavailable.');
  if(request.method==='GET' && url.pathname==='/api/state') return json(await snapshot(db,user));
  const photo=url.pathname.match(/^\/api\/photo\/([a-f0-9-]{36})$/);
  if(request.method==='GET' && photo) {
    const r=await db.prepare("SELECT photo FROM reports WHERE id=? AND (owner=? OR claim_owner=? OR (status='open' AND (response_to IS NULL OR EXISTS (SELECT 1 FROM reports parent WHERE parent.id=reports.response_to AND parent.owner=? AND parent.status='open'))))")
      .bind(photo[1],user,user,user).first();
    if(!r?.photo) throw new HttpError(404,'Photo unavailable.');
    return new Response(Uint8Array.from(atob(r.photo.split(',')[1]),char=>char.charCodeAt(0)),
      {headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  if(request.method!=='POST') throw new HttpError(404,'Route unavailable.');
  if(request.headers.get('Origin')!==url.origin) throw new HttpError(403,'Use the CampusLoop website to make this change.');
  const data=await payload(request);
  if(url.pathname==='/api/reports') return json({id:await createReport(db,user,data)},201);
  const route=url.pathname.match(/^\/api\/reports\/([a-f0-9-]{36})\/(claim|collect|recover)$/);
  if(route){
    const [,id,action]=route;
    if(action==='claim') await claim(db,user,id,data);
    if(action==='collect') await complete(db,user,id,data);
    if(action==='recover'){
      const result=await db.prepare("UPDATE reports SET status='recovered' WHERE id=? AND owner=? AND type='Lost' AND status='open' AND NOT EXISTS (SELECT 1 FROM reports f WHERE f.linked_lost=? AND f.status='pickup')").bind(id,user,id).run();
      if(!result.meta.changes) throw new HttpError(409,'This report cannot be marked recovered.');
    }
    return json({ok:true});
  }
  if(url.pathname==='/api/seen'){
    const pairs=Array.isArray(data.pairs)?data.pairs.filter(pair=>typeof pair==='string' && /^[a-f0-9-]{36}:[a-f0-9-]{36}$/.test(pair)).slice(0,100):[];
    if(pairs.length) await db.batch(pairs.map(pair=>db.prepare('INSERT OR IGNORE INTO seen_matches (account,pair) VALUES (?,?)').bind(user,pair)));
    return json({ok:true});
  }
  throw new HttpError(404,'Route unavailable.');
}
export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if(!url.pathname.startsWith('/api/')){
      const asset=typeof assets==='undefined'?null:assets[url.pathname];
      if(!asset || typeof asset.body!=='string' || request.method!=='GET') return new Response('Not found',{status:404});
      return new Response(asset.body,{headers:{'Content-Type':asset.type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'"}});
    }
    const user=request.headers.get('oai-authenticated-user-id');
    if(!user) return json({error:'Sign in to use CampusLoop.'},401);
    try {return await api(request,env,url,user);}
    catch(error){
      if(error instanceof HttpError) return json({error:error.message},error.status);
      console.error('CampusLoop request failed',error.name);
      return json({error:'CampusLoop could not finish this request. Try again.'},500);
    }
  }
};
