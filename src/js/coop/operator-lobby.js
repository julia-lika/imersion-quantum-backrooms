// Modo duo, lado do OPERADOR, dentro do jogo: ele fica no lobby (desktop com
// WASD e mouse, ou VR) e não desce. Sobre o balcão, um monitor mostra o andar
// do explorador, a IA e a sala; a VARREDURA é um botão no fundo do salão: é
// preciso correr até lá para apertar (E, clique ou encostar a mão no VR).
// A lógica de rede e do mundo fica em coop-host.js.
import { STUDY_STORAGE_KEY, createCoopHost, phaseName } from './coop-host.js?v=20261203-hud1';
import { drawOperatorMap } from './operator-map.js?v=20261202-duo1';
import { normalizeRoomCode } from './coop-net.js?v=20261203-relay4';
import { COOP } from './coop-world.js?v=20261203-hud1';
import { createAvatar, placeAvatar } from './coop-avatar.js?v=20261203-hazmat1';
import { STATION_Z, keepStations } from './coop-lobby.js?v=20261202-lobby1';
import './operator-corridor.js?v=20261203-hud1';

const PEERJS_URL = 'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js';
const $ = (id) => document.getElementById(id);

// Monitor no lugar da placa de boas-vindas (sobre o balcão, de frente para o
// spawn). Botão da varredura no fundo do salão, perto da estação do QPS.
// Telão: 2,4 m de largura, preso à frente do balcão, de frente para o spawn.
const MONITOR = { cellX: 3.15, cellZ: 1.95, y: 1.72, width: 2.4, rotation: -90 };
// Totem da VARREDURA onde ficava a mesa do QPS (parede esquerda, fundo); ele
// ocupa as duas células da mesa antiga.
const STATION = { x: 1.25, z: 9.6 };
const STATION_CELLS = [[1, 9], [1, 10]];
// A mesa do QPS passa a ser a da antiga estação do Q-LINK, mais perto do computador.
const QPS_DESK = { x: 1.34, z: STATION_Z.qlink, y: 0.728 };
// O telão de slides sai da frente da janela (parede do fundo) para a parede esquerda.
const SLIDES_CELL_Z = 7.2;
const SLIDES_Y = 1.6;
// Tamanho lógico do desenho; a textura tem 1,6x mais pixels para ficar nítida
// no headset.
const CANVAS_W = 1280;
const CANVAS_H = 800;
const SCREEN_SCALE = 1.6;
// Botão do microfone num poste ao lado do telão (o operador não tem Q-LINK).
const MIC = { cellX: 2.35, cellZ: 3.25 };
const MIC_DISTANCE = 1.3;
const PRESS_DISTANCE = 1.7;
const TOUCH_RADIUS = 0.24;
const REDRAW_MS = 160;

let host = null;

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

function scene() {
  return document.querySelector('a-scene');
}

function hint(text) {
  scene()?.emit('interaction-hint', { text });
}

function regionOf(state, point) {
  if (!point) return '--';
  let best = null;
  state.regions.forEach((region) => {
    const dx = Math.max(region.minX - point.x, 0, point.x - region.maxX);
    const dz = Math.max(region.minZ - point.z, 0, point.z - region.maxZ);
    const d = Math.hypot(dx, dz);
    if (!best || d < best.d) best = { d, label: region.label };
  });
  return best?.label || '?';
}

function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  String(text).split(/\s+/).forEach((word) => {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  });
  if (line) lines.push(line);
  return lines;
}

function toggleMute() {
  if (!host) return;
  const muted = host.toggleMute();
  window.quantumCoop.muted = muted;
  scene()?.emit('coop-mute-changed', { muted });
  hint(muted ? 'MICROFONE MUDO — O explorador não ouve você. Aperte V para falar.' : 'MICROFONE ABERTO — O explorador ouve você.');
}

