// Host do modo duo (o OPERADOR): roda o mundo e a IA (coop-world.js), conversa
// com o explorador pela rede (coop-net.js), guarda o que as telas mostram
// (registro, avisos, recarga da varredura) e o REGISTRO DO ESTUDO (cada evento
// de cada fase, com a semente). Não desenha nada: o monitor do lobby
// (operator-lobby.js) lê o estado daqui.
import { COOP, createCoopWorld } from './coop-world.js?v=20261203-hud1';
import { createAgent, seededRandom } from './coop-rl.js?v=20261202-duo2';
import { createCoopLink, prepareIceServers, randomRoomCode, requestMicrophone } from './coop-net.js?v=20261203-relay4';

const TICK_MS = 200;
const OP_POS_MS = 200;
const RL_STORAGE_KEY = 'quantum-backrooms-duo-rl-v1';
export const STUDY_STORAGE_KEY = 'quantum-backrooms-duo-estudo-v1';

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sem armazenamento: o registro continua em memória (window.coopOperator).
  }
}

export function phaseName(floor) {
  if (floor <= 0) return 'LOBBY DO EXPLORADOR';
  if (floor > COOP.phases) return 'SALA DO OPERADOR';
  return `FASE ${floor} DE ${COOP.phases}`;
}

export function describeEvent(event) {
  switch (event.type) {
    case 'warn':
      return event.kind === 'cage'
        ? `IA VAI CERCAR O EXPLORADOR EM ${Math.round(event.ms / 1000)} s (${event.label}, ${Math.round(event.p * 100)}%)`
        : `IA pôs ${event.split ? 'um corte em superposição entre' : 'um corte em superposição em'} ${event.label}: colapsa em ${Math.round(event.ms / 1000)} s`;
    case 'collapsed':
      return event.outcome === 'wall'
        ? `Colapsou em PAREDE (${event.label})`
        : `Colapsou em PASSAGEM (${event.label}): a IA errou`;
    case 'trapped':
      return `A IA CERCOU O EXPLORADOR EM ${event.label}: varredura ou espere a jaula sumir`;
    case 'dodged':
      return `A IA tentou fechar ${event.label}, mas o explorador já tinha passado`;
    case 'expired':
      return `A parede da IA em ${event.label} se desfez`;
    case 'cancelled':
      return `Varredura mediu antes da hora: ${event.label} virou passagem`;
    case 'released':
      return { scan: 'Jaula desfeita pela varredura', timeout: 'A jaula se desfez sozinha', escaped: 'O explorador saiu da jaula' }[event.reason];
    case 'scanned':
      return 'Varredura feita: a IA perdeu a vez';
    default:
      return null;
  }
}

