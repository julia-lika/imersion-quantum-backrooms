import {
  LOBBY_FLOOR,
  advanceFloor,
  createGameState,
  loadGameState,
  markAgentFound,
  markStairsReached,
  recordMeasurement,
  saveGameState,
} from './game-state.js?v=20261201-abyss1';
import {
  advanceQuantumStream,
  collapseQuantumState,
  createPhaseZeroState,
} from './phase-zero-state.js';
import {
  SURVIVAL,
  attemptPhaseShift,
  createSurvivalState,
  drinkAlmondWater,
  tickSurvival,
  toggleVisor as toggleVisorState,
} from './survival-state.js?v=20261127-campaign1';
import { SeamlessLoop } from './seamless-loop.js?v=20261203-loop1';
import { startPosition } from './maze-physics.js?v=20261201-poolmap1';
import {
  AGENT_MESSAGE,
  CAMPAIGN,
  difficulty,
  isFinalFloor,
  isHardFloor,
} from './campaign.js?v=20261127-2';
import { mapTheme, normalizeMapId, themeForFloor } from './map-themes.js?v=20261201-poolmap1';

const initialBits = '010110101100';
const GEAR_STORAGE_KEY = 'quantum-backrooms-gear-v1';
// Missão lida no computador do lobby (a porta do lobby só abre depois disso).
const MISSION_STORAGE_KEY = 'quantum-backrooms-mission-v1';
// Mapa escolhido na tela inicial para o próximo jogo novo do modo solo.
const MAP_STORAGE_KEY = 'quantum-backrooms-map-v1';
let selectedMap = (() => {
  try {
    return normalizeMapId(localStorage.getItem(MAP_STORAGE_KEY));
  } catch {
    return normalizeMapId(null);
  }
})();
const GEAR_LABELS = { qlink: 'Q-LINK (relógio)', visor: 'VISOR ZETA (óculos)', qps: 'QPS (chip)' };
// Raio de medição contínua do QPS, em células (~4,2 m). Sem QPS, só o que o
// jogador vê de perto define a porta.
const QPS_RADIUS_CELLS = 4;
const BARE_RADIUS_CELLS = 2;
const savedGame = (() => {
  try {
    return loadGameState();
  } catch {
    return null;
  }
})();
// O jogo começa no lobby de treinamento (fase 0). Um save de andar 1+ só é
// retomado pelo botão CONTINUAR da tela inicial.
const game = { current: savedGame || createGameState(initialBits, LOBBY_FLOOR) };
const resumableFloor = savedGame && savedGame.floor !== LOBBY_FLOOR ? savedGame.floor : null;
const state = {
  current: createPhaseState(game.current.currentBitstring),
};
const elements = {};
let started = false;
let playedThisSession = false;
let lastVisorToggle = 0;
let paused = false;
let transitioning = false;
let survival = createSurvivalState();
let lastSave = 0;
let lastWristUpdate = 0;

const START_POSITION = startPosition();
// Modo cooperativo (js/coop/coop-explorer.js): este navegador é o EXPLORADOR.
// O operador, no desktop, é dono do andar; aqui só roda o corpo do jogador.
const coop = () => (window.quantumCoop?.active && window.quantumCoop.role === 'explorer' ? window.quantumCoop : null);
// No duo, o OPERADOR fica no lobby (js/coop/operator-lobby.js): joga o lobby
// normal, mas não desce de andar e não mexe no save do solo.
const operatorMode = () => Boolean(window.quantumCoop?.active && window.quantumCoop.role === 'operator');
let coopRequest = false;
let coopBlocks = 0;
// Duo: sanidade perdida por segundo dentro de uma jaula da IA.
const COOP_CAGE_DRAIN = 1.6;
const SURVIVAL_TICK_MS = 100;
// Névoa escura de base (o index.html define a cor); sobe com a loucura.
const FOG_BASE_DENSITY = 0.085;
const FOG_ENRAGED_COLOR = '#2a0204';
// Monstro da água das Poolrooms: raio (m) e queda de sanidade por segundo.
const WATER_MONSTER = { radius: 2.7, drainPerSecond: 9 };
let monsterWarned = false;

