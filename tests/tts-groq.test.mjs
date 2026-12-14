import test from 'node:test';
import assert from 'node:assert/strict';
import {groqSpeak,groqTtsError,splitSpeech} from '../tts-groq.mjs';
function wav(pcm,rate=24000){
 const header=Buffer.alloc(44);
 header.write('RIFF',0);header.writeUInt32LE(36+pcm.length,4);header.write('WAVE',8);header.write('fmt ',12);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);
 header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);
 header.writeUInt32LE(pcm.length,40);
 return Buffer.concat([header,pcm]);
}
test('Groq TTS sends the key in a header and requests WAV audio for the voice',async()=>{
 const audio=wav(Buffer.from([1,0,2,0,3,0]));
 let seen;
 const result=await groqSpeak({key:'test-key',text:'Hello buddy',voice:'troy',model:'canopylabs/orpheus-v1-english',fetchImpl:async(url,options)=>{
  seen={url,options};
  return new Response(audio);
 }});
 assert.equal(seen.url,'https://api.groq.com/openai/v1/audio/speech');
 assert.ok(!seen.url.includes('test-key'));
 assert.equal(seen.options.headers.Authorization,'Bearer test-key');
 const body=JSON.parse(seen.options.body);
 assert.equal(body.model,'canopylabs/orpheus-v1-english');
 assert.equal(body.input,'Hello buddy');
 assert.equal(body.voice,'troy');
 assert.equal(body.response_format,'wav');
 assert.equal(result.contentType,'audio/wav');
 assert.deepEqual(result.audio,audio);
});
test('Groq TTS splits text longer than the 200 character limit and joins the WAV data',async()=>{
 const text='word '.repeat(60).trim();
 const inputs=[];
 let calls=0;
 const result=await groqSpeak({key:'k',text,voice:'autumn',fetchImpl:async(url,options)=>{
  const body=JSON.parse(options.body);
  inputs.push(body.input);
  return new Response(wav(Buffer.from([++calls,0])));
 }});
 assert.ok(inputs.length>1);
 assert.ok(inputs.every(input=>input.length<=200));
 assert.equal(result.contentType,'audio/wav');
 assert.equal(result.audio.toString('ascii',0,4),'RIFF');
 assert.equal(result.audio.subarray(44).length,inputs.length*2);
 assert.deepEqual([...result.audio.subarray(44)],inputs.map((_,i)=>[i+1,0]).flat());
 assert.deepEqual(splitSpeech(''),[]);
});
test('Groq TTS validates its inputs before calling the API',async()=>{
 const fail=async()=>{throw Error('should not call');};
 await assert.rejects(groqSpeak({text:'hi',fetchImpl:fail}),/Add a Groq/);
 await assert.rejects(groqSpeak({key:'k',text:'   ',fetchImpl:fail}),/Nothing to speak/);
 await assert.rejects(groqSpeak({key:'k',text:'hi',model:'../bad',fetchImpl:fail}),/Invalid Groq TTS model/);
 await assert.rejects(groqSpeak({key:'k',text:'hi',voice:'bad voice',fetchImpl:fail}),/Invalid Groq voice/);
});
test('Groq TTS maps status errors without reading the body',async()=>{
 for(const [status,pattern] of [[400,/Check the key/i],[401,/rejected/i],[403,/access denied/i],[404,/not found/i],[429,/Quota/i],[500,/temporary/i],[503,/busy/i]]){
  await assert.rejects(groqSpeak({key:'k',text:'hi',fetchImpl:async()=>new Response('{}',{status,text:async()=>{throw Error('body must not be read');}})}),pattern);
 }
 await assert.rejects(groqSpeak({key:'k',text:'hi',fetchImpl:async()=>new Response('')}),/no audio/);
 await assert.rejects(groqSpeak({key:'k',text:'hi',fetchImpl:async()=>new Response('not a wav')}),/unsupported audio format/);
});
test('Groq TTS maps timeouts and connection failures to short errors',async()=>{
 await assert.rejects(groqSpeak({key:'k',text:'hi',fetchImpl:async()=>{const e=Error('timed out');e.name='TimeoutError';throw e;}}),/timed out/i);
 await assert.rejects(groqSpeak({key:'k',text:'hi',fetchImpl:async()=>{throw new TypeError('fetch failed');}}),/connection failed/i);
 assert.match(groqTtsError(Error('Groq text-to-speech 429: Quota or rate limit reached.')),/Quota/);
 assert.match(groqTtsError(Error('boom')),/Groq text-to-speech failed/);
});
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('Groq TTS is the default with a key and voice/model settings persist server-side',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'benny-tts-test-'));const file=join(dir,'settings.json');
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,PORT:'18789',BENNY_SETTINGS_FILE:file,BENNY_TTS:'',GROQ_TTS_MODEL:'',GROQ_TTS_VOICE:'',GROQ_MODEL:'',GROQ_STT_MODEL:'',GROQ_API_KEY:'fake-groq-key'}});
 t.after(async()=>{child.kill();await new Promise(r=>child.once('close',r));await rm(dir,{recursive:true,force:true});});
 await new Promise((r,j)=>{child.once('error',j);child.stdout.once('data',r);});
 const html=await(await fetch('http://127.0.0.1:18789')).text();const token=html.match(/name="benny-token" content="([a-f0-9]+)"/)[1];
 const post=async(route,b)=>fetch('http://127.0.0.1:18789/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Benny-Token':token},body:JSON.stringify(b)});
 const status=await(await post('status',{})).json();
 assert.equal(status.provider,'groq');
 assert.equal(status.voice,'groq');assert.equal(status.ttsProvider,'groq');assert.equal(status.groqTtsConfigured,true);
 assert.equal(status.groqModel,'openai/gpt-oss-20b');
 assert.equal(status.groqSttModel,'whisper-large-v3-turbo');
 assert.equal(status.groqTtsVoice,'autumn');assert.equal(status.groqTtsModel,'canopylabs/orpheus-v1-english');
 const saved=await(await post('settings',{ttsProvider:'piper',groqTtsVoice:'troy',groqTtsModel:'canopylabs/orpheus-v1-english'})).json();
 assert.equal(saved.ttsProvider,'piper');assert.equal(saved.groqTtsVoice,'troy');
 const onDisk=JSON.parse(await readFile(file,'utf8'));
 assert.equal(onDisk.ttsProvider,'piper');assert.equal(onDisk.groqTtsVoice,'troy');assert.equal(onDisk.groqTtsModel,'canopylabs/orpheus-v1-english');
 assert.equal((await post('settings',{groqTtsVoice:'bad voice'})).status,400);
});
