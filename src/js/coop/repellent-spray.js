// Final do duo, no navegador do EXPLORADOR: ele chega ao corredor do lobby do
// operador com a lata do REPELENTE DE SORRISOS na mão, e um bando de
// partygoers bloqueia a porta (operator-corridor.js). Borrifar o spray neles:
//   - VR: com a mão (ou o controle) que segura a lata, faça a pinça (ou aperte o
//     gatilho), apontando para eles. A lata passa para a mão que borrifou.
//   - Desktop: F (a lata fica no canto da tela).
// Acertou (perto e mirando): avisa o operador, o bando foge e a porta abre.
const MODEL = 'url(assets/models/smiler-repellent.glb)';
const COOLDOWN_MS = 450;
const RANGE = 7;
const AIM_DOT = 0.55;
const PARTICLES = 34;
const LIFE_S = 1.1;

let mistTexture = null;
function mist() {
  if (mistTexture) return mistTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 248, 224, 0.9)');
  grad.addColorStop(0.5, 'rgba(230, 215, 185, 0.35)');
  grad.addColorStop(1, 'rgba(230, 215, 185, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  mistTexture = new THREE.CanvasTexture(canvas);
  return mistTexture;
}

// Chiado do spray: ruído branco filtrado, sem arquivo de áudio.
let audio = null;
function hiss() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const length = Math.floor(audio.sampleRate * 0.7);
    const buffer = audio.createBuffer(1, length, audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 5200;
    filter.Q.value = 0.7;
    const gain = audio.createGain();
    const t = audio.currentTime;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.5, t + 0.04);
    gain.gain.linearRampToValueAtTime(0.35, t + 0.45);
    gain.gain.linearRampToValueAtTime(0, t + 0.7);
    source.connect(filter).connect(gain).connect(audio.destination);
    source.start();
  } catch (error) {
    // Sem áudio: o spray continua funcionando.
  }
}

function hint(text) {
  document.querySelector('a-scene')?.emit('interaction-hint', { text });
}

