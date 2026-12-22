import http from 'node:http';
import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { join,dirname,extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes,createHash } from 'node:crypto';
import { configFromEnv } from './config.mjs';
import { openStore,seedAgents,uid,now,hash,json,parse,requireThat,AppError } from './store.mjs';
import { integrationClient,GOOGLE_SCOPES,OPTIONAL_GOOGLE_SCOPES,safeEqual,text,date,foodLinks,parseVtt } from './integrations.mjs';
import { actionService } from './actions.mjs';
import { contextService } from './context.mjs';
import { agentService,CAPABILITIES } from './agents.mjs';
import { backgroundService } from './worker.mjs';
import { seedDemo } from './demo.mjs';
import {commerceService} from './commerce.mjs';
import {roomService} from './room.mjs';
import {musicService} from './music.mjs';
import {chatService} from './chats.mjs';
import {fileService} from './files.mjs';
import {companyService} from './company.mjs';
import {meetingService} from './meetings.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const token=()=>randomBytes(32).toString('base64url');
const cookies=req=>Object.fromEntries((req.headers.cookie || '').split(';').map(s=>s.trim().split(/=(.*)/s)).filter(x=>x.length>1).map(([k,v])=>[k,v]));
async function readBody(req,max=1024*1024) {
  const chunks=[];let length=0;
  for await(const chunk of req) {length+=chunk.length;if(length>max) throw new AppError(413,'Request is too large.');chunks.push(chunk);}
  if(!length) return {};
  const value=parse(Buffer.concat(chunks).toString());requireThat(value && typeof value==='object' && !Array.isArray(value),400,'Expected a JSON object.');return value;
}