// Estado compartilhado com os componentes A-Frame (fantasma, paredes superpostas).
window.quantumPlayer = {
  active: false,
  // Equipamentos pegos nas estações do lobby (salvos entre sessões).
  gear: (() => {
    try {
      const saved = JSON.parse(localStorage.getItem(GEAR_STORAGE_KEY) || '{}');
      return { qlink: Boolean(saved.qlink), visor: Boolean(saved.visor), qps: Boolean(saved.qps) };
    } catch {
      return { qlink: false, visor: false, qps: false };
    }
  })(),
  hasQps: false,
  missionRead: (() => {
    try {
      return localStorage.getItem(MISSION_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  })(),
  qpsRadius: QPS_RADIUS_CELLS,
  // Visual do andar atual (map-theme): o lobby e o duo são sempre Backrooms.
  mapTheme: 'backrooms',
  visor: false,
  eyesCovered: false,
  ghost: { distance: Infinity, inView: false, hunting: false },
};

function createPhaseState(bitstring) {
  return {
    ...createPhaseZeroState(`${bitstring}${bitstring}`),
    floor: game.current.floor,
    sanity: game.current.sanity,
    qps: game.current.qps || 0,
  };
}

function cacheElements() {
  [
    'phase-telemetry',
    'phase-door',
    'phase-shifts',
    'circuit-canvas',
    'hud-floor',
    'hud-bits',
    'hud-origin',
    'quantum-map',
    'desktop-hint',
    'player',
    'backrooms-scene',
  ].forEach((id) => {
    elements[id] = document.getElementById(id);
  });
}

function formatBits(bitstring) {
  return bitstring.match(/.{1,6}/g)?.join(' ') || bitstring;
}

function localBitstring() {
  const sample = window.sampleQuantumBitstring?.() || initialBits;
  return `${sample}${sample}`;
}

function persistProgress() {
  // O cooperativo não mexe no save do jogo solo.
  if (coop() || operatorMode()) return;
  try {
    saveGameState(game.current);
  } catch {
    // Storage can be unavailable in private browsing; the session still runs.
  }
}

window.quantumPlayer.hasQps = window.quantumPlayer.gear.qps;

function setGear(gear) {
  window.quantumPlayer.gear = { ...gear };
  window.quantumPlayer.hasQps = Boolean(gear.qps);
  if (coop() || operatorMode()) return;
  try {
    localStorage.setItem(GEAR_STORAGE_KEY, JSON.stringify(window.quantumPlayer.gear));
  } catch {
    // Sem armazenamento: vale só para esta sessão.
  }
}

function missingGear() {
  return Object.keys(GEAR_LABELS).filter((key) => !window.quantumPlayer.gear[key]);
}

function setMissionRead(read) {
  window.quantumPlayer.missionRead = read;
  if (coop() || operatorMode()) return;
  try {
    localStorage.setItem(MISSION_STORAGE_KEY, read ? '1' : '0');
  } catch {
    // Sem armazenamento: vale só para esta sessão.
  }
}

// O que ainda falta para a porta do lobby abrir: os 3 instrumentos e a missão.
function lobbyMissing() {
  const missing = missingGear().map((key) => GEAR_LABELS[key]);
  if (!window.quantumPlayer.missionRead) missing.push('LER A MISSÃO no computador da mesa');
  return missing;
}

// Medição contínua: quando a porta do andar entra no raio do QPS, o estado
// do andar é medido e a porta se define (aparece). Antes disso ela está em
// superposição entre algumas posições possíveis (doorCandidates): basta uma
// delas entrar no raio para o QPS medir, e a medição sorteia onde a porta fica.
let doorMeasuring = false;
let doorCache = { bits: null, candidates: [] };
function doorCandidates() {
  if (doorCache.bits !== game.current.currentBitstring && typeof window.generateQuantumMap === 'function') {
    doorCache = { bits: game.current.currentBitstring, candidates: window.generateQuantumMap(game.current.currentBitstring).doorCandidates || [] };
  }
  return doorCache.candidates;
}
function checkDoorMeasurement() {
  // No cooperativo quem mede a porta é o operador (host).
  if (coop()) return;
  if (game.current.floor === LOBBY_FLOOR || game.current.measured || doorMeasuring) return;
  const world = window.quantumWorld;
  const head = document.getElementById('player-head')?.object3D.position;
  if (!world || !head || typeof window.generateQuantumMap !== 'function') return;
  const x = (head.x - world.origin) / world.cellSize;
  const z = (head.z - world.origin) / world.cellSize;
  const radius = window.quantumPlayer.hasQps ? QPS_RADIUS_CELLS : BARE_RADIUS_CELLS;
  if (!doorCandidates().some((door) => Math.hypot(x - door.x, z - door.z) <= radius)) return;
  doorMeasuring = true;
  elements['backrooms-scene'].emit('door-measured');
}

// Único texto fixo do canto inferior (no lobby). As outras dicas somem em 20 s
// e, no lobby, este texto volta no lugar delas.
const SOLO_LOBBY_HINT = 'LOBBY DE TREINAMENTO — pegue os 3 instrumentos nas estações (Q-LINK, Visor Zeta e QPS) e leia a missão no computador da mesa';
const OPERATOR_HINT = 'OPERADOR — tutorial: pegue o QPS na mesa da parede esquerda (perto do computador) e conecte no COMPUTADOR do balcão para ligar o mapa do explorador no telão. A VARREDURA fica no fundo do salão: corra até lá e aperte (E, clique ou encoste a mão no VR). O microfone liga e desliga no botão ao lado do telão (ou V)';
const DUO_LOBBY_HINT = 'SEU LOBBY — há uma transmissão do operador e um arquivo no computador da mesa. Pegue o Visor Zeta e siga pela porta: são 5 fases até a sala dele, e o REPELENTE DE SORRISOS está na última';
const DUO_ARRIVAL_HINT = 'SALA DO OPERADOR — você chegou com o repelente e os partygoers fugiram. Procure o operador aqui no lobby';
const lobbyHint = () => {
  if (operatorMode()) return OPERATOR_HINT;
  if (coop()) return coop().kind === 'arrival' ? DUO_ARRIVAL_HINT : DUO_LOBBY_HINT;
  return SOLO_LOBBY_HINT;
};

function setHint(message, persistent = false) {
  // Objeto (não string): o texto pode conter ";" sem quebrar o atributo.
  elements['desktop-hint'].setAttribute('canvas-text', {
    value: message, align: 'center', color: '#39ff88', width: 1.1, style: 'terminal',
  });
  // Mesmo texto repetido não dispara componentchanged: reinicia os 20 s aqui.
  elements['desktop-hint'].components['auto-hide']?.restart(persistent);
}

function flash(className, duration = 420) {
  document.body.classList.add(className);
  window.setTimeout(() => document.body.classList.remove(className), duration);
}

function setSanity(value) {
  const sanity = Math.max(0, Math.min(100, value));
  state.current = { ...state.current, sanity };
  game.current = { ...game.current, sanity };
}

function isActive() {
  return started && !paused && !transitioning;
}

function objectiveText() {
  if (coop()) {
    if (transitioning) return 'AGUARDANDO O OPERADOR';
    return 'OUÇA O OPERADOR: ELE VÊ A PORTA E A IA';
  }
  if (game.current.floor === LOBBY_FLOOR) {
    return missingGear().length ? 'PEGUE O EQUIPAMENTO NAS 3 ESTAÇÕES' : `TUTORIAL: A PORTA LEVA AO ANDAR 01 ${selectedMapText()}`;
  }
  if (game.current.floor === CAMPAIGN.agentFloor && !game.current.agentFound) {
    return 'ACHE A AGENTE DESAPARECIDA: A PORTA SÓ ABRE DEPOIS';
  }
  if (soloCampaign() && isFinalFloor(game.current.floor)) {
    return game.current.measured ? 'ÚLTIMO ANDAR: CORRA ATÉ A SAÍDA' : 'ÚLTIMO ANDAR: O QPS ESTÁ ACHANDO A SAÍDA';
  }
  if (isEnraged()) {
    return game.current.measured ? 'CORRA ATÉ A PORTA' : 'CORRA: ACHE A PORTA ANTES DELA';
  }
  return game.current.measured ? 'DESÇA: A PORTA FOI MEDIDA' : 'ACHE A PORTA: O QPS MEDE AO REDOR';
}

// ---------- Campanha solo (campaign.js) ----------
// Andares 1-5 normais; no 5 está a agente morta. Achar o corpo deixa a entidade
// furiosa: sanidade cai mais rápido, ela anda mais rápido e a tela fica
// avermelhada até o andar 10. Passar a porta do 10 = escapar.
// O duo não entra na campanha (o operador é dono do andar).
function soloCampaign() {
  return !coop() && !operatorMode();
}

function isEnraged() {
  return Boolean(window.quantumPlayer.difficulty?.enraged);
}

function syncCampaign() {
  const solo = soloCampaign();
  const floor = game.current.floor;
  const pace = difficulty(solo ? floor : 0, solo && game.current.agentFound);
  window.quantumPlayer.difficulty = pace;
  window.quantumPlayer.agent = {
    show: solo && floor === CAMPAIGN.agentFloor,
    found: Boolean(game.current.agentFound),
  };
  document.body.classList.toggle('enraged', pace.enraged);
  // A porta do último andar vira a SAÍDA (placa e luz branca, quantum-map.js).
  window.quantumPlayer.finalExit = solo && isFinalFloor(floor);
}

// "DAS BACKROOMS" / "DAS POOLROOMS": para onde a porta do lobby leva.
function selectedMapText() {
  return `DAS ${mapLabel()}`;
}

function floorLabel(floor = game.current.floor) {
  return `ANDAR ${String(floor).padStart(2, '0')}`;
}

// Frase grande no meio da visão (texto 3D preso à câmera: aparece no desktop e no VR).
let scareTimer = 0;
function showScare(message, { color = '#ff3b30', duration = 7000, credits = false } = {}) {
  window.clearTimeout(scareTimer);
  // Desktop: texto em HTML por cima de tudo (os painéis cobririam o texto 3D).
  if (!elements['backrooms-scene'].is('vr-mode')) {
    const overlay = document.getElementById('scare-overlay');
    if (!overlay) return;
    overlay.textContent = message;
    overlay.style.color = color;
    overlay.classList.toggle('credits', credits);
    overlay.classList.add('visible');
    scareTimer = window.setTimeout(() => overlay.classList.remove('visible'), duration);
    return;
  }
  const el = document.getElementById('scare-text');
  if (!el) return;
  el.setAttribute('canvas-text', { value: message, align: 'center', color, width: credits ? 1.2 : 1.05, style: credits ? 'sans' : 'horror' });
  el.object3D.visible = true;
  // Por cima do véu dos clarões do VR (vr-effects usa 1000).
  const mesh = el.getObject3D('canvas-text');
  if (mesh) mesh.renderOrder = 1001;
  el.setAttribute('animation__pulse', 'property: scale; from: 1 1 1; to: 1.04 1.04 1; dir: alternate; loop: true; dur: 380; easing: easeInOutSine');
  scareTimer = window.setTimeout(() => {
    el.object3D.visible = false;
    el.removeAttribute('animation__pulse');
  }, duration);
}

function enterFloorHint() {
  const floor = game.current.floor;
  if (soloCampaign() && floor === CAMPAIGN.agentFloor && !game.current.agentFound) {
    return `${floorLabel()} — o Q-LINK capta um sinal fraco: é a agente que desceu antes de você e nunca voltou. Ache a agente: a porta deste andar não abre sem ela`;
  }
  if (soloCampaign() && isFinalFloor(floor)) {
    return `${floorLabel()} — O ÚLTIMO. A saída está neste andar: o QPS já está medindo onde ela fica. Siga a seta e a luz branca`;
  }
  if (soloCampaign() && isHardFloor(floor)) {
    return `${floorLabel()} de ${CAMPAIGN.finalFloor} — ela está furiosa e mais rápida, e a sua sanidade escorre. Ache a porta e não pare`;
  }
  return `${floorLabel()} — a porta está em superposição entre algumas posições (amarelo tracejado no mapa); o QPS mede quando uma delas entra no raio`;
}

function onAgentFound() {
  if (!soloCampaign() || game.current.agentFound || game.current.floor !== CAMPAIGN.agentFloor) return;
  game.current = markAgentFound(game.current);
  syncCampaign();
  syncAtmosphere();
  persistProgress();
  const scene = elements['backrooms-scene'];
  flash('agent-found', 2600);
  scene.emit('screen-effect', { type: 'flash', color: '#c4001a', duration: 2600, peak: 0.85 });
  scene.emit('entity-enraged');
  showScare(AGENT_MESSAGE);
  setHint(game.current.measured
    ? 'CORRA — volte para a porta amarela (mapa: M ou pulso direito)'
    : 'CORRA — ache a porta: o QPS mede quando ela entra no raio', true);
  window.setTimeout(() => {
    if (isEnraged()) setHint(`CORRA — ela está atrás de você. Depois desta porta ainda faltam ${CAMPAIGN.finalFloor - CAMPAIGN.agentFloor} andares`);
  }, 7500);
  renderTelemetry();
}

// Último andar: a SAÍDA não fica em superposição. O QPS mede a porta assim
// que o andar abre, para ela aparecer (com placa e luz branca) e a seta
// apontar para ela desde o começo.
function revealFinalExit() {
  if (!soloCampaign() || !isFinalFloor(game.current.floor) || game.current.measured) return;
  window.setTimeout(() => {
    if (!isFinalFloor(game.current.floor) || game.current.measured || doorMeasuring) return;
    doorMeasuring = true;
    elements['backrooms-scene'].emit('door-measured');
  }, 700);
}

// Final do modo história: a porta do andar 10 leva para fora. Cena em
// etapas (frases e créditos) e depois o lobby, para um jogo novo.
const ENDING_STEPS = [
  { text: 'A PORTA SE ABRE.\nDO OUTRO LADO, LUZ DE VERDADE.', color: '#fff4d6', ms: 4000 },
  { text: 'VOCÊ ESCAPOU DAS BACKROOMS.', color: '#fff4d6', ms: 4000 },
  { text: 'A AGENTE NÃO TEVE A MESMA SORTE.\nELA AINDA ESTÁ LÁ EMBAIXO.\nE A ENTIDADE AGORA SABE O SEU NOME.', color: '#ff5a4f', ms: 5500 },
  {
    text: 'QUANTUM BACKROOMS\num jogo de Júlia Lika Ishikawa\n\nos andares nasceram de medições reais do ibm_fez\nmodelos 3D: OHR3D, peter.griffin, CrZ, PSX Liminal Kit, Oxygen\ntexturas: Yasu // sons: godbi_3, arcaneaxolotl, moodmode\n\nobrigada por jogar',
    color: '#f4dda1',
    ms: 7500,
    credits: true,
  },
];

// Música do final (toca do clarão até a volta ao lobby, e some devagar).
let endingMusic = null;
function playEndingMusic(totalMs) {
  endingMusic = endingMusic || new Audio('assets/audio/solo-ending.mp3');
  endingMusic.currentTime = 0;
  endingMusic.volume = 0.85;
  endingMusic.play().catch(() => {});
  window.setTimeout(() => {
    const fade = window.setInterval(() => {
      endingMusic.volume = Math.max(0, endingMusic.volume - 0.05);
      if (endingMusic.volume <= 0) {
        window.clearInterval(fade);
        endingMusic.pause();
      }
    }, 150);
  }, totalMs);
}

function escapeBackrooms() {
  transitioning = true;
  window.quantumPlayer.active = false;
  game.current = markStairsReached(game.current);
  persistProgress();
  const scene = elements['backrooms-scene'];
  const total = ENDING_STEPS.reduce((sum, step) => sum + step.ms, 0);
  setHint('A ÚLTIMA PORTA SE ABRE', true);
  playEndingMusic(total + 1500);
  elements['desktop-hint'].object3D.visible = false;
  document.body.classList.add('ending');
  // Clarão branco e depois tudo escurece: as frases ficam sozinhas na tela.
  scene.emit('screen-effect', { type: 'flash', color: '#ffffff', duration: 1800, peak: 1 });
  window.setTimeout(() => scene.emit('screen-effect', { type: 'fade', color: '#000000', duration: (total - 1200) * 1.3 }), 1200);

  let elapsed = 0;
  ENDING_STEPS.forEach((step) => {
    window.setTimeout(() => showScare(step.text, { color: step.color, duration: step.ms - 300, credits: step.credits }), elapsed);
    elapsed += step.ms;
  });

  window.setTimeout(() => {
    game.current = createGameState(initialBits, LOBBY_FLOOR);
    state.current = createPhaseState(initialBits);
    setVisor(createSurvivalState());
    resetPlayerPosition();
    syncMap();
    syncAtmosphere();
    persistProgress();
    document.body.classList.remove('ending');
    elements['desktop-hint'].object3D.visible = true;
    setHint('DE VOLTA AO LOBBY — você sobreviveu aos 10 andares. A porta amarela começa tudo de novo');
    transitioning = false;
    window.quantumPlayer.active = isActive();
    renderTelemetry();
    scene.emit('lobby-entered');
  }, total + 1500);
}


// Sanidade baixa engrossa a névoa e escurece o andar.
function syncAtmosphere() {
  const madness = 1 - game.current.sanity / 100;
  // Perto da entidade a névoa engrossa: em VR é o substituto do blur (CSS não aparece).
  const contact = window.quantumPlayer?.effects?.contact ?? 0;
  const fog = { density: FOG_BASE_DENSITY + madness * 0.08 + contact * 0.12 };
  // Entidade furiosa: a névoa fica cor de sangue (no desktop e no VR).
  fog.color = isEnraged() ? FOG_ENRAGED_COLOR : mapTheme(currentTheme()).fogColor;
  elements['backrooms-scene'].setAttribute('fog', fog);
}

// Backrooms ou Poolrooms: só o modo solo fora do lobby usa o mapa escolhido.
function currentTheme() {
  return themeForFloor({ map: game.current.map, floor: game.current.floor, solo: soloCampaign() });
}

function mapLabel(map = game.current.map) {
  return mapTheme(map).label;
}

function syncMap() {
  if (window.quantumPlayer.floor !== game.current.floor) monsterWarned = false;
  window.quantumPlayer.floor = game.current.floor;
  syncCampaign();
  const floor = game.current.floors[game.current.floor];
  const theme = currentTheme();
  // Antes do quantum-map: os objetos espalhados conferem o mapa ao redesenhar.
  elements['backrooms-scene'].setAttribute('map-theme', 'name', theme);
  elements['quantum-map'].setAttribute('quantum-map', {
    theme,
    bitstring: game.current.currentBitstring,
    stairsVisible: Boolean(floor?.stairs?.visible),
    door: floor?.stairs ? doorCandidates().findIndex((door) => door.x === floor.stairs.x && door.z === floor.stairs.z) : -1,
    floor: game.current.floor,
  });
  elements['backrooms-scene'].setAttribute('data-floor', game.current.floor);
}

// Painéis do desktop: a string medida do andar, de onde ela veio e o circuito
// que a produziu. O resto (sanidade, energia, objetivo) fica no Q-LINK.
function floorOrigin() {
  if (game.current.floor === LOBBY_FLOOR) return 'ORIGEM: STRING FIXA DE TREINO (LOBBY)';
  if (new URLSearchParams(location.search).has('live')) return 'ORIGEM: API QUÂNTICA (?live)';
  const bank = window.quantumBank?.data;
  if (!bank) return 'ORIGEM: SORTEIO CLÁSSICO (BANCO INDISPONÍVEL)';
  const entry = window.quantumBank.pickEntry(bank, game.current.floor);
  const where = window.quantumBank.describeOrigin(entry);
  return `ORIGEM: ${where} // ${entry.shots} SHOTS GRAVADOS`;
}

// Desenho do circuito real (backend/quantum_circuit.py), em miniatura:
// RY em todos, CX em fila, RY, CZ em anel, RY e medição.
let circuitDrawn = false;
function drawCircuit() {
  const canvas = elements['circuit-canvas'];
  if (!canvas || circuitDrawn) return;
  circuitDrawn = true;
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const qubits = 12;
  const top = 12;
  const gap = (height - top * 2) / (qubits - 1);
  const y = (q) => top + q * gap;
  ctx.clearRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(216, 188, 117, 0.45)';
  ctx.lineWidth = 1.5;
  for (let q = 0; q < qubits; q += 1) {
    ctx.beginPath();
    ctx.moveTo(28, y(q));
    ctx.lineTo(width - 10, y(q));
    ctx.stroke();
  }
  ctx.fillStyle = '#a99a6c';
  ctx.font = '12px "Courier New", monospace';
  ctx.textBaseline = 'middle';
  for (let q = 0; q < qubits; q += 1) ctx.fillText(`q${q}`, 0, y(q));
  const box = (x, q, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x - 9, y(q) - 7, 18, 14);
  };
  const dot = (x, q, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y(q), 3.2, 0, Math.PI * 2);
    ctx.fill();
  };
  const link = (x, a, b, color) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y(a));
    ctx.lineTo(x, y(b));
    ctx.stroke();
  };
  const ry = '#e3cc4b';
  const cx = '#44ffcc';
  const cz = '#c45cff';
  for (let q = 0; q < qubits; q += 1) box(52, q, ry);
  // CX em fila (escada): q -> q+1.
  for (let q = 0; q < qubits - 1; q += 1) {
    const x = 80 + q * 16;
    link(x, q, q + 1, cx);
    dot(x, q, cx);
    ctx.strokeStyle = cx;
    ctx.beginPath();
    ctx.arc(x, y(q + 1), 5, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (let q = 0; q < qubits; q += 1) box(272, q, ry);
  // CZ em anel: q com q+1, e o último com o primeiro.
  for (let q = 0; q < qubits; q += 1) {
    const x = 300 + q * 14;
    const other = (q + 1) % qubits;
    link(x, q, other, cz);
    dot(x, q, cz);
    dot(x, other, cz);
  }
  for (let q = 0; q < qubits; q += 1) box(486, q, ry);
  for (let q = 0; q < qubits; q += 1) {
    ctx.strokeStyle = '#f4dda1';
    ctx.strokeRect(514 - 9, y(q) - 7, 18, 14);
    ctx.beginPath();
    ctx.arc(514, y(q) + 4, 6, Math.PI, 0);
    ctx.stroke();
  }
}

function renderTelemetry() {
  const lobby = game.current.floor === LOBBY_FLOOR;
  elements['hud-floor'].textContent = lobby
    ? 'QUANTUM BACKROOMS // LOBBY'
    : `QUANTUM BACKROOMS // ${currentTheme() === 'poolrooms' ? 'POOLROOMS // ' : ''}ANDAR ${String(game.current.floor).padStart(2, '0')}${soloCampaign() && isFinalFloor(game.current.floor) ? ' // ÚLTIMO — A SAÍDA' : ''}`;
  elements['hud-bits'].textContent = formatBits(game.current.currentBitstring);
  elements['hud-origin'].textContent = floorOrigin();
  drawCircuit();
  const positions = doorCandidates().length;
  elements['phase-door'].textContent = lobby
    ? 'PORTA: FIXA (LOBBY DE TREINO)'
    : (game.current.measured
      ? `PORTA: MEDIDA // ${window.quantumMeasureStats?.door ? `POSIÇÃO ${window.quantumMeasureStats.door}` : 'DEFINIDA'}`
      : `PORTA: EM SUPERPOSIÇÃO ENTRE ${positions} POSIÇÕES`);
  const shifts = window.quantumDecoherence?.stats().shifts ?? 0;
  elements['phase-shifts'].textContent = lobby
    ? 'TRECHOS QUE EVOLUÍRAM: — (O LOBBY NÃO MUDA)'
    : `TRECHOS QUE EVOLUÍRAM: ${shifts}`;
  elements['phase-telemetry'].classList.toggle('zeta-visor', survival.visor);
}

function advanceStream() {
  if (!started || paused || transitioning) return;
  state.current = advanceQuantumStream(state.current, localBitstring());
  renderTelemetry();
}

function setVisor(next) {
  survival = next;
  window.quantumPlayer.visor = survival.visor;
  document.body.classList.toggle('zeta-visor', survival.visor);
}

function toggleVisor() {
  if (!isActive() || operatorMode()) return;
  if (!window.quantumPlayer.gear.visor) {
    setHint(coop()
      ? 'SEM VISOR ZETA — os óculos ficam numa mesa do seu lobby (FASE 0)'
      : 'SEM VISOR ZETA — pegue os óculos na ESTAÇÃO 2 do lobby');
    return;
  }
  // A pinça do rastreamento de mãos pode tremer (solta e fecha de novo em poucos
  // quadros); sem esse intervalo o visor liga e desliga no mesmo gesto.
  const now = performance.now();
  if (now - lastVisorToggle < 500) return;
  lastVisorToggle = now;

  const next = toggleVisorState(survival);
  if (next === survival) {
    setHint('VISOR ZETA SEM ENERGIA — encontre Água de Amêndoa');
    return;
  }

  setVisor(next);
  renderTelemetry();
  setHint(survival.visor
    ? 'VISOR ZETA ATIVO — paredes roxas oscilam; atravesse quando estiverem abertas'
    : 'VISOR ZETA DESLIGADO — mãos nas laterais da cabeça (ou Z) liga de novo');
  coop()?.send({ t: 'visor', on: survival.visor, energy: Math.round(survival.energy) });
}

const NO_PHASE_IN_DUO = 'NO DUO VOCÊ NÃO TEM O SALTO DE FASE — peça uma varredura ao operador ou espere a jaula sumir';

function requestPhaseShift() {
  if (!isActive() || operatorMode()) return;
  if (coop()) {
    setHint(NO_PHASE_IN_DUO);
    return;
  }
  elements['backrooms-scene'].emit('phase-shift-request', { source: 'keyboard' });
}

function resolvePhaseShift({ detail }) {
  if (!isActive()) return;
  if (coop()) {
    setHint(NO_PHASE_IN_DUO);
    return;
  }

  const attempt = attemptPhaseShift(survival, game.current.sanity);
  if (!attempt.allowed) {
    setHint('SALTO DE FASE INDISPONÍVEL — energia ou sanidade insuficiente');
    return;
  }

  survival = attempt.state;
  setSanity(attempt.sanity);
  flash('phase-shift');
  elements['backrooms-scene'].emit('screen-effect', { type: 'flash', color: '#c9a8ff', duration: 420, peak: 0.5 });
  elements['backrooms-scene'].emit('phase-shift-resolved', {
    success: attempt.success,
    target: detail.target,
  });
  setHint(attempt.success
    ? 'SALTO DE FASE — você atravessou a parede'
    : 'SALTO DE FASE FALHOU — a parede colapsou de volta');
  persistProgress();
  renderTelemetry();
}

function bindControls() {
  document.addEventListener('keydown', (event) => {
    if (event.repeat) return;
    // Duo, operador: as teclas do explorador/single player não fazem nada.
    if (!operatorMode() && event.code === 'KeyZ') toggleVisor();
    if (!operatorMode() && event.code === 'KeyX') requestPhaseShift();
    if (event.code === 'KeyP') {
      paused = !paused;
      window.quantumPlayer.active = isActive();
      renderTelemetry();
    }
  });
}

function transitionToNextFloor() {
  if (operatorMode()) {
    setHint('VOCÊ É O OPERADOR — fique no lobby: quem desce é o explorador');
    window.setTimeout(() => document.querySelector('[floor-transition]')?.components['floor-transition']?.reset(), 2500);
    return;
  }
  // Cooperativo: o operador confere a porta e manda a próxima fase.
  if (coop()) {
    if (coop().kind === 'arrival') {
      setHint('VOCÊ CHEGOU À SALA DO OPERADOR — missão cumprida');
      window.setTimeout(() => document.querySelector('[floor-transition]')?.components['floor-transition']?.reset(), 2500);
      return;
    }
    if (!game.current.measured || coopRequest || transitioning) return;
    // Última fase: sem o repelente de sorrisos a porta não deixa passar.
    if (coop().phase >= (coop().floor?.phases ?? 5) && !window.quantumPlayer.repellent) {
      setHint('A PORTA NÃO ABRE — sem o REPELENTE DE SORRISOS você não passa. A lata de spray está em algum lugar desta fase');
      window.setTimeout(() => document.querySelector('[floor-transition]')?.components['floor-transition']?.reset(), 2500);
      return;
    }
    coopRequest = true;
    coop().send({ t: 'stairs' });
    setHint('NA PORTA — passando para a próxima fase');
    window.setTimeout(() => {
      coopRequest = false;
      document.querySelector('[floor-transition]')?.components['floor-transition']?.reset();
    }, 2500);
    return;
  }
  // No lobby a porta já está aberta; nos andares, só depois de medir o QPS.
  if (transitioning || (!game.current.measured && game.current.floor !== LOBBY_FLOOR)) return;
  if (game.current.floor === LOBBY_FLOOR && lobbyMissing().length) {
    setHint(`PORTA BLOQUEADA — falta: ${lobbyMissing().join(', ')}`);
    window.setTimeout(() => document.querySelector('[floor-transition]')?.components['floor-transition']?.reset(), 2500);
    return;
  }

  if (game.current.floor === CAMPAIGN.agentFloor && !game.current.agentFound) {
    setHint('A PORTA NÃO ABRE — alguma coisa neste andar não deixa você sair. A agente desaparecida está por aqui: ache o corpo');
    window.setTimeout(() => document.querySelector('[floor-transition]')?.components['floor-transition']?.reset(), 2500);
    return;
  }
  if (isFinalFloor(game.current.floor)) {
    escapeBackrooms();
    return;
  }

  transitioning = true;
  window.quantumPlayer.active = false;
  game.current = markStairsReached(game.current);
  persistProgress();
  setHint('DESCIDA CONFIRMADA — preparando o próximo andar');
  document.body.classList.add('floor-transition');
  elements['backrooms-scene'].emit('screen-effect', { type: 'fade', color: '#000000', duration: 900 });

  window.setTimeout(() => {
    // O andar novo nasce de uma medição tirada do banco gravado.
    const nextBits = window.drawFloorBitstring?.(game.current.floor + 1) || initialBits;
    game.current = advanceFloor(game.current, nextBits);
    state.current = createPhaseState(nextBits);
    resetPlayerPosition();
    syncMap();
    persistProgress();
    document.body.classList.remove('floor-transition');
    syncAtmosphere();
    setHint(enterFloorHint());
    transitioning = false;
    revealFinalExit();
    window.quantumPlayer.active = isActive();
    renderTelemetry();
  }, 900);
}

function resetPlayerPosition() {
  elements['backrooms-scene'].emit('player-teleport', START_POSITION);
}

// Sanidade zerada: o jogador se perde e recomeça do andar 1.
// Jumpscare do smiler ao zerar a sanidade: o mesmo no solo e no duo.
const SANITY_SOUND = 'assets/audio/sanity-jumpscare.mp3';
function playSanitySound() {
  if (window.quantumSfx) window.quantumSfx.play(SANITY_SOUND, 1);
  else {
    const sound = new Audio(SANITY_SOUND);
    sound.play().catch(() => {});
  }
}

function loseSanity() {
  if (transitioning) return;
  if (coop()) {
    // O operador recomeça o andar 1 e manda de volta (enterCoopFloor).
    if (coopRequest) return;
    playSanitySound();
    coopRequest = true;
    coop().send({ t: 'sanity-lost' });
    window.setTimeout(() => { coopRequest = false; }, 4000);
    return;
  }

  playSanitySound();
  transitioning = true;
  window.quantumPlayer.active = false;
  document.body.classList.add('sanity-lost');
  elements['backrooms-scene'].emit('screen-effect', { type: 'fade', color: '#000000', duration: 2400 });

  // Depois de achar a agente, perder a sanidade volta ao primeiro andar difícil.
  const hard = Boolean(game.current.agentFound);
  const restartFloor = hard ? CAMPAIGN.hardRestartFloor : 1;
  window.setTimeout(() => {
    const nextBits = window.drawFloorBitstring?.(restartFloor) || initialBits;
    game.current = hard
      ? markAgentFound(createGameState(nextBits, restartFloor, game.current.map))
      : createGameState(nextBits, 1, game.current.map);
    state.current = createPhaseState(nextBits);
    setVisor(createSurvivalState());
    resetPlayerPosition();
    syncMap();
    syncAtmosphere();
    persistProgress();
    document.body.classList.remove('sanity-lost');
    setHint(hard
      ? `ELA TE ALCANÇOU — você acorda no ${floorLabel()}. Ela ainda está furiosa`
      : 'VOCÊ SE PERDEU — de volta ao ANDAR 01');
    transitioning = false;
    window.quantumPlayer.active = isActive();
    renderTelemetry();
  }, 2400);
}

// Duo: a porta fechada e a luz acesa do corredor do operador gastam a mesma
// reserva de energia do Visor Zeta (o operador manda o que está ligado).
const OPERATOR_DOOR_DRAIN = 3;
const OPERATOR_LIGHT_DRAIN = 2;
function drainOperatorPower(events) {
  const power = coop()?.operatorPower;
  const draw = power ? (power.door ? OPERATOR_DOOR_DRAIN : 0) + (power.light ? OPERATOR_LIGHT_DRAIN : 0) : 0;
  if (draw <= 0) return;
  const dt = SURVIVAL_TICK_MS / 1000;
  // Enquanto o operador puxa energia, a reserva não recarrega.
  const recovered = survival.visor ? 0 : SURVIVAL.energyRecovery * dt;
  const energy = Math.max(0, survival.energy - recovered - draw * dt);
  const visor = survival.visor && energy > 0;
  if (survival.visor && !visor && !events.includes('visor-depleted')) events.push('visor-depleted');
  setVisor({ ...survival, energy, visor });
}

function updateSurvival() {
  if (!isActive()) {
    document.body.classList.remove('ghost-contact');
    window.quantumPlayer.effects = { contact: 0, visor: survival.visor, madness: 0 };
    return;
  }

  checkDoorMeasurement();
  const ghost = window.quantumPlayer.ghost;
  const result = tickSurvival(survival, game.current.sanity, {
    dt: SURVIVAL_TICK_MS / 1000,
    floor: game.current.floor,
    ghostDistance: ghost.distance,
    ghostInView: ghost.inView,
    drainMultiplier: window.quantumPlayer.difficulty?.drainMultiplier ?? 1,
  });

  setVisor(result.state);
  drainOperatorPower(result.events);
  setSanity(result.sanity);
  // Duo: preso numa jaula da IA, a sanidade escorre.
  if (coop()?.floor?.caged) {
    setSanity(game.current.sanity - COOP_CAGE_DRAIN * (SURVIVAL_TICK_MS / 1000));
    if (game.current.sanity <= 0 && !result.events.includes('sanity-lost')) result.events.push('sanity-lost');
  }
  // Poolrooms: o monstro da água (water-monster.js) emergido perto da borda.
  const monster = window.quantumPlayer.waterMonster;
  const monsterNear = Boolean(monster && monster.risen > 0.45 && monster.distance < WATER_MONSTER.radius);
  if (monsterNear) {
    const strength = 1 - monster.distance / WATER_MONSTER.radius;
    setSanity(game.current.sanity - WATER_MONSTER.drainPerSecond * (0.4 + strength) * (SURVIVAL_TICK_MS / 1000));
    if (!monsterWarned) {
      monsterWarned = true;
      elements['backrooms-scene'].emit('screen-effect', { type: 'flash', color: '#00262a', duration: 900, peak: 0.6 });
      setHint('TEM ALGO NA PISCINA — afaste-se da borda: ele não sai da água, mas te enlouquece de perto');
    }
    if (game.current.sanity <= 0 && !result.events.includes('sanity-lost')) result.events.push('sanity-lost');
  }
  document.body.classList.toggle(
    'ghost-contact',
    ghost.distance <= SURVIVAL.ghostContactRadiusCells || monsterNear
  );
  // Em VR o CSS não aparece: o componente vr-effects lê este estado a cada quadro.
  // O efeito cresce a partir de ~3 células e chega ao máximo no contato.
  window.quantumPlayer.effects = {
    contact: ghost.distance <= SURVIVAL.ghostContactRadiusCells
      ? 1
      : Math.max(0, 1 - ghost.distance / 3, monsterNear ? 1 - monster.distance / WATER_MONSTER.radius : 0),
    visor: survival.visor,
    madness: 1 - game.current.sanity / 100,
  };
  syncAtmosphere();

  result.events.forEach((event) => {
    if (event === 'visor-depleted') setHint('VISOR ZETA DESCARREGADO');
    if (event === 'ghost-strike') {
      flash('ghost-strike', 700);
      elements['backrooms-scene'].emit('screen-effect', { type: 'flash', color: '#b0001a', duration: 700, peak: 0.7 });
      setHint('VOCÊ ENCAROU A ENTIDADE — cubra os olhos com as mãos');
      elements['backrooms-scene'].emit('ghost-strike');
    }
    if (event === 'sanity-lost') loseSanity();
  });

  const now = performance.now();
  if (now - lastSave > 3000) {
    lastSave = now;
    persistProgress();
  }
  if (now - lastWristUpdate > 250) {
    lastWristUpdate = now;
    elements['backrooms-scene'].emit('survival-updated', {
      floor: game.current.floor,
      sanity: game.current.sanity,
      energy: survival.energy,
      visor: survival.visor,
      objective: objectiveText(),
    });
    renderTelemetry();
  }
}

function bindGameEvents() {
  const scene = elements['backrooms-scene'];

  // O botão ENTER é HTML e não aparece no headset, e o botão de VR do A-Frame fica
  // acima da tela inicial. Entrar em VR também precisa iniciar o jogo, senão
  // `quantumPlayer.active` fica falso: a entidade não anda e o QPS não pode ser pego.
  // ENTRAR (ou entrar em VR) = lobby; CONTINUAR = retoma o andar salvo.
  function beginGame(mode = 'lobby') {
    if (started) return;
    if (coop()) {
      beginCoopGame();
      return;
    }
    started = true;
    // ENTRAR NO LOBBY = jogo novo. Na primeira entrada da página o lobby já está
    // no estado inicial; depois de voltar ao menu com Esc, recomeça do zero.
    if (mode !== 'continue' && (game.current.floor !== LOBBY_FLOOR || playedThisSession)) {
      game.current = createGameState(initialBits, LOBBY_FLOOR);
      state.current = createPhaseState(initialBits);
      setVisor(createSurvivalState());
      resetPlayerPosition();
      persistProgress();
    }
    // Jogo novo: usa o mapa escolhido na tela inicial (o lobby é o mesmo).
    if (mode !== 'continue') {
      game.current = { ...game.current, map: selectedMap };
      persistProgress();
    }
    // Jogo novo: os equipamentos voltam para as mesas do lobby.
    if (mode !== 'continue') setMissionRead(false);
    if (mode !== 'continue' && Object.values(window.quantumPlayer.gear).some(Boolean)) {
      setGear({ qlink: false, visor: false, qps: false });
      setVisor({ ...survival, visor: false });
      elements['quantum-map'].components['quantum-map']?.renderMap();
    }
    playedThisSession = true;
    window.quantumPlayer.active = isActive();
    elements['phase-telemetry'].hidden = false;
    if (game.current.floor === LOBBY_FLOOR) {
      setHint(lobbyHint(), true);
      scene.emit('lobby-entered');
    } else if (mode === 'continue') {
      setHint(`${floorLabel()} — jogo retomado. ${objectiveText()}`);
      revealFinalExit();
    }
    syncMap();
    syncAtmosphere();
    renderTelemetry();
  }

  const continueButton = document.getElementById('continue-game');
  function showContinue(floor) {
    if (!continueButton) return;
    continueButton.hidden = floor == null;
    if (floor == null) return;
    const where = game.current.map === 'poolrooms' ? ' (POOLROOMS)' : '';
    continueButton.textContent = floor === LOBBY_FLOOR
      ? `CONTINUAR — LOBBY${where}`
      : `CONTINUAR — ANDAR ${String(floor).padStart(2, '0')}${where}`;
  }

  // Escolha do mapa do modo solo (vale para o próximo ENTRAR NO LOBBY).
  const mapButtons = [...document.querySelectorAll('#map-select [data-map]')];
  function showMapChoice() {
    mapButtons.forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.map === selectedMap));
    });
  }
  mapButtons.forEach((button) => button.addEventListener('click', () => {
    selectedMap = normalizeMapId(button.dataset.map);
    try {
      localStorage.setItem(MAP_STORAGE_KEY, selectedMap);
    } catch {
      // Sem storage a escolha vale só nesta sessão.
    }
    showMapChoice();
  }));
  showMapChoice();

  // Esc: salva e volta ao menu inicial. CONTINUAR retoma de onde parou;
  // ENTRAR NO LOBBY começa um jogo novo.
  function returnToMenu() {
    if (!started || transitioning || scene.is('vr-mode')) return;
    persistProgress();
    started = false;
    paused = false;
    window.quantumPlayer.active = false;
    elements['phase-telemetry'].hidden = true;
    document.getElementById('hud').hidden = true;
    document.getElementById('start-screen').hidden = false;
    showContinue(game.current.floor);
    renderTelemetry();
  }

  showContinue(resumableFloor);
  continueButton?.addEventListener('click', () => beginGame('continue'));
  document.getElementById('start-game').addEventListener('click', () => beginGame('lobby'));
  document.addEventListener('keydown', (event) => {
    if (event.code === 'Escape' && !event.repeat) returnToMenu();
  });
  // No VR o menu inicial aparece como painel 3D (vr-start-menu): entrar no VR
  // não começa o jogo sozinho.

  // Cada estação do lobby habilita um equipamento, que fica com o agente.
  scene.addEventListener('gear-collected', ({ detail }) => {
    const gear = detail?.gear;
    if (!GEAR_LABELS[gear]) return;
    setGear({ ...window.quantumPlayer.gear, [gear]: true });
    scene.emit('screen-effect', { type: 'flash', color: '#44ffcc', duration: 500, peak: 0.3 });
    const next = {
      qlink: 'Q-LINK HABILITADO — traga o pulso esquerdo ao rosto e gire (desktop: H)',
      visor: 'VISOR ZETA HABILITADO — mãos nas laterais da cabeça, como quem baixa os óculos (desktop: Z), liga e desliga',
      qps: 'QPS HABILITADO — mede tudo num raio de ~4 m e desenha o mapa (pulso direito ao rosto ou M)',
    }[gear];
    const missing = lobbyMissing();
    if (operatorMode() && gear === 'qps') setHint('QPS NA MÃO — passo 2: leve ao COMPUTADOR do balcão (perto do telão) e conecte: clique, E ou encoste a mão');
    else if (operatorMode()) setHint(OPERATOR_HINT);
    else if (coop() && gear === 'qlink') setHint('Q-LINK HABILITADO — traga o pulso esquerdo ao rosto e gire (desktop: H): sanidade, energia do visor (o operador também gasta) e o microfone');
    else if (coop()) setHint('VISOR ZETA NA MÃO — mãos nas laterais da cabeça (desktop: Z) liga; a energia aparece no Q-LINK. A porta amarela leva à FASE 1');
    else setHint(missing.length ? `${next}. Falta: ${missing.join(', ')}` : `${next}. Tudo pronto: a porta amarela leva ao ANDAR 01 ${selectedMapText()}`);
    renderTelemetry();
  });
  scene.addEventListener('visor-toggle-request', toggleVisor);
  scene.addEventListener('lobby-briefing-opened', () => {
    if (coop()) {
      setHint(coop().kind === 'arrival'
        ? 'TRANSMISSÃO ENCERRADA — o operador está aqui com você'
        : 'TRANSMISSÃO RECEBIDA — o operador está cercado de partygoers. Ache o REPELENTE DE SORRISOS na fase 5 e leve até ele. Clique de novo para o próximo arquivo');
      return;
    }
    if (window.quantumPlayer.missionRead) return;
    setMissionRead(true);
    const missing = lobbyMissing();
    setHint(missing.length ? `MISSÃO LIDA — falta: ${missing.join(', ')}` : `MISSÃO LIDA — tudo pronto: a porta amarela leva ao ANDAR 01 ${selectedMapText()}`);
  });
  elements['desktop-hint'].addEventListener('hint-expired', () => {
    if (started && game.current.floor === LOBBY_FLOOR) setHint(lobbyHint(), true);
  });
  scene.addEventListener('interaction-hint', ({ detail }) => {
    if (isActive()) setHint(detail.text);
  });
  scene.addEventListener('phase-shift-attempt', resolvePhaseShift);
  scene.addEventListener('phase-shift-blocked', ({ detail }) => {
    if (!isActive()) return;
    if (detail?.reason === 'water') {
      setHint('ÁGUA DO OUTRO LADO — o salto de fase não cai numa piscina funda');
      return;
    }
    setHint(detail?.reason === 'superposed'
      ? 'PAREDE EM SUPERPOSIÇÃO — o salto de fase não passa por ela: ligue o visor (Z) e encoste quando ela estiver bem transparente (alta chance de passagem)'
      : 'NADA PARA ATRAVESSAR — encoste as palmas numa parede');
  });
  scene.addEventListener('eyes-covered', ({ detail }) => {
    survival = { ...survival, eyesCovered: detail.covered };
    window.quantumPlayer.eyesCovered = detail.covered;
  });
  // Duo: o explorador achou o repelente de sorrisos na última fase.
  scene.addEventListener('repellent-collected', () => {
    window.quantumPlayer.repellent = true;
    scene.emit('screen-effect', { type: 'flash', color: '#ff4fd8', duration: 600, peak: 0.3 });
    setHint('REPELENTE DE SORRISOS — é isso que afasta os partygoers do operador. Agora ache a porta e leve até ele');
    coop()?.send({ t: 'repellent' });
  });
  scene.addEventListener('operator-qps-linked', () => {
    setHint('QPS CONECTADO — passo 3: a estática some e o telão mostra o labirinto do explorador');
  });
  scene.addEventListener('almond-water-drunk', ({ detail }) => {
    // Um gole (solo e explorador do duo).
    if (window.quantumSfx) window.quantumSfx.play('assets/audio/almond-gulp.mp3', 0.9);
    else {
      const gulp = new Audio('assets/audio/almond-gulp.mp3');
      gulp.volume = 0.9;
      gulp.play().catch(() => {});
    }
    const restored = drinkAlmondWater(survival, game.current.sanity);
    survival = restored.state;
    setSanity(restored.sanity);
    syncAtmosphere();
    persistProgress();
    setHint(detail?.training
      ? 'ÁGUA DE AMÊNDOA DE TREINO BEBIDA — sanidade e energia restauradas; outra garrafa aparece em 10 s'
      : 'ÁGUA DE AMÊNDOA — sanidade e energia restauradas');
    renderTelemetry();
  });

  window.addEventListener('quantum-measured', ({ detail }) => {
    if (coop()) return;
    state.current = collapseQuantumState(
      state.current,
      `${detail.result.bitstring}${detail.result.bitstring}`,
      detail.metrics
    );

    // A medição não refaz o labirinto: colapsa a porta numa das posições
    // possíveis. A porta é um registrador de 2 qubits vivo no simulador, com
    // amplitudes iniciais vindas do hardware; o QPS mede esse estado (regra de
    // Born). Sem ele, cai no sorteio antigo pelo bitstring medido.
    doorMeasuring = false;
    const floorBits = game.current.currentBitstring;
    const candidates = doorCandidates();
    const doorChances = window.quantumPhysics?.doorPositionProbabilities?.(window.quantumWorld) || [];
    const doorIndex = doorChances.length === candidates.length
      ? window.quantumPhysics.measureDoorPosition(window.quantumWorld)
      : null;
    const picked = (doorIndex !== null && candidates[doorIndex] ? { index: doorIndex, cell: candidates[doorIndex] } : null)
      || window.pickDoorCandidate?.(candidates, detail.result.bitstring)
      || { index: 0, cell: window.generateQuantumMap(floorBits).stairs };
    const doorChance = doorIndex !== null ? Math.round((doorChances[doorIndex] || 0) * 100) : null;
    const map = { stairs: picked.cell };
    game.current = recordMeasurement(game.current, {
      bitstring: floorBits,
      qps: detail.metrics.qps,
      stairs: map.stairs,
    });
    setSanity(state.current.sanity);
    window.quantumMeasureStats = {
      count: (window.quantumMeasureStats?.count ?? 0) + 1,
      bitstring: detail.result.bitstring,
      source: `${detail.result.source} // ${detail.result.backend}`,
      stairs: map.stairs,
      door: `${picked.index + 1}/${candidates.length}`,
    };
    elements['backrooms-scene'].emit('screen-effect', { type: 'flash', color: '#44ffcc', duration: 500, peak: 0.35 });
    syncMap();
    const world = window.quantumWorld;
    const head = document.getElementById('player-head')?.object3D.position;
    const near = world && head && Math.hypot(
      (head.x - world.origin) / world.cellSize - map.stairs.x,
      (head.z - world.origin) / world.cellSize - map.stairs.z,
    ) <= QPS_RADIUS_CELLS + 1;
    const chanceText = doorChance !== null ? ` (tinha ${doorChance}% de chance)` : '';
    if (soloCampaign() && isFinalFloor(game.current.floor)) {
      setHint('A SAÍDA APARECEU — siga a seta até a placa SAÍDA e a luz branca. É a última porta: ela vai tentar te impedir', true);
      persistProgress();
      renderTelemetry();
      return;
    }
    setHint(near
      ? `PORTA MEDIDA — de ${candidates.length} posições possíveis, ela colapsou aqui perto${chanceText}`
      : `PORTA MEDIDA — de ${candidates.length} posições possíveis, ela colapsou em outro ponto do andar${chanceText}: veja no mapa (M ou pulso direito)`);
    persistProgress();
    renderTelemetry();
  });

  elements['backrooms-scene'].addEventListener('stairs-reached', transitionToNextFloor);
  elements['backrooms-scene'].addEventListener('agent-found', onAgentFound);
}

