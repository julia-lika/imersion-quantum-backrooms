// Duo, lobby do OPERADOR (estilo FNaF 4): no lugar da porta amarela, a parede
// do fundo tem uma porta e uma janela (o modelo da porta vem com a janela) que
// dão para um corredor de backrooms escuro, que passa de lado, atrás delas (o
// mapa do lobby abre o corredor, ver map-generator.js LOBBY_CORRIDOR).
// Na parede direita, perto da porta, um painel com uma botoeira só: o botão
// VERMELHO fecha/abre a porta (uma chapa de metal desce) e o BRANCO acende as
// luzes do corredor, que piscam como fluorescentes velhas. Porta fechada e luz
// acesa gastam energia da mesma reserva do Visor Zeta do explorador; se ela
// zerar, a porta abre e a luz apaga.
// Desktop: clique no botão (ou E olhando para ele, de perto). VR: encoste a mão.
//
// Em minutos aleatórios um partygoer vem pelo corredor até a porta. Ele só vai
// embora se a porta ficar fechada por 10 s seguidos enquanto ele está lá. Se
// chegar à porta aberta, fica parado no vão encarando o operador e o telão perde
// um pouco do sinal (estática leve por cima do mapa) até a porta ser fechada pelos 10 s.
// ?corredor=rapido: primeira visita em ~15 s e as seguintes a cada ~30 s (testes).
//
// Final do duo: quando o explorador passa da fase 5, ele aparece no corredor,
// do lado de fora, e um bando de partygoers bloqueia a porta (as luzes do
// corredor acendem). Ele borrifa o repelente de sorrisos (repellent-spray.js),
// os partygoers fogem pelo corredor, a porta abre e os dois se encontram.
import { SeamlessLoop } from '../seamless-loop.js?v=20261203-pg2';

const DOOR_MODEL = 'url(assets/models/operator-doorframe.glb)';
const BUTTON_MODEL = 'url(assets/models/retro-button.glb)';
// Painel na parede direita, perto do canto da porta (em células, ao longo de Z).
const PANEL_CELL_Z = 10.1;
const PANEL_SIZE = { width: 0.56, height: 0.52 };
// Botoeira: ~30 cm de altura, um pouco à esquerda no painel (as etiquetas à direita).
const UNIT_HEIGHT = 0.3;
const UNIT_OFFSET = { x: -0.1, y: -0.04 };
const TOUCH_RADIUS = 0.06;
const PRESS_DISTANCE = 1.7;
const DOOR_SECONDS = 0.9;
const MONSTER_MODEL = 'url(assets/models/partygoer.glb)';
const APPROACH_SOUND = 'assets/audio/partygoer-approach.mp3';
const AMBIENCE_SOUND = 'assets/audio/operator-ambience.mp3';
// Porta de ferro: uma batida ao fechar; com a criatura do outro lado, o som
// inteiro (várias pancadas com eco) algumas vezes enquanto ela esmurra a porta.
const SLAM_SOUND = 'assets/audio/door-bang.mp3';
const POUND_SOUND = 'assets/audio/door-bang-echo.mp3';
const POUND_TIMES = 3;
const POUND_GAP_MS = 2600;
const MONSTER_HEIGHT = 1.95;
// Bando do final: posições em metros a partir da porta (ao longo do corredor)
// e deslocamento de través; o explorador nasce mais adiante, de frente para eles.
const CROWD = [{ along: 0.9, across: -0.3 }, { along: 1.7, across: 0.35 }, { along: 2.5, across: -0.05 }];
const FINALE_SPAWN_ALONG = 5.5;
const FLEE_SPEED = 3.4;
const MONSTER_SPEED = 1.1;
const CLOSED_TO_LEAVE_MS = 10000;
const DOOR_HEIGHT = 2.22;
const FACADE_DEPTH = 0.1;
const FAST = new URLSearchParams(location.search).get('corredor') === 'rapido';
// Primeira visita logo depois que o explorador começa a jogar (10 a 20 s) e,
// depois, uma a cada 20 a 50 s (ou 15 a 35 s no modo de teste).
const FIRST_VISIT = FAST ? [8000, 12000] : [10000, 20000];
const VISIT_GAP = FAST ? [15000, 35000] : [20000, 50000];
// Luminárias do teto do corredor (em células, ao longo de X).
const LAMP_CELLS = [2.5, 5.5, 9.5, 13.5, 16];
// Cortinas de escuridão de través no corredor (em células ao longo de X): da
// porta para a direita e da janela para a esquerda, cada vez mais escuras; as
// das pontas são pretas (o corredor some no escuro dos dois lados).
const CURTAINS = [
  ...[8.4, 9.8, 11.2, 12.6, 14, 15.4, 16.6].map((cell, index) => ({ cell, off: 0.24 + index * 0.03, on: 0.05 + index * 0.02 })),
  { cell: 17.5, off: 1, on: 1 },
  ...[4.2, 3.2, 2.3, 1.5].map((cell, index) => ({ cell, off: 0.22 + index * 0.08, on: 0.05 + index * 0.05 })),
  { cell: 0.75, off: 1, on: 1 },
];

// Caixa de um nó (só as malhas visíveis), no espaço local de `space`.
function localBox(node, space) {
  const box = new THREE.Box3();
  space.updateMatrixWorld(true);
  const inverse = space.matrixWorld.clone().invert();
  node.traverse((child) => {
    if (!child.isMesh || !child.visible) return;
    let hidden = false;
    for (let p = child; p && p !== node; p = p.parent) if (!p.visible) hidden = true;
    if (hidden) return;
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    const part = child.geometry.boundingBox.clone().applyMatrix4(inverse.clone().multiply(child.matrixWorld));
    box.union(part);
  });
  return box;
}

const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

function hint(text) {
  document.querySelector('a-scene')?.emit('interaction-hint', { text });
}

function wallMaterial(width, height) {
  return `src: #wall-texture; repeat: ${(width / 1.05).toFixed(3)} ${(height / 1.4).toFixed(3)}; roughness: 1`;
}

