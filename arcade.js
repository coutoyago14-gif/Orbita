(() => {
  const $ = (id) => document.getElementById(id);
  let client = null, user = null, refreshTimer = null, playerRefreshTimer = null, activeRoom = null, initialized = false, rtcStarted = false;
  const esc = (v="") => String(v).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const say = (message) => { const el=$("arcadeStatus"); if(el) el.textContent=message; };
  const supa = () => window.supabaseClient || window.orbitaSupabase || null;
  function requestGameFullscreen(){
    const target=$("arcadeGameStage");
    if(!target || document.fullscreenElement===target)return Promise.resolve();
    const request=target.requestFullscreen||target.webkitRequestFullscreen;
    if(!request)return Promise.resolve();
    try{return Promise.resolve(request.call(target)).then(updateFullscreenButtons).catch(error=>{console.info("[Arcade] Tela cheia automática indisponível:",error.name);});}
    catch(error){console.info("[Arcade] Tela cheia automática indisponível:",error.name);return Promise.resolve();}
  }
  async function toggleFullscreen(kind) {
    const target = $("arcadeGameStage");
    if(!target) { say("A tela do jogo ainda não está pronta."); return; }
    try {
      if(document.fullscreenElement===target) await document.exitFullscreen();
      else if(target.requestFullscreen) await target.requestFullscreen();
      else if(target.webkitRequestFullscreen) target.webkitRequestFullscreen();
      else { say("Tela cheia não é compatível com este navegador. Abra pelo Chrome atualizado."); return; }
    } catch(error) { say("Não foi possível ativar a tela cheia: "+error.message); }
  }
  function updateFullscreenButtons() {
    document.querySelectorAll("[data-arcade-fullscreen]").forEach(button=>{
      const target=$("arcadeGameStage");
      button.textContent=document.fullscreenElement===target ? "⤢ Sair da tela cheia" : "⛶ Tela cheia";
    });
  }
  async function init() {
    if(initialized){await loadRooms();return;}
    client = supa();
    if (!client && window.supabase?.createClient && window.ORBITA_CONFIG?.SUPABASE_URL && window.ORBITA_CONFIG?.SUPABASE_ANON_KEY) {
      client = window.supabase.createClient(window.ORBITA_CONFIG.SUPABASE_URL, window.ORBITA_CONFIG.SUPABASE_ANON_KEY);
    }
    if (!client) { say("Não foi possível acessar o Supabase nesta sessão."); return; }
    const {data,error}=await client.auth.getUser();
    if(error || !data.user){say("Entre na sua conta ÓRBITA para usar o Arcade.");return;}
    user=data.user;
    initialized=true;
    $("arcadeCreateForm")?.addEventListener("submit", createRoom);
    $("arcadeRefresh")?.addEventListener("click", loadRooms);
    $("arcadeCloseMine")?.addEventListener("click", closeMyRooms);
    $("arcadeRoomCodeForm")?.addEventListener("submit", joinByCode);
    $("arcadeLeave")?.addEventListener("click", leaveRoom);
    $("arcadeStart")?.addEventListener("click", startRoom);
    $("arcadeRomFile")?.addEventListener("change",()=>{const f=$("arcadeRomFile").files?.[0];if(f)say("ROM selecionada: "+f.name+". Toque em Iniciar partida.");});
    const closeButton=$("arcadeClose");
    if(closeButton)closeButton.type="button";
    document.querySelectorAll("[data-arcade-fullscreen]").forEach(button=>button.addEventListener("click",()=>toggleFullscreen("game")));
    document.addEventListener("fullscreenchange",updateFullscreenButtons);
    document.querySelectorAll("[data-arcade-key]").forEach(btn=>{
      const key=btn.dataset.arcadeKey;
      btn.addEventListener("pointerdown",e=>{e.preventDefault();window.OrbitaArcadeRTC?.sendInput(key,true);});
      ["pointerup","pointercancel","pointerleave"].forEach(ev=>btn.addEventListener(ev,e=>{e.preventDefault();window.OrbitaArcadeRTC?.sendInput(key,false);}));
    });
    document.addEventListener("keydown",e=>{const map={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",z:"b",x:"a",a:"y",s:"x"};const k=map[e.key];if(k&&!e.repeat&&activeRoom&&!window.OrbitaArcadeRTC?.isHost)window.OrbitaArcadeRTC?.sendInput(k,true);});
    document.addEventListener("keyup",e=>{const map={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"left",ArrowRight:"right",z:"b",x:"a",a:"y",s:"x"};const k=map[e.key];if(k&&activeRoom&&!window.OrbitaArcadeRTC?.isHost)window.OrbitaArcadeRTC?.sendInput(k,false);});
    window.addEventListener("orbita:arcade-remote-track",e=>{
      const v=$("arcadeRemoteVideo");
      if(v&&e.detail.stream){
        v.muted=true;
        v.playsInline=true;
        v.autoplay=true;
        v.srcObject=e.detail.stream;
        const tracks=e.detail.stream.getVideoTracks();
        const el=$("arcadeRtcStatus");
        if(el)el.textContent=tracks.length?"Vídeo recebido. Preparando reprodução…":"Conectado, mas sem faixa de vídeo.";
        v.play().then(()=>{if(el)el.textContent="Transmissão do jogo recebida.";}).catch(err=>{if(el)el.textContent="Vídeo recebido. Toque na tela para reproduzir ("+err.name+").";});
      }
    });
    window.addEventListener("orbita:arcade-rtc-state",e=>{const el=$("arcadeRtcStatus");if(el)el.textContent=e.detail.state==="connected"?(e.detail.role==="host"?"Sinalização conectada. Aguardando jogadores…":"Conectado ao anfitrião. Aguardando vídeo…"):"Multiplayer desconectado.";});
    window.addEventListener("orbita:arcade-peer-state",e=>{const el=$("arcadeRtcStatus");if(el)el.textContent="Conexão com jogador: "+e.detail.state;});
    window.addEventListener("orbita:arcade-input",e=>{window.OrbitaArcadeEmulator?.injectInput(e.detail.button||e.detail.key,!!e.detail.pressed,Number(e.detail.seat)||1);window.dispatchEvent(new CustomEvent("orbita:game-input",{detail:e.detail}));});
    window.addEventListener("orbita:arcade-error",e=>say("Multiplayer: "+e.detail.message));
    await loadRooms();
    if(refreshTimer) clearInterval(refreshTimer);
    refreshTimer=setInterval(()=>{ if(!$("arcadePanel")?.classList.contains("hidden")) loadRooms(); },12000);
  }
  async function loadRooms(){
    if(!client || !user) return;
    const box=$("arcadeRooms");
    box.innerHTML='<div class="empty">Carregando salas…</div>';
    const {data,error}=await client.from("arcade_rooms").select("id,code,title,host_id,status,max_players,created_at,arcade_room_players(user_id,seat,status)").in("status",["waiting","playing"]).order("created_at",{ascending:false}).limit(40);
    if(error){box.innerHTML='<div class="empty">O banco do Arcade ainda não está configurado. Execute arcade.sql no SQL Editor do Supabase.</div>';say("Configuração do banco pendente.");$("arcadeCloseMine")?.classList.add("hidden");return;}
    const mine=(data||[]).filter(r=>r.host_id===user.id);
    const closeMine=$("arcadeCloseMine");
    if(closeMine){closeMine.textContent="Encerrar minhas salas ("+mine.length+")";closeMine.classList.toggle("hidden",mine.length===0);}
    if(!data?.length){box.innerHTML='<div class="empty">Nenhuma sala aberta. Crie a primeira partida!</div>';return;}
    box.innerHTML=data.map(r=>{
      const players=(r.arcade_room_players||[]).filter(p=>p.status==="joined").length;
      return '<article class="arcade-room"><div><strong>'+esc(r.title)+'</strong><small>Código '+esc(r.code)+' · '+players+'/'+r.max_players+' jogadores · '+(r.status==="playing"?"Em partida":"Aguardando")+'</small></div><button class="primary" data-join-room="'+esc(r.id)+'" '+(players>=r.max_players||r.status!=="waiting"?"disabled":"")+'>Entrar</button></article>';
    }).join("");
    box.querySelectorAll("[data-join-room]").forEach(b=>b.addEventListener("click",()=>joinRoom(b.dataset.joinRoom)));
  }
  async function createRoom(e){
    e.preventDefault();
    if(!client||!user)return;
    const title=$("arcadeRoomTitle").value.trim()||"Super Bomberman 4";
    const isPrivate=$("arcadePrivate").checked;
    say("Criando sala…");
    const code=Math.random().toString(36).slice(2,8).toUpperCase();
    const {data,error}=await client.from("arcade_rooms").insert({code,title,host_id:user.id,is_private:isPrivate,status:"waiting",max_players:5,game_key:"super-bomberman-4"}).select("id,code,title,host_id,status,max_players").single();
    if(error){say("Não foi possível criar. Confira se executou arcade.sql.");return;}
    const {error:seatError}=await client.from("arcade_room_players").insert({room_id:data.id,user_id:user.id,seat:1,status:"joined"});
    if(seatError){await client.from("arcade_rooms").delete().eq("id",data.id);say("Sala criada, mas não foi possível reservar o assento.");return;}
    $("arcadeCreateForm").reset(); await showRoom(data); await loadRooms();
  }
  async function joinRoom(id){
    requestGameFullscreen();
    const {data,error}=await client.rpc("orbita_arcade_join_room",{p_room_id:id});
    if(error){say(error.message.includes("full")?"Sala lotada.":"Não foi possível entrar nessa sala.");return;}
    const {data:room}=await client.from("arcade_rooms").select("id,code,title,host_id,status,max_players").eq("id",id).single();
    if(room) await showRoom(room);
    await loadRooms();
  }
  async function joinByCode(e){
    e.preventDefault();
    requestGameFullscreen();
    const code=$("arcadeJoinCode").value.trim().toUpperCase();
    const {data,error}=await client.from("arcade_rooms").select("id").eq("code",code).eq("is_private",false).eq("status","waiting").maybeSingle();
    if(error||!data){say("Sala não encontrada ou privada. Convites privados serão adicionados na próxima etapa.");return;}
    await joinRoom(data.id);
  }
  async function showRoom(room){
    activeRoom=room;
    $("arcadeGameStage")?.setAttribute("data-role",room.host_id===user.id?"host":"guest");
    $("arcadeRemoteVideo")?.pause();
    if($("arcadeRemoteVideo")) $("arcadeRemoteVideo").srcObject=null;
    $("arcadeActiveRoom").classList.remove("hidden");
    $("arcadeActiveTitle").textContent=room.title;
    $("arcadeActiveCode").textContent=room.code;
    $("arcadeStart").classList.toggle("hidden",room.host_id!==user.id);
    $("arcadeClose").classList.toggle("hidden",room.host_id!==user.id);
    $("arcadeLeave").classList.remove("hidden");
    $("arcadeHostSetup")?.classList.toggle("hidden",room.host_id!==user.id);
    const sharedControls=$("arcadeGuestControls");
    if(sharedControls){
      sharedControls.classList.remove("hidden");
      sharedControls.style.setProperty("display","grid","important");
      sharedControls.setAttribute("aria-hidden","false");
    }
    await loadPlayers();
    if(playerRefreshTimer)clearInterval(playerRefreshTimer);
    playerRefreshTimer=setInterval(()=>{if(activeRoom?.id===room.id)loadPlayers();},2500);
    if(room.host_id!==user.id && !rtcStarted){try{await window.OrbitaArcadeRTC.start({supabase:client,roomData:room,currentUser:user});rtcStarted=true;}catch(e){say("Conexão multiplayer: "+e.message);}}
  }
  async function loadPlayers(){
    if(!activeRoom)return;
    const {data,error}=await client.from("arcade_room_players").select("user_id,seat,status").eq("room_id",activeRoom.id).eq("status","joined").order("seat");
    if(error)return;
    const ids=(data||[]).map(x=>x.user_id);
    let names={};
    if(ids.length){const {data:profiles}=await client.from("profiles").select("id,display_name,username").in("id",ids);(profiles||[]).forEach(p=>names[p.id]=p.display_name||p.username||"Jogador");}
    $("arcadePlayers").innerHTML=(data||[]).map(p=>'<div class="arcade-player"><span>Jogador '+p.seat+'</span><strong>'+esc(names[p.user_id]||"Participante")+(p.user_id===activeRoom.host_id?' · Anfitrião':'')+'</strong></div>').join("")||'<div class="empty">Aguardando jogadores…</div>';
  }
  async function leaveRoom(){
    if(!activeRoom)return;
    await client.from("arcade_room_players").update({status:"left"}).eq("room_id",activeRoom.id).eq("user_id",user.id);
    if(playerRefreshTimer)clearInterval(playerRefreshTimer);playerRefreshTimer=null;
    window.OrbitaArcadeRTC?.stop();rtcStarted=false;window.OrbitaArcadeEmulator?.stop();activeRoom=null;$("arcadeActiveRoom").classList.add("hidden");$("arcadeLeave").classList.add("hidden");say("Você saiu da sala.");loadRooms();
  }
  async function startRoom(){
    if(!activeRoom||activeRoom.host_id!==user.id)return;
    requestGameFullscreen();
    const file=$("arcadeRomFile")?.files?.[0];
    if(!file){say("Escolha sua ROM .sfc ou .smc antes de iniciar.");return;}
    $("arcadeStart").disabled=true;
    try{
      const stream=await window.OrbitaArcadeEmulator.start(file);
      await window.OrbitaArcadeRTC.start({supabase:client,roomData:activeRoom,currentUser:user,stream});rtcStarted=true;
      const {error}=await client.from("arcade_rooms").update({status:"playing"}).eq("id",activeRoom.id).eq("host_id",user.id);
      if(error)throw error;
      activeRoom.status="playing";$("arcadeGameStage")?.setAttribute("data-role","host");say("Partida iniciada no anfitrião. Aguardando jogadores…");
    }catch(error){say("Não foi possível iniciar: "+error.message);window.OrbitaArcadeRTC?.stop();rtcStarted=false;}
    finally{$("arcadeStart").disabled=false;}
  }
  async function closeMyRooms(){
    if(!client||!user)return;
    const button=$("arcadeCloseMine");
    const ownOpen=await client.from("arcade_rooms").select("id").eq("host_id",user.id).in("status",["waiting","playing"]);
    if(ownOpen.error){say("Não foi possível consultar suas salas: "+ownOpen.error.message);return;}
    const count=ownOpen.data?.length||0;
    if(!count){say("Você não tem salas abertas para encerrar.");await loadRooms();return;}
    if(!window.confirm("Encerrar as "+count+" salas criadas pela sua conta? Essa ação não pode ser desfeita."))return;
    if(button)button.disabled=true;
    try{
      say("Encerrando suas "+count+" salas…");
      const {data,error}=await client.rpc("orbita_arcade_close_my_rooms");
      if(error)throw error;
      if(activeRoom&&activeRoom.host_id===user.id){
        if(playerRefreshTimer)clearInterval(playerRefreshTimer);playerRefreshTimer=null;
        window.OrbitaArcadeRTC?.stop();rtcStarted=false;window.OrbitaArcadeEmulator?.stop();
        activeRoom=null;$("arcadeActiveRoom")?.classList.add("hidden");$("arcadeLeave")?.classList.add("hidden");$("arcadeClose")?.classList.add("hidden");$("arcadeStart")?.classList.add("hidden");
      }
      say((Number(data)||0)+" salas encerradas com sucesso.");
      await loadRooms();
    }catch(error){
      say("Não foi possível encerrar suas salas: "+(error?.message||"Execute a atualização arcade-close-my-rooms.sql no Supabase."));
    }finally{if(button)button.disabled=false;}
  }
  async function closeRoom(){
    if(!initialized||!client||!user){say("O Arcade ainda não terminou de carregar. Feche e abra a área Arcade novamente.");return;}
    if(!activeRoom){say("Nenhuma sala ativa foi reconhecida nesta tela. Atualize a área Arcade e entre na sala novamente.");return;}
    if(activeRoom.host_id!==user.id){say("Somente o anfitrião pode encerrar esta sala.");return;}
    const button=$("arcadeClose");
    if(button?.disabled)return;
    if(button)button.disabled=true;
    const roomId=activeRoom.id;
    try{
      say("Encerrando sala…");
      const {data:room,error:readError}=await client.from("arcade_rooms").select("id,status,host_id").eq("id",roomId).eq("host_id",user.id).maybeSingle();
      if(readError)throw readError;
      if(!room)throw new Error("A sala não foi encontrada ou sua conta não tem permissão para encerrá-la.");
      if(room.status!=="closed"){
        const {error}=await client.from("arcade_rooms").update({status:"closed"}).eq("id",roomId).eq("host_id",user.id);
        if(error)throw error;
      }
      await client.from("arcade_room_players").update({status:"left"}).eq("room_id",roomId).eq("user_id",user.id);
      window.OrbitaArcadeRTC?.stop();
      rtcStarted=false;
      window.OrbitaArcadeEmulator?.stop();
      activeRoom=null;
      $("arcadeActiveRoom")?.classList.add("hidden");
      $("arcadeLeave")?.classList.add("hidden");
      $("arcadeClose")?.classList.add("hidden");
      $("arcadeStart")?.classList.add("hidden");
      say("Sala encerrada com sucesso.");
      await loadRooms();
    }catch(error){
      say("Não foi possível encerrar a sala: "+(error?.message||"erro desconhecido"));
    }finally{
      if(button)button.disabled=false;
    }
  }
  // Captura o clique globalmente: o painel Arcade pode ser exibido/ocultado
  // pela navegação principal, então não dependemos do botão existir durante init().
  document.addEventListener("click",event=>{
    const target=event.target;
    const button=target?.closest?.("#arcadeClose");
    if(!button)return;
    event.preventDefault();
    event.stopPropagation();
    closeRoom();
  },true);
  window.orbitaCloseArcadeRoom=closeRoom;
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&activeRoom)loadPlayers();});
  window.addEventListener("orbita:arcade-open",init);
  document.addEventListener("DOMContentLoaded",()=>{if(!$("arcadePanel")?.classList.contains("hidden"))init();});
})();