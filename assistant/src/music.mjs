import {randomBytes,createHash,randomInt} from 'node:crypto';
import {uid,now,requireThat,AppError} from './store.mjs';
const scopes='streaming user-read-email user-read-private user-library-read user-read-playback-state user-modify-playback-state';

export function musicService(config,s,fetcher=fetch) {
  s.db.exec(`CREATE TABLE IF NOT EXISTS music_oauth(id TEXT PRIMARY KEY,session_hash TEXT NOT NULL,verifier TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS office_music(id TEXT PRIMARY KEY,payload TEXT NOT NULL);`);
  const read=id=>{const r=s.get('SELECT payload FROM office_music WHERE id=?',id);return r?s.decrypt(r.payload):null;};
  const save=(id,p)=>s.run('INSERT INTO office_music VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload',id,s.encrypt(p));
  async function http(url,init={}) {
    let r;try{r=await fetcher(url,{...init,signal:AbortSignal.timeout(20000)});}catch{throw new AppError(502,'Spotify did not confirm the request. Check the player before retrying.');}
    requireThat(r.ok,502,`Spotify returned HTTP ${r.status}. Check authorization, Premium, developer access and the active browser player.`);
    return r.status===204?null:await r.json();
  }
  const tokenHeaders=()=>({'Authorization':'Basic '+Buffer.from(config.spotifyClientId+':'+config.spotifyClientSecret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'});
  async function accessToken() {
    const a=read('account');requireThat(a,409,'Connect gmk06’s Spotify account for shared office music first.');
    if(a.expires>Date.now()+60000)return a.token;
    const t=await http('https://accounts.spotify.com/api/token',{method:'POST',headers:tokenHeaders(),body:new URLSearchParams({grant_type:'refresh_token',refresh_token:a.refresh})});
    save('account',{...a,token:t.access_token,refresh:t.refresh_token||a.refresh,expires:Date.now()+t.expires_in*1000});
    return t.access_token;
  }
  async function spotify(path,init={}) {
    return http('https://api.spotify.com/v1'+path,{...init,headers:{Authorization:'Bearer '+await accessToken(),'Content-Type':'application/json',...init.headers}});
  }
  function connect(session,consent) {
    requireThat(!config.demo&&config.spotifyClientId&&config.spotifyClientSecret,409,'Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET on the server first.');
    requireThat(session.user_id==='grant',403,'Grant connects the shared office music account.');
    requireThat(consent===true,400,'Confirm that this Spotify library may be used for shared office music.');
    const id=uid(),verifier=randomBytes(32).toString('base64url');
    s.run('DELETE FROM music_oauth WHERE expires<?',Date.now());
    s.run('INSERT INTO music_oauth VALUES (?,?,?,?)',id,session.token_hash,s.encrypt(verifier),Date.now()+600000);
    return {url:'https://accounts.spotify.com/authorize?'+new URLSearchParams({client_id:config.spotifyClientId,response_type:'code',redirect_uri:config.spotifyRedirect,scope:scopes,state:id,code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url'),show_dialog:'true'})};
  }
  async function callback(u) {
    const id=u.searchParams.get('state'),st=s.get('SELECT * FROM music_oauth WHERE id=?',id);
    requireThat(st&&st.expires>Date.now()&&s.get('SELECT 1 FROM sessions WHERE token_hash=? AND expires>?',st.session_hash,Date.now()),400,'Spotify connection expired. Start again from your signed-in app.');
    s.run('DELETE FROM music_oauth WHERE id=?',id);
    requireThat(!u.searchParams.has('error')&&u.searchParams.get('code'),400,'Spotify authorization was not completed.');
    const t=await http('https://accounts.spotify.com/api/token',{method:'POST',headers:tokenHeaders(),body:new URLSearchParams({grant_type:'authorization_code',code:u.searchParams.get('code'),redirect_uri:config.spotifyRedirect,code_verifier:s.decrypt(st.verifier)})});
    const me=await http('https://api.spotify.com/v1/me',{headers:{Authorization:'Bearer '+t.access_token}});
    requireThat(me.id===config.spotifyExpectedUser,403,'That is not the configured Spotify account. Connect gmk06, or set SPOTIFY_EXPECTED_USER to the verified account ID.');
    requireThat(scopes.split(' ').every(x=>(t.scope||'').split(' ').includes(x)),400,'Spotify did not grant all required library/player permissions.');
    requireThat(t.refresh_token,400,'Spotify did not supply background authorization. Connect again.');
    save('account',{id:me.id,name:me.display_name,token:t.access_token,refresh:t.refresh_token,expires:Date.now()+t.expires_in*1000});
    s.run("DELETE FROM office_music WHERE id='device'");
  }
  function status(){const a=read('account'),d=read('device');return {configured:!!(config.spotifyClientId&&config.spotifyClientSecret),connected:!!a,account:a?.id||config.spotifyExpectedUser,source:'Liked Songs',deviceReady:!!d&&d.expires>Date.now()};}
  async function browserToken(){requireThat(!config.demo,409,'Music is disabled in demo mode.');return {accessToken:await accessToken()};}
  async function device(id,sessionHash) {
    requireThat(typeof id==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(id),400,'Invalid browser player ID.');
    const devices=await spotify('/me/player/devices');
    requireThat(devices.devices?.some(d=>d.id===id&&!d.is_restricted),409,'Spotify has not made this browser player available yet. Try Enable again.');
    save('device',{id,sessionHash,expires:Date.now()+90000});return {ok:true};
  }
  async function control(action) {
    requireThat(!config.demo,409,'Music is disabled in demo mode.');
    requireThat(['liked','pause','resume','next','previous'].includes(action),400,'Unsupported music action.');
    const d=read('device');
    requireThat(d&&d.expires>Date.now()&&s.get('SELECT 1 FROM sessions WHERE token_hash=? AND expires>?',d.sessionHash,Date.now()),409,'Enable the office browser player first.');
    const suffix='?device_id='+encodeURIComponent(d.id);
    let count=0;
    if(action==='liked') {
      const first=await spotify('/me/tracks?limit=50&offset=0');
      const offset=first.total>50?randomInt(Math.ceil(first.total/50))*50:0;
      const page=offset?await spotify('/me/tracks?limit=50&offset='+offset):first;
      const uris=[...new Set((page.items||[]).map(x=>x.track).filter(t=>t&&!t.is_local&&t.is_playable!==false&&/^spotify:track:[A-Za-z0-9]+$/.test(t.uri)).map(t=>t.uri))];
      requireThat(uris.length,409,'No playable liked tracks were returned.');
      for(let i=uris.length-1;i>0;i--){const j=randomInt(i+1);[uris[i],uris[j]]=[uris[j],uris[i]];}
      await spotify('/me/player/play'+suffix,{method:'PUT',body:JSON.stringify({uris})});count=uris.length;
    } else {
      const paths={pause:['pause','PUT'],resume:['play','PUT'],next:['next','POST'],previous:['previous','POST']};
      const [path,method]=paths[action];await spotify('/me/player/'+path+suffix,{method});
    }
    const result={action,status:'playback_requested',source:'gmk06 Liked Songs',tracksQueued:count,updated:now(),note:'Spotify accepted the request. The browser player reports actual playback; audio is not independently verified.'};
    save('last',result);return result;
  }
  function disconnect(owner){requireThat(owner==='grant',403,'Grant manages the shared music account.');s.run('DELETE FROM office_music');return {ok:true};}
  return {connect,callback,status,browserToken,device,control,disconnect};
}
