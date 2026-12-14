import test from 'node:test';
import assert from 'node:assert/strict';
import {groqTranscribe,groqSttError} from '../stt-groq.mjs';
test('Groq Whisper sends multipart audio, model and language with key in header',async()=>{
 let seen;
 const text=await groqTranscribe({key:'test-key',audio:Buffer.from('RIFFfake'),model:'whisper-large-v3-turbo',fetchImpl:async(url,options)=>{
  seen={url,options};
  return Response.json({text:' hello bear '});
 }});
 assert.equal(seen.url,'https://api.groq.com/openai/v1/audio/transcriptions');
 assert.ok(!seen.url.includes('test-key'));
 assert.equal(seen.options.method,'POST');
 assert.equal(seen.options.headers.Authorization,'Bearer test-key');
 assert.equal(seen.options.body.get('model'),'whisper-large-v3-turbo');
 assert.equal(seen.options.body.get('response_format'),'json');
 assert.equal(seen.options.body.get('language'),'en');
 assert.equal(seen.options.body.get('temperature'),'0');
 const file=seen.options.body.get('file');
 assert.equal(file.name,'audio.wav');
 assert.equal(file.type,'audio/wav');
 assert.equal(text,'hello bear');
});
test('Groq Whisper validates inputs and maps errors without reading the body',async()=>{
 const fail=async()=>{throw Error('should not call');};
 await assert.rejects(groqTranscribe({audio:Buffer.from('x'),fetchImpl:fail}),/Add a Groq/);
 await assert.rejects(groqTranscribe({key:'k',audio:Buffer.alloc(0),fetchImpl:fail}),/Nothing to transcribe/);
 await assert.rejects(groqTranscribe({key:'k',audio:Buffer.from('x'),model:'../bad',fetchImpl:fail}),/Invalid Groq speech-to-text model/);
 for(const [status,pattern] of [[401,/rejected/i],[403,/access denied/i],[404,/not found/i],[429,/Quota/i],[500,/temporary/i],[503,/busy/i]]){
  await assert.rejects(groqTranscribe({key:'k',audio:Buffer.from('x'),fetchImpl:async()=>new Response('{}',{status,text:async()=>{throw Error('body must not be read');}})}),pattern);
 }
 await assert.rejects(groqTranscribe({key:'k',audio:Buffer.from('x'),fetchImpl:async()=>Response.json({})}),/no text/);
 await assert.rejects(groqTranscribe({key:'k',audio:Buffer.from('x'),fetchImpl:async()=>{const e=Error('timed out');e.name='TimeoutError';throw e;}}),/timed out/i);
 await assert.rejects(groqTranscribe({key:'k',audio:Buffer.from('x'),fetchImpl:async()=>{throw new TypeError('fetch failed');}}),/connection failed/i);
 assert.match(groqSttError(Error('Groq speech-to-text 429: Quota or rate limit reached.')),/Quota/);
 assert.match(groqSttError(Error('boom')),/Groq speech-to-text failed/);
});