// ---------- monitor e botão (um componente na cena) ----------
AFRAME.registerComponent('operator-lobby', {
  // guest: o explorador que chegou à sala do operador vê o mesmo telão, o
  // totem da varredura e o microfone, só que sem usar (são do operador).
  schema: { guest: { default: false } },

  init() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_W * SCREEN_SCALE;
    this.canvas.height = CANVAS_H * SCREEN_SCALE;
    this.ctx = this.canvas.getContext('2d');
    this.lastDraw = 0;
    this.lastPress = 0;
    this.touching = { left: false, right: false };
    this.micTouching = { left: false, right: false };
    this.lastMicPress = 0;
    this.micWorld = new THREE.Vector3();
    this.flashUntil = 0;
    this.head = new THREE.Vector3();
    this.buttonWorld = new THREE.Vector3();
    this.buildMonitor();
    this.buildStation();
    this.buildMic();
    this.onWorld = ({ detail }) => this.placeInLobby(Boolean(detail?.lobby));
    if (this.data.guest) {
      this.el.sceneEl.addEventListener('maze-world-updated', this.onWorld);
      this.placeInLobby(Boolean(window.quantumWorld && window.quantumPlayer?.floor === 0));
      return;
    }
    // O explorador aparece aqui quando chega à sala do operador.
    this.explorerAvatar = createAvatar();
    this.el.appendChild(this.explorerAvatar);
    this.lastPose = 0;

    this.onKey = (event) => {
      if (event.code !== 'KeyE' || event.repeat || !this.el.object3D.visible) return;
      if (event.target instanceof HTMLInputElement) return;
      if (this.distanceToButton() < PRESS_DISTANCE) this.press('tecla');
      else if (this.distanceTo(this.micButton) < MIC_DISTANCE) this.pressMic();
    };
    this.onMicClick = () => {
      if (this.distanceTo(this.micButton) < MIC_DISTANCE + 0.8) this.pressMic();
      else hint('MICROFONE — Chegue mais perto do botão (ou aperte V).');
    };
    this.onMuteChanged = () => this.drawMic();
    this.onClick = () => {
      if (this.distanceToButton() < PRESS_DISTANCE + 0.6) this.press('clique');
      else hint('VARREDURA — Chegue mais perto do botão.');
    };
    this.el.sceneEl.addEventListener('maze-world-updated', this.onWorld);
    window.addEventListener('keydown', this.onKey);
    this.button.addEventListener('click', this.onClick);
    this.micButton.addEventListener('click', this.onMicClick);
    this.el.sceneEl.addEventListener('coop-mute-changed', this.onMuteChanged);
    this.placeInLobby(Boolean(window.quantumWorld && window.quantumPlayer?.floor === 0));
  },

  remove() {
    this.el.sceneEl.removeEventListener('maze-world-updated', this.onWorld);
    if (this.data.guest) return;
    window.removeEventListener('keydown', this.onKey);
    this.el.sceneEl.removeEventListener('coop-mute-changed', this.onMuteChanged);
  },

  // Poste com o botão do microfone: encostar a mão (VR), clicar ou E por perto.
  buildMic() {
    const mic = document.createElement('a-entity');
    const post = document.createElement('a-cylinder');
    post.setAttribute('radius', 0.035);
    post.setAttribute('height', 1.0);
    post.setAttribute('position', '0 0.5 0');
    post.setAttribute('material', 'color: #23262a; metalness: 0.55; roughness: 0.4');
    mic.appendChild(post);
    const plate = document.createElement('a-cylinder');
    plate.setAttribute('radius', 0.13);
    plate.setAttribute('height', 0.03);
    plate.setAttribute('position', '0 1.01 0');
    plate.setAttribute('material', 'color: #15171a; metalness: 0.5; roughness: 0.45');
    mic.appendChild(plate);
    const button = document.createElement('a-cylinder');
    button.classList.add('clickable');
    button.setAttribute('radius', 0.09);
    button.setAttribute('height', 0.05);
    button.setAttribute('position', '0 1.045 0');
    mic.appendChild(button);
    this.micButton = button;
    this.micCanvas = document.createElement('canvas');
    this.micCanvas.width = 384;
    this.micCanvas.height = 160;
    this.micTexture = new THREE.CanvasTexture(this.micCanvas);
    if ('colorSpace' in this.micTexture) this.micTexture.colorSpace = THREE.SRGBColorSpace;
    this.micLabel = new THREE.Mesh(
      new THREE.PlaneGeometry(0.48, 0.2),
      new THREE.MeshBasicMaterial({ map: this.micTexture, transparent: true, toneMapped: false, side: THREE.DoubleSide }),
    );
    this.micLabel.position.set(0, 1.3, 0);
    mic.object3D.add(this.micLabel);
    this.el.appendChild(mic);
    this.mic = mic;
    this.drawMic();
  },

  drawMic() {
    const muted = Boolean(host?.muted);
    const color = muted ? '#ff4d5e' : '#39ff88';
    this.micButton.setAttribute('material', `color: ${color}; emissive: ${color}; emissiveIntensity: 0.6`);
    const ctx = this.micCanvas.getContext('2d');
    ctx.clearRect(0, 0, 384, 160);
    ctx.fillStyle = 'rgba(4, 8, 6, 0.86)';
    ctx.fillRect(0, 0, 384, 160);
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, 378, 154);
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    ctx.font = 'bold 40px "Courier New", monospace';
    ctx.fillText(muted ? 'MIC MUDO' : 'MIC ABERTO', 192, 66);
    ctx.font = '22px "Courier New", monospace';
    ctx.fillStyle = '#d8bc75';
    ctx.fillText('ENCOSTE, CLIQUE, E OU V', 192, 118);
    this.micTexture.needsUpdate = true;
  },

  pressMic() {
    const now = performance.now();
    if (now - this.lastMicPress < 600) return;
    this.lastMicPress = now;
    toggleMute();
  },

  buildMonitor() {
    const monitor = document.createElement('a-entity');
    const height = MONITOR.width * (CANVAS_H / CANVAS_W);
    const frame = document.createElement('a-box');
    frame.setAttribute('width', MONITOR.width + 0.08);
    frame.setAttribute('height', height + 0.08);
    frame.setAttribute('depth', 0.05);
    frame.setAttribute('position', '0 0 -0.03');
    frame.setAttribute('material', 'color: #15171a; metalness: 0.5; roughness: 0.45');
    monitor.appendChild(frame);
    const stand = document.createElement('a-cylinder');
    stand.setAttribute('radius', 0.035);
    stand.setAttribute('height', 0.62);
    stand.setAttribute('position', `0 ${-height / 2 - 0.3} -0.05`);
    stand.setAttribute('material', 'color: #15171a; metalness: 0.6; roughness: 0.4');
    monitor.appendChild(stand);
    this.texture = new THREE.CanvasTexture(this.canvas);
    if ('colorSpace' in this.texture) this.texture.colorSpace = THREE.SRGBColorSpace;
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(MONITOR.width, height),
      new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }),
    );
    monitor.object3D.add(screen);
    const glow = document.createElement('a-entity');
    glow.setAttribute('light', 'type: point; color: #8fd8ff; intensity: 0.35; distance: 3');
    glow.setAttribute('position', '0 0 0.4');
    monitor.appendChild(glow);
    this.el.appendChild(monitor);
    this.monitor = monitor;
  },

  buildStation() {
    const station = document.createElement('a-entity');
    const pedestal = document.createElement('a-cylinder');
    pedestal.setAttribute('radius', 0.26);
    pedestal.setAttribute('height', 0.96);
    pedestal.setAttribute('position', '0 0.48 0');
    pedestal.setAttribute('material', 'color: #23262a; metalness: 0.55; roughness: 0.4');
    station.appendChild(pedestal);
    const rim = document.createElement('a-cylinder');
    rim.setAttribute('radius', 0.2);
    rim.setAttribute('height', 0.03);
    rim.setAttribute('position', '0 0.975 0');
    rim.setAttribute('material', 'color: #e8c547; metalness: 0.3; roughness: 0.5');
    station.appendChild(rim);
    const button = document.createElement('a-cylinder');
    button.classList.add('clickable');
    button.setAttribute('radius', 0.15);
    button.setAttribute('height', 0.07);
    button.setAttribute('position', '0 1.02 0');
    button.setAttribute('material', 'color: #39ff88; emissive: #39ff88; emissiveIntensity: 0.6');
    station.appendChild(button);
    this.button = button;

    this.labelCanvas = document.createElement('canvas');
    this.labelCanvas.width = 512;
    this.labelCanvas.height = 256;
    this.labelTexture = new THREE.CanvasTexture(this.labelCanvas);
    if ('colorSpace' in this.labelTexture) this.labelTexture.colorSpace = THREE.SRGBColorSpace;
    this.label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.8, 0.4),
      new THREE.MeshBasicMaterial({ map: this.labelTexture, transparent: true, toneMapped: false, side: THREE.DoubleSide }),
    );
    this.label.position.set(0, 1.62, 0);
    station.object3D.add(this.label);

    const light = document.createElement('a-entity');
    light.setAttribute('light', 'type: point; color: #39ff88; intensity: 0.5; distance: 2.6');
    light.setAttribute('position', '0 1.3 0');
    station.appendChild(light);
    this.stationLight = light;
    this.el.appendChild(station);
    this.station = station;
    this.labelState = '';
  },

  placeInLobby(lobby) {
    this.el.object3D.visible = lobby;
    const world = window.quantumWorld;
    if (!lobby || !world) return;
    const at = (cell) => world.origin + cell * world.cellSize;
    this.monitor.object3D.position.set(at(MONITOR.cellX), MONITOR.y, at(MONITOR.cellZ));
    this.monitor.object3D.rotation.set(0, THREE.MathUtils.degToRad(MONITOR.rotation), 0);
    this.station.object3D.position.set(at(STATION.x), 0, at(STATION.z));
    this.mic.object3D.position.set(at(MIC.cellX), 0, at(MIC.cellZ));
    this.hideWelcomeSign();
  },

  // A placa de boas-vindas (FASE 0 // LOBBY) dá lugar ao telão. O Q-LINK e o
  // Visor Zeta não servem para o operador: somem as mesas desses dois e as placas.
  hideWelcomeSign() {
    document.querySelectorAll('[terminal-panel]').forEach((el) => {
      const title = el.getAttribute('terminal-panel')?.title || '';
      if (/FASE 0|ESTAÇÃO 1|ESTAÇÃO 2|PAREDE DE TREINO|ENTIDADE|SAÍDA|ÁGUA DE AMÊNDOA/.test(title)) el.object3D.visible = false;
    });
    // As paredes de treino (salto de fase e visor) também não servem no duo.
    document.querySelectorAll('[training-wall]').forEach((el) => el.parentNode?.removeChild(el));
    // Só uma mesa fica: a da antiga estação do Q-LINK, perto do computador,
    // agora com o QPS (é ele que, conectado no computador, liga o mapa).
    keepStations([STATION_Z.qlink]);
    // Nem a Água de Amêndoa de treino: o operador não perde sanidade.
    document.querySelectorAll('[data-item="qlink"], [data-item="visor"], [data-item="almond-water"]').forEach((el) => el.remove());
    // O explorador na sala não pega o QPS do operador.
    if (this.data.guest) document.querySelectorAll('[data-item="qps"]').forEach((el) => el.remove());
    const world = window.quantumWorld;
    if (!world) return;
    const at = (cell) => world.origin + cell * world.cellSize;
    // O pedestal da varredura é sólido (como os móveis do lobby).
    STATION_CELLS.forEach(([x, z]) => { if (Array.isArray(world.maze[z])) world.maze[z][x] = 'F'; });
    const qps = document.querySelector('[data-item="qps"]');
    if (qps && !qps.dataset.consumed && qps.dataset.operatorDesk !== 'true') {
      qps.dataset.operatorDesk = 'true';
      qps.setAttribute('position', { x: at(QPS_DESK.x), y: QPS_DESK.y, z: at(QPS_DESK.z) });
    }
    document.querySelectorAll('[terminal-panel]').forEach((el) => {
      const panel = el.getAttribute('terminal-panel');
      if (!/ESTAÇÃO 3/.test(panel?.title || '') || el.dataset.operatorDesk === 'true') return;
      el.dataset.operatorDesk = 'true';
      const position = el.getAttribute('position');
      el.setAttribute('position', { x: position.x, y: position.y, z: at(QPS_DESK.z) });
      el.setAttribute('terminal-panel', {
        title: 'QPS // TUTORIAL',
        subtitle: 'O CHIP QUÂNTICO',
        body: 'O chip é o QPS. Ele mede o labirinto do explorador.\\n\\n1. Pegue o chip nesta mesa.\\n2. Conecte no COMPUTADOR do balcão (clique, E ou encoste a mão).\\n3. A estática do telão some e ele mostra o mapa do explorador.',
      });
    });
    const slides = document.querySelector('[quantum-slides]');
    if (slides && slides.dataset.operatorWall !== 'true') {
      slides.dataset.operatorWall = 'true';
      // Mesma altura do telão no lobby solo (LOBBY_SLIDES.y).
      slides.setAttribute('position', { x: at(0.5) + 0.03, y: SLIDES_Y, z: at(SLIDES_CELL_Z) });
      slides.setAttribute('rotation', { x: 0, y: 90, z: 0 });
    }
  },

  distanceToButton() {
    return this.distanceTo(this.button);
  },

  distanceTo(el) {
    const head = document.getElementById('player-head');
    if (!head) return Infinity;
    head.object3D.getWorldPosition(this.head);
    el.object3D.getWorldPosition(this.buttonWorld);
    return Math.hypot(this.head.x - this.buttonWorld.x, this.head.z - this.buttonWorld.z);
  },

  press(source) {
    const now = performance.now();
    if (now - this.lastPress < 600 || !host) return;
    this.lastPress = now;
    const result = host.scan();
    window.coopOperatorStats = { presses: (window.coopOperatorStats?.presses ?? 0) + 1, last: result, source };
    if (result.ok) {
      this.flashUntil = now + 900;
      this.el.sceneEl.emit('screen-effect', { type: 'flash', color: '#39ff88', duration: 400, peak: 0.25 });
      hint('VARREDURA FEITA — A IA perdeu a vez e o explorador está livre.');
    } else if (result.reason === 'recarregando') {
      hint(`VARREDURA RECARREGANDO — Pronta em ${Math.ceil(host.scanCooldown() / 1000)} segundos.`);
    } else {
      hint('VARREDURA — O explorador ainda não entrou.');
    }
  },

  tick(time) {
    if (this.data.guest) {
      this.guestTick(time);
      return;
    }
    if (!host || !this.el.object3D.visible) return;
    this.updateHands();
    this.faceLabel();
    this.updateAvatars(time);
    if (time - this.lastDraw < REDRAW_MS) return;
    this.lastDraw = time;
    if (window.quantumWorld?.maze[STATION_CELLS[0][1]]?.[STATION_CELLS[0][0]] !== 'F') this.placeInLobby(true);
    this.hideWelcomeSign();
    this.drawMonitor(performance.now());
    this.drawStation(performance.now());
  },

  guestTick(time) {
    if (!this.el.object3D.visible) return;
    this.faceLabel();
    if (time - this.lastDraw < 500) return;
    this.lastDraw = time;
    if (window.quantumWorld?.maze[STATION_CELLS[0][1]]?.[STATION_CELLS[0][0]] !== 'F') this.placeInLobby(true);
    this.hideWelcomeSign();
    this.drawGuest(performance.now());
  },

  // O que o explorador vê no telão e no totem quando chega à sala.
  drawGuest(now) {
    const ctx = this.ctx;
    ctx.setTransform(SCREEN_SCALE, 0, 0, SCREEN_SCALE, 0, 0);
    ctx.fillStyle = '#050504';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    ctx.strokeStyle = '#39ff88';
    ctx.lineWidth = 6;
    ctx.strokeRect(20, 20, CANVAS_W - 40, CANVAS_H - 40);
    ctx.textAlign = 'center';
    const blink = Math.floor(now / 500) % 2 === 0;
    ctx.fillStyle = blink ? '#39ff88' : '#1f8a4a';
    ctx.font = 'bold 64px "Courier New", monospace';
    ctx.fillText('EXPLORADOR NA SALA', CANVAS_W / 2, 250);
    ctx.fillStyle = '#ffe69b';
    ctx.font = 'bold 40px "Courier New", monospace';
    ctx.fillText('MISSÃO CUMPRIDA', CANVAS_W / 2, 340);
    ctx.fillStyle = '#d8bc75';
    ctx.font = '30px "Courier New", monospace';
    wrap(ctx, 'O repelente de sorrisos afastou os partygoers do corredor. Os dois agentes estão juntos.', 980)
      .forEach((line, index) => ctx.fillText(line, CANVAS_W / 2, 450 + index * 42));
    ctx.fillStyle = '#8a7a52';
    ctx.font = '24px "Courier New", monospace';
    ctx.fillText(`SALA ${window.quantumCoop?.code || '----'}`, CANVAS_W / 2, CANVAS_H - 70);
    this.texture.needsUpdate = true;
    if (this.labelState === 'guest') return;
    this.labelState = 'guest';
    const label = this.labelCanvas.getContext('2d');
    label.clearRect(0, 0, 512, 256);
    label.fillStyle = 'rgba(4, 8, 6, 0.86)';
    label.fillRect(0, 0, 512, 256);
    label.strokeStyle = '#d8bc75';
    label.lineWidth = 6;
    label.strokeRect(3, 3, 506, 250);
    label.textAlign = 'center';
    label.fillStyle = '#d8bc75';
    label.font = 'bold 64px "Courier New", monospace';
    label.fillText('VARREDURA', 256, 110);
    label.font = '28px "Courier New", monospace';
    label.fillText('BOTÃO DO OPERADOR', 256, 180);
    this.labelTexture.needsUpdate = true;
    this.button.setAttribute('material', 'color: #d8bc75; emissive: #d8bc75; emissiveIntensity: 0.25');
    this.stationLight.setAttribute('light', 'color', '#d8bc75');
  },

  // Manda a posição do operador (o explorador o vê ao chegar) e mostra o
  // explorador quando ele está na sala do operador.
  updateAvatars(time) {
    const world = window.quantumWorld;
    const tracker = document.getElementById('player')?.components['xr-hands'];
    if (!world || !tracker) return;
    const arrived = host.world.state.kind === 'arrival' && host.explorerActive && host.explorerPos;
    this.explorerAvatar.object3D.visible = Boolean(arrived);
    if (arrived) placeAvatar(this.explorerAvatar, world, host.explorerPos);
    if (time - this.lastPose < 150) return;
    this.lastPose = time;
    const head = tracker.head.world;
    const forward = tracker.head.forward;
    host.setOperatorPose({
      x: (head.x - world.origin) / world.cellSize,
      z: (head.z - world.origin) / world.cellSize,
      dirX: forward.x,
      dirZ: forward.z,
    });
    host.setOperatorVr(Boolean(tracker.inVr));
  },

  // VR: encostar a mão no botão aperta (só na borda: encostar de novo repete).
  updateHands() {
    const tracker = document.getElementById('player')?.components['xr-hands'];
    if (!tracker) return;
    this.button.object3D.getWorldPosition(this.buttonWorld);
    ['left', 'right'].forEach((side) => {
      const hand = tracker.hands?.[side];
      const touching = Boolean(hand?.tracked && hand.world && hand.world.distanceTo(this.buttonWorld) < TOUCH_RADIUS);
      if (touching && !this.touching[side]) this.press('mão');
      this.touching[side] = touching;
    });
    this.micButton.object3D.getWorldPosition(this.micWorld);
    ['left', 'right'].forEach((side) => {
      const hand = tracker.hands?.[side];
      const touching = Boolean(hand?.tracked && hand.world && hand.world.distanceTo(this.micWorld) < TOUCH_RADIUS * 0.8);
      if (touching && !this.micTouching[side]) this.pressMic();
      this.micTouching[side] = touching;
    });
  },

  faceLabel() {
    const head = document.getElementById('player-head');
    if (!head) return;
    head.object3D.getWorldPosition(this.head);
    this.station.object3D.getWorldPosition(this.buttonWorld);
    this.label.rotation.y = Math.atan2(this.head.x - this.buttonWorld.x, this.head.z - this.buttonWorld.z);
    this.mic.object3D.getWorldPosition(this.buttonWorld);
    this.micLabel.rotation.y = Math.atan2(this.head.x - this.buttonWorld.x, this.head.z - this.buttonWorld.z);
  },

  drawStation(now) {
    const cooldown = host.scanCooldown();
    const playing = host.playing();
    const flash = now < this.flashUntil;
    const stateKey = `${flash}|${playing}|${Math.ceil(cooldown / 1000)}`;
    if (stateKey === this.labelState) return;
    this.labelState = stateKey;
    const ready = cooldown <= 0 && playing;
    const color = flash ? '#ffffff' : (ready ? '#39ff88' : (cooldown > 0 ? '#ff4d5e' : '#d8bc75'));
    this.button.setAttribute('material', `color: ${color}; emissive: ${color}; emissiveIntensity: ${ready || flash ? 0.8 : 0.25}`);
    this.stationLight.setAttribute('light', 'color', color);
    const ctx = this.labelCanvas.getContext('2d');
    ctx.clearRect(0, 0, 512, 256);
    ctx.fillStyle = 'rgba(4, 8, 6, 0.86)';
    ctx.fillRect(0, 0, 512, 256);
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 506, 250);
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    ctx.font = 'bold 64px "Courier New", monospace';
    ctx.fillText('VARREDURA', 256, 92);
    ctx.font = 'bold 34px "Courier New", monospace';
    let line = 'PRONTA — APERTE';
    if (flash) line = 'FEITA!';
    else if (cooldown > 0) line = `RECARREGANDO ${Math.ceil(cooldown / 1000)} s`;
    else if (!playing) line = 'SEM EXPLORADOR';
    ctx.fillText(line, 256, 158);
    ctx.font = '24px "Courier New", monospace';
    ctx.fillStyle = '#d8bc75';
    ctx.fillText('E, CLIQUE OU ENCOSTE A MÃO', 256, 214);
    this.labelTexture.needsUpdate = true;
  },

  drawMonitor(now) {
    const ctx = this.ctx;
    ctx.setTransform(SCREEN_SCALE, 0, 0, SCREEN_SCALE, 0, 0);
    const state = host.world.state;
    ctx.fillStyle = '#050504';
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    const mapSize = 760;
    drawOperatorMap(ctx, state, { x: 20, y: 20, size: mapSize }, now);
    // Sem o QPS conectado no computador, o telão fica em estática.
    const linked = Boolean(window.quantumPlayer?.qpsLinked);
    if (!linked) {
      const step = window.quantumPlayer?.gear?.qps
        ? 'PASSO 2: CONECTE O QPS NO COMPUTADOR DO BALCÃO'
        : 'PASSO 1: PEGUE O QPS NA MESA DA PAREDE ESQUERDA';
      drawStatic(ctx, 20, 20, mapSize, mapSize, 'SEM SINAL DO QPS', step);
    } else if (window.coopCorridorThreat) drawInterference(ctx, 20, 20, mapSize, mapSize);

    const playing = host.playing();
    if (!playing) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.fillRect(20, 20, mapSize, mapSize);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#d8bc75';
      ctx.font = 'bold 34px "Courier New", monospace';
      ctx.fillText('CÓDIGO DA SALA', 400, 290);
      ctx.fillStyle = '#ffe69b';
      ctx.font = 'bold 150px "Courier New", monospace';
      ctx.fillText(host.code, 400, 440);
      ctx.font = '28px "Courier New", monospace';
      ctx.fillStyle = '#d8bc75';
      const waiting = host.connected()
        ? 'EXPLORADOR CONECTADO — ESPERANDO ELE ENTRAR NO JOGO'
        : 'O EXPLORADOR DIGITA ESTE CÓDIGO NA TELA INICIAL';
      wrap(ctx, waiting, 680).forEach((line, index) => ctx.fillText(line, 400, 520 + index * 38));
    }

    // Painel lateral.
    const x = 806;
    const w = CANVAS_W - x - 20;
    let y = 50;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe69b';
    ctx.font = 'bold 25px "Courier New", monospace';
    ctx.fillText('QPS // MAPA DO EXPLORADOR', x, y);
    y += 42;
    ctx.font = '24px "Courier New", monospace';
    ctx.fillStyle = '#d8bc75';
    ctx.fillText(`SALA ${host.code}`, x, y);
    y += 34;
    ctx.font = '20px "Courier New", monospace';
    wrap(ctx, host.status, w).slice(0, 2).forEach((line) => { ctx.fillText(line, x, y); y += 26; });
    y += 6;
    ctx.fillText(`VOZ: ${host.voice}`, x, y);
    y += 28;
    ctx.fillStyle = host.explorerMuted ? '#ff4d5e' : '#39ff88';
    ctx.fillText(`MIC DO EXPLORADOR: ${host.explorerMuted ? 'MUDO' : 'ABERTO'}`, x, y);
    y += 28;
    ctx.fillStyle = host.muted ? '#ff4d5e' : '#d8bc75';
    ctx.fillText(`SEU MIC: ${host.muted ? 'MUDO' : 'ABERTO'} (botão ao lado / V)`, x, y);
    y += 40;

    ctx.fillStyle = '#d8bc75';
    ctx.font = 'bold 24px "Courier New", monospace';
    const door = state.doorCandidates[state.door];
    ctx.fillText(phaseName(state.floor), x, y);
    y += 32;
    ctx.font = '22px "Courier New", monospace';
    ctx.fillText(`PORTA: ${door ? regionOf(state, door) : '--'} (ciano)`, x, y);
    y += 30;
    ctx.fillText(`EXPLORADOR: ${playing ? regionOf(state, state.explorer) : '--'}`, x, y);
    y += 30;
    ctx.fillText(`PAREDES DA IA: ${state.aiWalls.length}`, x, y);
    y += 30;
    const push = host.world.pressure(now);
    const levels = ['CALMA', 'ATENTA', 'AGRESSIVA', 'IMPLACÁVEL'];
    const level = levels[Math.min(levels.length - 1, Math.floor(push / 0.5))];
    ctx.fillStyle = push >= 1 ? '#ff4d5e' : push >= 0.5 ? '#ffb347' : '#d8bc75';
    ctx.fillText(`IA: ${level}`, x, y);
    ctx.fillStyle = '#d8bc75';
    y += 40;

    // Alertas da IA (o que o explorador não vê).
    const alerts = [];
    state.pending.forEach((item) => {
      const left = Math.max(0, (item.at - now) / 1000).toFixed(1);
      alerts.push({
        color: item.kind === 'cage' ? '#c45cff' : '#ff4d5e',
        text: item.kind === 'cage'
          ? `IA VAI CERCAR O EXPLORADOR EM ${left} s (${Math.round(item.p * 100)}%)`
          : `SUPERPOSIÇÃO EM ${item.label}: COLAPSA EM ${left} s`,
      });
    });
    if (state.cage) {
      const left = Math.max(0, Math.ceil((state.cage.since + COOP.cageLifeMs - now) / 1000));
      alerts.push({ color: '#ff4d5e', text: `EXPLORADOR CERCADO: varredura ou ${left} s até a jaula sumir` });
    }
    if (state.kind === 'lobby') alerts.push({ color: '#d8bc75', text: 'O explorador está no lobby dele: a porta leva à FASE 1' });
    if (state.kind === 'arrival') alerts.push({ color: '#39ff88', text: 'O EXPLORADOR CHEGOU À SUA SALA!' });
    ctx.font = 'bold 22px "Courier New", monospace';
    alerts.slice(0, 3).forEach((alert) => {
      const blink = Math.floor(now / 350) % 2 === 0;
      ctx.fillStyle = blink ? alert.color : '#5a2a30';
      wrap(ctx, `⚠ ${alert.text}`, w).forEach((line) => { ctx.fillText(line, x, y); y += 28; });
      y += 4;
    });
    if (!alerts.length) {
      ctx.fillStyle = '#6f613f';
      ctx.fillText('IA: sem jogada marcada', x, y);
      y += 32;
    }
    y += 8;

    // Varredura: fica no fundo do salão.
    const cooldown = host.scanCooldown();
    ctx.fillStyle = cooldown > 0 ? '#ff4d5e' : (playing ? '#39ff88' : '#6f613f');
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText(cooldown > 0 ? `VARREDURA: ${Math.ceil(cooldown / 1000)} s` : 'VARREDURA: PRONTA', x, y);
    y += 14;
    ctx.fillStyle = '#2a261a';
    ctx.fillRect(x, y, w, 12);
    ctx.fillStyle = cooldown > 0 ? '#ff4d5e' : '#39ff88';
    ctx.fillRect(x, y, w * (1 - cooldown / COOP.scanCooldownMs), 12);
    y += 34;
    ctx.fillStyle = '#d8bc75';
    ctx.font = '19px "Courier New", monospace';
    wrap(ctx, 'O botão fica no FUNDO DO SALÃO: corra até lá. Cancela a próxima jogada da IA e desfaz a jaula.', w)
      .forEach((line) => { ctx.fillText(line, x, y); y += 24; });
    y += 12;

    // Últimas linhas do registro.
    ctx.font = '17px "Courier New", monospace';
    ctx.fillStyle = '#8a7a52';
    for (const entry of host.logLines.slice(0, 6)) {
      const lines = wrap(ctx, `${entry.time} ${entry.text}`, w);
      if (y + lines.length * 21 > CANVAS_H - 12) break;
      lines.forEach((line) => { ctx.fillText(line, x, y); y += 21; });
    }
    this.texture.needsUpdate = true;
  },
});

