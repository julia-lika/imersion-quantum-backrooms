// Conexão do modo cooperativo: navegador a navegador (WebRTC), sem servidor
// próprio. O PeerJS usa o serviço público de pareamento só para os dois se
// acharem pelo código da sala; dados e voz vão direto entre os dois.
//
// Transporte "local" (?transporte=local): duas abas do mesmo navegador
// conversam por BroadcastChannel. Serve para testar sem rede (sem voz).

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PEER_PREFIX = 'quantum-backrooms-sala-';

export function randomRoomCode(random = Math.random) {
  return Array.from({ length: 4 }, () => ALPHABET[Math.floor(random() * ALPHABET.length)]).join('');
}

export function normalizeRoomCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
}

export function peerIdFor(code) {
  return `${PEER_PREFIX}${normalizeRoomCode(code).toLowerCase()}`;
}

function emitter() {
  const handlers = {};
  return {
    on(name, handler) {
      (handlers[name] ||= []).push(handler);
    },
    emit(name, payload) {
      (handlers[name] || []).forEach((handler) => {
        try {
          handler(payload);
        } catch (error) {
          console.error('[coop]', error);
        }
      });
    },
  };
}

function transportFromUrl() {
  return new URLSearchParams(location.search).get('transporte') === 'local' ? 'local' : 'peer';
}

// role: 'host' (operador) ou 'guest' (explorador).
export function createCoopLink({ role, code, transport = transportFromUrl(), stream = null }) {
  const events = emitter();
  const link = {
    role,
    code: normalizeRoomCode(code),
    transport,
    connected: false,
    on: events.on,
    send: () => {},
    startVoice: async () => false,
    setMuted: () => {},
    close: () => {},
    stream,
  };
  if (transport === 'local') return localLink(link, events);
  return peerLink(link, events);
}

function localLink(link, events) {
  const channel = new BroadcastChannel(`quantum-backrooms-coop-${link.code}`);
  const me = link.role;
  channel.onmessage = ({ data }) => {
    if (!data || data.from === me) return;
    if (data.kind === 'hello' && !link.connected) {
      link.connected = true;
      channel.postMessage({ from: me, kind: 'hello' });
      events.emit('open');
      return;
    }
    if (data.kind === 'bye') {
      link.connected = false;
      events.emit('close');
      return;
    }
    if (data.kind === 'msg') events.emit('message', data.payload);
  };
  link.send = (payload) => channel.postMessage({ from: me, kind: 'msg', payload });
  link.close = () => {
    channel.postMessage({ from: me, kind: 'bye' });
    channel.close();
  };
  window.addEventListener('beforeunload', link.close);
  events.emit('status', me === 'host' ? 'SALA ABERTA (TESTE LOCAL)' : 'PROCURANDO A SALA (TESTE LOCAL)');
  window.setTimeout(() => channel.postMessage({ from: me, kind: 'hello' }), 50);
  link.startVoice = async () => {
    events.emit('voice', { state: 'off', reason: 'teste local não tem voz' });
    return false;
  };
  return link;
}

// Servidores ICE: STUN descobre o endereço público de cada aparelho; TURN
// retransmite quando a conexão direta não fecha (NAT restrito, rede da
// faculdade, Wi-Fi com isolamento de clientes). Um TURN próprio pode ser passado
// pela URL: ?turn=turn:host:3478&turnuser=USUARIO&turnpass=SENHA (nos dois lados).
// TURN pela porta 443 (TLS): passa por quase qualquer firewall de faculdade.
// Conta grátis no Metered (https://www.metered.ca/stun-turn): crie um app e
// cole aqui o nome do app e a chave da API (ou passe na URL, nos dois lados:
// ?metered=NOME&meteredkey=CHAVE). A chave só serve para pedir credenciais TURN.
export const TURN_CONFIG = { meteredApp: '', meteredKey: '' };
let extraIce = [];

