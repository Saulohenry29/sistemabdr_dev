(function(){
 'use strict';
 const pilotoLocal=['127.0.0.1','localhost','[::1]'].includes(location.hostname) && /\/teste-comunicacao\.html$/i.test(location.pathname);
 let root=document.getElementById('atlasComAcoes');
 if(!root){const a=document.querySelector('#atlasHeader .bdr-top-actions');if(!a)return;root=document.createElement('div');root.id='atlasComAcoes';a.prepend(root);}
 if(root.dataset.iniciado)return;root.dataset.iniciado='1';root.hidden=!pilotoLocal;
 if(!document.querySelector('link[href*="atlas-comunicacao.css"]')){const css=document.createElement('link');css.rel='stylesheet';css.href='./CSS/atlas-comunicacao.css?v=20261211-lembrete-integrado';document.head.append(css);}

 const el=(tag,cls,txt)=>{const a=document.createElement(tag);if(cls)a.className=cls;if(txt!==undefined)a.textContent=txt;return a;};
 const btn=(txt,fn,cls)=>{const b=el('button',cls,txt);b.type='button';b.addEventListener('click',fn);return b;};
 const paths={search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',chat:'<path d="M4 5h16v13H9l-5 4V5Z"/><path d="M8 10h8M8 14h6"/>',task:'<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="2" width="6" height="5" rx="1.5" fill="white"/><path d="m8 13 2 2 5-5"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',minimize:'<path d="M5 12h14"/>',restore:'<rect x="5" y="5" width="14" height="14" rx="1"/><path d="M8 2h13v13"/>',chevron:'<path d="m6 9 6 6 6-6"/>',paperclip:'<path d="m9 13 6-6a2.5 2.5 0 0 1 3.5 3.5l-8 8a4.5 4.5 0 0 1-6.4-6.4l9-9a3.5 3.5 0 0 1 5 5l-8.2 8.2"/>',smile:'<circle cx="12" cy="12" r="9"/><path d="M8 14a4 4 0 0 0 8 0M9 9h.01M15 9h.01"/>',send:'<path d="M3 3l18 9-18 9 4-9-4-9ZM7 12h14"/>',check:'<path d="m4 12 4 4 10-10"/>',double:'<path d="m2 12 4 4L16 6M10 16l10-10"/>',plus:'<path d="M12 5v14M5 12h14"/>',pin:'<path d="m15 3 6 6-4 1-3 5v3l-8-8h3l5-3 1-4ZM10 14l-7 7"/>',person:'<circle cx="12" cy="8" r="3.5"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>'};
 function svg(key){const a=document.createElementNS('http://www.w3.org/2000/svg','svg');a.setAttribute('viewBox','0 0 24 24');a.setAttribute('fill','none');a.setAttribute('stroke','currentColor');a.setAttribute('stroke-width','1.8');a.setAttribute('stroke-linecap','round');a.setAttribute('stroke-linejoin','round');a.setAttribute('aria-hidden','true');a.innerHTML=paths[key]||paths.chat;return a;}
 function iconBtn(label,key,fn,cls=''){const b=btn('',fn,cls);b.title=label;b.setAttribute('aria-label',label);b.append(svg(key));return b;}
 function labeledBtn(label,key,fn,cls=''){const b=btn('',fn,cls);if(key)b.append(svg(key));b.append(document.createTextNode(label));return b;}
 function icon(title,key,fn){const b=iconBtn(title,key,fn,'atlas-com-icone');b.setAttribute('aria-expanded','false');const n=el('span','atlas-com-badge');n.hidden=true;b.append(n);root.append(b);return {b,n};}
 let db,me,contacts=[],tasks=[],messages=[],peer='',mode='chat',channel,refreshing=false,dirty=false,enabled=false,epoch=0;
 let messageMenu=null,messageDialog=null;
 const quotedMessages=new Map();
 const drafts=new Map(),sendingPeers=new Set(),visualReceipts=new Map();
 function receiptState(m){return m.lida_em?2:visualReceipts.has(m.id)?0:m.entregue_em?1:0;}
 function animateReceipt(m){if(!m?.id||!m.entregue_em||m.lida_em)return;visualReceipts.set(m.id,true);const e=epoch;setTimeout(()=>{visualReceipts.delete(m.id);if(e===epoch&&panel&&mode==='chat'){drawConversationList(true);drawMessages();}},350);}
 // Presença opcional: uma linha por funcionário e uma por par de digitação.
 const presenceRows=new Map(),typingRows=new Map(),typingSent=new Map();
 let presenceChannel=null,presenceReady=false,presenceBusy=false,presenceBeatAt=0,presenceRetryAt=0,presenceSnapshotAt=0;
 const presenceTTL=120000;
 function presenceStatus(uid){
  if(!presenceReady||!navigator.onLine)return {kind:'unknown',label:'Comunicação interna'};
  const last=presenceRows.get(uid),now=Date.now();
  const typing=typingRows.get(uid);
  if(typing&&typing<=now)typingRows.delete(uid);
  if(typing&&typing>now)return {kind:'digitando',label:'Digitando…'};
  if(last&&last+presenceTTL>now)return {kind:'online',label:'Online'};
  const yesterday=new Date(now);yesterday.setDate(yesterday.getDate()-1);
  return {kind:'offline',label:last?'Visto por último '+(day(last)===day(now)?'hoje às ':day(last)===day(yesterday)?'ontem às ':day(last)+' às ')+time(last):'Offline'};
 }
 function presenceAvatar(c,fallback='?'){
  const wrap=el('span','ac-presenca-avatar');wrap.append(contactAvatar(c,fallback));
  if(canChat(c)){const dot=el('span','ac-presenca-ponto');dot.dataset.acPresenceUid=c.uid;dot.hidden=true;wrap.append(dot);}
  return wrap;
 }
 function updatePresenceUI(){
  if(!panel||mode!=='chat')return;
  for(const dot of panel.querySelectorAll('[data-ac-presence-uid]')){
   const state=presenceStatus(dot.dataset.acPresenceUid);
   dot.hidden=state.kind==='unknown';dot.dataset.status=state.kind==='digitando'?'online':state.kind;dot.title=state.label;dot.setAttribute('aria-label',state.label);
  }
  const label=chatHeader?.querySelector('.ac-presenca-status');
  if(label&&peer){const state=presenceStatus(peer);const text=state.kind==='digitando'?'Online':state.label;if(label.textContent!==text)label.textContent=text;label.dataset.status=state.kind;}
  const writing=panel.querySelector('.ac-digitando');
  if(writing){const active=Boolean(peer&&presenceStatus(peer).kind==='digitando');const text=active?name(peer)+' está digitando…':'';if(writing.textContent!==text)writing.textContent=text;writing.hidden=!active;}
 }
 function mergePresence(row){if(!row?.usuario_auth_id)return;const ts=Date.parse(row.ultima_atividade);if(Number.isFinite(ts))presenceRows.set(row.usuario_auth_id,Math.max(ts,presenceRows.get(row.usuario_auth_id)||0));}
 function mergeTyping(row){if(row?.destino!==me?.uid||!row.origem)return;const ts=Date.parse(row.expira_em);if(Number.isFinite(ts))typingRows.set(row.origem,Math.max(ts,typingRows.get(row.origem)||0));}
 async function presenceSnapshot(e){
  const started=Date.now();
  const [p,t]=await Promise.all([db.from('atlas_com_presenca').select('usuario_auth_id,ultima_atividade'),db.from('atlas_com_digitacao').select('origem,destino,expira_em').eq('destino',me.uid).gt('expira_em',new Date().toISOString())]);
  if(e!==epoch||!enabled)return false;
  if(p.error||t.error){presenceReady=false;presenceSnapshotAt=Date.now();updatePresenceUI();return false;}
  // Mesclar por timestamp para que um evento Realtime concorrente não regrida.
  const allowed=new Set((p.data||[]).map(row=>row.usuario_auth_id));
  for(const [uid,ts] of presenceRows)if(!allowed.has(uid)&&ts<started)presenceRows.delete(uid);
  for(const row of p.data||[])mergePresence(row);
  for(const row of t.data||[])mergeTyping(row);
  presenceSnapshotAt=Date.now();presenceReady=true;updatePresenceUI();return true;
 }
 async function presenceHeartbeat(){
  if(!enabled||!me||!navigator.onLine||Date.now()-presenceBeatAt<40000)return;
  const e=epoch;presenceBeatAt=Date.now();
  try{const r=await db.rpc('atlas_com_presenca_heartbeat');if(e===epoch&&r.error){presenceBeatAt=0;if(['PGRST202','42883','42501'].includes(r.error.code))presenceRetryAt=Date.now()+120000;}}catch(_){if(e===epoch)presenceBeatAt=0;}
 }
 async function startPresence(e=epoch){
  if(!enabled||!navigator.onLine||presenceBusy||Date.now()<presenceRetryAt)return;
  presenceBusy=true;
  try{
   // Confirma a própria presença em qualquer módulo; assina eventos só com a janela de mensagens aberta.
   await presenceHeartbeat();
   if(e!==epoch||!enabled||!panel||mode!=='chat')return;
   if(!presenceChannel){
    if(!await presenceSnapshot(e)||e!==epoch){if(e===epoch)presenceRetryAt=Date.now()+120000;return;}
    if(!panel||mode!=='chat')return;
    presenceChannel=db.channel('atlas-com-presenca-'+me.uid+'-'+Math.random().toString(36).slice(2))
     .on('postgres_changes',{event:'INSERT',schema:'public',table:'atlas_com_presenca'},p=>{if(e===epoch){mergePresence(p.new);updatePresenceUI();}})
     .on('postgres_changes',{event:'UPDATE',schema:'public',table:'atlas_com_presenca'},p=>{if(e===epoch){mergePresence(p.new);updatePresenceUI();}})
     .on('postgres_changes',{event:'INSERT',schema:'public',table:'atlas_com_digitacao',filter:'destino=eq.'+me.uid},p=>{if(e===epoch){mergeTyping(p.new);updatePresenceUI();}})
     .on('postgres_changes',{event:'UPDATE',schema:'public',table:'atlas_com_digitacao',filter:'destino=eq.'+me.uid},p=>{if(e===epoch){mergeTyping(p.new);updatePresenceUI();}})
     .subscribe(status=>{if(e!==epoch)return;if(status==='SUBSCRIBED')void presenceSnapshot(e).catch(()=>{});});
   }else if(Date.now()-presenceSnapshotAt>=120000){await presenceSnapshot(e);}
  }catch(_){if(e===epoch)presenceRetryAt=Date.now()+120000;}
  finally{if(e===epoch)presenceBusy=false;}
 }
 function sendTyping(uid){
  if(!presenceReady||!enabled||!navigator.onLine||!uid||!contacts.some(c=>c.uid===uid&&canChat(c)))return;
  const now=Date.now();if(now-(typingSent.get(uid)||0)<3000)return;typingSent.set(uid,now);
  // Apenas o destinatário; nenhum caractere ou conteúdo é transmitido.
  void Promise.resolve(db.rpc('atlas_com_presenca_digitando',{p_destino:uid})).catch(()=>{});
 }
 function closePresenceView(){
  const old=presenceChannel;presenceChannel=null;presenceReady=false;presenceSnapshotAt=0;typingRows.clear();
  if(old)void db.removeChannel(old).catch(()=>{});
 }
 function stopPresence(){
  closePresenceView();presenceBusy=false;presenceBeatAt=0;presenceRetryAt=0;presenceRows.clear();typingSent.clear();
 }
 const canChat=c=>Boolean(c?.uid)&&c.disponivel!==false&&c.uid!==me?.uid;
 const fileTypes={pdf:'application/pdf',xml:'application/xml',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',zip:'application/zip'};
 const bucket='atlas-com-anexos';
 let panel,body,err,composer,chatLayout,chatAside,chatHeader,chatList,chatSearch,chatEvents,chatView,chatListKey='',mobileThread=false,startPromise=null,receiptSupport=null,renderKey='',statusText='Conectando ao serviço de comunicação…';
 let taskUi=null,taskFilter='todas',taskSearchText='',expandedTaskId='',focusedTask=null;
 const showError=e=>{if(err)err.textContent=String(e?.message||e||'');};
 const taskMode=()=>mode==='tasks'||mode==='history';
 const readyTopo=()=>root.closest('.bdr-top-actions')?.atlasComReady?.('comunicacao');
 const task=icon('Minhas tarefas','task',()=>{taskFilter='pendentes';taskSearchText='';focusedTask=null;expandedTaskId='';open('tasks');});task.b.hidden=true;
 // Lembrete visual de tarefas: uma animação por shell, nenhum pedido extra ao banco.
 // A shell permanece viva durante a navegação entre os módulos.
 let reminderPending=0,reminderFresh=false,reminderTimer=null,reminderBanner=null,reminderMotion=null,reminderBlink=null;
 const reminderTabId=Math.random().toString(36).slice(2)+Date.now().toString(36);
 function clearReminderBanner(){
  if(reminderMotion){const a=reminderMotion;reminderMotion=null;a.cancel();}
  if(reminderBlink){const a=reminderBlink;reminderBlink=null;a.cancel();}
  if(reminderBanner){reminderBanner.remove();reminderBanner=null;}
 }
 function resetReminderClock(){
  if(reminderTimer)clearInterval(reminderTimer);
  reminderTimer=reminderPending>0?setInterval(()=>playTaskReminder(false),60000):null;
 }
 function stopTaskReminder(){
  reminderPending=0;reminderFresh=false;
  if(reminderTimer){clearInterval(reminderTimer);reminderTimer=null;}
  clearReminderBanner();
 }
 function claimReminder(fresh){
  // Uma aba em foco exibe a animação; o armazenamento impede dupla execução concorrente.
  if(document.visibilityState!=='visible'||!document.hasFocus())return false;
  try{
   const key='bdr_atlas_lembrete_tarefas_v1:'+me.uid,now=Date.now();
   const current=JSON.parse(localStorage.getItem(key)||'null');
   // Uma nova chegada tem prioridade; o lembrete periódico usa janela de 54 s.
   if(current&&now-current.at>=0&&now-current.at<(fresh?8000:54000))return false;
   localStorage.setItem(key,JSON.stringify({at:now,tab:reminderTabId}));
   return JSON.parse(localStorage.getItem(key)||'null')?.tab===reminderTabId;
  }catch(_){return true;}
 }
 function playTaskReminder(fresh){
  if(!enabled||!me||reminderPending<=0||task.b.hidden||!task.b.isConnected||reminderBanner||
     (panel&&taskMode())||!claimReminder(fresh))return;
  const banner=el('button','bdr-task-reminder-banner');banner.type='button';
  banner.setAttribute('aria-label','Abrir minhas tarefas pendentes');
  banner.append(svg('task'));
  const copy=el('span');copy.append(el('strong','','Tarefas pendentes'));
  const countText=el('small','',reminderPending===1?'Você possui 1 tarefa aguardando conclusão.':'Você possui '+reminderPending+' tarefas aguardando conclusão.');
  copy.append(countText);banner.append(copy);
  banner.addEventListener('click',()=>{clearReminderBanner();task.b.click();});
  banner.addEventListener('keydown',ev=>{if(ev.key==='Escape'){ev.stopPropagation();clearReminderBanner();task.b.focus();}});
  document.body.append(banner);reminderBanner=banner;
  const header=document.getElementById('atlasHeader')?.getBoundingClientRect();
  const button=task.b.getBoundingClientRect();
  const width=Math.min(310,Math.max(150,innerWidth-16));
  const left=Math.max(8,Math.min(innerWidth-width-8,(header?header.left+header.width/2:innerWidth/2)-width/2));
  const top=Math.max(5,Math.min(innerHeight-65,(header?header.top:0)+8));
  Object.assign(banner.style,{width:width+'px',left:left+'px',top:top+'px'});
  const rect=banner.getBoundingClientRect();
  const dx=button.left+button.width/2-(rect.left+rect.width/2);
  const dy=button.top+button.height/2-(rect.top+rect.height/2);
  const origin='translate('+dx+'px,'+dy+'px) scale(.08)';
  reminderMotion=banner.animate([
   {transform:origin,opacity:0,offset:0,easing:'ease-out'},
   {transform:'translate(0,0) scale(1)',opacity:1,offset:.1},
   {transform:'translate(0,0) scale(1)',opacity:1,offset:4.6/6,easing:'ease-in-out'},
   {transform:origin,opacity:0,offset:5.2/6},
   {transform:origin,opacity:0,offset:1}
  ],{duration:6000,fill:'forwards'});
  reminderBlink=task.b.animate([
   {backgroundColor:'transparent',boxShadow:'0 0 0 0 rgba(183,16,33,0)',transform:'scale(1)'},
   {backgroundColor:'rgba(255,170,179,.65)',boxShadow:'0 0 0 6px rgba(183,16,33,.25)',transform:'scale(1.12)',offset:.4},
   {backgroundColor:'transparent',boxShadow:'0 0 0 0 rgba(183,16,33,0)',transform:'scale(1)'}
  ],{delay:5200,duration:800,iterations:1,easing:'ease-in-out'});
  const finished=reminderMotion;
  void finished.finished.then(()=>{
   if(reminderMotion===finished)clearReminderBanner();
  }).catch(()=>{});
 }
 function syncTaskReminder(pending){
  reminderPending=pending;
  if(!pending){stopTaskReminder();return;}
  if(!reminderTimer)resetReminderClock();
  if(reminderBanner){
   const label=reminderBanner.querySelector('small');
   if(label)label.textContent=pending===1?'Você possui 1 tarefa aguardando conclusão.':'Você possui '+pending+' tarefas aguardando conclusão.';
  }
  if(reminderFresh){
   reminderFresh=false;
   if(!reminderBanner)playTaskReminder(true);
   resetReminderClock();
  }
 }
 const chat=icon('Mensagens','chat',()=>{if(panel?.classList.contains('ac-minimizado')){restoreWindow();return;}if(panel&&mode==='chat')return;open('chat',true);});
 function setStatus(text){statusText=text;if(panel&&mode==='status'&&body)drawStatus();}
 function drawStatus(){body.replaceChildren(el('p','',statusText),btn('Tentar novamente',()=>void start(),'ac-principal'));}
 function statusPanel(){close();mode='status';panel=el('section');panel.id='atlasComPainel';panel.setAttribute('aria-label','Mensagens');body=el('div','ac-corpo');panel.append(heading('Mensagens'),body);document.body.append(panel);positionPanel();setExpanded('status');drawStatus();}
 const name=id=>contacts.find(c=>c.uid===id)?.nome|| (id===me?.uid?'Você':'Funcionário');
 const badge=(obj,n)=>{obj.n.hidden=!n;obj.n.textContent=n>99?'99+':String(n);};
 const unwrap=r=>{if(r.error)throw r.error;return r.data;};
 const formatDate=s=>s?new Date(s).toLocaleString('pt-BR'):'';
 const time=s=>s?new Date(s).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'';
 const day=s=>s?new Date(s).toLocaleDateString('pt-BR'):'';
 // Fotos já existentes no servidor de arquivos; nenhuma imagem é duplicada no Storage.
 const avatarBase='https://arquivos.sathtech.com.br/files/avatars/';
 const failedAvatars=new Map();
 let photosCheckedAt=0,photoRefreshPending=false;
 function avatarUrl(value){
  let path=String(value||'').trim();
  if(path.startsWith(avatarBase))path=path.slice(avatarBase.length);
  else if(/^\/?avatars\//.test(path))path=path.replace(/^\/?avatars\//,'');
  else return '';
  // Não carregar links externos, caminhos arbitrários ou informações de outros módulos.
  return /^[A-Za-z0-9_-][A-Za-z0-9._-]*\.(webp|jpe?g|png|gif|avif)$/i.test(path)?avatarBase+path:'';
 }
 function contactAvatar(c,fallbackName='?',taskIcon=false){
  const url=avatarUrl(c?.foto_url);
  const now=Date.now();
  if(taskIcon&&(!url||((failedAvatars.get(url)||0)>now)))return svg('person');
  const box=el('span','ac-avatar'+(taskIcon?' ac-avatar-tarefa':''));
  if(taskIcon)box.append(svg('person'));else box.textContent=(String(c?.nome||fallbackName).trim()[0]||'?').toUpperCase();
  if(!url||(failedAvatars.get(url)||0)>now)return box;
  const img=el('img','ac-avatar-foto');
  img.alt='';img.decoding='async';img.loading='lazy';img.referrerPolicy='no-referrer';img.draggable=false;
  img.addEventListener('load',()=>{failedAvatars.delete(url);img.classList.add('ac-foto-pronta');},{once:true});
  img.addEventListener('error',()=>{failedAvatars.set(url,Date.now()+60000);img.remove();},{once:true});
  box.append(img);img.src=url;return box;
 }
 const avatar=id=>contactAvatar(contacts.find(c=>c.uid===id),name(id));
 // Atualizar apenas as fotos, em segundo plano, sem recriar a conversa, limpar buscas
 // ou mudar as permissões/ordem dos contatos. A RPC já limita a lista autorizada.
 async function refreshContactPhotos(){
  if(!panel||!enabled||photoRefreshPending||Date.now()-photosCheckedAt<120000)return;
  photoRefreshPending=true;photosCheckedAt=Date.now();
  const currentEpoch=epoch,previous=contacts;
  try{
   const rows=unwrap(await db.rpc('atlas_com_contatos'))||[];
   if(currentEpoch!==epoch||previous!==contacts)return;
   const byId=new Map(rows.map(c=>[c.usuario_id,c]));
   let changed=false;
   const updated=contacts.map(c=>{
    const fresh=byId.get(c.usuario_id),foto_url=fresh?.foto_url||null;
    if(avatarUrl(c.foto_url)===avatarUrl(foto_url))return c;
    changed=true;return {...c,foto_url};
   });
   if(!changed)return;contacts=updated;
   if(panel&&mode==='chat'){drawConversationList();drawChatHeader();drawMessages();}
   else if(panel&&taskMode())drawTasks();
  }catch(_){/* fotos opcionais: nunca interromper mensagens ou tarefas */}
  finally{if(currentEpoch===epoch)photoRefreshPending=false;}
 }
 // A posição é mantida só enquanto esta página estiver aberta.
 // A preferência de fixar é individual e não impede arrastar a janela.
 const desktop=()=>window.innerWidth>768;
 const minSize=()=>Math.min(405,Math.max(240,window.innerWidth-16));
 let minimized=false,dragState=null,positionFull=null,positionMini=null,pinned=false;
 const pinKey=()=>me?.uid?'atlas_com_fixado_v1:'+me.uid:null;
 function readPin(){try{return Boolean(pinKey()&&localStorage.getItem(pinKey())==='1');}catch(_){return false;}}
 function updatePin(b){b.setAttribute('aria-pressed',String(pinned));const label=pinned?'Desafixar janela (fecha ao clicar fora)':'Fixar janela (mantém aberta ao clicar fora)';b.title=label;b.setAttribute('aria-label',label);}
 function togglePin(){pinned=!pinned;try{if(pinKey())localStorage.setItem(pinKey(),pinned?'1':'0');}catch(_){}const b=panel?.querySelector('.ac-fixar');if(b)updatePin(b);}
 function closeIfUnpinned(){if(panel&&!pinned)close();}
 function outsideClick(ev){
  if(messageMenu&&!messageMenu.node.contains(ev.target)&&!messageMenu.trigger.contains(ev.target)&&!(ev.pointerType==='touch'&&messageMenu.bubble.contains(ev.target))){closeMessageMenu();if(!panel?.contains(ev.target))return;}
  if(messageDialog&&!panel?.contains(ev.target))return;
  if(!panel||pinned||ev.isTrusted===false)return;
  // O sino e seu dropdown são exceções: consultar avisos não fecha o chat.
  const path=ev.composedPath();
  if(path.includes(panel)||path.includes(root)||path.some(n=>n.matches?.('#notifDropdown,.notif-dropdown,.notif-btn,[data-atlas-toggle="notifications"],[data-bdr-dropdown-notificacoes]')))return;
  close();
 }
 // Interações reais dentro dos módulos iframe também liberam o áudio do shell.
 const audioDocuments=new WeakSet();
 function connectFrameAudio(frame){try{const d=frame.contentDocument;if(!d||audioDocuments.has(d))return;audioDocuments.add(d);for(const type of ['pointerdown','pointerup','touchend','click','keydown'])d.addEventListener(type,ev=>{if(ev.isTrusted)void window.AtlasAudio?.liberar?.(ev);},{capture:true,passive:true});}catch(_){}}
 // IDs e data de corte da primeira consulta: não anunciar registros antigos.
 const soundState={mensagem:{ids:new Set(),latest:-Infinity,ready:false},tarefa:{ids:new Set(),latest:-Infinity,ready:false}};
 function resetIncomingSounds(){for(const st of Object.values(soundState)){st.ids.clear();st.latest=-Infinity;st.ready=false;}}
 function isIncomingSound(kind,row){
  return !!(me&&row?.id&&row.destino===me.uid&&row.origem!==me.uid&&(kind==='mensagem'?row.tipo==='TEXTO'&&!row.lida_em:row.status==='PENDENTE'));
 }
 function incomingRealtime(kind,payload,e){
  if(e!==epoch||!enabled||payload?.eventType!=='INSERT')return;
  const row=payload.new,st=soundState[kind];
  if(!isIncomingSound(kind,row)||st.ids.has(row.id))return;
  st.ids.add(row.id);
  if(kind==='tarefa')reminderFresh=true;
  void window.AtlasAudio?.[kind]?.();
 }
 function incomingSound(kind,rows){
  const st=soundState[kind];let fresh=false;const previous=st.latest;
  for(const row of rows){
   const when=Date.parse(row.criado_em);
   if(st.ready&&!st.ids.has(row.id)&&Number.isFinite(when)&&when>=previous&&isIncomingSound(kind,row))fresh=true;
   st.ids.add(row.id);
   if(!st.ready&&Number.isFinite(when))st.latest=Math.max(st.latest,when);
  }
  st.ready=true;
  if(fresh){if(kind==='tarefa')reminderFresh=true;void window.AtlasAudio?.[kind]?.();}
 }
 function keepVisible(x,y,width,height){const margin=6;return {x:Math.max(margin,Math.min(x,Math.max(margin,innerWidth-width-margin))),y:Math.max(margin,Math.min(y,Math.max(margin,innerHeight-height-margin)))};}
 function positionPanel(){
  if(!panel)return;
  if(!desktop()&&!minimized){panel.style.removeProperty('left');panel.style.removeProperty('top');panel.style.removeProperty('right');panel.style.removeProperty('bottom');panel.style.removeProperty('height');panel.style.removeProperty('width');return;}
  const h=document.getElementById('atlasHeader');const headerBottom=h?.getBoundingClientRect().bottom||80;
  if(minimized){
   const width=minSize(),height=Math.min(460,Math.max(250,innerHeight-(desktop()?32:100)));const pos=positionMini||{x:innerWidth-width-12,y:innerHeight-height-(desktop()?16:76)};
   const v=keepVisible(pos.x,pos.y,width,height);if(positionMini)positionMini=v;
   Object.assign(panel.style,{left:v.x+'px',top:v.y+'px',width:width+'px',height:height+'px',right:'auto',bottom:'auto'});
  }else{
   const width=panel.classList.contains('ac-duplo')
    ? Math.min(Math.max(610,innerWidth*.43),760,innerWidth-20)
    : Math.min(Math.max(420,innerWidth*.308),600,innerWidth-20);
   const height=Math.min(innerHeight-16,Math.max(200,innerHeight-headerBottom-28));
   const defaultPos={x:innerWidth-width-10,y:Math.max(8,headerBottom+12)};
   const pos=positionFull||defaultPos;
   const v=keepVisible(pos.x,pos.y,width,height);if(positionFull)positionFull=v;
   Object.assign(panel.style,{left:v.x+'px',top:v.y+'px',width:width+'px',height:height+'px',right:'auto',bottom:'auto'});
  }
 }
 function minimizeWindow(){if(!panel||minimized)return;if(mode!=='chat'){open('chat');if(!panel)return;}minimized=true;panel.classList.add('ac-minimizado');panel.querySelector('.ac-barra-titulo').textContent='Mensagens'+(peer?' — '+name(peer):'');positionPanel();}
 function restoreWindow(){if(!panel||!minimized)return;minimized=false;panel.classList.remove('ac-minimizado');panel.querySelector('.ac-barra-titulo').textContent=panel.dataset.windowTitle||'Mensagens';positionPanel();}
 function installDrag(h){
  h.addEventListener('pointerdown',ev=>{
   if((!desktop()&&!minimized)||ev.button!==0||ev.target.closest('button,input,textarea,select,a'))return;
   const rect=panel.getBoundingClientRect();dragState={id:ev.pointerId,originX:ev.clientX,originY:ev.clientY,left:rect.left,top:rect.top,moved:false};
   h.setPointerCapture(ev.pointerId);
  });
  h.addEventListener('pointermove',ev=>{
   if(!dragState||dragState.id!==ev.pointerId||!panel)return;
   const dx=ev.clientX-dragState.originX,dy=ev.clientY-dragState.originY;
   if(Math.abs(dx)+Math.abs(dy)>4)dragState.moved=true;
   if(!dragState.moved)return;
   ev.preventDefault();const rect=panel.getBoundingClientRect();const pos=keepVisible(dragState.left+dx,dragState.top+dy,rect.width,rect.height);
   panel.style.left=pos.x+'px';panel.style.top=pos.y+'px';
  });
  const end=ev=>{if(!dragState||dragState.id!==ev.pointerId)return;
   if(panel&&dragState.moved){const rect=panel.getBoundingClientRect();if(minimized)positionMini={x:rect.left,y:rect.top};else positionFull={x:rect.left,y:rect.top};}
   dragState=null;
  };
  h.addEventListener('pointerup',end);h.addEventListener('pointercancel',end);h.addEventListener('lostpointercapture',()=>{dragState=null;});
  h.addEventListener('dblclick',ev=>{if(minimized&&!ev.target.closest('button'))restoreWindow();});
 }
 function setExpanded(which){chat.b.setAttribute('aria-expanded',String(which==='chat'||which==='new'||which==='status'));task.b.setAttribute('aria-expanded',String(which==='tasks'||which==='history'||which==='new'));}
 function heading(title){const h=el('header','ac-janela-titulo');const nameEl=el('span','ac-barra-titulo',title);if(mode==='history')nameEl.prepend(svg('clock'));h.append(nameEl);const actions=el('div','ac-janela-acoes');const fix=iconBtn('Fixar janela','pin',togglePin,'ac-fixar');updatePin(fix);actions.append(fix,iconBtn('Minimizar janela','minimize',minimizeWindow,'ac-minimizar'),iconBtn('Restaurar janela','restore',restoreWindow,'ac-restaurar'),iconBtn('Fechar','close',close,'ac-fechar'));h.append(actions);installDrag(h);if(panel)panel.dataset.windowTitle=title;return h;}
 function empty(text,action){const box=el('div','ac-vazio');box.append(svg('chat'),el('p','',text));if(action)box.append(action);return box;}
 async function load(){
  if(!enabled)return;if(refreshing){dirty=true;return;}refreshing=true;const e=epoch;
  try{
   const requestedPeer=peer,requestedTask=focusedTask?.id;const res=await Promise.all([db.from('atlas_com_tarefas').select('*').order('criado_em',{ascending:false}).limit(150),db.from('atlas_com_mensagens').select('*').order('criado_em',{ascending:false}).limit(300),db.from('atlas_com_tarefas').select('id',{count:'exact',head:true}).eq('destino',me.uid).eq('status','PENDENTE'),db.from('atlas_com_mensagens').select('id',{count:'exact',head:true}).eq('destino',me.uid).is('lida_em',null),requestedPeer?db.from('atlas_com_mensagens').select('*').or('and(origem.eq.'+me.uid+',destino.eq.'+requestedPeer+'),and(origem.eq.'+requestedPeer+',destino.eq.'+me.uid+')').order('criado_em',{ascending:false}).limit(300):Promise.resolve({data:[],error:null}),requestedTask?db.from('atlas_com_tarefas').select('*').eq('id',requestedTask).eq('origem',me.uid).eq('status','CONCLUIDA').maybeSingle():Promise.resolve({data:null,error:null})]);
   if(e!==epoch)return;
   unwrap(res[2]);const pending=res[2].count||0;task.b.hidden=pending===0;badge(task,pending);unwrap(res[3]);badge(chat,res[3].count||0);const allTasks=unwrap(res[0])||[];tasks=allTasks.slice();if(requestedTask&&focusedTask?.id===requestedTask){focusedTask=unwrap(res[5])||null;if(!focusedTask)expandedTaskId='';}if(focusedTask&&!tasks.some(t=>t.id===focusedTask.id))tasks.push(focusedTask);const allMessages=unwrap(res[1])||[],threadMessages=unwrap(res[4])||[];incomingSound('tarefa',allTasks);incomingSound('mensagem',allMessages);syncTaskReminder(pending);messages=Array.from(new Map([...allMessages,...threadMessages].map(m=>[m.id,m])).values()).sort((a,b)=>String(b.criado_em).localeCompare(String(a.criado_em)));root.hidden=false;readyTopo();
   // Referências antigas fora das 300 mensagens: consulta sujeita à mesma RLS.
   const known=new Set(messages.map(m=>m.id)),refs=[...new Set(threadMessages.map(m=>m.resposta_a).filter(id=>id&&!known.has(id)))];
   if(refs.length){try{const rows=[];for(let i=0;i<refs.length;i+=50)rows.push(...(unwrap(await db.from('atlas_com_mensagens').select('*').in('id',refs.slice(i,i+50)))||[]));if(e!==epoch)return;quotedMessages.clear();for(const row of rows)quotedMessages.set(row.id,row);}catch(_){if(e!==epoch)return;quotedMessages.clear();}}else quotedMessages.clear();
   if(panel){if(mode==='chat'){drawConversationList();drawMessages();}else if(taskMode())drawTasks();}
   await acknowledge(e);
   void refreshContactPhotos();
  }catch(e){showError('Não foi possível atualizar: '+(e?.message||String(e)));if(pilotoLocal&&!panel){statusText='Falha ao consultar tarefas ou mensagens: '+(e?.message||String(e));}}finally{refreshing=false;if(dirty){dirty=false;void load();}}
 }
 async function acknowledge(e){
  if(e!==epoch||!me||document.visibilityState!=='visible')return;
  // Entrega registrada pelo servidor; confirmação pelo cliente permanece como fallback.
  // Leitura = conversa aberta e aba visível em primeiro plano.
  const selected=panel&&mode==='chat'&&peer&&document.hasFocus()&&(!matchMedia('(max-width: 768px)').matches||mobileThread)?peer:'';
  const incoming=messages.filter(m=>m.destino===me.uid);
  const read=incoming.filter(m=>m.origem===selected&&!m.lida_em).map(m=>m.id);
  const readSet=new Set(read);
  const delivered=incoming.filter(m=>!m.entregue_em&&!m.lida_em&&!readSet.has(m.id)).map(m=>m.id);
  if(!read.length&&!delivered.length)return;
  if(receiptSupport!==false){
   for(const [ids,viewed] of [[delivered,false],[read,true]]){
    if(!ids.length)continue;
    if(e!==epoch)return;
    const r=await db.rpc('atlas_com_confirmar_mensagens',{p_ids:ids,p_lidas:viewed});
    if(e!==epoch)return;
    if(r.error&&(r.error.code==='PGRST202'||r.error.code==='42883')){receiptSupport=false;break;}
    const changed=unwrap(r);receiptSupport=true;if(Number(changed)>0)dirty=true;
   }
  }
  // Compatibilidade com o SQL anterior: leitura continua funcional, sem simular entrega.
  if(receiptSupport===false&&read.length&&e===epoch){unwrap(await db.from('atlas_com_mensagens').update({lida_em:new Date().toISOString()}).in('id',read).eq('destino',me.uid).is('lida_em',null));dirty=true;}
 }
 function close(){closePresenceView();closeMessageMenu();closeMessageDialog();focusedTask=null;expandedTaskId='';minimized=false;dragState=null;chatEvents?.abort();chatEvents=null;panel?.remove();panel=null;body=null;err=null;composer=null;chatLayout=null;chatAside=null;chatHeader=null;chatList=null;chatSearch=null;chatView=null;chatListKey='';renderKey='';taskUi=null;setExpanded('');}
 function open(which,preferUnread=false){
  if(!enabled){if(pilotoLocal){statusPanel();void start();}return;}
  closeMessageMenu();closeMessageDialog();
  if(which==='chat'&&preferUnread){const latest=messages.find(m=>m.destino===me.uid&&!m.lida_em&&contacts.some(c=>canChat(c)&&c.uid===m.origem));if(latest)peer=latest.origem;}
  // A mesma janela é reutilizada: alternar abas não fecha o painel, não cria outro modal
  // e não perde a posição que o funcionário escolheu ao arrastar.
  const reusing=Boolean(panel?.isConnected);
  if(reusing){
   if(minimized&&which!=='chat')restoreWindow();
   chatEvents?.abort();chatEvents=null;dragState=null;
   composer=null;chatLayout=null;chatAside=null;chatHeader=null;chatList=null;chatSearch=null;chatView=null;
   chatListKey='';renderKey='';taskUi=null;
  }else{
   panel=el('section');panel.id='atlasComPainel';panel.setAttribute('aria-label','Comunicação operacional');
  }
  mode=which;if(which!=='chat')closePresenceView();
  panel.classList.add('ac-duplo');
  panel.classList.toggle('ac-historico',which==='history');
  panel.classList.toggle('ac-tarefas-compactas',which==='tasks');
  const nav=el('nav','ac-abas');
  nav.setAttribute('aria-label','Central de comunicação');
  for(const [label,iconKey,target] of [['Tarefas','task','tasks'],['Mensagens','chat','chat'],['Histórico','clock','history']]){
   const active=which===target||(target==='tasks'&&which==='new');
   const tab=labeledBtn(label,iconKey,()=>{focusedTask=null;expandedTaskId='';if(target!=='chat'){taskSearchText='';taskFilter=target==='history'?'concluidas':'todas';}open(target);},active?'ac-principal':'');
   tab.setAttribute('aria-pressed',String(active));nav.append(tab);
  }
  err=el('div','ac-erro');err.setAttribute('role','status');
  body=el('div','ac-corpo'+(which==='chat'?' ac-chat-corpo':'')+((which==='tasks'||which==='history')?' ac-tarefas-corpo':''));
  const title=which==='chat'?'Mensagens':which==='new'?'Nova tarefa':which==='history'?'Histórico de tarefas':'Central de tarefas';
  panel.replaceChildren(heading(title),nav,err,body);
  if(!reusing)document.body.append(panel);
  positionPanel();setExpanded(which);
  if(which==='chat'){drawChat();void startPresence();}else if(which==='new')drawNew();else drawTasks();
  void load();
 }
 // Abrir o registro exato pelo sininho, inclusive quando estiver fora das 150 tarefas recentes.
 async function abrirTarefa(id){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id)))return false;
  if(!enabled)await start();
  if(!enabled||!me)return false;
  const current=epoch;
  try{
   const t=unwrap(await db.from('atlas_com_tarefas').select('*').eq('id',id).eq('origem',me.uid).eq('status','CONCLUIDA').maybeSingle());
   if(!t||current!==epoch)return false;
   focusedTask=t;tasks=[t,...tasks.filter(item=>item.id!==t.id)];
   taskFilter='concluidas';taskSearchText='';expandedTaskId=t.id;
   window.AtlasTopbar?.close?.();open('history');return true;
  }catch(_){return false;}
 }
 window.AtlasComunicacao={abrirTarefa};
 async function abrirTarefaDaUrl(){
  const url=new URL(location.href),id=url.searchParams.get('com_tarefa');
  if(id&&await abrirTarefa(id)){url.searchParams.delete('com_tarefa');history.replaceState(history.state,'',url);}
 }
 // Busca local dos contatos já autorizados pela RPC; nenhum acesso direto a usuarios_sistema.
 const normalizeSearch=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('pt-BR').trim();
 function peopleSearch({value='',onPick=()=>{},required=false}={}){
  const wrap=el('div','ac-busca-contatos'),field=el('div','ac-busca-campo'),input=el('input','ac-busca-input'),list=el('div','ac-busca-resultados');
  const listId='atlasComBuscaResultados';list.id=listId;list.setAttribute('role','listbox');list.setAttribute('aria-label','Contatos disponíveis');list.hidden=true;
  input.type='search';input.placeholder='Buscar funcionário...';input.autocomplete='off';input.spellcheck=false;input.setAttribute('role','combobox');input.setAttribute('aria-label',required?'Funcionário responsável':'Buscar funcionário');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',listId);input.setAttribute('aria-expanded','false');input.required=required;
  const leading=el('span','ac-busca-icone');leading.append(svg('search'));field.append(leading,input);wrap.append(field,list);
  let selected=contacts.some(c=>c.uid===value&&canChat(c))?value:'',matches=[],active=-1,editing=false;
  const available=()=>contacts.filter(c=>c.uid!==me.uid).slice().sort((a,b)=>String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR',{sensitivity:'base'}));
  function validity(){input.setCustomValidity(required&&!selected?'Selecione um funcionário nos resultados da busca.':'');}
  function restore(){input.value=selected?name(selected):'';editing=false;validity();}
  function hide(){list.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');active=-1;}
  function highlight(index){active=index;const options=list.querySelectorAll('[role=option]');options.forEach((option,i)=>{option.classList.toggle('ac-busca-active',i===active);option.setAttribute('aria-selected',String(i===active));});if(active>=0&&options[active]){input.setAttribute('aria-activedescendant',options[active].id);options[active].scrollIntoView({block:'nearest'});}else input.removeAttribute('aria-activedescendant');}
  function choose(c){if(!canChat(c)){if(c)showError('Este funcionário precisa de acesso seguro e liberação para receber mensagens.');return;}const previous=selected;selected=c.uid;restore();hide();input.blur();if(previous!==selected)onPick(selected);}
  function render(){const tokens=editing?normalizeSearch(input.value).split(/\s+/).filter(Boolean):[];matches=available().filter(c=>tokens.every(t=>normalizeSearch(c.nome).includes(t)));list.replaceChildren();active=-1;input.removeAttribute('aria-activedescendant');
   if(!matches.length){const msg=el('div','ac-busca-vazio',available().length?'Nenhum funcionário encontrado.':'Nenhum funcionário disponível.');msg.setAttribute('role','status');list.append(msg);}
   for(const [i,c] of matches.entries()){const option=btn('',()=>choose(c),'ac-busca-opcao');option.id=listId+'-'+i;option.setAttribute('role','option');option.setAttribute('aria-selected','false');option.tabIndex=-1;const info=el('span','ac-contato-info');info.append(el('strong','',c.nome||'Funcionário'),el('small','',canChat(c)?'Comunicação interna':(c.motivo||'Ativar acesso seguro')));option.append(contactAvatar(c),info);if(!canChat(c)){option.setAttribute('aria-disabled','true');option.classList.add('ac-contato-pendente');}if(c.uid&&c.uid===selected)option.append(svg('check'));option.addEventListener('pointerdown',e=>e.preventDefault());list.append(option);}
   list.hidden=false;input.setAttribute('aria-expanded','true');
  }
  restore();input.addEventListener('focus',()=>{editing=false;input.select();render();});input.addEventListener('click',()=>{if(list.hidden){editing=false;render();}});
  input.addEventListener('input',()=>{editing=true;if(required)selected='';input.setCustomValidity(required?'Selecione um funcionário nos resultados da busca.':'');render();});
  input.addEventListener('blur',()=>{restore();hide();});
  input.addEventListener('keydown',e=>{if(e.key==='Escape'&&!list.hidden){e.preventDefault();e.stopPropagation();restore();hide();return;}if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(list.hidden)render();if(matches.length)highlight(active<0?(e.key==='ArrowDown'?0:matches.length-1):(active+(e.key==='ArrowDown'?1:-1)+matches.length)%matches.length);return;}if(e.key==='Enter'&&!list.hidden){e.preventDefault();if(active>=0)choose(matches[active]);else if(matches.length===1)choose(matches[0]);}});
  return {element:wrap,input,get value(){return selected;}};
 }
 async function refreshContacts(){try{contacts=unwrap(await db.rpc('atlas_com_contatos'))||[];photosCheckedAt=Date.now();if(peer&&!contacts.some(c=>c.uid===peer&&canChat(c)))peer='';if(mode==='chat'){open('chat');}else if(mode==='new')drawNew();}catch(e){showError(e);}}
 function drawConversationList(force=false){
  if(!chatList||!me)return;
  const query=normalizeSearch(chatSearch.value).split(/\s+/).filter(Boolean);
  const latest=new Map(),unread=new Map();
  for(const m of messages){const other=m.origem===me.uid?m.destino:m.origem;if(!latest.has(other))latest.set(other,m);if(m.destino===me.uid&&!m.lida_em)unread.set(other,(unread.get(other)||0)+1);}
  const people=contacts.filter(c=>c.uid!==me.uid&&query.every(t=>normalizeSearch(c.nome).includes(t))).sort((a,b)=>{
   const ma=latest.get(a.uid),mb=latest.get(b.uid);return Number(Boolean(mb))-Number(Boolean(ma))||(ma&&mb?String(mb.criado_em).localeCompare(String(ma.criado_em)):0)||String(a.nome||'').localeCompare(String(b.nome||''),'pt-BR',{sensitivity:'base'});
  });
  const key=JSON.stringify([peer,people.map(c=>[c.usuario_id,c.uid,c.nome,c.disponivel,c.motivo,c.foto_url,latest.get(c.uid),unread.get(c.uid)])]);
  if(!force&&key===chatListKey)return;chatListKey=key;const old=chatList.scrollTop;chatList.replaceChildren();
  if(!people.length){chatList.append(el('p','ac-lista-vazia',contacts.length?'Nenhum funcionário encontrado.':'Nenhum funcionário disponível.'));return;}
  let group='';for(const c of people){const m=latest.get(c.uid),n=unread.get(c.uid)||0;const next=m?'Conversas recentes':'Funcionários';if(next!==group){chatList.append(el('div','ac-grupo-contato',next));group=next;}
   const option=btn('',()=>{if(!canChat(c)){showError('Este funcionário precisa de acesso seguro e liberação para receber mensagens.');return;}chatLayout.dispatchEvent(new CustomEvent('ac-pick',{detail:c.uid}));},'ac-conversa'+(c.uid&&peer===c.uid?' ac-conversa-ativa':'')+(!canChat(c)?' ac-contato-pendente':''));
   option.setAttribute('aria-label',c.nome+(n?' · '+n+' não lidas':''));option.setAttribute('aria-pressed',String(Boolean(c.uid&&peer===c.uid)));if(!canChat(c))option.setAttribute('aria-disabled','true');
   option.append(presenceAvatar(c));const info=el('span','ac-contato-info'),title=el('span','ac-contato-titulo'),sub=el('span','ac-contato-sub');title.append(el('strong','',c.nome||'Funcionário'));if(m)title.append(el('small','ac-hora-contato',day(m.criado_em)===day(new Date())?time(m.criado_em):day(m.criado_em).slice(0,5)));
   if(m&&m.origem===me.uid){const ticks=svg(receiptState(m)?'double':'check');if(m.lida_em)ticks.classList.add('ac-lida');sub.append(ticks);}
   sub.append(el('small','ac-previa',m?(m.anexo_nome?'📎 '+m.anexo_nome:m.corpo):canChat(c)?'Iniciar conversa':(c.motivo||'Ativar acesso seguro')));if(n)sub.append(el('span','ac-naolidas',n>99?'99+':String(n)));info.append(title,sub);option.append(info);chatList.append(option);
  }chatList.scrollTop=old;updatePresenceUI();
 }
 function drawChatHeader(){if(!chatHeader)return;chatHeader.replaceChildren();const back=iconBtn('Voltar às conversas','chevron',()=>{mobileThread=false;chatLayout.classList.remove('ac-mobile-thread');chatSearch.focus();},'ac-voltar-conversas');chatHeader.append(back);if(peer){chatHeader.append(presenceAvatar(contacts.find(c=>c.uid===peer),name(peer)));const info=el('div','ac-contato-info');info.append(el('strong','',name(peer)),el('small','ac-presenca-status','Comunicação interna'));chatHeader.append(info);updatePresenceUI();}else chatHeader.append(el('strong','','Selecione uma conversa'));}
 function drawChat(){
  chatEvents=new AbortController();const signal=chatEvents.signal;
  chatLayout=el('div','ac-chat-layout'+(mobileThread?' ac-mobile-thread':''));chatAside=el('aside','ac-conversas');const toolbar=el('div','ac-conversas-topo'),field=el('div','ac-busca-campo');chatSearch=el('input');chatSearch.type='search';chatSearch.placeholder='Buscar funcionário...';chatSearch.autocomplete='off';chatSearch.setAttribute('aria-label','Buscar funcionário');const leading=el('span','ac-busca-icone');leading.append(svg('search'));field.append(leading,chatSearch);toolbar.append(field,iconBtn('Atualizar contatos','person',async()=>{try{contacts=unwrap(await db.rpc('atlas_com_contatos'))||[];photosCheckedAt=Date.now();if(!chatLayout||mode!=='chat')return;if(peer&&!contacts.some(c=>c.uid===peer&&canChat(c))){peer='';open('chat');}else{drawConversationList(true);drawChatHeader();drawMessages();}}catch(e){showError(e);}},'ac-refresh-contatos'));chatList=el('div','ac-conversas-lista');chatAside.append(toolbar,chatList);chatView=el('div','ac-conversa-aberta');chatHeader=el('div','ac-conversa-cabecalho');body.replaceWith(chatLayout);chatView.append(chatHeader,body);chatLayout.append(chatAside,chatView);
  chatSearch.addEventListener('input',()=>drawConversationList(true));chatSearch.addEventListener('keydown',e=>{if(e.key==='ArrowDown'){e.preventDefault();chatList.querySelector('button:not([aria-disabled=true])')?.focus();}if(e.key==='Enter'){e.preventDefault();const choices=chatList.querySelectorAll('button:not([aria-disabled=true])');if(choices.length===1)choices[0].click();}});
  chatLayout.addEventListener('ac-pick',ev=>{const uid=ev.detail,prev=peer;if(sending)return;saveDraft();peer=uid;mobileThread=true;chatLayout.classList.add('ac-mobile-thread');if(!prev&&drafts.has('')&&!drafts.has(uid)){drafts.set(uid,drafts.get(''));drafts.delete('');}restoreDraft();renderKey='';showError('');hideEmoji();drawChatHeader();drawConversationList(true);drawMessages(true);void load();if(!matchMedia('(max-width: 768px)').matches)input.focus();});
  composer=el('form','ac-composer');const currentForm=composer;const input=el('textarea');input.placeholder='Digite uma mensagem...';input.rows=1;input.maxLength=4000;
  let chosen=null,sending=false,replyId=null;
  const replyPreview=el('div','ac-resposta-preview');replyPreview.hidden=true;
  function renderReply(){replyPreview.replaceChildren();replyPreview.hidden=!replyId;if(!replyId)return;replyPreview.append(quoteBlock(replyId),iconBtn('Cancelar resposta','close',()=>{if(sending)return;replyId=null;saveDraft();renderReply();},'ac-resposta-cancelar'));}
  currentForm.addEventListener('ac-reply',ev=>{if(sending||!peer)return;replyId=ev.detail;renderReply();saveDraft();input.focus();});
  currentForm.addEventListener('ac-refresh-reply',renderReply);
  body.addEventListener('scroll',()=>closeMessageMenu(),{passive:true,signal});
  window.addEventListener('resize',()=>closeMessageMenu(),{signal});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&(messageMenu||messageDialog)){e.preventDefault();e.stopImmediatePropagation();if(messageMenu)closeMessageMenu(true);else closeMessageDialog();}},{capture:true,signal});
  const file=el('input');file.type='file';file.hidden=true;file.accept='.pdf,.xml,.jpg,.jpeg,.png,.webp,.zip';
  const preview=el('div','ac-anexo-preview');preview.hidden=true;
  const attach=iconBtn('Anexar arquivo','paperclip',()=>file.click(),'ac-ferramenta');
  const emojis=el('div','ac-emojis');emojis.hidden=true;const smile=iconBtn('Emojis','smile',()=>{emojis.hidden=!emojis.hidden;smile.setAttribute('aria-expanded',String(!emojis.hidden));},'ac-ferramenta');smile.setAttribute('aria-expanded','false');
  function hideEmoji(){emojis.hidden=true;smile.setAttribute('aria-expanded','false');}
  document.addEventListener('pointerdown',e=>{if(!emojis.hidden&&!emojis.contains(e.target)&&!smile.contains(e.target))hideEmoji();},{capture:true,signal});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!emojis.hidden){e.preventDefault();e.stopImmediatePropagation();hideEmoji();smile.focus();}},{capture:true,signal});
  for(const emoji of ['😀','😊','😂','👍','👏','🙏','✅','👀','📦','🛠️','📄','🚚','⚠️','🎉','💪','🤝','❤️','🙂','😉','🤔','😅','🙌','💯','📌','📎','📷','🧰','🔧','📝','📋'])emojis.append(btn(emoji,()=>{const from=input.selectionStart,to=input.selectionEnd;if(input.value.length-(to-from)+emoji.length<=input.maxLength)input.setRangeText(emoji,from,to,'end');emojis.hidden=true;smile.setAttribute('aria-expanded','false');input.focus();resizeInput();saveDraft();updateComposer();}));
  const send=el('button','ac-principal ac-enviar');send.type='submit';send.setAttribute('aria-label','Enviar mensagem');send.append(svg('send'));
  function saveDraft(){if(!input.value&&!chosen&&!replyId)drafts.delete(peer||'');else drafts.set(peer||'',{text:input.value,file:chosen,replyId});}
  function restoreDraft(){const d=drafts.get(peer||'');input.value=d?.text||'';chosen=d?.file||null;replyId=d?.replyId||null;renderReply();renderFile();resizeInput();updateComposer();}
  function renderFile(){preview.replaceChildren();preview.hidden=!chosen;if(chosen){const name=el('span','',chosen.name+' · '+sizeText(chosen.size));preview.append(svg('paperclip'),name,iconBtn('Remover anexo','close',()=>{if(sending)return;chosen=null;saveDraft();renderFile();updateComposer();}));}}
  function resizeInput(){input.style.height='42px';input.style.height=Math.min(110,Math.max(42,input.scrollHeight))+'px';}
  function updateComposer(){const busy=sending||sendingPeers.has(peer);input.disabled=false;input.readOnly=busy;send.disabled=busy||!peer||(!input.value.trim()&&!chosen);send.title=busy?'Enviando…':!peer?'Selecione um funcionário para enviar':'Enviar mensagem';smile.disabled=busy;attach.disabled=busy;if(chatSearch)chatSearch.disabled=sending;}
  file.addEventListener('change',()=>{const f=file.files?.[0];file.value='';if(!f)return;const ext=f.name.split('.').pop().toLowerCase();if(!fileTypes[ext]||f.size<1||f.size>10485760||f.name.length>240){showError('Escolha PDF, XML, foto ou ZIP de até 10 MB (nome até 240 caracteres).');return;}chosen=f;showError('');saveDraft();renderFile();updateComposer();});
  input.addEventListener('input',()=>{resizeInput();saveDraft();updateComposer();if(input.value.trim())sendTyping(peer);});input.addEventListener('keydown',ev=>{if(ev.isComposing||ev.keyCode===229)return;if(ev.key==='Escape'&&replyId){ev.preventDefault();ev.stopPropagation();if(!sending){replyId=null;saveDraft();renderReply();}return;}if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();if(ev.repeat)return;if(!send.disabled)currentForm.requestSubmit();else if(!peer)showError('Selecione um funcionário para enviar a mensagem.');}});
  currentForm.addEventListener('ac-update',()=>{restoreDraft();});currentForm.append(attach,smile,input,send,emojis,file,preview);const writing=el('div','ac-digitando');writing.hidden=true;writing.setAttribute('role','status');chatView.append(writing,replyPreview,currentForm);restoreDraft();drawChatHeader();drawConversationList(true);
  currentForm.onsubmit=async ev=>{ev.preventDefault();const destination=peer,content=input.value.trim(),actor=me?.uid,started=epoch,attachment=chosen,reply=replyId;if(!destination||(!content&&!attachment)||sending||sendingPeers.has(destination))return;sending=true;sendingPeers.add(destination);updateComposer();showError('');let uploaded='';try{
   const payload={origem:actor,destino:destination,corpo:content||attachment.name};if(reply)payload.resposta_a=reply;
   if(attachment){const ext=attachment.name.split('.').pop().toLowerCase();const path=actor+'/'+destination+'/'+crypto.randomUUID()+'.'+ext;const safeBlob=new Blob([attachment],{type:fileTypes[ext]});unwrap(await db.storage.from(bucket).upload(path,safeBlob,{contentType:fileTypes[ext],upsert:false}));uploaded=path;payload.anexo_path=path;payload.anexo_nome=attachment.name;payload.anexo_bytes=attachment.size;}
   if(started!==epoch)throw new Error('Sessão alterada durante o envio.');
   const saved=unwrap(await db.from('atlas_com_mensagens').insert(payload).select('*').single());uploaded='';if(started!==epoch)return;animateReceipt(saved);messages=[saved,...messages.filter(m=>m.id!==saved.id)];if(panel&&mode==='chat'){drawConversationList(true);drawMessages();}drafts.delete(destination);if(peer===destination&&currentForm.isConnected){input.value='';chosen=null;replyId=null;renderReply();renderFile();resizeInput();}await load();if(input.isConnected)input.focus();
  }catch(e){if(uploaded){try{await db.storage.from(bucket).remove([uploaded]);}catch(_){/* arquivo permanece privado */}}showError(attachment?'Não foi possível enviar o anexo. Confira se o SQL de contatos e anexos foi aplicado. '+(e?.message||String(e)) : e);}finally{sending=false;sendingPeers.delete(destination);updateComposer();if(composer&&composer!==currentForm)composer.dispatchEvent(new Event('ac-update'));}};
  drawMessages(true);
 }
 function sizeText(n){return n>=1048576?(n/1048576).toFixed(1)+' MB':Math.max(1,Math.round(n/1024))+' KB';}
 function attachmentButton(m){const b=labeledBtn(m.anexo_nome+' · '+sizeText(m.anexo_bytes),'paperclip',async()=>{b.disabled=true;try{const blob=unwrap(await db.storage.from(bucket).download(m.anexo_path));const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=m.anexo_nome;a.rel='noopener';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}catch(e){showError('Não foi possível baixar o arquivo: '+(e?.message||String(e)));}finally{b.disabled=false;}},'ac-anexo-msg');return b;}
 const actionIcons={reply:'<path d="M9 10H5l5-5M5 10l5 5M5 10h9a6 6 0 0 1 6 6v2"/>',copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',edit:'<path d="m4 20 4-1L20 7l-3-3L5 16l-1 4ZM14 7l3 3"/>',trash:'<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>'};
 Object.assign(paths,actionIcons);
 const freshMessage=id=>messages.find(m=>m.id===id)||quotedMessages.get(id);
 const supportsActions=m=>Object.prototype.hasOwnProperty.call(m,'apagada_em')&&Object.prototype.hasOwnProperty.call(m,'editada_em');
 const remaining=m=>120000-(Date.now()-Date.parse(m.criado_em));
 const canAlter=m=>!!(m&&supportsActions(m)&&m.origem===me?.uid&&m.tipo==='TEXTO'&&!m.apagada_em&&remaining(m)>0&&remaining(m)<=120000);
 function quoteBlock(id){
  const q=freshMessage(id),box=el('div','ac-mensagem-citada');
  box.append(el('strong','',q?name(q.origem):'Mensagem citada'),el('span','',!q?'Mensagem indisponível':q.apagada_em?'Esta mensagem foi apagada.':String(q.corpo||q.anexo_nome||'Anexo')));
  return box;
 }
 function closeMessageMenu(focus=false){
  if(!messageMenu)return;const {node,trigger,bubble,timer}=messageMenu;messageMenu=null;clearTimeout(timer);node.remove();bubble.classList.remove('ac-menu-aberto');trigger.setAttribute('aria-expanded','false');if(focus&&trigger.isConnected)trigger.focus();
 }
 function closeMessageDialog(){if(!messageDialog)return;const {node,trigger}=messageDialog;messageDialog=null;node.remove();if(trigger?.isConnected)trigger.focus();}
 async function copyMessage(m){
  try{if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(m.corpo);return;}catch(_){}}const field=el('textarea');field.value=m.corpo;field.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(field);try{field.select();if(!document.execCommand('copy'))throw new Error('Não foi possível copiar.');}finally{field.remove();}}
  catch(e){showError(e);}
 }
 function showMessageDialog(m,action,trigger){
  closeMessageMenu();closeMessageDialog();if(!canAlter(freshMessage(m.id))){showError('O prazo de 2 minutos terminou.');return;}
  const editing=action==='EDITAR',node=el('div','ac-msg-dialog-backdrop'),form=el('form','ac-msg-dialog');form.setAttribute('role','dialog');form.setAttribute('aria-modal','true');form.setAttribute('aria-label',editing?'Editar mensagem':'Apagar para todos');
  const heading=el('strong','',editing?'Editar mensagem':'Apagar para todos?'),desc=el('p','',editing?'A mensagem será marcada como editada.':'A mensagem será substituída por um aviso nas duas conversas.'),error=el('small','ac-msg-dialog-error');error.setAttribute('role','alert');
  const input=el('textarea');input.maxLength=4000;input.rows=4;input.value=m.corpo;input.setAttribute('aria-label','Novo texto da mensagem');
  const controls=el('div','ac-msg-dialog-acoes'),cancel=btn('Cancelar',closeMessageDialog),submit=el('button','ac-principal',editing?'Salvar':'Apagar');submit.type='submit';controls.append(cancel,submit);form.append(heading,desc);if(editing)form.append(input);form.append(error,controls);node.append(form);
  if(editing&&chatView?.isConnected){
   // A edição pertence à conversa, não à lista de contatos.
   if(getComputedStyle(chatView).position==='static')chatView.style.position='relative';
   Object.assign(node.style,{position:'absolute',inset:'0',width:'auto',height:'auto',boxSizing:'border-box',overflow:'auto'});
   Object.assign(form.style,{minWidth:'0',maxWidth:'100%',maxHeight:'100%',boxSizing:'border-box',overflow:'auto'});
   chatView.append(node);
  }else{panel.append(node);}
  messageDialog={node,trigger};
  if(editing)input.addEventListener('keydown',e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.stopPropagation();if(!e.repeat&&!submit.disabled)form.requestSubmit();}});
  node.addEventListener('click',e=>{if(e.target===node&&!submit.disabled)closeMessageDialog();});
  form.addEventListener('submit',async e=>{e.preventDefault();if(submit.disabled)return;const latest=freshMessage(m.id);if(!canAlter(latest)){error.textContent='O prazo de 2 minutos terminou.';return;}if(editing&&!input.value.trim()){error.textContent='Informe um texto.';return;}const started=epoch;submit.disabled=true;cancel.disabled=true;error.textContent='';
   try{const result=unwrap(await db.rpc('atlas_com_alterar_mensagem',{p_id:m.id,p_acao:action,p_corpo:editing?input.value.trim():null}));if(started!==epoch)return;const saved=Array.isArray(result)?result[0]:result;if(saved?.id)messages=messages.map(row=>row.id===saved.id?saved:row);if(messageDialog?.node===node)closeMessageDialog();drawConversationList(true);drawMessages();await load();}
   catch(e){if(node.isConnected)error.textContent=String(e?.message||e);else if(started===epoch)showError(e);}
   finally{submit.disabled=false;cancel.disabled=false;}
  });(editing?input:cancel).focus();
 }
 function showMessageMenu(id,bubble,trigger){
  const same=messageMenu?.trigger===trigger;closeMessageMenu();if(same)return;const m=freshMessage(id);if(!m||m.apagada_em||!panel)return;
  const node=el('div','ac-msg-menu');node.setAttribute('role','group');node.setAttribute('aria-label','Ações da mensagem');
  function item(label,ico,fn,cls=''){const a=labeledBtn(label,ico,()=>{const current=freshMessage(id);closeMessageMenu();if(current&&!current.apagada_em)fn(current);},cls);node.append(a);return a;}
  if(m.tipo==='TEXTO'&&Object.prototype.hasOwnProperty.call(m,'resposta_a'))item('Responder','reply',r=>composer?.dispatchEvent(new CustomEvent('ac-reply',{detail:r.id})));
  item('Copiar','copy',copyMessage);
  const timed=[];if(canAlter(m)){timed.push(item('Editar','edit',r=>showMessageDialog(r,'EDITAR',trigger)));timed.push(item('Apagar para todos','trash',r=>showMessageDialog(r,'APAGAR',trigger),'ac-msg-apagar'));}
  bubble.classList.add('ac-menu-aberto');trigger.setAttribute('aria-expanded','true');panel.append(node);
  const panelRect=panel.getBoundingClientRect(),anchor=trigger.getBoundingClientRect(),scale=panelRect.width/(panel.offsetWidth||panelRect.width)||1;
  const left=(anchor.right-panelRect.left)/scale-node.offsetWidth,top=(anchor.top-panelRect.top)/scale-node.offsetHeight-4;
  if(m.origem!==me.uid&&body){
   const bounds=body.getBoundingClientRect(),minX=(bounds.left-panelRect.left)/scale+5,maxX=(bounds.right-panelRect.left)/scale-5,minY=(bounds.top-panelRect.top)/scale+5,maxY=(bounds.bottom-panelRect.top)/scale-5;
   node.style.minWidth='0';node.style.maxWidth=Math.max(0,maxX-minX)+'px';node.style.maxHeight=Math.max(0,maxY-minY)+'px';node.style.overflow='auto';
   const x=(anchor.left-panelRect.left)/scale,y=(anchor.top-panelRect.top)/scale-node.offsetHeight-4;
   node.style.left=Math.max(minX,Math.min(x,maxX-node.offsetWidth))+'px';
   node.style.top=Math.max(minY,Math.min(y>=minY?y:(anchor.bottom-panelRect.top)/scale+4,maxY-node.offsetHeight))+'px';
  }else{
   node.style.left=Math.max(5,Math.min(left,panel.clientWidth-node.offsetWidth-5))+'px';node.style.top=Math.max(5,Math.min(top>=4?top:(anchor.bottom-panelRect.top)/scale+4,panel.clientHeight-node.offsetHeight-5))+'px';
  }
  messageMenu={node,bubble,trigger,timer:timed.length?setTimeout(()=>{for(const option of timed)option.remove();},Math.max(0,remaining(m))):null};
 }
 function attachMessageMenu(m,bubble){
  if(m.apagada_em)return;
  const trigger=iconBtn('Ações da mensagem','chevron',()=>showMessageMenu(m.id,bubble,trigger),'ac-msg-seta');trigger.setAttribute('aria-expanded','false');bubble.append(trigger);
  let timer=null,x,y;const cancel=()=>{clearTimeout(timer);timer=null;};
  bubble.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch'||e.target.closest('button'))return;cancel();x=e.clientX;y=e.clientY;timer=setTimeout(()=>{timer=null;if(bubble.isConnected)showMessageMenu(m.id,bubble,trigger);},480);});
  bubble.addEventListener('pointermove',e=>{if(timer&&(Math.abs(e.clientX-x)>9||Math.abs(e.clientY-y)>9))cancel();});
  for(const t of ['pointerup','pointercancel','pointerleave'])bubble.addEventListener(t,cancel);
  bubble.addEventListener('contextmenu',e=>{if(matchMedia('(pointer:coarse)').matches&&!e.target.closest('button')){e.preventDefault();cancel();if(messageMenu?.trigger!==trigger)showMessageMenu(m.id,bubble,trigger);}});
 }
 function drawMessages(force=false){if(!body||mode!=='chat')return;const list=peer?messages.filter(m=>(m.origem===peer&&m.destino===me.uid)||(m.origem===me.uid&&m.destino===peer)).slice().reverse():[];
  const key=JSON.stringify([peer,contacts.map(c=>[c.uid,c.nome,c.foto_url]),list.map(m=>[m.id,m.corpo,m.tipo,m.criado_em,m.entregue_em,m.lida_em,receiptState(m),m.anexo_path,m.anexo_nome,m.editada_em,m.apagada_em,m.resposta_a,m.resposta_a?freshMessage(m.resposta_a)?.corpo:null,m.resposta_a?freshMessage(m.resposta_a)?.apagada_em:null])]);composer?.dispatchEvent(new Event('ac-refresh-reply'));if(!force&&key===renderKey)return;renderKey=key;closeMessageMenu();
  const oldTop=body.scrollTop,nearBottom=body.scrollHeight-oldTop-body.clientHeight<70;body.replaceChildren();
  if(!peer){body.append(empty(contacts.length?'Selecione um funcionário para iniciar uma conversa.':'Nenhum funcionário disponível. Confira a liberação da comunicação.'));return;}
  if(!list.length){body.append(empty('Nenhuma mensagem nesta conversa. Envie a primeira mensagem.'));return;}
  let lastDay='';for(const m of list){const d=day(m.criado_em);if(d!==lastDay){const date=el('div','ac-dia');date.append(el('span','',d===day(new Date())?'Hoje':d));body.append(date);lastDay=d;}
   const mine=m.origem===me.uid,system=m.tipo==='SISTEMA',line=el('div','ac-msg-linha'+(mine?' ac-saida':'')),b=el('div','ac-balao'+(mine?' ac-meu':'')+(system?' ac-sistema':''));if(!mine)line.append(avatar(m.origem));if(system){const title=el('strong');title.append(svg('check'),document.createTextNode('Atlas · Tarefa'));b.append(title);}if(m.apagada_em){b.append(el('div','ac-msg-removida','Esta mensagem foi apagada.'));}else{if(m.resposta_a)b.append(quoteBlock(m.resposta_a));if(m.anexo_path&&m.anexo_nome)b.append(attachmentButton(m));if(!m.anexo_path||m.corpo!==m.anexo_nome)b.append(el('div','',m.corpo));}const meta=el('small','ac-meta',(!m.apagada_em&&m.editada_em?'Editada · ':'')+time(m.criado_em));meta.title=formatDate(m.criado_em);
   if(mine){const label=m.lida_em?'Visualizada':receiptState(m)?'Entregue':'Enviada';const ticks=svg(receiptState(m)?'double':'check');if(m.lida_em)ticks.classList.add('ac-lida');const wrap=el('span','ac-recibo');wrap.title=label+(m.lida_em?' · '+formatDate(m.lida_em):receiptState(m)?' · '+formatDate(m.entregue_em):'');wrap.setAttribute('aria-label',label);wrap.append(ticks);meta.append(wrap);}b.append(meta);attachMessageMenu(m,b);line.append(b);body.append(line);
  }if(force||nearBottom)body.scrollTop=body.scrollHeight;else body.scrollTop=oldTop;
 }
 // Visão única de tarefas: cartões, busca e filtros, sem abrir um segundo modal.
 function drawTasks(){
  if(!body||!taskMode()||!me)return;
  if(!taskUi||!taskUi.container.isConnected){
   body.replaceChildren();
   const container=el('div','ac-tarefas-area');
   const toolbar=el('div','ac-tarefas-topo');
   const title=el('div','ac-tarefas-apresentacao');title.append(el('strong','', mode==='history'?'Tarefas concluídas':'Atividades da equipe'),el('small','', mode==='history'?'Consulte o histórico de conclusões.':'Acompanhe tarefas recebidas e enviadas.'));
   toolbar.append(title);
   if(me.pode_atribuir&&mode==='tasks')toolbar.append(labeledBtn('Nova tarefa','plus',()=>open('new'),'ac-principal ac-tarefa-nova'));
   const stats=el('div','ac-tarefas-resumo');
   const statValues={};
   for(const [key,label,ico] of [['recebidas','Pendentes','clock'],['enviadas','Enviadas','task'],['concluidas','Concluídas','check']]){
    const stat=el('div','ac-tarefa-indicador ac-ind-'+key);
    const graphic=el('span','ac-tarefa-ind-icone');graphic.append(svg(key==='enviadas'?'send':ico));
    const details=el('span','ac-tarefa-ind-detalhe');
    const value=el('strong','', '0');statValues[key]=value;
    details.append(value,el('small','',label));stat.append(graphic,details);stats.append(stat);
   }
   const controls=el('div','ac-tarefas-controles');
   const searchWrap=el('label','ac-tarefas-busca');searchWrap.append(svg('search'));
   const search=el('input');search.type='search';search.placeholder='Buscar tarefa, funcionário ou NF-e...';search.value=taskSearchText;search.autocomplete='off';search.setAttribute('aria-label','Buscar tarefas');searchWrap.append(search);
   const filters=el('div','ac-tarefas-filtros');const buttons=[];
   for(const [key,label] of (mode==='history'?[['concluidas','Concluídas']]:[['todas','Todas'],['pendentes','Pendentes'],['enviadas','Enviadas']])){
    const b=btn(label,()=>{taskFilter=key;focusedTask=null;renderTaskList(true);},'ac-tarefa-filtro');b.dataset.filter=key;buttons.push(b);filters.append(b);
   }
   controls.append(searchWrap,filters);
   const list=el('div','ac-tarefas-lista');
   if(mode!=='history')container.append(toolbar);container.append(stats,controls,list);body.append(container);
   taskUi={container,stats:statValues,search,list,buttons,key:''};
   search.addEventListener('input',()=>{taskSearchText=search.value;focusedTask=null;renderTaskList(true);});
  }
  renderTaskList();
 }
 function renderTaskList(force=false){
  if(!taskUi||!taskMode()||!me)return;
  const incoming=tasks.filter(t=>t.destino===me.uid),outgoing=tasks.filter(t=>t.origem===me.uid);
  taskUi.stats.recebidas.textContent=incoming.filter(t=>t.status==='PENDENTE').length;
  taskUi.stats.enviadas.textContent=outgoing.filter(t=>t.status==='PENDENTE').length;
  taskUi.stats.concluidas.textContent=tasks.filter(t=>t.status==='CONCLUIDA').length;
  for(const b of taskUi.buttons){const active=b.dataset.filter===taskFilter;b.classList.toggle('ac-ativo',active);b.setAttribute('aria-pressed',String(active));}
  const text=normalizeSearch(taskSearchText);
  const filtered=tasks.filter(t=>{
   if(mode==='history'&&t.status!=='CONCLUIDA')return false;
   if(mode==='tasks'&&t.status==='CONCLUIDA')return false;
   if(taskFilter==='pendentes'&&!(t.status==='PENDENTE'&&t.destino===me.uid))return false;
   if(taskFilter==='enviadas'&&t.origem!==me.uid)return false;
   if(taskFilter==='concluidas'&&t.status!=='CONCLUIDA')return false;
   return normalizeSearch([t.titulo,t.descricao,t.numero_nf,name(t.origem),name(t.destino)].join(' ')).includes(text);
  }).sort((a,b)=>Number(b.id===focusedTask?.id)-Number(a.id===focusedTask?.id)||Number(b.status==='PENDENTE')-Number(a.status==='PENDENTE')||String((mode==='history'?b.concluido_em:null)||b.criado_em||'').localeCompare(String((mode==='history'?a.concluido_em:null)||a.criado_em||'')));
  const key=JSON.stringify([taskFilter,taskSearchText,expandedTaskId,focusedTask?.id,contacts.map(c=>[c.uid,c.foto_url]),filtered.map(t=>[t.id,t.status,t.titulo,t.descricao,t.criado_em,t.concluido_em,t.numero_nf,t.prazo,t.origem,t.destino])]);
  if(!force&&key===taskUi.key)return;taskUi.key=key;
  const list=taskUi.list;const oldScroll=list.scrollTop;list.replaceChildren();
  if(!filtered.length){list.append(empty(tasks.length?'Nenhuma tarefa corresponde aos filtros.':'Nenhuma tarefa registrada ainda.'));return;}
  const group=el('div','ac-tarefas-grupo');group.append(el('strong','',taskFilter==='enviadas'?'Tarefas atribuídas por você':taskFilter==='concluidas'?'Últimas conclusões ('+filtered.length+')':taskFilter==='pendentes'?'Minhas tarefas pendentes':'Tarefas recentes'),el('small','',mode==='history'?(focusedTask?'Tarefa selecionada':'Mais recentes primeiro'):filtered.length+' registro'+(filtered.length===1?'':'s')));list.append(group);
  for(const t of filtered){
   const done=t.status==='CONCLUIDA';const mine=t.destino===me.uid;
   const card=el('article','ac-tarefa-cartao'+(done?' ac-tarefa-concluida':''));card.dataset.taskId=t.id;if(focusedTask?.id===t.id)card.classList.add('ac-tarefa-destaque');
   const top=el('div','ac-tarefa-cartao-topo');
   const status=el('span','ac-tarefa-status '+(done?'ac-status-ok':'ac-status-pendente'),done?'Concluída':'Pendente');
   const direction=el('span','ac-tarefa-direcao',mine?'Recebida':'Enviada');top.append(status,direction);
   const h=el('strong','ac-tarefa-titulo',t.titulo||'Tarefa');
   const meta=el('div','ac-tarefa-meta');
   const person=el('span','');person.append(contactAvatar(contacts.find(c=>c.uid===(mine?t.origem:t.destino)),'?',true),document.createTextNode(' '+(mine?'De: '+name(t.origem):'Para: '+name(t.destino))));meta.append(person);
   const date=el('span','');
   if(mode==='history'){
    const stamp=t.concluido_em||t.criado_em;date.append(svg('clock'),document.createTextNode(' '+(stamp?day(stamp)+' '+time(stamp):'Sem data')));date.title=t.concluido_em?'Concluída em':'Criada em';
   }else date.append(svg('clock'),document.createTextNode(' '+(t.prazo?'Prazo: '+t.prazo.split('-').reverse().join('/'):formatDate(t.criado_em))));
   meta.append(date);
   if(t.numero_nf){const nf=el('span','');nf.append(svg('task'),document.createTextNode(' NF-e '+t.numero_nf));meta.append(nf);}
   const actions=el('div','ac-tarefa-acoes');
   const toggleDetails=()=>{expandedTaskId=expandedTaskId===t.id?'':t.id;renderTaskList(true);
    Array.from(taskUi.list.children).find(c=>c.dataset.taskId===t.id)?.querySelector('.ac-tarefa-detalhes')?.focus({preventScroll:true});
   };
   const detailLabel=expandedTaskId===t.id?'Ocultar detalhes':'Ver detalhes';
   const detailsBtn=iconBtn(detailLabel,'chevron',toggleDetails,'ac-tarefa-detalhes');detailsBtn.setAttribute('aria-expanded',String(expandedTaskId===t.id));
   actions.append(detailsBtn);
   if(!done&&mine&&t.tipo==='GERAL'){
    const conclude=labeledBtn('Concluir tarefa','check',async()=>{
     conclude.disabled=true;showError('');
     try{unwrap(await db.rpc('atlas_com_concluir',{p_id:t.id}));await load();}
     catch(error){showError('Não foi possível concluir a tarefa: '+(error?.message||String(error)));conclude.disabled=false;}
    },'ac-principal ac-tarefa-concluir');actions.append(conclude);
   }
   // A mesma estrutura compacta nas duas abas, com o ícone conforme o status.
   card.classList.add('ac-historico-cartao');
   const row=el('div','ac-historico-linha');
   const mark=el('span','ac-historico-ok'+(done?'':' ac-tarefa-pendente-icone'));mark.append(svg(done?'check':'clock'));
   const info=el('div','ac-historico-info');info.append(h,meta);
   if(t.descricao&&expandedTaskId!==t.id){const snippet=el('p','ac-tarefa-previa',t.descricao);snippet.title=t.descricao;info.append(snippet);}
   row.append(mark,info,top,actions);card.append(row);
   if(expandedTaskId===t.id){
    const extra=el('div','ac-tarefa-extra');
    extra.append(el('small','', 'Solicitante: '+name(t.origem)),el('small','', 'Responsável: '+name(t.destino)),el('small','', 'Criada em: '+formatDate(t.criado_em)));
    if(done)extra.append(el('small','', 'Concluída em: '+formatDate(t.concluido_em)));
    if(t.prazo)extra.append(el('small','','Prazo: '+t.prazo.split('-').reverse().join('/')));
    if(t.descricao)extra.append(el('small','','Instruções: '+t.descricao));
    if(t.tipo!=='GERAL'&&!done)extra.append(el('small','', 'Conclusão automática da NF-e ainda não habilitada no piloto.'));
    card.append(extra);
   }
   list.append(card);
  }
  list.scrollTop=oldScroll;
 }
 function drawNew(){body.replaceChildren();if(!contacts.length){body.append(el('p','','Nenhum funcionário disponível. Atualize os contatos.'),btn('Atualizar contatos',refreshContacts));return;}const f=el('form','ac-form-tarefa');const who=peopleSearch({required:true});const title=el('input');title.placeholder='Título da tarefa';title.required=true;title.maxLength=180;const desc=el('textarea');desc.placeholder='Instruções';desc.maxLength=4000;const due=el('input');due.type='date';const label=el('label','','Prazo (opcional)');label.append(due);const send=el('button','ac-principal','Enviar tarefa');send.type='submit';const field=(labelText,input)=>{const l=el('label','',labelText);l.append(input);return l;};f.append(field('Funcionário responsável',who.element),field('Título da tarefa',title),field('Instruções',desc),label,send);body.append(f);f.onsubmit=async ev=>{ev.preventDefault();if(!who.value||!title.value.trim())return;send.disabled=true;try{unwrap(await db.from('atlas_com_tarefas').insert({origem:me.uid,destino:who.value,titulo:title.value.trim(),descricao:desc.value.trim(),prazo:due.value||null}));taskFilter='enviadas';open('tasks');}catch(e){showError(e);}finally{send.disabled=false;}};}
 async function stop(reason){stopTaskReminder();focusedTask=null;expandedTaskId='';epoch++;enabled=false;stopPresence();root.hidden=!pilotoLocal;task.b.hidden=true;badge(task,0);badge(chat,0);close();me=null;pinned=false;positionFull=null;positionMini=null;resetIncomingSounds();contacts=[];photosCheckedAt=0;photoRefreshPending=false;failedAvatars.clear();tasks=[];messages=[];quotedMessages.clear();peer='';drafts.clear();visualReceipts.clear();receiptSupport=null;setStatus(reason||'Entre novamente no Atlas com o acesso seguro para usar a comunicação.');if(channel){const old=channel;channel=null;await db.removeChannel(old);}}
 async function initialize(){
  if(!db?.auth){setStatus('Cliente Supabase não carregado. Confira JS/supabaseClient.js e recarregue a página.');return;}
  const e=++epoch;setStatus('Verificando sessão e acesso à comunicação…');
  try{
   const session=unwrap(await db.auth.getSession())?.session;
   if(e!==epoch)return;
   if(!session){setStatus('Não há sessão Supabase Auth ativa. Saia do Atlas, entre novamente com sua conta de acesso seguro e abra esta página.');return;}
   const info=unwrap(await db.rpc('atlas_com_meu_perfil'));
   if(e!==epoch)return;
   if(!info?.uid){setStatus('O servidor não liberou a comunicação para esta sessão. Confira a conta autenticada e a habilitação do piloto.');return;}
   if(info.uid!==session.user.id){setStatus('A sessão atual não corresponde ao perfil de comunicação. Entre novamente no Atlas.');return;}
   const people=unwrap(await db.rpc('atlas_com_contatos'));
   if(e!==epoch)return;
   stopTaskReminder();me=info;pinned=readPin();resetIncomingSounds();contacts=people||[];photosCheckedAt=Date.now();enabled=true;setStatus('Comunicação disponível.');
   if(panel&&mode==='status')open('chat');
   if(channel)await db.removeChannel(channel);
   if(e!==epoch)return;
   try{channel=db.channel('atlas-com-'+me.uid).on('postgres_changes',{event:'*',schema:'public',table:'atlas_com_tarefas'},payload=>{incomingRealtime('tarefa',payload,e);if(e===epoch)void load();}).on('postgres_changes',{event:'*',schema:'public',table:'atlas_com_mensagens'},payload=>{incomingRealtime('mensagem',payload,e);if(e===epoch)void load();}).subscribe();}catch(_){/* consulta periódica permanece disponível */}
   void startPresence(e);
   await load();
   if(e===epoch)void abrirTarefaDaUrl();
  }catch(error){if(e!==epoch)return;root.hidden=!pilotoLocal&&!enabled;setStatus('Falha ao iniciar comunicação: '+(error?.message||String(error))+(error?.code?' ('+error.code+')':''));if(enabled)showError(statusText);}
 }
 function start(){if(startPromise)return startPromise;if(enabled){if(panel&&mode==='status')open('chat');return load();}startPromise=initialize().finally(()=>{startPromise=null;if(enabled)root.hidden=false;readyTopo();});return startPromise;}
 let tentativas=0;
 function boot(){db=window.client||window.supabaseClient;if(!db?.auth){if(++tentativas<30){setTimeout(boot,500);}else{setStatus('Cliente Supabase não carregado. Verifique os scripts e a conexão.');readyTopo();}return;}
  void start();db.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT')void stop();else if(event==='SIGNED_IN'||event==='TOKEN_REFRESHED')setTimeout(()=>{if(!enabled)void start();},0);});
  window.addEventListener('online',()=>enabled?load():start());let ciclosOcultos=0;setInterval(()=>{if(!enabled)return;if(document.visibilityState==='visible'){ciclosOcultos=0;void load();}else if(++ciclosOcultos>=3){ciclosOcultos=0;void load();}},15000);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&enabled)void load();});window.addEventListener('resize',()=>{positionPanel();});window.addEventListener('focus',()=>{if(enabled)void load();});document.addEventListener('click',outsideClick,true);
  // Não depende do modal aberto; presença representa uma sessão Atlas conectada.
  setInterval(()=>{if(enabled)void startPresence();},45000);
  setInterval(()=>{if(enabled&&panel&&mode==='chat')updatePresenceUI();},1000);
  window.addEventListener('online',()=>{presenceReady=false;presenceRetryAt=0;presenceSnapshotAt=0;presenceBeatAt=0;updatePresenceUI();if(enabled)void startPresence();});
  window.addEventListener('offline',updatePresenceUI);
  document.addEventListener('visibilitychange',()=>{if(enabled&&document.visibilityState==='visible')void startPresence();});
  window.addEventListener('atlas:fechar-overlays',closeIfUnpinned);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&panel&&!e.defaultPrevented)close();});
  for(const f of document.querySelectorAll('iframe.atlas-module-frame'))connectFrameAudio(f);
  document.addEventListener('load',e=>{if(e.target.matches?.('iframe.atlas-module-frame'))connectFrameAudio(e.target);},true);
 }

 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