AFRAME.registerComponent('operator-corridor', {
  // guest: o explorador que chegou à sala do operador vê a mesma porta e o
  // mesmo corredor, mas o painel é do operador (porta e luz vêm dele pela rede).
  schema: { guest: { default: false } },

  init() {
    this.doorClosed = false;
    this.lightsOn = false;
    this.doorY = 0;
    this.doorHeight = 2.12;
    this.lastPress = 0;
    this.touching = {};
    this.head = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.world = new THREE.Vector3();
    this.toTarget = new THREE.Vector3();
    this.placed = false;
    this.monsterState = 'away';
    this.monsterS = 0;
    this.closedSince = null;
    this.nextVisit = null;
    // Posições (no painel) do botão vermelho e do branco, para as etiquetas.
    this.zones = { door: { x: -0.05, y: 0.015 }, light: { x: -0.1, y: -0.128 } };
    this.build();

    this.onWorld = ({ detail }) => this.place(detail?.corridor || null);
    this.onKey = (event) => {
      if (event.code !== 'KeyE' || event.repeat || !this.el.object3D.visible) return;
      if (event.target instanceof HTMLInputElement) return;
      const target = this.lookedAt();
      if (target) this.press(target, 'tecla');
    };
    this.el.sceneEl.addEventListener('maze-world-updated', this.onWorld);
    window.addEventListener('keydown', this.onKey);
    this.ensureCorridor();
  },

  remove() {
    if (this.alarmOn) {
      this.monsterState = 'away';
      this.updateAlarm(performance.now());
    }
    this.el.sceneEl.removeEventListener('maze-world-updated', this.onWorld);
    window.removeEventListener('keydown', this.onKey);
    this.stopApproach();
    this.ambience?.pause();
  },

  // O lobby pode ter sido desenhado antes de virar operador: redesenha com o corredor.
  ensureCorridor() {
    const world = window.quantumWorld;
    if (window.quantumPlayer?.floor !== 0 || !world || (window.quantumCoop?.role !== 'operator' && !this.data.guest)) return;
    const corridor = window.LOBBY_CORRIDOR;
    if (corridor && world.maze?.[corridor.wallZ]?.[Math.round(corridor.doorCell)] === 'F') {
      this.place(corridor);
      return;
    }
    // Poucas tentativas: redesenhar o lobby é caro.
    this.redraws = (this.redraws || 0) + 1;
    if (this.redraws <= 2) document.getElementById('quantum-map')?.components['quantum-map']?.renderMap();
  },

  build() {
    const root = this.el;
    root.object3D.visible = false;
    this.makeHazardTexture();

    // Porta + janela (um modelo só). O vidro do modelo é uma placa de grade de
    // teste: some, e entra um vidro quase transparente no lugar.
    this.frame = document.createElement('a-entity');
    this.frame.setAttribute('gltf-model', DOOR_MODEL);
    this.frame.addEventListener('model-loaded', () => {
      const mesh = this.frame.getObject3D('mesh');
      mesh?.traverse((node) => {
        if (/MOD_Office3Window|Object_4/.test(node.name || '')) node.visible = false;
      });
      this.fitFrame();
    });
    root.appendChild(this.frame);

    // Parede do fundo (com os vãos da porta e da janela), montada em pedaços.
    this.facade = document.createElement('a-entity');
    root.appendChild(this.facade);
    this.glass = document.createElement('a-plane');
    this.glass.setAttribute('material', 'shader: flat; color: #9fb7a8; transparent: true; opacity: 0.07; depthWrite: false; side: double');
    root.appendChild(this.glass);

    // Chapa de metal que desce e fecha a porta (do lado do corredor).
    this.door = document.createElement('a-entity');
    const plate = document.createElement('a-box');
    plate.setAttribute('material', 'color: #7b7e80; metalness: 0.15; roughness: 0.7');
    this.door.appendChild(plate);
    for (let i = 0; i < 6; i += 1) {
      const rib = document.createElement('a-box');
      rib.setAttribute('material', 'color: #55585b; metalness: 0.15; roughness: 0.75');
      rib.dataset.rib = String(i);
      this.door.appendChild(rib);
    }
    const stripes = document.createElement('a-plane');
    stripes.setAttribute('material', 'shader: flat; src: #operator-hazard; transparent: true');
    stripes.dataset.stripes = 'true';
    this.door.appendChild(stripes);
    this.plate = plate;
    root.appendChild(this.door);

    // Luminárias do corredor: apagadas até alguém apertar o botão branco.
    this.lamps = LAMP_CELLS.map(() => {
      const lamp = document.createElement('a-plane');
      lamp.setAttribute('rotation', '90 0 0');
      lamp.setAttribute('material', 'shader: flat; color: #2a2a22; src: #light-panel-texture');
      root.appendChild(lamp);
      return lamp;
    });
    this.lights = [0, 1].map((index) => {
      const light = document.createElement('a-entity');
      light.setAttribute('light', 'type: point; color: #f6e7b0; intensity: 0; distance: 6.5; decay: 1.4');
      light.dataset.index = String(index);
      root.appendChild(light);
      return light;
    });

    // Escuridão: planos pretos semitransparentes. Três paralelos à parede (na
    // frente e atrás de onde a criatura anda) e alguns de través ao longo do
    // corredor. Com a luz acesa ficam fracos.
    this.veils = [
      { depth: 0.13, off: 0.5, on: 0.1 },
      { depth: 1.45, off: 0.55, on: 0.14 },
      { depth: 1.95, off: 0.7, on: 0.25 },
    ].map((veil) => {
      const plane = document.createElement('a-plane');
      plane.setAttribute('material', `shader: flat; color: #000000; transparent: true; opacity: ${veil.off}; depthWrite: false; side: double`);
      plane.veil = veil;
      root.appendChild(plane);
      return plane;
    });
    // Para o corredor parecer infinito, as duas pontas somem no preto: várias
    // cortinas cada vez mais escuras e, na ponta, uma totalmente preta.
    this.curtains = CURTAINS.map((spec) => {
      const curtain = document.createElement('a-plane');
      curtain.setAttribute('material', `shader: flat; color: #000000; transparent: ${spec.off < 1}; opacity: ${spec.off}; depthWrite: false; side: double`);
      curtain.veil = spec;
      root.appendChild(curtain);
      return curtain;
    });

    // O partygoer (escondido até a primeira visita).
    this.monster = document.createElement('a-entity');
    this.monsterBody = document.createElement('a-entity');
    this.monsterBody.setAttribute('gltf-model', MONSTER_MODEL);
    this.monsterBody.addEventListener('model-loaded', () => this.fitMonster());
    this.monster.appendChild(this.monsterBody);
    this.monster.object3D.visible = false;
    root.appendChild(this.monster);

    // Painel: uma botoeira (botão vermelho = porta, branco = luz) com etiquetas.
    this.panel = document.createElement('a-entity');
    this.panelCanvas = document.createElement('canvas');
    this.panelCanvas.width = 512;
    this.panelCanvas.height = Math.round(512 * (PANEL_SIZE.height / PANEL_SIZE.width));
    const board = document.createElement('a-plane');
    board.setAttribute('width', PANEL_SIZE.width);
    board.setAttribute('height', PANEL_SIZE.height);
    board.setAttribute('material', 'shader: flat; color: #ffffff; transparent: true');
    board.addEventListener('loaded', () => {
      this.panelTexture = new THREE.CanvasTexture(this.panelCanvas);
      if ('colorSpace' in this.panelTexture) this.panelTexture.colorSpace = THREE.SRGBColorSpace;
      const mesh = board.getObject3D('mesh');
      mesh.material.map = this.panelTexture;
      mesh.material.needsUpdate = true;
      this.drawPanel();
    });
    this.panel.appendChild(board);
    this.makeUnit();
    root.appendChild(this.panel);
  },

  // A botoeira e duas áreas de toque invisíveis (uma em cada botão).
  makeUnit() {
    const unit = document.createElement('a-entity');
    unit.setAttribute('gltf-model', BUTTON_MODEL);
    unit.setAttribute('position', `${UNIT_OFFSET.x} ${UNIT_OFFSET.y} 0.002`);
    unit.addEventListener('model-loaded', () => this.fitUnit());
    this.unit = unit;
    this.panel.appendChild(unit);
    const zone = (kind) => {
      const box = document.createElement('a-box');
      box.classList.add('clickable');
      box.dataset.corridorButton = kind;
      box.setAttribute('width', 0.075);
      box.setAttribute('height', 0.075);
      box.setAttribute('depth', 0.05);
      box.setAttribute('material', 'shader: flat; transparent: true; opacity: 0; depthWrite: false');
      box.addEventListener('click', () => {
        if (this.distanceTo(box) < PRESS_DISTANCE + 0.6) this.press(kind, 'clique');
        else hint('PAINEL DA PORTA — Chegue mais perto para apertar.');
      });
      this.panel.appendChild(box);
      return box;
    };
    this.doorButton = zone('door');
    this.lightButton = zone('light');
    this.placeZones();
  },

  placeZones() {
    [[this.doorButton, this.zones.door], [this.lightButton, this.zones.light]].forEach(([box, at]) => {
      box.object3D.position.set(at.x, at.y, 0.05);
    });
  },

  // Botoeira de pé, com a frente (+Z) para fora da parede e ~30 cm de altura.
  fitUnit() {
    const unit = this.unit;
    const mesh = unit.getObject3D('mesh');
    if (!mesh) return;
    const space = unit.object3D;
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.setScalar(1);
    const cap = mesh.getObjectByName('Button');
    const glass = mesh.getObjectByName('Body_GlassChannel_0');
    const all = localBox(mesh, space);
    const size = all.getSize(new THREE.Vector3());
    const center = all.getCenter(new THREE.Vector3());
    // Para fora: o eixo mais fino, com o sinal de onde o botão branco fica.
    const dims = [size.x, size.y, size.z];
    const thin = dims.indexOf(Math.min(...dims));
    const out = cap ? localBox(cap, space).getCenter(new THREE.Vector3()).sub(center) : AXES[2];
    const sign = Math.sign(out.getComponent(thin)) || 1;
    mesh.quaternion.setFromUnitVectors(AXES[thin].clone().multiplyScalar(sign), AXES[2]);
    let box = localBox(mesh, space);
    let fitted = box.getSize(new THREE.Vector3());
    // O botão branco fica embaixo e a lâmpada vermelha em cima.
    if (cap && glass) {
      const capY = localBox(cap, space).getCenter(new THREE.Vector3()).y;
      const glassY = localBox(glass, space).getCenter(new THREE.Vector3()).y;
      if (capY > glassY) mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(AXES[2], Math.PI));
      box = localBox(mesh, space);
      fitted = box.getSize(new THREE.Vector3());
    }
    mesh.scale.setScalar(UNIT_HEIGHT / Math.max(fitted.y, 0.0001));
    box = localBox(mesh, space);
    const middle = box.getCenter(new THREE.Vector3());
    mesh.position.set(-middle.x, -middle.y, -box.min.z);
    mesh.updateMatrixWorld(true);

    // Materiais próprios para o vermelho e o branco acenderem sozinhos.
    const own = (node) => {
      let material = null;
      node?.traverse((child) => {
        if (child.isMesh) {
          child.material = child.material.clone();
          material = material || child.material;
        }
      });
      return material;
    };
    this.redLamp = own(glass);
    this.whiteLamp = own(cap);
    const zoneAt = (node, fallback) => {
      if (!node) return fallback;
      const c = localBox(node, space).getCenter(new THREE.Vector3());
      return { x: UNIT_OFFSET.x + c.x, y: UNIT_OFFSET.y + c.y };
    };
    this.zones = { door: zoneAt(glass, this.zones.door), light: zoneAt(cap, this.zones.light) };
    this.placeZones();
    // Para o botão branco afundar ao apertar: -Z da botoeira no espaço do pai dele.
    if (cap) {
      const toParent = cap.parent.matrixWorld.clone().invert().multiply(space.matrixWorld);
      const a = new THREE.Vector3(0, 0, 0).applyMatrix4(toParent);
      const b = new THREE.Vector3(0, 0, -0.007).applyMatrix4(toParent);
      this.capRest = cap.position.clone();
      this.capPress = b.sub(a);
      this.cap = cap;
    }
    window.coopCorridorUnit = { zones: this.zones, size: box.getSize(new THREE.Vector3()).toArray() };
    this.updateLamps();
  },

  // Ajusta o modelo para ~1,95 m, com os pés no chão, olhando para +Z.
  fitMonster(body = this.monsterBody) {
    const mesh = body.getObject3D('mesh');
    if (!mesh) return;
    mesh.traverse((node) => {
      if (node.isMesh) node.frustumCulled = false;
    });
    // Mede com o corpo e a entidade dele na origem (o bando do final já nasce
    // posicionado e girado) e depois devolve a entidade ao lugar.
    const holder = body.object3D.parent;
    const saved = { p: holder.position.clone(), q: holder.quaternion.clone(), s: holder.scale.clone() };
    holder.position.set(0, 0, 0);
    holder.quaternion.identity();
    body.object3D.scale.setScalar(1);
    body.object3D.position.set(0, 0, 0);
    body.object3D.rotation.set(0, 0, 0);
    holder.updateMatrixWorld(true);
    const parentInverse = holder.parent ? holder.parent.matrixWorld.clone().invert() : new THREE.Matrix4();
    const box = new THREE.Box3().setFromObject(mesh).applyMatrix4(parentInverse);
    holder.position.copy(saved.p);
    holder.quaternion.copy(saved.q);
    const size = box.getSize(new THREE.Vector3());
    const tall = Math.max(size.y, 0.01);
    const scale = MONSTER_HEIGHT / tall;
    body.object3D.scale.setScalar(scale);
    const center = box.getCenter(new THREE.Vector3());
    body.object3D.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    if (body === this.monsterBody) window.coopCorridorMonster = { height: size.y, width: size.x, depth: size.z, scale };
  },

  scheduleVisit(now = performance.now()) {
    const [min, max] = this.visited ? VISIT_GAP : FIRST_VISIT;
    this.nextVisit = now + min + Math.random() * (max - min);
  },

  // Começa uma visita: aparece depois da curva, no fim do corredor, e vem até a porta.
  startVisit() {
    if (!this.placed) return;
    this.monsterState = 'coming';
    this.visited = true;
    this.closedSince = this.doorClosed ? performance.now() : null;
    this.pounds = 0;
    this.lastPound = 0;
    this.playApproach();
    this.monsterS = 0;
    this.monster.object3D.visible = true;
    this.placeMonster();
    this.el.sceneEl.emit('operator-corridor', { monster: 'coming' });
    // As luzes do corredor tremem quando ele chega.
    this.lightGlitchUntil = performance.now() + 1500;
    hint('ALGO ESTÁ VINDO — Feche a porta no botão vermelho e segure 10 segundos.');
  },

  // Som da criatura enquanto ela vem pelo corredor (mais alto quanto mais perto).
  playApproach() {
    // Web Audio (como o som ambiente): toca mesmo sem um clique recente, em
    // loop sem emenda, e já fica carregado desde o lobby (preloadApproach).
    this.preloadApproach();
    this.approach.volume = 0.6;
    this.approach.play().catch(() => {});
  },

  preloadApproach() {
    if (this.approach) return;
    this.approach = new SeamlessLoop(APPROACH_SOUND, 0.6);
    this.approach.preload();
  },

  playSound(key, url, volume) {
    this.sounds = this.sounds || {};
    if (!this.sounds[key]) this.sounds[key] = new Audio(url);
    const sound = this.sounds[key];
    sound.volume = volume;
    sound.currentTime = 0;
    sound.play().catch(() => {});
  },

  stopApproach() {
    if (this.approach && !this.approach.paused) this.approach.pause();
  },

  // Caminho: fim do corredor (depois da curva) -> corredor -> frente da porta -> vão.
  pathPoint(s) {
    const path = this.path;
    let left = Math.max(0, Math.min(s, this.pathLength));
    for (let i = 1; i < path.length; i += 1) {
      const a = path[i - 1];
      const b = path[i];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (left <= length || i === path.length - 1) {
        const t = length > 0 ? Math.min(1, left / length) : 1;
        return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: b.x - a.x, dz: b.z - a.z };
      }
      left -= length;
    }
    return { ...path[path.length - 1], dx: 0, dz: -1 };
  },

  placeMonster() {
    if (!this.path) return;
    const point = this.pathPoint(this.monsterS);
    this.monster.object3D.position.set(point.x, 0, point.z);
    // Olha para onde anda; voltando, olha para o outro lado. Parado no vão, encara a sala.
    let dx = point.dx;
    let dz = point.dz;
    if (this.monsterState === 'leaving') {
      dx = -dx;
      dz = -dz;
    }
    if (this.monsterState === 'door') {
      dx = 0;
      dz = -1;
    }
    this.monster.object3D.rotation.set(0, Math.atan2(dx, dz), 0);
  },

  // Duo: o explorador chegou à sala com o repelente de sorrisos: os partygoers
  // fogem e não voltam mais. Antes disso, avisa quando ele acha a lata.
  checkRepellent() {
    const host = window.coopOperator;
    if (!host) return false;
    if (host.repellent && !this.repellentFound) {
      this.repellentFound = true;
      hint('O EXPLORADOR ACHOU O REPELENTE — Aguente firme até ele chegar.');
    }
    // Na chegada não há mais visitas: o bando do final (updateFinale) toma conta.
    const repelled = Boolean(host.world?.state?.kind === 'arrival');
    if (repelled && !this.repelled) {
      this.repelled = true;
      if (this.monsterState === 'coming' || this.monsterState === 'door') {
        this.monsterState = 'leaving';
        this.stopApproach();
        this.setThreat(false);
      }
    }
    return this.repelled;
  },

  updateMonster(now, dt) {
    // Só aparece com a partida em andamento (explorador jogando) e enquanto o
    // repelente não chegou.
    const repelled = this.checkRepellent();
    if (this.monsterState === 'away' && (repelled || !window.coopOperator?.playing?.())) {
      this.nextVisit = null;
      return;
    }
    if (this.nextVisit === null) this.scheduleVisit(now);
    if (this.monsterState === 'away') {
      if (now >= this.nextVisit) this.startVisit();
      return;
    }

    // Porta fechada por 10 s seguidos com ele lá: ele vai embora.
    if (this.monsterState !== 'leaving') {
      if (this.doorClosed) {
        if (this.closedSince === null) {
          this.closedSince = now;
          this.pounds = 0;
          this.lastPound = 0;
        }
        // Na porta, do outro lado: esmurra a porta de ferro algumas vezes.
        const atDoor = this.monsterState === 'door' || (this.monsterState === 'coming' && this.pathLength - this.monsterS < 1.2);
        if (atDoor && this.pounds < POUND_TIMES && now - this.lastPound > POUND_GAP_MS) {
          this.pounds += 1;
          this.lastPound = now;
          this.playSound('pound', POUND_SOUND, 0.95);
        }
        if (now - this.closedSince >= CLOSED_TO_LEAVE_MS) {
          this.monsterState = 'leaving';
          this.stopApproach();
          this.setThreat(false);
          this.el.sceneEl.emit('operator-corridor', { monster: 'leaving' });
          hint('ELE FOI EMBORA — Por enquanto.');
        }
      } else {
        this.closedSince = null;
      }
    }

    if (this.monsterState === 'coming') {
      this.monsterS = Math.min(this.pathLength, this.monsterS + MONSTER_SPEED * dt);
      if (this.approach) {
        const t = this.monsterS / Math.max(0.01, this.pathLength);
        // Porta fechada abafa o som.
        this.approach.volume = Math.min(1, (0.6 + 0.4 * t) * (this.doorClosed ? 0.6 : 1));
      }
      if (this.monsterS >= this.pathLength) {
        this.monsterState = 'door';
        this.stopApproach();
        if (!this.doorClosed) this.scare();
      }
    } else if (this.monsterState === 'door') {
      // Parado no vão: com a porta aberta, o telão pega estática leve.
      this.setThreat(!this.doorClosed);
    } else if (this.monsterState === 'leaving') {
      this.monsterS -= MONSTER_SPEED * 1.4 * dt;
      if (this.monsterS <= 0) {
        this.monsterState = 'away';
        this.monster.object3D.visible = false;
        this.closedSince = null;
        this.scheduleVisit(now);
        this.drawPanel();
        this.el.sceneEl.emit('operator-corridor', { monster: 'away' });
      }
    }
    this.placeMonster();
    // Leve balanço, como se flutuasse ao andar.
    this.monsterBody.object3D.rotation.z = this.monsterState === 'door' ? 0 : Math.sin(now / 260) * 0.03;
    if (now - (this.lastPanel || 0) > 250) {
      this.lastPanel = now;
      this.drawPanel();
    }
  },

  scare() {
    this.el.sceneEl.emit('screen-effect', { type: 'flash', color: '#000000', duration: 900, peak: 0.7 });
    this.setThreat(true);
    hint('ELE ESTÁ NA PORTA — Feche a porta no botão vermelho e segure 10 segundos.');
  },

  setThreat(on) {
    if (Boolean(window.coopCorridorThreat) === on) return;
    window.coopCorridorThreat = on;
  },

  // Porta + janela em pé, na escala de uma porta de ~2,2 m (o modelo é bem maior).
  // A parede corre ao longo de X; a porta fica centrada na origem do batente.
  fitFrame() {
    const mesh = this.frame.getObject3D('mesh');
    if (!mesh) return;
    const space = this.frame.object3D;
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.setScalar(1);
    const doorNode = mesh.getObjectByName('ENV_MOD_Office_03_Doorframe_2');
    const windowNode = mesh.getObjectByName('ENV_MOD_Office_03_Windowframe_1');
    if (!doorNode) return;
    let doorBox = localBox(doorNode, space);
    const doorSize = doorBox.getSize(new THREE.Vector3());
    // A parede do modelo corre ao longo do eixo horizontal mais comprido de tudo.
    const all = localBox(mesh, space).getSize(new THREE.Vector3());
    if (all.z > all.x) mesh.quaternion.setFromAxisAngle(AXES[1], Math.PI / 2);
    const scale = DOOR_HEIGHT / Math.max(doorSize.y, 0.01);
    mesh.scale.setScalar(scale);
    doorBox = localBox(doorNode, space);
    const center = doorBox.getCenter(new THREE.Vector3());
    mesh.position.set(-center.x, -doorBox.min.y, -center.z);
    doorBox = localBox(doorNode, space);
    const windowBox = windowNode ? localBox(windowNode, space) : null;
    this.frameBoxes = { door: doorBox, window: windowBox };
    window.coopCorridorFrame = {
      scale,
      door: [doorBox.min.toArray(), doorBox.max.toArray()],
      window: windowBox && [windowBox.min.toArray(), windowBox.max.toArray()],
    };
    if (this.layout) this.buildFacade();
  },

  makeHazardTexture() {
    if (document.getElementById('operator-hazard')) return;
    const canvas = document.createElement('canvas');
    canvas.id = 'operator-hazard';
    canvas.width = 256;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#1a1a14';
    ctx.fillRect(0, 0, 256, 32);
    ctx.fillStyle = '#c9a13a';
    for (let x = -32; x < 256; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 32);
      ctx.lineTo(x + 16, 0);
      ctx.lineTo(x + 32, 0);
      ctx.lineTo(x + 16, 32);
      ctx.closePath();
      ctx.fill();
    }
    document.querySelector('a-assets')?.appendChild(canvas);
  },

  // Parede do fundo em pedaços, deixando os vãos da porta e da janela. Os
  // batentes do modelo cobrem as emendas (os vãos são um pouco menores).
  buildFacade() {
    const { x0, x1, z0, doorX, height } = this.layout;
    while (this.facade.firstChild) this.facade.removeChild(this.facade.firstChild);
    const boxes = this.frameBoxes;
    const holes = [];
    if (boxes?.door) {
      holes.push({ from: doorX + boxes.door.min.x + 0.04, to: doorX + boxes.door.max.x - 0.04, bottom: 0, top: boxes.door.max.y - 0.04 });
    } else {
      holes.push({ from: doorX - 0.7, to: doorX + 0.7, bottom: 0, top: DOOR_HEIGHT });
    }
    if (boxes?.window) {
      holes.push({ from: doorX + boxes.window.min.x + 0.04, to: doorX + boxes.window.max.x - 0.04, bottom: boxes.window.min.y + 0.04, top: boxes.window.max.y - 0.04 });
    }
    holes.sort((a, b) => a.from - b.from);
    const piece = (from, to, bottom, top) => {
      const width = to - from;
      const tall = top - bottom;
      if (width < 0.005 || tall < 0.005) return;
      const box = document.createElement('a-box');
      box.setAttribute('width', width);
      box.setAttribute('height', tall);
      box.setAttribute('depth', FACADE_DEPTH);
      box.setAttribute('material', wallMaterial(width, tall));
      box.setAttribute('position', `${(from + to) / 2} ${(bottom + top) / 2} ${z0 + FACADE_DEPTH / 2}`);
      this.facade.appendChild(box);
    };
    let cursor = x0;
    holes.forEach((hole) => {
      const from = Math.max(cursor, hole.from);
      piece(cursor, from, 0, height);
      piece(from, hole.to, hole.top, height);
      piece(from, hole.to, 0, hole.bottom);
      cursor = Math.max(cursor, hole.to);
    });
    piece(cursor, x1, 0, height);

    // Vidro da janela e chapa da porta do tamanho dos vãos.
    const door = holes.find((hole) => hole.bottom === 0);
    const glass = holes.find((hole) => hole.bottom > 0);
    if (glass) {
      this.glass.setAttribute('width', glass.to - glass.from);
      this.glass.setAttribute('height', glass.top - glass.bottom);
      this.glass.object3D.position.set((glass.from + glass.to) / 2, (glass.bottom + glass.top) / 2, z0 + FACADE_DEPTH / 2);
      this.glass.object3D.visible = true;
    } else {
      this.glass.object3D.visible = false;
    }
    if (door) this.shapeShutter(door.to - door.from + 0.14, Math.min(door.top + 0.02, height - 0.1), (door.from + door.to) / 2);
  },

  shapeShutter(width, doorHeight, centerX) {
    const { z0 } = this.layout;
    this.doorHeight = doorHeight;
    // Do lado do corredor, encostada na parede.
    this.door.object3D.position.x = centerX;
    this.door.object3D.position.z = z0 + FACADE_DEPTH + 0.03;
    this.plate.setAttribute('width', width);
    this.plate.setAttribute('depth', 0.05);
    this.plate.setAttribute('height', doorHeight);
    this.plate.object3D.position.set(0, doorHeight / 2, 0);
    [...this.door.querySelectorAll('[data-rib]')].forEach((rib) => {
      const i = Number(rib.dataset.rib);
      rib.setAttribute('width', width);
      rib.setAttribute('depth', 0.07);
      rib.setAttribute('height', 0.035);
      rib.object3D.position.set(0, 0.32 + i * (doorHeight - 0.5) / 5, 0);
    });
    // Faixa de perigo virada para a sala.
    const stripes = this.door.querySelector('[data-stripes]');
    stripes.setAttribute('width', width - 0.02);
    stripes.setAttribute('height', 0.16);
    stripes.object3D.position.set(0, 0.12, -0.04);
    stripes.object3D.rotation.set(0, Math.PI, 0);
    this.applyDoor(true);
  },

  // Põe tudo no lugar a partir do corredor do mapa atual.
  place(corridor) {
    const world = window.quantumWorld;
    const lobby = window.quantumPlayer?.floor === 0;
    if (!corridor || corridor.wallZ === undefined || !world || !lobby) {
      this.el.object3D.visible = false;
      this.placed = false;
      return;
    }
    const size = world.cellSize;
    const at = (cell) => world.origin + cell * size;
    const height = window.quantumPhysics?.WALL_HEIGHT ?? 2.8;
    // Face da parede do fundo do lobby (entre a última fileira e o corredor).
    const z0 = at(corridor.wallZ) - size / 2;
    const hallEnd = at(corridor.hallZ) + size / 2;
    const doorX = at(corridor.doorCell);
    this.layout = { x0: at(0.5), x1: at(7.5), z0, doorX, height };
    this.height = height;

    this.frame.object3D.position.set(doorX, 0, z0 + FACADE_DEPTH / 2);
    this.door.object3D.position.set(doorX, 0, z0 + FACADE_DEPTH + 0.03);
    this.buildFacade();

    // Escuridão.
    const hallFrom = at(corridor.fromX - 0.5);
    const hallTo = at(corridor.toX + 0.5);
    this.veils.forEach((plane) => {
      plane.setAttribute('width', hallTo - hallFrom);
      plane.setAttribute('height', height);
      plane.object3D.position.set((hallFrom + hallTo) / 2, height / 2, z0 + plane.veil.depth);
    });
    this.curtains.forEach((curtain, index) => {
      curtain.setAttribute('width', hallEnd - z0);
      curtain.setAttribute('height', height);
      const x = at(curtain.veil.cell);
      curtain.object3D.position.set(x, height / 2, (z0 + hallEnd) / 2);
      curtain.object3D.rotation.set(0, Math.PI / 2, 0);
    });

    const laneZ = (z0 + hallEnd) / 2 + 0.05;
    this.finaleGeo = { doorX, hallZ: at(corridor.hallZ), farX: at(corridor.fromX), wallZ: corridor.wallZ, doorCell: Math.round(corridor.doorCell) };
    this.lamps.forEach((lamp, index) => {
      lamp.setAttribute('width', 0.9);
      lamp.setAttribute('height', 0.5);
      lamp.object3D.position.set(at(LAMP_CELLS[index]), height - 0.02, laneZ);
    });
    this.lights.forEach((light, index) => {
      light.object3D.position.set(at(index === 0 ? 4 : 11), height - 0.35, laneZ);
    });

    // Painel na parede direita, perto do canto da porta, virado para a sala.
    const rightWall = at(7) + size / 2;
    this.panel.object3D.position.set(rightWall - 0.012, 1.3, at(PANEL_CELL_Z));
    this.panel.object3D.rotation.set(0, -Math.PI / 2, 0);

    // Caminho da criatura: vem da curva no fim do corredor até o vão da porta.
    const turn = corridor.turn?.[1] || [corridor.toX, corridor.hallZ + 2];
    this.path = [
      { x: at(turn[0]), z: at(turn[1]) },
      { x: at(turn[0]), z: laneZ },
      { x: doorX, z: laneZ },
      { x: doorX, z: z0 + FACADE_DEPTH + 0.42 },
    ];
    this.pathLength = this.path.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - this.path[i].x, b.z - this.path[i].z), 0);
    if (this.monsterState !== 'away') this.placeMonster();

    this.el.object3D.visible = true;
    this.placed = true;
    this.applyDoor(true);
    this.applyLights();
  },

  // Energia da reserva compartilhada (a do visor do explorador), se ele está conectado.
  energy() {
    if (this.data.guest) return Number.isFinite(window.quantumCoop?.energy) ? window.quantumCoop.energy : null;
    const host = window.coopOperator;
    if (!host?.connected?.() || !Number.isFinite(host.explorerEnergy)) return null;
    return host.explorerEnergy;
  },

  sendPower() {
    window.coopOperator?.setPower?.({ door: this.doorClosed, light: this.lightsOn });
  },

  // A reserva zerou: a porta abre e a luz apaga sozinhas.
  powerOut() {
    if (this.finaleStarted) return;
    this.doorClosed = false;
    this.lightsOn = false;
    this.applyLights();
    this.updateLamps();
    this.sendPower();
    this.lightGlitchUntil = 0;
    this.el.sceneEl.emit('screen-effect', { type: 'flash', color: '#000000', duration: 600, peak: 0.5 });
    hint('A ENERGIA ACABOU — A porta abriu e a luz apagou.');
    window.coopCorridor = { door: 'aberta', light: false, source: 'sem energia' };
    this.el.sceneEl.emit('operator-corridor', { ...window.coopCorridor });
  },

  drawPanel() {
    if (!this.panelTexture) return;
    const ctx = this.panelCanvas.getContext('2d');
    const { width, height } = this.panelCanvas;
    // Metros do painel -> pixels do canvas.
    const px = (x) => ((x + PANEL_SIZE.width / 2) / PANEL_SIZE.width) * width;
    const py = (y) => ((PANEL_SIZE.height / 2 - y) / PANEL_SIZE.height) * height;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#16140f';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#6b5a33';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, width - 8, height - 8);
    for (const [x, y] of [[22, 22], [width - 22, 22], [22, height - 22], [width - 22, height - 22]]) {
      ctx.fillStyle = '#3a3426';
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = '#d8bc75';
    ctx.font = 'bold 30px "Courier New", monospace';
    ctx.fillText('CORREDOR // C-7', width / 2, 50);

    // Energia compartilhada com o visor do explorador.
    const energy = this.energy();
    const barX = 40;
    const barW = width - 80;
    ctx.font = 'bold 17px "Courier New", monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#b9a46c';
    ctx.fillText('ENERGIA (VISOR DO EXPLORADOR)', barX, 80);
    ctx.textAlign = 'right';
    ctx.fillText(energy === null ? '--' : `${Math.round(energy)}%`, barX + barW, 80);
    ctx.strokeStyle = '#6b5a33';
    ctx.lineWidth = 2;
    ctx.strokeRect(barX, 88, barW, 14);
    if (energy !== null) {
      const low = energy < 20;
      ctx.fillStyle = low ? (Math.floor(performance.now() / 300) % 2 ? '#ff5a4e' : '#7a1f18') : '#9fd36b';
      ctx.fillRect(barX + 2, 90, (barW - 4) * Math.max(0, Math.min(1, energy / 100)), 10);
    }

    // Etiquetas ao lado de cada botão, com um traço até ele.
    const labels = [
      { zone: this.zones.door, label: 'PORTA', sub: '(VERMELHO)', state: this.doorClosed ? 'FECHADA' : 'ABERTA', on: this.doorClosed, color: '#ff5a4e' },
      { zone: this.zones.light, label: 'LUZ', sub: '(BRANCO)', state: this.lightsOn ? 'ACESA' : 'APAGADA', on: this.lightsOn, color: '#f4f0e0' },
    ];
    const textX = px(0.075);
    labels.forEach(({ zone, label, sub, state, on, color }) => {
      const y = py(zone.y);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(px(zone.x) + 26, y);
      ctx.lineTo(textX - 10, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
      ctx.fillStyle = color;
      ctx.font = 'bold 30px "Courier New", monospace';
      ctx.fillText(label, textX, y + 2);
      ctx.font = '15px "Courier New", monospace';
      ctx.fillStyle = '#9b8a5c';
      ctx.fillText(sub, textX, y + 22);
      ctx.font = 'bold 19px "Courier New", monospace';
      ctx.fillStyle = on ? color : '#6d6450';
      ctx.fillText(state, textX, y + 44);
    });

    ctx.textAlign = 'center';
    if (energy !== null && energy < 1) {
      ctx.fillStyle = '#ff5a4e';
      ctx.font = 'bold 20px "Courier New", monospace';
      ctx.fillText('SEM ENERGIA', width / 2, height - 20);
    } else if (this.repelled) {
      ctx.fillStyle = '#ff9ae8';
      ctx.font = 'bold 18px "Courier New", monospace';
      ctx.fillText('REPELENTE NA SALA — CORREDOR LIVRE', width / 2, height - 20);
    } else if (this.monsterState && this.monsterState !== 'away' && this.monsterState !== 'leaving') {
      const held = this.closedSince === null ? 0 : (performance.now() - this.closedSince) / 1000;
      const left = Math.max(0, Math.ceil(CLOSED_TO_LEAVE_MS / 1000 - held));
      ctx.fillStyle = Math.floor(performance.now() / 400) % 2 ? '#ff5a4e' : '#7a1f18';
      ctx.font = 'bold 20px "Courier New", monospace';
      ctx.fillText(this.doorClosed ? `SEGURE A PORTA: ${left} s` : 'MOVIMENTO NO CORREDOR', width / 2, height - 20);
    }
    this.panelTexture.needsUpdate = true;
  },

  updateLamps() {
    const set = (material, on, color, idle) => {
      if (!material) return;
      material.emissive?.set(on ? color : idle);
      material.emissiveIntensity = on ? 1.3 : 1;
    };
    set(this.redLamp, this.doorClosed, '#ff3b2e', '#200404');
    set(this.whiteLamp, this.lightsOn, '#fff4d0', '#000000');
    this.drawPanel();
  },

  press(kind, source) {
    const now = performance.now();
    if (now - this.lastPress < 450 || !this.placed) return;
    if (this.data.guest) {
      this.lastPress = now;
      hint('ESTE PAINEL É DO OPERADOR — Só ele fecha a porta e acende a luz.');
      return;
    }
    this.lastPress = now;
    const button = kind === 'door' ? this.doorButton : this.lightButton;
    button.pressedAt = now;
    const turningOn = kind === 'door' ? !this.doorClosed : !this.lightsOn;
    const energy = this.energy();
    if (turningOn && energy !== null && energy < 1) {
      hint('SEM ENERGIA — Espere a reserva recarregar.');
      this.drawPanel();
      return;
    }
    if (kind === 'door') {
      this.doorClosed = !this.doorClosed;
      if (this.doorClosed) window.setTimeout(() => this.doorClosed && this.playSound('slam', SLAM_SOUND, 0.8), DOOR_SECONDS * 900);
      hint(this.doorClosed ? 'PORTA FECHADA — Gasta energia enquanto ficar fechada.' : 'PORTA ABERTA — Fique de olho no corredor.');
    } else {
      this.lightsOn = !this.lightsOn;
      this.applyLights();
      hint(this.lightsOn ? 'LUZ ACESA — Gasta energia enquanto ficar acesa.' : 'LUZ APAGADA — Economizando energia.');
    }
    window.coopCorridor = { door: this.doorClosed ? 'fechada' : 'aberta', light: this.lightsOn, source };
    this.el.sceneEl.emit('operator-corridor', { ...window.coopCorridor });
    this.sendPower();
    this.updateLamps();
  },

  // Enquanto um partygoer vem pelo corredor (ou está na porta), as luzes do
  // lobby do operador piscam: mais rápido e com mais apagões quanto mais perto.
  alarmTargets() {
    if (this.alarm) return this.alarm;
    const lights = [];
    document.querySelectorAll('[fixture-lights] [light], #ambient-light, #hemisphere-light').forEach((el) => {
      const light = el.getObject3D('light');
      if (light) lights.push({ el, light, base: Number(el.getAttribute('light')?.intensity) || light.intensity });
    });
    const panel = document.getElementById('quantum-map')?.components['quantum-map']?.materials?.lightPanel;
    this.alarm = { lights, panel, panelBase: panel?.color?.clone() };
    return this.alarm;
  },

  updateAlarm(now) {
    const active = !this.data.guest && (this.monsterState === 'coming' || this.monsterState === 'door');
    if (!active && !this.alarmOn) return;
    const targets = this.alarmTargets();
    let scale = 1;
    if (active) {
      const near = this.monsterState === 'door' ? 1 : this.monsterS / Math.max(0.01, this.pathLength);
      const period = 260 - 170 * near;
      const on = Math.sin(now / period) + Math.sin(now / (period * 0.37)) * 0.6 > -0.2;
      const blackout = (now % 1700) < 120 + 260 * near;
      scale = blackout ? 0.05 : (on ? 1 : 0.25);
    }
    this.alarmOn = active;
    targets.lights.forEach(({ el, light, base }) => {
      if (el.hasAttribute('light-flicker') && !active) return;
      light.intensity = base * scale;
    });
    if (targets.panel && targets.panelBase) targets.panel.color.copy(targets.panelBase).multiplyScalar(scale);
    window.coopLobbyAlarm = active;
  },

  syncGuest() {
    const power = window.quantumCoop?.operatorPower || {};
    const door = Boolean(power.door);
    const light = Boolean(power.light);
    if (door === this.doorClosed && light === this.lightsOn) return;
    if (door && !this.doorClosed) window.setTimeout(() => this.doorClosed && this.playSound('slam', SLAM_SOUND, 0.8), DOOR_SECONDS * 900);
    this.doorClosed = door;
    this.lightsOn = light;
    this.applyLights();
    this.updateLamps();
  },

  applyLights() {
    [...this.veils, ...this.curtains].forEach((plane) => {
      plane.setAttribute('material', 'opacity', this.lightsOn ? plane.veil.on : plane.veil.off);
    });
    this.lamps.forEach((lamp) => {
      lamp.setAttribute('material', 'color', this.lightsOn ? '#fff4cf' : '#2a2a22');
    });
    if (!this.lightsOn) this.lights.forEach((light) => light.setAttribute('light', 'intensity', 0));
  },

  applyDoor(instant = false) {
    const target = this.doorClosed ? 0 : this.doorHeight + 0.05;
    if (instant) this.doorY = target;
    this.door.object3D.position.y = this.doorY;
    this.door.object3D.visible = this.doorY < this.doorHeight;
  },

  distanceTo(el) {
    const head = document.getElementById('player-head');
    if (!head) return Infinity;
    head.object3D.getWorldPosition(this.head);
    el.object3D.getWorldPosition(this.world);
    return this.head.distanceTo(this.world);
  },

  // E: o botão para onde a câmera aponta, se estiver perto.
  lookedAt() {
    const head = document.getElementById('player-head');
    if (!head || !this.placed) return null;
    head.object3D.getWorldPosition(this.head);
    head.object3D.getWorldDirection(this.forward).negate();
    let best = null;
    let bestDot = 0.95;
    [['door', this.doorButton], ['light', this.lightButton]].forEach(([kind, button]) => {
      button.object3D.getWorldPosition(this.world);
      const distance = this.world.distanceTo(this.head);
      if (distance > PRESS_DISTANCE) return;
      const dot = this.toTarget.copy(this.world).sub(this.head).normalize().dot(this.forward);
      if (dot > bestDot) {
        bestDot = dot;
        best = kind;
      }
    });
    return best;
  },

  // Som ambiente do lobby do operador, enquanto ele está no jogo.
  updateAmbience() {
    if (this.data.guest) return;
    const on = Boolean(window.quantumPlayer?.active && window.quantumPlayer.floor === 0);
    if (on && !this.ambience) {
      this.ambience = new SeamlessLoop(AMBIENCE_SOUND, 0.4);
      this.preloadApproach();
    }
    if (!this.ambience) return;
    if (on && this.ambience.paused) this.ambience.play().catch(() => {});
    else if (!on && !this.ambience.paused) this.ambience.pause();
  },

  tick(time, delta) {
    if (time - (this.lastAmbience || 0) > 500) {
      this.lastAmbience = time;
      this.updateAmbience();
    }
    if (!this.placed) {
      if (window.quantumPlayer?.floor === 0 && time - (this.lastCheck || 0) > 1500) {
        this.lastCheck = time;
        this.ensureCorridor();
      }
      return;
    }
    const dt = Math.min(0.1, delta / 1000);

    // Porta desce/sobe.
    const target = this.doorClosed ? 0 : this.doorHeight + 0.05;
    if (Math.abs(this.doorY - target) > 0.001) {
      const step = ((this.doorHeight + 0.05) / DOOR_SECONDS) * dt;
      this.doorY += Math.sign(target - this.doorY) * Math.min(step, Math.abs(target - this.doorY));
      this.applyDoor();
    }

    // Explorador na sala: porta e luz seguem o que o operador faz.
    if (this.data.guest) this.syncGuest();

    // O botão branco afunda um instante ao apertar; a lâmpada vermelha pisca.
    const now = performance.now();
    if (this.cap) {
      const pressed = now - (this.lightButton.pressedAt || -1e9) < 180;
      this.cap.position.copy(this.capRest);
      if (pressed) this.cap.position.add(this.capPress);
    }
    if (this.redLamp && now - (this.doorButton.pressedAt || -1e9) < 180) this.redLamp.emissive?.set('#ff8a7e');
    else if (this.redLamp && now - (this.doorButton.pressedAt || -1e9) < 260) this.updateLamps();

    // Energia: a reserva zerou com a porta fechada ou a luz acesa.
    if (time - (this.lastEnergy || 0) > 250) {
      this.lastEnergy = time;
      const energy = this.energy();
      if (!this.data.guest && energy !== null && energy <= 0.5 && (this.doorClosed || this.lightsOn)) this.powerOut();
      else if (this.monsterState === 'away') this.drawPanel();
    }

    if (!this.data.guest) this.updateMonster(now, dt);
    this.updateFinale(now, dt);
    this.updateAlarm(now);

    // Luzes acesas piscam como fluorescentes velhas (e falham quando ele chega).
    const glitch = now < (this.lightGlitchUntil || 0);
    if (this.lightsOn && glitch) {
      const on = Math.random() > 0.6;
      this.lights.forEach((light) => light.setAttribute('light', 'intensity', on ? 0.9 : 0));
    } else if (this.lightsOn) {
      this.lights.forEach((light, index) => {
        const base = 0.85;
        const flick = Math.sin(time / (70 + index * 23)) * Math.sin(time / (310 + index * 97));
        const drop = flick > 0.82 ? 0.1 : flick < -0.9 ? 0.35 : 1;
        light.setAttribute('light', 'intensity', base * drop);
        this.lamps[index * 2 + 1]?.setAttribute('material', 'color', drop < 1 ? '#6a6450' : '#fff4cf');
      });
    }

    this.updateHands();
  },

  // ---------- final do duo ----------
  finaleState() {
    if (this.data.guest) return { arrival: window.quantumCoop?.kind === 'arrival', sprayed: Boolean(window.quantumCoop?.sprayed) };
    const host = window.coopOperator;
    return { arrival: host?.world?.state?.kind === 'arrival', sprayed: Boolean(host?.sprayed) };
  },

  buildCrowd() {
    this.crowd = CROWD.map((spot) => {
      const el = document.createElement('a-entity');
      const body = document.createElement('a-entity');
      body.setAttribute('gltf-model', MONSTER_MODEL);
      body.addEventListener('model-loaded', () => this.fitMonster(body));
      el.appendChild(body);
      el.object3D.visible = false;
      el.spot = spot;
      el.body = body;
      this.el.appendChild(el);
      return el;
    });
  },

  // Centro do bando (mundo), para o spray saber se mirou neles.
  crowdCenter() {
    if (!this.crowd || this.crowdState !== 'blocking' || !this.finaleGeo) return null;
    return { x: this.finaleGeo.doorX + 1.7, z: this.finaleGeo.hallZ };
  },

  updateFinale(now, dt) {
    const { arrival, sprayed } = this.finaleState();
    const geo = this.finaleGeo;
    if (!arrival || !geo) return;
    if (!this.crowd) this.buildCrowd();
    if (!this.finaleStarted) {
      this.finaleStarted = true;
      this.crowdState = sprayed ? 'gone' : 'blocking';
      this.crowd.forEach((el) => {
        el.object3D.position.set(geo.doorX + el.spot.along, 0, geo.hallZ + el.spot.across);
        el.object3D.rotation.set(0, Math.PI / 2, 0);
        el.object3D.visible = !sprayed;
      });
      if (!this.data.guest) {
        // As luzes do corredor acendem (de graça) e a porta abre: o operador
        // vê o bando e o explorador atrás dele.
        this.lightsOn = true;
        this.doorClosed = false;
        this.applyLights();
        this.updateLamps();
        this.sendPower();
        if (!sprayed) hint('O EXPLORADOR CHEGOU — Ele está no corredor, atrás dos partygoers. Ele vai usar o repelente.');
      } else if (!sprayed) {
        // O explorador nasce no corredor, mais adiante, de frente para o bando.
        window.setTimeout(() => {
          this.el.sceneEl.emit('player-teleport', {
            x: geo.doorX + FINALE_SPAWN_ALONG,
            z: geo.hallZ,
            face: { x: geo.doorX, z: geo.hallZ },
          });
        }, 700);
      }
    }
    if (sprayed && this.crowdState === 'blocking') {
      this.crowdState = 'fleeing';
      // O vão da porta vira passagem: dá para entrar na sala (e o operador sair).
      const maze = window.quantumWorld?.maze;
      if (maze?.[geo.wallZ]) maze[geo.wallZ][geo.doorCell] = '.';
      this.crowd.forEach((el) => el.object3D.rotation.set(0, -Math.PI / 2, 0));
      this.lightGlitchUntil = now + 1200;
      if (!this.data.guest) {
        this.doorClosed = false;
        this.sendPower();
        hint('OS PARTYGOERS FUGIRAM — A porta está aberta. Vá encontrar o explorador!');
      }
    }
    if (this.crowdState === 'blocking') {
      this.crowd.forEach((el, index) => {
        el.body.object3D.rotation.z = Math.sin(now / (300 + index * 70) + index) * 0.04;
      });
    } else if (this.crowdState === 'fleeing') {
      let left = 0;
      this.crowd.forEach((el, index) => {
        if (!el.object3D.visible) return;
        el.object3D.position.x -= FLEE_SPEED * (1 + index * 0.12) * dt;
        el.body.object3D.rotation.z = Math.sin(now / 90 + index) * 0.08;
        if (el.object3D.position.x < geo.farX) el.object3D.visible = false;
        else left += 1;
      });
      if (!left) this.crowdState = 'gone';
    }
  },

  updateHands() {
    const tracker = document.getElementById('player')?.components['xr-hands'];
    if (!tracker?.inVr) return;
    [['door', this.doorButton], ['light', this.lightButton]].forEach(([kind, button]) => {
      button.object3D.getWorldPosition(this.world);
      ['left', 'right'].forEach((side) => {
        const hand = tracker.hands?.[side];
        const key = `${kind}-${side}`;
        const touching = Boolean(hand?.tracked && hand.world && hand.world.distanceTo(this.world) < TOUCH_RADIUS);
        if (touching && !this.touching[key]) this.press(kind, 'mão');
        this.touching[key] = touching;
      });
    });
  },
});
