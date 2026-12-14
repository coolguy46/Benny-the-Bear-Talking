const actualFetch=globalThis.fetch;
const sse=(obj)=>'data: '+JSON.stringify(obj)+'\n\n';
function streamResponse(events){
 return new Response(new ReadableStream({start(controller){
 const encoder=new TextEncoder();
 for(const event of events)controller.enqueue(encoder.encode(sse(event)));
 controller.enqueue(encoder.encode('data: [DONE]\n\n'));
 controller.close();}}),{headers:{'content-type':'text/event-stream'}});
}
globalThis.fetch=async(url,options)=>{
 const target=String(url);
 if(!target.startsWith('https://api.groq.com/'))return actualFetch(url,options);
 if(target.endsWith('/chat/completions')){
  const body=JSON.parse(options.body),text=body.messages.at(-1).content;
  if(text==='simulate quota')return new Response('{}',{status:429});
  if(text==='simulate blocked'){
   if(body.stream)return streamResponse([{choices:[{delta:{},finish_reason:'content_filter'}]}]);
   return Response.json({choices:[{message:{content:'blocked'},finish_reason:'content_filter'}]});
  }
  if(!body.messages[0].content.includes('PERSONALITY:'))throw Error('Missing original prompt');
  if(body.stream)return streamResponse([
   {choices:[{delta:{content:'Bear-y awesome!'}}]},
   {choices:[{delta:{content:' What do you enjoy about '+text+'?'}}]},
   {choices:[{delta:{},finish_reason:'stop'}]},
  ]);
  return Response.json({choices:[{message:{content:'Bear-y awesome! What do you enjoy about '+text+'?'},finish_reason:'stop'}]});
 }
 if(target.endsWith('/audio/transcriptions'))return Response.json({text:'hello'});
 return new Response('{}',{status:404});
};
