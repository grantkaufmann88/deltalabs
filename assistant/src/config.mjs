import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

export function configFromEnv(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const demo = env.DEMO_MODE === 'true';
  const aiProvider=env.AI_PROVIDER || (env.ANTHROPIC_API_KEY?'anthropic':'openai');
  if(!['anthropic','openai'].includes(aiProvider))throw new Error('AI_PROVIDER must be anthropic or openai.');
  const port = Number(env.PORT || 4874);
  const baseUrl = env.APP_URL || `http://localhost:${port}`;
  if (production && demo) throw new Error('Demo access must be disabled in production.');
  if (production && !baseUrl.startsWith('https://')) throw new Error('Production APP_URL must use HTTPS.');
  const key = env.TOKEN_ENCRYPTION_KEY ? Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64') : null;
  if (!demo && key?.length !== 32) throw new Error('Set TOKEN_ENCRYPTION_KEY to a base64-encoded 32-byte key.');
  if (!demo && (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GRANT_EMAIL)) throw new Error('Google OAuth credentials and GRANT_EMAIL are required.');
  if(!demo&&!baseUrl.startsWith('https://')&&!['localhost','127.0.0.1','[::1]'].includes(new URL(baseUrl).hostname))throw new Error('Remote hosting requires HTTPS. HTTP is allowed only on localhost.');
  const monthlyLimit = Number(env.AMAZON_MONTHLY_LIMIT_CENTS || 10000);
  if (!Number.isSafeInteger(monthlyLimit) || monthlyLimit < 0) throw new Error('Invalid Amazon monthly limit.');
  let team=[];try{team=env.TEAM_MEMBERS_JSON?JSON.parse(env.TEAM_MEMBERS_JSON):[];}catch{throw new Error('TEAM_MEMBERS_JSON must be valid JSON.');}
  if(!Array.isArray(team)||team.some(x=>!/^([a-z0-9_]{1,30})$/.test(x.id)||['grant','mo','tars','shared'].includes(x.id)||!x.name||!x.email||!x.email.includes('@'))||new Set(team.map(x=>x.id)).size!==team.length)throw new Error('Additional company members need unique IDs, names, and exact Google emails.');
  return {
    listenHost:env.HOST || (production?'0.0.0.0':'127.0.0.1'),
    driveRoot:env.GOOGLE_DRIVE_ROOT_FOLDER_ID || '', recallKey:env.RECALL_API_KEY || '', recallSecret:env.RECALL_WEBHOOK_SECRET || '', recallRegion:env.RECALL_REGION || 'us-west-2', meetingBotsEnabled:env.MEETING_BOTS_ENABLED==='true',
    production, demo, port, baseUrl: new URL(baseUrl).origin,
    dataDir: resolve(env.DATA_DIR || './data'), encryptionKey: key || (demo?Buffer.alloc(32):randomBytes(32)),
    googleClientId: env.GOOGLE_CLIENT_ID || '', googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    openaiKey: env.OPENAI_API_KEY || '', model: env.OPENAI_MODEL || 'gpt-6-luna',
    aiProvider, anthropicKey:env.ANTHROPIC_API_KEY || '', anthropicModel:env.ANTHROPIC_MODEL || 'claude-sonnet-5-6',
    assistantReady:!!(aiProvider==='anthropic'?env.ANTHROPIC_API_KEY:env.OPENAI_API_KEY),
    webSearch:env.WEB_SEARCH_ENABLED==='true',
    spotifyClientId:env.SPOTIFY_CLIENT_ID||'',spotifyClientSecret:env.SPOTIFY_CLIENT_SECRET||'',
    spotifyExpectedUser:env.SPOTIFY_EXPECTED_USER||'gmk06',
    spotifyRedirect:env.SPOTIFY_REDIRECT_URI||baseUrl.replace('://localhost', '://127.0.0.1')+'/auth/spotify/callback',
    realtimeModel: env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2.1',
    bridgeToken: env.OFFICE_BRIDGE_TOKEN || '', monthlyLimit,
    mealmeKey:env.MEALME_API_KEY || '', foodPaymentMethod:env.MEALME_PAYMENT_METHOD_ID || '',
    foodAutoOrder:env.FOOD_AUTO_ORDER==='true', googleMapsKey:env.GOOGLE_MAPS_API_KEY || '',
    uberToken:env.UBER_GUEST_RIDES_TOKEN || '',uberOrg:env.UBER_ORGANIZATION_ID || '',duffelToken:env.DUFFEL_ACCESS_TOKEN || '',
    syncIntervalMs:Math.max(30000,Number(env.SYNC_INTERVAL_MS || 60000)),
    members: [
      { id: 'grant', name: 'Grant', email: (env.GRANT_EMAIL || 'grant.kaufmann@getdeltalabs.com').toLowerCase(), assistant: 'Jarvis' },
      { id: 'mo', name: 'Mo', email: (env.MO_EMAIL || 'mo.jihad@getdeltalabs.com').toLowerCase(), assistant: 'Ultron' },
      ...team.map(x=>({id:x.id,name:x.name,email:x.email.toLowerCase(),assistant:x.assistant || 'Assistant'})),
    ],
  };
}
