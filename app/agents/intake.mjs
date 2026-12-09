import {createHash} from 'node:crypto';
import {imageBuffer,InputError,redact} from '../models.mjs';
import {categories} from '../config.mjs';
import {schema as s} from './gemini.mjs';

const colorNames=['black','white','blue','red','green','grey','gray','silver','gold','brown','pink','purple','yellow','orange','olive','navy','tan'];
const names=['category','brand','model','colors','material','size','distinctive_marks','text_visible_on_item','condition','summary'];
const strings=s.list(s.string);
const shape=s.object({category:{type:'string',enum:categories},brand:s.string,model:s.string,colors:strings,material:s.string,size:s.string,
  distinctive_marks:strings,text_visible_on_item:s.string,condition:s.string,summary:s.string,
  confidence:s.object(Object.fromEntries(names.map(name=>[name,s.score]))),contains_sensitive_info:s.bool});
const clean=(value,max=100)=>typeof value==='string'?redact(value).slice(0,max):'';
const score=x=>typeof x==='number' && Number.isFinite(x) && x>=0 && x<=1;
function validated(data){
  if(!data || Object.keys(data).length!==names.length+2 || !categories.includes(data.category) || typeof data.contains_sensitive_info!=='boolean' ||
    names.some(key=>['colors','distinctive_marks'].includes(key)?!Array.isArray(data[key])||data[key].some(x=>typeof x!=='string'):typeof data[key]!=='string') ||
    names.some(key=>!score(data.confidence?.[key])))return null;
  const attributes=Object.fromEntries(names.map(name=>[name,Array.isArray(data[name])?data[name].slice(0,8).map(v=>clean(v)):
    clean(data[name],name==='summary'?280:100)]));
  return {...attributes,confidence:Object.fromEntries(names.map(name=>[name,data.confidence[name]])),contains_sensitive_info:data.contains_sensitive_info};
}

/** Validate, orient, re-encode without metadata, and compute a small visual fingerprint. */
export async function normalizePhoto(value){
  if(!value)return null;
  const bytes=imageBuffer(value);
  const {default:sharp}=await import('sharp');
  try{
    const jpeg=await sharp(bytes,{limitInputPixels:20_000_000,failOn:'warning'}).rotate().flatten({background:'#fff'})
      .resize({width:1024,height:1024,fit:'inside',withoutEnlargement:true}).jpeg({quality:82}).toBuffer();
    const features=[...await sharp(jpeg).resize(8,8,{fit:'fill'}).removeAlpha().raw().toBuffer()];
    return {jpeg,features};
  }catch{throw new InputError('The image could not be decoded safely.',415);}
}

export function intakeAgent(ai){
  const cache=new Map();
  return async (report,photo)=>{
    const submitted={name:report.name,description:report.description,category:report.category};
    const key=createHash('sha256').update(JSON.stringify(submitted)).update(photo?.jpeg || '').digest('hex');
    if(cache.has(key))return structuredClone(await cache.get(key));
    const job=(async()=>{
      const combined=report.name+' '+report.description, tokens=new Set(combined.toLowerCase().match(/[a-z]+/g));
      const fallback={category:report.category,brand:'',model:'',colors:colorNames.filter(color=>tokens.has(color)),material:'',size:'',
        distinctive_marks:[],text_visible_on_item:'',condition:'',summary:combined.slice(0,280),
        confidence:Object.fromEntries(names.map(name=>[name,['category','summary'].includes(name)?0.6:0])),contains_sensitive_info:false};
      const extracted=validated(await ai.structured('intake',submitted,shape,[photo?.jpeg]));
      const attributes=extracted || fallback;
      const embedding=await ai.embed(attributes.contains_sensitive_info?fallback.summary:attributes.summary);
      return {attributes,embedding,signature:photo?.features || null,
        flagged:report.textFlag || attributes.contains_sensitive_info || Boolean(photo&&!extracted),
        publicPhoto:Boolean(photo&&extracted&&!attributes.contains_sensitive_info),
        analyzed:Boolean(extracted)};
    })();
    cache.set(key,job);
    if(cache.size>200)cache.delete(cache.keys().next().value);
    try{
      const result=await job;
      if(ai.enabled&&!result.analyzed)cache.delete(key);
      return structuredClone(result);
    }catch(error){cache.delete(key);throw error;}
  };
}
