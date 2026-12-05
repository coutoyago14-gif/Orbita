(() => {
  const $ = (id) => document.getElementById(id);
  const cfg = window.ORBITA_CONFIG || {};
  const projectUrl = String(cfg.SUPABASE_URL || "").trim().replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const publicKey = String(cfg.SUPABASE_ANON_KEY || "").trim();
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(projectUrl) &&
    publicKey.length > 20 && !publicKey.includes("COLE_AQUI");
  let supabase = null, currentUser = null, authMode = "login", profile = null, selectedPostImage = null, activeChatUser = null, activeConversationId = null;

  const escapeHTML = (s="") => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const initials = (s="O") => (s.trim()[0] || "O").toUpperCase();
  const toast = (msg) => { $("toast").textContent = msg; $("toast").classList.add("show"); setTimeout(()=>$("toast").classList.remove("show"), 2800); };
  const setMessage = (id, msg) => { $(id).textContent = msg || ""; };
  const show = (id, yes) => $(id).classList.toggle("hidden", !yes);

  function setAuthMode(mode) {
    authMode = mode;
    document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active", b.dataset.tab===mode));
    show("nameLabel", mode==="signup");
    const terms = $("termsLabel");
    if (terms) { terms.classList.remove("hidden"); terms.style.display = mode==="signup" ? "flex" : "none"; }
    if ($("termsAccepted")) $("termsAccepted").required = mode==="signup";
    $("authSubmit").textContent = mode==="signup" ? "Criar minha conta" : "Entrar na ÓRBITA";
    $("password").autocomplete = mode==="signup" ? "new-password" : "current-password";
    setMessage("authMessage", "");
  }
  document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>setAuthMode(b.dataset.tab)));

  function setConnection(text, good=false) {
    $("connection").textContent = text;
    $("connection").classList.toggle("good", good);
  }

  async function loadProfile() {
    const { data, error } = await supabase.from("profiles").select("*").eq("id", currentUser.id).maybeSingle();
    if (error) throw error;
    profile = data;
    if (!profile) {
      const name = currentUser.user_metadata?.display_name || currentUser.email.split("@")[0];
      const { data: created, error: createError } = await supabase.from("profiles")
        .insert({id:currentUser.id, display_name:name, username:"user_"+currentUser.id.slice(0,8)})
        .select().single();
      if (createError) throw createError;
      profile = created;
    }
    updateProfileUI();
  }

  function updateProfileUI() {
    const name = profile?.display_name || "Pessoa";
    const handle = profile?.username || "usuario";
    $("sideName").textContent = name; $("sideHandle").textContent = "@"+handle;
    ["sideAvatar","composerAvatar","profileAvatar"].forEach(id=>{
      const el=$(id); el.textContent=initials(name); el.style.backgroundImage="";
      if(profile?.avatar_url){el.innerHTML=`<img class="avatar-img" src="${escapeHTML(profile.avatar_url)}" alt="Foto de perfil">`;el.classList.add("has-photo");}else{el.innerHTML=escapeHTML(initials(name));el.classList.remove("has-photo");}
    });
    $("profileName").value = name; $("profileHandle").value = handle;
    $("profileBio").value = profile?.bio || "";
    if ($("privateProfile")) $("privateProfile").checked = !!profile?.is_private;
  }

  async function enterApp() {
    show("authView", false); show("appView", true); show("logoutBtn", true);
    await loadProfile();
    await loadFeed();
    await loadStories();
    await refreshNotificationCounts();
  }

  async function loadFeed() {
    $("feed").innerHTML = '<div class="empty">Buscando conversas…</div>';
    const { data, error } = await supabase.from("posts")
      .select("id, content, image_url, created_at, author:profiles!posts_author_id_fkey(id, display_name, username, avatar_url), likes(user_id), comments(id)")
      .order("created_at", {ascending:false}).limit(50);
    if (error) { $("feed").innerHTML = '<div class="empty">Não foi possível carregar o feed. Confira as tabelas e as políticas do banco.</div>'; console.error(error); return; }
    if (!data.length) { $("feed").innerHTML = '<div class="empty">Ainda não há publicações. Seja a primeira pessoa a iniciar uma conversa ✦</div>'; return; }
    $("feed").innerHTML = data.map(post => {
      const liked = (post.likes||[]).some(l=>l.user_id===currentUser.id);
      const author = post.author || {display_name:"Pessoa", username:"usuario"};
      const date = new Date(post.created_at).toLocaleString("pt-BR",{dateStyle:"medium",timeStyle:"short"});
      return `<article class="post" data-post="${post.id}">
        <div class="post-head"><div class="avatar">${author.avatar_url?`<img class="avatar-img" src="${escapeHTML(author.avatar_url)}" alt="Foto de ${escapeHTML(author.display_name)}" loading="lazy">`:escapeHTML(initials(author.display_name))}</div><div class="post-author"><strong>${escapeHTML(author.display_name)}</strong><small>@${escapeHTML(author.username)} · ${date}</small></div></div>
        <p class="post-content">${escapeHTML(post.content).replace(/\n/g,"<br>")}</p>
        ${post.image_url?`<img class="post-image" src="${escapeHTML(post.image_url)}" alt="Imagem publicada" loading="lazy">`:""}
        <div class="post-actions"><button class="like-btn ${liked?"liked":""}" data-like="${post.id}">${liked?"♥":"♡"} ${(post.likes||[]).length} curtidas</button><span>◌ ${(post.comments||[]).length} comentários</span></div>
        <form class="comment-form" data-comment="${post.id}"><input name="comment" maxlength="500" placeholder="Escreva um comentário…" required><button aria-label="Enviar comentário">↗</button></form>
        ${post.author?.id===currentUser.id?`<div class="post-owner-actions"><button class="ghost" data-edit="${post.id}" data-content="${escapeHTML(post.content)}">Editar publicação</button><button class="danger-button" data-delete="${post.id}">Excluir publicação</button></div>`:""}<div class="comments" id="comments-${post.id}"></div>
      </article>`;
    }).join("");
    document.querySelectorAll("[data-like]").forEach(b=>b.addEventListener("click",()=>{b.classList.add("like-pop");setTimeout(()=>b.classList.remove("like-pop"),180);toggleLike(b.dataset.like);}));
    document.querySelectorAll(".post-author").forEach(el=>el.classList.add("profile-open"));
    document.querySelectorAll(".post-head").forEach(head=>{const postId=head.closest(".post")?.dataset.post;const postData=data.find(p=>p.id===postId);if(postData?.author?.id){head.querySelector(".avatar")?.addEventListener("click",()=>openPublicProfile(postData.author.id));head.querySelector(".post-author")?.addEventListener("click",()=>openPublicProfile(postData.author.id));}});
    document.querySelectorAll("[data-follow]").forEach(b=>b.addEventListener("click",()=>followUser(b.dataset.follow,b)));
    document.querySelectorAll("[data-dm]").forEach(b=>b.addEventListener("click",()=>openChat(b.dataset.dm,b.dataset.name)));
    document.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>editPost(b.dataset.edit,b.dataset.content)));
    document.querySelectorAll("[data-delete]").forEach(b=>b.addEventListener("click",()=>deletePost(b.dataset.delete,b)));
    document.querySelectorAll("[data-comment]").forEach(f=>f.addEventListener("submit",submitComment));
    for (const p of data) loadComments(p.id);
  }



  async function getFollowState(userId){
    if(!currentUser || !userId) return {iFollow:false,theyFollow:false,mutual:false};
    const [out,back] = await Promise.all([
      supabase.from("followers").select("following_id").eq("follower_id",currentUser.id).eq("following_id",userId).maybeSingle(),
      supabase.from("followers").select("follower_id").eq("follower_id",userId).eq("following_id",currentUser.id).maybeSingle()
    ]);
    if(out.error || back.error) throw (out.error || back.error);
    const iFollow=!!out.data, theyFollow=!!back.data;
    return {iFollow,theyFollow,mutual:iFollow&&theyFollow};
  }

  async function loadOwnProfileExtras(){
    if(!currentUser) return;
    const stats=$("myProfileStats"), feed=$("myProfileFeed");
    const [p,f,g,posts]=await Promise.all([
      supabase.from("posts").select("id",{count:"exact",head:true}).eq("author_id",currentUser.id),
      supabase.from("followers").select("follower_id",{count:"exact",head:true}).eq("following_id",currentUser.id),
      supabase.from("followers").select("following_id",{count:"exact",head:true}).eq("follower_id",currentUser.id),
      supabase.from("posts").select("id,content,image_url,created_at").eq("author_id",currentUser.id).order("created_at",{ascending:false}).limit(20)
    ]);
    if(stats){
      stats.innerHTML=`<div class="my-stat"><strong>${p.count||0}</strong><small>Publicações</small></div><div class="my-stat"><strong>${f.count||0}</strong><small>Seguidores</small></div><div class="my-stat"><strong>${g.count||0}</strong><small>Seguindo</small></div>`;
    }
    if(feed){
      if(posts.error){
        feed.innerHTML='<div class="empty">Não foi possível carregar suas publicações.</div>';
      }else{
        feed.innerHTML='<h3>Minhas publicações</h3>'+(posts.data?.length?posts.data.map(x=>`<article class="profile-modal-post"><p>${escapeHTML(x.content||"")}</p>${x.image_url?`<img class="post-image" src="${escapeHTML(x.image_url)}">`:""}<small>${new Date(x.created_at).toLocaleDateString("pt-BR")}</small></article>`).join(""):'<div class="empty">Você ainda não publicou nada.</div>');
      }
    }
  }

  async function followUser(targetId, button) {
    if(!targetId || !currentUser || targetId===currentUser.id) return;
    if(button) button.disabled=true;
    try{
      const {data:target,error}=await supabase.from("profiles").select("is_private").eq("id",targetId).single();
      if(error) throw error;

      const {data:existing,error:readError}=await supabase.from("followers").select("following_id").eq("follower_id",currentUser.id).eq("following_id",targetId).maybeSingle();
      if(readError) throw readError;

      if(existing){
        const {error}=await supabase.from("followers").delete().eq("follower_id",currentUser.id).eq("following_id",targetId);
        if(error) throw error;
        toast("Você deixou de seguir.");
        return;
      }

      if(target.is_private){
        const {data:request,error}=await supabase.from("follow_requests").select("id").eq("requester_id",currentUser.id).eq("target_id",targetId).maybeSingle();
        if(error) throw error;
        if(request){
          const {error}=await supabase.from("follow_requests").delete().eq("id",request.id);
          if(error) throw error;
          toast("Solicitação cancelada.");
          return;
        }
        const {error:insertError}=await supabase.from("follow_requests").insert({requester_id:currentUser.id,target_id:targetId});
        if(insertError) throw insertError;
        toast("Solicitação enviada.");
      }else{
        const {error}=await supabase.from("followers").insert({follower_id:currentUser.id,following_id:targetId});
        if(error) throw error;
        toast("Agora você está seguindo.");
      }
    }catch(error){
      console.error("Erro ao seguir:",error);
      toast("Não foi possível atualizar o seguimento. Verifique sua conexão.");
    }finally{
      if(button) button.disabled=false;
    }
  }

  async function loadStories(){
    const box=$("storiesRow");if(!box)return;
    const {data,error}=await supabase.from("stories").select("id,user_id,content,image_url,created_at,expires_at,author:profiles!stories_user_id_fkey(display_name,username,avatar_url)").gt("expires_at",new Date().toISOString()).order("created_at",{ascending:false}).limit(60);
    if(error){box.innerHTML='<div class="empty">Stories indisponíveis. Atualize o social.sql.</div>';return;}
    const groups=new Map();(data||[]).forEach(s=>{if(!groups.has(s.user_id))groups.set(s.user_id,[]);groups.get(s.user_id).push(s);});
    const own=groups.get(currentUser.id)||[];
    box.innerHTML=`<button id="storyCreateShortcut" class="story-circle"><span class="story-ring"><span class="story-initial">+</span></span><small>Seu story</small></button>`+(data||[]).map(s=>`<button class="story-circle" data-story-user="${s.user_id}"><span class="story-ring">${s.author?.avatar_url?`<img src="${escapeHTML(s.author.avatar_url)}">`:`<span class="story-initial">${escapeHTML(initials(s.author?.display_name||"O"))}</span>`}</span><small>${escapeHTML(s.author?.display_name||"Pessoa")}</small></button>`).join("");
    $("storyCreateShortcut").onclick=()=>createStory();
    box.querySelectorAll("[data-story-user]").forEach(b=>b.onclick=()=>viewStories(groups.get(b.dataset.storyUser)||[]));
  }
  async function createStory(){
    $("storyText").value="";$("storyImage").value="";$("storyCreateModal").classList.remove("hidden");
  }
  $("closeStoryCreate").onclick=()=> $("storyCreateModal").classList.add("hidden");
  $("storyCreateModal").onclick=e=>{if(e.target===$("storyCreateModal"))$("storyCreateModal").classList.add("hidden");};
  $("storyCreateForm").addEventListener("submit",async e=>{
    e.preventDefault();const content=$("storyText").value.trim();const file=$("storyImage").files?.[0];let image_url=null;
    if(file){const check=validateImage(file);if(check)return toast(check);try{image_url=await uploadImage(file,"stories");}catch(err){toast("Falha no upload da imagem.");return;}}
    if(!content&&!image_url)return toast("Adicione texto ou imagem.");
    const {error}=await supabase.from("stories").insert({user_id:currentUser.id,content,image_url});
    if(error)toast("Não foi possível publicar story.");else{$("storyCreateModal").classList.add("hidden");toast("Story publicado! Ele ficará disponível por 24 horas.");loadStories();}
  });
  function viewStories(stories){
    if(!stories.length)return;
    let i=0;const modal=$("storyModal"),content=$("storyContent");
    const showStory=()=>{const s=stories[i];content.innerHTML=`<div class="eyebrow">${escapeHTML(s.author?.display_name||"Story")} · ${i+1}/${stories.length}</div>${s.image_url?`<img src="${escapeHTML(s.image_url)}" alt="Story">`:""}${s.content?`<div class="story-text">${escapeHTML(s.content)}</div>`:""}<div class="profile-modal-actions"><button id="storyPrev" class="ghost" ${i===0?"disabled":""}>Anterior</button><button id="storyNext" class="primary">${i===stories.length-1?"Fechar":"Próximo"}</button></div>`;
      $("storyPrev").onclick=()=>{if(i>0){i--;showStory();}};
      $("storyNext").onclick=()=>{if(i<stories.length-1){i++;showStory();}else modal.classList.add("hidden");};
    };showStory();modal.classList.remove("hidden");
  }
  async function openPublicProfile(userId){
    if(!userId || !currentUser)return;
    const modal=$("profileModal"),box=$("publicProfileContent");
    box.innerHTML='<div class="empty">Carregando perfil…</div>';
    modal.classList.remove("hidden");

    const {data:user,error}=await supabase.from("profiles").select("id,display_name,username,bio,avatar_url,is_private").eq("id",userId).single();
    if(error){console.error(error);box.innerHTML='<div class="empty">Não foi possível carregar o perfil.</div>';return;}

    const own=userId===currentUser.id;
    const {data:posts}=await supabase.from("posts").select("id,content,image_url,created_at").eq("author_id",userId).order("created_at",{ascending:false}).limit(12);
    const {count:followers}=await supabase.from("followers").select("follower_id",{count:"exact",head:true}).eq("following_id",userId);
    const {count:following}=await supabase.from("followers").select("following_id",{count:"exact",head:true}).eq("follower_id",userId);

    let iFollow=false,theyFollow=false,pending=false;

    if(!own){
      const {data:out,error:e1}=await supabase.from("followers").select("following_id").eq("follower_id",currentUser.id).eq("following_id",userId).maybeSingle();
      const {data:back,error:e2}=await supabase.from("followers").select("follower_id").eq("follower_id",userId).eq("following_id",currentUser.id).maybeSingle();

      if(e1||e2){
        console.error(e1||e2);
        box.innerHTML='<div class="empty">Erro ao consultar seguimentos.</div>';
        return;
      }

      iFollow=!!out;
      theyFollow=!!back;


      if(user.is_private&&!iFollow){
        const {data:req,error:er}=await supabase.from("follow_requests").select("id").eq("requester_id",currentUser.id).eq("target_id",userId).maybeSingle();
        if(er){console.error(er);return;}
        pending=!!req;
      }
    }

    const label=iFollow?"Deixar de seguir":pending?"Solicitação enviada":"Seguir";
    const mutual=iFollow&&theyFollow;

    box.innerHTML=`<div class="avatar large">${user.avatar_url?`<img class="avatar-img" src="${escapeHTML(user.avatar_url)}">`:escapeHTML(initials(user.display_name))}</div><h2>${escapeHTML(user.display_name)}</h2><p>@${escapeHTML(user.username)} ${user.is_private?"🔒 Perfil privado":""}</p><p>${escapeHTML(user.bio||"")}</p><div>${followers||0} seguidores · ${following||0} seguindo</div>${!own?`<div class="profile-modal-actions"><button class="primary" id="profileFollowBtn" ${pending?"disabled":""}>${label}</button><button class="ghost" id="profileMessageBtn" ${mutual?"":"disabled"}>${mutual?"Mensagem":"Mensagem (sigam-se mutuamente)"}</button></div>`:""}<h3>Publicações</h3>${posts?.length?posts.map(p=>`<div class="profile-modal-post">${escapeHTML(p.content)}${p.image_url?`<img class="post-image" src="${escapeHTML(p.image_url)}">`:""}<small>${new Date(p.created_at).toLocaleDateString("pt-BR")}</small></div>`).join(""):'<div class="empty">Nenhuma publicação visível.</div>'}`;

    if(!own){
      $("profileFollowBtn").onclick=async()=>{
        await followUser(userId,$("profileFollowBtn"));
        await openPublicProfile(userId);
      };
      if(mutual){
        $("profileMessageBtn").onclick=()=>{
          modal.classList.add("hidden");
          openChat(userId,user.display_name);
        };
      }
    }
  }
  $("closeProfileModal").onclick=()=> $("profileModal").classList.add("hidden");
  $("profileModal").onclick=e=>{if(e.target===$("profileModal"))$("profileModal").classList.add("hidden");};
  $("closeStoryModal").onclick=()=> $("storyModal").classList.add("hidden");
  $("storyModal").onclick=e=>{if(e.target===$("storyModal"))$("storyModal").classList.add("hidden");};

  async function searchUsers(query){
    const box=$("searchResults");
    const q=query.trim().replace(/^@/,"");
    if(q.length<2){box.innerHTML='<div class="empty">Digite pelo menos 2 caracteres.</div>';return;}
    const {data,error}=await supabase.from("profiles").select("id,display_name,username,avatar_url,is_private").or(`display_name.ilike.%${q}%,username.ilike.%${q}%`).neq("id",currentUser.id).limit(30);
    if(error){box.innerHTML='<div class="empty">Não foi possível pesquisar usuários.</div>';return;}
    if(!data?.length){box.innerHTML='<div class="empty">Nenhuma pessoa encontrada.</div>';return;}

    const ids=data.map(u=>u.id);
    const [out,back,requests]=await Promise.all([
      supabase.from("followers").select("following_id").eq("follower_id",currentUser.id).in("following_id",ids),
      supabase.from("followers").select("follower_id").eq("following_id",currentUser.id).in("follower_id",ids),
      supabase.from("follow_requests").select("target_id").eq("requester_id",currentUser.id).in("target_id",ids)
    ]);
    if(out.error||back.error||requests.error){
      console.error(out.error||back.error||requests.error);
      box.innerHTML='<div class="empty">Erro ao consultar seus seguimentos.</div>';return;
    }
    const following=new Set((out.data||[]).map(x=>x.following_id));
    const followers=new Set((back.data||[]).map(x=>x.follower_id));
    const pending=new Set((requests.data||[]).map(x=>x.target_id));

    box.innerHTML=data.map(u=>{
      const i=following.has(u.id), mutual=i&&followers.has(u.id), wait=pending.has(u.id);
      const label=i?"Deixar de seguir":wait?"Solicitado": "Seguir";
      return `<div class="search-result"><div class="avatar">${u.avatar_url?`<img class="avatar-img" src="${escapeHTML(u.avatar_url)}">`:escapeHTML(initials(u.display_name))}</div><div class="result-info" data-open-profile="${u.id}"><strong>${escapeHTML(u.display_name)}</strong><small>@${escapeHTML(u.username)}${u.is_private?" · Perfil privado":""}</small></div><button class="ghost follow-btn" data-follow="${u.id}" ${wait?"disabled":""}>${label}</button><button class="ghost dm-btn" data-dm="${u.id}" data-name="${escapeHTML(u.display_name)}" ${mutual?"":"disabled"}>${mutual?"Mensagem":"Mensagem (sigam-se)"}</button></div>`;
    }).join("");

    box.querySelectorAll("[data-follow]").forEach(b=>b.onclick=async()=>{
      await followUser(b.dataset.follow,b);
      await searchUsers(query);
    });
    box.querySelectorAll("[data-open-profile]").forEach(el=>el.onclick=()=>openPublicProfile(el.dataset.openProfile));
    box.querySelectorAll("[data-dm]").forEach(b=>b.onclick=()=>openChat(b.dataset.dm,b.dataset.name));
  }

  async function loadNotifications(){
    const box=$("notificationsList");
    const {data,error}=await supabase.from("notifications").select("id,actor_id,kind,message,target_id,created_at,read_at,actor:profiles!notifications_actor_id_fkey(display_name,username)").eq("recipient_id",currentUser.id).order("created_at",{ascending:false}).limit(50);
    if(error){box.innerHTML='<div class="empty">Execute social.sql atualizado no Supabase para ativar notificações.</div>';return;}
    if(!data?.length){box.innerHTML='<div class="empty">Você ainda não tem notificações.</div>';setNotificationBadge(0);return;}
    const unread=data.filter(n=>!n.read_at).length;setNotificationBadge(unread);
    box.innerHTML=data.map(n=>`<div class="notification-item ${n.read_at?"":"unread"}"><div class="notification-info"><strong>${escapeHTML(n.actor?.display_name||"ÓRBITA")}</strong><small>${escapeHTML(n.message)} · ${new Date(n.created_at).toLocaleString("pt-BR")}</small></div>${n.kind==="message"?`<button class="ghost" data-notif-chat="${n.actor_id}" data-name="${escapeHTML(n.actor?.display_name||"Conversa")}">Abrir</button>`:""}</div>`).join("");
    box.querySelectorAll("[data-notif-chat]").forEach(b=>b.onclick=()=>openChat(b.dataset.notifChat,b.dataset.name));
  }
  function setNotificationBadge(count){const b=$("notificationBadge");b.textContent=count>99?"99+":String(count);b.classList.toggle("hidden",!count);}
  async function refreshNotificationCounts(){
    if(!currentUser)return;

    const {count}=await supabase.from("notifications")
      .select("id",{count:"exact",head:true})
      .eq("recipient_id",currentUser.id)
      .is("read_at",null);

    setNotificationBadge(count||0);

    const badge=$("messageBadge");
    if(badge){
      badge.textContent="";
      badge.classList.add("hidden");
    }
}

