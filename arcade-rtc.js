(() => {
  const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];
  let client=null, channel=null, room=null, user=null, hostId=null, isHost=false;
  const peers=new Map(), dataChannels=new Map(), pendingIce=new Map(), negotiating=new Set(), playerSeats=new Map();
  let localSeat=0;
  let localStream=null;
  const emit=(name,detail={})=>window.dispatchEvent(new CustomEvent(name,{detail}));
  const send=async(payload)=>{
    if(!channel||!room||!user) throw new Error("Canal de sinalização indisponível.");
    const result=await channel.send({type:"broadcast",event:"signal",payload:{...payload,from:user.id,roomId:room.id}});
    if(result && result==="error") throw new Error("Falha ao enviar sinalização pelo Supabase Realtime.");
    return result;
  };
  async function addIceOrQueue(id,candidate){
    const pc=peers.get(id);
    if(!pc||!pc.remoteDescription){
      const list=pendingIce.get(id)||[];
      list.push(candidate);
      pendingIce.set(id,list);
      return;
    }
    try{await pc.addIceCandidate(candidate);}catch(e){console.warn("[Arcade] ICE candidate:",e);}
  }
  async function flushIce(id,pc){
    const list=pendingIce.get(id)||[];
    pendingIce.delete(id);
    for(const candidate of list){
      try{await pc.addIceCandidate(candidate);}catch(e){console.warn("[Arcade] ICE pendente:",e);}
    }
  }
  const pcFor=(id)=>{
    if(peers.has(id)) return peers.get(id);
    const pc=new RTCPeerConnection({iceServers:ICE_SERVERS});
    peers.set(id,pc);
    pc.onicecandidate=e=>{if(e.candidate)send({kind:"ice",to:id,candidate:e.candidate.toJSON()}).catch(err=>emit("orbita:arcade-error",{message:err.message}));};
    pc.ontrack=e=>emit("orbita:arcade-remote-track",{userId:id,stream:e.streams[0]});
    pc.onconnectionstatechange=()=>emit("orbita:arcade-peer-state",{userId:id,state:pc.connectionState});
    pc.oniceconnectionstatechange=()=>emit("orbita:arcade-ice-state",{userId:id,state:pc.iceConnectionState});
    pc.ondatachannel=e=>wireData(id,e.channel);
    if(isHost){
      if(localStream)localStream.getTracks().forEach(track=>pc.addTrack(track,localStream));
      const dc=pc.createDataChannel("orbita-input",{ordered:true});
      wireData(id,dc);
    }
    return pc;
  };
  function wireData(id,dc){
    dataChannels.set(id,dc);
    dc.onopen=()=>emit("orbita:arcade-data-open",{userId:id});
    dc.onclose=()=>emit("orbita:arcade-data-close",{userId:id});
    dc.onmessage=e=>{
      let msg;try{msg=JSON.parse(e.data);}catch{return;}
      if(isHost&&msg.type==="input"){
        const seat=playerSeats.get(id);
        if(!seat||seat<2||seat>5)return;
        emit("orbita:arcade-input",{userId:id,seat,button:msg.button,pressed:!!msg.pressed});
      }
    };
  }
  async function handleSignal(payload){
    if(!payload||!room||payload.roomId!==room.id||payload.from===user.id)return;
    if(payload.to&&payload.to!==user.id)return;
    if(payload.kind==="host-ready"&&!isHost){
      await send({kind:"hello",to:hostId});
    }else if(payload.kind==="hello"&&isHost){
      if(negotiating.has(payload.from))return;
      negotiating.add(payload.from);
      try{
        const pc=pcFor(payload.from);
        const offer=await pc.createOffer();
        await pc.setLocalDescription(offer);
        await send({kind:"offer",to:payload.from,description:pc.localDescription});
      }finally{negotiating.delete(payload.from);}
    }else if(payload.kind==="offer"&&!isHost){
      const pc=pcFor(payload.from);
      await pc.setRemoteDescription(payload.description);
      await flushIce(payload.from,pc);
      const answer=await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await send({kind:"answer",to:payload.from,description:pc.localDescription});
    }else if(payload.kind==="answer"&&isHost){
      const pc=peers.get(payload.from);
      if(pc){await pc.setRemoteDescription(payload.description);await flushIce(payload.from,pc);}
    }else if(payload.kind==="ice"&&payload.candidate){
      await addIceOrQueue(payload.from,payload.candidate);
    }
  }
  async function start({supabase,roomData,currentUser,stream=null}){
    stop();
    client=supabase;room=roomData;user=currentUser;hostId=roomData.host_id;
    isHost=user.id===hostId;localStream=stream;
    const {data:members,error:membersError}=await client.from("arcade_room_players").select("user_id,seat,status").eq("room_id",room.id).eq("status","joined");
    if(membersError)throw new Error("Não foi possível identificar os assentos dos jogadores: "+membersError.message);
    playerSeats.clear();
    (members||[]).forEach(member=>playerSeats.set(member.user_id,Number(member.seat)));
    localSeat=playerSeats.get(user.id)||0;
    if(!localSeat)throw new Error("Seu assento ainda não foi reservado nesta sala.");
    if(!client||!room||!user)throw new Error("Dados da sala incompletos.");
    channel=client.channel("orbita-arcade-"+room.id,{config:{private:true,broadcast:{ack:true,self:false}}});
    channel.on("broadcast",{event:"signal"},({payload})=>handleSignal(payload).catch(e=>{
      console.error("[Arcade] Sinalização:",e);
      emit("orbita:arcade-error",{message:e.message||"Falha na negociação WebRTC."});
    }));
    const status=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error("Tempo esgotado ao conectar à sala.")),15000);
      channel.subscribe(s=>{
        if(s==="SUBSCRIBED"){clearTimeout(timer);resolve(s);}
        else if(s==="CHANNEL_ERROR"||s==="TIMED_OUT"){clearTimeout(timer);reject(new Error("Não foi possível autorizar o canal multiplayer. Confira as políticas Realtime do Supabase."));}
      });
    });
    emit("orbita:arcade-rtc-state",{state:"connected",role:isHost?"host":"guest"});
    if(isHost)await send({kind:"host-ready"});
    else await send({kind:"hello",to:hostId});
    return status;
  }
  function sendInput(button,pressed){
    if(!user||!room)return false;
    if(isHost){emit("orbita:arcade-input",{userId:user.id,seat:1,button,pressed:!!pressed});return true;}
    const dc=dataChannels.get(hostId);
    if(dc?.readyState!=="open")return false;
    dc.send(JSON.stringify({type:"input",seat:localSeat,button,pressed:!!pressed}));
    return true;
  }
  function stop(){
    for(const pc of peers.values())pc.close();
    peers.clear();dataChannels.clear();pendingIce.clear();negotiating.clear();
    if(channel&&client)client.removeChannel(channel);
    channel=null;room=null;user=null;localStream=null;playerSeats.clear();localSeat=0;
    emit("orbita:arcade-rtc-state",{state:"disconnected"});
  }
  window.OrbitaArcadeRTC={start,stop,sendInput,get isHost(){return isHost;}};
})();