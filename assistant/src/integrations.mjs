import { randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError, requireThat, parse, json, now, hash } from './store.mjs';

export const OPTIONAL_GOOGLE_SCOPES=['https://www.googleapis.com/auth/directory.readonly','https://www.googleapis.com/auth/drive.readonly','https://www.googleapis.com/auth/drive.file'];
export const GOOGLE_SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/calendar.freebusy'];
export const safeEqual = (a,b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export function text(value, max = 2000, label = 'Text') { requireThat(typeof value === 'string' && value.trim() && value.length <= max, 400, `${label} is required (up to ${max} characters).`); return value.trim(); }
export function email(value) { const e = text(value, 254, 'Email'); requireThat(/^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(e),400,'Enter one valid email address.'); return e; }
export function date(value) { requireThat(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value) && Number.isFinite(Date.parse(value)) && /(?:Z|[+-]\d\d:\d\d)$/.test(value),400,'Use an ISO date and time with timezone.'); return new Date(value).toISOString(); }
export function timeWindow(start,end) { const a=date(start),b=date(end); requireThat(b>a && Date.parse(b)-Date.parse(a) <= 32*864e5,400,'Choose a window of at most 32 days.'); return [a,b]; }
export function purchasePayload(p) {
  requireThat(['amazon','jlcpcb','other'].includes(p.vendor),400,'Unsupported purchase provider.');
  const cents=Number(p.totalCents); requireThat(Number.isSafeInteger(cents) && cents>0 && cents<=10000000,400,'Enter the final total in cents, including tax and shipping.');
  const url=new URL(text(p.url,2000,'Checkout URL'));
  const hosts = {amazon:['amazon.com','www.amazon.com'],jlcpcb:['jlcpcb.com','www.jlcpcb.com'],other:['mcmaster.com','www.mcmaster.com','digikey.com','www.digikey.com','mouser.com','www.mouser.com']};
  requireThat(url.protocol==='https:' && hosts[p.vendor].includes(url.hostname) && !url.username && !url.password,400,'Choose an HTTPS checkout URL from the selected supplier.');
  return {vendor:p.vendor,totalCents:cents,url:url.href,description:text(p.description,2000,'Order details')};
}
export function emailPayload(p) {
  const subject=text(p.subject,500,'Subject'); requireThat(!/[\r\n]/.test(subject),400,'Subject cannot contain newlines.');
  return {to:email(p.to),subject,body:text(p.body,25000,'Email body'),threadId:p.threadId ? text(p.threadId,200) : '',replyMessageId:p.replyMessageId ? text(p.replyMessageId,200) : ''};
}
export function eventPayload(p) {
  const start=date(p.start),end=date(p.end); requireThat(end>start && Date.parse(end)-Date.parse(start)<=864e5,400,'Meeting must end after it starts, within 24 hours.');
  requireThat(Array.isArray(p.attendees) && p.attendees.length<=20,400,'At most 20 attendees.');
  return {title:text(p.title,500,'Meeting title'),start,end,attendees:[...new Set(p.attendees.map(email))],description:String(p.description || '').slice(0,4000)};
}
export function integrationClient(config,s,fetcher=fetch) {
  async function request(url,options={}) {
    let response;
    try { response=await fetcher(url,{...options,signal:options.signal || AbortSignal.timeout(25000)}); }
    catch(e) { throw new AppError(502,'Provider did not return a result. Check its status before retrying any action.'); }
    const body=await response.text();
    if (!response.ok) {const error=new AppError(response.status===401?409:502, response.status===401?'Reconnect this provider.':`Provider returned HTTP ${response.status}. No success was recorded.`);error.providerStatus=response.status;throw error;}
    return body ? parse(body) || body : {};
  }
  const saveToken=(owner,value) => s.run('INSERT INTO tokens VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET encrypted=excluded.encrypted,updated=excluded.updated',owner,s.encrypt(value),now());
  async function token(owner) {
    requireThat(!config.demo,409,'Demo mode cannot access provider accounts.');
    const stored=s.get('SELECT encrypted FROM tokens WHERE user_id=?',owner);
    requireThat(stored,409,'Connect Google in Settings first.');
    const t=s.decrypt(stored.encrypted);
    if(t.expires_at>Date.now()+60000) return t.access_token;
    requireThat(t.refresh_token,409,'Reconnect Google to enable background access.');
    const next=await request('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:config.googleClientId,client_secret:config.googleClientSecret,refresh_token:t.refresh_token,grant_type:'refresh_token'})});
    saveToken(owner,{...t,...next,expires_at:Date.now()+Number(next.expires_in || 3600)*1000});
    return next.access_token;
  }
  async function google(owner,url,options={}) {
    const accessToken=await token(owner);
    return request(url,{...options,headers:{'Authorization':`Bearer ${accessToken}`,'Content-Type':'application/json',...options.headers}});
  }
  async function listInbox(owner) {
    const list=await google(owner,'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=15&q='+encodeURIComponent('in:inbox -category:promotions -category:social'));
    const entries=await Promise.all((list.messages || []).map(async x=> {
      const m=await google(owner,`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(x.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
      const h=name=>m.payload?.headers?.find(h=>h.name.toLowerCase()===name.toLowerCase())?.value || '';
      return {id:m.id,threadId:m.threadId,from:h('From'),subject:h('Subject'),snippet:m.snippet || '',date:h('Date'),unread:m.labelIds?.includes('UNREAD')};
    }));
    return entries;
  }
  async function readEmail(owner,id) {
    const m=await google(owner,`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(text(id,200))}?format=full`);
    function plain(part) { if(part.mimeType==='text/plain' && part.body?.data) return Buffer.from(part.body.data,'base64url').toString('utf8'); return (part.parts || []).map(plain).filter(Boolean).join('\n'); }
    return {id:m.id,threadId:m.threadId,labelIds:m.labelIds || [],headers:m.payload?.headers?.filter(x=>['from','to','subject','date','message-id','references'].includes(x.name.toLowerCase())),body:plain(m.payload || {}).slice(0,25000) || m.snippet};
  }
  async function syncInboxHistory(owner) {
    const row=s.get("SELECT payload FROM cache WHERE owner=? AND kind='gmail_cursor'",owner),cursor=parse(row?.payload);
    if(!cursor?.historyId) {
      const profile=await google(owner,'https://gmail.googleapis.com/gmail/v1/users/me/profile');
      requireThat(profile.historyId,502,'Google did not provide a mailbox history cursor.');
      s.run('INSERT INTO cache VALUES (?,?,?,?,?) ON CONFLICT(owner,kind) DO UPDATE SET payload=excluded.payload,updated=excluded.updated,error=NULL',owner,'gmail_cursor',json({historyId:profile.historyId}),now(),null);
      return {initialized:true,added:0};
    }
    const params=new URLSearchParams({startHistoryId:cursor.historyId,historyTypes:'messageAdded',maxResults:'100'});
    if(cursor.pageToken)params.set('pageToken',cursor.pageToken);
    let data;
    try {data=await google(owner,'https://gmail.googleapis.com/gmail/v1/users/me/history?'+params);}
    catch(error) {
      if(error.providerStatus!==404)throw error;
      s.run("DELETE FROM cache WHERE owner=? AND kind='gmail_cursor'",owner);
      await syncInboxHistory(owner);
      return {gap:true,added:0};
    }
    const ids=new Set();
    for(const event of data.history || []) for(const added of event.messagesAdded || []) {
      const m=added.message;
      if(m?.id && m.labelIds?.includes('INBOX'))ids.add(m.id);
      else if(m?.id && !m.labelIds) {
        const metadata=await google(owner,`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=minimal`);
        if(metadata.labelIds?.includes('INBOX'))ids.add(m.id);
      }
    }
    s.tx(()=>{
      for(const id of ids)s.run('INSERT OR IGNORE INTO inbox_events(owner,message_id,created) VALUES (?,?,?)',owner,id,now());
      const next=data.nextPageToken?{historyId:cursor.historyId,pageToken:data.nextPageToken}:{historyId:data.historyId || cursor.historyId};
      s.run("UPDATE cache SET payload=?,updated=?,error=NULL WHERE owner=? AND kind='gmail_cursor'",json(next),now(),owner);
    });
    return {added:ids.size,more:!!data.nextPageToken};
  }
  async function events(owner,start,end) {
    const [a,b]=timeWindow(start,end);
    const data=await google(owner,'https://www.googleapis.com/calendar/v3/calendars/primary/events?'+new URLSearchParams({timeMin:a,timeMax:b,singleEvents:'true',orderBy:'startTime',maxResults:'100'}));
    return (data.items || []).filter(e=>e.status!=='cancelled').map(e=>({id:e.id,title:e.summary || 'Untitled meeting',start:e.start?.dateTime || e.start?.date,end:e.end?.dateTime || e.end?.date,url:e.htmlLink,location:e.location}));
  }
  async function availability(start,end,ids) {
    const [a,b]=timeWindow(start,end);
    const users=s.all('SELECT id,name,email,preferences FROM users').filter(u=>ids.includes(u.id));
    return Promise.all(users.map(async u=> {
      if(parse(u.preferences)?.shareFreeBusy===false) return {member:u.name,status:'not_shared',busy:[]};
      try {
        const result=await google(u.id,'https://www.googleapis.com/calendar/v3/freeBusy',{method:'POST',body:json({timeMin:a,timeMax:b,items:[{id:'primary'}]})});
        const cal=result.calendars?.primary;
        if(!cal || cal.errors?.length) return {member:u.name,status:'unavailable',busy:[]};
        return {member:u.name,status:'connected',busy:cal.busy || []};
      } catch(e) { return {member:u.name,status:'not_connected',busy:[]}; }
    }));
  }
  async function sendEmail(owner,p,id) {
    const u=s.user(owner), d=emailPayload(p);
    const reply=d.replyMessageId ? await readEmail(owner,d.replyMessageId) : null;
    const messageId=reply?.headers?.find(x=>x.name.toLowerCase()==='message-id')?.value;
    const refs=reply?.headers?.find(x=>x.name.toLowerCase()==='references')?.value;
    const safeHeader=v=>String(v || '').replace(/[\r\n]/g,'');
    const headers=[`From: ${email(u.email)}`,`To: ${d.to}`,`Subject: =?UTF-8?B?${Buffer.from(d.subject).toString('base64')}?=`,`Message-ID: <${id}@assistants.deltalabs.invalid>`,'MIME-Version: 1.0','Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64'];
    if(messageId) headers.push(`In-Reply-To: ${safeHeader(messageId)}`,`References: ${safeHeader([refs,messageId].filter(Boolean).join(' '))}`);
    const raw=Buffer.from(headers.join('\r\n')+'\r\n\r\n'+Buffer.from(d.body).toString('base64').match(/.{1,76}/g).join('\r\n')).toString('base64url');
    return google(owner,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',body:json({raw,...(reply?.threadId?{threadId:reply.threadId}:{})})});
  }
  async function createEvent(owner,p,id) {
    const d=eventPayload(p);
    // Google accepts base32hex event IDs; UUID hex is a subset. This prevents duplicate inserts.
    return google(owner,'https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all',{method:'POST',body:json({id:id.replace(/-/g,''),summary:d.title,description:d.description,start:{dateTime:d.start},end:{dateTime:d.end},attendees:d.attendees.map(email=>({email}))})});
  }
  return {request,google,saveToken,token,listInbox,readEmail,syncInboxHistory,events,availability,sendEmail,createEvent};
}

export function foodLinks(query) {
  const q=encodeURIComponent(text(query,200,'Food search'));
  return {mode:'checkout_handoff',notice:'Open a provider, confirm your current delivery address, menu, total and checkout. No order has been placed.',providers:[{name:'DoorDash',url:`https://www.doordash.com/search/store/${q}/`},{name:'Uber Eats',url:`https://www.ubereats.com/search?q=${q}`},{name:'Grubhub',url:`https://www.grubhub.com/search?queryText=${q}`} ]};
}

export function parseVtt(input) {
  const content=text(input,200000,'Transcript').replace(/\r/g,'');
  const blocks=content.split(/\n\s*\n/);
  const turns=[];
  for(const b of blocks) {
    const lines=b.split('\n'), index=lines.findIndex(l=>/\d\d:\d\d(?::\d\d)?[.,]\d{3}\s+-->/.test(l));
    if(index<0) continue;
    const stamp=lines[index].split(/\s+-->/)[0], raw=lines.slice(index+1).join(' ').replace(/<v\s+([^>]+)>/g,'$1: ').replace(/<[^>]*>/g,'').trim();
    if(!raw) continue;
    const colon=raw.indexOf(':');
    const speaker=colon>0 && colon<70 ? raw.slice(0,colon) : 'Unattributed';
    turns.push({timestamp:stamp,speaker,text:speaker==='Unattributed'?raw:raw.slice(colon+1).trim()});
  }
  requireThat(turns.length>0,400,'No timestamped VTT cues found. Upload a Zoom .vtt transcript.');
  return turns;
}
