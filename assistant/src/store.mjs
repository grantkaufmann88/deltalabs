import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID, randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { SPECIALISTS } from './profiles.mjs';

export const uid = () => randomUUID();
export const now = () => new Date().toISOString();
export const hash = value => createHash('sha256').update(value).digest('hex');
export const json = value => JSON.stringify(value);
export const parse = value => { try { return JSON.parse(value); } catch { return null; } };
export class AppError extends Error { constructor(status, message) { super(message); this.status = status; } }
export const requireThat = (ok, status, message) => { if (!ok) throw new AppError(status, message); };

export function openStore(config) {
  mkdirSync(config.dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(config.dataDir, 'assistants.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL, assistant TEXT NOT NULL, google_sub TEXT UNIQUE, preferences TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS oauth_states (id TEXT PRIMARY KEY, verifier TEXT NOT NULL, intent TEXT NOT NULL, user_id TEXT, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS tokens (user_id TEXT PRIMARY KEY REFERENCES users(id), encrypted TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, channel TEXT NOT NULL, owner TEXT NOT NULL, sender TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, due TEXT, status TEXT NOT NULL DEFAULT 'open', source TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS approvals (id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created TEXT NOT NULL, expires INTEGER NOT NULL, result TEXT);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, channel TEXT NOT NULL, agent TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, error TEXT);
    CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL, instructions TEXT NOT NULL, tools TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, transcript TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS artifacts (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, path TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ledger (approval_id TEXT PRIMARY KEY REFERENCES approvals(id), owner TEXT NOT NULL, month TEXT NOT NULL, cents INTEGER NOT NULL, status TEXT NOT NULL, reference TEXT);
    CREATE TABLE IF NOT EXISTS bridge_jobs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, artifact_id TEXT NOT NULL REFERENCES artifacts(id), kind TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, result TEXT);
    CREATE TABLE IF NOT EXISTS audit (id TEXT PRIMARY KEY, owner TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS notices (key TEXT PRIMARY KEY, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS knowledge (id TEXT PRIMARY KEY, owner TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT, title TEXT NOT NULL, content TEXT NOT NULL, source TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_members (project_id TEXT NOT NULL REFERENCES projects(id), user_id TEXT NOT NULL REFERENCES users(id), PRIMARY KEY(project_id,user_id));
    CREATE TABLE IF NOT EXISTS claims (key TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id), claimed_by TEXT NOT NULL, created TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cache (owner TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, updated TEXT NOT NULL, error TEXT, PRIMARY KEY(owner,kind));
    CREATE TABLE IF NOT EXISTS inbox_events (owner TEXT NOT NULL, message_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created TEXT NOT NULL, PRIMARY KEY(owner,message_id));
    CREATE TABLE IF NOT EXISTS room_devices (id TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, label TEXT NOT NULL, created TEXT NOT NULL, seen TEXT, revoked INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS room_pairings (id TEXT PRIMARY KEY, secret_hash TEXT NOT NULL, code_hash TEXT NOT NULL, label TEXT NOT NULL, expires INTEGER NOT NULL, credential TEXT, delivered INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS room_announcements (id TEXT PRIMARY KEY, content TEXT NOT NULL, created TEXT NOT NULL, source TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS locations (owner TEXT PRIMARY KEY, encrypted TEXT NOT NULL, updated TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS food_profiles (owner TEXT PRIMARY KEY, encrypted TEXT NOT NULL, shared INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS commerce (id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL, result TEXT, provider_id TEXT, total_cents INTEGER, currency TEXT, expires INTEGER, created TEXT NOT NULL, updated TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS live_results (id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS team_messages (id TEXT PRIMARY KEY, sender_id TEXT NOT NULL REFERENCES users(id), recipient_id TEXT REFERENCES users(id), content TEXT NOT NULL, created TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS messages_channel ON messages(owner, channel, created);
    CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, created);
  `);
  const taskColumns=db.prepare('PRAGMA table_info(tasks)').all().map(x=>x.name);
  if(!taskColumns.includes('assignee'))db.exec('ALTER TABLE tasks ADD COLUMN assignee TEXT');
  if(!taskColumns.includes('updated'))db.exec('ALTER TABLE tasks ADD COLUMN updated TEXT');
  const jobColumns=db.prepare('PRAGMA table_info(jobs)').all().map(x=>x.name);
  if(!jobColumns.includes('origin'))db.exec("ALTER TABLE jobs ADD COLUMN origin TEXT NOT NULL DEFAULT 'human'");
  const inboxColumns=db.prepare('PRAGMA table_info(inbox_events)').all().map(x=>x.name);
  if(!inboxColumns.includes('attempts'))db.exec('ALTER TABLE inbox_events ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0');
  if(!inboxColumns.includes('retry_at'))db.exec('ALTER TABLE inbox_events ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0');
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => decodeRecord(db.prepare(sql).get(...args),sql);
  const all = (sql, ...args) => db.prepare(sql).all(...args).map(row=>decodeRecord(row,sql));
  let txDepth=0,savepoint=0;
  const tx = fn => {const nested=txDepth>0,name='nested_'+(++savepoint);db.exec(nested?'SAVEPOINT '+name:'BEGIN IMMEDIATE');txDepth++;try{const value=fn();db.exec(nested?'RELEASE '+name:'COMMIT');return value;}catch(e){db.exec(nested?'ROLLBACK TO '+name:'ROLLBACK');if(nested)db.exec('RELEASE '+name);throw e;}finally{txDepth--;}};
  const encrypt = value => {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', config.encryptionKey, iv);
    const ciphertext = Buffer.concat([cipher.update(json(value)), cipher.final()]);
    return json({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: ciphertext.toString('base64') });
  };
  const decrypt = value => {
    const v = parse(value); const cipher = createDecipheriv('aes-256-gcm', config.encryptionKey, Buffer.from(v.iv, 'base64'));
    cipher.setAuthTag(Buffer.from(v.tag, 'base64'));
    return parse(Buffer.concat([cipher.update(Buffer.from(v.data, 'base64')), cipher.final()]).toString());
  };
  const sealText=value=>'dlsec1:'+encrypt(String(value));
  function decodeRecord(row,sql){if(!row||!/\b(messages|team_messages|jobs|notes)\b/i.test(sql))return row;for(const key of ['content','prompt','transcript'])if(typeof row[key]==='string'&&row[key].startsWith('dlsec1:'))row[key]=decrypt(row[key].slice(7));return row;}
  for(const [table,column] of [['messages','content'],['team_messages','content'],['jobs','prompt'],['notes','transcript']])for(const row of db.prepare(`SELECT id,${column} AS value FROM ${table}`).all())if(!row.value.startsWith('dlsec1:'))db.prepare(`UPDATE ${table} SET ${column}=? WHERE id=?`).run(sealText(row.value),row.id);
  const audit = (owner, action, details = {}) => run('INSERT INTO audit VALUES (?,?,?,?,?)', uid(), owner, action, json(details), now());
  let messageSink=null;
  const message = (owner, channel, sender, role, content) => {
    const id = uid(); run('INSERT INTO messages VALUES (?,?,?,?,?,?,?)', id, channel, owner, sender, role, sealText(String(content).slice(0, 32000)), now()); messageSink?.(owner,channel,sender,role,String(content).slice(0,32000),id); return id;
  };
  const user = id => get('SELECT id,name,email,assistant,preferences FROM users WHERE id=?', id);
  for (const member of config.members) run(`INSERT INTO users(id,name,email,assistant) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,email=excluded.email,assistant=excluded.assistant`, member.id, member.name, member.email, member.assistant);
  run("INSERT OR IGNORE INTO users(id,name,email,assistant) VALUES ('tars','TARS','','TARS')");
  // Never blindly replay a possibly completed external action after restart.
  run("UPDATE approvals SET status='uncertain',result=? WHERE status='executing'", json({ message: 'Service restarted during action. Check the provider before trying again.' }));
  run("UPDATE jobs SET status='interrupted',error='Service restarted. Resubmit if still needed.' WHERE status='running'");
  run("UPDATE bridge_jobs SET status='uncertain',result='Bridge was interrupted; check device before resubmitting.' WHERE status='claimed'");
  run("UPDATE commerce SET status='uncertain',result=?,updated=? WHERE status='submitting'",json({message:'Service restarted during checkout or booking. Reconcile with the provider before trying again.'}),now());
  return { db, run, get, all, tx, encrypt, decrypt, audit, message, user, sealText, setMessageSink:fn=>{messageSink=fn;}, close: () => db.close() };
}

export const DEFAULT_SPECIALISTS = [
  ['secretary', 'Secretary', 'Inbox, meetings & follow-through', 'Summarize inbox threads, prepare concise replies, find scheduling options, extract commitments with evidence. Never send mail yourself.', ['tasks','calendar','email','notes']],
  ['food', 'Food & drinks', 'Preferences, options & checkout', 'Learn stated dietary preferences and budget. Ask about allergies before recommending. Use current user-provided location. Never invent menus, prices, ETAs or an order confirmation. Offer provider checkout links when live access is unavailable.', ['tasks','food','memory']],
  ['hardware', 'Hardware', 'Parts, PCB fabrication & printing', 'Help with BOMs, parts, fabrication checks and purchases. Amazon is limited to a shared $100 per calendar month inclusive of tax and shipping. JLCPCB and 3D printing require human review. Never claim a file was fabricated or printed without device confirmation.', ['tasks','purchase','files']],
  ['software', 'Software', 'Research, architecture & review', 'Help design and review software. You have no shell or repository write tool in this app. Provide concrete code or tasks; never claim unperformed deployments or tests.', ['tasks']],
  ['music', 'Music', 'Find the right soundtrack', 'Recommend music based on shared room context and stated preferences. Offer Spotify search links. Playback is not connected.', ['music','memory']],
];

export function seedAgents(s) {
  for (const owner of [...s.all("SELECT id FROM users WHERE id<>'tars'").map(x=>x.id),'shared']) for (const [id,name,description,instructions,tools] of SPECIALISTS) {
    const allowed = owner === 'shared' ? tools.filter(x => !['email','memory','notes'].includes(x)) : tools;
    s.run('INSERT OR IGNORE INTO agents(id,owner,name,description,instructions,tools) VALUES (?,?,?,?,?,?)', `${owner}-${id}`, owner, name, description, instructions, json(allowed));
    const old=DEFAULT_SPECIALISTS.find(x=>x[0]===id);
    if(old)s.run('UPDATE agents SET name=?,description=?,instructions=?,tools=? WHERE id=? AND instructions=?',name,description,instructions,json(allowed),`${owner}-${id}`,old[3]);
  }
}
