import test from 'node:test';
import assert from 'node:assert/strict';
import {geminiSpeak,geminiTtsError,geminiTtsSampleRate,wavFromPcm} from '../tts-gemini.mjs';

test('Gemini TTS sends the key in a header and requests audio for the voice',async()=>{
 const pcm=Buffer.from([1,0,2,0,3,0]);
 let seen;
 const result=await geminiSpeak({key:'test-key',text:'Hello buddy',voice:'Kore',model:'gemini-3.1-flash-tts-preview',fetchImpl:async(url,options)=>{
  seen={url,options};
  return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'audio/L16;rate=24000',data:pcm.toString('base64')}}]}}]});
 }});
 assert.equal(seen.url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-tts-preview:generateContent');
 assert.ok(!seen.url.includes('test-key'));
 assert.equal(seen.options.headers['x-goog-api-key'],'test-key');
 const body=JSON.parse(seen.options.body);
 assert.equal(body.contents[0].parts[0].text,'Hello buddy');
 assert.deepEqual(body.generationConfig.responseModalities,['AUDIO']);
 assert.equal(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,'Kore');
 assert.equal(result.contentType,'audio/wav');
 assert.equal(result.audio.toString('ascii',0,4),'RIFF');
 assert.equal(result.audio.readUInt32LE(4),36+pcm.length);
 assert.equal(result.audio.readUInt32LE(24),24000);
 assert.deepEqual(result.audio.subarray(44),pcm);
});

test('Gemini TTS reads the sample rate from the MIME type and defaults to 24000',()=>{
 assert.equal(geminiTtsSampleRate('audio/L16;rate=44100'),44100);
 assert.equal(geminiTtsSampleRate('audio/L16;codec=pcm;rate=16000'),16000);
 assert.equal(geminiTtsSampleRate('audio/L16'),24000);
 assert.equal(geminiTtsSampleRate(''),24000);
 const wav=wavFromPcm(Buffer.alloc(4),16000);
 assert.equal(wav.length,48);
 assert.equal(wav.readUInt32LE(24),16000);
 assert.equal(wav.readUInt32LE(28),32000);
});

test('Gemini TTS validates its inputs before calling the API',async()=>{
 const fail=async()=>{throw Error('should not call');};
 await assert.rejects(geminiSpeak({text:'hi',fetchImpl:fail}),/Add a Gemini/);
 await assert.rejects(geminiSpeak({key:'k',text:'   ',fetchImpl:fail}),/Nothing to speak/);
 await assert.rejects(geminiSpeak({key:'k',text:'hi',model:'../bad',fetchImpl:fail}),/Invalid Gemini TTS model/);
 await assert.rejects(geminiSpeak({key:'k',text:'hi',voice:'bad voice',fetchImpl:fail}),/Invalid Gemini voice/);
});

test('Gemini TTS maps status errors without reading the body',async()=>{
 for(const [status,pattern] of [[401,/rejected/i],[403,/access denied/i],[404,/not found/i],[429,/Quota/i],[500,/temporary/i],[503,/busy/i]]){
  await assert.rejects(geminiSpeak({key:'k',text:'hi',fetchImpl:async()=>new Response('{}',{status,text:async()=>{throw Error('body must not be read');}})}),pattern);
 }
 for(const data of [{},{candidates:[{content:{parts:[]}}]},{candidates:[{content:{parts:[{inlineData:{data:''}}]}}]}]){
  await assert.rejects(geminiSpeak({key:'k',text:'hi',fetchImpl:async()=>Response.json(data)}),/no audio/);
 }
});

test('Gemini TTS maps timeouts and connection failures to short errors',async()=>{
 await assert.rejects(geminiSpeak({key:'k',text:'hi',fetchImpl:async()=>{const e=Error('timed out');e.name='TimeoutError';throw e;}}),/timed out/i);
 await assert.rejects(geminiSpeak({key:'k',text:'hi',fetchImpl:async()=>{throw new TypeError('fetch failed');}}),/connection failed/i);
 assert.match(geminiTtsError(Error('Gemini text-to-speech 429: Quota or rate limit reached.')),/Quota/);
 assert.match(geminiTtsError(Error('boom')),/Gemini text-to-speech failed/);
});

import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('Gemini TTS is the default with a key and voice/model settings persist server-side',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'benny-tts-test-'));const file=join(dir,'settings.json');
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,PORT:'18789',BENNY_SETTINGS_FILE:file,BENNY_TTS:'',GEMINI_TTS_MODEL:'',GEMINI_TTS_VOICE:'',GEMINI_API_KEY:'fake-gemini-key'}});
 t.after(async()=>{child.kill();await new Promise(r=>child.once('close',r));await rm(dir,{recursive:true,force:true});});
 await new Promise((r,j)=>{child.once('error',j);child.stdout.once('data',r);});
 const html=await(await fetch('http://127.0.0.1:18789')).text();const token=html.match(/name="benny-token" content="([a-f0-9]+)"/)[1];
 const post=async(route,b)=>fetch('http://127.0.0.1:18789/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Benny-Token':token},body:JSON.stringify(b)});
 const status=await(await post('status',{})).json();
 assert.equal(status.voice,'gemini');assert.equal(status.ttsProvider,'gemini');assert.equal(status.geminiTtsConfigured,true);
 assert.equal(status.geminiTtsVoice,'Kore');assert.equal(status.geminiTtsModel,'gemini-3.1-flash-tts-preview');
 const saved=await(await post('settings',{ttsProvider:'piper',geminiTtsVoice:'Puck',geminiTtsModel:'gemini-3.1-flash-tts-preview'})).json();
 assert.equal(saved.ttsProvider,'piper');assert.equal(saved.geminiTtsVoice,'Puck');
 const onDisk=JSON.parse(await readFile(file,'utf8'));
 assert.equal(onDisk.ttsProvider,'piper');assert.equal(onDisk.geminiTtsVoice,'Puck');assert.equal(onDisk.geminiTtsModel,'gemini-3.1-flash-tts-preview');
 assert.equal((await post('settings',{geminiTtsVoice:'bad voice'})).status,400);
});
