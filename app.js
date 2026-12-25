(() => {
  const $ = (id) => document.getElementById(id);
  const cfg = window.ORBITA_CONFIG || {};
  const projectUrl = String(cfg.SUPABASE_URL || "").trim().replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const publicKey = String(cfg.SUPABASE_ANON_KEY || "").trim();
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(projectUrl) &&
    publicKey.length > 20 && !publicKey.includes("COLE_AQUI");
  let supabase = null, currentUser = null, authMode = "login", profile = null, selectedPostImage = null, selectedPostVideo = null, activeChatUser = null, activeConversationId = null;
let notificationChannel = null;
  let geekNewsTimer = null;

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
    ["sideAvatar","composerAvatar","profileAvatar","topAvatar"].forEach(id=>{
      const el=$(id); el.textContent=initials(name); el.style.backgroundImage="";
      if(profile?.avatar_url){el.innerHTML=`<img class="avatar-img" src="${escapeHTML(profile.avatar_url)}" alt="Foto de perfil">`;el.classList.add("has-photo");}else{el.innerHTML=escapeHTML(initials(name));el.classList.remove("has-photo");}
    });
    $("profileName").value = name; $("profileHandle").value = handle;
    $("profileBio").value = profile?.bio || "";
    if ($("privateProfile")) $("privateProfile").checked = !!profile?.is_private;
  }

  async function enterApp() {
  show("authView", false);
  show("appView", true);
  show("topbarActions", true);
  await loadProfile();

  if (typeof window.iniciarOrbitaPush === "function") {
    window.iniciarOrbitaPush().catch(error => {
      console.error("[ÓRBITA PUSH] Erro ao iniciar:", error);
    });
  }

  await loadFeed();
  await loadStories();
  await refreshNotificationCounts();

  if (notificationChannel) await supabase.removeChannel(notificationChannel);

  notificationChannel = supabase.channel("orbita-live-" + currentUser.id)
    .on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "notifications",
      filter: `recipient_id=eq.${currentUser.id}`
    }, () => {
      refreshNotificationCounts();
      if (!$("notificationsPanel").classList.contains("hidden")) loadNotifications();
    })
    .subscribe();
}
async function loadCommunityFeed(targetId, geekOnly=false) {
    $(targetId).innerHTML = '<div class="empty">Buscando conversas…</div>';
    const { data, error } = await supabase.from("posts")
      .select("id, category, content, image_url, video_url, media_type, created_at, author:profiles!posts_author_id_fkey(id, display_name, username, avatar_url), likes(user_id), comments(id)")
      .filter("category", geekOnly ? "neq" : "eq", "geral")
    .order("created_at", {ascending:false}).limit(50);
    if (error) { $(targetId).innerHTML = '<div class="empty">Não foi possível carregar o feed. Confira as tabelas e as políticas do banco.</div>'; console.error(error); return; }
    if (!data.length) { $(targetId).innerHTML = '<div class="empty">Ainda não há publicações. Seja a primeira pessoa a iniciar uma conversa ✦</div>'; return; }
    $(targetId).innerHTML = data.map(post => {
      const liked = (post.likes||[]).some(l=>l.user_id===currentUser.id);
      const author = post.author || {display_name:"Pessoa", username:"usuario"};
      const date = new Date(post.created_at).toLocaleString("pt-BR",{dateStyle:"medium",timeStyle:"short"});
      return `<article class="post" data-post="${post.id}">
        <div class="post-head"><div class="avatar">${author.avatar_url?`<img class="avatar-img" src="${escapeHTML(author.avatar_url)}" alt="Foto de ${escapeHTML(author.display_name)}" loading="lazy">`:escapeHTML(initials(author.display_name))}</div><div class="post-author"><strong>${escapeHTML(author.display_name)}</strong><small>@${escapeHTML(author.username)} · ${date}</small></div></div>${geekOnly ? `<span class="geek-post-tag">${escapeHTML(post.category || "Geek")}</span>` : ""}
        <p class="post-content">${escapeHTML(post.content).replace(/\n/g,"<br>")}</p>
        ${renderPostMedia(post)}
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




async function loadFeed() {
  return loadCommunityFeed("feed", false);
}


async function loadGeekFeed() {
  return loadCommunityFeed("geekFeed", true);
}

function safeGeekNewsUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

function renderGeekNews(items) {
  const container = $("geekNewsFeed");
  container.replaceChildren();

  if (!Array.isArray(items) || !items.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Ainda não há notícias disponíveis. Tente atualizar em alguns instantes.";
    container.appendChild(empty);
    return;
  }

  for (const item of items) {
    const articleUrl = safeGeekNewsUrl(item.url);
    if (!articleUrl) continue;

    const card = document.createElement("article");
    card.className = "geek-news-card";

    const imageUrl = safeGeekNewsUrl(item.image);
    if (imageUrl) {
      const media = document.createElement("div");
      media.className = "geek-news-media";

      const img = document.createElement("img");
      img.src = imageUrl;
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";

      const fallback = document.createElement("div");
      fallback.className = "geek-news-placeholder";
      fallback.textContent = "ÓRBITA GEEK";
      fallback.hidden = true;

      img.addEventListener("error", () => {
        img.remove();
        fallback.hidden = false;
      }, { once: true });

      media.append(img, fallback);
      card.appendChild(media);
    } else {
      const fallback = document.createElement("div");
      fallback.className = "geek-news-placeholder";
      fallback.textContent = "ÓRBITA GEEK";
      card.appendChild(fallback);
    }

    const content = document.createElement("div");
    content.className = "geek-news-content";

    const meta = document.createElement("div");
    meta.className = "geek-news-meta";

    const category = document.createElement("span");
    category.textContent = String(item.category || "Geek");

    const source = document.createElement("span");
    source.textContent = String(item.source || "Fonte");
    meta.append(category, source);

    const title = document.createElement("h4");
    title.textContent = String(item.title || "Notícia Geek");

    const description = document.createElement("p");
    description.textContent = String(item.description || "Acesse a matéria original para conferir todos os detalhes.");

    const footer = document.createElement("div");
    footer.className = "geek-news-footer";

    const date = document.createElement("time");
    const parsedDate = item.date ? new Date(item.date) : null;
    if (parsedDate && !Number.isNaN(parsedDate.getTime())) {
      date.dateTime = parsedDate.toISOString();
      date.textContent = parsedDate.toLocaleDateString("pt-BR");
    }

    const link = document.createElement("a");
    link.href = articleUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Ler matéria ↗";

    footer.append(date, link);
    content.append(meta, title, description, footer);
    card.appendChild(content);
    container.appendChild(card);
  }

  if (!container.children.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "Não foi possível exibir as notícias recebidas.";
    container.appendChild(empty);
  }
}

async function loadGeekNews() {
  const container = $("geekNewsFeed");
  const status = $("geekNewsStatus");
  if (!container || !status) return;

  if (!container.children.length) {
    const loading = document.createElement("div");
    loading.className = "empty";
    loading.textContent = "Buscando notícias de anime, filmes e séries…";
    container.appendChild(loading);
  }

  status.textContent = "Atualizando notícias…";

  try {
    const response = await fetch("https://orbita-nine-pi.vercel.app/api/geek-news", { cache: "no-store" });
    if (!response.ok) throw new Error("Servidor de notícias respondeu " + response.status);

    const data = await response.json();
    renderGeekNews(data.items);

    const updated = data.updatedAt ? new Date(data.updatedAt) : new Date();
    const time = Number.isNaN(updated.getTime())
      ? ""
      : updated.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

    const sources = Array.isArray(data.sources) ? data.sources.length : 0;
    status.textContent = "Atualizado às " + time + (sources ? " · " + sources + " fontes" : "");
  } catch (error) {
    console.error("Erro ao carregar Notícias Geek:", error);
    status.textContent = "Não foi possível atualizar. Tente novamente.";
    if (!container.children.length || container.querySelector(".empty")) {
      const message = document.createElement("div");
      message.className = "empty";
      message.textContent = "As notícias não puderam ser carregadas agora. Verifique sua conexão e tente novamente.";
      container.replaceChildren(message);
    }
  }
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
      supabase.from("posts").select("id,content,image_url,video_url,media_type,created_at").eq("author_id",currentUser.id).order("created_at",{ascending:false}).limit(20)
    ]);
    if(stats){
      stats.innerHTML=`<div class="my-stat"><strong>${p.count||0}</strong><small>Publicações</small></div><div class="my-stat"><strong>${f.count||0}</strong><small>Seguidores</small></div><div class="my-stat"><strong>${g.count||0}</strong><small>Seguindo</small></div>`;
    }
    if(feed){
      if(posts.error){
        feed.innerHTML='<div class="empty">Não foi possível carregar suas publicações.</div>';
      }else{
        feed.innerHTML='<h3>Minhas publicações</h3>'+(posts.data?.length?posts.data.map(x=>`<article class="profile-modal-post"><p>${escapeHTML(x.content||"")}</p>${renderPostMedia(x)}<small>${new Date(x.created_at).toLocaleDateString("pt-BR")}</small></article>`).join(""):'<div class="empty">Você ainda não publicou nada.</div>');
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
    const box=$("storiesRow");
    if(!box)return;

    const {data,error}=await supabase.from("stories")
      .select("id,user_id,content,image_url,video_url,media_type,created_at,expires_at,author:profiles!stories_user_id_fkey(display_name,username,avatar_url)")
      .gt("expires_at",new Date().toISOString())
      .order("created_at",{ascending:false}).limit(60);

    if(error){
      box.innerHTML='<div class="empty">Stories indisponíveis. Confira as permissões do banco.</div>';
      console.error(error);
      return;
    }

    for(const s of (data||[])){
      if(s.video_url){
        if(/^https?:\/\//i.test(s.video_url)){
          s.media_url=s.video_url;
        }else{
          const {data:signed,error:signError}=await supabase.storage
            .from("orbita-story-videos").createSignedUrl(s.video_url,3600);
          if(!signError)s.media_url=signed.signedUrl;
          else console.error("Falha ao liberar vídeo do Story:",signError);
        }
      }else if(s.image_url){
        if(/^https?:\/\//i.test(s.image_url)){
          s.media_url=s.image_url;
        }else{
          const {data:signed,error:signError}=await supabase.storage
            .from("orbita-story-media").createSignedUrl(s.image_url,3600);
          if(!signError)s.media_url=signed.signedUrl;
          else console.error("Falha ao liberar imagem do Story:",signError);
        }
      }
    }

    const groups=new Map();
    (data||[]).forEach(s=>{
      if(!groups.has(s.user_id))groups.set(s.user_id,[]);
      groups.get(s.user_id).push(s);
    });

    box.innerHTML=
      `<button id="storyCreateShortcut" class="story-circle"><span class="story-ring"><span class="story-initial">+</span></span><small>Seu story</small></button>`+
      [...groups.entries()].map(([userId,userStories])=>{
        const s=userStories[0];
        return `<button class="story-circle" data-story-user="${userId}"><span class="story-ring">${s.author?.avatar_url?`<img src="${escapeHTML(s.author.avatar_url)}">`:`<span class="story-initial">${escapeHTML(initials(s.author?.display_name||"O"))}</span>`}</span><small>${escapeHTML(s.author?.display_name||"Pessoa")}</small></button>`;
      }).join("");

    $("storyCreateShortcut").onclick=()=>createStory();
    box.querySelectorAll("[data-story-user]").forEach(b=>{
      b.onclick=()=>viewStories(groups.get(b.dataset.storyUser)||[]);
    });
  }

  async function createStory(){
    $("storyText").value="";
    $("storyImage").value="";
    $("storyVideo").value="";
    $("storyCreateModal").classList.remove("hidden");
  }

  $("closeStoryCreate").onclick=()=> $("storyCreateModal").classList.add("hidden");
  $("storyCreateModal").onclick=e=>{
    if(e.target===$("storyCreateModal"))$("storyCreateModal").classList.add("hidden");
  };

  $("storyCreateForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const content=$("storyText").value.trim();
    const imageFile=$("storyImage").files?.[0];
    const videoFile=$("storyVideo").files?.[0];

    if(imageFile&&videoFile)return toast("Escolha uma imagem ou um vídeo, não os dois.");

    if(imageFile){
      const check=validateImage(imageFile);
      if(check)return toast(check);
    }
    if(videoFile){
      const check=validateVideo(videoFile);
      if(check)return toast(check);
    }

    if(!content&&!imageFile&&!videoFile)
      return toast("Adicione texto, imagem ou vídeo.");

    const submit=$("storyCreateForm").querySelector('button[type="submit"],button:not([type])');
    if(submit)submit.disabled=true;

    try{
      let image_url=null,video_url=null,media_type=null;

      if(imageFile){
        image_url=await uploadPrivateStoryFile(imageFile,"orbita-story-media","stories");
        media_type="image";
      }
      if(videoFile){
        video_url=await uploadPrivateStoryFile(videoFile,"orbita-story-videos","stories");
        media_type="video";
      }

      const {error}=await supabase.from("stories").insert({
        user_id:currentUser.id,content,image_url,video_url,media_type
      });
      if(error)throw error;

      $("storyCreateModal").classList.add("hidden");
      toast("Story publicado! Ele ficará disponível por 24 horas.");
      await loadStories();
    }catch(err){
      console.error(err);
      toast("Não foi possível publicar Story: "+err.message);
    }finally{
      if(submit)submit.disabled=false;
    }
  });

  function viewStories(stories){
    if(!stories.length)return;
    let i=0;
    const modal=$("storyModal"),content=$("storyContent");

    const showStory=()=>{
      const s=stories[i];
      const media=s.media_url
        ? (s.video_url
          ? `<video class="story-video" src="${escapeHTML(s.media_url)}" controls autoplay playsinline></video>`
          : `<img src="${escapeHTML(s.media_url)}" alt="Story">`)
        : "";

      content.innerHTML=
        `<div class="eyebrow">${escapeHTML(s.author?.display_name||"Story")} · ${i+1}/${stories.length}</div>`+
        media+
        `${s.content?`<div class="story-text">${escapeHTML(s.content)}</div>`:""}`+
        `<div class="profile-modal-actions"><button id="storyPrev" class="ghost" ${i===0?"disabled":""}>Anterior</button><button id="storyNext" class="primary">${i===stories.length-1?"Fechar":"Próximo"}</button></div>`;

      $("storyPrev").onclick=()=>{
        if(i>0){i--;showStory();}
      };
      $("storyNext").onclick=()=>{
        if(i<stories.length-1){i++;showStory();}
        else modal.classList.add("hidden");
      };
    };

    showStory();
    modal.classList.remove("hidden");
  }

  async function openPublicProfile(userId){
    if(!userId || !currentUser)return;
    const modal=$("profileModal"),box=$("publicProfileContent");
    box.innerHTML='<div class="empty">Carregando perfil…</div>';
    modal.classList.remove("hidden");

    const {data:user,error}=await supabase.from("profiles").select("id,display_name,username,bio,avatar_url,is_private").eq("id",userId).single();
    if(error){console.error(error);box.innerHTML='<div class="empty">Não foi possível carregar o perfil.</div>';return;}

    const own=userId===currentUser.id;
    const {data:posts}=await supabase.from("posts").select("id,content,image_url,video_url,media_type,created_at").eq("author_id",userId).order("created_at",{ascending:false}).limit(12);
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

    box.innerHTML=`<div class="avatar large">${user.avatar_url?`<img class="avatar-img" src="${escapeHTML(user.avatar_url)}">`:escapeHTML(initials(user.display_name))}</div><h2>${escapeHTML(user.display_name)}</h2><p>@${escapeHTML(user.username)} ${user.is_private?"🔒 Perfil privado":""}</p><p>${escapeHTML(user.bio||"")}</p><div>${followers||0} seguidores · ${following||0} seguindo</div>${!own?`<div class="profile-modal-actions"><button class="primary" id="profileFollowBtn" ${pending?"disabled":""}>${label}</button><button class="ghost" id="profileMessageBtn" ${mutual?"":"disabled"}>${mutual?"Mensagem":"Mensagem (sigam-se mutuamente)"}</button></div>`:""}<h3>Publicações</h3>${posts?.length?posts.map(p=>`<div class="profile-modal-post">${escapeHTML(p.content)}${renderPostMedia(p)}<small>${new Date(p.created_at).toLocaleDateString("pt-BR")}</small></div>`).join(""):'<div class="empty">Nenhuma publicação visível.</div>'}`;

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
  const box = $("notificationsList");
  const {data, error} = await supabase
    .from("notifications")
    .select("id,actor_id,type,message,created_at,read")
    .eq("recipient_id", currentUser.id)
    .order("created_at", {ascending:false})
    .limit(50);

  if(error){
    console.error("Erro ao carregar notificações:", error);
    box.innerHTML = '<div class="empty">Não foi possível carregar as notificações.</div>';
    return;
  }

  if(!data?.length){
    box.innerHTML = '<div class="empty">Você ainda não tem notificações.</div>';
    setNotificationBadge(0);
    return;
  }

  const actorIds = [...new Set(data.map(n => n.actor_id).filter(Boolean))];
  const actors = {};

  if(actorIds.length){
    const {data: profiles, error: profileError} = await supabase
      .from("profiles")
      .select("id,display_name,username")
      .in("id", actorIds);

    if(profileError) console.error("Erro ao buscar autores:", profileError);
    (profiles || []).forEach(a => actors[a.id] = a);
  }

  setNotificationBadge(data.filter(n => !n.read).length);

  box.innerHTML = data.map(n => {
    const actor = actors[n.actor_id] || {};
    const name = actor.display_name || "ÓRBITA";
    const isMessage = n.type === "message";

    return `<div class="notification-item ${n.read ? "" : "unread"}">
      <div class="notification-info">
        <strong>${escapeHTML(name)}</strong>
        <small>${escapeHTML(n.message || "Nova notificação")} · ${new Date(n.created_at).toLocaleString("pt-BR")}</small>
      </div>
      ${isMessage ? `<button class="ghost" data-notif-chat="${escapeHTML(n.actor_id || "")}" data-name="${escapeHTML(name)}">Abrir</button>` : ""}
    </div>`;
  }).join("");

  box.querySelectorAll("[data-notif-chat]").forEach(b => {
    b.onclick = () => openChat(b.dataset.notifChat, b.dataset.name);
  });
}
function setNotificationBadge(count){const b=$("notificationBadge");b.textContent=count>99?"99+":String(count);b.classList.toggle("hidden",!count);}
  async function refreshNotificationCounts(){
  if(!currentUser) return;

  const {count, error} = await supabase
    .from("notifications")
    .select("id", {count:"exact", head:true})
    .eq("recipient_id", currentUser.id)
    .eq("read", false);

  if(error){
    console.error("Erro ao contar notificações:", error);
    return;
  }

  setNotificationBadge(count || 0);

  const badge = $("messageBadge");
  if(badge){
    badge.textContent = "";
    badge.classList.add("hidden");
  }
}

$("searchForm").addEventListener("submit",e=>{e.preventDefault();searchUsers($("searchInput").value);});
  $("markNotificationsRead").addEventListener("click", async()=>{
  const {error} = await supabase
    .from("notifications")
    .update({read:true})
    .eq("recipient_id", currentUser.id)
    .eq("read", false);

  if(error) toast("Não foi possível marcar como lidas.");
  else{
    toast("Notificações marcadas como lidas.");
    await loadNotifications();
    await refreshNotificationCounts();
  }
});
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
  const conversationIds=contacts.map(c=>c.conversation);

  const [userResult,messageResult]=await Promise.all([
    supabase.from("profiles")
      .select("id,display_name,username,avatar_url")
      .in("id",ids),
    supabase.from("messages")
      .select("conversation_id,sender_id,content,created_at")
      .in("conversation_id",conversationIds)
      .order("created_at",{ascending:false})
  ]);

  if(userResult.error){
    console.error(userResult.error);
    box.innerHTML='<div class="empty">Não foi possível carregar os contatos.</div>';
    return;
  }

  if(messageResult.error) console.error(messageResult.error);

  const byId=new Map((userResult.data||[]).map(u=>[u.id,u]));
  const latestByConversation=new Map();

  (messageResult.data||[]).forEach(m=>{
    if(!latestByConversation.has(m.conversation_id)){
      latestByConversation.set(m.conversation_id,m);
    }
  });

  box.innerHTML=contacts.filter(c=>byId.has(c.user)).map(c=>{
    const u=byId.get(c.user);
    const last=latestByConversation.get(c.conversation);
    const avatar=u.avatar_url
      ? `<img class="avatar-img" src="${escapeHTML(u.avatar_url)}" alt="">`
      : escapeHTML(initials(u.display_name||"Pessoa"));
    const preview=last
      ? `${last.sender_id===currentUser.id?"Você: ":""}${last.content||"Mensagem"}`
      : "Nenhuma mensagem ainda";

    return `<button class="conversation-item" data-chat="${u.id}" data-conversation="${c.conversation}" data-name="${escapeHTML(u.display_name||"Pessoa")}">
      <span class="avatar conversation-avatar">${avatar}</span>
      <span class="conversation-info">
        <strong>${escapeHTML(u.display_name||"Pessoa")}</strong>
        <small class="conversation-preview">${escapeHTML(preview)}</small>
      </span>
    </button>`;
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

    openPanel("messages", false);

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

  $("logoutBtn").addEventListener("click",async()=>{await supabase.auth.signOut();currentUser=null;show("appView",false);show("authView",true);show("topbarActions",false);});
  $("postText").addEventListener("input",()=> $("charCount").textContent=$("postText").value.length+"/2000");
  function validateImage(file){if(!["image/jpeg","image/png","image/webp","image/gif"].includes(file.type))return "Use JPG, PNG, WEBP ou GIF.";if(file.size>5*1024*1024)return "A imagem deve ter no máximo 5 MB.";return "";}
  async function uploadImage(file,folder){const ext=({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif"})[file.type];const path=`${currentUser.id}/${folder}/${Date.now()}-${crypto.randomUUID()}.${ext}`;const {error}=await supabase.storage.from("orbita-media").upload(path,file,{cacheControl:"3600",upsert:false,contentType:file.type});if(error)throw error;return supabase.storage.from("orbita-media").getPublicUrl(path).data.publicUrl;}

  function validateVideo(file){
    if(!["video/mp4","video/webm","video/quicktime"].includes(file.type))
      return "Use vídeo MP4, WebM ou MOV.";
    if(file.size>50*1024*1024)
      return "O vídeo deve ter no máximo 50 MB.";
    return "";
  }

  function mediaExtension(file){
    return ({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif",
      "video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov"})[file.type];
  }

  async function uploadPostVideo(file){
    const path=`${currentUser.id}/posts/${Date.now()}-${crypto.randomUUID()}.${mediaExtension(file)}`;
    const {error}=await supabase.storage.from("orbita-post-videos").upload(path,file,{
      cacheControl:"3600",upsert:false,contentType:file.type
    });
    if(error)throw error;
    return supabase.storage.from("orbita-post-videos").getPublicUrl(path).data.publicUrl;
  }

  async function uploadPrivateStoryFile(file,bucket,folder){
    const path=`${currentUser.id}/${folder}/${Date.now()}-${crypto.randomUUID()}.${mediaExtension(file)}`;
    const {error}=await supabase.storage.from(bucket).upload(path,file,{
      cacheControl:"3600",upsert:false,contentType:file.type
    });
    if(error)throw error;
    return path;
  }

  function renderPostMedia(post){
    if(post.video_url)
      return `<video class="post-video" controls playsinline preload="metadata" src="${escapeHTML(post.video_url)}"></video>`;
    if(post.image_url)
      return `<img class="post-image" src="${escapeHTML(post.image_url)}" alt="Imagem publicada" loading="lazy">`;
    return "";
  }

  $("postImageInput").addEventListener("change",()=>{
    const file=$("postImageInput").files[0];
    if(!file)return;
    const check=validateImage(file);
    if(check){toast(check);$("postImageInput").value="";return;}
    selectedPostImage=file;
    selectedPostVideo=null;
    $("postVideoInput").value="";
    $("postImagePreview").src=URL.createObjectURL(file);
    $("postVideoPreview").classList.add("hidden");
    $("postVideoPreview").removeAttribute("src");
    $("postVideoPreview").load();
    show("postImagePreviewWrap",true);
  });

  $("postVideoInput").addEventListener("change",()=>{
    const file=$("postVideoInput").files[0];
    if(!file)return;
    const check=validateVideo(file);
    if(check){toast(check);$("postVideoInput").value="";return;}
    selectedPostVideo=file;
    selectedPostImage=null;
    $("postImageInput").value="";
    $("postImagePreview").src="";
    show("postImagePreviewWrap",false);
    $("postVideoPreview").src=URL.createObjectURL(file);
    $("postVideoPreview").classList.remove("hidden");
    $("postImagePreviewWrap").classList.remove("hidden");
  });

  $("removePostImage").addEventListener("click",()=>{
    selectedPostImage=null;
    selectedPostVideo=null;
    $("postImageInput").value="";
    $("postVideoInput").value="";
    $("postImagePreview").src="";
    $("postVideoPreview").pause();
    $("postVideoPreview").removeAttribute("src");
    $("postVideoPreview").load();
    $("postVideoPreview").classList.add("hidden");
    show("postImagePreviewWrap",false);
  });

  $("postForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const content=$("postText").value.trim();
    if(!content&&!selectedPostImage&&!selectedPostVideo)
      return toast("Escreva algo ou escolha uma foto ou vídeo.");

    const submit=$("postForm").querySelector("button[type=submit]");
    submit.disabled=true;

    try{
      let image_url=null,video_url=null,media_type=null;
      if(selectedPostImage){
        image_url=await uploadImage(selectedPostImage,"posts");
        media_type="image";
      }
      if(selectedPostVideo){
        video_url=await uploadPostVideo(selectedPostVideo);
        media_type="video";
      }

      const {error}=await supabase.from("posts").insert({
        author_id:currentUser.id,
        content:content||" ",
        image_url,video_url,media_type,
        category:"geral"
      });
      if(error)throw error;

      $("postText").value="";
      $("charCount").textContent="0/2000";
      selectedPostImage=null;
      selectedPostVideo=null;
      $("postImageInput").value="";
      $("postVideoInput").value="";
      $("postImagePreview").src="";
      $("postVideoPreview").pause();
      $("postVideoPreview").removeAttribute("src");
      $("postVideoPreview").load();
      $("postVideoPreview").classList.add("hidden");
      show("postImagePreviewWrap",false);
      toast("Publicação enviada para a ÓRBITA.");
      await loadFeed();
    }catch(error){
      console.error(error);
      toast("Não foi possível publicar: "+error.message);
    }finally{
      submit.disabled=false;
    }
  });

  $("geekPostForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const content=$("geekPostText").value.trim();
    if(!content) return toast("Escreva algo antes de publicar.");
    const submit=$("geekPostForm").querySelector('button[type="submit"]');
    submit.disabled=true;
    try{
      const {error}=await supabase.from("posts").insert({
        author_id:currentUser.id,
        content,
        category:$("geekCategory").value
      });
      if(error) throw error;
      $("geekPostText").value="";
      toast("Publicação enviada para a ÓRBITA Geek!");
      await loadGeekFeed();
    }catch(error){
      console.error(error);
      toast("Não foi possível publicar: "+error.message);
    }finally{
      submit.disabled=false;
    }
  });

  $("refreshGeekBtn").addEventListener("click",loadGeekFeed);
  $("refreshGeekNewsBtn")?.addEventListener("click",loadGeekNews);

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

  function openPanel(panel, shouldLoad=true){
    const panels=["feed","profile","news","social","messages","search","notifications","geek","arcade"];
    panels.forEach(name=>show(name+"Panel",name===panel));
    document.querySelectorAll(".nav-item").forEach(x=>{
      x.classList.toggle("active",x.dataset.panel===panel);
    });

    if(geekNewsTimer) {
      clearInterval(geekNewsTimer);
      geekNewsTimer = null;
    }
    if(!shouldLoad) return;
    if(panel==="arcade") window.dispatchEvent(new Event("orbita:arcade-open"));
    if(panel==="news") loadNews();
    if(panel==="profile") loadOwnProfileExtras();
    if(panel==="social") loadRequests();
    if(panel==="messages") loadConversations();
    if(panel==="notifications") loadNotifications();
    if(panel==="geek") {
      loadGeekFeed();
      loadGeekNews();
      geekNewsTimer = setInterval(() => {
        if (!$("geekPanel").classList.contains("hidden")) loadGeekNews();
      }, 15 * 60 * 1000);
    }
  }

  document.querySelectorAll("[data-panel]").forEach(b=>{
    b.addEventListener("click",()=>openPanel(b.dataset.panel));
  });

  $("profileBtn").addEventListener("click",()=>openPanel("profile"));
  $("notificationsBtn").addEventListener("click",()=>openPanel("notifications"));



  if(!configured) {
    setConnection("Configuração pendente");
    setMessage("authMessage","Para ativar a rede online, configure a URL e a chave pública do Supabase no arquivo config.js.");
    $("authSubmit").disabled=true;
  } else {
    supabase=window.supabase.createClient(projectUrl,publicKey);
    window.orbitaSupabase = supabase;

    window.addEventListener("orbita-fcm-token", async (event) => {
      const token = String(event.detail?.token || "").trim();

      if (!token || !currentUser || !supabase) return;

      const { error } = await supabase.from("push_tokens").upsert({
        user_id: currentUser.id,
        token,
        platform: "android",
        updated_at: new Date().toISOString()
      }, { onConflict: "token" });

      if (error) {
        console.error("[ÓRBITA PUSH] Erro ao salvar token:", error);
      } else {
        console.log("[ÓRBITA PUSH] Token do dispositivo salvo.");
      }
    });
    setConnection("Conectando…");
    supabase.auth.getSession().then(async({data})=>{
      if(data.session){currentUser=data.session.user;try{await enterApp();setConnection("Conectado",true);}catch(e){console.error(e);toast("Erro ao carregar perfil. Verifique o SQL do projeto.");}}
      else {setConnection("Pronto para entrar",true);}
    });
    supabase.auth.onAuthStateChange((_event,session)=>{if(session){currentUser=session.user;}});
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
