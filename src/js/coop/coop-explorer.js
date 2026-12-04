// Modo cooperativo, lado do EXPLORADOR (VR ou desktop). Liga a tela inicial ao
// operador: digita o código da sala, conecta, liga a voz e, dentro do jogo,
// manda a posição 10 vezes por segundo e aplica o que o operador decide.
import { createCoopLink, normalizeRoomCode, prepareIceServers, requestMicrophone } from './coop-net.js?v=20261203-relay4';
import { SeamlessLoop } from '../seamless-loop.js?v=20261203-pg2';
import { createAvatar, placeAvatar } from './coop-avatar.js?v=20261204-run1';
import './repellent-spray.js?v=20261204-spray1';
import { STATION_Z, keepStations } from './coop-lobby.js?v=20261202-lobby1';

const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const POS_MS = 100;
const $ = (id) => document.getElementById(id);

let link = null;
let posTimer = null;
let sanity = 100;
let energy = 100;
let operatorAvatar = null;

function scene() {
  return document.querySelector('a-scene');
}

function inVr() {
  return Boolean(scene()?.is('vr-mode'));
}

// ---------- paredes em superposição (o explorador as vê tremeluzindo) ----------
AFRAME.registerComponent('coop-quantum-cells', {
  init() {
    // setCells pode chegar antes do init (mensagem antes de a entidade carregar).
    this.boxes = this.boxes || [];
    this.cells = this.cells || [];
  },
  setCells(cells) {
    this.boxes = this.boxes || [];
    const world = window.quantumWorld;
    this.cells = world ? cells : [];
    while (this.boxes.length < this.cells.length) {
      const box = document.createElement('a-box');
      box.setAttribute('material', 'color: #c45cff; emissive: #8a2be2; emissiveIntensity: 0.6; transparent: true; opacity: 0.3; depthWrite: false');
      this.el.appendChild(box);
      this.boxes.push(box);
    }
    this.boxes.forEach((box, index) => {
      const cell = this.cells[index];
      box.object3D.visible = Boolean(cell);
      if (!cell) return;
      const size = world.cellSize * 0.96;
      box.setAttribute('width', size);
      box.setAttribute('depth', size);
      box.setAttribute('height', 2.6);
      box.object3D.position.set(world.origin + cell.x * world.cellSize, 1.3, world.origin + cell.z * world.cellSize);
    });
  },
  tick(time) {
    this.boxes.forEach((box, index) => {
      if (!box.object3D.visible) return;
      const mesh = box.getObject3D('mesh');
      if (!mesh) return;
      const p = this.cells[index]?.p ?? 0.5;
      // Pisca como se estivesse e não estivesse ali (mais forte = mais chance de parede).
      const flicker = 0.5 + 0.5 * Math.sin(time / 90 + index * 1.7) * Math.sin(time / 37 + index);
      mesh.material.opacity = 0.08 + flicker * 0.35 * (0.4 + p);
    });
  },
});

function quantumLayer() {
  let el = document.getElementById('coop-quantum');
  if (!el) {
    el = document.createElement('a-entity');
    el.id = 'coop-quantum';
    el.setAttribute('coop-quantum-cells', '');
    scene().appendChild(el);
  }
  return el;
}

// Efeitos sonoros do explorador no duo.
const SOUNDS = {
  walls: { src: 'assets/audio/walls-closing.mp3', volume: 0.8, gap: 8000 },
};
const soundAt = {};
function playSound(name) {
  const sound = SOUNDS[name];
  const now = performance.now();
  if (!sound || now - (soundAt[name] || -1e9) < sound.gap) return;
  soundAt[name] = now;
  sound.audio = sound.audio || new Audio(sound.src);
  sound.audio.volume = sound.volume;
  sound.audio.currentTime = 0;
  sound.audio.play().catch(() => {});
}

