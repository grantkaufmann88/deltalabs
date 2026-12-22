import { uid, now, json, parse, requireThat } from './store.mjs';
import { text } from './integrations.mjs';

export function contextService(s) {
  function canRead(principal,record,taskId=null) {
    if(record.scope==='company') return true;
    if(record.scope==='private') return principal!=='shared' && record.owner===principal;
    if(record.scope==='project') return principal!=='shared' && !!s.get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?',record.scope_id,principal);
    if(record.scope==='task') {
      if(record.scope_id!==taskId) return false;
      const task=s.get('SELECT owner FROM tasks WHERE id=?',taskId);
      return task && (task.owner===principal || task.owner==='shared');
    }
    return false;
  }
  function list(principal,taskId=null) {
    // A row is checked before any content is passed to a model or returned to a client.
    return s.all('SELECT * FROM knowledge ORDER BY updated DESC').filter(r=>canRead(principal,r,taskId));
  }
  function retrieve(principal,query,taskId=null) {
    const words=String(query).toLowerCase().match(/[a-z0-9]{3,}/g) || [];
    return list(principal,taskId).map(r=>({...r,score:words.reduce((n,w)=>n+(r.title+' '+r.content).toLowerCase().includes(w),0)}))
      .filter(r=>r.score>0).sort((a,b)=>b.score-a.score).slice(0,6).map(({score,...r})=>({...r,content:r.content.slice(0,6000)}));
  }
  function save(principal,input) {
    const scope=input.scope || 'private';
    requireThat(['private','company','project','task'].includes(scope),400,'Invalid knowledge scope.');
    requireThat(principal!=='shared' || scope==='company',403,'TARS can store shared company knowledge only.');
    if(scope==='project') requireThat(s.get('SELECT 1 FROM project_members WHERE project_id=? AND user_id=?',input.scopeId,principal),403,'Project access required.');
    if(scope==='task') requireThat(s.get('SELECT 1 FROM tasks WHERE id=? AND (owner=? OR owner=?)',input.scopeId,principal,'shared'),403,'Task access required.');
    const id=uid();
    s.run('INSERT INTO knowledge VALUES (?,?,?,?,?,?,?,?)',id,principal,scope,input.scopeId || null,text(input.title,200,'Title'),text(input.content,40000,'Knowledge'),text(input.source,2000,'Source'),now());
    s.audit(principal,'knowledge.created',{id,scope}); return {id};
  }
  function createTask(owner,title,due,source,claimKey=null,assignee=null) {
    title=text(title,1000,'Task'); source=text(source,2000,'Source');
    requireThat(!due || Number.isFinite(Date.parse(due)),400,'Invalid task due date.');
    return s.tx(()=>{
      if(claimKey) {const existing=s.get('SELECT task_id,claimed_by FROM claims WHERE key=?',claimKey); if(existing) return {id:existing.task_id,owner:existing.claimed_by,existing:true};}
      const responsible=owner==='shared'?(assignee || 'grant'):owner;
      requireThat(responsible!=='tars'&&s.get('SELECT 1 FROM users WHERE id=?',responsible),400,'Choose one responsible company member.');
      const id=uid(); s.run('INSERT INTO tasks(id,owner,title,due,source,created,assignee,updated) VALUES (?,?,?,?,?,?,?,?)',id,owner,title,due || null,source,now(),responsible,now());
      if(claimKey) s.run('INSERT INTO claims VALUES (?,?,?,?)',claimKey,id,owner,now());
      return {id,owner,status:'open'};
    });
  }
  return {canRead,list,retrieve,save,createTask};
}