// Busca as credenciais TURN do Metered antes de abrir a conexão (até 4 s).
export async function prepareIceServers(search = globalThis.location?.search || '') {
  const params = new URLSearchParams(search);
  const app = params.get('metered') || TURN_CONFIG.meteredApp;
  const key = params.get('meteredkey') || TURN_CONFIG.meteredKey;
  if (!app || !key || typeof fetch !== 'function') return extraIce;
  try {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => controller?.abort(), 4000);
    const response = await fetch(`https://${app}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`, { signal: controller?.signal });
    clearTimeout(timer);
    const servers = await response.json();
    if (Array.isArray(servers) && servers.length) extraIce = servers;
  } catch {
    // Sem o Metered: segue com os servidores públicos.
  }
  return extraIce;
}

export function iceServersFromUrl(search = globalThis.location?.search || '') {
  const params = new URLSearchParams(search);
  const servers = [
    ...extraIce,
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' },
    // TURN público do próprio PeerJS (gratuito, sem garantia de estar no ar).
    {
      urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'],
      username: 'peerjs',
      credential: 'peerjsp',
    },
    // Open Relay (Metered), público, pelas portas 80/443 (TCP e TLS).
    {
      urls: ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443?transport=tcp', 'turns:openrelay.metered.ca:443?transport=tcp'],
      username: 'openrelayproject',
      credential: 'openrelayproject',
    },
  ];
  const turn = params.get('turn');
  if (turn) {
    servers.unshift({ urls: turn.split(','), username: params.get('turnuser') || '', credential: params.get('turnpass') || '' });
  }
  return servers;
}

// Pede o microfone ANTES de abrir a conexão. Além da voz, isso ajuda a conexão
// na mesma rede: com o microfone liberado, o navegador mostra os endereços
// locais de verdade em vez de nomes .local, que o Quest nem sempre resolve.
// Não espera para sempre: sem resposta em `ms`, segue sem microfone.
export async function requestMicrophone(ms = 5000) {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  const ask = navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    video: false,
  }).catch(() => null);
  const timer = new Promise((resolve) => { window.setTimeout(() => resolve(null), ms); });
  return Promise.race([ask, timer]);
}

// Quanto tempo o explorador espera a conexão abrir antes de desistir.
export const CONNECT_TIMEOUT_MS = 20000;

const ICE_LABELS = {
  new: 'iniciando',
  checking: 'negociando a rota entre os aparelhos',
  connected: 'rota encontrada',
  completed: 'rota encontrada',
  disconnected: 'rota caiu, tentando de novo',
  failed: 'nenhuma rota entre os aparelhos',
  closed: 'fechada',
};

// Plano B quando a rede não deixa a conexão direta (WebRTC) fechar: as
// mensagens do jogo e a voz passam pelo próprio servidor de pareamento do
// PeerJS (WebSocket em 443, o mesmo caminho que já funcionou para achar a sala).
// O servidor só repassa mensagens de um aparelho para o outro; o tipo CANDIDATE
// sem connectionId é ignorado pelo PeerJS, então não atrapalha o resto.
// ?rede=relay força o plano B (testes); ?rede=direta desliga.
export const RELAY_AFTER_MS = 6000;
const RELAY_HELLO_MS = 2500;
const RELAY_PING_MS = 3000;
const RELAY_SILENCE_MS = 15000;
const RELAY_TYPE = 'CANDIDATE';
const RELAY_BATCH_MS = 200;