// ---------- tela inicial: SER O OPERADOR ----------
function setStatus(text) {
  const status = $('coop-status');
  if (status) status.textContent = text;
}

async function startOperator() {
  if (host || window.quantumCoop?.active) return;
  const button = $('coop-host');
  button.disabled = true;
  $('coop-connect').disabled = true;
  setStatus('ABRINDO A SALA...');
  try {
    await loadPeerJs();
  } catch (error) {
    setStatus(`ERRO: ${error.message}`);
    button.disabled = false;
    $('coop-connect').disabled = false;
    return;
  }
  window.quantumCoop = { active: true, role: 'operator', code: null, muted: false, toggleMute };
  setStatus('PERMITA O MICROFONE (VOZ E CONEXÃO NA MESMA REDE)...');
  const room = normalizeRoomCode(new URLSearchParams(location.search).get('sala'));
  host = await createCoopHost({
    ...(room.length === 4 ? { code: room } : {}),
    onChange: (kind, payload) => {
      if (kind === 'code') window.quantumCoop.code = payload;
      if (kind === 'log' && window.quantumPlayer?.active) hint(`OPERADOR — ${payload}`);
      if (kind === 'arrival') {
        hint('O EXPLORADOR CHEGOU — Ele está aqui com você!');
        scene()?.emit('screen-effect', { type: 'flash', color: '#39ff88', duration: 900, peak: 0.35 });
      }
    },
  });
  window.quantumCoop.code = host.code;
  window.coopOperator = host;
  $('coop-voice').textContent = `VOZ: ${host.voice}`;
  setStatus(`SALA ${host.code} ABERTA — VOCÊ É O OPERADOR (L OU O BOTÃO ABAIXO BAIXAM O REGISTRO DO ESTUDO)`);
  if ($('coop-study')) $('coop-study').hidden = false;
  $('continue-game').hidden = true;
  // O painel do circuito e a string medida são do modo solo (quântico).
  scene().addEventListener('lobby-entered', () => {
    $('phase-telemetry').hidden = true;
    $('hud').hidden = true;
  });
  const entity = document.createElement('a-entity');
  entity.id = 'operator-lobby';
  entity.setAttribute('operator-lobby', '');
  scene().appendChild(entity);
  // Porta para o corredor escuro, com os botões de fechar e de acender a luz.
  const corridor = document.createElement('a-entity');
  corridor.id = 'operator-corridor';
  corridor.setAttribute('operator-corridor', '');
  scene().appendChild(corridor);
  $('start-game').click();
  $('hud').hidden = true;
}

