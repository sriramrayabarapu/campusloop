import {schema as s} from './gemini.mjs';
import {redact} from '../models.mjs';

const normalize=value=>value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(' ') || '';
const choice=s.list({type:'string',enum:['correct','partial','incorrect']});
const resultSchema=s.object({verdicts:choice,contradictions:s.list(s.bool)});
export const noAnswer=value=>!normalize(value)||["i don t remember","i dont remember","i do not remember","i am not sure"].includes(normalize(value));
export const safeQuestion=(value,detail)=>value.length<=140 && redact(value)===value &&
  !normalize(value).split(' ').join(' ').includes(normalize(detail.answer));

/** Ask about private identifying marks without revealing their values. */
export async function makeQuestions(details,ai){
  const safe=details.filter(d=>safeQuestion(d.label,d));
  const drafted=safe.length?await ai.structured('questions',{labels:safe.map(d=>d.label)},s.object({questions:s.list(s.string)})):null;
  const questions=safe.map((detail,index)=>{
    const prompt=drafted?.questions?.[index];
    return {text:typeof prompt==='string' && safeQuestion(prompt,detail)?prompt:'Describe this feature: '+detail.label+'.',expected:detail.answer};
  });
  if(questions.length===2)questions.push({text:'Is there another identifying feature you remember? You can skip this question.',expected:null});
  return questions;
}

/** Validate model grades, with exact normalized comparison as the fallback. */
export async function gradeQuestions(questions,answers,ai){
  const answerable=questions.map((q,i)=>({expected:q.expected,answer:answers[i]}));
  const result=await ai.structured('grade',answerable,resultSchema);
  const allowed=['correct','partial','incorrect'];
  const valid=Array.isArray(result?.verdicts)&&result.verdicts.length===questions.length&&
    result.verdicts.every(mark=>allowed.includes(mark))&&Array.isArray(result.contradictions)&&
    result.contradictions.length===questions.length&&result.contradictions.every(x=>typeof x==='boolean');
  const graded=questions.map((question,i)=>{
    if(!question.expected || noAnswer(answers[i]))return {verdict:'partial',contradiction:false};
    if(normalize(question.expected)===normalize(answers[i]))return {verdict:'correct',contradiction:false};
    if(valid)return {verdict:result.verdicts[i],contradiction:result.contradictions[i]};
    return {verdict:'incorrect',contradiction:true};
  });
  return {graded,pass:graded.filter(g=>g.verdict==='correct').length>=2 && !graded.some(g=>g.contradiction)};
}