// ---------- Modo cooperativo (explorador) ----------
// Começa no lobby dele, sem mapa: o Q-LINK e o Visor Zeta estão nas mesas.
function beginCoopGame() {
  started = true;
  playedThisSession = true;
  setGear({ qlink: false, visor: false, qps: false });
  setMissionRead(true);
  setVisor(createSurvivalState());
  // O painel do circuito traz o mini-quadro das regiões (um mapa do andar):
  // no cooperativo o mapa é só do operador.
  elements['phase-telemetry'].hidden = true;
  // No duo o andar não é quântico: some o painel da string medida.
  document.getElementById('hud').hidden = true;
  const pending = coop().floor;
  try {
    if (pending) enterCoopFloor({ ...pending, reason: 'join' });
  } finally {
    window.quantumPlayer.active = isActive();
  }
  setHint(elements['backrooms-scene'].is('vr-mode')
    ? 'SEU LOBBY — você precisa chegar à sala do operador, 5 fases adiante. Pegue o Visor Zeta na mesa; o Q-LINK mostra sua sanidade, o microfone e a energia do visor. Ouça o operador'
    : 'SEU LOBBY — chegue à sala do operador, 5 fases adiante. WASD/setas andam (Shift corre), mouse olha, H abre o Q-LINK, Z liga o visor (pegue-o na mesa), V muta o microfone');
  syncAtmosphere();
  renderTelemetry();
}