// ---------- registro do estudo: JSON (tudo) e CSV (uma linha por evento) ----------
function studyData() {
  if (host) return host.exportStudy();
  try {
    return JSON.parse(localStorage.getItem(STUDY_STORAGE_KEY) || 'null');
  } catch {
    return null;
  }
}

function toCsv(study) {
  const columns = ['t_ms', 'fase', 'evento', 'dados'];
  const rows = (study.events || []).map((event) => {
    const { t, phase, type, ...data } = event;
    return [t, phase, type, JSON.stringify(data)];
  });
  const escape = (value) => `"${String(value).replace(/"/g, '""')}"`;
  return [columns, ...rows].map((row) => row.map(escape).join(',')).join('\n');
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function downloadStudy() {
  const study = studyData();
  if (!study) {
    setStatus('AINDA NÃO HÁ REGISTRO DO ESTUDO NESTE APARELHO (ele fica com o operador)');
    return;
  }
  const stamp = (study.startedAt || new Date().toISOString()).replace(/[:.]/g, '-').slice(0, 19);
  const base = `duo-estudo-${stamp}-semente-${study.seed}`;
  download(`${base}.json`, JSON.stringify(study, null, 2), 'application/json');
  download(`${base}.csv`, toCsv(study), 'text/csv');
}

// Mapa do QPS do operador (pulso direito no VR, M no desktop): mostra o
// labirinto do EXPLORADOR, não o lobby do operador. qps-map.js chama isto.
function drawExplorerQps(canvas) {
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const pad = 26;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(4, 12, 7, 0.93)';
  ctx.fillRect(4, 4, width - 8, height - 8);
  ctx.strokeStyle = 'rgba(57, 255, 136, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, width - 8, height - 8);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#39ff88';
  ctx.font = 'bold 28px "Courier New", monospace';
  ctx.fillText('QPS // EXPLORADOR', pad, pad);
  ctx.font = '20px "Courier New", monospace';
  ctx.fillStyle = 'rgba(57, 255, 136, 0.7)';
  const state = host?.world?.state;
  ctx.fillText(state ? phaseName(state.floor).toUpperCase() : 'SEM SALA', pad, pad + 36);
  const size = width - pad * 2;
  if (state) drawOperatorMap(ctx, state, { x: pad, y: pad + 72, size }, performance.now());
  if (window.coopCorridorThreat) drawInterference(ctx, pad, pad + 72, size, size);
  ctx.textBaseline = 'alphabetic';
  if (!host?.playing()) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.fillRect(pad, pad + 72, size, size);
    ctx.fillStyle = '#d8bc75';
    ctx.textAlign = 'center';
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText('ESPERANDO O EXPLORADOR', width / 2, pad + 72 + size / 2);
    ctx.textAlign = 'left';
  }
  ctx.fillStyle = 'rgba(57, 255, 136, 0.7)';
  ctx.font = '18px "Courier New", monospace';
  ctx.fillText('violeta = parede em superposição (%)', pad, height - pad);
}

