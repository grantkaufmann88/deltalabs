// Build a standalone, synthetic-data UI preview. This is NOT the live backend.
import { readFile,writeFile,mkdir,mkdtemp,rm } from 'node:fs/promises';
import { dirname,join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createApplication } from './server.mjs';
import { configFromEnv } from './config.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const temp=await mkdtemp(join(tmpdir(),'dl-preview-'));
const config=configFromEnv({DEMO_MODE:'true',NODE_ENV:'development',DATA_DIR:temp});
const app=createApplication(config);app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
const fixtures={};
for(const id of ['grant','mo']){
  let cookie;app.newSession(id,{setHeader:(k,v)=>{cookie=v.split(';')[0];}});
  fixtures[id]=await fetch(`http://127.0.0.1:${app.server.address().port}/api/state`,{headers:{Cookie:cookie}}).then(r=>r.json());
  fixtures[id].csrf='preview-only';
  fixtures[id].chatMessages=Object.fromEntries(app.chats.list(id).map(c=>[c.id,app.chats.visibleMessages(c.id,id)]));
  fixtures[id].knowledgeFull=app.context.list(id);
}
fixtures.room=app.room.roomState('preview-only');
await app.close();await rm(temp,{recursive:true,force:true});
const css=await readFile(join(root,'public/style.css'),'utf8');
const companyChats=await readFile(join(root,'public/company-chats.js'),'utf8');
const voice=await readFile(join(root,'public/voice.js'),'utf8');
const svg=await readFile(join(root,'public/mark.svg'),'utf8');
const svgUrl='data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64');
const mock=(await readFile(join(root,'src/preview-adapter.js'),'utf8')).replace('__PREVIEW_FIXTURES__',JSON.stringify(fixtures).replaceAll('<','\\u003c'));
const destination=resolve(process.argv[2] || join(root,'../output/DeltaLabs_Assistants_Preview.html'));
await mkdir(dirname(destination),{recursive:true});
for(const [input,script,filename]of [['index.html','app.js',destination],['room.html','room.js',join(dirname(destination),'TARS_Room_Preview.html')]]){
 const html=await readFile(join(root,'public',input),'utf8'),code=await readFile(join(root,'public',script),'utf8');
 const scriptBody=(mock+'\n'+voice+'\n'+companyChats+'\n'+code).replaceAll('/mark.svg',svgUrl).replaceAll('href="/room"','href="TARS_Room_Preview.html"').replaceAll('href="/"','href="DeltaLabs_Assistants_Preview.html"').replaceAll('</script','<\\/script');
 const out=html.replace(/<link rel="manifest"[^>]*>/g,'').replace('<link rel="stylesheet" href="/style.css">','<style>'+css+'</style>').replace(/<script[^>]*src="[^"]+"[^>]*><\/script>/g,'').replaceAll('href="/mark.svg"','href="'+svgUrl+'"').replace('</body>','<script>'+scriptBody+'</script></body>');
 await writeFile(filename,out);console.log(filename);
}
