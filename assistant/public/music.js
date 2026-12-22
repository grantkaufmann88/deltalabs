/* One explicitly enabled office browser is the shared Spotify playback device. */
(()=>{
  const base=location.pathname==='/room'?'/api/room/music':'/api/music';
  let state=null,player=null,deviceId=null,panel=null,heartbeat=null,sdkPromise=null;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function message(text){if(panel)panel.querySelector('[data-music-status]').textContent=text;}
  async function api(path,body){
    const r=await fetch(base+path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json','X-CSRF-Token':state?.csrf||''}:{},body:body?JSON.stringify(body):undefined});
    const data=await r.json();if(!r.ok){const e=new Error(data.error||'Music connection failed.');e.status=r.status;throw e;}return data;
  }
  function sdk(){
    if(window.Spotify)return Promise.resolve();
    if(!sdkPromise)sdkPromise=new Promise((resolve,reject)=>{
      window.onSpotifyWebPlaybackSDKReady=resolve;
      const script=document.createElement('script');script.src='https://sdk.scdn.co/spotify-player.js';script.onerror=()=>{sdkPromise=null;reject(new Error('Spotify player could not load.'));};document.head.append(script);
    });return sdkPromise;
  }
  async function enable(){
    if(player){await player.activateElement();message(deviceId?'Browser enabled. Request music in chat or press Play Liked Songs.':'Waiting for Spotify to register this browser.');return;}
    message('Loading Spotify player…');await sdk();
    player=new Spotify.Player({name:'DeltaLabs Office Browser',volume:0.3,getOAuthToken:cb=>{api('/token',{}).then(x=>cb(x.accessToken)).catch(e=>message(e.message));}});
    for(const name of ['initialization_error','authentication_error','account_error','playback_error'])player.addListener(name,e=>message(e.message));
    player.addListener('autoplay_failed',()=>message('Click Enable browser audio again to allow playback.'));
    player.addListener('ready',async({device_id})=>{
      deviceId=device_id;
      try{await api('/device',{id:deviceId});message('Office browser ready. Request music in chat or press Play Liked Songs.');}catch(e){message(e.message);}
      clearInterval(heartbeat);heartbeat=setInterval(()=>api('/device',{id:deviceId}).catch(e=>message(e.message)),30000);
    });
    player.addListener('not_ready',()=>{deviceId=null;clearInterval(heartbeat);message('Spotify browser is offline. Reload and enable it again.');});
    player.addListener('player_state_changed',p=>{if(p)message(p.paused?'Paused':`Playing: ${p.track_window.current_track.name}`);});
    await player.connect();
    await player.activateElement();
  }
  function stop(){clearInterval(heartbeat);player?.disconnect();player=null;deviceId=null;panel?.remove();panel=null;state=null;}
  function render(){
    if(panel)return;
    panel=document.createElement('details');panel.className='office-music';
    panel.innerHTML=`<summary>Office music · ${esc(state.account)} Liked Songs</summary><div class="office-music-content"><p data-music-status>${state.connected?'Spotify connected. Enable audio on this office browser.':'Connect the Spotify account to use its Liked Songs for shared office music.'}</p>${state.connected?'<button type="button" data-music="enable">Enable browser audio</button><button type="button" data-music="liked">Play Liked Songs</button><button type="button" data-music="pause">Pause</button><button type="button" data-music="resume">Resume</button><button type="button" data-music="next">Next</button><button type="button" data-music="previous">Previous</button>':state.canConnect?'<p>This authorizes the selected Spotify library and player for everyone using the office assistant.</p><button type="button" data-music="connect">Connect Spotify for office music</button>':'<p>Ask Grant to connect the shared Spotify account from his personal app.</p>'}${state.connected&&state.canConnect?'<button type="button" data-music="disconnect">Disconnect office Spotify</button>':''}</div>`;
    panel.addEventListener('click',async e=>{
      const action=e.target.closest('[data-music]')?.dataset.music;if(!action)return;
      try{
        if(action==='enable')await enable();
        else if(action==='connect'){const result=await api('/connect',{sharedOfficeConsent:true});location.assign(result.url);}
        else if(action==='disconnect'){await api('/disconnect',{});stop();}
        else {if(player)await player.activateElement();await api('/control',{action});message('Request accepted. Waiting for browser playback status.');}
      }catch(err){message(err.message);}
    });document.body.append(panel);
  }
  async function refresh(){try{const previous=state;state=await api('/status');if(previous&&previous.connected!==state.connected){stop();state=await api('/status');}render();}catch(e){if(e.status===401)stop();}}
  window.addEventListener('pagehide',stop);
  refresh();setInterval(refresh,10000);
})();
