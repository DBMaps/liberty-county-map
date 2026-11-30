import postgres from 'postgres';
import {readFileSync} from 'node:fs';
import {deploymentConfiguration} from './configuration.mjs';
import {connectionPort} from './database.mjs';
import {integratedAuthority} from './authority.mjs';
import {integratedGateway} from './gateway.mjs';
import {lambdaHandler} from './lambda.mjs';
import {contract} from '../../stage4f/package/contract.mjs';
import {tilePath} from '../../../gateway/tile-wire.mjs';

const closed=()=>({statusCode:503,headers:{'content-type':'application/json','cache-control':'no-store'},body:'{"code":"temporarily_unavailable"}'});
async function make(kind){
 try{
  const approval=JSON.parse(readFileSync(new URL('../deployment/approval.json',import.meta.url)));
  const sourceIdentity=JSON.parse(readFileSync(new URL('../deployment/source-identity.json',import.meta.url)));
  const options=await deploymentConfiguration({get:name=>process.env[name],approval,sourceIdentity,kind});
  if (kind === 'gateway') {
    let credentials;
    options.config.provider.loadCredentials = async (signal, allowed) => {
      signal.throwIfAborted();
      const {createCredentialLoader} = await import('./ssm-credentials.mjs');
      if (!await allowed()) throw Error('credential_unavailable');
      signal.throwIfAborted();
      credentials ??= createCredentialLoader();
      return credentials(signal);
    };
  }
  const connect=connectionPort({postgres,database:options.database,maxConnections:2});
  const handler=(kind==='authority'?integratedAuthority:integratedGateway)({...options,connect,fetchImpl:fetch});
  return lambdaHandler({handler,origin:kind==='authority'?options.config.authorityOrigin:options.config.origin,
   paths:kind==='authority'?[contract.path]:['/functions/v1/gridly-labels/v1/labels/challenge','/functions/v1/gridly-labels/v1/labels/lease','/functions/v1/gridly-labels'+tilePath],enabled:options.isEnabled});
 }catch{return closed;}
}
let authority,gateway;
export async function authorityHandler(event){authority??=make('authority');return (await authority)(event);}
export async function gatewayHandler(event){gateway??=make('gateway');return (await gateway)(event);}
