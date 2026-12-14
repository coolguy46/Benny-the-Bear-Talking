const descriptions={400:'Check the key, model and voice name.',401:'API key rejected.',403:'Groq text-to-speech access denied. Check the key and project permissions.',404:'Groq text-to-speech model or voice not found.',413:'Text is too long for the Groq speech API.',429:'Quota or rate limit reached.',500:'Groq had a temporary problem.',502:'Groq is temporarily unavailable.',503:'Groq is temporarily busy.',504:'Groq did not respond.'};
const modelPattern=/^(?!.*\.\.)[a-zA-Z0-9._-]{1,80}(?:\/[a-zA-Z0-9._-]{1,80})?$/;
export function groqTtsError(e){return e?.name==='TimeoutError'?'Groq text-to-speech timed out. Please retry.':e?.message?.startsWith('Groq')?e.message:'Groq text-to-speech failed. Please retry.';}
// Orpheus accepts at most 200 characters per request, so split long sentences.
export function splitSpeech(text,limit=200){
 const out=[];let rest=text.trim();
 while(rest.length>limit){
  let cut=rest.lastIndexOf(' ',limit);
  if(cut<limit/2)cut=limit;
  out.push(rest.slice(0,cut).trim());
  rest=rest.slice(cut).trim();
 }
 if(rest)out.push(rest);
 return out;
}
function chunk(buffer,id){
 let offset=12;
 while(offset+8<=buffer.length){
  const name=buffer.toString('ascii',offset,offset+4);
  const size=buffer.readUInt32LE(offset+4);
  if(name===id)return buffer.subarray(offset+8,offset+8+size);
  offset+=8+size+(size%2);
 }
 return null;
}
function concatWav(buffers){
 const first=buffers[0];
 if(first.toString('ascii',0,4)!=='RIFF'||first.toString('ascii',8,12)!=='WAVE')throw Error('Groq text-to-speech returned an unsupported audio format.');
 const fmt=chunk(first,'fmt ');
 const data=buffers.map(buffer=>chunk(buffer,'data'));
 if(!fmt||fmt.length<16||data.some(part=>!part))throw Error('Groq text-to-speech returned malformed audio.');
 const channels=fmt.readUInt16LE(2),rate=fmt.readUInt32LE(4),bits=fmt.readUInt16LE(14);
 const pcm=Buffer.concat(data),blockAlign=channels*bits/8;
 const header=Buffer.alloc(44);
 header.write('RIFF',0);header.writeUInt32LE(36+pcm.length,4);header.write('WAVE',8);header.write('fmt ',12);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(channels,22);header.writeUInt32LE(rate,24);
 header.writeUInt32LE(rate*blockAlign,28);header.writeUInt16LE(blockAlign,32);header.writeUInt16LE(bits,34);header.write('data',36);
 header.writeUInt32LE(pcm.length,40);
 return Buffer.concat([header,pcm]);
}
export async function groqSpeak({key,text,voice='autumn',model='canopylabs/orpheus-v1-english',fetchImpl=fetch,timeout=30000}){
 if(!key)throw Error('Add a Groq API key in Groq settings.');
 if(typeof text!=='string'||!text.trim())throw Error('Nothing to speak.');
 if(!modelPattern.test(model))throw Error('Invalid Groq TTS model name.');
 if(typeof voice!=='string'||! /^[a-zA-Z0-9._-]{1,100}$/.test(voice))throw Error('Invalid Groq voice name.');
 const buffers=[];
 for(const input of splitSpeech(text)){
  let response;
  try{response=await fetchImpl('https://api.groq.com/openai/v1/audio/speech',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify({model,input,voice,response_format:'wav'}),signal:AbortSignal.timeout(timeout)});}
  catch(e){throw Error(e?.name==='TimeoutError'?'Groq text-to-speech timed out. Please retry.':'Groq text-to-speech connection failed. Please retry.');}
  if(!response.ok)throw Error(`Groq text-to-speech ${response.status}: ${descriptions[response.status]||'Service unavailable. Try again later.'}`);
  const audio=Buffer.from(await response.arrayBuffer());
  if(!audio.length)throw Error('Groq text-to-speech returned no audio.');
  buffers.push(audio);
 }
 if(buffers.length===1){
  const audio=buffers[0];
  if(audio.toString('ascii',0,4)!=='RIFF'||audio.toString('ascii',8,12)!=='WAVE')throw Error('Groq text-to-speech returned an unsupported audio format.');
  return {audio,contentType:'audio/wav'};
 }
 return {audio:concatWav(buffers),contentType:'audio/wav'};
}
