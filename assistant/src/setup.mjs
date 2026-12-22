import { randomBytes } from 'node:crypto';
import { readFile,writeFile } from 'node:fs/promises';
import { dirname,join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=join(dirname(fileURLToPath(import.meta.url)),'..');
let template=await readFile(join(root,'.env.example'),'utf8');
template=template.replace('NODE_ENV=production','NODE_ENV=development').replace('APP_URL=https://assistants.example.com','APP_URL=http://localhost:4874').replace('DATA_DIR=/data','DATA_DIR=./data/live').replace('TOKEN_ENCRYPTION_KEY=\n',`TOKEN_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}\n`).replace('OFFICE_BRIDGE_TOKEN=\n',`OFFICE_BRIDGE_TOKEN=${randomBytes(32).toString('base64url')}\n`);
try {await writeFile(join(root,'.env'),template,{flag:'wx',mode:0o600});console.log('Created .env with new local secrets. Add Google web-client credentials and an OpenAI API key privately in that file. Then run npm start. Never commit or share .env.');}
catch(e){if(e.code==='EEXIST')console.log('.env already exists. It was left unchanged.');else throw e;}
