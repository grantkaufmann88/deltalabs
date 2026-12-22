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

async function fixture(t,options={}) {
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

test('accounts, chats, notes, tasks, and approvals remain private across sessions',async t=>{
  const f=await fixture(t);
  f.s.message('grant','private','Grant','user','private investor discussion');
  const task=f.context.createTask('grant','Private task',null,'test');
  const approval=f.actions.propose('grant','email',{to:'a@example.com',subject:'Private',body:'private body'},'Private reply');
  const noteId=uid();f.s.run('INSERT INTO notes VALUES (?,?,?,?,?)',noteId,'grant','Private meeting','[]',now());
  const mo=await f.req('/api/state','GET',null,'mo');assert.equal(mo.status,200);
  assert.equal(mo.data.messages.private.length,0);assert.equal(mo.data.tasks.length,0);assert.equal(mo.data.approvals.length,0);assert.equal(mo.data.notes.length,0);
  assert.equal((await f.req(`/api/tasks/${task.id}`,'PATCH',{status:'done'},'mo')).status,404);
  assert.equal((await f.req(`/api/approvals/${approval.id}/decide`,'POST',{decision:'approve'},'mo')).status,404);
  assert.equal((await f.req(`/api/notes/${noteId}`,'GET',null,'mo')).status,404);
  const shared=f.context.createTask('shared','Shared task',null,'test',null,'mo');
  const grant=await f.req('/api/state');assert.equal(grant.data.tasks.find(t=>t.id===shared.id).assignee,'mo');
});

test('knowledge ACLs apply before retrieval, including projects and individual tasks',async t=>{
  const f=await fixture(t),c=f.context;
  const privateId=c.save('grant',{scope:'private',title:'Investor',content:'Secret private valuation',source:'Test evidence'}).id;
  c.save('grant',{scope:'company',title:'Investor shared',content:'Shared investor scheduling policy',source:'User-approved company policy'});
  assert.equal(c.retrieve('mo','investor').length,1);assert.equal(c.retrieve('shared','valuation').length,0);
  assert.equal((await f.req('/api/knowledge/'+privateId,'GET',null,'mo')).status,404);
  const project=(await f.req('/api/projects','POST',{name:'Confidential PCB',members:[]})).data.id;
  c.save('grant',{scope:'project',scopeId:project,title:'PCB',content:'Secret PCB rev 17',source:'Project decision'});
  assert.equal(c.retrieve('grant','PCB').length,1);assert.equal(c.retrieve('mo','PCB').length,0);assert.equal(c.retrieve('shared','PCB').length,0);
  const task=c.createTask('grant','Investor call',null,'test');
  c.save('grant',{scope:'task',scopeId:task.id,title:'Task valuation',content:'Task-only valuation',source:'Task instruction'});
  assert.equal(c.retrieve('grant','valuation').length,1);assert.equal(c.retrieve('grant','valuation',task.id).length,2);
  assert.throws(()=>c.save('mo',{scope:'project',scopeId:project,title:'bad',content:'bad',source:'test'}),/Project access/);
});

test('duplicate customer response claims retain a single responsible owner',async t=>{
  const f=await fixture(t);
  const first=f.context.createTask('shared','Reply to customer',null,'Email Message-ID <123@example.com>','response:123','grant');
  const second=f.context.createTask('shared','Also reply',null,'Same email','response:123','mo');
  assert.equal(first.id,second.id);assert.equal(second.existing,true);
  assert.equal(f.s.get('SELECT assignee FROM tasks WHERE id=?',first.id).assignee,'grant');
});

test('email sends only after owner approval; duplicate approvals never repeat the send',async t=>{
  const f=await fixture(t);
  const a=f.actions.propose('grant','email',{to:'person@example.com',subject:'A concise reply',body:'Thanks. Friday works.'},'Reply');
  assert.equal(f.calls.length,0);
  const first=await f.req(`/api/approvals/${a.id}/decide`,'POST',{decision:'approve'});
  assert.equal(first.status,200);assert.equal(first.data.status,'completed');
  assert.equal(f.calls.filter(c=>c.url.endsWith('/messages/send')).length,1);
  const raw=JSON.parse(f.calls[0].body).raw;
  assert.match(Buffer.from(raw,'base64url').toString(),/From: grant\.kaufmann@getdeltalabs\.com/);
  assert.equal((await f.req(`/api/approvals/${a.id}/decide`,'POST',{decision:'approve'})).status,409);
  assert.equal(f.calls.filter(c=>c.url.endsWith('/messages/send')).length,1);
});

test('uncertain provider outcome is recorded and never automatically retried',async t=>{
  const f=await fixture(t,{fetcher:async url=>{if(String(url).endsWith('/messages/send'))throw new Error('timeout after submit');}});
  const a=f.actions.propose('grant','email',{to:'a@example.com',subject:'Hello',body:'Test'},'Reply');
  assert.equal((await f.req(`/api/approvals/${a.id}/decide`,'POST',{decision:'approve'})).status,502);
  assert.equal(f.s.get('SELECT status FROM approvals WHERE id=?',a.id).status,'uncertain');
  assert.equal((await f.req(`/api/approvals/${a.id}/decide`,'POST',{decision:'approve'})).status,409);
  assert.equal(f.calls.length,1);
});

test('Amazon cap counts both accounts, reservations, actual totals, and cancellations',async t=>{
  const f=await fixture(t);
  const propose=(owner,cents)=>f.actions.propose(owner,'purchase',{vendor:'amazon',url:'https://www.amazon.com/dp/TEST',description:'Final quote with tax and shipping',totalCents:cents},'Parts');
  const a=propose('grant',6000),b=propose('mo',5000);
  assert.equal((await f.actions.decide('grant',a.id,'approve')).status,'checkout_ready');
  await assert.rejects(()=>f.actions.decide('mo',b.id,'approve'),/exceeds/);
  assert.equal(f.actions.budget().usedCents,6000);
  f.actions.confirmPurchase('grant',a.id,{cancel:true});
  await f.actions.decide('mo',b.id,'approve');
  assert.equal(f.actions.budget().usedCents,5000);
  f.actions.confirmPurchase('mo',b.id,{reference:'Receipt #1',totalCents:5500});
  assert.equal(f.actions.budget().usedCents,5500);
  assert.equal(f.calls.length,0,'Reservation must not make a vendor purchase');
});

test('expired approvals, forged origins, CSRF, and unauthenticated access are rejected',async t=>{
  const f=await fixture(t);
  assert.equal((await f.req('/api/state','GET',null,'nobody')).status,401);
  assert.equal((await f.req('/api/tasks','POST',{title:'bad'},'grant',{'X-CSRF-Token':'wrong'})).status,403);
  assert.equal((await f.req('/api/tasks','POST',{title:'bad'},'grant',{Origin:'https://evil.example'})).status,403);
  const a=f.actions.propose('grant','email',{to:'a@example.com',subject:'Hello',body:'test'},'Reply');f.s.run('UPDATE approvals SET expires=0 WHERE id=?',a.id);
  await assert.rejects(()=>f.actions.decide('grant',a.id,'approve'),/expired/);
});

test('device jobs require connected bridge, are claimed once, and expose no shell tool',async t=>{
  const f=await fixture(t);
  const file=await f.req('/api/files','POST',{name:'document.pdf',base64:Buffer.from('%PDF-1.4\n%test').toString('base64')});assert.equal(file.status,201);
  const a=f.actions.propose('grant','print',{artifactId:file.data.id},'Office print');
  await assert.rejects(()=>f.actions.decide('grant',a.id,'approve'),/offline/);
  const bridge=(path,body)=>fetch(f.config.baseUrl+'/api/bridge/'+path,{method:'POST',headers:{Authorization:`Bearer ${f.config.bridgeToken}`,'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());
  assert.equal((await bridge('poll',{})).job,null);
  await f.actions.decide('grant',a.id,'approve');
  assert.equal((await bridge('poll',{})).job.id,a.id);assert.equal((await bridge('poll',{})).job,null);
  await bridge('ack',{id:a.id,status:'submitted_to_spooler',message:'Queued on local device.'});
  assert.equal(f.s.get('SELECT status FROM approvals WHERE id=?',a.id).status,'submitted_to_spooler');
  assert(!f.agents.definitions(['files'],true).some(x=>/shell|execute|command/.test(x.name)));
});

test('specialists receive a new context; tool permissions cannot be widened by a model call',async t=>{
  const f=await fixture(t);
  f.s.message('grant','private','Grant','user','Unrelated private discussion NEVER_PASS_THIS');
  await f.agents.run({owner:'grant',actor:'grant',channel:'private',agent:'grant-food',jobId:uid()},'Suggest lunch.');
  const request=JSON.parse(f.calls.find(c=>c.url.endsWith('/responses')).body);
  assert(!JSON.stringify(request.input).includes('NEVER_PASS_THIS'));
  assert(!request.tools.some(x=>x.name==='inbox' || x.name==='delegate'));
  await assert.rejects(()=>f.agents.execute({owner:'shared',actor:'grant',caps:['calendar']},'inbox',{},{}),/permissions/);
  assert.equal((await f.req('/api/agents','POST',{name:'bad',description:'bad',instructions:'bad',shared:true,tools:['email']})).status,400);
});

test('lead can delegate a task and return worker results through Responses function calls',async t=>{
  let turn=0;
  const f=await fixture(t,{fetcher:async(url,init)=>{
    if(!String(url).endsWith('/responses'))return;
    const body=JSON.parse(init.body);turn++;
    if(turn===1)return Response.json({status:'completed',output:[{type:'function_call',name:'delegate',call_id:'call-1',arguments:JSON.stringify({agentId:'grant-software',task:'Suggest a simple architecture.'})}]});
    if(turn===2){assert.equal(body.input.length,1);return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Use a small backend and durable records.'}]}]});}
    assert(body.input.some(x=>x.type==='function_call_output' && x.output.includes('durable records')));
    return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Here is the specialist’s recommendation.'}]}]});
  }});
  const result=await f.agents.run({owner:'grant',actor:'grant',channel:'private',agent:'lead',jobId:uid()},'Delegate architecture advice.');
  assert.match(result,/recommendation/);assert.equal(turn,3);
});

test('room voice cannot see private knowledge or approve an external action',async t=>{
  const f=await fixture(t);
  f.context.save('grant',{scope:'private',title:'secret',content:'Private salary 123456',source:'User'});
  const v=await f.req('/api/voice/session','POST',{channel:'tars',sdp:'v=0\r\ns=offer'});assert.equal(v.status,201);
  const voiceCall=f.calls.find(c=>c.url.endsWith('/realtime/calls'));const session=JSON.parse(voiceCall.body.get('session'));
  assert.equal(session.tools.length,1);assert.equal(session.tools[0].name,'ask_assistant');assert(!JSON.stringify(session).includes('123456'));
  assert.equal((await f.req('/api/voice/tool','POST',{sessionId:v.data.id,task:'Read private salary'},'mo')).status,403);
  const answer=await f.req('/api/voice/tool','POST',{sessionId:v.data.id,task:'What is on the shared desk?'});assert.equal(answer.status,200);
  const modelReq=JSON.parse(f.calls.find(c=>c.url.endsWith('/responses')).body);
  assert(!JSON.stringify(modelReq).includes('123456'));assert(!modelReq.tools.some(x=>x.name==='inbox' || x.name==='propose_email'));
});

test('VTT speaker/timestamp attribution and input validation',()=>{
  const turns=parseVtt('WEBVTT\n\n1\n00:00:01.000 --> 00:00:05.000\n<v Grant>I will send the deck Friday.</v>\n\n2\n00:00:06.000 --> 00:00:08.000\nMo: Thanks.');
  assert.deepEqual(turns[0],{speaker:'Grant',timestamp:'00:00:01.000',text:'I will send the deck Friday.'});assert.equal(turns[1].speaker,'Mo');
  assert.throws(()=>emailPayload({to:'a@example.com\r\nBcc: evil@example.com',subject:'Hi',body:'test'}));
  assert.throws(()=>emailPayload({to:'a@example.com',subject:'Hi\r\nBcc: bad',body:'test'}));
  assert.throws(()=>purchasePayload({vendor:'amazon',totalCents:500,url:'https://amazon.com.evil.example',description:'bad'}));
  assert.throws(()=>configFromEnv({NODE_ENV:'production',DEMO_MODE:'true'}),/disabled/);
});

test('demo approvals cannot contact a provider and demo login is absent from live mode',async t=>{
  const live=await fixture(t);assert.equal((await live.req('/api/demo-login','POST',{user:'mo'})).status,404);
  const demo=await fixture(t,{env:{DEMO_MODE:'true',OPENAI_API_KEY:''}});
  const a=demo.actions.propose('grant','email',{to:'a@example.com',subject:'Hi',body:'test'},'Sample');await demo.actions.decide('grant',a.id,'approve');
  assert.equal(demo.calls.length,0);assert.equal(demo.s.get('SELECT status FROM approvals WHERE id=?',a.id).status,'demo_approved');
});

test('Google OAuth uses state, PKCE, verified email and exact primary-account binding',async t=>{
  let verified=true,account='mo.jihad@getdeltalabs.com';
  const f=await fixture(t,{fetcher:async(url,init)=>{
    if(String(url).endsWith('/token')){assert(init.body.get('code_verifier'));return Response.json({access_token:'oauth-access',expires_in:3600});}
    if(String(url).includes('/userinfo'))return Response.json({sub:'google-mo-sub',email:account,email_verified:verified});
  }});
  async function begin(){const r=await f.req('/auth/google');const location=new URL(r.headers.get('location'));assert.equal(location.searchParams.get('code_challenge_method'),'S256');return {state:location.searchParams.get('state'),cookie:r.headers.get('set-cookie').split(';')[0]};}
  let start=await begin();
  assert.equal((await f.req(`/auth/google/callback?state=${start.state}&code=test`,'GET')).status,403,'Missing OAuth cookie must fail');
  start=await begin();verified=false;
  assert.equal((await f.req(`/auth/google/callback?state=${start.state}&code=test`,'GET',null,'grant',{Cookie:start.cookie})).status,403);
  start=await begin();verified=true;account='mo.jihad@getdeltalabs.com.attacker.example';
  assert.equal((await f.req(`/auth/google/callback?state=${start.state}&code=test`,'GET',null,'grant',{Cookie:start.cookie})).status,403);
  start=await begin();account='mo.jihad@getdeltalabs.com';
  const done=await f.req(`/auth/google/callback?state=${start.state}&code=test`,'GET',null,'grant',{Cookie:start.cookie});
  assert.equal(done.status,302);const cookie=done.headers.get('set-cookie').split(';')[0];
  const me=await f.req('/api/state','GET',null,'grant',{Cookie:cookie});assert.equal(me.data.user.id,'mo');assert.equal(me.data.user.assistant,'Ultron');
});

test('incremental inbox history persists an event queue across paginated changes',async t=>{
  let profile=true;
  const f=await fixture(t,{fetcher:async url=>{
    if(String(url).endsWith('/profile'))return Response.json({historyId:'100'});
    if(String(url).includes('/history?'))return Response.json({history:[{messagesAdded:[{message:{id:'new-inbox-message',labelIds:['INBOX']}},{message:{id:'outgoing-message',labelIds:['SENT']}}]}],historyId:'102'});
  }});
  assert.equal((await f.integrations.syncInboxHistory('grant')).initialized,true);
  assert.equal((await f.integrations.syncInboxHistory('grant')).added,1);
  assert.equal(f.s.get('SELECT COUNT(*) AS n FROM inbox_events').n,1);
  await f.integrations.syncInboxHistory('grant');assert.equal(f.s.get('SELECT COUNT(*) AS n FROM inbox_events').n,1,'Repeated history must not duplicate triage events');
});

test('job queue persists an assistant result and background reminders deduplicate',async t=>{
  const f=await fixture(t);
  const job=f.agents.enqueue('grant','grant','private','Brief me.');await f.agents.tick();
  const deadline=Date.now()+2000;
  while(f.agents.active.size && Date.now()<deadline)await new Promise(r=>setTimeout(r,5));
  assert.equal(f.s.get('SELECT status FROM jobs WHERE id=?',job.id).status,'completed');
  f.s.run('DELETE FROM tokens');
  f.context.createTask('grant','Overdue commitment',new Date(Date.now()-60000).toISOString(),'Meeting 01:22 · Grant');
  await f.worker.tick();await f.worker.tick();
  assert.equal(f.s.all('SELECT content FROM messages').some(m=>m.content.includes('Overdue commitment')),true);
  assert.equal(f.s.all('SELECT content FROM messages').filter(m=>m.content.startsWith('Follow-through:')).length,1);
});
