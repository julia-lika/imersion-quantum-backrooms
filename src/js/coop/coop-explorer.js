// Modo cooperativo, lado do EXPLORADOR (VR ou desktop). Liga a tela inicial ao
// operador: digita o código da sala, conecta, liga a voz e, dentro do jogo,
// manda a posição 10 vezes por segundo e aplica o que o operador decide.
import { createCoopLink, normalizeRoomCode, requestMicrophone } from './coop-net.js?v=20261126-5';

const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const POS_MS = 100;
const $ = (id) => document.getElementById(id);

let link = null;
let posTimer = null;

function loadPeerJs() {
  if (typeof window.Peer === 'function' || new URLSearchParams(location.search).get('transporte') === 'local') {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = PEERJS_URL;
    script.onload = resolve;
    script.onerror = () => reject(new Error('PeerJS não carregou'));
    document.head.append(script);
  });
}

function setStatus(text) {
  $('coop-status').textContent = text;
}

function game() {
  return window.quantumGame;
}

function sendPosition() {
  const tracker = $('player')?.components['xr-hands'];
  const world = window.quantumWorld;
  if (!link?.connected || !tracker || !world) return;
  const head = tracker.head.world;
  const forward = tracker.head.forward;
  const ghostEl = $('quantum-ghost');
  const ghost = ghostEl?.object3D.visible !== false && ghostEl
    ? {
      x: (ghostEl.object3D.position.x - world.origin) / world.cellSize,
      z: (ghostEl.object3D.position.z - world.origin) / world.cellSize,
    }
    : null;
  link.send({
    t: 'pos',
    x: (head.x - world.origin) / world.cellSize,
    z: (head.z - world.origin) / world.cellSize,
    dirX: forward.x,
    dirZ: forward.z,
    active: Boolean(window.quantumPlayer?.active) && window.quantumPlayer?.floor > 0,
    floor: window.quantumPlayer?.floor ?? 0,
    ghost,
  });
}

function handleMessage(message) {
  if (!message || typeof message !== 'object') return;
  switch (message.t) {
    case 'floor':
      window.quantumCoop.floor = message;
      if (game()?.started()) game().enterCoopFloor(message);
      if (!game()?.started()) {
        setStatus(`CONECTADO À SALA ${link.code} — ANDAR ${String(message.floor).padStart(2, '0')} PRONTO. DESKTOP: CLIQUE EM ENTRAR (OU APERTE ENTER) E ANDE COM WASD E O MOUSE. VR: APONTE PARA ENTRAR NO MENU DO HEADSET`);
        $('coop-enter').hidden = false;
        $('coop-enter').focus();
      }
      $('start-game').textContent = 'ENTRAR COMO EXPLORADOR';
      break;
    case 'world':
      window.quantumCoop.floor = { ...window.quantumCoop.floor, ...message, t: 'floor' };
      game()?.applyCoopWorld(message);
      (message.fx || []).forEach((kind) => game()?.coopEffect(kind));
      break;
    case 'door':
      if (window.quantumCoop.floor) window.quantumCoop.floor = { ...window.quantumCoop.floor, door: message.index, doorBits: message.bits };
      game()?.coopDoorMeasured(message);
      break;
    case 'fx':
      game()?.coopEffect(message.kind);
      break;
    default:
      break;
  }
}

