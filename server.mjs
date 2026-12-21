import http from 'node:http';
import dns from 'node:dns';
// This network has no working IPv6 route; prefer IPv4 so API requests do not time out.
dns.setDefaultResultOrder('ipv4first');
import {VoiceClient} from './voice-client.mjs';
import {readFile,writeFile} from 'node:fs/promises';
import {groqStream,groqError,groqModelOk} from './groq.mjs';
import {groqTranscribe,groqSttError} from './stt-groq.mjs';
import {googleSpeak,googleTtsError} from './tts-google.mjs';
import {groqSpeak,groqTtsError} from './tts-groq.mjs';
import {fileURLToPath} from 'node:url';
import {randomBytes} from 'node:crypto';
import {greeting, prompt} from './dialogue.mjs';
const root=fileURLToPath(new URL('.',import.meta.url));
const port=Number(process.env.PORT||8787), token=randomBytes(24).toString('hex');
const python=process.env.BENNY_PYTHON||(process.platform==='win32'?'python':'python3');
const voiceClient=new VoiceClient(python,[root+'voice.py','serve'],{cwd:root,env:{...process.env,PYTHONUTF8:'1'}});
if(process.env.BENNY_PIPER_MODEL)voiceClient.start();
const sttClient=new VoiceClient(python,[root+'voice.py','listen-serve'],{cwd:root,env:{...process.env,PYTHONUTF8:'1'}});
if(process.env.BENNY_VOSK_MODEL)sttClient.start();
const motorPython=process.env.BENNY_MOTOR_PYTHON||(process.platform==='win32'?'python':'python3');
const motorClient=new VoiceClient(motorPython,[root+'motors.py'],{cwd:root,env:{...process.env,PYTHONUTF8:'1'}});
motorClient.start();
const settingsPath=process.env.BENNY_SETTINGS_FILE||root+'.benny-settings.json';
let saved={};try{saved=JSON.parse(await readFile(settingsPath,'utf8'));}catch(e){if(e.code!=='ENOENT')console.error('Could not read Benny settings. Using environment settings.');}
let groqKey=process.env.GROQ_API_KEY||saved.groqKey||'';
let groqModel=process.env.GROQ_MODEL||saved.groqModel||'openai/gpt-oss-20b';
let groqSttModel=process.env.GROQ_STT_MODEL||saved.groqSttModel||'whisper-large-v3-turbo';
let ttsProvider=process.env.BENNY_TTS||saved.ttsProvider||(groqKey?'groq':(process.env.BENNY_PIPER_MODEL?'piper':(process.env.GOOGLE_TTS_API_KEY||saved.googleTtsKey?'google':'browser')));
if(!['groq','piper','google','browser'].includes(ttsProvider))ttsProvider=groqKey?'groq':(process.env.BENNY_PIPER_MODEL?'piper':(process.env.GOOGLE_TTS_API_KEY||saved.googleTtsKey?'google':'browser'));
let groqTtsModel=process.env.GROQ_TTS_MODEL||saved.groqTtsModel||'canopylabs/orpheus-v1-english';
let groqTtsVoice=process.env.GROQ_TTS_VOICE||saved.groqTtsVoice||'autumn';
let googleTtsKey=process.env.GOOGLE_TTS_API_KEY||saved.googleTtsKey||'';
let googleTtsVoice=process.env.GOOGLE_TTS_VOICE||saved.googleTtsVoice||'en-US-Neural2-F';
let groqTtsBlockedUntil=0;
async function piperFallback(text){if(!process.env.BENNY_PIPER_MODEL)return null;try{return await voiceClient.speak(text);}catch{return null;}}
function ttsStatus(){const active=ttsProvider==='groq'?(groqKey?'groq':'browser'):ttsProvider==='piper'?(process.env.BENNY_PIPER_MODEL?'piper':'browser'):ttsProvider==='google'?(googleTtsKey?'google':'browser'):'browser';return {voice:active,ttsProvider,groqTtsVoice,groqTtsModel,groqTtsConfigured:!!groqKey,groqSttModel,googleTtsVoice,googleTtsConfigured:!!googleTtsKey};}
function publicSettings(){return {groqConfigured:!!groqKey,groqModel,...ttsStatus()};}

