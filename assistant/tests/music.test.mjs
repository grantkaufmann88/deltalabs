import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fixture} from './helpers.mjs';

async function setup(t,account='gmk06') {
  let scope,challenge;
  const f=await fixture(t,{env:{SPOTIFY_CLIENT_ID:'fake-spotify-client',SPOTIFY_CLIENT_SECRET:'fake-spotify-secret'},fetcher:async(url,init)=>{
    url=String(url);
    if(url==='https://accounts.spotify.com/api/token'){
      assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'),challenge);
      return Response.json({access_token:'private-spotify-token',refresh_token:'private-refresh',expires_in:3600,scope});
    }
    if(url==='https://api.spotify.com/v1/me')return Response.json({id:account,display_name:'Grant'});
    if(url.endsWith('/me/player/devices'))return Response.json({devices:[{id:'office-device',is_restricted:false}]});
    if(url.includes('/me/tracks?'))return Response.json({total:2,items:[{track:{uri:'spotify:track:realtrack1'}},{track:{uri:'spotify:track:realtrack2'}}]});
    if(url.includes('/me/player/play?'))return new Response(null,{status:204});
  }});
  const start=await f.req('/api/music/connect','POST',{sharedOfficeConsent:true});
  assert.equal(start.status,200);
  const auth=new URL(start.data.url);scope=auth.searchParams.get('scope');challenge=auth.searchParams.get('code_challenge');
  return {...f,callback:'/auth/spotify/callback?code=fake-code&state='+auth.searchParams.get('state')};
}

test('Spotify office OAuth verifies identity, encrypts tokens and plays only real liked tracks on the enabled browser',async t=>{
  const f=await setup(t);
  assert.equal((await f.req(f.callback)).status,302);
  assert.equal((await f.req(f.callback)).status,400);
  assert(!f.s.get("SELECT payload FROM office_music WHERE id='account'").payload.includes('private-spotify-token'));
  assert.equal((await f.req('/api/music/device','POST',{id:'foreign-device'})).status,409);
  assert.equal((await f.req('/api/music/device','POST',{id:'office-device'})).status,200);
  const result=await f.req('/api/music/control','POST',{action:'liked'},'mo');
  assert.equal(result.status,200);assert.equal(result.data.tracksQueued,2);
  const play=f.calls.find(c=>c.url.includes('/me/player/play?'));
  assert.equal(new URL(play.url).searchParams.get('device_id'),'office-device');
  assert.deepEqual(JSON.parse(play.body).uris.sort(),['spotify:track:realtrack1','spotify:track:realtrack2']);
  assert(!JSON.stringify((await f.req('/api/music/status')).data).includes('private-spotify-token'));
  assert.equal((await f.req('/api/music/token','POST',{},'grant',{'X-CSRF-Token':'forged'})).status,403);
  assert.equal((await f.req('/api/music/disconnect','POST',{},'mo')).status,403);
  assert.equal((await f.req('/api/music/disconnect','POST',{})).status,200);
  assert.equal((await f.req('/api/music/control','POST',{action:'liked'})).status,409);
});

test('Spotify rejects wrong identity, missing consent and invalid OAuth state',async t=>{
  const f=await setup(t,'someone-else');
  assert.equal((await f.req(f.callback)).status,403);
  assert.equal(f.s.get("SELECT 1 FROM office_music WHERE id='account'"),undefined);
  assert.equal((await f.req('/api/music/connect','POST',{sharedOfficeConsent:false})).status,400);
  assert.equal((await f.req('/api/music/connect','POST',{sharedOfficeConsent:true},'mo')).status,403);
  assert.equal((await f.req('/api/music/status','GET',undefined,'anonymous')).status,401);
  assert.equal((await f.req('/auth/spotify/callback?code=x&state=not-valid')).status,400);
});