function networkMode() {
  const value = new URLSearchParams(location.search).get('rede');
  return value === 'relay' || value === 'direta' ? value : 'auto';
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Voz pelo plano B: o microfone é gravado em pedaços de 500 ms (Opus) e o
// outro lado toca em sequência com MediaSource. Atraso de ~0,5–1 s.
function relayVoice(audio, events) {
  let recorder = null;
  let seq = 0;
  let source = null;
  let buffer = null;
  let queue = [];

  function stopPlayback() {
    queue = [];
    buffer = null;
    if (source) {
      try {
        if (source.readyState === 'open') source.endOfStream();
      } catch {
        // já fechado
      }
    }
    source = null;
  }

  function pump() {
    if (!buffer || buffer.updating || !queue.length) return;
    try {
      buffer.appendBuffer(queue.shift());
    } catch {
      queue = [];
      return;
    }
    // Não deixa o atraso crescer: pula para perto do fim do que já chegou.
    const ranges = buffer.buffered;
    if (ranges.length) {
      const end = ranges.end(ranges.length - 1);
      if (end - audio.currentTime > 1.6) audio.currentTime = Math.max(0, end - 0.35);
    }
  }

  return {
    supported: typeof MediaRecorder === 'function' && typeof MediaSource === 'function',
    start(stream, send) {
      this.stop();
      if (!stream || !this.supported) return false;
      const mime = ['audio/webm;codecs=opus', 'audio/webm'].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mime) return false;
      seq = 0;
      recorder = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 24000 });
      recorder.ondataavailable = async (event) => {
        if (!event.data?.size || !recorder) return;
        send({ mime, seq: seq++, chunk: await blobToBase64(event.data) });
      };
      recorder.start(500);
      return true;
    },
    stop() {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      recorder = null;
    },
    receive({ mime, seq: index, chunk }) {
      if (!this.supported || !chunk) return;
      // seq 0 traz o cabeçalho: (re)começa a reprodução.
      if (index === 0) stopPlayback();
      if (!source) {
        if (index !== 0 || !MediaSource.isTypeSupported(mime)) return;
        source = new MediaSource();
        const current = source;
        audio.srcObject = null;
        audio.src = URL.createObjectURL(current);
        current.addEventListener('sourceopen', () => {
          if (source !== current || current.readyState !== 'open') return;
          try {
            buffer = current.addSourceBuffer(mime);
          } catch {
            return;
          }
          buffer.mode = 'sequence';
          buffer.addEventListener('updateend', pump);
          pump();
        }, { once: true });
        audio.play().catch(() => events.emit('voice', { state: 'blocked', reason: 'clique na página para liberar o áudio' }));
        events.emit('voice', { state: 'on', relay: true });
      }
      queue.push(base64ToBytes(chunk));
      pump();
    },
    reset: stopPlayback,
  };
}