const sessions=new Map();
function session(id){if(typeof id!=='string'||! /^[a-f0-9-]{36}$/.test(id))throw Error('Invalid session'); if(!sessions.has(id)){if(sessions.size>=20)throw Error('Too many sessions. Restart Benny.');sessions.set(id,{history:[],spoken:new Map(),busy:false,updated:Date.now()});} const s=sessions.get(id);s.updated=Date.now();return s;}
const cleanup=setInterval(()=>{for(const [id,s] of sessions)if(Date.now()-s.updated>30*60*1000)sessions.delete(id);},60000);cleanup.unref();
function issue(s,text,kind){const id=randomBytes(12).toString('hex');s.spoken.set(id,text);if(s.spoken.size>10)s.spoken.delete(s.spoken.keys().next().value);return {id,text,kind};}
async function body(req){let chunks=[],size=0;for await(const b of req){size+=b.length;if(size>2e6)throw Error('Request too large');chunks.push(b);}return Buffer.concat(chunks);}
function json(res,value,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
function takeSentence(buffer,final){
 if(final){const t=buffer.trim();return t?{text:t,len:buffer.length}:null;}
 const m=buffer.match(/^[\s\S]*?[.!?]+['")\]]*\s/);
 return m?{text:m[0].trim(),len:m[0].length}:null;
}
export const server=http.createServer(async(req,res)=>{try{
 const host=req.headers.host;if(host!==`127.0.0.1:${port}`&&host!==`localhost:${port}`)return json(res,{error:'Local access only'},403);
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
 const path=new URL(req.url,`http://${host}`).pathname;
 if(req.method==='GET'&&['/','/app.js','/style.css'].includes(path)){const name=path==='/'?'index.html':path.slice(1);let data=await readFile(root+'public/'+name);if(path==='/')data=Buffer.from(data.toString().replace('__TOKEN__',token));res.setHeader('Content-Type',path==='/'?'text/html; charset=utf-8':path.endsWith('.js')?'text/javascript':'text/css');return res.end(data);}
 if(req.method!=='POST'||req.headers['x-benny-token']!==token)return json(res,{error:'Unauthorized'},403);
 const raw=await body(req);const b=JSON.parse(raw.toString());
  if(path==='/api/status')return json(res,{greeting,provider:'groq',...publicSettings(),mic:!!(groqKey||process.env.BENNY_VOSK_MODEL)});
 if(path==='/api/settings'){
 let nextGroqKey=groqKey,nextGroqModel=groqModel,nextGroqSttModel=groqSttModel;
 if('key'in b||'model'in b){
  const keyInput=typeof b.key==='string'?b.key.trim():'';
  if(typeof b.key!=='string'||keyInput.length>500||/\s/.test(keyInput))throw Error('Invalid API key');
  if(typeof b.model!=='string'||!groqModelOk(b.model))throw Error('Invalid Groq model name');
  nextGroqKey=b.removeKey?'':keyInput||groqKey;nextGroqModel=b.model;
 }
 if('groqSttModel'in b){if(typeof b.groqSttModel!=='string'||!groqModelOk(b.groqSttModel))throw Error('Invalid Groq speech-to-text model name');nextGroqSttModel=b.groqSttModel;}
 let nextProvider=ttsProvider,nextVoice=googleTtsVoice,nextGoogleKey=googleTtsKey,nextGroqVoice=groqTtsVoice,nextGroqTtsModel=groqTtsModel;
 if('ttsProvider'in b){if(!['groq','piper','google','browser'].includes(b.ttsProvider))throw Error('Invalid voice provider');nextProvider=b.ttsProvider;}
 if('googleTtsKey'in b){const keyInput=typeof b.googleTtsKey==='string'?b.googleTtsKey.trim():'';if(typeof b.googleTtsKey!=='string'||keyInput.length>500||/\s/.test(keyInput))throw Error('Invalid Google TTS key');nextGoogleKey=b.removeTtsKey?'':keyInput||googleTtsKey;}
 if('googleTtsVoice'in b){if(typeof b.googleTtsVoice!=='string'||! /^[a-zA-Z0-9._-]{1,100}$/.test(b.googleTtsVoice))throw Error('Invalid Google voice name');nextVoice=b.googleTtsVoice;}
 if('groqTtsVoice'in b){if(typeof b.groqTtsVoice!=='string'||! /^[a-zA-Z0-9._-]{1,100}$/.test(b.groqTtsVoice))throw Error('Invalid Groq voice name');nextGroqVoice=b.groqTtsVoice;}
 if('groqTtsModel'in b){if(typeof b.groqTtsModel!=='string'||!groqModelOk(b.groqTtsModel))throw Error('Invalid Groq TTS model name');nextGroqTtsModel=b.groqTtsModel;}
 try{await writeFile(settingsPath,JSON.stringify({groqKey:nextGroqKey,groqModel:nextGroqModel,groqSttModel:nextGroqSttModel,ttsProvider:nextProvider,groqTtsModel:nextGroqTtsModel,groqTtsVoice:nextGroqVoice,googleTtsKey:nextGoogleKey,googleTtsVoice:nextVoice},null,2),{mode:0o600});}catch{throw Error('Could not save local settings. Check folder permissions.');}
 groqKey=nextGroqKey;groqModel=nextGroqModel;groqSttModel=nextGroqSttModel;ttsProvider=nextProvider;groqTtsModel=nextGroqTtsModel;groqTtsVoice=nextGroqVoice;googleTtsKey=nextGoogleKey;googleTtsVoice=nextVoice;
 return json(res,publicSettings());
 }
 const s=session(b.session);
 if(path==='/api/reset'){s.history=[{role:'assistant',content:greeting}];s.spoken.clear();return json(res,issue(s,greeting,'greeting'));}
    if(path==='/api/tts'){const text=s.spoken.get(b.id);if(!text)throw Error('Reply expired');const active=ttsStatus().voice;
     if(active==='groq'){
      if(Date.now()<groqTtsBlockedUntil){const wav=await piperFallback(text);if(wav){res.setHeader('X-Benny-Voice','piper');res.setHeader('Content-Type','audio/wav');return res.end(wav);}}
      try{const {audio,contentType}=await groqSpeak({key:groqKey,text,voice:groqTtsVoice,model:groqTtsModel});res.setHeader('Content-Type',contentType);return res.end(audio);}
      catch(e){
       if(/429|quota|rate limit/i.test(e.message))groqTtsBlockedUntil=Date.now()+60000;
       const wav=await piperFallback(text);
       if(wav){res.setHeader('X-Benny-Voice','piper');res.setHeader('Content-Type','audio/wav');return res.end(wav);}
       return json(res,{error:groqTtsError(e)},502);
      }
     }
     if(active==='piper'){const wav=await voiceClient.speak(text);res.setHeader('Content-Type','audio/wav');return res.end(wav);}
     if(active==='google'){try{const {audio,contentType}=await googleSpeak({key:googleTtsKey,text,voice:googleTtsVoice});res.setHeader('Content-Type',contentType);return res.end(audio);}catch(e){return json(res,{error:googleTtsError(e)},502);}}
     throw Error('No speech voice is configured. Choose Groq, Piper or Google Neural2 in Voice settings.');}
 if(path==='/api/transcribe'){
  if(typeof b.audio!=='string'||b.audio.length>1800000)throw Error('Recording too long');
  if(groqKey){try{return json(res,{text:await groqTranscribe({key:groqKey,audio:Buffer.from(b.audio,'base64'),model:groqSttModel})});}catch(e){return json(res,{error:groqSttError(e)},502);}}
  if(!process.env.BENNY_VOSK_MODEL)throw Error('Add a Groq API key in Groq settings, or set up Vosk first (README)');
  return json(res,{text:(await sttClient.request({audio:b.audio})).text});
 }
 if(path==='/api/motor'){
  if(!['talk','body','mouth'].includes(b.action))throw Error('Invalid motor action');
  try{await motorClient.request({action:b.action,on:!!b.on});}catch(e){return json(res,{error:e.message},503);}
  return json(res,{ok:true});
 }
 if(path==='/api/chat'){
 if(s.busy)return json(res,{error:'Benny is already thinking'},409);
 if(typeof b.text!=='string'||!b.text.trim()||b.text.length>500)throw Error('Use 1-500 characters');
 const text=b.text.trim();
 if(!s.history.length)s.history.push({role:'assistant',content:greeting});
 const messages=[{role:'system',content:prompt},...s.history.slice(-10),{role:'user',content:text}];
 s.busy=true;
 const stream=groqStream({key:groqKey,model:groqModel,messages});
 let probe;
 try{probe=await stream.next();}catch(e){s.busy=false;return json(res,{error:groqError(e)},502);}
 try{
  if(probe.done)return json(res,{error:'Groq returned no text.'},502);
  res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'});
  const write=o=>res.write(JSON.stringify(o)+'\n');
  const parts=[];let buffer='';let failure=null;
  const emit=t=>{parts.push(t);write(issue(s,t,'groq'));};
  const drain=final=>{for(;;){const part=takeSentence(buffer,final);if(!part)break;buffer=buffer.slice(part.len);emit(part.text);}};
  buffer+=probe.value;drain(false);
  try{for(let step=await stream.next();!step.done;step=await stream.next()){buffer+=step.value;drain(false);}drain(true);}
  catch(e){failure=e;}
  if(!parts.length)return res.end(JSON.stringify({error:failure?groqError(failure):'Groq returned no text.'})+'\n');
  const reply=parts.join(' ');
  s.history.push({role:'user',content:text},{role:'assistant',content:reply});s.history=s.history.slice(-10);
  write({text:reply,kind:'groq',done:true});
  if(failure)write({error:groqError(failure),done:true});
  return res.end();
 }finally{s.busy=false;}
 }
 return json(res,{error:'Not found'},404);
 }catch(e){json(res,{error:e.message||'Request failed'},400);}});
server.listen(port,'127.0.0.1',()=>console.log(`Benny is ready: http://127.0.0.1:${port}\nKeep this window open. Ctrl+C stops Benny. No transcripts are saved.`));
function shutdown(){voiceClient.stop();sttClient.stop();motorClient.stop();server.close();process.exit(0);}process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