function coopDoorState(index, bits) {
  const cell = doorCandidates()[index];
  if (!cell) return;
  game.current = recordMeasurement(game.current, {
    bitstring: game.current.currentBitstring,
    qps: window.analyzeQuantumState?.(bits || game.current.currentBitstring).qps,
    stairs: cell,
  });
  window.quantumMeasureStats = {
    count: (window.quantumMeasureStats?.count ?? 0) + 1,
    bitstring: bits,
    source: 'operador',
    stairs: cell,
    door: `${index + 1}/${doorCandidates().length}`,
  };
}

// Lobby (fase 0) e sala do operador usam o salão do lobby; as fases, o labirinto.
function coopRenderFloor(message) {
  return message.kind && message.kind !== 'phase' ? LOBBY_FLOOR : message.floor;
}

function applyCoopWorld(message) {
  if (message.kind && message.kind !== 'phase') return;
  if (coopRenderFloor(message) !== game.current.floor || message.bits !== game.current.currentBitstring) return;
  const mapComponent = elements['quantum-map'].components['quantum-map'];
  mapComponent?.applyWorldState(message.maze, message.superposed, message.regionBits);
}

// Andar novo vindo do operador. reason: join/start (sem animação), stairs
// (descida) ou sanity (sanidade zerada, volta ao andar 1).
function enterCoopFloor(message) {
  const renderFloor = coopRenderFloor(message);
  const sameFloor = coop()?.phase === message.floor && message.bits === game.current.currentBitstring;
  const apply = () => {
    if (!sameFloor || message.reason !== 'start') {
      const keepSanity = message.reason === 'stairs' ? game.current.sanity : 100;
      game.current = { ...createGameState(message.bits, renderFloor), sanity: keepSanity };
      state.current = createPhaseState(message.bits);
      // Perder a sanidade apaga o visor, mas os óculos continuam com você.
      if (message.reason === 'sanity' || message.reason === 'join') setVisor(createSurvivalState());
      resetPlayerPosition();
    }
    if (coop()) {
      coop().phase = message.floor;
      coop().kind = message.kind || 'phase';
      // Reconectou já numa fase: o Q-LINK ficou no lobby, então vem junto.
      if (message.reason === 'join' && coop().kind === 'phase' && !window.quantumPlayer.gear.qlink) {
        setGear({ ...window.quantumPlayer.gear, qlink: true });
      }
    }
    // No lobby e na sala do operador a porta já está aberta.
    if (message.kind && message.kind !== 'phase') game.current = { ...game.current, measured: true };
    else if (message.door >= 0 && !game.current.measured) coopDoorState(message.door, message.doorBits);
    syncMap();
    applyCoopWorld(message);
    syncAtmosphere();
    coopRequest = false;
    renderTelemetry();
  };

  if (!started || message.reason === 'join' || message.reason === 'start') {
    apply();
    return;
  }
  transitioning = true;
  window.quantumPlayer.active = false;
  const sanity = message.reason === 'sanity';
  const className = sanity ? 'sanity-lost' : 'floor-transition';
  const duration = sanity ? 2400 : 900;
  document.body.classList.add(className);
  elements['backrooms-scene'].emit('screen-effect', { type: 'fade', color: '#000000', duration });
  window.setTimeout(() => {
    try {
      apply();
    } finally {
      // Mesmo se algo falhar ao montar o andar, o explorador não fica travado.
      transitioning = false;
      window.quantumPlayer.active = isActive();
    }
    document.body.classList.remove(className);
    setHint(sanity ? `VOCÊ SE PERDEU — de volta ao começo da ${coopPhaseName(message)}` : coopEnterHint(message));
    transitioning = false;
    window.quantumPlayer.active = isActive();
    renderTelemetry();
  }, duration);
}