function peerLink(link, events) {
  if (typeof window.Peer !== 'function') {
    window.setTimeout(() => events.emit('error', 'PeerJS não carregou (sem internet?)'), 0);
    return link;
  }
  const hostId = peerIdFor(link.code);
  const options = { config: { iceServers: iceServersFromUrl(), sdpSemantics: 'unified-plan' }, debug: 1 };
  // Servidor de pareamento próprio (testes): ?peerserver=localhost:9000/myapp
  const server = new URLSearchParams(location.search).get('peerserver');
  if (server) {
    const [hostPort, ...path] = server.split('/');
    const [host, port] = hostPort.split(':');
    Object.assign(options, { host, port: Number(port) || 443, path: `/${path.join('/')}`, secure: location.protocol === 'https:' });
  }
  const peer = link.role === 'host' ? new window.Peer(hostId, options) : new window.Peer(options);
  let connection = null;
  let localStream = link.stream;
  let call = null;
  let timeout = null;
  let iceState = null;
  let extended = false;
  const audio = new Audio();
  audio.autoplay = true;
  const mode = networkMode();
  const voice = relayVoice(audio, events);
  let relayPeer = null;
  let relayHello = null;
  let relayPing = null;
  let relayHeard = 0;
  let relayAt = null;
  link.relay = false;

  // Mostra em que pé está a negociação WebRTC (ajuda a saber se o problema é
  // o código da sala ou a rede).
  function watchIce(conn) {
    let tries = 0;
    const hook = () => {
      const pc = conn.peerConnection;
      if (!pc) {
        if (tries++ < 50) window.setTimeout(hook, 100);
        return;
      }
      const report = () => {
        const state = pc.iceConnectionState;
        iceState = state;
        events.emit('ice', state);
        // Já tentando pelo servidor: o estado da rota direta não apaga essa mensagem.
        if (!link.connected && !relayAt) {
          events.emit('status', link.role === 'host'
            ? `EXPLORADOR TENTANDO CONECTAR — ${ICE_LABELS[state] || state}`
            : `CHAMANDO A SALA — ${ICE_LABELS[state] || state}`);
        }
        if (state === 'failed' && !link.connected && link.role === 'guest' && mode !== 'direta') {
          tryRelay();
        } else if (state === 'failed' && !link.connected && link.role === 'guest') {
          fail('nenhuma rota entre os aparelhos (a rede bloqueou a conexão direta). Tente os dois no mesmo Wi-Fi, ou o PC no roteador do celular');
        }
      };
      pc.addEventListener('iceconnectionstatechange', report);
      report();
    };
    hook();
  }

  function fail(reason) {
    window.clearTimeout(timeout);
    timeout = null;
    window.clearInterval(relayHello);
    relayHello = null;
    if (connection && !link.connected) {
      const stale = connection;
      connection = null;
      stale.close();
    }
    events.emit('error', reason);
  }

  function relaySend(kind, data) {
    if (!relayPeer) return;
    peer.socket?.send({ type: RELAY_TYPE, dst: relayPeer, payload: { qbRelay: kind, data } });
  }

  // Pelo servidor, poucas mensagens por segundo: as do jogo vão juntas a cada
  // RELAY_BATCH_MS, e de posição (pos/op) só a mais nova. Muitas mensagens
  // pequenas seguidas fazem o servidor público derrubar a conexão.
  let batch = [];
  let batchTimer = null;
  function relayQueue(payload) {
    if (payload && (payload.t === 'pos' || payload.t === 'op')) batch = batch.filter((item) => item.t !== payload.t);
    batch.push(payload);
    if (batchTimer) return;
    batchTimer = window.setTimeout(() => {
      batchTimer = null;
      const items = batch;
      batch = [];
      if (items.length) relaySend('batch', items);
    }, RELAY_BATCH_MS);
  }

  function startRelay(other) {
    // Novo explorador (página recarregada = outro id) também conta como conexão nova.
    const fresh = !link.relay || !link.connected || relayPeer !== other;
    relayPeer = other;
    relayHeard = performance.now();
    window.clearInterval(relayHello);
    relayHello = null;
    window.clearTimeout(timeout);
    timeout = null;
    // A tentativa direta para de vez: tudo passa pelo servidor.
    if (connection) {
      const stale = connection;
      connection = null;
      stale.close();
    }
    link.relay = true;
    link.connected = true;
    window.clearInterval(relayPing);
    relayPing = window.setInterval(() => {
      relaySend('ping');
      if (performance.now() - relayHeard > RELAY_SILENCE_MS && link.connected) {
        link.connected = false;
        voice.stop();
        voice.reset();
        events.emit('close');
      }
    }, RELAY_PING_MS);
    if (fresh) {
      events.emit('status', 'CONECTADO PELO SERVIDOR (a rede bloqueou a conexão direta; pode haver um pouco de atraso)');
      events.emit('open');
      // Voz pelo servidor (o explorador liga ao receber 'open'; o operador já começa).
      if (link.role === 'host') startRelayVoice();
    }
  }

  async function startRelayVoice() {
    if (!voice.supported) {
      events.emit('voice', { state: 'off', reason: 'este navegador não toca voz pelo servidor' });
      return false;
    }
    let stream;
    try {
      stream = await microphone();
    } catch {
      events.emit('voice', { state: 'no-mic', reason: 'microfone negado: você ouve, mas não fala' });
      return false;
    }
    return voice.start(stream, (data) => relaySend('voice', data));
  }

  // O explorador pede o plano B: manda 'hello' até o operador responder.
  function tryRelay() {
    if (link.role !== 'guest' || link.connected || relayHello || mode === 'direta') return;
    relayAt = performance.now();
    events.emit('status', 'A REDE BLOQUEOU A CONEXÃO DIRETA — tentando pelo servidor de pareamento...');
    relayPeer = hostId;
    const hello = () => relaySend('hello');
    hello();
    relayHello = window.setInterval(hello, RELAY_HELLO_MS);
  }

  function onRelayMessage(message) {
    const kind = message?.payload?.qbRelay;
    if (!kind || message.type !== RELAY_TYPE) return;
    if (link.role === 'host' && kind === 'hello') {
      startRelay(message.src);
      relaySend('welcome');
      return;
    }
    if (message.src !== relayPeer) return;
    relayHeard = performance.now();
    if (kind === 'welcome' && link.role === 'guest') {
      startRelay(message.src);
      return;
    }
    if (!link.relay) return;
    if (kind === 'data') events.emit('message', message.payload.data);
    else if (kind === 'batch') (message.payload.data || []).forEach((item) => events.emit('message', item));
    else if (kind === 'voice') voice.receive(message.payload.data || {});
    else if (kind === 'bye' && link.connected) {
      link.connected = false;
      voice.stop();
      voice.reset();
      events.emit('close');
    }
  }
  peer.socket?.on('message', onRelayMessage);

  function attach(conn) {
    if (connection && connection !== conn) connection.close();
    connection = conn;
    watchIce(conn);
    conn.on('open', () => {
      if (link.relay && link.role === 'guest') {
        // Já está no plano B: fica nele (trocar no meio confunde a voz).
        conn.close();
        return;
      }
      window.clearTimeout(timeout);
      timeout = null;
      window.clearInterval(relayHello);
      relayHello = null;
      link.connected = true;
      events.emit('open');
    });
    conn.on('data', (payload) => events.emit('message', payload));
    conn.on('close', () => {
      if (connection !== conn) return;
      const was = link.connected;
      link.connected = false;
      if (was) events.emit('close');
    });
    conn.on('error', (error) => events.emit('error', String(error?.type || error)));
  }

  function playRemote(remoteCall) {
    call = remoteCall;
    remoteCall.on('stream', (stream) => {
      audio.srcObject = stream;
      audio.play().catch(() => events.emit('voice', { state: 'blocked', reason: 'clique na página para liberar o áudio' }));
      events.emit('voice', { state: 'on' });
    });
    remoteCall.on('close', () => events.emit('voice', { state: 'off', reason: 'chamada encerrada' }));
  }

  async function microphone() {
    if (localStream) return localStream;
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    return localStream;
  }

  // O explorador fica esperando no máximo CONNECT_TIMEOUT_MS, contados desde o
  // pedido ao servidor de pareamento.
  if (link.role === 'guest') {
    const onTimeout = () => {
      if (link.connected) return;
      // A sala respondeu mas a rota direta não fechou: plano B pelo servidor.
      if (peer.open && mode !== 'direta' && !relayAt) {
        tryRelay();
        timeout = window.setTimeout(onTimeout, CONNECT_TIMEOUT_MS);
        return;
      }
      // Ainda negociando a rota (às vezes o TURN demora): espera mais 20 s, uma vez.
      // Pelo servidor ainda sem resposta: espera mais uma vez antes de desistir.
      if (peer.open && relayAt && !extended) {
        extended = true;
        events.emit('status', 'TENTANDO PELO SERVIDOR — o operador ainda não respondeu, esperando mais 20 s');
        timeout = window.setTimeout(onTimeout, CONNECT_TIMEOUT_MS);
        return;
      }
      if (iceState === 'checking' && !extended && !relayAt) {
        extended = true;
        events.emit('status', 'CHAMANDO A SALA — a rota está demorando, esperando mais 20 s');
        timeout = window.setTimeout(onTimeout, CONNECT_TIMEOUT_MS);
        return;
      }
      let reason = 'o servidor de pareamento não respondeu em 20 s (sem internet ou bloqueado nesta rede)';
      if (peer.open && relayAt) {
        // Nem a conexão direta nem o plano B: o 'hello' pelo servidor ficou sem resposta.
        reason = 'o operador não respondeu (nem pela conexão direta, nem pelo servidor). Confira se ele clicou em SER O OPERADOR com o mesmo código e recarregue as duas páginas (Ctrl+Shift+R)';
      } else if (peer.open) {
        reason = 'a sala respondeu, mas a rede não deixou a conexão fechar (Wi-Fi bloqueando WebRTC). Tente os dois no mesmo Wi-Fi ou o PC no roteador do celular. No mesmo navegador, use duas abas com ?transporte=local';
      }
      fail(reason);
    };
    timeout = window.setTimeout(onTimeout, CONNECT_TIMEOUT_MS);
  }

  peer.on('open', () => {
    events.emit('status', link.role === 'host' ? 'SALA ABERTA — ESPERANDO O EXPLORADOR' : 'PROCURANDO A SALA');
    // JSON puro: as mensagens já são objetos simples; evita o empacotamento
    // binário, que dá problema em alguns navegadores.
    if (link.role !== 'guest' || link.connected) return;
    if (mode === 'relay') {
      tryRelay();
      return;
    }
    if (!connection) attach(peer.connect(hostId, { reliable: true, serialization: 'json' }));
    // Não espera os 20 s inteiros: se em ~6 s a rota direta não abriu, tenta o
    // plano B pelo servidor ao mesmo tempo (o que abrir primeiro fica). No Quest
    // a negociação pode ficar "negociando a rota" para sempre.
    if (mode !== 'direta') {
      window.setTimeout(() => {
        if (!link.connected) tryRelay();
      }, RELAY_AFTER_MS);
    }
  });
  peer.on('connection', (conn) => {
    if (link.role !== 'host') return;
    // Já no plano B com o explorador respondendo: fica nele (o explorador também fica).
    if (link.relay && link.connected && performance.now() - relayHeard < RELAY_SILENCE_MS) {
      conn.on('open', () => conn.close());
      return;
    }
    // Explorador voltou pela conexão direta: ela substitui o plano B.
    conn.on('open', () => {
      if (!link.relay) return;
      link.relay = false;
      relayPeer = null;
      window.clearInterval(relayPing);
      voice.stop();
    });
    attach(conn);
  });
  // O operador atende a chamada de voz do explorador com o próprio microfone.
  peer.on('call', async (incoming) => {
    try {
      incoming.answer(await microphone());
    } catch {
      incoming.answer();
      events.emit('voice', { state: 'no-mic', reason: 'microfone negado: você ouve, mas não fala' });
    }
    playRemote(incoming);
  });
  peer.on('error', (error) => {
    const type = error?.type || String(error);
    if (type === 'unavailable-id') events.emit('error', 'código de sala em uso');
    else if (type === 'peer-unavailable') fail('sala não encontrada: confira o código e se o console do operador continua aberto');
    else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') {
      // Já tinha falado com o servidor: a conexão caiu no meio. Reconecta e
      // continua tentando (o tempo limite do explorador ainda vale).
      if (everOpen && !peer.destroyed) {
        if (!link.connected) events.emit('status', 'A CONEXÃO COM O SERVIDOR DE PAREAMENTO CAIU — reconectando...');
        scheduleReconnect();
      } else {
        fail('sem contato com o servidor de pareamento (a rede bloqueou o servidor do PeerJS)');
      }
    }
    else events.emit('error', type);
  });
  let everOpen = false;
  let reconnectTimer = null;
  let reconnectDelay = 1000;
  function scheduleReconnect() {
    if (reconnectTimer || peer.destroyed) return;
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      if (peer.destroyed || !peer.disconnected) return;
      try {
        peer.reconnect();
      } catch {
        // tenta de novo abaixo
      }
      reconnectDelay = Math.min(8000, reconnectDelay * 2);
      if (peer.disconnected) scheduleReconnect();
    }, reconnectDelay);
  }
  peer.on('open', () => {
    everOpen = true;
    reconnectDelay = 1000;
  });
  peer.on('disconnected', () => scheduleReconnect());

  link.send = (payload) => {
    if (link.relay) relayQueue(payload);
    else if (connection?.open) connection.send(payload);
  };
  // O explorador liga para o operador (o operador atende em peer.on('call')).
  link.startVoice = async () => {
    let stream;
    try {
      stream = await microphone();
    } catch {
      events.emit('voice', { state: 'no-mic', reason: 'microfone negado' });
      return false;
    }
    if (link.relay) return voice.start(stream, (data) => relaySend('voice', data));
    if (link.role === 'guest') playRemote(peer.call(hostId, stream));
    return true;
  };
  link.setMuted = (muted) => {
    localStream?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
  };
  link.close = () => {
    window.clearTimeout(timeout);
    window.clearTimeout(reconnectTimer);
    window.clearTimeout(batchTimer);
    window.clearInterval(relayHello);
    window.clearInterval(relayPing);
    if (link.relay) relaySend('bye');
    voice.stop();
    call?.close();
    connection?.close();
    peer.destroy();
  };
  window.addEventListener('beforeunload', link.close);
  return link;
}
