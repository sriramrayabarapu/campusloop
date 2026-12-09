import {categories,custody,maxPhoto,settings} from './config.mjs';

export class InputError extends Error {
  constructor(message,status=400){super(message);this.status=status;}
}
export function object(value,allowed) {
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(key=>!allowed.includes(key)))
    throw new InputError('Request contains invalid or unexpected fields.');
  return value;
}
export function text(value,max,required=true){
  const cleaned=typeof value==='string'?value.normalize('NFKC').trim():'';
  if(cleaned.length>max || (required && !cleaned))throw new InputError('Check required fields and text lengths.');
  return cleaned;
}
export const redact = value => value
  .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu,'[email removed]')
  .replace(/\b((?:student |campus )?id|roll number|registration number|account number)\s*[:#-]?\s*[a-z0-9][a-z0-9 -]{2,20}\b/gi,'$1 [removed]')
  .replace(/(?:\+?\d[ ()-]*){7,19}/g,'[number removed]');
export function timestamp(report){
  return Date.parse(report.date+'T'+(report.time || '12:00')+':00Z');
}
export function reportInput(data){
  object(data,['type','name','category','description','zone','location','date','time','photo','custody','details','responseTo','phone']);
  const rawPhone=text(data.phone,28,false);
  const phone=rawPhone.replace(/[ ()-]/g,'');
  if(rawPhone && !/^\+?[0-9]{7,15}$/.test(phone))throw new InputError('Enter a valid phone number, with the country code if needed.');
  if(!['Lost','Found'].includes(data.type)||!categories.includes(data.category) || !Object.hasOwn(settings.zones,data.zone))
    throw new InputError('Choose a report type, category, and campus zone.');
  const date=text(data.date,10), time=text(data.time,5,false);
  const day=new Date(date+'T00:00:00Z');
  if(!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(+day) || day.toISOString().slice(0,10)!==date ||
    date>new Date().toISOString().slice(0,10) || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)))throw new InputError('Enter a valid date and time.');
  const raw={name:text(data.name,90),description:text(data.description,600),location:text(data.location,100,false)};
  const clean=Object.fromEntries(Object.entries(raw).map(([key,value])=>[key,redact(value)]));
  const found=data.type==='Found';
  if((found && !Object.hasOwn(custody,data.custody)) || (!found && (data.custody || data.details?.length || data.responseTo)))throw new InputError('Check the found-item fields.');
  if(data.details!==undefined && (!Array.isArray(data.details)||data.details.length>3))throw new InputError('Enter up to three private details.');
  const details=(data.details || []).map(detail=>{
    object(detail,['label','answer']);
    const label=text(detail.label,60), answer=text(detail.answer,100);
    if(redact(label)!==label||redact(answer)!==answer||!/[\p{L}\p{N}]/u.test(answer))throw new InputError('Use a physical marking or feature for the private detail.');
    return {label,answer};
  });
  if(new Set(details.map(x=>x.label.toLowerCase())).size!==details.length)throw new InputError('Use distinct labels for private details.');
  const responseTo=data.responseTo??null;
  if(responseTo!==null && (typeof responseTo!=='string'||!/^[a-f0-9-]{36}$/.test(responseTo)))throw new InputError('Invalid linked report.');
  return {type:data.type,category:data.category,zone:data.zone,date,time,...clean,custody:found?data.custody:null,
    details,responseTo,phone,photo:data.photo??null,textFlag:Object.keys(raw).some(key=>raw[key]!==clean[key])};
}
export function imageBuffer(value){
  if(typeof value!=='string'||value.length>Math.ceil(maxPhoto/3)*4+40)throw new InputError('Photo must be at most 5 MB.',413);
  const input=value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if(!input || input[2].length%4)throw new InputError('Upload a JPEG, PNG, or WebP photo.',415);
  const bytes=Buffer.from(input[2],'base64');
  if(bytes.length>maxPhoto)throw new InputError('Photo must be at most 5 MB.',413);
  const mime=bytes.subarray(0,3).equals(Buffer.from([255,216,255]))?'image/jpeg':
    bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':
    bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'?'image/webp':'';
  if(mime!==input[1])throw new InputError('The photo content does not match its file type.',415);
  return bytes;
}