function coopPhaseName(message) {
  if (message.kind === 'lobby') return 'SEU LOBBY';
  if (message.kind === 'arrival') return 'SALA DO OPERADOR';
  return `FASE ${message.floor} DE ${message.phases || 5}`;
}

function coopEnterHint(message) {
  if (message.kind === 'arrival') return 'VOCÊ CHEGOU À SALA DO OPERADOR COM O REPELENTE — os partygoers fogem do spray. Procure o operador aqui no lobby';
  if (message.floor === 1) return 'FASE 1 DE 5 — o labirinto vai tentar te encurralar. Paredes que tremeluzem estão em superposição: podem colapsar em parede ou passagem. Ouça o operador';
  return `${coopPhaseName(message)} — o labirinto aprende com você: as jogadas ficam mais espertas`;
}

function coopDoorMeasured({ index, bits }) {
  if (game.current.measured) return;
  coopDoorState(index, bits);
  elements['backrooms-scene'].emit('screen-effect', { type: 'flash', color: '#44ffcc', duration: 500, peak: 0.35 });
  syncMap();
  setHint('A PORTA FOI MEDIDA — ela apareceu em algum lugar do andar; o operador sabe onde');
  renderTelemetry();
}

// Efeitos que o operador manda junto com as mudanças do labirinto.
function coopEffect(kind) {
  const scene = elements['backrooms-scene'];
  // Duo: a IA adversária fechou um corredor em algum lugar.
  if (kind === 'blocked') {
    window.quantumDecoherence?.signal?.();
    coopBlocks += 1;
    if (coopBlocks <= 2) setHint('UMA PAREDE SE FECHOU EM ALGUM LUGAR — a IA está cortando caminhos; pergunte ao operador por onde ir');
  }
  if (kind === 'trapped') {
    window.quantumDecoherence?.signal?.();
    flash('ghost-strike', 700);
    scene.emit('screen-effect', { type: 'flash', color: '#000000', duration: 900, peak: 0.6 });
    setHint('O LABIRINTO COLAPSOU EM VOLTA DE VOCÊ — peça uma varredura ao operador ou espere: a jaula some em alguns segundos (e a sanidade cai enquanto isso)');
  }
  if (kind === 'released') {
    scene.emit('screen-effect', { type: 'flash', color: '#44ffcc', duration: 500, peak: 0.3 });
    setHint('O OPERADOR FEZ UMA VARREDURA — a jaula se desfez');
  }
  if (kind === 'escaped') setHint('A JAULA SE DESFEZ — siga em frente');
  if (kind === 'collapse-wall') {
    window.quantumDecoherence?.signal?.();
    scene.emit('screen-effect', { type: 'flash', color: '#c45cff', duration: 380, peak: 0.18 });
  }
  if (kind === 'collapse-passage' && coopBlocks < 3) setHint('A SUPERPOSIÇÃO COLAPSOU EM PASSAGEM — dessa vez o labirinto errou');
  if (kind === 'lost') setHint('O OPERADOR CAIU — o labirinto congelou até ele voltar');
  if (kind === 'measure') {
    scene.emit('screen-effect', { type: 'flash', color: '#44ffcc', duration: 400, peak: 0.18 });
  }
}

