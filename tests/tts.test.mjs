import test from 'node:test';
import assert from 'node:assert/strict';
import {googleSpeak,defaultLanguage} from '../tts-google.mjs';

test('Google Neural2 request carries key in query, voice and MP3 config',async()=>{
 const audio=Buffer.from('fake-mp3');
 let seen;
 const result=await googleSpeak({key:'test-key',text:'Hello buddy',voice:'en-US-Neural2-F',fetchImpl:async(url,options)=>{
  seen={url,options};
  return Response.json({audioContent:audio.toString('base64')});
 }});
 assert.ok(seen.url.startsWith('https://texttospeech.googleapis.com/v1/text:synthesize?key=test-key'));
 const body=JSON.parse(seen.options.body);
 assert.equal(body.input.text,'Hello buddy');
 assert.equal(body.voice.name,'en-US-Neural2-F');
 assert.equal(body.voice.languageCode,'en-US');
 assert.equal(body.audioConfig.audioEncoding,'MP3');
 assert.deepEqual(result.audio,audio);
 assert.equal(result.contentType,'audio/mpeg');
});

test('Google text-to-speech needs a key and maps errors without reading the body',async()=>{
 await assert.rejects(googleSpeak({text:'hi',fetchImpl:async()=>{throw Error('should not call');}}),/Add a Google/);
 for(const [status,pattern] of [[403,/access denied/i],[429,/Quota/i],[500,/temporary/i]]){
  await assert.rejects(googleSpeak({key:'k',text:'hi',fetchImpl:async()=>new Response('{}',{status,text:async()=>{throw Error('body must not be read');}})}),pattern);
 }
 for(const data of [{}, {audioContent:''}]){
  await assert.rejects(googleSpeak({key:'k',text:'hi',fetchImpl:async()=>Response.json(data)}),/no audio/);
 }
});

test('voice name supplies the language code',()=>{
 assert.equal(defaultLanguage('en-GB-Neural2-A'),'en-GB');
 assert.equal(defaultLanguage('de-DE-Standard-A'),'de-DE');
 assert.equal(defaultLanguage(''),'en-US');
});
