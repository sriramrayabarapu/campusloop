import {readFileSync} from 'node:fs';

const base='https://generativelanguage.googleapis.com/v1beta/models/';
export const schema = {
  string:{type:'string'}, bool:{type:'boolean'}, score:{type:'number',minimum:0,maximum:1},
  list(items){return {type:'array',items};},
  object(properties){return {type:'object',properties,required:Object.keys(properties),additionalProperties:false};}
};
const system = name=>readFileSync(new URL('../prompts/'+name+'-v1.txt',import.meta.url),'utf8');

/** Bounded Gemini transport. Returns null when the AI path is unavailable. */
export function gemini(env,fetcher=fetch){
  const key=env.GEMINI_API_KEY, textModel=env.GEMINI_MODEL || 'gemini-2.5-flash', embedModel=env.GEMINI_EMBED_MODEL || 'gemini-embedding-001';
  let failures=0, pauseUntil=0;
  async function send(model,action,body){
    if(!key || Date.now()<pauseUntil)return null;
    for(let retry=0;retry<2;retry++){
      try{
        const response=await fetcher(base+encodeURIComponent(model)+':'+action,{method:'POST',
          headers:{'Content-Type':'application/json','x-goog-api-key':key},body:JSON.stringify(body),signal:AbortSignal.timeout(4500)});
        if(response.ok){failures=0;return await response.json();}
        if(response.status!==429 && response.status<500)break;
      } catch {}
      if(retry===0)await new Promise(resolve=>setTimeout(resolve,180));
    }
    if(++failures>=3){pauseUntil=Date.now()+60000;failures=0;}
    return null;
  }
  return {
    enabled:Boolean(key),
    async structured(prompt,data,output,photos=[]){
      const parts=[{text:'<submitted_data>'+JSON.stringify(data).replace(/</g,'\\u003c')+'</submitted_data>'},
        ...photos.filter(Boolean).map(bytes=>({inlineData:{mimeType:'image/jpeg',data:bytes.toString('base64')}}))];
      const response=await send(textModel,'generateContent',{
        systemInstruction:{parts:[{text:system(prompt)}]},contents:[{role:'user',parts}],
        generationConfig:{responseMimeType:'application/json',responseJsonSchema:output,temperature:0,maxOutputTokens:2048}
      });
      try{return JSON.parse(response?.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text).join(''));}catch{return null;}
    },
    async embed(value){
      const response=await send(embedModel,'embedContent',{model:'models/'+embedModel,content:{parts:[{text:value}]},outputDimensionality:128});
      const vector=response?.embedding?.values;
      return Array.isArray(vector)&&vector.length===128&&vector.every(Number.isFinite)?vector:null;
    }
  };
}
