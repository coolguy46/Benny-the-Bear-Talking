const descriptions={400:'Check the key, model and voice name.',401:'API key rejected.',403:'Gemini text-to-speech access denied. Check the key and project permissions.',404:'Gemini text-to-speech model or voice not found.',429:'Quota or rate limit reached.',500:'Google had a temporary problem.',502:'Google is temporarily unavailable.',503:'Google is temporarily busy.',504:'Google did not respond.'};
export function geminiTtsError(e){return e?.name==='TimeoutError'?'Gemini text-to-speech timed out. Please retry.':e?.message?.startsWith('Gemini')?e.message:'Gemini text-to-speech failed. Please retry.';}
export function geminiTtsSampleRate(mimeType){const match=/rate=(\d+)/.exec(mimeType||'');return match?Number(match[1]):24000;}
export function wavFromPcm(pcm,rate=24000){
 const header=Buffer.alloc(44);
 header.write('RIFF',0);header.writeUInt32LE(36+pcm.length,4);header.write('WAVE',8);header.write('fmt ',12);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);
 header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);
 header.writeUInt32LE(pcm.length,40);
 return Buffer.concat([header,pcm]);
}
export async function geminiSpeak({key,text,voice='Kore',model='gemini-3.1-flash-tts-preview',fetchImpl=fetch,timeout=30000}){
 if(!key)throw Error('Add a Gemini API key in Gemini settings.');
 if(typeof text!=='string'||!text.trim())throw Error('Nothing to speak.');
 if(!/^[a-zA-Z0-9._-]+$/.test(model))throw Error('Invalid Gemini TTS model name.');
 if(typeof voice!=='string'||! /^[a-zA-Z0-9._-]{1,100}$/.test(voice))throw Error('Invalid Gemini voice name.');
 const url=`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
 let response;
 try{response=await fetchImpl(url,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},body:JSON.stringify({contents:[{role:'user',parts:[{text}]}],generationConfig:{responseModalities:['AUDIO'],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}}}}),signal:AbortSignal.timeout(timeout)});}
 catch(e){throw Error(e?.name==='TimeoutError'?'Gemini text-to-speech timed out. Please retry.':'Gemini text-to-speech connection failed. Please retry.');}
 if(!response.ok)throw Error(`Gemini text-to-speech ${response.status}: ${descriptions[response.status]||'Service unavailable. Try again later.'}`);
 const data=await response.json().catch(()=>null);
 const part=data?.candidates?.[0]?.content?.parts?.find(p=>p.inlineData?.data);
 if(!part)throw Error('Gemini text-to-speech returned no audio.');
 const rate=geminiTtsSampleRate(part.inlineData.mimeType);
 return {audio:wavFromPcm(Buffer.from(part.inlineData.data,'base64'),rate),contentType:'audio/wav'};
}
