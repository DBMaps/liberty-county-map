// Exact Lambda Function URL adapter. It never logs events, headers, paths or evidence.
export function lambdaHandler({handler,origin,paths,now=Date.now,enabled=()=>false}={}){
 return async event=>{
  const unavailable=()=>({statusCode:503,headers:{'content-type':'application/json','cache-control':'no-store'},body:'{"code":"temporarily_unavailable"}'});
  try{
   if(enabled()!==true||typeof handler!=='function')return unavailable();
   if(event?.requestContext?.http?.method!=='POST'||event.rawQueryString||!paths.includes(event.rawPath)||typeof event.body!=='string'||event.body.length>72*1024)return unavailable();
   let body=event.body;if(event.isBase64Encoded){const b=Buffer.from(body,'base64');if(b.toString('base64')!==body)return unavailable();body=b.toString('utf8');}
   if(Buffer.byteLength(body)>52*1024)return unavailable();
   const request=new Request(origin+event.rawPath,{method:'POST',headers:event.headers,body,signal:AbortSignal.timeout(6000)});
   const response=await handler(request);if(enabled()!==true)return unavailable();
   const image=response.headers.get('content-type')==='image/png',bytes=Buffer.from(await response.arrayBuffer());
   if(bytes.length>(image?524288:4096))return unavailable();
   return {statusCode:response.status,headers:Object.fromEntries(response.headers),body:image?bytes.toString('base64'):bytes.toString('utf8'),isBase64Encoded:image};
  }catch{return unavailable();}
 };
}