async function connect() {
  if (window.quantumCoop?.role === 'operator') return;
  const code = normalizeRoomCode($('coop-code').value);
  if (code.length !== 4) {
    setStatus('O CÓDIGO TEM 4 LETRAS — está na tela do operador');
    return;
  }
  link?.close();
  $('coop-connect').disabled = true;
  setStatus('CONECTANDO...');
  try {
    await loadPeerJs();
  } catch (error) {
    setStatus(`ERRO: ${error.message}`);
    $('coop-connect').disabled = false;
    return;
  }
  setStatus('PERMITA O MICROFONE (VOZ E CONEXÃO NA MESMA REDE)...');
  const stream = await requestMicrophone();
  setStatus('CONECTANDO...');
  link = createCoopLink({ role: 'guest', code, stream });
  window.quantumCoop = {
    active: true,
    role: 'explorer',
    code,
    floor: null,
    muted: false,
    send: (message) => link.send(message),
    toggleMute,
  };
  $('continue-game').hidden = true;
  link.on('status', setStatus);
  link.on('open', () => {
    setStatus(`CONECTADO À SALA ${code} — ESPERANDO O ANDAR`);
    link.send({ t: 'hello' });
    // A voz pede o microfone: o clique em CONECTAR já conta como gesto do usuário.
    link.startVoice();
    window.clearInterval(posTimer);
    posTimer = window.setInterval(sendPosition, POS_MS);
  });
  link.on('message', handleMessage);
  link.on('close', () => {
    setStatus('O OPERADOR DESCONECTOU');
    game()?.coopEffect?.('lost');
  });
  link.on('voice', ({ state, reason }) => {
    $('coop-voice').textContent = `VOZ: ${{ on: 'LIGADA', off: 'DESLIGADA', 'no-mic': 'SEM MICROFONE', blocked: 'BLOQUEADA' }[state] || state}${reason ? ` (${reason})` : ''}`;
  });
  link.on('error', (error) => {
    setStatus(`ERRO: ${error}`);
    $('coop-connect').disabled = false;
  });
}

// Mutar o microfone do explorador: tecla V no desktop, pinça no Q-LINK no VR.
function toggleMute() {
  const coop = window.quantumCoop;
  if (!coop?.active || !link) return;
  coop.muted = !coop.muted;
  link.setMuted(coop.muted);
  link.send({ t: 'mute', muted: coop.muted });
  const scene = document.querySelector('a-scene');
  scene?.emit('coop-mute-changed', { muted: coop.muted });
  if (window.quantumPlayer?.active) {
    scene?.emit('interaction-hint', {
      text: coop.muted ? 'MICROFONE MUDO — o operador não ouve você (V ou pinça no Q-LINK desmuta)' : 'MICROFONE ABERTO — o operador ouve você',
    });
  }
  const voice = $('coop-voice');
  if (voice) voice.textContent = coop.muted ? 'VOZ: MICROFONE MUDO' : 'VOZ: MICROFONE ABERTO';
}

// Entrar no jogo: some o botão extra e tira o foco de qualquer campo da tela
// inicial, senão as teclas (WASD, H, X...) iriam para o campo do código.
function enterGame() {
  $('coop-enter').hidden = true;
  document.activeElement?.blur?.();
  $('start-game').click();
}

function bind() {
  $('coop-enter').addEventListener('click', enterGame);
  $('start-game').addEventListener('click', () => {
    $('coop-enter').hidden = true;
    document.activeElement?.blur?.();
  });
  // Teclas de jogo com o menu ainda aberto: avisa que falta entrar.
  document.addEventListener('keydown', (event) => {
    if (!window.quantumCoop?.active || window.quantumCoop.role !== 'explorer' || !window.quantumCoop.floor) return;
    if ($('start-screen').hidden || event.target instanceof HTMLInputElement) return;
    if (!['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyH', 'KeyX'].includes(event.code)) return;
    setStatus('VOCÊ AINDA ESTÁ NO MENU — clique em ENTRAR COMO EXPLORADOR (ou aperte Enter) para começar a andar');
    $('coop-enter').hidden = false;
    $('coop-enter').focus();
  });
  // Enter no campo do código conecta; depois que o andar chegou, Enter entra.
  document.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyV' || event.repeat || !window.quantumCoop?.active) return;
    if (event.target instanceof HTMLInputElement) return;
    // Explorador ou operador: cada um registra o próprio toggleMute.
    window.quantumCoop.toggleMute?.();
  });
  const panel = $('coop-panel');
  $('coop-open').addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) $('coop-code').focus();
  });
  $('coop-connect').addEventListener('click', connect);
  $('coop-code').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    if (window.quantumCoop?.active && window.quantumCoop.floor && link?.connected) enterGame();
    else connect();
  });
  const room = normalizeRoomCode(new URLSearchParams(location.search).get('sala'));
  if (room.length === 4) {
    panel.hidden = false;
    $('coop-code').value = room;
  }
}

bind();
