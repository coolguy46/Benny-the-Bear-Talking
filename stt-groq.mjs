const descriptions={400:'Check the key, model and audio file.',401:'API key rejected.',403:'Groq speech-to-text access denied. Check the key and project permissions.',404:'Groq speech-to-text model not found.',413:'Recording too large.',429:'Quota or rate limit reached.',500:'Groq had a temporary problem.',502:'Groq is temporarily unavailable.',503:'Groq is temporarily busy.',504:'Groq did not respond.'};
const modelPattern=/^(?!.*\.\.)[a-zA-Z0-9._-]{1,80}(?:\/[a-zA-Z0-9._-]{1,80})?$/;
export function groqSttError(e){return e?.name==='TimeoutError'?'Groq speech-to-text timed out. Please retry.':e?.message?.startsWith('Groq')?e.message:'Groq speech-to-text failed. Please retry.';}
export async function groqTranscribe({key,audio,model='whisper-large-v3-turbo',language='en',fetchImpl=fetch,timeout=30000}){
 if(!key)throw Error('Add a Groq API key in Groq settings.');
 if(!(audio instanceof Uint8Array)||!audio.length)throw Error('Nothing to transcribe.');
 if(!modelPattern.test(model))throw Error('Invalid Groq speech-to-text model name.');
 const form=new FormData();
 form.append('model',model);
 form.append('response_format','json');
 if(language)form.append('language',language);
 form.append('temperature','0');
 form.append('file',new Blob([audio],{type:'audio/wav'}),'audio.wav');
 let response;
 try{response=await fetchImpl('https://api.groq.com/openai/v1/audio/transcriptions',{method:'POST',headers:{Authorization:`Bearer ${key}`},body:form,signal:AbortSignal.timeout(timeout)});}
 catch(e){throw Error(e?.name==='TimeoutError'?'Groq speech-to-text timed out. Please retry.':'Groq speech-to-text connection failed. Please retry.');}
 if(!response.ok)throw Error(`Groq speech-to-text ${response.status}: ${descriptions[response.status]||'Service unavailable. Try again later.'}`);
 const data=await response.json().catch(()=>null);
 if(typeof data?.text!=='string')throw Error('Groq speech-to-text returned no text.');
 return data.text.trim();
}
