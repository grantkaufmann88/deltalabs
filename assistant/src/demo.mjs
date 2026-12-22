import { now,json,uid } from './store.mjs';

export function seedDemo(s,actions,context) {
  if(s.get("SELECT 1 FROM notices WHERE key='demo.seeded.v2'")) return;
  if(s.get("SELECT 1 FROM notices WHERE key='demo.seeded'")){s.message('grant','private','Jarvis','assistant','The workspace is now centered on our conversation. Ask me about your day, food, a ride, or flights. Decisions that need you appear here.');s.run("INSERT INTO notices VALUES ('demo.seeded.v2',?)",now());return;}
  const later=(hours)=>new Date(Date.now()+hours*3600000).toISOString();
  s.message('grant','private','Jarvis','assistant','Morning, Grant. You have a prototype sync with Mo coming up, and a supplier reply ready for your review below.\n\nI’m keeping an eye on the follow-through. Tell me what else you need.\n\nThis is a sample workspace; live accounts are not connected.');
  s.message('mo','private','Ultron','assistant','Welcome, Mo. This is your private workspace. Your conversations stay separate from Grant’s. Shared coordination happens with TARS.\n\nThis preview uses sample data.');
  s.message('shared','tars','TARS','assistant','Room ready.\n\nI coordinate shared work for Grant and Mo: schedules, food, deliveries, and office devices. Private details stay with Jarvis and Ultron.\n\nTry a shared request here, or open Room mode.');
  s.message('shared','team','Grant','user','A shared place to keep the office moving.');
  s.run('INSERT INTO team_messages VALUES (?,?,?,?,?)',uid(),'mo',null,'I’ll bring the enclosure measurements to the prototype sync.',now());
  context.createTask('grant','Review the reply to the prototype supplier',later(5),'Sample workflow · secretary');
  context.createTask('shared','Confirm the enclosure dimensions with Mo',later(8),'Sample meeting · 04:12 · Grant');
  context.save('grant',{scope:'company',title:'How we work',content:'Grant’s assistant is Jarvis. Mo’s assistant is Ultron. TARS coordinates shared room requests. Every outgoing email requires approval. Amazon has a shared $100 monthly budget including tax and shipping.',source:'User requirements · December 22, 2026'});
  actions.propose('grant','email',{to:'supplier@example.com',subject:'Re: Prototype lead time',body:'Thanks for the update. Can you confirm the lead time for five prototype units and send the revised quote?\n\nBest,\nGrant'},'Reply to prototype supplier');
  for(const owner of ['grant','mo']) {
    s.run('INSERT OR REPLACE INTO cache VALUES (?,?,?,?,?)',owner,'calendar',json([{id:`sample-${owner}`,title:owner==='grant'?'Prototype sync with Mo':'Prototype sync with Grant',start:later(2),end:later(2.5),location:'DeltaLabs · sample event'}]),now(),null);
    s.run('INSERT OR REPLACE INTO cache VALUES (?,?,?,?,?)',owner,'inbox',json(owner==='grant'?[{id:'sample-email',from:'Prototype supplier <supplier@example.com>',subject:'Updated prototype lead time',snippet:'Thanks for sending over the revised dimensions. We can…',date:now(),unread:true}]:[]),now(),null);
  }
  s.run('INSERT INTO notices VALUES (?,?)','demo.seeded.v2',now());
}
