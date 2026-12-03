// Duo, lobby do OPERADOR: uma porta na parede direita dá para um corredor de
// backrooms longo e escuro (o mapa do lobby abre o corredor, ver
// map-generator.js LOBBY_CORRIDOR). Num painel ao lado da porta há dois botões:
// um fecha/abre a porta (uma chapa de metal desce do teto) e o outro acende as
// luzes do corredor, que piscam como fluorescentes velhas.
// Desktop: clique no botão (ou E olhando para ele, de perto). VR: encoste a mão.
//
// Em minutos aleatórios um partygoer vem pelo corredor. Ele só vai embora se a
// porta ficar fechada por 10 s seguidos enquanto ele está lá. Se chegar à porta
// aberta, fica parado no batente encarando o operador e o telão perde o sinal
// (interferência) até a porta ser fechada pelos 10 s.
// ?corredor=rapido: primeira visita em ~15 s e as seguintes a cada ~30 s (testes).
import { SeamlessLoop } from '../seamless-loop.js?v=20261203-loop1';

const DOOR_MODEL = 'url(assets/models/operator-doorframe.glb)';
const BUTTON_MODEL = 'url(assets/models/retro-button.glb)';
const PANEL_CELL_Z = 5.45;
const TOUCH_RADIUS = 0.085;
const PRESS_DISTANCE = 1.7;
const DOOR_SECONDS = 0.9;
const MONSTER_MODEL = 'url(assets/models/partygoer.glb)';
const APPROACH_SOUND = 'assets/audio/partygoer-approach.mp3';
const AMBIENCE_SOUND = 'assets/audio/operator-ambience.mp3';
const MONSTER_HEIGHT = 1.95;
const MONSTER_SPEED = 0.55;
const CLOSED_TO_LEAVE_MS = 10000;
const FAST = new URLSearchParams(location.search).get('corredor') === 'rapido';
// Intervalo entre visitas (ms): 1 a 4 minutos (ou 15 a 35 s no modo de teste).
const VISIT_GAP = FAST ? [15000, 35000] : [60000, 240000];
// Luminárias do corredor (em células, ao longo do corredor).
const LAMP_CELLS = [10, 13, 16, 19];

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

