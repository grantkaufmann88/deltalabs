window.DeltaVoice={async start({api,sessionPath,toolPath,body={},onError=()=>{},beforeTask=async()=>{}}){
 let stream,pc,audio,dc,sessionId,stopped=false,timer;
 const stop=()=>{if(stopped)return;stopped=true;clearTimeout(timer);stream?.getTracks().forEach(t=>t.stop());pc?.close();audio?.remove();};
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error('Voice requires HTTPS or localhost and microphone access.');
  stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});pc=new RTCPeerConnection();audio=document.createElement('audio');audio.autoplay=true;audio.hidden=true;document.body.append(audio);pc.ontrack=e=>{audio.srcObject=e.streams[0];audio.play().catch(()=>onError('Tap to allow speaker playback.'));};for(const track of stream.getTracks())pc.addTrack(track,stream);
  dc=pc.createDataChannel('oai-events');const handled=new Set();
  dc.onmessage=async e=>{let v;try{v=JSON.parse(e.data);}catch{return;}if(v.type==='error')onError(v.error?.message||'Voice error.');if(v.type!=='response.function_call_arguments.done'||handled.has(v.call_id))return;handled.add(v.call_id);if(v.name==='end_conversation'){stop();return;}if(v.name!=='ask_assistant')return;let output;
   try{const args=JSON.parse(v.arguments);await beforeTask(args.task);output=await api(toolPath,'POST',{sessionId,task:args.task});}catch(error){output={error:error.message};onError(error.message);}if(dc.readyState==='open'){dc.send(JSON.stringify({type:'conversation.item.create',item:{type:'function_call_output',call_id:v.call_id,output:JSON.stringify(output)}}));dc.send(JSON.stringify({type:'response.create'}));}
  };
  pc.onconnectionstatechange=()=>{if(!stopped&&['failed','disconnected'].includes(pc.connectionState)){stop();onError('Voice disconnected. Reconnect to continue.');}};
  await pc.setLocalDescription(await pc.createOffer());await new Promise(resolve=>{if(pc.iceGatheringState==='complete')return resolve();const timeout=setTimeout(resolve,2500);pc.addEventListener('icegatheringstatechange',()=>{if(pc.iceGatheringState==='complete'){clearTimeout(timeout);resolve();}});});
  const result=await api(sessionPath,'POST',{...body,sdp:pc.localDescription.sdp});sessionId=result.id;await pc.setRemoteDescription({type:'answer',sdp:result.sdp});timer=setTimeout(()=>{stop();onError('Voice session ended. Reconnect to continue.');},54*60000);return {stop,mute(value){stream.getAudioTracks().forEach(t=>t.enabled=!value);},get active(){return !stopped;}};
 }catch(e){stop();throw e;}
}};