let quantumCount = 0;
function showQuantum(message) {
  const count = message.kind === 'phase' ? (message.quantum || []).length : 0;
  // Paredes começando a encurralar (nova superposição): som de tensão.
  if (count > 0 && quantumCount === 0 && window.quantumPlayer?.active) playSound('walls');
  quantumCount = count;
  const layer = quantumLayer();
  const apply = () => layer.components['coop-quantum-cells']?.setCells(message.kind === 'phase' ? (message.quantum || []) : []);
  if (layer.components['coop-quantum-cells']) apply();
  else layer.addEventListener('loaded', apply, { once: true });
}

// ---------- lobby do explorador e sala do operador ----------
// O lobby do explorador tem as mesas do Q-LINK e do Visor Zeta.
function tidyLobby() {
  const coop = window.quantumCoop;
  if (!coop?.active || coop.role !== 'explorer' || window.quantumPlayer?.floor !== 0) return;
  const arrival = coop.kind === 'arrival';
  document.querySelectorAll('[terminal-panel]').forEach((el) => {
    const title = el.getAttribute('terminal-panel')?.title || '';
    const keep = !arrival && /ESTAÇÃO 1|ESTAÇÃO 2/.test(title);
    if (/FASE 0|ESTAÇÃO|PAREDE DE TREINO|ENTIDADE|SAÍDA/.test(title) && !keep) el.object3D.visible = false;
  });
  // No duo não há salto de fase: a parede de treino dele sai do lobby.
  document.querySelectorAll('[training-wall]').forEach((el) => {
    // Na sala do operador (chegada) somem as duas, como no lobby dele.
    if (arrival || /salto de fase/i.test(el.getAttribute('training-wall')?.floorText || '')) el.parentNode?.removeChild(el);
  });
  // Sem mesas vazias: no lobby do explorador fica só a do visor; na sala do
  // operador, só a do QPS (como no lobby dele).
  // Na sala do operador fica a mesma mesa que no lobby dele (a do Q-LINK, com o QPS).
  keepStations(arrival ? [STATION_Z.qlink] : [STATION_Z.qlink, STATION_Z.visor]);
  const gone = arrival ? '[data-item="qlink"], [data-item="qps"], [data-item="visor"]' : '[data-item="qps"]';
  document.querySelectorAll(gone).forEach((el) => el.remove());
}

// Sala do operador: o explorador vê o mesmo lobby que ele (telão, totem,
// microfone, a porta de ferro e o corredor), sem usar o que é do operador.
let finaleWarm = false;
function updateOperatorRoom() {
  const coop = window.quantumCoop;
  // Só no navegador do explorador (no do operador essas peças são dele).
  if (!coop?.active || coop.role !== 'explorer') return;
  const inRoom = Boolean(coop.kind === 'arrival' && window.quantumPlayer?.floor === 0);
  // Na última fase, já baixa os partygoers do final (o modelo é grande): ao
  // chegar ao corredor do operador eles aparecem na hora.
  if (!finaleWarm && coop.kind === 'phase' && coop.phase >= (coop.floor?.phases ?? 5)) {
    finaleWarm = true;
    fetch('assets/models/partygoer.glb').catch(() => {});
  }
  ['operator-lobby', 'operator-corridor', 'repellent-spray'].forEach((id) => {
    const el = $(id);
    if (inRoom && !el) {
      const entity = document.createElement('a-entity');
      entity.id = id;
      entity.setAttribute(id, id === 'repellent-spray' ? '' : 'guest: true');
      scene().appendChild(entity);
    } else if (!inRoom && el) {
      el.parentNode.removeChild(el);
    }
  });
}

function updateOperatorAvatar(pose) {
  const coop = window.quantumCoop;
  if (!operatorAvatar) {
    operatorAvatar = createAvatar();
    scene().appendChild(operatorAvatar);
  }
  const show = coop?.kind === 'arrival' && window.quantumPlayer?.floor === 0;
  operatorAvatar.object3D.visible = Boolean(show && pose);
  if (show && pose) placeAvatar(operatorAvatar, window.quantumWorld, pose);
}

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
    active: Boolean(window.quantumPlayer?.active) && window.quantumCoop?.phase != null,
    floor: window.quantumPlayer?.floor ?? 0,
    phase: window.quantumCoop?.phase,
    sanity,
    energy: Math.round(energy),
    vr: inVr(),
    ghost,
  });
}

