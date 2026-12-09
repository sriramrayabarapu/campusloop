import {settings} from '../config.mjs';
import {redact,timestamp} from '../models.mjs';
import {schema as s} from './gemini.mjs';

const day=86400000;
const semanticTokens=value=>new Set((value.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).map(token=>(
  {rucksack:'backpack',backpacks:'backpack',keychain:'keyring',centre:'center'}[token] || token
)).filter(token=>!['found','lost','with','and','the','some','near','was','from'].includes(token)));
const overlap=(a,b)=>{
  const left=semanticTokens(a),right=semanticTokens(b);
  return [...left].filter(x=>right.has(x)).length / (new Set([...left,...right]).size || 1);
};
export function haversine(a,b){
  if(!Number.isFinite(a?.lat)||!Number.isFinite(b?.lat))return null;
  const r=Math.PI/180, dLat=(b.lat-a.lat)*r,dLon=(b.lon-a.lon)*r;
  const x=Math.sin(dLat/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dLon/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,x)));
}
export const timeScore=hours=>Math.exp(-Math.abs(hours)/72);
const cosine=(a,b)=>{
  const norm=Math.hypot(...a)*Math.hypot(...b);
  return norm?Math.max(0,Math.min(1,a.reduce((n,x,i)=>n+x*b[i],0)/norm)):0;
};
const value=(r,key)=>[r.attributes?.[key] || []].flat().join(' ');
const visual=(a,b)=>a?.length===192 && b?.length===192?
  Math.max(0,1-a.reduce((sum,channel,i)=>sum+Math.abs(channel-b[i]),0)/(192*90)):null;
const scored=signals=>{
  const available=Object.entries(signals).filter(([,signal])=>signal!==null);
  const total=available.reduce((sum,[signal])=>sum+settings.weights[signal],0);
  return available.reduce((sum,[signal,score])=>sum+settings.weights[signal]*score,0)/total;
};
const related=(a,b)=>a===b || a==='Other' || b==='Other';
export function calculate(lost,found){
  if(lost.type!=='Lost'||found.type!=='Found'||lost.owner===found.owner||!related(lost.category,found.category))return null;
  const difference=timestamp(found)-timestamp(lost);
  if(!Number.isFinite(difference)||difference < -day || difference>settings.windowDays*day)return null;
  const distance=haversine(settings.zones[lost.zone],settings.zones[found.zone]);
  if(distance!==null && distance>settings.radiusKm)return null;
  const semantic=lost.embedding?.length===128 && found.embedding?.length===128?cosine(lost.embedding,found.embedding):
    0.7*overlap(lost.name,found.name)+0.3*overlap(lost.description,found.description);
  const comparisons=['brand','model','colors','distinctive_marks'].filter(key=>value(lost,key)&&value(found,key));
  const attributes=comparisons.length?comparisons.reduce((sum,key)=>sum+overlap(value(lost,key),value(found,key)),0)/comparisons.length:
    overlap(lost.name,found.name);
  const image=visual(lost.signature,found.signature);
  if(Math.max(semantic,attributes)<0.2 && (image ?? 0)<0.8)return null;
  const signals={semantic,attributes,image,time:timeScore(difference/3600000),
    location:distance===null?(lost.location&&found.location?overlap(lost.location,found.location):null):Math.exp(-distance/settings.radiusKm)};
  const evidence=[];
  if(semantic>=0.5)evidence.push('Similar item names or descriptions');
  if(attributes>=0.5)evidence.push('Shared item attributes');
  if(image>=0.75)evidence.push('Similar photo appearance');
  if(signals.location>=0.75)evidence.push('Nearby locations');
  if(signals.time>=0.75)evidence.push('Close in time');
  return {signals,score:scored(signals),evidence,conflicts:[],summary:'Weighted comparison of the available report signals.'};
}
const verdict=s.object({match_probability:s.score,image_similarity:s.score,matching_evidence:s.list(s.string),conflicting_evidence:s.list(s.string),reasoning_summary:s.string});
const clean=value=>redact(value).slice(0,180);
const summary=r=>({item:r.name,zone:r.zone,date:r.date,category:r.category,attributes:{
  brand:r.attributes?.brand||'',model:r.attributes?.model||'',colors:r.attributes?.colors||[]
}});

/** Rank first, then send only the strongest candidates to Gemini. */
export async function matchingAgent(report,opposite,ai,load){
  const ranked=opposite.filter(other=>other.status==='OPEN').map(other=>{
    const [lost,found]=report.type==='Lost'?[report,other]:[other,report];
    const comparison=calculate(lost,found);
    return comparison?{lost,found,...comparison}:null;
  }).filter(Boolean).sort((a,b)=>b.score-a.score);
  const shortlist=ranked.filter(x=>x.score>=settings.threshold).slice(0,settings.topK);
  return Promise.all(shortlist.map(async item=>{
    if(!ai.enabled)return item;
    const both=item.lost.publicPhoto&&item.found.publicPhoto;
    const images=both?await Promise.all([load(item.lost),load(item.found)]):[];
    const result=await ai.structured('match',{lost:summary(item.lost),found:summary(item.found),signals:item.signals,images:both},verdict,images);
    if(typeof result?.match_probability!=='number'||result.match_probability<0||result.match_probability>1||
      !Array.isArray(result.matching_evidence)||!Array.isArray(result.conflicting_evidence)||typeof result.reasoning_summary!=='string')return item;
    const signals=both&&typeof result.image_similarity==='number'&&result.image_similarity>=0&&result.image_similarity<=1?
      {...item.signals,image:result.image_similarity}:item.signals;
    return {...item,signals,score:0.75*scored(signals)+0.25*result.match_probability,
      evidence:[...item.evidence,...result.matching_evidence.filter(x=>typeof x==='string').slice(0,3).map(clean)],
      conflicts:result.conflicting_evidence.filter(x=>typeof x==='string').slice(0,3).map(clean),
      summary:clean(result.reasoning_summary)};
  }));
}
