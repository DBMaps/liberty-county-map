import {live} from '../../stage4f/package/contract.mjs';
const oauth='https://www.arcgis.com/sharing/rest/oauth2/token';
const tiles='https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/labels/static/tile/';
// TLS verification stays with the host's normal HTTPS client. No redirects or arbitrary egress.
export function pinnedTransport({fetchImpl,allow,isEnabled=()=>false}={}){
 if(typeof fetchImpl!=='function'||typeof allow!=='function')throw Error('transport_configuration');
 return async(url,init)=>{
  live(init?.signal);if(isEnabled()!==true||!init?.signal||!allow(url,init)||init.redirect!=='error')throw Error('transport_unavailable');
  const headers=new Headers(init.headers);if(headers.has('referer'))throw Error('transport_unavailable');
  const response=await fetchImpl(url,{...init,headers,redirect:'error'});live(init.signal);
  if(isEnabled()!==true||response.redirected||(response.url&&response.url!==url))throw Error('transport_unavailable');
  return response;
 };
}
export const authorityTransport=(fetchImpl,endpoint,isEnabled)=>pinnedTransport({fetchImpl,isEnabled,allow:(u,i)=>u===endpoint&&i.method==='POST'});
export function appleTransport(fetchImpl,endpoint,isEnabled){
 const transport=pinnedTransport({fetchImpl,isEnabled,allow:(u,i)=>u===endpoint&&i.method==='POST'});
 // The existing Apple Node adapter requests manual redirect handling. Enforce
 // the stricter no-follow policy at this boundary without changing that adapter.
 return (url,init)=>{if(!['manual','error'].includes(init?.redirect))throw Error('transport_unavailable');return transport(url,{...init,redirect:'error'});};
}
export const esriTransport=(fetchImpl,isEnabled)=>pinnedTransport({fetchImpl,isEnabled,allow:(u,i)=>
 (u===oauth&&i.method==='POST')||(typeof u==='string'&&u.startsWith(tiles)&&/^\d{1,2}\/\d{1,7}\/\d{1,7}$/.test(u.slice(tiles.length))&&i.method==='GET')});