// Interferência: o partygoer parado na porta aberta do corredor. O mapa
// continua aparecendo, só com uma estática leve por cima e um aviso pequeno.
function drawInterference(ctx, x, y, w, h) {
  ctx.save();
  const step = Math.max(4, Math.round(w / 120));
  for (let py = y; py < y + h; py += step) {
    for (let px = x; px < x + w; px += step) {
      if (Math.random() > 0.35) continue;
      const v = Math.floor(Math.random() * 255);
      ctx.fillStyle = `rgba(${v}, ${v}, ${v}, 0.22)`;
      ctx.fillRect(px, py, step, step);
    }
  }
  // Uma faixa clara que desce devagar, como num monitor velho.
  const band = y + ((performance.now() / 12) % h);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fillRect(x, band, w, Math.max(6, h / 30));
  ctx.fillStyle = '#ff5a4e';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `bold ${Math.round(w / 34)}px "Courier New", monospace`;
  ctx.fillText('INTERFERÊNCIA — FECHE A PORTA', x + 12, y + 10);
  ctx.restore();
}

// Tela sem sinal (QPS ainda não conectado).
function drawStatic(ctx, x, y, w, h, label = 'SEM SINAL', detail = 'FECHE A PORTA DO CORREDOR') {
  ctx.save();
  ctx.fillStyle = '#0b0b0a';
  ctx.fillRect(x, y, w, h);
  const step = Math.max(6, Math.round(w / 90));
  for (let py = y; py < y + h; py += step) {
    for (let px = x; px < x + w; px += step) {
      const v = Math.floor(Math.random() * 120);
      ctx.fillStyle = `rgb(${v}, ${v}, ${v})`;
      ctx.fillRect(px, py, step, step);
    }
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.fillRect(x, y + h / 2 - 50, w, 100);
  ctx.fillStyle = '#ff5a4e';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.round(w / 14)}px "Courier New", monospace`;
  ctx.fillText(label, x + w / 2, y + h / 2 - 12);
  ctx.font = `${Math.round(w / 32)}px "Courier New", monospace`;
  ctx.fillStyle = '#d8bc75';
  wrap(ctx, detail, w - 60).slice(0, 2).forEach((line, index) => ctx.fillText(line, x + w / 2, y + h / 2 + 28 + index * Math.round(w / 26)));
  ctx.restore();
}

function bind() {
  window.quantumOperatorQps = drawExplorerQps;
  $('coop-host')?.addEventListener('click', startOperator);
  const study = $('coop-study');
  study?.addEventListener('click', downloadStudy);
  if (study) study.hidden = !studyData();
  // L baixa o registro do estudo (operador no desktop).
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyL' || event.repeat || window.quantumCoop?.role !== 'operator') return;
    if (event.target instanceof HTMLInputElement) return;
    downloadStudy();
  });
  // operador.html redireciona para cá com ?operador: abre o painel do duo.
  if (new URLSearchParams(location.search).has('operador')) {
    $('coop-panel').hidden = false;
    $('coop-host')?.focus();
  }
}

bind();
