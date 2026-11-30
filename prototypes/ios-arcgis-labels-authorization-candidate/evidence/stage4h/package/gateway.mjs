import {createAuthorityClient} from '../../stage4f/package/client.mjs';
import {contract as c} from '../../stage4f/package/contract.mjs';
import {databaseState} from '../../../reference/prototypes/ios-arcgis-labels-gateway-deploy/supabase/functions/gridly-labels/runtime.mjs';
import {restrictedCall} from './database.mjs';
import {authorityTransport,esriTransport} from './transports.mjs';
import {createFirstPartyEdge} from './first-party-edge.mjs';

export function integratedGateway({config,connect,fetchImpl,requestKey,responseKey,isEnabled=()=>false,now=Date.now}={}){
 try{
  if(!config||typeof connect!=='function'||typeof fetchImpl!=='function')throw Error();
  const enabled=()=>config.enabled===true&&isEnabled()===true;
  const call=restrictedCall(connect,'label_pilot_runtime');
  const state=databaseState((text,values)=>{
   // The certified query port supplies serialized lease JSON. Postgres.js
   // serializes jsonb parameters itself: pass the object exactly once.
   const bound=text==='select label_pilot.admit($1,$2,$3,$4) as result'?[JSON.parse(values[0]),...values.slice(1)]:values;
   return call(text,bound);
  });
  const replay={claim:async({namespace,id,expiresAt,signal})=>namespace==='labels-response'&&
   (await call('select label_pilot.claim_response($1,$2) as result',[id,expiresAt],signal)).rows[0]?.result===true};
  const client=createAuthorityClient({...config,requestKey,responseKey,replay,now,
   transport:authorityTransport(fetchImpl,config.authorityOrigin+c.path,enabled)});
  const handler=createFirstPartyEdge({config,state,client,now,transport:esriTransport(fetchImpl,()=>enabled()&&config.provider?.GRIDLY_LABELS_ESRI_ENABLED==='true')});
  return request=>enabled()?handler(request):Promise.resolve(Response.json({code:'temporarily_unavailable'},{status:503,headers:{'cache-control':'no-store'}}));
 }catch{return async()=>Response.json({code:'temporarily_unavailable'},{status:503,headers:{'cache-control':'no-store'}});}
}