AFRAME.registerComponent('repellent-spray', {
  init() {
    this.side = 'right';
    this.lastSpray = 0;
    this.particles = [];
    this.origin = new THREE.Vector3();
    this.direction = new THREE.Vector3();
    this.quat = new THREE.Quaternion();

    this.can = document.createElement('a-entity');
    this.model = document.createElement('a-entity');
    this.model.setAttribute('gltf-model', MODEL);
    // Bico (+Z do modelo) para a frente (-Z), mostrando um pouco do rótulo.
    this.model.setAttribute('rotation', '0 160 0');
    this.model.addEventListener('model-loaded', () => {
      this.cap = this.model.getObject3D('mesh')?.getObjectByName('cap') || null;
      this.model.getObject3D('mesh')?.traverse((node) => { node.frustumCulled = false; });
    });
    this.can.appendChild(this.model);
    this.el.sceneEl.appendChild(this.can);
    this.inVr = null;

    this.onKey = (event) => {
      if (event.code !== 'KeyF' || event.repeat) return;
      if (event.target instanceof HTMLInputElement) return;
      this.spray();
    };
    this.onPinch = ({ detail }) => {
      if (!this.tracker()?.inVr) return;
      this.side = detail?.hand === 'left' ? 'left' : 'right';
      this.spray();
    };
    window.addEventListener('keydown', this.onKey);
    this.player = document.getElementById('player');
    this.player?.addEventListener('hand-pinchstart', this.onPinch);
  },

  remove() {
    window.removeEventListener('keydown', this.onKey);
    this.player?.removeEventListener('hand-pinchstart', this.onPinch);
    this.particles.forEach((p) => p.parent?.remove(p));
    this.can.parentNode?.removeChild(this.can);
  },

  tracker() {
    return this.player?.components['xr-hands'];
  },

  // Desktop: a lata fica presa à câmera, no canto de baixo à direita.
  // VR: acompanha a mão, em pé, com o bico para onde a mão aponta.
  placeCan() {
    const tracker = this.tracker();
    const vr = Boolean(tracker?.inVr);
    if (vr !== this.inVr) {
      this.inVr = vr;
      const head = document.getElementById('head');
      if (vr) {
        this.el.sceneEl.object3D.add(this.can.object3D);
        this.can.object3D.scale.setScalar(1);
      } else if (head) {
        head.object3D.add(this.can.object3D);
        this.can.object3D.position.set(0.23, -0.29, -0.5);
        this.can.object3D.rotation.set(0.15, 0, 0);
        this.can.object3D.scale.setScalar(0.6);
      }
    }
    if (!vr) return;
    let hand = tracker.hands?.[this.side];
    if (!hand?.tracked) {
      const other = this.side === 'right' ? 'left' : 'right';
      if (tracker.hands?.[other]?.tracked) {
        this.side = other;
        hand = tracker.hands[other];
      }
    }
    if (!hand?.tracked) {
      this.can.object3D.visible = false;
      return;
    }
    this.can.object3D.visible = true;
    this.can.object3D.position.copy(hand.world).add({ x: 0, y: -0.12, z: 0 });
    this.aim(this.direction);
    this.can.object3D.rotation.set(0, Math.atan2(-this.direction.x, -this.direction.z), 0);
  },

  // Para onde o spray vai: o raio da mão no VR, a câmera no desktop.
  aim(target) {
    const tracker = this.tracker();
    const hand = tracker?.hands?.[this.side];
    if (tracker?.inVr && hand?.rayValid) {
      target.copy(hand.rayDirection).transformDirection(this.player.object3D.matrixWorld);
    } else {
      document.getElementById('head')?.object3D.getWorldDirection(target).negate();
    }
    return target.normalize();
  },

  spray() {
    const now = performance.now();
    if (now - this.lastSpray < COOLDOWN_MS) return;
    this.lastSpray = now;
    if (this.cap) this.cap.visible = false;
    hiss();
    this.emitMist();
    this.checkHit();
  },

  emitMist() {
    const scene = this.el.sceneEl.object3D;
    this.can.object3D.updateMatrixWorld(true);
    // Bico: no topo da lata (~27 cm).
    this.origin.set(0, 0.25, 0);
    this.model.object3D.localToWorld(this.origin);
    this.aim(this.direction);
    for (let i = 0; i < PARTICLES; i += 1) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: mist(), color: 0xfff5d6, transparent: true, opacity: 0.35,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      sprite.position.copy(this.origin);
      sprite.scale.setScalar(0.03 + Math.random() * 0.03);
      const speed = 2.2 + Math.random() * 2;
      sprite.userData = {
        velocity: this.direction.clone().multiplyScalar(speed).add({
          x: (Math.random() - 0.5) * 0.5, y: (Math.random() - 0.4) * 0.35, z: (Math.random() - 0.5) * 0.5,
        }),
        age: 0,
      };
      scene.add(sprite);
      this.particles.push(sprite);
    }
  },

  // Perto do bando e mirando nele: o operador fica sabendo e eles fogem.
  checkHit() {
    const coop = window.quantumCoop;
    if (coop?.sprayed) return;
    const center = document.getElementById('operator-corridor')?.components['operator-corridor']?.crowdCenter();
    if (!center) return;
    const head = this.tracker()?.head.world;
    if (!head) return;
    const dx = center.x - head.x;
    const dz = center.z - head.z;
    const distance = Math.hypot(dx, dz);
    const dot = (this.direction.x * dx + this.direction.z * dz) / Math.max(0.001, distance * Math.hypot(this.direction.x, this.direction.z));
    if (distance > RANGE) {
      hint('LONGE DEMAIS — Chegue mais perto dos partygoers e borrife de novo.');
      return;
    }
    if (dot < AIM_DOT) {
      hint('ERROU — Mire a lata nos partygoers e borrife de novo.');
      return;
    }
    coop.sprayed = true;
    coop.send?.({ t: 'spray' });
    this.el.sceneEl.emit('screen-effect', { type: 'flash', color: '#fff5d6', duration: 700, peak: 0.25 });
    hint('FUNCIONOU — Os partygoers fugiram. Entre pela porta e encontre o operador.');
  },

  tick(time, delta) {
    this.placeCan();
    if (!this.particles.length) return;
    const dt = Math.min(0.1, (delta || 16) / 1000);
    this.particles = this.particles.filter((sprite) => {
      const data = sprite.userData;
      data.age += dt;
      if (data.age > LIFE_S) {
        sprite.parent?.remove(sprite);
        sprite.material.dispose();
        return false;
      }
      data.velocity.multiplyScalar(1 - 1.6 * dt);
      sprite.position.addScaledVector(data.velocity, dt);
      sprite.scale.multiplyScalar(1 + 1.5 * dt);
      sprite.material.opacity = 0.35 * (1 - data.age / LIFE_S);
      return true;
    });
  },
});