$("searchForm").addEventListener("submit",e=>{e.preventDefault();searchUsers($("searchInput").value);});
  $("markNotificationsRead").addEventListener("click",async()=>{const {error}=await supabase.from("notifications").update({read_at:new Date().toISOString()}).eq("recipient_id",currentUser.id).is("read_at",null);if(error)toast("Não foi possível marcar como lidas.");else{toast("Notificações marcadas como lidas.");loadNotifications();}});
  async function loadRequests(){
    const box=$("requestsList");
    const {data,error}=await supabase.from("follow_requests").select("id,requester_id,created_at,requester:profiles!follow_requests_requester_id_fkey(display_name,username,avatar_url)").eq("target_id",currentUser.id).order("created_at",{ascending:false});
    if(error){box.innerHTML='<div class="empty">Execute social.sql no Supabase para ativar solicitações.</div>';return;}
    if(!data?.length){box.innerHTML='<div class="empty">Nenhuma solicitação pendente.</div>';return;}
    box.innerHTML=data.map(r=>`<div class="request-card"><div><strong>${escapeHTML(r.requester?.display_name||"Pessoa")}</strong><small>@${escapeHTML(r.requester?.username||"usuario")}</small></div><button class="primary accept-request" data-accept="${r.id}" data-user="${r.requester_id}">Aceitar</button><button class="ghost reject-request" data-reject="${r.id}">Excluir</button></div>`).join("");
    box.querySelectorAll("[data-accept]").forEach(b=>b.onclick=async()=>{const {error}=await supabase.from("follow_requests").delete().eq("id",b.dataset.accept);if(error)return toast("Erro ao aceitar.");const {error:e2}=await supabase.from("followers").insert({follower_id:b.dataset.user,following_id:currentUser.id});if(e2)toast("Não foi possível aceitar.");loadRequests();});
    box.querySelectorAll("[data-reject]").forEach(b=>b.onclick=async()=>{const {error}=await supabase.from("follow_requests").delete().eq("id",b.dataset.reject);if(error)toast("Erro ao excluir solicitação.");else loadRequests();});
  }

  async function getOrCreateConversation(userId){
    const [user1,user2]=[currentUser.id,userId].sort();

    const {data:existing,error:readError}=await supabase
      .from("conversations")
      .select("id")
      .eq("user1",user1)
      .eq("user2",user2)
      .maybeSingle();

    if(readError)throw readError;
    if(existing)return existing.id;

    const {data:created,error:createError}=await supabase
      .from("conversations")
      .insert({user1,user2})
      .select("id")
      .single();

    if(!createError)return created.id;

    if(createError.code==="23505"){
      const {data:again,error:againError}=await supabase
        .from("conversations")
        .select("id")
        .eq("user1",user1)
        .eq("user2",user2)
        .single();

      if(!againError&&again)return again.id;
    }

    throw createError;
}

