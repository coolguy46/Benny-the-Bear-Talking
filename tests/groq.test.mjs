import test from 'node:test';
import assert from 'node:assert/strict';
import {groqReply,groqStream,groqError} from '../groq.mjs';
const messages=[{role:'system',content:'Benny rules'},{role:'user',content:'Hello'},{role:'assistant',content:'Hi'},{role:'user',content:'Space?'}];
test('Groq maps history and sends key in header, not URL',async()=>{
 const text=await groqReply({key:'test-secret',model:'openai/gpt-oss-20b',messages,fetchImpl:async(url,options)=>{
  assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');
  assert.ok(!url.includes('test-secret'));
  assert.equal(options.headers.Authorization,'Bearer test-secret');
  const b=JSON.parse(options.body);
  assert.equal(b.model,'openai/gpt-oss-20b');
  assert.deepEqual(b.messages,messages);
  assert.equal(b.stream,false);
  assert.equal(b.reasoning_effort,'low');
  assert.equal(b.include_reasoning,false);
  return Response.json({choices:[{finish_reason:'stop',message:{content:'Space is amazing!',reasoning:'hidden'}}]});
 }});
 assert.equal(text,'Space is amazing!');
});
test('Groq rejects incomplete and empty responses',async()=>{
 for(const data of [{choices:[{finish_reason:'content_filter',message:{content:''}}]},{choices:[{finish_reason:'stop',message:{content:'   '}}]},{choices:[]}]){
  await assert.rejects(groqReply({key:'test',model:'openai/gpt-oss-20b',messages,fetchImpl:async()=>Response.json(data)}),/Groq/);
 }
});
test('Groq handles missing key and quota without exposing provider body',async()=>{
 await assert.rejects(groqReply({key:'',model:'openai/gpt-oss-20b',messages}),/Add a Groq/);
 await assert.rejects(groqReply({key:'test',model:'openai/gpt-oss-20b',messages,fetchImpl:async()=>new Response('{}',{status:429,text:async()=>{throw Error('must not read body');}})}),/Quota or rate limit/);
 await assert.rejects(groqReply({key:'test',model:'../bad',messages}),/Invalid Groq model/);
});
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('settings persist server-side, never expose the key, and can remove it',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'benny-test-'));const file=join(dir,'settings.json');
 const child=spawn(process.execPath,['server.mjs'],{cwd:new URL('..',import.meta.url),env:{...process.env,PORT:'18788',BENNY_SETTINGS_FILE:file,GROQ_API_KEY:'',GROQ_MODEL:'',GROQ_STT_MODEL:'',BENNY_TTS:'',GROQ_TTS_MODEL:'',GROQ_TTS_VOICE:''}});
 t.after(async()=>{child.kill();await new Promise(r=>child.once('close',r));await rm(dir,{recursive:true,force:true});});
 await new Promise((r,j)=>{child.once('error',j);child.stdout.once('data',r);});
 const html=await(await fetch('http://127.0.0.1:18788')).text();const token=html.match(/name="benny-token" content="([a-f0-9]+)"/)[1];
 const post=async(route,b)=>fetch('http://127.0.0.1:18788/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Benny-Token':token},body:JSON.stringify(b)});
 const response=await post('settings',{key:'fake-test-secret',model:'openai/gpt-oss-20b',groqSttModel:'whisper-large-v3-turbo'});const saved=await response.text();assert.ok(!saved.includes('fake-test-secret'));assert.equal(JSON.parse(saved).groqConfigured,true);
 assert.equal(JSON.parse(await readFile(file,'utf8')).groqKey,'fake-test-secret');
 assert.equal((await fetch('http://127.0.0.1:18788/.benny-settings.json')).status,403);
 assert.equal((await post('settings',{key:'',model:'../invalid'})).status,400);
 assert.equal((await post('settings',{key:'k',model:'openai/gpt-oss-20b',groqSttModel:'../bad'})).status,400);
 const removed=await(await post('settings',{key:'',model:'openai/gpt-oss-20b',removeKey:true})).json();assert.equal(removed.groqConfigured,false);
});
test('transient Groq failure is retried with backoff and identical request',async()=>{
 let calls=0;const waits=[],requests=[];
 const text=await groqReply({key:'test',model:'openai/gpt-oss-20b',messages,sleepImpl:async ms=>waits.push(ms),fetchImpl:async(url,opts)=>{calls++;requests.push(opts.body);return calls<3?new Response('{}',{status:503}):Response.json({choices:[{finish_reason:'stop',message:{content:'Hello buddy!'}}]});}});
 assert.equal(text,'Hello buddy!');assert.equal(calls,3);assert.equal(waits.length,2);assert.ok(waits[0]>=1000&&waits[1]>=2000);assert.equal(new Set(requests).size,1);
});
test('persistent overload stops after three calls; auth and quota errors are not retried',async()=>{
 for(const status of [503,403,429]){let calls=0;await assert.rejects(groqReply({key:'test',model:'openai/gpt-4o-mini',messages,sleepImpl:async()=>{},fetchImpl:async()=>{calls++;return new Response('{}',{status});}}));assert.equal(calls,status===503?3:1);}
});
test('temporary connection errors recover; incomplete replies are not retried',async()=>{
 let calls=0;await groqReply({key:'test',model:'openai/gpt-oss-20b',messages,sleepImpl:async()=>{},fetchImpl:async()=>{if(++calls===1)throw new TypeError('fetch failed');return Response.json({choices:[{finish_reason:'stop',message:{content:'Hello!'}}]});}});assert.equal(calls,2);
 calls=0;await assert.rejects(groqReply({key:'test',model:'openai/gpt-oss-20b',messages,sleepImpl:async()=>{},fetchImpl:async()=>{calls++;return Response.json({choices:[{finish_reason:'content_filter',message:{content:''}}]});}}));assert.equal(calls,1);
});
function streamBody(sse){return new ReadableStream({start(controller){const encoder=new TextEncoder();for(const chunk of sse)controller.enqueue(encoder.encode(chunk));controller.close();}});}
const line=event=>'data: '+JSON.stringify(event)+'\n\n';
test('Groq streaming parses SSE deltas, ignores reasoning and finishes on stop',async()=>{
 const events=[{choices:[{delta:{reasoning:'hmm'}}]},{choices:[{delta:{content:'Bear-y '}}]},{choices:[{delta:{content:'awesome!'}}]},{choices:[{delta:{},finish_reason:'stop'}]}];
 const parts=[];for await(const text of groqStream({key:'test',model:'openai/gpt-oss-20b',messages,fetchImpl:async(url,options)=>{const b=JSON.parse(options.body);assert.equal(b.stream,true);return new Response(streamBody([line(events[0]),line(events[1]),line(events[2]),line(events[3]),'data: [DONE]\n\n']),{headers:{'content-type':'text/event-stream'}});}}))parts.push(text);
 assert.deepEqual(parts,['Bear-y ','awesome!']);
});
test('Groq streaming rejects incomplete and empty results without retry',async()=>{
 const drain=stream=>(async()=>{for await(const t of stream)void t;})();
 let calls=0;
 await assert.rejects(()=>drain(groqStream({key:'test',model:'openai/gpt-oss-20b',messages,sleepImpl:async()=>{},fetchImpl:async()=>{calls+=1;return new Response(streamBody([line({choices:[{delta:{},finish_reason:'content_filter'}]})]),{headers:{'content-type':'text/event-stream'}});}})),/did not complete/);
 assert.equal(calls,1);
 await assert.rejects(()=>drain(groqStream({key:'test',model:'openai/gpt-oss-20b',messages,fetchImpl:async()=>new Response(streamBody([line({choices:[{delta:{},finish_reason:'stop'}]})]),{headers:{'content-type':'text/event-stream'}})})),/returned no text/);
});
test('temporary stream connection errors recover before any text is emitted',async()=>{
 let calls=0;const parts=[];for await(const text of groqStream({key:'test',model:'openai/gpt-oss-20b',messages,sleepImpl:async()=>{},fetchImpl:async()=>{calls++;if(calls<2)throw new TypeError('fetch failed');return new Response(streamBody([line({choices:[{delta:{content:'Hi buddy!'}}]}),line({choices:[{delta:{},finish_reason:'stop'}]})]),{headers:{'content-type':'text/event-stream'}});}}))parts.push(text);
 assert.equal(calls,2);assert.deepEqual(parts,['Hi buddy!']);
 calls=0;await assert.rejects(async()=>{for await(const t of groqStream({key:'test',model:'openai/gpt-oss-20b',messages,sleepImpl:async()=>{},fetchImpl:async()=>{calls++;return new Response('{}',{status:503});}}))void t;},/503/);assert.equal(calls,3);
 calls=0;await assert.rejects(async()=>{for await(const t of groqStream({key:'test',model:'openai/gpt-oss-20b',messages,sleepImpl:async()=>{},fetchImpl:async()=>{calls++;return new Response('{}',{status:429});}}))void t;},/429/);assert.equal(calls,1);
});
test('Groq error messages stay short and do not leak raw exceptions',()=>{
 const timeout=Error('timed out');timeout.name='TimeoutError';
 assert.match(groqError(timeout),/timed out/);
 assert.equal(groqError(Error('Groq 429: Quota or rate limit reached.')),'Groq 429: Quota or rate limit reached.');
 assert.equal(groqError(Error('secret provider body')),'Groq connection failed. Please retry.');
});
