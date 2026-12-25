# ÓRBITA ARCADE — plano técnico da próxima etapa

## Estado atual
- Lobby público e assentos de até cinco participantes implementados na branch `feature/orbita-arcade`.
- O schema inicial está em `supabase/arcade.sql`.
- O usuário informou que executou o SQL com sucesso.
- O cliente Supabase principal é exposto em `window.orbitaSupabase` para reutilização pelo módulo Arcade.
- O lobby ainda precisa ser testado em uma implantação de preview com duas contas reais.

## Emulação e licenças
A opção inicial para avaliação é EmulatorJS 4.x, que declara GPL-3.0 e oferece suporte SNES por cores WebAssembly. Não copiar arquivos do CDN para o produto nem redistribuir builds sem fixar versão, obter os fontes correspondentes e cumprir GPL-3.0 (incluindo avisos, licença e oferta/acesso ao código-fonte correspondente). Cada core tem licença própria; gerar um inventário SBOM/licenças antes de qualquer release comercial.
Referências:
- https://github.com/EmulatorJS/EmulatorJS
- https://github.com/EmulatorJS/EmulatorJS/blob/main/LICENSE
- https://bsnes.github.io/

## Arquitetura multiplayer proposta
O modelo aprovado pelo produto é host no aparelho do primeiro jogador. O host executa a emulação; os outros participantes enviam inputs e recebem áudio/vídeo via WebRTC. O Supabase Realtime serve apenas para sinalização, presença e estado da sala; não transportar frames pelo banco.
Antes de codificar streaming, fazer um protótipo isolado para validar:
1. Android WebView/Chrome consegue inicializar o core SNES em aparelhos-alvo.
2. O core detecta corretamente o Super Multitap e apresenta cinco portas/controles.
3. O host consegue capturar canvas/áudio e publicar uma track WebRTC.
4. Quatro convidados recebem vídeo/áudio com latência aceitável.
5. Input remoto chega ao host com ordenação, autenticação e limite de frequência.
6. STUN/TURN funciona em redes móveis e Wi-Fi com NAT; TURN pode ter custo.

## Etapas de implementação
1. Preview e teste do lobby, RLS e RPC com duas contas; corrigir erros.
2. Spike de emulação SNES e cinco controles, sem ROM no repositório/CDN.
3. Protótipo WebRTC host→convidados e canal de dados de inputs.
4. Integração com salas autenticadas, reconexão e encerramento seguro.
5. Testes de carga/latência e revisão de licenças antes de publicar.

## Segurança e direitos
- Nunca colocar a ROM fornecida pelo usuário no GitHub, Vercel, APK ou CDN. O jogador seleciona/carrega localmente uma cópia que tenha direito de usar.
- Nunca incluir chaves Supabase service_role no cliente.
- Entrada em sala deve continuar limitada por RPC transacional; não confiar em assento enviado pelo navegador.
- Host desconectado encerra a sessão na primeira versão; migração de host fica para depois.
- Não anunciar multiplayer de cinco jogadores até o teste real confirmar Super Multitap, WebRTC e Android WebView.

## Protótipo de sinalização e transporte WebRTC (em desenvolvimento)
- Módulo `arcade-rtc.js` cria canais privados Supabase Realtime por sala e valida o acesso via políticas em `realtime.messages`.
- O anfitrião cria uma conexão WebRTC por convidado, publica tracks de mídia quando recebe um stream local e abre um canal de dados para comandos.
- Convidados recebem a track de vídeo e enviam comandos pelo canal de dados; o app emite `orbita:arcade-input` no anfitrião para o futuro adaptador do emulador.
- A interface já tem vídeo remoto, controles virtuais e atalhos de teclado.
- Foi adicionado `arcade-emulator.js`: o anfitrião seleciona uma ROM `.sfc`/`.smc` local (máximo 16 MB), cria uma URL Blob temporária e carrega EmulatorJS em iframe isolado da SPA. A ROM não é enviada ao Supabase, Vercel ou GitHub.\n- Configuração SNES: core `snes` (Snes9x no EmulatorJS) e `EJS_multitap=true`. O anfitrião tenta capturar o canvas a 30 FPS e entregar a track de vídeo ao WebRTC.\n- A integração é um protótipo: ainda precisa validar carregamento real da ROM no Android WebView, captura do canvas e conexão com convidados. A captura de áudio não foi implementada.
- O protótipo usa STUN público para descoberta inicial. Redes restritivas podem exigir TURN; sem TURN, algumas combinações de operadora/NAT não conectarão.
- Áudio ainda não é encaminhado. Controles Bluetooth são tratados inicialmente pelo suporte nativo do EmulatorJS no aparelho anfitrião; comandos remotos são convertidos em eventos de teclado e ainda precisam de validação com o core SNES.
- O usuário precisa executar novamente o bloco de políticas Realtime adicionado ao final de `supabase/arcade.sql` no SQL Editor antes do teste.
\n\n## Estado da integração do emulador (25/12/2026)\n- UI de seleção da ROM e carregamento local implementados na branch de Preview.\n- EmulatorJS é carregado do CDN oficial para prototipagem; antes de uma distribuição comercial, fixar uma versão, revisar licenças do frontend e do core, e cumprir as obrigações aplicáveis.\n- Ainda não declarar o jogo multiplayer concluído: áudio, controles remotos, cinco jogadores reais, latência e redes móveis permanecem pendentes de teste.\n