export async function createCoopHost({ code = randomRoomCode(), onChange = () => {} } = {}) {
  const params = new URLSearchParams(location.search);
  // Semente reprodutível: ?semente=N (mesmos andares e mesmas escolhas aleatórias).
  const seed = Number(params.get('semente')) || Math.floor(Math.random() * 1e9);
  const random = seededRandom(seed);
  // ?rl=novo começa a IA do zero; senão ela continua aprendendo de partidas anteriores.
  const savedTable = params.get('rl') === 'novo' ? null : readJson(RL_STORAGE_KEY);
  const agent = createAgent({ random, table: savedTable || {} });
  const drawBits = () => Array.from({ length: 12 }, () => (random() < 0.5 ? '0' : '1')).join('');
  const sessionStart = performance.now();
  const world = createCoopWorld({ drawBits, random, agent, now: sessionStart });

  const host = {
    world,
    link: null,
    code,
    seed,
    status: 'ABRINDO A SALA...',
    voice: 'DESLIGADA',
    explorerActive: false,
    explorerMuted: false,
    explorerVr: null,
    explorerPos: null,
    operatorVr: false,
    muted: false,
    logLines: [],
    lastPosAt: 0,
    lastSentVersion: -1,
    mic: null,
    study: {
      seed,
      startedAt: new Date().toISOString(),
      rlFromPrevious: Boolean(savedTable),
      events: [],
    },
  };

  // ---------- registro do estudo ----------
  let lastSanityLog = 0;
  function record(type, data = {}) {
    const entry = {
      t: Math.round(performance.now() - sessionStart),
      phase: world.state.floor,
      type,
      ...data,
    };
    host.study.events.push(entry);
    if (host.study.events.length % 5 === 0 || type !== 'sanity') writeJson(STUDY_STORAGE_KEY, host.study);
    return entry;
  }

  host.exportStudy = () => ({ ...host.study, rlTable: agent.table(), exportedAt: new Date().toISOString() });

  function log(text) {
    host.logLines.unshift({ time: new Date().toLocaleTimeString('pt-BR'), text });
    host.logLines.length = Math.min(host.logLines.length, 40);
    onChange('log', text);
  }

  function send(message) {
    host.link?.send(message);
  }

  function sendFloor(reason) {
    // Andar novo: o explorador manda as garrafas e o repelente de novo.
    host.items = [];
    host.lastSentVersion = world.state.version;
    send({ t: 'floor', reason, ...world.snapshot() });
  }

  function sendWorld(fx = []) {
    if (world.state.version === host.lastSentVersion && fx.length === 0) return;
    host.lastSentVersion = world.state.version;
    send({ t: 'world', fx, ...world.snapshot() });
  }

  function endPhase(reason) {
    const state = world.state;
    record('phase-end', {
      reason,
      seconds: Math.round(world.phaseSeconds(performance.now())),
      stats: JSON.parse(JSON.stringify(state.stats)),
    });
  }

  function handleEvents(events) {
    const fx = [];
    events.forEach((event) => {
      const text = describeEvent(event);
      if (text) log(text);
      const { type, ...data } = event;
      record(type === 'decision' || type === 'learned' ? `ia-${type}` : type, data);
      if (type === 'warn') onChange('warn', event);
      if (type === 'counter') log('A IA percebeu a varredura e vai atacar enquanto ela recarrega');
      if (type === 'trapped') fx.push('trapped');
      if (type === 'blocked') fx.push('blocked');
      if (type === 'collapsed') fx.push(event.outcome === 'wall' ? 'collapse-wall' : 'collapse-passage');
      if (type === 'released') fx.push(event.reason === 'scan' ? 'released' : 'escaped');
    });
    if (events.some((event) => event.type === 'learned')) writeJson(RL_STORAGE_KEY, agent.table());
    sendWorld(fx);
  }

  function handleMessage(message) {
    if (!message || typeof message !== 'object') return;
    const now = performance.now();
    switch (message.t) {
      case 'hello':
        host.explorerVr = Boolean(message.vr);
        record('explorer-hello', { vr: host.explorerVr });
        sendFloor('start');
        break;
      case 'pos': {
        if (![message.x, message.z, message.dirX, message.dirZ].every(Number.isFinite)) return;
        const wasActive = host.explorerActive;
        const phase = Number.isFinite(message.phase) ? message.phase : message.floor;
        host.explorerActive = Boolean(message.active) && phase === world.state.floor;
        host.lastPosAt = now;
        host.explorerPos = { x: message.x, z: message.z, dirX: message.dirX, dirZ: message.dirZ, phase };
        if (Number.isFinite(message.energy)) host.explorerEnergy = message.energy;
        if (typeof message.vr === 'boolean' && message.vr !== host.explorerVr) {
          host.explorerVr = message.vr;
          record('explorer-device', { vr: message.vr });
        }
        const ghost = message.ghost && Number.isFinite(message.ghost.x) ? message.ghost : null;
        if (host.explorerActive) {
          world.setExplorer({ x: message.x, z: message.z, dirX: message.dirX, dirZ: message.dirZ }, ghost, { sanity: message.sanity });
        }
        if (Number.isFinite(message.sanity) && now - lastSanityLog > 5000 && host.explorerActive) {
          lastSanityLog = now;
          record('sanity', { value: Math.round(message.sanity), caged: Boolean(world.state.cage) });
        }
        if (host.explorerActive && !wasActive) {
          world.startClock(now);
          record('phase-enter', { kind: world.state.kind, bits: world.state.bitstring });
          log(`O explorador entrou: ${phaseName(world.state.floor)}`);
          if (world.state.kind === 'arrival') {
            record('arrival', {});
            onChange('arrival');
          }
        }
        break;
      }
      case 'stairs': {
        const from = world.state.floor;
        if (world.state.kind === 'phase') endPhase('door');
        if (world.nextFloor(now)) {
          host.explorerActive = false;
          record('phase-change', { from, to: world.state.floor });
          log(`O explorador passou pela porta: ${phaseName(world.state.floor)}`);
          sendFloor('stairs');
        }
        break;
      }
      case 'mute':
        host.explorerMuted = Boolean(message.muted);
        record('mute', { who: 'explorer', muted: host.explorerMuted });
        log(host.explorerMuted ? 'O explorador mutou o microfone' : 'O explorador abriu o microfone');
        break;
      case 'spray':
        if (!host.sprayed && world.state.kind === 'arrival') {
          host.sprayed = true;
          record('spray', {});
          log('O explorador borrifou o repelente: os partygoers fugiram!');
        }
        break;
      case 'items':
        host.items = Array.isArray(message.items)
          ? message.items.filter((item) => Number.isFinite(item?.x) && Number.isFinite(item?.z)).slice(0, 12)
          : [];
        break;
      case 'repellent':
        if (!host.repellent) {
          host.repellent = true;
          record('repellent', {});
          log('O explorador achou o REPELENTE DE SORRISOS');
        }
        break;
      case 'visor':
        record('visor', { on: Boolean(message.on), energy: message.energy });
        break;
      case 'sanity-lost':
        endPhase('sanity');
        world.restart(now);
        host.explorerActive = false;
        record('sanity-lost', {});
        log(`O explorador perdeu a sanidade: volta ao começo da ${phaseName(world.state.floor)}`);
        sendFloor('sanity');
        break;
      default:
        break;
    }
  }

  function openRoom(roomCode) {
    host.code = roomCode;
    host.link = createCoopLink({ role: 'host', code: roomCode, stream: host.mic });
    const link = host.link;
    link.on('status', (text) => { host.status = text; });
    link.on('open', () => {
      host.relay = Boolean(link.relay);
      host.status = link.relay ? 'EXPLORADOR CONECTADO (PELO SERVIDOR: A REDE BLOQUEOU A CONEXÃO DIRETA)' : 'EXPLORADOR CONECTADO';
      log(link.relay ? 'Explorador conectado pelo servidor' : 'Explorador conectado');
      record('connected', { relay: Boolean(link.relay) });
      sendFloor('start');
    });
    link.on('close', () => {
      host.status = 'EXPLORADOR DESCONECTOU — ESPERANDO VOLTAR';
      host.explorerActive = false;
      record('disconnected', {});
      log('Explorador desconectou');
    });
    link.on('message', handleMessage);
    link.on('voice', ({ state }) => {
      host.voice = { on: 'LIGADA', off: 'DESLIGADA', 'no-mic': 'SEM MICROFONE', blocked: 'BLOQUEADA' }[state] || state;
    });
    link.on('error', (error) => {
      if (error === 'código de sala em uso') {
        link.close();
        openRoom(randomRoomCode());
        onChange('code', host.code);
        return;
      }
      const text = error === 'webrtc' ? 'a conexão com o explorador não fechou (rede bloqueando)' : error;
      host.status = `TENTATIVA FALHOU: ${text} — A SALA CONTINUA ABERTA`;
      log(`Erro de conexão: ${text}`);
    });
  }

  host.connected = () => Boolean(host.link?.connected);
  host.playing = () => host.connected() && host.explorerActive && performance.now() - host.lastPosAt < 3000;
  host.scanCooldown = () => world.scanCooldown(performance.now());

  // VARREDURA: mede antes da hora (as superposições viram passagem) e desfaz a jaula.
  host.scan = () => {
    if (!host.playing() || world.state.kind !== 'phase') return { ok: false, reason: 'sem explorador no andar' };
    const result = world.scan(performance.now());
    if (!result.ok) return { ok: false, reason: 'recarregando' };
    send({ t: 'fx', kind: 'measure' });
    handleEvents(result.events);
    return { ok: true };
  };

  host.toggleMute = () => {
    host.muted = !host.muted;
    host.link?.setMuted(host.muted);
    record('mute', { who: 'operator', muted: host.muted });
    return host.muted;
  };

  // Porta/luz do corredor do operador: gastam a energia do visor do explorador.
  host.setPower = (power) => {
    const next = { door: Boolean(power.door), light: Boolean(power.light) };
    if (host.power && host.power.door === next.door && host.power.light === next.light) return;
    host.power = next;
    record('corridor-power', next);
    send({ t: 'power', ...next });
  };

  // Posição do operador no lobby: o explorador o vê ao chegar na sala dele.
  host.setOperatorPose = (pose) => {
    host.operatorPose = pose;
  };
  host.setOperatorVr = (vr) => {
    if (vr === host.operatorVr) return;
    host.operatorVr = vr;
    record('operator-device', { vr });
  };

  [host.mic] = await Promise.all([requestMicrophone(), prepareIceServers()]);
  if (host.mic) host.voice = 'MICROFONE PRONTO';
  record('session-start', { seed, code, rlFromPrevious: host.study.rlFromPrevious });
  openRoom(code);
  log(`Sala aberta (semente ${seed}). O explorador começa no lobby dele; a IA joga nas ${COOP.phases} fases`);
  window.setInterval(() => {
    if (host.playing()) handleEvents(world.update(performance.now()));
  }, TICK_MS);
  window.setInterval(() => {
    if (host.connected() && host.operatorPose) send({ t: 'op', ...host.operatorPose });
  }, OP_POS_MS);
  // Repete o estado da porta/luz de vez em quando (se o explorador reconectar).
  window.setInterval(() => {
    if (host.connected() && host.power) send({ t: 'power', ...host.power });
  }, 2000);
  return host;
}
