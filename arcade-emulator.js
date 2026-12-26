(() => {
  let frame = null, romUrl = null, stream = null, currentFile = null;
  const $ = id => document.getElementById(id);
  const say = message => { const el=$("arcadeEmulatorStatus"); if(el) el.textContent=message; };
  const escAttr = value => String(value).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;");

  async function start(file) {
    if (!file) throw new Error("Selecione sua ROM .sfc ou .smc.");
    if (!/\.(sfc|smc)$/i.test(file.name)) throw new Error("Formato inválido. Escolha uma ROM .sfc ou .smc.");
    if (file.size > 16 * 1024 * 1024) throw new Error("A ROM ultrapassa o limite de 16 MB.");
    stop();
    currentFile=file;
    romUrl=URL.createObjectURL(file);
    const host=$("arcadeEmulatorFrame");
    if(!host) throw new Error("Área do emulador não encontrada.");
    say("Preparando o emulador SNES…");
    const srcdoc='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#game{margin:0;width:100%;height:100%;background:#000;overflow:hidden}body{display:flex}#game{min-height:260px}</style></head><body><div id="game"></div><script>window.EJS_player="#game";window.EJS_core="snes";window.EJS_gameUrl="'+escAttr(romUrl)+'";window.EJS_pathtodata="https://cdn.emulatorjs.org/stable/data/";window.EJS_multitap=true;
    window.EJS_defaultControls={
      0:{0:{value:"z"},1:{value:"a"},3:{value:"enter"},4:{value:"up arrow"},5:{value:"down arrow"},6:{value:"left arrow"},7:{value:"right arrow"},8:{value:"x"},9:{value:"s"}},
      1:{0:{value:"u"},1:{value:"h"},3:{value:"p"},4:{value:"i"},5:{value:"k"},6:{value:"j"},7:{value:"l"},8:{value:"o"},9:{value:"y"}},
      2:{0:{value:"q"},1:{value:"f"},3:{value:"t"},4:{value:"w"},5:{value:"s"},6:{value:"a"},7:{value:"d"},8:{value:"e"},9:{value:"r"}},
      3:{0:{value:"7"},1:{value:"3"},3:{value:"0"},4:{value:"8"},5:{value:"2"},6:{value:"4"},7:{value:"6"},8:{value:"9"},9:{value:"1"}}
    };
    window.EJS_mouse=false;window.EJS_language="pt-BR";window.EJS_startOnLoaded=true;window.EJS_gameName="Super Bomberman 4";window.EJS_volume=0.8;<\/script><script src="https://cdn.emulatorjs.org/stable/data/loader.js"><\/script></body></html>';
    frame=document.createElement("iframe");
    frame.title="Emulador Super Nintendo";
    frame.allow="autoplay; fullscreen; gamepad";
    frame.referrerPolicy="no-referrer";
    frame.style.cssText="width:100%;height:100%;min-height:300px;border:0;background:#000";
    host.replaceChildren(frame);
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error("O emulador demorou para carregar. Verifique sua conexão e tente novamente.")),45000);
      frame.onload=()=>{clearTimeout(timer);resolve();};
      frame.srcdoc=srcdoc;
    });
    say("Carregando o núcleo SNES e a ROM…");
    const started=await waitForCanvas(60000);
    if(!started) throw new Error("O emulador não criou a tela do jogo. Confira se a ROM é válida.");
    const canvases=[...frame.contentDocument.querySelectorAll("canvas")];
    const canvas=canvases.sort((a,b)=>(b.width*b.height)-(a.width*a.height))[0];
    if(!canvas) throw new Error("Não encontrei o canvas principal do jogo para transmitir.");
    if(typeof canvas.captureStream!=="function") throw new Error("Este navegador não oferece captura de vídeo do canvas. Atualize o Chrome.");
    try {
      stream=canvas.captureStream(30);
      const videoTracks=stream.getVideoTracks();
      if(!videoTracks.length || videoTracks[0].readyState!=="live") throw new Error("A captura foi criada, mas não há faixa de vídeo ativa.");
      videoTracks[0].addEventListener("ended",()=>say("A captura de vídeo foi interrompida."));
      console.info("[Arcade] Captura pronta:",{canvas:canvas.id,width:canvas.width,height:canvas.height,tracks:videoTracks.length});
    } catch(e) {
      stream=null;
      console.error("[Arcade] Falha ao capturar canvas:",e);
      throw new Error("O jogo abriu, mas o navegador bloqueou a captura da imagem: "+(e.name||"erro")+" — "+(e.message||"sem detalhes"));
    }
    say("Jogo iniciado e vídeo pronto para transmissão.");
    window.dispatchEvent(new CustomEvent("orbita:emulator-ready",{detail:{fileName:file.name,stream}}));
    return stream;
  }
  function waitForCanvas(timeout) {
    return new Promise(resolve=>{
      const startAt=Date.now();
      const timer=setInterval(()=>{
        try {
          const doc=frame?.contentDocument;
          const canvas=doc?.querySelector("canvas");
          const ready=canvas && canvas.width>0 && canvas.height>0;
          if(ready){clearInterval(timer);resolve(true);return;}
        } catch {}
        if(Date.now()-startAt>timeout){clearInterval(timer);resolve(false);}
      },500);
    });
  }
  function injectInput(button, pressed, seat=1) {
    if(!frame?.contentWindow) return false;
    const maps={
      1:{up:"ArrowUp",down:"ArrowDown",left:"ArrowLeft",right:"ArrowRight",a:"x",b:"z",x:"s",y:"a",start:"Enter",select:"Shift"},
      2:{up:"i",down:"k",left:"j",right:"l",a:"o",b:"u",x:"y",y:"h",start:"p",select:"["},
      3:{up:"w",down:"s",left:"a",right:"d",a:"e",b:"q",x:"r",y:"f",start:"t",select:"g"},
      4:{up:"8",down:"2",left:"4",right:"6",a:"9",b:"7",x:"1",y:"3",start:"0",select:"5"}
    };
    const key=maps[Number(seat)]?.[button];
    if(!key)return false;
    try {
      const target=frame.contentDocument;
      const code=({ArrowUp:"ArrowUp",ArrowDown:"ArrowDown",ArrowLeft:"ArrowLeft",ArrowRight:"ArrowRight",Enter:"Enter",Shift:"ShiftLeft"})[key]||(/^[a-z]$/i.test(key)?"Key"+key.toUpperCase():/^[0-9]$/.test(key)?"Digit"+key:"");
      const init={key,code,bubbles:true,cancelable:true};
      target.dispatchEvent(new KeyboardEvent(pressed?"keydown":"keyup",init));
      frame.contentWindow.dispatchEvent(new KeyboardEvent(pressed?"keydown":"keyup",init));
      return true;
    } catch(e){console.warn("[Arcade] Não foi possível enviar comando ao jogador "+seat,e);return false;}
  }
  function stop() {
    if(stream) stream.getTracks().forEach(track=>track.stop());
    stream=null;
    if(frame){frame.srcdoc="";frame.remove();frame=null;}
    if(romUrl){URL.revokeObjectURL(romUrl);romUrl=null;}
    currentFile=null;
  }
  window.OrbitaArcadeEmulator={start,stop,injectInput,get stream(){return stream;},get file(){return currentFile;}};
})();