async function loadConversations(){
    const box=$("conversationList");

    const {data,error}=await supabase
      .from("conversations")
      .select("id,user1,user2,updated_at")
      .or(`user1.eq.${currentUser.id},user2.eq.${currentUser.id}`)
      .order("updated_at",{ascending:false});

    if(error){
      console.error(error);
      box.innerHTML='<div class="empty">Não foi possível carregar as conversas.</div>';
      return;
    }

    const rows=data||[];

    if(!rows.length){
      box.innerHTML='<div class="empty">Vocês poderão conversar quando se seguirem mutuamente.</div>';
      return;
    }

    const contacts=rows.map(c=>({
      conversation:c.id,
      user:c.user1===currentUser.id?c.user2:c.user1
    }));

    const ids=[...new Set(contacts.map(c=>c.user))];

    const {data:users,error:userError}=await supabase
      .from("profiles")
      .select("id,display_name,username")
      .in("id",ids);

    if(userError){
      console.error(userError);
      box.innerHTML='<div class="empty">Não foi possível carregar os contatos.</div>';
      return;
    }

    const byId=new Map((users||[]).map(u=>[u.id,u]));

    box.innerHTML=contacts.filter(c=>byId.has(c.user)).map(c=>{
      const u=byId.get(c.user);
      return `<button class="conversation-item" data-chat="${u.id}" data-conversation="${c.conversation}" data-name="${escapeHTML(u.display_name||"Pessoa")}"><strong>${escapeHTML(u.display_name||"Pessoa")}</strong><small>@${escapeHTML(u.username||"usuario")}</small></button>`;
    }).join("")||'<div class="empty">Nenhuma conversa disponível.</div>';

    box.querySelectorAll("[data-chat]").forEach(b=>{
      b.onclick=()=>openChat(b.dataset.chat,b.dataset.name,b.dataset.conversation);
    });
}