AFRAME.registerComponent('operator-corridor', {
  init() {
    this.doorClosed = false;
    this.lightsOn = false;
    this.doorY = 0;
    this.lastPress = 0;
    this.touching = {};
    this.head = new THREE.Vector3();
    this.forward = new THREE.Vector3();
    this.world = new THREE.Vector3();
    this.toTarget = new THREE.Vector3();
    this.placed = false;
    this.monsterState = 'away';
    this.closedSince = null;
    this.nextVisit = null;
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
    this.el.sceneEl.removeEventListener('maze-world-updated', this.onWorld);
    window.removeEventListener('keydown', this.onKey);
    this.stopApproach();
    this.ambience?.pause();
  },

  // O lobby pode ter sido desenhado antes de virar operador: redesenha com o corredor.
  ensureCorridor() {
    const world = window.quantumWorld;
    if (window.quantumPlayer?.floor !== 0 || !world || window.quantumCoop?.role !== 'operator') return;
    const corridor = window.LOBBY_CORRIDOR || { z: 7, doorX: 8, endX: 19 };
    if (world.maze?.[corridor.z]?.[corridor.doorX] === 'F') {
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

    // Batente da porta (só o batente do modelo; as janelas ficam escondidas).
    this.frame = document.createElement('a-entity');
    this.frame.setAttribute('gltf-model', DOOR_MODEL);
    this.frame.addEventListener('model-loaded', () => {
      const mesh = this.frame.getObject3D('mesh');
      mesh?.traverse((node) => {
        if (/Window|Object_4|Object_6/.test(node.name || '')) node.visible = false;
      });
      this.fitFrame();
    });
    root.appendChild(this.frame);

    // Parede acima do batente até o teto (a célula da porta não tem parede).
    this.lintel = document.createElement('a-box');
    this.lintel.setAttribute('material', 'src: #wall-texture; repeat: 1 0.3; roughness: 1');
    root.appendChild(this.lintel);

    // Chapa de metal que desce do teto e fecha a porta.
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

    // Luminárias do corredor: apagadas até alguém apertar o botão.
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

    // "Cortinas" de escuridão: planos pretos semitransparentes ao longo do
    // corredor. Somadas, deixam o fundo quase preto; com a luz acesa ficam fracas.
    this.curtains = Array.from({ length: 9 }, () => {
      const curtain = document.createElement('a-plane');
      curtain.setAttribute('material', 'shader: flat; color: #000000; transparent: true; opacity: 0.3; depthWrite: false; side: double');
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

    // Painel com os dois botões ao lado da porta.
    this.panel = document.createElement('a-entity');
    this.panelCanvas = document.createElement('canvas');
    this.panelCanvas.width = 512;
    this.panelCanvas.height = 384;
    const board = document.createElement('a-plane');
    board.setAttribute('width', 0.46);
    board.setAttribute('height', 0.345);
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
    this.doorButton = this.makeButton('door', -0.1);
    this.lightButton = this.makeButton('light', 0.1);
    root.appendChild(this.panel);
  },

  makeButton(kind, offsetX) {
    const button = document.createElement('a-entity');
    button.classList.add('clickable');
    button.dataset.corridorButton = kind;
    button.setAttribute('gltf-model', BUTTON_MODEL);
    button.setAttribute('position', `${offsetX} -0.05 0.002`);
    button.restZ = 0.002;
    button.addEventListener('model-loaded', () => {
      const mesh = button.getObject3D('mesh');
      this.fitButton(button);
      // Lâmpada (vidro) de cada botão com material próprio, para acender sozinha.
      mesh?.traverse((node) => {
        if (node.isMesh && /Glass/.test(node.name)) {
          node.material = node.material.clone();
          button.lamp = node.material;
        }
      });
      this.updateLamps();
    });
    button.addEventListener('click', () => {
      if (this.distanceTo(button) < PRESS_DISTANCE + 0.6) this.press(kind, 'clique');
      else hint('PAINEL DA PORTA — chegue mais perto para apertar');
    });
    this.panel.appendChild(button);
    return button;
  },

  // Ajusta o modelo para ~1,95 m, com os pés no chão, olhando para -X (a sala).
  fitMonster() {
    const mesh = this.monsterBody.getObject3D('mesh');
    if (!mesh) return;
    mesh.traverse((node) => {
      if (node.isMesh) node.frustumCulled = false;
    });
    mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(mesh);
    const size = box.getSize(new THREE.Vector3());
    const tall = Math.max(size.y, 0.01);
    const scale = MONSTER_HEIGHT / tall;
    this.monsterBody.object3D.scale.setScalar(scale);
    const center = box.getCenter(new THREE.Vector3());
    this.monsterBody.object3D.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
    window.coopCorridorMonster = { height: size.y, width: size.x, depth: size.z, scale };
  },

  scheduleVisit(now = performance.now()) {
    const [min, max] = VISIT_GAP;
    this.nextVisit = now + min + Math.random() * (max - min);
  },

  // Começa uma visita: aparece no fundo do corredor e vem andando até a porta.
  startVisit() {
    if (!this.placed) return;
    this.monsterState = 'coming';
    this.closedSince = this.doorClosed ? performance.now() : null;
    this.playApproach();
    this.monsterX = this.farX;
    this.monster.object3D.visible = true;
    this.placeMonster();
    this.el.sceneEl.emit('operator-corridor', { monster: 'coming' });
    // As luzes do corredor tremem quando ele chega.
    this.lightGlitchUntil = performance.now() + 1500;
    hint('PASSOS NO CORREDOR — algo está vindo. Feche a porta e segure 10 s');
  },

  // Som da criatura enquanto ela vem pelo corredor (mais alto quanto mais perto).
  playApproach() {
    if (!this.approach) {
      this.approach = new Audio(APPROACH_SOUND);
      this.approach.loop = true;
    }
    this.approach.currentTime = 0;
    this.approach.volume = 0.35;
    this.approach.play().catch(() => {});
  },

  stopApproach() {
    if (this.approach && !this.approach.paused) this.approach.pause();
  },

  placeMonster() {
    this.monster.object3D.position.set(this.monsterX, 0, this.monsterZ);
    // Indo para a sala: olha para -X; voltando: olha para +X.
    this.monster.object3D.rotation.set(0, this.monsterState === 'leaving' ? Math.PI / 2 : -Math.PI / 2, 0);
  },

  updateMonster(now, dt) {
    // Só aparece com a partida em andamento (explorador jogando).
    if (this.monsterState === 'away' && !window.coopOperator?.playing?.()) {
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
        if (this.closedSince === null) this.closedSince = now;
        if (now - this.closedSince >= CLOSED_TO_LEAVE_MS) {
          this.monsterState = 'leaving';
          this.stopApproach();
          this.setThreat(false);
          this.el.sceneEl.emit('operator-corridor', { monster: 'leaving' });
          hint('OS PASSOS SE AFASTAM — ele foi embora (por enquanto)');
        }
      } else {
        this.closedSince = null;
      }
    }

    if (this.monsterState === 'coming') {
      this.monsterX = Math.max(this.stopX, this.monsterX - MONSTER_SPEED * dt);
      if (this.approach) {
        const t = 1 - (this.monsterX - this.stopX) / Math.max(0.01, this.farX - this.stopX);
        // Porta fechada abafa o som.
        this.approach.volume = Math.min(1, (0.3 + 0.7 * t) * (this.doorClosed ? 0.45 : 1));
      }
      if (this.monsterX <= this.stopX) {
        this.monsterState = 'door';
        this.stopApproach();
        if (!this.doorClosed) this.scare();
      }
    } else if (this.monsterState === 'door') {
      // Parado no batente: com a porta aberta, o telão perde o sinal.
      this.setThreat(!this.doorClosed);
    } else if (this.monsterState === 'leaving') {
      this.monsterX += MONSTER_SPEED * 1.4 * dt;
      if (this.monsterX >= this.farX + 0.6) {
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
    hint('ELE ESTÁ NA PORTA — o telão perdeu o sinal. Feche a porta e segure 10 s');
  },

  setThreat(on) {
    if (Boolean(window.coopCorridorThreat) === on) return;
    window.coopCorridorThreat = on;
  },

  // O batente do modelo vem deitado e fora do centro: gira para a largura ficar
  // ao longo de Z (a parede), ajusta para ~1,35 x 2,2 m e centraliza na origem.
  fitFrame() {
    const mesh = this.frame.getObject3D('mesh');
    if (!mesh) return;
    const space = this.frame.object3D;
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.setScalar(1);
    let box = localBox(mesh, space);
    let size = box.getSize(new THREE.Vector3());
    // O menor eixo é a espessura.
    const dims = [size.x, size.y, size.z];
    const thin = dims.indexOf(Math.min(...dims));
    // Altura: entre os dois restantes, o maior (uma porta é mais alta que larga).
    const rest = [0, 1, 2].filter((i) => i !== thin);
    const up = rest.reduce((a, b) => (dims[a] >= dims[b] ? a : b));
    const wide = rest.find((i) => i !== up);
    // Leva "up" para +Y e "thin" para +X (a largura fica em Z).
    const qUp = new THREE.Quaternion().setFromUnitVectors(AXES[up], AXES[1]);
    const thinAfter = AXES[thin].clone().applyQuaternion(qUp);
    const qThin = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(Math.abs(thinAfter.x), 0, Math.abs(thinAfter.z)).normalize(), AXES[0]);
    mesh.quaternion.copy(qThin.multiply(qUp));
    box = localBox(mesh, space);
    size = box.getSize(new THREE.Vector3());
    const sy = 2.22 / Math.max(size.y, 0.01);
    const sz = 1.36 / Math.max(size.z, 0.01);
    mesh.scale.set(sz, sy, sz);
    box = localBox(mesh, space);
    const center = box.getCenter(new THREE.Vector3());
    mesh.position.set(-center.x, -box.min.y, -center.z);
    window.coopCorridorFrame = { dims, thin, up, wide, sy, sz };
  },

  // Botão: vira para a tampa apontar para +Z (para fora da parede), ~11 cm de largura.
  fitButton(button) {
    const mesh = button.getObject3D('mesh');
    if (!mesh) return;
    const space = button.object3D;
    mesh.position.set(0, 0, 0);
    mesh.quaternion.identity();
    mesh.scale.setScalar(1);
    const cap = mesh.getObjectByName('Button');
    const all = localBox(mesh, space);
    const capBox = cap ? localBox(cap, space) : null;
    const out = capBox ? capBox.getCenter(new THREE.Vector3()).sub(all.getCenter(new THREE.Vector3())) : new THREE.Vector3(0, 0, 1);
    const size = all.getSize(new THREE.Vector3());
    // Direção para fora: o eixo mais fino, com o sinal de onde a tampa fica.
    const dims = [size.x, size.y, size.z];
    const thin = dims.indexOf(Math.min(...dims));
    const sign = Math.sign(out.getComponent(thin)) || 1;
    const outward = AXES[thin].clone().multiplyScalar(sign);
    mesh.quaternion.setFromUnitVectors(outward, AXES[2]);
    let box = localBox(mesh, space);
    const fitted = box.getSize(new THREE.Vector3());
    const scale = 0.13 / Math.max(fitted.x, fitted.y, 0.0001);
    mesh.scale.setScalar(scale);
    box = localBox(mesh, space);
    const center = box.getCenter(new THREE.Vector3());
    mesh.position.set(-center.x, -center.y, -box.min.z);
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

  // Põe tudo no lugar a partir da célula da porta no mapa atual.
  place(corridor) {
    const world = window.quantumWorld;
    const lobby = window.quantumPlayer?.floor === 0;
    if (!corridor || !world || !lobby) {
      this.el.object3D.visible = false;
      this.placed = false;
      return;
    }
    const size = world.cellSize;
    const at = (cell) => world.origin + cell * size;
    const height = window.quantumPhysics?.WALL_HEIGHT ?? 2.8;
    const wallX = at(corridor.doorX - 1) + size / 2;
    const doorZ = at(corridor.z);
    this.wallX = wallX;
    this.height = height;

    this.frame.object3D.position.set(wallX + 0.02, 0, doorZ);
    const frameTop = 2.19;
    this.lintel.setAttribute('width', 0.12);
    this.lintel.setAttribute('depth', size);
    this.lintel.setAttribute('height', height - frameTop + 0.02);
    this.lintel.object3D.position.set(wallX + 0.06, frameTop + (height - frameTop) / 2, doorZ);

    // A chapa fica um pouco para dentro do batente.
    const doorHeight = 2.16;
    this.doorHeight = doorHeight;
    this.door.object3D.position.set(wallX + 0.16, 0, doorZ);
    this.plate.setAttribute('width', 0.05);
    this.plate.setAttribute('depth', size + 0.02);
    this.plate.setAttribute('height', doorHeight);
    this.plate.object3D.position.set(0, doorHeight / 2, 0);
    [...this.door.querySelectorAll('[data-rib]')].forEach((rib) => {
      const i = Number(rib.dataset.rib);
      rib.setAttribute('width', 0.07);
      rib.setAttribute('depth', size + 0.02);
      rib.setAttribute('height', 0.035);
      rib.object3D.position.set(0, 0.32 + i * 0.3, 0);
    });
    const stripes = this.door.querySelector('[data-stripes]');
    stripes.setAttribute('width', size);
    stripes.setAttribute('height', 0.16);
    stripes.object3D.position.set(-0.04, 0.12, 0);
    stripes.object3D.rotation.set(0, -Math.PI / 2, 0);

    this.lamps.forEach((lamp, index) => {
      lamp.setAttribute('width', 0.5);
      lamp.setAttribute('height', 0.9);
      lamp.object3D.position.set(at(LAMP_CELLS[index]), height - 0.02, doorZ);
    });
    this.lights.forEach((light, index) => {
      light.object3D.position.set(at(index === 0 ? 11 : 16.5), height - 0.35, doorZ);
    });
    this.curtains.forEach((curtain, index) => {
      curtain.setAttribute('width', size + 0.02);
      curtain.setAttribute('height', height);
      curtain.object3D.position.set(at(corridor.doorX + 1.6 + index * 1.1), height / 2, doorZ);
      curtain.object3D.rotation.set(0, -Math.PI / 2, 0);
    });

    // Painel na parede direita, entre a placa da água e a porta, virado para a sala.
    this.panel.object3D.position.set(wallX - 0.012, 1.3, at(PANEL_CELL_Z));
    this.panel.object3D.rotation.set(0, -Math.PI / 2, 0);

    this.monsterZ = doorZ;
    this.farX = at(corridor.endX);
    this.stopX = at(corridor.doorX + 1) - 0.05;
    if (this.monsterState !== 'away') this.placeMonster();

    this.el.object3D.visible = true;
    this.placed = true;
    this.applyDoor(true);
    this.applyLights();
  },

  drawPanel() {
    if (!this.panelTexture) return;
    const ctx = this.panelCanvas.getContext('2d');
    const { width, height } = this.panelCanvas;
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
    ctx.fillText('CORREDOR // C-7', width / 2, 56);
    ctx.font = 'bold 26px "Courier New", monospace';
    const columns = [
      { x: width / 2 - 111, label: 'PORTA', state: this.doorClosed ? 'FECHADA' : 'ABERTA', on: this.doorClosed, color: '#ff5a4e' },
      { x: width / 2 + 111, label: 'LUZ', state: this.lightsOn ? 'ACESA' : 'APAGADA', on: this.lightsOn, color: '#ffe69b' },
    ];
    columns.forEach(({ x, label, state, on, color }) => {
      ctx.fillStyle = '#d8bc75';
      ctx.fillText(label, x, 122);
      ctx.fillStyle = on ? color : '#6d6450';
      ctx.font = '22px "Courier New", monospace';
      ctx.fillText(state, x, height - 34);
      ctx.font = 'bold 26px "Courier New", monospace';
    });
    if (this.monsterState && this.monsterState !== 'away' && this.monsterState !== 'leaving') {
      const held = this.closedSince === null ? 0 : (performance.now() - this.closedSince) / 1000;
      const left = Math.max(0, Math.ceil(CLOSED_TO_LEAVE_MS / 1000 - held));
      ctx.fillStyle = Math.floor(performance.now() / 400) % 2 ? '#ff5a4e' : '#7a1f18';
      ctx.font = 'bold 24px "Courier New", monospace';
      ctx.fillText(this.doorClosed ? `SEGURE A PORTA: ${left} s` : 'MOVIMENTO NO CORREDOR', width / 2, 84);
    }
    this.panelTexture.needsUpdate = true;
  },

  updateLamps() {
    const set = (button, on, color) => {
      if (!button?.lamp) return;
      button.lamp.emissive?.set(on ? color : '#000000');
      button.lamp.emissiveIntensity = on ? 1.2 : 0;
    };
    set(this.doorButton, this.doorClosed, '#ff3b2e');
    set(this.lightButton, this.lightsOn, '#ffe08a');
    this.drawPanel();
  },

  press(kind, source) {
    const now = performance.now();
    if (now - this.lastPress < 450 || !this.placed) return;
    this.lastPress = now;
    const button = kind === 'door' ? this.doorButton : this.lightButton;
    button.pressedAt = now;
    if (kind === 'door') {
      this.doorClosed = !this.doorClosed;
      hint(this.doorClosed ? 'PORTA FECHADA — o corredor ficou do lado de fora' : 'PORTA ABERTA');
    } else {
      this.lightsOn = !this.lightsOn;
      this.applyLights();
      hint(this.lightsOn ? 'LUZ DO CORREDOR ACESA — as lâmpadas não aguentam muito tempo' : 'LUZ DO CORREDOR APAGADA');
    }
    window.coopCorridor = { door: this.doorClosed ? 'fechada' : 'aberta', light: this.lightsOn, source };
    this.el.sceneEl.emit('operator-corridor', { ...window.coopCorridor });
    this.updateLamps();
  },

  applyLights() {
    this.curtains.forEach((curtain) => curtain.setAttribute('material', 'opacity', this.lightsOn ? 0.07 : 0.3));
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
    let bestDot = 0.93;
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
    const on = Boolean(window.quantumPlayer?.active && window.quantumPlayer.floor === 0);
    if (on && !this.ambience) {
      this.ambience = new SeamlessLoop(AMBIENCE_SOUND, 0.4);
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

    // Botões afundam um instante ao apertar.
    [this.doorButton, this.lightButton].forEach((button) => {
      const pressed = performance.now() - (button.pressedAt || -1e9) < 180;
      button.object3D.position.z = button.restZ - (pressed ? 0.008 : 0);
    });

    this.updateMonster(performance.now(), dt);

    // Luzes acesas piscam como fluorescentes velhas (e falham quando ele chega).
    const glitch = performance.now() < (this.lightGlitchUntil || 0);
    if (this.lightsOn && glitch) {
      const on = Math.random() > 0.6;
      this.lights.forEach((light) => light.setAttribute('light', 'intensity', on ? 0.9 : 0));
    } else if (this.lightsOn) {
      this.lights.forEach((light, index) => {
        const base = 0.85;
        const flick = Math.sin(time / (70 + index * 23)) * Math.sin(time / (310 + index * 97));
        const drop = flick > 0.82 ? 0.1 : flick < -0.9 ? 0.35 : 1;
        light.setAttribute('light', 'intensity', base * drop);
        this.lamps[index * 2]?.setAttribute('material', 'color', drop < 1 ? '#6a6450' : '#fff4cf');
      });
    }

    this.updateHands();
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
