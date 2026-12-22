import { uid, now, json, parse, requireThat, AppError } from './store.mjs';
import { emailPayload,eventPayload,purchasePayload,text } from './integrations.mjs';

export function actionService(config,s,integrations) {
  const month=() => new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit'}).format(new Date());
  const budget=() => ({limitCents:config.monthlyLimit,usedCents:s.get("SELECT COALESCE(SUM(cents),0) AS total FROM ledger WHERE month=? AND status IN ('reserved','purchased')",month()).total,month:month()});
  function propose(owner,kind,p,title) {
    requireThat(owner!=='tars'&&s.user(owner)?.email.endsWith('@getdeltalabs.com'),403,'A named person must own this approval.');
    let payload;
    if(kind==='email') payload=emailPayload(p);
    else if(kind==='event') payload=eventPayload(p);
    else if(kind==='purchase') payload=purchasePayload(p);
    else if(kind==='print' || kind==='bambu') {
      const f=s.get('SELECT * FROM artifacts WHERE id=? AND (owner=? OR owner=?)',p.artifactId,owner,'shared');
      requireThat(f,404,'File not found in this workspace.');
      requireThat(kind==='print'?f.type==='pdf':f.type==='3mf',400,'Choose a PDF for office printing or a .3mf file for Bambu Studio.');
      payload={artifactId:f.id,name:f.name,bridgeAction:kind==='bambu'?'open_in_bambu_studio':'print_pdf'};
    } else throw new AppError(400,'Unsupported action.');
    const id=uid();
    s.run('INSERT INTO approvals(id,owner,kind,title,payload,created,expires) VALUES (?,?,?,?,?,?,?)',id,owner,kind,text(title || `Review ${kind}`,500),json(payload),now(),Date.now()+24*3600e3);
    s.audit(owner,'approval.proposed',{id,kind});
    return {id,status:'pending',notice:'Awaiting this person’s approval in the app. Nothing has been sent, purchased or printed.'};
  }
  async function decide(owner,id,decision) {
    requireThat(['approve','reject'].includes(decision),400,'Choose approve or reject.');
    const a=s.get('SELECT * FROM approvals WHERE id=? AND owner=?',id,owner);
    requireThat(a,404,'Approval not found.'); requireThat(a.status==='pending',409,'This request has already been handled.');
    requireThat(a.expires>Date.now(),409,'This approval expired. Create a new request.');
    if(decision==='reject') { s.run("UPDATE approvals SET status='rejected' WHERE id=? AND status='pending'",id); s.audit(owner,'approval.rejected',{id}); return {status:'rejected'}; }
    const p=parse(a.payload);
    if(config.demo) {
      s.run("UPDATE approvals SET status='demo_approved',result=? WHERE id=? AND status='pending'",json({message:'Demo only. No external action took place.'}),id);
      return {status:'demo_approved',message:'Demo only. No external action took place.'};
    }
    if(a.kind==='purchase') {
      s.tx(()=>{
        if(p.vendor==='amazon') { const b=budget(); requireThat(b.usedCents+p.totalCents<=b.limitCents,409,'This exceeds the shared monthly Amazon limit, including reserved orders.'); }
        requireThat(s.run("UPDATE approvals SET status='checkout_ready' WHERE id=? AND status='pending'",id).changes===1,409,'Already handled.');
        if(p.vendor==='amazon') s.run('INSERT INTO ledger VALUES (?,?,?,?,?,?)',id,owner,month(),p.totalCents,'reserved',null);
        s.audit(owner,'purchase.reserved',{id,cents:p.totalCents,vendor:p.vendor});
      });
      return {status:'checkout_ready',url:p.url,message:'Budget reserved. Complete checkout with the supplier, then record the actual final total and confirmation.'};
    }
    if(a.kind==='print' || a.kind==='bambu') {
      requireThat(config.bridgeToken.length>=32,409,'Set up the office bridge before approving device jobs.');
      const heartbeat=s.get("SELECT created FROM notices WHERE key='bridge.heartbeat'");
      requireThat(heartbeat && Date.now()-Date.parse(heartbeat.created)<90000,409,'The office bridge is offline. Start it before approving.');
      s.tx(()=>{
        requireThat(s.run("UPDATE approvals SET status='queued' WHERE id=? AND status='pending'",id).changes===1,409,'Already handled.');
        s.run('INSERT INTO bridge_jobs VALUES (?,?,?,?,?,?,?,?)',id,owner,p.artifactId,a.kind,'queued',now(),now(),null);
      });
      return {status:'queued',message:a.kind==='bambu'?'Queued to open in Bambu Studio. Review slicing and start the print there.':'Queued for the configured office printer.'};
    }
    requireThat(s.run("UPDATE approvals SET status='executing' WHERE id=? AND status='pending'",id).changes===1,409,'Already handled.');
    s.audit(owner,'approval.accepted',{id,kind:a.kind});
    try {
      const result=a.kind==='email' ? await integrations.sendEmail(owner,p,id) : await integrations.createEvent(owner,p,id);
      s.run("UPDATE approvals SET status='completed',result=? WHERE id=?",json({providerId:result.id,url:result.htmlLink}),id);
      s.audit(owner,'action.completed',{id,kind:a.kind,providerId:result.id});
      return {status:'completed',providerId:result.id};
    } catch(e) {
      // A timeout may occur after a provider accepts an action. Never auto retry.
      s.run("UPDATE approvals SET status='uncertain',result=? WHERE id=?",json({message:e.message}),id);
      s.audit(owner,'action.uncertain',{id,kind:a.kind});
      throw new AppError(502,`Result is uncertain. Check ${a.kind==='email'?'Sent in Gmail':'Google Calendar'} before making a new request.`);
    }
  }
  function confirmPurchase(owner,id,input) {
    const a=s.get("SELECT * FROM approvals WHERE id=? AND owner=? AND status='checkout_ready'",id,owner);
    requireThat(a,404,'No open checkout reservation found.');
    const p=parse(a.payload);
    if(input.cancel===true) {
      s.tx(()=>{s.run("UPDATE approvals SET status='cancelled' WHERE id=?",id);s.run("UPDATE ledger SET status='cancelled' WHERE approval_id=?",id);});
      s.audit(owner,'purchase.cancelled',{id}); return {status:'cancelled'};
    }
    const reference=text(input.reference,500,'Order confirmation');
    const total=Number(input.totalCents);
    requireThat(Number.isSafeInteger(total) && total>0,400,'Enter the actual total including tax and shipping.');
    s.tx(()=>{
      if(p.vendor==='amazon') {
        const entry=s.get('SELECT * FROM ledger WHERE approval_id=?',id);
        requireThat(entry,409,'Reservation missing.');
        const used=s.get("SELECT COALESCE(SUM(cents),0) AS total FROM ledger WHERE month=? AND status IN ('reserved','purchased') AND approval_id<>?",entry.month,id).total;
        // Preserve true accounting even if someone paid an over-limit total externally.
        s.run("UPDATE ledger SET cents=?,status='purchased',reference=? WHERE approval_id=?",total,reference,id);
        s.audit(owner,used+total>config.monthlyLimit?'purchase.over_limit_recorded':'purchase.confirmed',{id,totalCents:total});
      }
      s.run("UPDATE approvals SET status='ordered',result=? WHERE id=?",json({reference,totalCents:total,confirmedBy:owner,source:'human_confirmation'}),id);
    });
    return {status:'ordered',message:'Recorded from your confirmation; tracking is not automatically connected.'};
  }
  return {propose,decide,budget,confirmPurchase};
}