window.quantumGame = {
  enterCoopFloor,
  applyCoopWorld,
  coopDoorMeasured,
  coopEffect,
  started: () => started,
};

cacheElements();
bindControls();
bindGameEvents();
syncMap();
renderTelemetry();
window.setInterval(advanceStream, 1600);
window.setInterval(updateSurvival, SURVIVAL_TICK_MS);

// Solo: lobby e andares 1 a 5 têm o ambiente das backrooms (o mesmo do lobby
// do operador no duo); nos andares 6 a 10 (depois da agente) entra a trilha.
let soloAmbience = null;
let lateFloorsMusic = null;
// Solo: a entidade chegando perto toca o mesmo som da criatura do corredor do
// operador no duo, mais alto quanto mais perto ela está (até ~7 m).
const MONSTER_NEAR_CELLS = 6.5;
let monsterNearSound = null;
function updateMonsterNear() {
  const distance = window.quantumPlayer?.ghost?.distance ?? Infinity;
  const near = soloCampaign() && isActive() && game.current.floor > 0 && distance < MONSTER_NEAR_CELLS;
  if (near && !monsterNearSound) monsterNearSound = new SeamlessLoop('assets/audio/partygoer-approach.mp3', 0);
  if (!monsterNearSound) return;
  if (near) {
    const t = 1 - distance / MONSTER_NEAR_CELLS;
    monsterNearSound.volume = Math.min(1, 0.15 + 0.85 * t * t);
    if (monsterNearSound.paused) monsterNearSound.play().catch(() => {});
  } else if (!monsterNearSound.paused) {
    monsterNearSound.pause();
  }
}
window.setInterval(updateMonsterNear, 150);
window.setInterval(() => {
  const floor = game.current.floor;
  const calm = soloCampaign() && floor <= 5 && isActive();
  if (calm && !soloAmbience) {
    soloAmbience = new SeamlessLoop('assets/audio/operator-ambience.mp3', 0.4);
  }
  if (soloAmbience) {
    if (calm && soloAmbience.paused) soloAmbience.play().catch(() => {});
    else if (!calm && !soloAmbience.paused) soloAmbience.pause();
  }
  const on = soloCampaign() && floor >= 6 && floor <= 10 && isActive();
  if (on && !lateFloorsMusic) {
    lateFloorsMusic = new SeamlessLoop('assets/audio/solo-floors-6-10.mp3', 0.5);
  }
  if (!lateFloorsMusic) return;
  if (on && lateFloorsMusic.paused) lateFloorsMusic.play().catch(() => {});
  else if (!on && !lateFloorsMusic.paused) lateFloorsMusic.pause();
}, 500);