function handleMessage(message) {
  if (!message || typeof message !== 'object') return;
  switch (message.t) {
    case 'floor':
      window.quantumCoop.floor = message;
      showQuantum(message);
      if (game()?.started()) game().enterCoopFloor(message);
      if (!game()?.started()) {
        setStatus(`CONECTADO À SALA ${link.code}${link.relay ? " (PELO SERVIDOR)" : ""} — ANDAR ${String(message.floor).padStart(2, '0')} PRONTO. DESKTOP: CLIQUE EM ENTRAR (OU APERTE ENTER) E ANDE COM WASD E O MOUSE. VR: APONTE PARA ENTRAR NO MENU DO HEADSET`);
        $('coop-enter').hidden = false;
        $('coop-enter').focus();
      }
      $('start-game').textContent = 'ENTRAR COMO EXPLORADOR';
      break;
    case 'world':
      window.quantumCoop.floor = { ...window.quantumCoop.floor, ...message, t: 'floor' };
      game()?.applyCoopWorld(message);
      showQuantum(message);
      (message.fx || []).forEach((kind) => game()?.coopEffect(kind));
      break;
    case 'door':
      if (window.quantumCoop.floor) window.quantumCoop.floor = { ...window.quantumCoop.floor, door: message.index, doorBits: message.bits };
      game()?.coopDoorMeasured(message);
      break;
    case 'fx':
      if (message.kind === 'trapped') playSound('walls');
      game()?.coopEffect(message.kind);
      break;
    case 'op':
      updateOperatorAvatar(message);
      break;
    case 'power': {
      // Porta/luz do corredor do operador: gastam a energia do seu visor.
      const before = window.quantumCoop.operatorPower;
      const power = { door: Boolean(message.door), light: Boolean(message.light) };
      window.quantumCoop.operatorPower = power;
      const started = (power.door || power.light) && !(before?.door || before?.light);
      if (started && window.quantumPlayer?.active) {
        document.querySelector('a-scene')?.emit('interaction-hint', { text: 'O OPERADOR ESTÁ USANDO ENERGIA — A porta e a luz dele gastam a energia do seu visor.' });
      }
      break;
    }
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
  const [stream] = await Promise.all([requestMicrophone(), prepareIceServers()]);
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
    setStatus(`CONECTADO À SALA ${code}${link.relay ? ' (PELO SERVIDOR)' : ''} — ESPERANDO O ANDAR`);
    window.quantumCoop.relay = Boolean(link.relay);
    link.send({ t: 'hello', vr: inVr() });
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
// Som ambiente das backrooms, só para o explorador, enquanto ele está jogando.
// (O clique em CONECTAR já liberou o áudio da página.)
let ambience = null;
function updateAmbience() {
  const coop = window.quantumCoop;
  const playing = Boolean(coop?.active && coop.role === 'explorer' && window.quantumPlayer?.active);
  if (playing && !ambience) {
    ambience = new SeamlessLoop('assets/audio/explorer-ambience.mp3', 0.45);
  }
  if (!ambience) return;
  if (playing && ambience.paused) ambience.play().catch(() => {});
  else if (!playing && !ambience.paused) ambience.pause();
}

function enterGame() {
  $('coop-enter').hidden = true;
  document.activeElement?.blur?.();
  $('start-game').click();
}

function bind() {
  scene()?.addEventListener('survival-updated', ({ detail }) => {
    if (!Number.isFinite(detail?.sanity)) return;
    sanity = detail.sanity;
    if (Number.isFinite(detail.energy)) energy = detail.energy;
    if (window.quantumCoop?.role === 'explorer') window.quantumCoop.energy = energy;
  });
  scene()?.addEventListener('maze-world-updated', () => window.setTimeout(() => { updateOperatorRoom(); tidyLobby(); }, 0));
  window.setInterval(() => { updateOperatorRoom(); tidyLobby(); }, 1000);
  window.setInterval(updateAmbience, 500);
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
