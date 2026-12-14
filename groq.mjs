import {setTimeout as delay} from 'node:timers/promises';
const retryStatuses=[500,502,503,504];
const descriptions={400:'Check the key, model and request.',401:'API key rejected.',403:'API access denied. Check the key and project permissions.',404:'Model not available. Change the model name.',413:'Request too large.',429:'Quota or rate limit reached.',500:'Groq had a temporary problem after automatic retries. Please try again shortly.',502:'Groq is temporarily unavailable after automatic retries. Please try again shortly.',503:'Groq is temporarily busy after automatic retries. Please try again shortly.',504:'Groq did not respond after automatic retries. Please try again shortly.'};
const modelPattern=/^(?!.*\.\.)[a-zA-Z0-9._-]{1,80}(?:\/[a-zA-Z0-9._-]{1,80})?$/;
export function groqModelOk(model){return typeof model==='string'&&modelPattern.test(model);}
function payload({model,messages,stream}){
 const body={model,messages,temperature:0.6,max_completion_tokens:2048,stream};
 // GPT-OSS models support reasoning controls; keep them quiet and quick for chat.
 if(/gpt-oss/i.test(model)){body.reasoning_effort='low';body.include_reasoning=false;}
 return body;
}
function base(message){return message?.startsWith('Groq')||message?.startsWith('Add a Groq')?message:null;}
export function groqError(e){return e?.name==='TimeoutError'?'Groq timed out. Please retry.':base(e?.message)||'Groq connection failed. Please retry.';}
async function connect({key,model,messages,stream,fetchImpl=fetch,sleepImpl=delay}){
 if(!key)throw Error('Add a Groq API key in Groq settings.');
 if(!groqModelOk(model))throw Error('Invalid Groq model name.');
 const deadline=Date.now()+45000;
 let response,lastError;
 for(let attempt=0;attempt<3;attempt++){
  // Give each attempt an equal slice of the remaining budget so one stalled
  // request cannot consume the whole deadline and skip the retries.
  const remaining=deadline-Date.now();
  if(remaining<=0)break;
  const attemptTimeout=Math.max(1,Math.ceil(remaining/(3-attempt)));
  try{response=await fetchImpl('https://api.groq.com/openai/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify(payload({model,messages,stream})),signal:AbortSignal.timeout(attemptTimeout)});}
  catch(e){
   lastError=e;
   if(attempt===2||Date.now()>=deadline||(e.name!=='TimeoutError'&&!(e instanceof TypeError)))throw e;
   await sleepImpl(Math.min(1000*2**attempt+Math.floor(Math.random()*250),Math.max(0,deadline-Date.now())));continue;
  }
  if(!retryStatuses.includes(response.status)||attempt===2)break;
  await response.body?.cancel();
  const left=deadline-Date.now();if(left<=0)throw new DOMException('Groq timed out','TimeoutError');
  const retryAfter=response.headers?.get?.('retry-after');
  const seconds=Number(retryAfter);
  const serverDelay=retryAfter?(Number.isFinite(seconds)?Math.max(0,seconds*1000):Math.max(0,Date.parse(retryAfter)-Date.now())):0;
  const wait=Math.max(1000*2**attempt+Math.floor(Math.random()*250),Number.isFinite(serverDelay)?serverDelay:0);
  if(wait>=left)break;
  await sleepImpl(wait);
 }
 if(!response)throw lastError||new DOMException('Groq timed out','TimeoutError');
 // Do not surface provider error bodies: they can contain request details.
 if(!response.ok)throw Error(`Groq ${response.status}: ${descriptions[response.status]||'Service unavailable. Try again later.'}`);
 return response;
}
export async function groqReply({key,model,messages,fetchImpl=fetch,sleepImpl=delay}){
 const response=await connect({key,model,messages,stream:false,fetchImpl,sleepImpl});
 const data=await response.json(),choice=data.choices?.[0];
 if(!choice)throw Error('Groq returned no text.');
 if(choice.finish_reason&&choice.finish_reason!=='stop')throw Error('Groq did not complete the reply.');
 const text=typeof choice.message?.content==='string'?choice.message.content.trim():'';
 if(!text)throw Error('Groq returned no text.');return text;
}
export async function* groqStream({key,model,messages,fetchImpl=fetch,sleepImpl=delay}){
 const response=await connect({key,model,messages,stream:true,fetchImpl,sleepImpl});
 const reader=response.body.getReader(),decoder=new TextDecoder();
 let buffer='',finish=null,emitted=false;
 for(;;){
  const {done,value}=await reader.read();
  if(done)break;
  buffer+=decoder.decode(value,{stream:true});
  for(;;){
   const i=buffer.indexOf('\n');
   if(i<0)break;
   const line=buffer.slice(0,i).trim();buffer=buffer.slice(i+1);
   if(!line.startsWith('data:'))continue;
   const raw=line.slice(5).trim();
   if(raw==='[DONE]'){finish=finish||'stop';continue;}
   let data;try{data=JSON.parse(raw);}catch{continue;}
   const choice=data.choices?.[0];
   if(choice?.finish_reason)finish=choice.finish_reason;
   const text=choice?.delta?.content;
   if(typeof text==='string'&&text){emitted=true;yield text;}
  }
 }
 if(finish&&finish!=='stop')throw Error('Groq did not complete the reply.');
 if(!emitted)throw Error(finish&&finish!=='stop'?'Groq did not complete the reply.':'Groq returned no text.');
}
