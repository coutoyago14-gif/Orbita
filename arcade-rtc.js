(() => {
  const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
  let client=null, channel=null, room=null, user=null, hostId=null, isHost=false;
  const peers=new Map(), dataChannels=new Map();
  let localStream=null, closed=false;
  const emit=(name,detail={})=>window.dispatchEvent(new CustomEvent(name,{detail}));
  const send=async(payload)=>{ if(!channel) throw new Error("Canal de sinalização indisponível."); return channel.send({type:"broadcast",event:"signal",payload:{...payload,from:user.id,roomId:room.id}}); };
  const pcFor=(id)=>{ if(peers.has(id)) return peers.get(id); const pc=new RTCPeerConnection({iceServers:ICE_SERVERS}); peers.set(id,pc);
    pc.onicecandidate=e=>{if(e.candidate) send({kind:"ice",to:id,candidate:e.candidate.toJSON()}).catch(console.error);};
    pc.ontrack=e=>emit("orbita:arcade-remote-track",{userId:id,stream:e.streams[0]});
    pc.onconnectionstatechange=()=>emit("orbita:arcade-peer-state",{userId:id,state:pc.connectionState});
    pc.ondatachannel=e=>wireData(id,e.channel);
    if(isHost){ if(localStream) localStream.getTracks().forEach(t=>pc.addTrack(t,localStream)); const dc=pc.createDataChannel("orbita-input",{ordered:true}); wireData(id,dc); }
    return pc;
  };
  function wireData(id,dc){dataChannels.set(id,dc);dc.onopen=()=>emit("orbita:arcade-data-open",{userId:id});dc.onclose=()=>emit("orbita:arcade-data-close",{userId:id});dc.onmessage=e=>{let msg;try{msg=JSON.parse(e.data);}catch{return;}if(isHost&&msg.type==="input")emit("orbita:arcade-input",{userId:id,...msg});};}
  async function handleSignal(payload){
    if(!payload||payload.roomId!==room.id||payload.from===user.id)return;
    if(payload.to&&payload.to!==user.id)return;
    if(payload.kind==="host-ready"&&!isHost){await send({kind:"hello",to:hostId});}\n    else if(payload.kind==="hello"&&isHost){const pc=pcFor(payload.from);const offer=await pc.createOffer();await pc.setLocalDescription(offer);await send({kind:"offer",to:payload.from,description:pc.localDescription});}
    else if(payload.kind==="offer"&&!isHost){const pc=pcFor(payload.from);await pc.setRemoteDescription(payload.description);const answer=await pc.createAnswer();await pc.setLocalDescription(answer);await send({kind:"answer",to:payload.from,description:pc.localDescription});}
    else if(payload.kind==="answer"&&isHost){const pc=peers.get(payload.from);if(pc)await pc.setRemoteDescription(payload.description);}
    else if(payload.kind==="ice"){const pc=peers.get(payload.from);if(pc&&payload.candidate)try{await pc.addIceCandidate(payload.candidate);}catch(e){console.warn("ICE candidate:",e);}}
  }
  async function start({supabase,roomData,currentUser,stream=null}){
    stop();client=supabase;room=roomData;user=currentUser;hostId=roomData.host_id;isHost=user.id===hostId;localStream=stream;closed=false;
    if(!client||!room||!user)throw new Error("Dados da sala incompletos.");
    channel=client.channel("orbita-arcade-"+room.id,{config:{private:true,broadcast:{ack:true,self:false}}});
    channel.on("broadcast",{event:"signal"},({payload})=>handleSignal(payload).catch(e=>{console.error(e);emit("orbita:arcade-error",{message:e.message});}));
    const status=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Tempo esgotado ao conectar à sala.")),12000);channel.subscribe(s=>{if(s==="SUBSCRIBED"){clearTimeout(timer);resolve(s);}else if(s==="CHANNEL_ERROR"||s==="TIMED_OUT"){clearTimeout(timer);reject(new Error("Não foi possível autorizar o canal multiplayer. Confira as políticas Realtime do Supabase."));}});});
    emit("orbita:arcade-rtc-state",{state:"connected",role:isHost?"host":"guest"});
    if(!isHost)await send({kind:"hello",to:hostId});
    return status;
  }
  function sendInput(button,pressed){if(isHost){emit("orbita:arcade-input",{userId:user.id,button,pressed});return;}for(const pc of peers.values()){const dc=pc.createDataChannels?.[0];if(dc?.readyState==="open")dc.send(JSON.stringify({type:"input",button,pressed}));} }
  function broadcastInput(button,pressed){if(isHost)return;for(const pc of peers.values())pc.getSenders();if(channel)send({kind:"input",button,pressed}).catch(console.error);}
  function stop(){closed=true;for(const pc of peers.values())pc.close();peers.clear();dataChannels.clear();if(channel&&client)client.removeChannel(channel);channel=null;room=null;user=null;localStream=null;emit("orbita:arcade-rtc-state",{state:"disconnected"});}
  window.OrbitaArcadeRTC={start,stop,sendInput,get isHost(){return isHost;}};
})();