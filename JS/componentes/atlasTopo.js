(function(){
  'use strict';

  class AtlasTopo extends HTMLElement {
    connectedCallback(){
      if(this.dataset.renderizado === '1') return;
      this.dataset.renderizado = '1';
      this.classList.add('bdr-topbar');
      this.innerHTML = `
        <div class="atlas-topo-identificacao">
          <div id="atlasShellTitulo" class="bdr-topbar-title"></div>
          <div id="atlasShellSubtitulo" class="bdr-topbar-sub"></div>
        </div>

        <div id="atlasFeedbackSlot" class="atlas-feedback-slot" aria-live="polite" aria-atomic="true"></div>

        <button id="bdrSegurancaPendente" class="bdr-seguranca-pendente" type="button" hidden>
          <i class="fa-solid fa-shield-halved"></i>
          <span><b>Atualização de segurança pendente</b><small>Concluir agora</small></span>
        </button>

        <div class="bdr-top-actions"${document.body.classList.contains('atlas-shell-page')?' data-atlas-com-loading="1"':''}>
          <div id="atlasComAcoes" hidden></div>
          <div class="notif-wrap">
            <button class="notif-btn" type="button" title="Notificações"
              data-atlas-toggle="notifications" aria-label="Abrir notificações">
              <i class="fa-regular fa-bell"></i>
              <span id="notifBadge" class="notif-badge">0</span>
            </button>

            <div id="notifDropdown" class="notif-dropdown">
              <div class="notif-head">🔔 Central de notificações</div>
              <div id="notifLista" class="notif-list">
                <div class="notif-item">Nenhuma notificação no momento.</div>
              </div>
            </div>
          </div>

          <div class="user-menu" id="userMenuTop" data-atlas-toggle="user" aria-label="Abrir menu do usuário">
            <div class="user-mini">
              <b id="usuarioNome" tabindex="-1">Olá, -</b>
              <small id="usuarioPerfil" tabindex="-1">-</small>
            </div>
            <div class="avatar" id="usuarioAvatar"><i class="fa-solid fa-user"></i></div>

            <div id="dropdownUser" class="dropdown-user">
              <button type="button" onclick="window.Atlas?.navigate('minha-conta');event.stopPropagation()">
                <i class="fa-solid fa-circle-user"></i> Minha conta
              </button>
              <button type="button" class="logout-btn" onclick="logout();event.stopPropagation()">
                <i class="fa-solid fa-right-from-bracket"></i> Sair do sistema
              </button>
            </div>
          </div>
        </div>`;
      // O shell define a identificação pela rota antes de validar a sessão.
      // Não publicar um título provisório que pisca durante o carregamento.
      this.querySelector('#atlasShellTitulo').textContent=this.dataset.titulo||'BDR Gestão';
      this.querySelector('#atlasShellSubtitulo').textContent=this.dataset.subtitulo||'';
      // Uma única liberação visual após as consultas iniciais; fora da shell, não interfere.
      const actions=this.querySelector('[data-atlas-com-loading]');
      if(actions){
        const ready=new Set();
        const release=()=>{actions.removeAttribute('data-atlas-com-loading');clearTimeout(timeout);};
        const timeout=setTimeout(release,8000); // Não bloqueia o sininho se algum serviço falhar.
        actions.atlasComReady=key=>{ready.add(key);if(ready.has('comunicacao')&&ready.has('sininho'))release();};
      }
      // Comunicação é um piloto: iniciar somente após habilitação explícita do backend.
      if(window.AtlasComunicacaoHabilitada === true && (document.body.classList.contains('atlas-shell-page') || document.getElementById('atlasHeader'))){
        if(!document.getElementById('atlasComScript')){
          const script = document.createElement('script');
          script.id = 'atlasComScript';
          script.src = new URL('./JS/atlasComunicacao.js', document.baseURI).href;
          document.head.appendChild(script);
        }
      }
    }
  }

  if(!customElements.get('atlas-topo')){
    customElements.define('atlas-topo', AtlasTopo);
  }
})();