async function openChat(userId,name,conversationId=null){
    if(!userId||!currentUser)return;

    try{
      const state=await getFollowState(userId);

      if(!state.mutual){
        activeChatUser=null;
        activeConversationId=null;
        show("messageForm",false);
        toast("Para conversar, vocês precisam seguir um ao outro.");
        return;
      }

      activeConversationId=conversationId||await getOrCreateConversation(userId);

    }catch(error){
      console.error(error);
      toast("Não foi possível abrir a conversa.");
      return;
    }

    activeChatUser=userId;

    show("messagesPanel",true);
    show("feedPanel",false);
    show("profilePanel",false);
    show("newsPanel",false);
    show("socialPanel",false);
    show("searchPanel",false);
    show("notificationsPanel",false);

    $("chatHeader").textContent=name||"Conversa privada";
    show("messageForm",true);

    await loadChatMessages();

    document.querySelectorAll(".nav-item").forEach(x=>
      x.classList.toggle("active",x.dataset.panel==="messages")
    );
}

async function loadChatMessages(){
    if(!activeChatUser||!activeConversationId||!currentUser)return;

    try{
      const state=await getFollowState(activeChatUser);

      if(!state.mutual){
        activeChatUser=null;
        activeConversationId=null;
        show("messageForm",false);
        $("chatMessages").innerHTML='<div class="empty">Esta conversa exige seguimento mútuo.</div>';
        return;
      }
    }catch(error){
      console.error(error);
      return;
    }

    const {data,error}=await supabase
      .from("messages")
      .select("id,sender_id,content,created_at")
      .eq("conversation_id",activeConversationId)
      .order("created_at",{ascending:true})
      .limit(100);

    const box=$("chatMessages");

    if(error){
      console.error(error);
      box.innerHTML='<div class="empty">Não foi possível carregar mensagens.</div>';
      return;
    }

    box.innerHTML=(data||[]).map(m=>
      `<div class="chat-message ${m.sender_id===currentUser.id?"mine":""}"><p>${escapeHTML(m.content)}</p><small>${new Date(m.created_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}</small></div>`
    ).join("")||'<div class="empty">Comece a conversa ✦</div>';

    box.scrollTop=box.scrollHeight;
}