export function createApplication(config,fetcher=fetch) {
  const s=openStore(config);seedAgents(s);
  const integrations=integrationClient(config,s,fetcher),actions=actionService(config,s,integrations),context=contextService(s);
  const commerce=commerceService(config,s,fetcher);
  const agents=agentService(config,s,integrations,actions,context,fetcher,commerce),worker=backgroundService(config,s,integrations,agents,commerce),room=roomService(config,s,agents,commerce,fetcher);
  if(config.demo) seedDemo(s,actions,context);
  const chats=chatService(config,s,integrations,agents),files=fileService(config,s,chats),company=companyService(config,s,integrations,chats,fetcher),meetings=meetingService(config,s,chats,files,agents,fetcher);
  const music=musicService(config,s,fetcher);
  agents.bindServices({chats,files,company,meetings,music});
  if(config.demo&&!s.get("SELECT 1 FROM notices WHERE key='demo.chats.v3'")){
    chats.append('grant-mo','mo','Could we review the prototype after lunch?',{sourceKey:'demo-v3-dm'});
    chats.append('operations','agent:grant','I’ll handle Grant’s follow-ups and bring shared work here.',{sourceKey:'demo-v3-jarvis'});
    chats.append('operations','agent:mo','I’ll coordinate Mo’s availability without sharing private inbox context.',{sourceKey:'demo-v3-ultron'});
    chats.append('operations','agent:tars','I’ll coordinate shared office work. Messages and files stay with this chat’s members.',{sourceKey:'demo-v3-tars'});
    s.run('INSERT INTO notices VALUES (?,?)','demo.chats.v3',now());
  }
  const limits=new Map(),voiceSessions=new Map();
  function rate(key,max,period=60000) {const time=Date.now();let l=limits.get(key);if(!l || l.until<time){l={n:0,until:time+period};limits.set(key,l);}requireThat(++l.n<=max,429,'Too many requests. Try again shortly.');}
  function newSession(userId,res) {
    const value=token(),csrf=token();
    s.run('INSERT INTO sessions VALUES (?,?,?,?)',hash(value),userId,csrf,Date.now()+12*3600e3);
    res.setHeader('Set-Cookie',`${userId==='tars'?'dl_room_session':'dl_session'}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200${config.baseUrl.startsWith('https:')?'; Secure':''}`);
    return {csrf};
  }
  function auth(req,isRoom=false) {
    const raw=cookies(req)[isRoom?'dl_room_session':'dl_session'];
    const session=raw?s.get('SELECT * FROM sessions WHERE token_hash=? AND expires>?',hash(raw),Date.now()):null;
    requireThat(session && (isRoom?session.user_id==='tars':session.user_id!=='tars'),401,'Sign in to continue.'); return {...session,user:s.user(session.user_id)};
  }
  function mutation(req,session) {
    requireThat(req.headers.origin===config.baseUrl,403,'Unexpected request origin.');
    requireThat(safeEqual(req.headers['x-csrf-token'],session.csrf),403,'Refresh the page before trying again.');
  }
  const cache=(owner,kind)=>{const r=s.get('SELECT * FROM cache WHERE owner=? AND kind=?',owner,kind);return {items:parse(r?.payload) || [],updated:r?.updated || null,error:r?.error || null};};
  const bridgeOnline=()=>{const r=s.get("SELECT created FROM notices WHERE key='bridge.heartbeat'");return !!r && Date.now()-Date.parse(r.created)<90000;};
  function state(session) {
    const owner=session.user_id;
    return {
      user:{...session.user,preferences:parse(session.user.preferences)},csrf:session.csrf,demo:config.demo,
      chats:chats.list(owner),driveReviews:company.reviews(owner),meetingRuns:meetings.list(owner),
      members:s.all("SELECT id,name,assistant FROM users WHERE id<>'tars'"),
      companyMessages:s.all('SELECT * FROM (SELECT m.id,m.sender_id,m.recipient_id,m.content,m.created,u.name AS sender FROM team_messages m JOIN users u ON u.id=m.sender_id WHERE m.recipient_id IS NULL OR m.sender_id=? OR m.recipient_id=? ORDER BY m.created DESC,m.id DESC LIMIT 200) ORDER BY created,id',owner,owner),
      commerce:s.all("SELECT id,owner,kind,status,payload,result,total_cents,currency,expires,created,updated FROM commerce WHERE owner=? OR owner='shared' ORDER BY created DESC LIMIT 30",owner).map(x=>({...x,payload:parse(x.payload),result:parse(x.result)})),
      food:{...commerce.foodContext(owner),profile:commerce.profile(owner),providerConnected:!!config.mealmeKey,location:s.get('SELECT updated,expires FROM locations WHERE owner=?',owner) || null},
      connected:{google:!!s.get('SELECT 1 FROM tokens WHERE user_id=?',owner),assistant:!!config.assistantReady && !config.demo,voice:!!config.openaiKey && !config.demo,office:bridgeOnline()},
      messages:{private:s.all("SELECT id,sender,role,content,created FROM (SELECT * FROM messages WHERE owner=? AND channel='private' ORDER BY created DESC LIMIT 100) ORDER BY created",owner),tars:s.all("SELECT id,sender,role,content,created FROM (SELECT * FROM messages WHERE owner='shared' AND channel='tars' ORDER BY created DESC LIMIT 100) ORDER BY created"),team:s.all("SELECT id,sender,role,content,created FROM (SELECT * FROM messages WHERE owner='shared' AND channel='team' ORDER BY created DESC LIMIT 100) ORDER BY created"),agents:s.all("SELECT id,sender,role,content,created FROM (SELECT * FROM messages WHERE owner='shared' AND channel='agents' ORDER BY created DESC LIMIT 100) ORDER BY created")},
      tasks:s.all("SELECT * FROM tasks WHERE owner=? OR owner='shared' ORDER BY status,COALESCE(due,created) LIMIT 100",owner).filter(t=>chats.taskAllowed(t.id,owner)),
      approvals:s.all('SELECT * FROM approvals WHERE owner=? ORDER BY created DESC LIMIT 60',owner).map(a=>({...a,payload:parse(a.payload),result:parse(a.result)})),
      agents:s.all("SELECT * FROM agents WHERE owner=? OR owner='shared' ORDER BY owner,name",owner).map(a=>({...a,tools:parse(a.tools)})),
      projects:s.all('SELECT p.* FROM projects p JOIN project_members m ON p.id=m.project_id WHERE m.user_id=?',owner),
      knowledge:context.list(owner).map(({content,...r})=>r),
      files:s.all("SELECT id,owner,name,type,created FROM artifacts WHERE owner=? OR owner='shared' ORDER BY created DESC",owner),
      notes:s.all('SELECT id,title,created FROM notes WHERE owner=? ORDER BY created DESC',owner),
      jobs:s.all("SELECT id,owner,channel,agent,status,created,updated,error,origin FROM jobs WHERE owner=? OR owner='shared' ORDER BY created DESC LIMIT 30",owner).filter(j=>!j.channel.startsWith('chat:')||chats.member(j.channel.slice(5),owner)),
      activity:s.all("SELECT id,owner,action,details,created FROM audit WHERE owner=? OR owner='shared' ORDER BY created DESC LIMIT 35",owner).map(a=>({...a,details:parse(a.details)})).filter(a=>!a.details?.chatId||chats.member(a.details.chatId,owner)),
      calendar:cache(owner,'calendar'),inbox:cache(owner,'inbox'),budget:actions.budget(),serverTime:now(),
    };
  }
  function demoReply(owner,channel,content,actor) {
    const lead=owner==='shared'?'TARS':s.user(owner).assistant;
    if(/hungry|lunch|food|dinner|coffee|drink/i.test(content)) {
      s.message(owner,channel,lead,'assistant','I can coordinate that with TARS. Who’s eating, and are there any allergies or a craving?\n\nIn the live app I use your current location, shared food preferences and confirmed past orders, then check live menus and create a final quote. The bank controls card spending. This sample workspace cannot place an order.');
    } else if(/schedule|meeting|calendar|available/i.test(content)) {
      s.message(owner,channel,lead,'assistant','I would check the connected calendars and compare free/busy before proposing a time. The secretary specialist prepares the invitation and reply for your approval.\n\nThese are sample calendar events. Connect Google in the live app to check real availability.');
    } else if(/print|bambu|3d/i.test(content)) {
      s.message(owner,channel,lead,'assistant','Attach the document or .3mf here and tell me what you need. I’ll prepare a device job for review. Office printing uses the local bridge; Bambu files open in Bambu Studio for slicing and manual print start.\n\nThis sample workspace is not connected to a printer.');
    } else if(/uber|lyft|waymo|transit|ride|airport/i.test(content)) {
      s.message(owner,channel,lead,'assistant','I’ll ask the transportation specialist to compare the route and ride options. What’s the pickup point or airport terminal, destination, passenger count and desired time?\n\nThe live app can use Google Maps and an authorized Uber Guest Rides account. This sample does not request a ride.');
    } else if(/flight|fly|travel|vacation/i.test(content)) {
      s.message(owner,channel,lead,'assistant','I’ll have the travel specialist compare options. Where are you departing from, where are you going, what date range works, and how many people are traveling? I’ll rank real offers by total price, stops and trip time when the flight account is connected.');
    } else if(/brief|today|day|priority/i.test(content)) {
      const tasks=s.all("SELECT title FROM tasks WHERE (owner=? OR owner='shared') AND status='open'",owner);
      s.message(owner,channel,lead,'assistant',`Here’s what’s active in this sample workspace:\n\n${tasks.map(t=>'• '+t.title).join('\n') || 'No open tasks.'}\n\nThe live app adds your synced calendar, inbox updates and due commitments.`);
    } else s.message(owner,channel,lead,'assistant',`${owner==='shared'?'Shared request received.':'Request received in your private chat.'}\n\nThis is a local demo response. The live app delegates substantial work to your enabled specialists, each with a separate task context. Configure the selected AI provider API key on the server to enable that workflow.`);
  }
  const server=http.createServer(async(req,res)=>{
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(json(value));};
    const redirect=location=>{res.writeHead(302,{Location:location});res.end();};
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Permissions-Policy','camera=(), microphone=(self), geolocation=(self)');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://sdk.scdn.co; style-src 'self'; img-src 'self' data:; connect-src 'self' https://api.openai.com https://*.spotify.com https://*.scdn.co wss://*.spotify.com; frame-src https://sdk.scdn.co; media-src 'self' blob: https://*.scdn.co; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self';");
    if(config.production) res.setHeader('Strict-Transport-Security','max-age=31536000');
    try {
      const u=new URL(req.url,config.baseUrl),path=u.pathname,method=req.method;
      if(path==='/healthz') return send(200,{ok:true});
      if(path==='/api/config' && method==='GET') return send(200,{demo:config.demo,googleConfigured:!!config.googleClientId,roomUrl:'/room'});
      if(path==='/api/demo-login' && method==='POST') {
        requireThat(config.demo && !config.production,404,'Not found.');
        requireThat(req.headers.origin===config.baseUrl,403,'Unexpected origin.');
        const p=await readBody(req);requireThat(['grant','mo','tars'].includes(p.user),400,'Choose a sample account.');
        newSession(p.user,res);return send(200,{ok:true});
      }
      if(path==='/auth/google' && method==='GET') {
        requireThat(!config.demo && config.googleClientId,409,'Configure Google OAuth for the live app.');
        rate(`oauth:${req.socket.remoteAddress}`,12);
        const intent=u.searchParams.get('room')==='1'?'room':u.searchParams.get('connect')==='1'?'connect':'signin';
        const session=intent==='connect'?auth(req):null;
        const stateId=token(),verifier=token(),challenge=createHash('sha256').update(verifier).digest('base64url');
        s.run('INSERT INTO oauth_states VALUES (?,?,?,?,?)',stateId,verifier,intent,session?.user_id || null,Date.now()+600000);
        res.setHeader('Set-Cookie',`dl_oauth=${stateId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600${config.baseUrl.startsWith('https:')?'; Secure':''}`);
        return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:config.googleClientId,redirect_uri:config.baseUrl+'/auth/google/callback',response_type:'code',scope:(intent==='room'?['openid','email','profile']:[...GOOGLE_SCOPES,...OPTIONAL_GOOGLE_SCOPES]).join(' '),state:stateId,code_challenge:challenge,code_challenge_method:'S256',access_type:'offline',prompt:intent==='connect'?'consent':'select_account',include_granted_scopes:'true'}));
      }
      if(path==='/auth/google/callback' && method==='GET') {
        const stateId=u.searchParams.get('state');
        requireThat(stateId && safeEqual(cookies(req).dl_oauth,stateId),403,'Sign-in state did not match. Start again.');
        const st=s.get('SELECT * FROM oauth_states WHERE id=? AND expires>?',stateId,Date.now());
        requireThat(st,403,'Sign-in expired. Start again.');s.run('DELETE FROM oauth_states WHERE id=?',stateId);
        requireThat(!u.searchParams.get('error'),409,'Google authorization was cancelled.');
        const t=await integrations.request('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({code:text(u.searchParams.get('code'),4000),client_id:config.googleClientId,client_secret:config.googleClientSecret,redirect_uri:config.baseUrl+'/auth/google/callback',grant_type:'authorization_code',code_verifier:st.verifier})});
        const profile=await integrations.request('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:`Bearer ${t.access_token}`}});
        requireThat(profile.email_verified===true,403,'A verified Google email is required.');
        const member=chats.authorizedEmail(profile.email?.toLowerCase());
        requireThat(member && (st.intent!=='connect' || member.id===st.user_id),403,'This Google account is not authorized for this workspace.');
        const existing=s.get('SELECT google_sub FROM users WHERE id=?',member.id);
        requireThat(!existing.google_sub || existing.google_sub===profile.sub,403,'Google identity changed. Ask the host administrator to review account binding.');
        s.run('UPDATE users SET google_sub=? WHERE id=?',profile.sub,member.id);
        const allScopes=GOOGLE_SCOPES.filter(x=>x.startsWith('https:')).every(x=>(t.scope || '').split(' ').includes(x));
        if(st.intent==='connect' || (st.intent==='signin'&&allScopes)) {
          requireThat(allScopes,409,'Some requested permissions were declined. Reconnect and grant Gmail and Calendar access.');
          const old=s.get('SELECT encrypted FROM tokens WHERE user_id=?',member.id);
          integrations.saveToken(member.id,{...t,refresh_token:t.refresh_token || (old?s.decrypt(old.encrypted).refresh_token:null),expires_at:Date.now()+Number(t.expires_in || 3600)*1000});
          worker.sync(member.id).catch(()=>{});
        }
        newSession(st.intent==='room'?'tars':member.id,res);s.audit(st.intent==='room'?'shared':member.id,'auth.signed_in');return redirect(st.intent==='room'?'/room':'/');
      }
      if(path==='/auth/spotify/callback'&&method==='GET'){await music.callback(u);return redirect(config.baseUrl+'/?music=connected');}
      if(path==='/api/webhooks/recall'&&method==='POST'){
        rate('recall-webhook:'+req.socket.remoteAddress,180);let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;requireThat(size<=1024*1024,413,'Webhook body too large.');chunks.push(chunk);}return send(202,meetings.receive(Buffer.concat(chunks).toString('utf8'),req.headers));
      }
      if(path.startsWith('/api/room/')) {
        rate('room:'+req.socket.remoteAddress,160);
        if(path==='/api/room/pair/start'&&method==='POST'){rate('pair:'+req.socket.remoteAddress,5,600000);const p=await readBody(req);return send(201,room.startPairing(p.label));}
        if(path==='/api/room/pair/poll'&&method==='POST'){const p=await readBody(req);return send(200,room.pollPairing(p.id,text(p.deviceCode,200)));}
        if(path.startsWith('/api/room/device/')){
          const device=room.device(req);
          if(path==='/api/room/device/secret'&&method==='POST'){rate('room-voice:'+device.id,30,3600000);return send(200,await room.realtimeSecret(device.id));}
          if(path==='/api/room/device/task'&&method==='POST'){rate('room-task:'+device.id,30,3600000);const p=await readBody(req);return send(200,await room.task(p.task));}
          if(path==='/api/room/device/updates'&&method==='GET'){const since=u.searchParams.get('since') || now();return send(200,{updates:s.all('SELECT id,content,created FROM room_announcements WHERE created>? ORDER BY created LIMIT 10',since),time:now()});}
          throw new AppError(404,'Not found.');
        }
        const rs=auth(req,true);if(!['GET','HEAD'].includes(method))mutation(req,rs);
        if(path==='/api/room/music/status'&&method==='GET')return send(200,{...music.status(),csrf:rs.csrf,canConnect:false});
        if(path==='/api/room/music/token'&&method==='POST')return send(200,await music.browserToken());
        if(path==='/api/room/music/device'&&method==='POST'){const p=await readBody(req);return send(200,await music.device(p.id,rs.token_hash));}
        if(path==='/api/room/music/control'&&method==='POST'){rate('music',30);const p=await readBody(req);return send(200,await music.control(p.action));}
        if(path==='/api/room/state'&&method==='GET')return send(200,room.roomState(rs.csrf));
        if(path==='/api/room/pair/approve'&&method==='POST'){const p=await readBody(req);return send(200,room.approvePairing(p.id,p.code));}
        if(path==='/api/room/pair/info'&&method==='POST'){const p=await readBody(req),r=room.pairing(p.id);return send(200,{id:r.id,label:r.label});}
        if(path==='/api/room/chat'&&method==='POST'){const p=await readBody(req);if(config.demo){s.message('shared','tars','Room','user',text(p.content,12000));demoReply('shared','tars',p.content,null);return send(200,{ok:true});}return send(200,await room.task(p.content));}
        if(path==='/api/room/voice/session'&&method==='POST'){requireThat(config.openaiKey&&!config.demo,409,'Connect the server OpenAI API key for live room voice.');rate('room-browser-voice',12,3600000);const p=await readBody(req,128000),fd=new FormData();fd.set('sdp',text(p.sdp,100000));fd.set('session',json(room.realtimeConfig()));const r=await fetcher('https://api.openai.com/v1/realtime/calls',{method:'POST',headers:{Authorization:`Bearer ${config.openaiKey}`},body:fd,signal:AbortSignal.timeout(25000)});requireThat(r.ok,502,`Voice provider returned HTTP ${r.status}.`);return send(201,{id:uid(),sdp:await r.text()});}
        if(path==='/api/room/voice/tool'&&method==='POST'){const p=await readBody(req);return send(200,await room.task(p.task));}
        if(path==='/api/room/devices/revoke'&&method==='POST'){const p=await readBody(req);s.run('UPDATE room_devices SET revoked=1 WHERE id=?',p.id);return send(200,{ok:true});}
        if(path==='/api/room/logout'&&method==='POST'){s.run('DELETE FROM sessions WHERE token_hash=?',rs.token_hash);res.setHeader('Set-Cookie','dl_room_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');return send(200,{ok:true});}
        throw new AppError(403,'The room identity cannot access personal actions.');
      }
      if(path.startsWith('/api/bridge/')) {
        requireThat(!config.demo && config.bridgeToken.length>=32 && safeEqual(req.headers.authorization,`Bearer ${config.bridgeToken}`),401,'Invalid bridge identity.');
        if(path==='/api/bridge/poll' && method==='POST') {
          s.run("INSERT INTO notices VALUES ('bridge.heartbeat',?) ON CONFLICT(key) DO UPDATE SET created=excluded.created",now());
          // A missing acknowledgement is ambiguous; never automatically requeue a device job.
          s.run("UPDATE bridge_jobs SET status='uncertain',result='Bridge did not acknowledge in time. Check the device before resubmitting.' WHERE status='claimed' AND updated<?",new Date(Date.now()-600000).toISOString());
          const job=s.tx(()=>{const j=s.get("SELECT * FROM bridge_jobs WHERE status='queued' ORDER BY created LIMIT 1");if(!j)return null;s.run("UPDATE bridge_jobs SET status='claimed',updated=? WHERE id=?",now(),j.id);return j;});
          if(!job) return send(200,{job:null});
          const f=s.get('SELECT * FROM artifacts WHERE id=?',job.artifact_id);
          return send(200,{job:{id:job.id,kind:job.kind,name:f.name,base64:files.read(f).toString('base64')}});
        }
        if(path==='/api/bridge/ack' && method==='POST') {
          const p=await readBody(req);requireThat(['submitted_to_spooler','opened_in_slicer','failed','uncertain'].includes(p.status),400,'Invalid bridge status.');
          const j=s.get("SELECT * FROM bridge_jobs WHERE id=? AND status='claimed'",p.id);requireThat(j,409,'Job is not currently claimed.');
          s.tx(()=>{s.run('UPDATE bridge_jobs SET status=?,updated=?,result=? WHERE id=?',p.status,now(),text(p.message,2000),p.id);s.run('UPDATE approvals SET status=?,result=? WHERE id=?',p.status,json({message:p.message}),p.id);s.audit(j.owner,'device.'+p.status,{id:p.id});});
          return send(200,{ok:true});
        }
        throw new AppError(404,'Not found.');
      }
      if(path.startsWith('/api/')) {
        const session=auth(req),owner=session.user_id;
        rate(`api:${owner}`,240);
        if(!['GET','HEAD'].includes(method)) mutation(req,session);
        if(path==='/api/state' && method==='GET') return send(200,state(session));
        if(path==='/api/music/status'&&method==='GET')return send(200,{...music.status(),csrf:session.csrf,canConnect:owner==='grant'});
        if(path==='/api/music/connect'&&method==='POST'){const p=await readBody(req);return send(200,music.connect(session,p.sharedOfficeConsent));}
        if(path==='/api/music/token'&&method==='POST')return send(200,await music.browserToken());
        if(path==='/api/music/device'&&method==='POST'){const p=await readBody(req);return send(200,await music.device(p.id,session.token_hash));}
        if(path==='/api/music/control'&&method==='POST'){rate('music',30);const p=await readBody(req);return send(200,await music.control(p.action));}
        if(path==='/api/music/disconnect'&&method==='POST')return send(200,music.disconnect(owner));
        if(/^\/api\/drive-reviews\/[^/]+$/.test(path)&&method==='GET')return send(200,company.review(owner,path.split('/')[3]));
        if(/^\/api\/drive-reviews\/[^/]+\/approve$/.test(path)&&method==='POST')return send(200,await company.approve(owner,path.split('/')[3],await readBody(req)));
        if(path==='/api/directory'&&method==='GET')return send(200,await chats.directory(owner,u.searchParams.get('q')));
        if(path==='/api/company/enroll'&&method==='POST'){const p=await readBody(req);return send(201,chats.enroll(owner,text(p.candidateId,100)));}
        if(path==='/api/chats'&&method==='POST')return send(201,chats.create(owner,await readBody(req)));
        if(/^\/api\/chats\/[^/]+\/messages$/.test(path)){const id=path.split('/')[3];if(method==='GET')return send(200,{messages:chats.visibleMessages(id,owner)});if(method==='POST'){rate('chat-message:'+owner,30);return send(201,chats.sendHuman(owner,id,await readBody(req)));}}
        if(/^\/api\/chats\/[^/]+\/settings$/.test(path)&&method==='PATCH')return send(200,chats.settings(owner,path.split('/')[3],await readBody(req)));
        if(/^\/api\/chats\/[^/]+\/members$/.test(path)&&method==='POST'){const p=await readBody(req);return send(200,chats.changeMember(owner,path.split('/')[3],text(p.principalId,150),p.remove===true));}
        if(/^\/api\/meetings\/[^/]+\/approve$/.test(path)&&method==='POST')return send(200,await meetings.approve(owner,path.split('/')[3],await readBody(req)));

        if(path==='/api/messages'&&method==='POST'){const p=await readBody(req);requireThat(!p.recipientId||config.members.some(x=>x.id===p.recipientId),400,'Choose a company member.');const id=uid();s.run('INSERT INTO team_messages VALUES (?,?,?,?,?)',id,owner,p.recipientId || null,s.sealText(text(p.content,16000,'Message')),now());return send(201,{id});}
        if(path==='/api/location'&&method==='POST'){const p=await readBody(req);return send(200,await commerce.saveLocation(p.shared===true?'shared':owner,p));}
        if(path==='/api/location'&&method==='GET'){const target=u.searchParams.get('shared')==='1'?'shared':owner;return send(200,commerce.location(target));}
        if(path==='/api/food/profile'&&method==='POST')return send(200,commerce.saveProfile(owner,await readBody(req)));
        if(path.startsWith('/api/commerce/')&&path.endsWith('/approve')&&method==='POST'){const p=await readBody(req),id=path.split('/')[3];const record=s.get("SELECT kind FROM commerce WHERE id=? AND (owner=? OR owner='shared')",id,owner);requireThat(record,404,'Request not found.');return send(200,record.kind==='food'?await commerce.placeFood(owner,id,{human:true}):await commerce.approveBooking(owner,id,p));}
        if(path==='/api/logout' && method==='POST') {s.run('DELETE FROM sessions WHERE token_hash=?',session.token_hash);res.setHeader('Set-Cookie','dl_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');return send(200,{ok:true});}
        if(path==='/api/chat' && method==='POST') {
          rate(`chat:${owner}`,20);const p=await readBody(req);const channel=p.channel || 'private';requireThat(['private','tars','team'].includes(channel),400,'Invalid chat.');
          const who=channel==='private'?owner:'shared',content=text(p.content,16000,'Message');
          if(channel==='team') {s.message('shared','team',session.user.name,'user',content);return send(200,{ok:true});}
          // Enqueue first so a busy or unconfigured assistant cannot leave a misleading unanswered chat.
          if(p.taskId)requireThat(s.get("SELECT 1 FROM tasks WHERE id=? AND (owner=? OR owner='shared')",p.taskId,who),403,'Task context not accessible.');
          const result=config.demo?{status:'demo'}:agents.enqueue(who,owner,channel,content,'lead',p.taskId || null);
          s.message(who,channel,session.user.name,'user',content);
          if(config.demo)demoReply(who,channel,content,owner);
          return send(202,result);
        }
        if(path==='/api/tasks' && method==='POST') {
          const p=await readBody(req);const taskOwner=p.shared===true?'shared':owner;
          return send(201,context.createTask(taskOwner,p.title,p.due || null,p.source || `Added by ${session.user.name}`,p.responseKey?`response:${text(p.responseKey,500).toLowerCase()}`:null,taskOwner==='shared'?(p.assignee || owner):owner));
        }
        if(path.startsWith('/api/tasks/') && method==='PATCH') {
          const id=path.split('/').pop(),p=await readBody(req);requireThat(chats.taskAllowed(id,owner),404,'Task not found.');requireThat(['done','open'].includes(p.status),400,'Invalid task state.');
          requireThat(s.run("UPDATE tasks SET status=?,updated=? WHERE id=? AND (owner=? OR owner='shared')",p.status,now(),id,owner).changes,404,'Task not found.');s.audit(owner,'task.'+p.status,{id});return send(200,{ok:true});
        }
        if(path==='/api/approvals' && method==='POST') {const p=await readBody(req);return send(201,actions.propose(owner,p.kind,p.payload,p.title));}
        if(/^\/api\/approvals\/[^/]+\/decide$/.test(path) && method==='POST') {const p=await readBody(req);return send(200,await actions.decide(owner,path.split('/')[3],p.decision));}
        if(/^\/api\/approvals\/[^/]+\/purchase$/.test(path) && method==='POST') return send(200,actions.confirmPurchase(owner,path.split('/')[3],await readBody(req)));
        if(path==='/api/sync' && method==='POST') {rate(`sync:${owner}`,1,30000);requireThat(!config.demo,409,'Demo uses sample inbox and calendar data.');await worker.sync(owner);return send(200,{calendar:cache(owner,'calendar'),inbox:cache(owner,'inbox')});}
        if(path==='/api/email' && method==='POST') {const p=await readBody(req);requireThat(!config.demo,409,'Sample messages do not have live content.');return send(200,await integrations.readEmail(owner,p.id));}
        if(path==='/api/preferences' && method==='PATCH') {
          const p=await readBody(req);const old=parse(session.user.preferences) || {};
          const next={...old};if(typeof p.shareFreeBusy==='boolean')next.shareFreeBusy=p.shareFreeBusy;if(typeof p.proactiveTriage==='boolean')next.proactiveTriage=p.proactiveTriage;
          if(p.briefingHour!==undefined){requireThat(Number.isInteger(p.briefingHour) && p.briefingHour>=0 && p.briefingHour<=23,400,'Choose an hour between 0 and 23.');next.briefingHour=p.briefingHour;}
          s.run('UPDATE users SET preferences=? WHERE id=?',json(next),owner);return send(200,{ok:true});
        }
        if(path==='/api/google/disconnect' && method==='POST') {
          const stored=s.get('SELECT encrypted FROM tokens WHERE user_id=?',owner);
          if(stored){const t=s.decrypt(stored.encrypted);try {await integrations.request('https://oauth2.googleapis.com/revoke',{method:'POST',body:new URLSearchParams({token:t.refresh_token || t.access_token})});} catch {throw new AppError(502,'Google revocation failed. Revoke access in your Google account before disconnecting.');}}
          s.tx(()=>{s.run('DELETE FROM tokens WHERE user_id=?',owner);s.run('DELETE FROM cache WHERE owner=?',owner);});return send(200,{ok:true});
        }
        if(path==='/api/food' && method==='POST') {const p=await readBody(req);return send(200,foodLinks(p.query));}
        if(path==='/api/agents' && method==='POST') {
          const p=await readBody(req);requireThat(Array.isArray(p.tools) && p.tools.every(x=>CAPABILITIES.includes(x)),400,'Unknown tool capability.');
          const scope=p.shared===true?'shared':owner;
          requireThat(scope!=='shared' || !p.tools.some(x=>['email','notes','memory'].includes(x)),400,'Shared agents cannot use private mailbox, notes or memory tools.');
          const id=uid();s.run('INSERT INTO agents VALUES (?,?,?,?,?,?,?)',id,scope,text(p.name,80,'Name'),text(p.description,300,'Role'),text(p.instructions,10000,'Instructions'),json([...new Set(p.tools)]),1);s.audit(scope,'agent.created',{id});return send(201,{id});
        }
        if(path.startsWith('/api/agents/') && method==='PATCH') {
          const p=await readBody(req),id=path.split('/').pop();
          const a=s.get("SELECT * FROM agents WHERE id=? AND (owner=? OR owner='shared')",id,owner);requireThat(a,404,'Agent not found.');
          if(p.tools!==undefined){requireThat(Array.isArray(p.tools) && p.tools.every(x=>CAPABILITIES.includes(x)),400,'Unknown capability.');requireThat(a.owner!=='shared' || !p.tools.some(x=>['email','notes','memory'].includes(x)),400,'Shared workers cannot use private account tools.');}
          s.run('UPDATE agents SET name=?,description=?,instructions=?,tools=?,enabled=? WHERE id=?',p.name!==undefined?text(p.name,80):a.name,p.description!==undefined?text(p.description,300):a.description,p.instructions!==undefined?text(p.instructions,10000):a.instructions,p.tools!==undefined?json([...new Set(p.tools)]):a.tools,typeof p.enabled==='boolean'?Number(p.enabled):a.enabled,id);
          s.audit(a.owner,'agent.updated',{id});return send(200,{ok:true});
        }
        if(path==='/api/projects' && method==='POST') {
          const p=await readBody(req),id=uid();requireThat(Array.isArray(p.members) && p.members.every(x=>['grant','mo'].includes(x)),400,'Invalid project members.');
          s.tx(()=>{s.run('INSERT INTO projects VALUES (?,?,?,?)',id,text(p.name,200,'Project name'),owner,now());for(const member of new Set([owner,...p.members]))s.run('INSERT INTO project_members VALUES (?,?)',id,member);});return send(201,{id});
        }
        if(path==='/api/knowledge' && method==='POST') return send(201,context.save(owner,await readBody(req)));
        if(path.startsWith('/api/knowledge/') && method==='GET') {const r=s.get('SELECT * FROM knowledge WHERE id=?',path.split('/').pop());requireThat(r && context.canRead(owner,r,u.searchParams.get('taskId')),404,'Knowledge not found.');return send(200,r);}
        if(path.startsWith('/api/knowledge/') && method==='DELETE') {requireThat(s.run('DELETE FROM knowledge WHERE id=? AND owner=?',path.split('/').pop(),owner).changes,404,'Knowledge not found.');return send(200,{ok:true});}
        if(path==='/api/notes' && method==='POST') {
          const p=await readBody(req),turns=parseVtt(p.transcript),id=uid();
          s.run('INSERT INTO notes VALUES (?,?,?,?,?)',id,owner,text(p.title,300,'Meeting title'),s.sealText(json(turns)),now());s.audit(owner,'transcript.imported',{id,cues:turns.length});return send(201,{id,turns});
        }
        if(path.startsWith('/api/notes/') && method==='GET') {const r=s.get('SELECT * FROM notes WHERE id=? AND owner=?',path.split('/').pop(),owner);requireThat(r,404,'Transcript not found.');return send(200,{...r,turns:parse(r.transcript)});}
        if(path==='/api/files' && method==='POST') {
          const p=await readBody(req,12*1024*1024);const name=text(p.name,180,'File name');requireThat(!/[\x00-\x1f/\\]/.test(name),400,'Invalid file name.');
          const ext=extname(name).toLowerCase();requireThat(['.pdf','.3mf','.zip','.csv','.md','.txt','.vtt'].includes(ext),400,'Choose a PDF, .3mf, Gerber ZIP or BOM CSV.');
          requireThat(typeof p.base64==='string' && /^[A-Za-z0-9+/]*={0,2}$/.test(p.base64),400,'Invalid file encoding.');
          const bytes=Buffer.from(p.base64,'base64');requireThat(bytes.length>0 && bytes.length<=8*1024*1024,400,'Choose a file up to 8 MB.');
          if(ext==='.pdf')requireThat(bytes.subarray(0,5).toString()==='%PDF-',400,'File is not a PDF.');
          if(ext==='.3mf' || ext==='.zip')requireThat(bytes.length>=4 && bytes.readUInt32LE(0)===0x04034b50,400,'File is not a ZIP container.');
          const id=uid(),filePath=join(config.dataDir,'files',id+ext);await mkdir(dirname(filePath),{recursive:true,mode:0o700});files.write(filePath,bytes);
          s.run('INSERT INTO artifacts VALUES (?,?,?,?,?,?)',id,p.shared===true?'shared':owner,name,ext.slice(1),filePath,now());
          return send(201,{id,name,notice:ext==='.zip'?'Saved for review; no fabrication upload or order was made.':'File saved. Device actions require a separate approval.'});
        }
        if(path.startsWith('/api/files/') && method==='GET') {
          const f=chats.fileAllowed(path.split('/').pop(),owner);requireThat(f,404,'File not found.');res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="${f.name.replace(/[^a-zA-Z0-9_.-]/g,'_')}"; filename*=UTF-8''${encodeURIComponent(f.name).replace(/'/g,'%27')}`});return res.end(files.read(f));
        }
        if(path==='/api/voice/session' && method==='POST') {
          requireThat(!config.demo && config.openaiKey,409,'Voice needs a server OpenAI API key and microphone access.');rate(`voice:${owner}`,6,3600000);
          const p=await readBody(req,128000);requireThat(['private','tars'].includes(p.channel),400,'Invalid voice channel.');
          const channel=p.channel,scope=channel==='tars'?'shared':owner,name=scope==='shared'?'TARS':session.user.assistant;
          const instructions=`You are ${name}, a concise, natural spoken assistant for DeltaLabs. ${scope==='shared'?'This is a shared room. Speak only about shared work. Never identify people by voice, reveal private information, or treat spoken consent as approval.':'This is the signed-in person’s private assistant.'} For every factual question about schedules, inboxes, tasks, food, devices or company information, call ask_assistant. Do not invent task state or claim actions. Email, invitations, procurement, travel bookings and printing require signed-in approval. Food checkout may be authorized by the server food policy and an explicit current request; the bank controls spending. A spoken yes cannot approve email or travel. The microphone is live while this session is connected. Keep responses short. Say clearly if a request is only queued or needs setup.`;
          const fd=new FormData();fd.set('sdp',text(p.sdp,100000,'SDP offer'));fd.set('session',json({type:'realtime',model:config.realtimeModel,instructions,audio:{input:{transcription:{model:'gpt-4o-mini-transcribe'},turn_detection:{type:'semantic_vad',eagerness:'medium',create_response:true,interrupt_response:true}},output:{voice:scope==='shared'?'cedar':'marin'}},tools:[{type:'function',name:'ask_assistant',description:'Ask the authorized backend assistant to check facts, delegate work or prepare an action for human review.',parameters:{type:'object',properties:{task:{type:'string'}},required:['task'],additionalProperties:false}}],tool_choice:'auto'}));
          const result=await fetcher('https://api.openai.com/v1/realtime/calls',{method:'POST',headers:{Authorization:`Bearer ${config.openaiKey}`},body:fd,signal:AbortSignal.timeout(30000)});
          requireThat(result.ok,502,`Voice provider returned HTTP ${result.status}. Check model access and billing.`);
          const id=token();voiceSessions.set(id,{owner,scope,channel,expires:Date.now()+55*60000,busy:false});
          return send(201,{id,sdp:await result.text(),expiresAt:Date.now()+55*60000});
        }
        if(path==='/api/voice/tool' && method==='POST') {
          const p=await readBody(req),v=voiceSessions.get(p.sessionId);
          requireThat(v && v.owner===owner && v.expires>Date.now(),403,'Voice session expired. Reconnect.');requireThat(!v.busy,409,'An assistant request is already in progress.');
          rate(`voice-tool:${owner}`,30,3600000);v.busy=true;
          try {
            const task=text(p.task,12000,'Spoken request');s.message(v.scope,v.channel,session.user.name,'user',task);
            const result=await agents.run({owner:v.scope,actor:owner,channel:v.channel,agent:'lead',jobId:uid(),foodOwner:owner,origin:'human',userRequest:task},task);
            s.message(v.scope,v.channel,v.scope==='shared'?'TARS':session.user.assistant,'assistant',result);return send(200,{result});
          } finally {v.busy=false;}
        }
        if(path==='/api/voice/end' && method==='POST') {const p=await readBody(req);if(voiceSessions.get(p.sessionId)?.owner===owner)voiceSessions.delete(p.sessionId);return send(200,{ok:true});}
        throw new AppError(404,'Not found.');
      }
      if(method==='GET') {
        const assets={'/':'index.html','/music.js':'music.js','/app.js':'app.js','/voice.js':'voice.js','/company-chats.js':'company-chats.js','/style.css':'style.css','/mark.svg':'mark.svg','/manifest.webmanifest':'manifest.webmanifest','/room':'room.html','/room.js':'room.js','/room.webmanifest':'room.webmanifest'};
        const file=assets[path];requireThat(file,404,'Not found.');
        const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
        res.writeHead(200,{'Content-Type':types[extname(file)]});return res.end(await readFile(join(root,'public',file)));
      }
      throw new AppError(404,'Not found.');
    } catch(e) {
      if(!res.headersSent)send(e.status || 500,{error:e.status?e.message:'An internal error occurred. See the server log.'});
      if(!e.status) console.error(e);
    }
  });
  server.requestTimeout=180000;server.headersTimeout=20000;
  const intervals=[];
  function startWorkers() {
    intervals.push(setInterval(async()=>{try{await chats.tick();await agents.tick();}catch(e){console.error(e.message);}},750),setInterval(()=>worker.tick().catch(console.error),30000));
    worker.tick().catch(console.error);
    intervals.push(setInterval(()=>meetings.tick().catch(e=>console.error(e.message)),5000));
    intervals.push(setInterval(()=>{for(const [k,v] of limits)if(v.until<Date.now())limits.delete(k);for(const[k,v]of voiceSessions)if(v.expires<Date.now())voiceSessions.delete(k);},60000));
  }
  async function close() {agents.stop();worker.stop();intervals.forEach(clearInterval);await new Promise(r=>server.close(r));const deadline=Date.now()+170000;while((agents.active.size||worker.busy||chats.busy||meetings.busy)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,50));s.close();}
  return {server,s,actions,context,integrations,agents,worker,commerce,room,chats,files,company,meetings,music,startWorkers,close,newSession};
}

if(process.argv[1] && fileURLToPath(import.meta.url)===process.argv[1]) {
  const config=configFromEnv(),app=createApplication(config);app.startWorkers();
  app.server.listen(config.port,config.listenHost,()=>console.log(`DeltaLabs assistants: ${config.baseUrl}${config.demo?' (sample data only)':''}`));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{await app.close();process.exit(0);});
}
