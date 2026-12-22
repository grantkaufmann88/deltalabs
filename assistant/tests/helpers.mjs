import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createApplication } from '../src/server.mjs';
import { configFromEnv } from '../src/config.mjs';
import { uid,now,json } from '../src/store.mjs';
import { parseVtt,emailPayload,purchasePayload } from '../src/integrations.mjs';

export async function fixture(t,options={}) {
  const dir=await mkdtemp(join(tmpdir(),'deltalabs-test-'));
  const config=configFromEnv({NODE_ENV:'test',DATA_DIR:dir,APP_URL:'http://localhost:4874',TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),GRANT_EMAIL:'grant.kaufmann@getdeltalabs.com',MO_EMAIL:'mo.jihad@getdeltalabs.com',GOOGLE_CLIENT_ID:'test-client',GOOGLE_CLIENT_SECRET:'test-secret',OPENAI_API_KEY:'test-ai',OFFICE_BRIDGE_TOKEN:'test-bridge-token-00000000000000000000000000',...options.env});
  const calls=[];
  const fetcher=async(url,init={})=>{
    calls.push({url:String(url),...init});
    if(options.fetcher){const result=await options.fetcher(url,init,calls);if(result)return result;}
    if(String(url).endsWith('/v1/responses'))return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Checked the authorized context.'}]}]});
    if(String(url).includes('/v1/realtime/calls'))return new Response('v=0\r\ns=test-answer\r\n',{headers:{'Content-Type':'application/sdp'}});
    if(String(url).includes('gmail.googleapis.com'))return Response.json({id:'sent-test-message'});
    if(String(url).includes('freeBusy'))return Response.json({calendars:{primary:{busy:[]}}});
    if(String(url).includes('calendar'))return Response.json({id:'test-calendar-event',items:[]});
    return Response.json({});
  };
  const app=createApplication(config,fetcher);
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');config.baseUrl=`http://127.0.0.1:${app.server.address().port}`;
  const logins={};
  for(const id of ['grant','mo']){
    let cookie;const {csrf}=app.newSession(id,{setHeader:(k,v)=>{cookie=v.split(';')[0];}});logins[id]={cookie,csrf};
    if(!config.demo)app.integrations.saveToken(id,{access_token:'test-'+id,refresh_token:'refresh-'+id,expires_at:Date.now()+3600e3});
  }
  const req=async(path,method='GET',body,who='grant',headers={})=>{
    const l=logins[who] || {};const r=await fetch(config.baseUrl+path,{method,headers:{Cookie:l.cookie || '',Origin:config.baseUrl,'X-CSRF-Token':l.csrf || '',...(body?{'Content-Type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined,redirect:'manual'});
    let data;try{data=await r.json();}catch{}return {status:r.status,data,headers:r.headers};
  };
  t.after(async()=>{await app.close();await rm(dir,{recursive:true,force:true});});
  return {...app,config,calls,req,logins};
}