$("messageForm").addEventListener("submit",async e=>{
    e.preventDefault();

    if(!activeChatUser||!activeConversationId)return;

    const content=$("messageInput").value.trim();
    if(!content)return;

    try{
      const state=await getFollowState(activeChatUser);

      if(!state.mutual){
        toast("Vocês precisam seguir um ao outro para enviar mensagens.");
        return;
      }

      const {error}=await supabase.from("messages").insert({
        conversation_id:activeConversationId,
        sender_id:currentUser.id,
        content
      });

      if(error)throw error;

      $("messageInput").value="";
      await loadChatMessages();
      await loadConversations();

    }catch(error){
      console.error(error);
      toast("Mensagem não enviada. Verifique a conexão e as permissões.");
    }
});

async function editPost(id, oldContent){
    const content=prompt("Edite sua publicação:",oldContent);if(content===null)return;const trimmed=content.trim();if(!trimmed)return toast("A publicação não pode ficar vazia.");
    const {error}=await supabase.from("posts").update({content:trimmed}).eq("id",id).eq("author_id",currentUser.id);
    if(error)toast("Não foi possível editar.");else{toast("Publicação editada.");loadFeed();}
  }
  async function deletePost(id, button){
    if(!id || !currentUser) return;
    if(!confirm("Tem certeza de que deseja excluir esta publicação? Essa ação não pode ser desfeita.")) return;
    if(button) button.disabled=true;
    const {error}=await supabase.from("posts").delete().eq("id",id).eq("author_id",currentUser.id);
    if(error){if(button)button.disabled=false;toast("Não foi possível excluir. Confira sua conexão e as permissões do banco.");console.error(error);return;}
    toast("Publicação excluída.");
    await loadFeed();
  }

  async function toggleLike(postId) {
    const {data: existing, error: findError} = await supabase.from("likes").select("post_id").eq("post_id",postId).eq("user_id",currentUser.id).maybeSingle();
    if (findError) return toast("Erro ao verificar curtida.");
    const result = existing
      ? await supabase.from("likes").delete().eq("post_id",postId).eq("user_id",currentUser.id)
      : await supabase.from("likes").insert({post_id:postId,user_id:currentUser.id});
    if (result.error) toast("Não foi possível atualizar a curtida."); else loadFeed();
  }

  async function submitComment(e) {
    e.preventDefault();
    const form=e.currentTarget, postId=form.dataset.comment, content=form.comment.value.trim();
    if (!content) return;
    const {error}=await supabase.from("comments").insert({post_id:postId,user_id:currentUser.id,content});
    if (error) toast("Não foi possível comentar."); else { form.reset(); loadComments(postId); }
  }
  async function loadComments(postId) {
    const {data,error}=await supabase.from("comments").select("content,created_at,author:profiles!comments_user_id_fkey(display_name)").eq("post_id",postId).order("created_at").limit(20);
    if (error) return;
    const target=$("comments-"+postId); if(!target) return;
    target.innerHTML=(data||[]).map(c=>`<p><strong>${escapeHTML(c.author?.display_name||"Pessoa")}:</strong> ${escapeHTML(c.content)}</p>`).join("");
  }

  $("authForm").addEventListener("submit", async e=>{
    e.preventDefault();
    if(!supabase) return setMessage("authMessage","Configure primeiro o arquivo config.js.");
    setMessage("authMessage","Aguarde…");
    const email=$("email").value.trim(), password=$("password").value;
    if(authMode==="signup") {
      if (!$("termsAccepted").checked) {
        return setMessage("authMessage","Para criar sua conta, aceite os Termos de Uso.");
      }
      const display_name=$("displayName").value.trim();
      const {data,error}=await supabase.auth.signUp({email,password,options:{data:{display_name}}});
      if(error) return setMessage("authMessage",error.message);
      if(data.session) { currentUser=data.user; try{await enterApp();}catch(err){setMessage("authMessage",err.message);} }
      else setMessage("authMessage","Conta criada! Confira seu e-mail para confirmar o cadastro e depois entre.");
    } else {
      const {data,error}=await supabase.auth.signInWithPassword({email,password});
      if(error) return setMessage("authMessage",error.message);
      currentUser=data.user; try{await enterApp();}catch(err){setMessage("authMessage",err.message);}
    }
  });

  $("logoutBtn").addEventListener("click",async()=>{await supabase.auth.signOut();currentUser=null;show("appView",false);show("authView",true);show("logoutBtn",false);});
  $("postText").addEventListener("input",()=> $("charCount").textContent=$("postText").value.length+"/2000");
  function validateImage(file){if(!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type))return "Use JPG, PNG, WEBP ou GIF.";if(file.size>5*1024*1024)return "A imagem deve ter no máximo 5 MB.";return "";}
  async function uploadImage(file,folder){const ext=({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif"})[file.type];const path=`${currentUser.id}/${folder}/${Date.now()}-${crypto.randomUUID()}.${ext}`;const {error}=await supabase.storage.from("orbita-media").upload(path,file,{cacheControl:"3600",upsert:false,contentType:file.type});if(error)throw error;return supabase.storage.from("orbita-media").getPublicUrl(path).data.publicUrl;}
  $("postImageInput").addEventListener("change",()=>{const file=$("postImageInput").files[0];if(!file)return;const check=validateImage(file);if(check){toast(check);$("postImageInput").value="";return;}selectedPostImage=file;$("postImagePreview").src=URL.createObjectURL(file);show("postImagePreviewWrap",true);});
  $("removePostImage").addEventListener("click",()=>{selectedPostImage=null;$("postImageInput").value="";$("postImagePreview").src="";show("postImagePreviewWrap",false);});
  $("postForm").addEventListener("submit",async e=>{
    e.preventDefault();const content=$("postText").value.trim();if(!content&&!selectedPostImage)return toast("Escreva algo ou escolha uma foto.");
    const submit=$("postForm").querySelector("button[type=submit]");submit.disabled=true;
    try{let image_url=null;if(selectedPostImage)image_url=await uploadImage(selectedPostImage,"posts");const {error}=await supabase.from("posts").insert({author_id:currentUser.id,content:content||" ",image_url});if(error)throw error;$("postText").value="";$("charCount").textContent="0/2000";selectedPostImage=null;$("postImageInput").value="";show("postImagePreviewWrap",false);toast("Publicação enviada para a ÓRBITA.");await loadFeed();}catch(error){toast("Não foi possível publicar: "+error.message);}finally{submit.disabled=false;}
  });
  $("avatarInput").addEventListener("change",async()=>{const file=$("avatarInput").files[0];if(!file)return;const check=validateImage(file);if(check){toast(check);$("avatarInput").value="";return;}try{const avatar_url=await uploadImage(file,"avatar");const {data,error}=await supabase.from("profiles").update({avatar_url,updated_at:new Date().toISOString()}).eq("id",currentUser.id).select().single();if(error)throw error;profile=data;updateProfileUI();toast("Foto de perfil atualizada!");}catch(error){toast("Não foi possível atualizar a foto: "+error.message);}finally{$("avatarInput").value="";}});
  $("refreshBtn").addEventListener("click",loadFeed);
  $("profileForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const display_name=$("profileName").value.trim();
    const username=$("profileHandle").value.trim().toLowerCase().replace(/^@/,"");
    const bio=$("profileBio").value.trim();
    if(!/^[a-z0-9_]{3,24}$/.test(username)) return setMessage("profileMessage","Use de 3 a 24 caracteres: letras, números ou _.");
    const {data,error}=await supabase.from("profiles").update({display_name,username,bio,is_private:$("privateProfile").checked,updated_at:new Date().toISOString()}).eq("id",currentUser.id).select().single();
    if(error) return setMessage("profileMessage",error.code==="23505"?"Esse @usuário já está em uso.":error.message);
    profile=data;updateProfileUI();setMessage("profileMessage","Perfil salvo com sucesso.");
  });


  const newsFeeds = {
    world: "https://news.google.com/rss?hl=pt-BR&gl=BR&ceid=BR:pt-419",
    brasil: "https://news.google.com/rss/headlines/section/topic/NATION?hl=pt-BR&gl=BR&ceid=BR:pt-419",
    technology: "https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=pt-BR&gl=BR&ceid=BR:pt-419",
    science: "https://news.google.com/rss/headlines/section/topic/SCIENCE?hl=pt-BR&gl=BR&ceid=BR:pt-419",
    business: "https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=pt-BR&gl=BR&ceid=BR:pt-419"
  };
  let activeNewsCategory = "world";
  async function loadNews(category=activeNewsCategory) {
    activeNewsCategory = category;
    document.querySelectorAll(".news-category").forEach(b=>b.classList.toggle("active",b.dataset.news===category));
    const list = $("newsList");
    list.innerHTML = '<div class="empty">Buscando notícias…</div>';
    try {
      const rss = encodeURIComponent(newsFeeds[category] || newsFeeds.world);
      const response = await fetch("https://api.rss2json.com/v1/api.json?rss_url="+rss);
      if (!response.ok) throw new Error("Falha ao consultar notícias");
      const result = await response.json();
      if (result.status !== "ok" || !Array.isArray(result.items) || !result.items.length) throw new Error("Nenhuma notícia disponível agora");
      list.innerHTML = result.items.slice(0,20).map(item => {
        const title = escapeHTML(item.title || "Notícia");
        const source = escapeHTML(item.author || item.feed?.title || "Fonte externa");
        const date = item.pubDate ? new Date(item.pubDate).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}) : "";
        const url = /^https?:\/\//i.test(item.link || "") ? escapeHTML(item.link) : "#";
        return `<article class="news-card"><div class="news-meta"><span>${source}</span><time>${escapeHTML(date)}</time></div><h3>${title}</h3><a href="${url}" target="_blank" rel="noopener noreferrer">Ler matéria original ↗</a></article>`;
      }).join("");
    } catch (error) {
      list.innerHTML = '<div class="empty">Não foi possível carregar as notícias agora. Verifique sua conexão e tente novamente.</div>';
    }
  }
  document.querySelectorAll(".news-category").forEach(b=>b.addEventListener("click",()=>loadNews(b.dataset.news)));
  $("refreshNewsBtn")?.addEventListener("click",()=>loadNews());

  document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>{
    document.querySelectorAll(".nav-item").forEach(x=>x.classList.toggle("active",x===b));
    show("feedPanel",b.dataset.panel==="feed");show("profilePanel",b.dataset.panel==="profile");show("newsPanel",b.dataset.panel==="news");show("socialPanel",b.dataset.panel==="social");show("messagesPanel",b.dataset.panel==="messages");show("searchPanel",b.dataset.panel==="search");show("notificationsPanel",b.dataset.panel==="notifications");
    if(b.dataset.panel==="news") loadNews(); if(b.dataset.panel==="profile") loadOwnProfileExtras(); if(b.dataset.panel==="social") loadRequests(); if(b.dataset.panel==="messages") loadConversations(); if(b.dataset.panel==="notifications") loadNotifications();
  }));

  if(!configured) {
    setConnection("Configuração pendente");
    setMessage("authMessage","Para ativar a rede online, configure a URL e a chave pública do Supabase no arquivo config.js.");
    $("authSubmit").disabled=true;
  } else {
    supabase=window.supabase.createClient(projectUrl,publicKey);
    setConnection("Conectando…");
    supabase.auth.getSession().then(async({data})=>{
      if(data.session){currentUser=data.session.user;try{await enterApp();setConnection("Conectado",true);}catch(e){console.error(e);toast("Erro ao carregar perfil. Verifique o SQL do projeto.");}}
      else {setConnection("Pronto para entrar",true);}
    });
    supabase.auth.onAuthStateChange((_event,session)=>{if(session){currentUser=session.user;}});
    supabase.channel("orbita-live").on("postgres_changes",{event:"INSERT",schema:"public",table:"notifications",filter:`recipient_id=eq.${currentUser?.id||""}`},()=>{refreshNotificationCounts();if(!$("notificationsPanel").classList.contains("hidden"))loadNotifications();}).subscribe();
    supabase.channel("orbita-messages")
      .on("postgres_changes",{
        event:"INSERT",
        schema:"public",
        table:"messages"
      },(payload)=>{
        if(activeConversationId && payload.new?.conversation_id===activeConversationId){
          loadChatMessages();
        }
      }).subscribe();
  }
})();