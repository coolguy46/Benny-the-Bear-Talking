const descriptions={400:'Check the key and voice name.',401:'API key rejected.',403:'Text-to-Speech access denied. Enable the API and billing for this key.',404:'Voice or Text-to-Speech API not found.',429:'Quota or rate limit reached.',500:'Google had a temporary problem.',502:'Google is temporarily unavailable.',503:'Google is temporarily busy.',504:'Google did not respond.'};
export function defaultLanguage(voice){const match=/^([a-z]{2}-[A-Z]{2})/.exec(voice||'');return match?match[1]:'en-US';}
export function googleTtsError(e){return e?.name==='TimeoutError'?'Google text-to-speech timed out. Please retry.':e?.message?.startsWith('Google')?e.message:'Google text-to-speech failed. Please retry.';}
export async function googleSpeak({key,text,voice='en-US-Neural2-F',languageCode,fetchImpl=fetch,timeout=30000}){
 if(!key)throw Error('Add a Google Text-to-Speech API key in Voice settings.');
 if(typeof text!=='string'||!text.trim())throw Error('Nothing to speak.');
 const language=languageCode||defaultLanguage(voice);
 const url='https://texttospeech.googleapis.com/v1/text:synthesize?key='+encodeURIComponent(key);
 let response;
 try{response=await fetchImpl(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input:{text},voice:{languageCode:language,name:voice},audioConfig:{audioEncoding:'MP3',speakingRate:1.0,pitch:0.0}}),signal:AbortSignal.timeout(timeout)});}
 catch(e){throw Error(e?.name==='TimeoutError'?'Google text-to-speech timed out. Please retry.':'Google text-to-speech connection failed. Please retry.');}
 if(!response.ok)throw Error(`Google text-to-speech ${response.status}: ${descriptions[response.status]||'Service unavailable. Try again later.'}`);
 const data=await response.json().catch(()=>null);
 if(!data?.audioContent)throw Error('Google text-to-speech returned no audio.');
 return {audio:Buffer.from(data.audioContent,'base64'),contentType:'audio/mpeg'};
}
