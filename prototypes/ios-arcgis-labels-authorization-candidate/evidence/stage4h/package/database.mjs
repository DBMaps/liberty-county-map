import {until,live} from '../../stage4f/package/contract.mjs';

// One owned connection per operation; never return uncertain transactions to a pool.
// Production startup supplies validated TLS/DSN options. No environment fallback here.
export function connectionPort({postgres,database,maxConnections=2}={}){
 if(typeof postgres!=='function'||!database||!Number.isInteger(maxConnections)||maxConnections<1||maxConnections>2)throw Error('database_configuration');
 let active=0;const waiters=[];
 const release=()=>{active--;waiters.shift()?.();};
 const acquire=async signal=>{
  live(signal);if(active<maxConnections){active++;return;}
  if(waiters.length>=2)throw Error('database_capacity');
  await new Promise((done,reject)=>{
   const cancel=()=>{const i=waiters.indexOf(ready);if(i>=0)waiters.splice(i,1);reject(Error('database_capacity'));};
   const ready=()=>{signal.removeEventListener('abort',cancel);if(signal.aborted){reject(Error('database_capacity'));waiters.shift()?.();return;}active++;done();};
   waiters.push(ready);signal.addEventListener('abort',cancel,{once:true});
  });
 };
 return async({signal=AbortSignal.timeout(3000)}={})=>{
  await acquire(signal);
  let sql,closed=false;
  const destroy=()=>{if(closed)return;closed=true;signal?.removeEventListener('abort',destroy);if(sql)void sql.end({timeout:0}).catch(()=>{}).finally(release);else release();};
  try{
   live(signal);sql=postgres(database.url,{...database.options,max:1,prepare:false,connect_timeout:2,idle_timeout:1,max_lifetime:30,
    connection:{statement_timeout:2000,lock_timeout:750},onnotice:()=>{},debug:false});
   signal?.addEventListener('abort',destroy,{once:true});live(signal);
   return Object.freeze({destroy,async query(text,values=[],{signal:caller=signal}={}){
    live(caller);if(closed)throw Error('database_unavailable');
    try{const work=Promise.resolve(sql.unsafe(text,values));const rows=caller?await until(work,caller):await work;live(caller);return {rows};}
    catch{destroy();throw Error('database_unavailable');}
   }});
  }catch{destroy();throw Error('database_unavailable');}
 };
}

export function restrictedCall(connect,role){
 if(!['labels_auth_verifier','label_pilot_runtime'].includes(role))throw Error('database_role');
 return async(text,values=[],caller)=>{
  const signal=AbortSignal.any([AbortSignal.timeout(3000),...(caller?[caller]:[])]);let client;
  try{
   live(signal);client=await connect({signal});await client.query('BEGIN',[],{signal});
   await client.query("SET LOCAL statement_timeout='2000ms'; SET LOCAL lock_timeout='750ms'; SET LOCAL ROLE "+role,[],{signal});
   const result=await client.query(text,values,{signal});live(signal);await client.query('COMMIT',[],{signal});live(signal);return result;
  }catch{throw Error('database_unavailable');}finally{client?.destroy();}
 };
}
