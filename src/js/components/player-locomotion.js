// Locomoção (sempre com colisão no labirinto):
// - VR: marchar no lugar (o sobe e desce da cabeça a cada passo) anda; balançar
//   os braços junto acelera, mas sozinho não anda.
// - Desktop: WASD ou setas andam, Shift corre, arrastar o mouse olha.
const KEY_DIRECTIONS = {
  KeyW: [0, 1],
  KeyS: [0, -1],
  KeyA: [-1, 0],
  KeyD: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

// Q e E agora pegam o QPS e a Água de Amêndoa; no desktop o giro fica com o mouse.
const TURN_KEYS = {};

// Placa de boas-vindas do lobby (painel solto à frente do spawn, em lobby-content.js).
const LOBBY_WELCOME_CELL = { x: 3.15, z: 1.35 };

AFRAME.registerComponent('player-locomotion', {
  schema: {
    keyboardSpeed: { type: 'number', default: 2.2 },
    turnSpeed: { type: 'number', default: 1.8 },
    swingDeadzone: { type: 'number', default: 0.35 },
    swingGain: { type: 'number', default: 1.5 },
    maxSwingSpeed: { type: 'number', default: 2.6 },
    // Quanto o balanço dos braços acelera a marcha (sem passos, braços não andam).
    armBoost: { type: 'number', default: 0.5 },
    runMultiplier: { type: 'number', default: 1.9 },
    // Marcha no lugar: velocidade vertical média da cabeça acima da zona morta.
    stepDeadzone: { type: 'number', default: 0.06 },
    stepGain: { type: 'number', default: 10 },
    maxStepSpeed: { type: 'number', default: 2.2 },
  },

  init() {
    // Não use `get ...()` na definição: o A-Frame lê getters ao registrar o
    // componente (sem `this.el`) e o registro falha com TypeError.
    Object.defineProperty(this, 'tracker', {
      get: () => this.el.components['xr-hands'],
    });
    Object.defineProperty(this, 'sceneTime', {
      get: () => this.el.sceneEl.time / 1000,
    });

    this.keys = new Set();
    this.swingSpeed = 0;
    this.running = false;
    // Detector de passos: trocas de sentido (sobe/desce) da cabeça.
    this.bob = { vy: 0, sign: 0, reversals: [] };
    this.lastValid = null;
    // Quadros até virar o jogador (spawn). Espera a cabeça e o andar atualizarem.
    this.facingFrames = 2;
    this.ticks = 0;
    this.skipReason = 'ainda sem tick';
    this.lastMove = 0;
    this.lastApplied = 0;
    this.forward = new THREE.Vector3();
    this.right = new THREE.Vector3();

    this.onKeyDown = (event) => {
      this.running = event.shiftKey;
      if (!KEY_DIRECTIONS[event.code] && !TURN_KEYS[event.code]) return;
      if (event.code.startsWith('Arrow')) event.preventDefault(); // não rolar a página
      this.keys.add(event.code);
    };
    this.onKeyUp = (event) => {
      this.running = event.shiftKey;
      this.keys.delete(event.code);
    };
    this.onBlur = () => {
      this.keys.clear();
      this.running = false;
    };

    this.onPhaseRequest = () => this.requestPhaseShift();
    this.onPhaseResolved = ({ detail }) => {
      if (detail.success && detail.target) this.teleportHead(detail.target.x, detail.target.z);
    };
    this.onWorldUpdated = () => this.escapeSolidCell();
    this.onTeleport = ({ detail }) => {
      this.teleportHead(detail.x, detail.z);
      // `face`: ponto do mundo para onde o jogador fica virado ao chegar.
      this.faceTarget = detail.face || null;
      this.faceTargetAt = performance.now();
      this.requestFacing(3);
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    this.el.sceneEl.addEventListener('phase-shift-request', this.onPhaseRequest);
    this.el.sceneEl.addEventListener('phase-shift-resolved', this.onPhaseResolved);
    this.el.sceneEl.addEventListener('maze-world-updated', this.onWorldUpdated);
    this.el.sceneEl.addEventListener('player-teleport', this.onTeleport);
    // Ao entrar no VR a pose da cabeça muda: espera alguns quadros com o
    // rastreamento ativo e vira o jogador para a placa de boas-vindas.
    this.onEnterVr = () => this.requestFacing(30);
    this.onLobbyEntered = () => this.requestFacing(3);
    this.el.sceneEl.addEventListener('enter-vr', this.onEnterVr);
    this.el.sceneEl.addEventListener('lobby-entered', this.onLobbyEntered);

    // Diagnóstico: no console do navegador, rode quantumDebug().
    window.quantumDebug = () => ({
      ticks: this.ticks,
      skip: this.skipReason,
      move: Number(this.lastMove.toFixed(4)),
      applied: Number(this.lastApplied.toFixed(4)),
      keys: [...this.keys],
      worldReady: Boolean(window.quantumWorld),
      physicsReady: Boolean(window.quantumPhysics),
      trackerReady: Boolean(this.tracker),
      inVr: Boolean(this.tracker?.inVr),
      head: this.tracker ? this.tracker.head.world.toArray() : null,
      cell: window.quantumWorld && this.tracker
        ? window.quantumPhysics.worldToCell(window.quantumWorld, this.tracker.head.world.x, this.tracker.head.world.z)
        : null,
    });
  },

  remove() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.el.sceneEl.removeEventListener('phase-shift-request', this.onPhaseRequest);
    this.el.sceneEl.removeEventListener('phase-shift-resolved', this.onPhaseResolved);
    this.el.sceneEl.removeEventListener('maze-world-updated', this.onWorldUpdated);
    this.el.sceneEl.removeEventListener('player-teleport', this.onTeleport);
    this.el.sceneEl.removeEventListener('enter-vr', this.onEnterVr);
    this.el.sceneEl.removeEventListener('lobby-entered', this.onLobbyEntered);
    delete window.quantumDebug;
  },

  updateBasis() {
    const { forward } = this.tracker.head;
    this.forward.set(forward.x, 0, forward.z);
    if (this.forward.lengthSq() < 1e-6) this.forward.set(0, 0, -1);
    this.forward.normalize();
    this.right.set(-this.forward.z, 0, this.forward.x);
  },

  // Marcha no lugar: cada passo faz a cabeça subir e descer alguns centímetros.
  // Conta só quando o sobe e desce se repete (2+ trocas de sentido em 1,2 s),
  // para que agachar ou olhar para baixo uma vez não ande.
  computeStepSpeed(dt) {
    const { head } = this.tracker;
    const bob = this.bob;
    const now = this.sceneTime;
    const vy = head.velocity.y;
    // Andar de verdade (room-scale) já move a cabeça: não soma passo virtual.
    const physicalWalk = Math.hypot(head.velocity.x, head.velocity.z) > 0.6;

    bob.vy += (Math.abs(vy) - bob.vy) * Math.min(1, dt * 4);
    const sign = vy > 0.08 ? 1 : (vy < -0.08 ? -1 : 0);
    if (sign !== 0 && sign !== bob.sign) {
      if (bob.sign !== 0) bob.reversals.push(now);
      bob.sign = sign;
    }
    while (bob.reversals.length && now - bob.reversals[0] > 1.2) bob.reversals.shift();

    if (physicalWalk || bob.reversals.length < 2) return 0;
    return Math.min(this.data.maxStepSpeed, Math.max(0, bob.vy - this.data.stepDeadzone) * this.data.stepGain);
  },

  // Andar exige marchar no lugar (pernas: o sobe e desce da cabeça). Balançar os
  // braços sozinho não anda; junto com os passos, deixa o passo mais rápido.
  computeSwingSpeed(dt) {
    const { hands, head } = this.tracker;
    const gestures = this.el.components['hand-gestures'];
    const tracked = ['left', 'right'].filter((side) => hands[side].tracked);
    // Roda todo quadro para o detector de passos não perder trocas de sentido.
    const step = this.computeStepSpeed(dt);
    let target = 0;

    if (step > 0 && tracked.length > 0 && !gestures?.isBusy()) {
      const swing = tracked.reduce((total, side) => (
        total + hands[side].velocity.clone().sub(head.velocity).length()
      ), 0) / tracked.length;
      const oneHandPenalty = tracked.length === 1 ? 0.6 : 1;
      target = Math.min(
        this.data.maxSwingSpeed,
        Math.max(0, swing - this.data.swingDeadzone) * this.data.swingGain * oneHandPenalty
      );
    }
    target = step > 0 && !gestures?.isBusy()
      ? Math.min(this.data.maxSwingSpeed, step + target * this.data.armBoost)
      : 0;

    const smoothing = Math.min(1, dt * (target > this.swingSpeed ? 5 : 3));
    this.swingSpeed += (target - this.swingSpeed) * smoothing;
    return this.swingSpeed < 0.02 ? 0 : this.swingSpeed;
  },

  computeDesiredMove(dt) {
    const move = new THREE.Vector3();
    const tracker = this.tracker;

    this.keys.forEach((code) => {
      const direction = KEY_DIRECTIONS[code];
      if (!direction) return; // teclas de giro
      const [strafe, ahead] = direction;
      move.addScaledVector(this.forward, ahead).addScaledVector(this.right, strafe);
    });
    const run = this.running && !tracker.inVr ? this.data.runMultiplier : 1;
    if (move.lengthSq() > 0) move.normalize().multiplyScalar(this.data.keyboardSpeed * run * dt);

    if (tracker.inVr) {
      move.addScaledVector(this.forward, this.computeSwingSpeed(dt) * dt);

      // Fallback para controles: analógico esquerdo para frente/trás.
      const stickY = tracker.hands.left.thumbstick.y;
      if (Math.abs(stickY) > 0.25) {
        move.addScaledVector(this.forward, -stickY * this.data.keyboardSpeed * 0.7 * dt);
      }
    }

    return move;
  },

  // Giro por teclado (só no desktop; em VR o giro é físico ou em passos pelo analógico).
  applyKeyboardTurn(dt) {
    if (this.tracker.inVr) return;

    let turn = 0;
    this.keys.forEach((code) => {
      turn += TURN_KEYS[code] || 0;
    });
    if (turn !== 0) this.tracker.rotateAroundHead(turn * this.data.turnSpeed * dt);
  },

  requestFacing(frames) {
    this.facingFrames = Math.max(this.facingFrames || 0, frames);
  },

  // Faz o jogador nascer olhando para um corredor aberto, e não para uma parede.
  // No lobby, nasce de frente para a placa de boas-vindas (FASE 0 // LOBBY),
  // no desktop e no VR.
  faceOpenDirection() {
    const world = window.quantumWorld;
    const physics = window.quantumPhysics;
    const tracker = this.tracker;
    if (!world || !physics?.bestOpenDirection || !tracker) return;

    const head = tracker.head.world;
    let open = null;
    // O ponto pedido no teleporte vale por alguns segundos (no VR a pose ainda
    // pode mudar nos primeiros quadros); depois volta ao comportamento normal.
    if (this.faceTarget && performance.now() - this.faceTargetAt > 4000) this.faceTarget = null;
    if (this.faceTarget) {
      open = { x: this.faceTarget.x - head.x, z: this.faceTarget.z - head.z };
    } else if (window.quantumPlayer?.floor === 0) {
      const target = {
        x: world.origin + LOBBY_WELCOME_CELL.x * world.cellSize,
        z: world.origin + LOBBY_WELCOME_CELL.z * world.cellSize,
      };
      open = { x: target.x - head.x, z: target.z - head.z };
    } else if (!tracker.inVr) {
      open = physics.bestOpenDirection(world.maze, physics.worldToCell(world, head.x, head.z));
    }
    if (!open) return;

    this.updateBasis();
    const yawOf = (x, z) => Math.atan2(-x, -z);
    tracker.rotateAroundHead(yawOf(open.x, open.z) - yawOf(this.forward.x, this.forward.z));
  },

  tick(time, delta) {
    const world = window.quantumWorld;
    const physics = window.quantumPhysics;
    this.ticks += 1;
    if (!this.tracker || !world || !physics) {
      this.skipReason = !this.tracker ? 'sem xr-hands' : (!world ? 'sem mundo (quantumWorld)' : 'sem física');
      return;
    }
    // Com o menu inicial aberto (antes de entrar ou depois do Esc) ninguém anda.
    this.startScreen = this.startScreen || document.getElementById('start-screen');
    if (this.startScreen && !this.startScreen.hidden) {
      this.skipReason = 'menu inicial aberto';
      return;
    }
    this.skipReason = 'ok';

    if (this.facingFrames > 0) {
      this.facingFrames -= 1;
      if (this.facingFrames === 0) this.faceOpenDirection();
    }

    const dt = Math.min(0.1, delta / 1000);
    this.applyKeyboardTurn(dt);
    this.updateBasis();
    const move = this.computeDesiredMove(dt);
    const head = this.tracker.head.world;
    const rig = this.el.object3D;

    if (!this.lastValid) this.lastValid = { x: head.x, z: head.z };

    // Encostar numa parede em superposição a MEDE (qubit simulado, regra de Born).
    const measured = physics.observeSuperposedWalls(world, this.lastValid.x, this.lastValid.z, physics.PLAYER_RADIUS, this.sceneTime);
    (measured || []).forEach((result) => {
      const chance = Math.round(result.probability * 100);
      const partner = result.partner ? ' — a parede emaranhada com ela acabou de virar o oposto' : '';
      this.el.sceneEl.emit('wall-measured', result);
      this.el.sceneEl.emit('interaction-hint', {
        text: result.open
          ? `MEDIU A PAREDE: PASSAGEM (a chance era ${chance}%)${partner}`
          : `MEDIU A PAREDE: PAREDE (a chance de passagem era ${chance}%) — afaste-se e espere a amplitude voltar${partner}`,
      });
    });

    // O movimento físico da cabeça também passa pela colisão (room-scale).
    const desired = { x: head.x + move.x, z: head.z + move.z };
    const resolved = physics.resolveMove(
      world,
      this.lastValid,
      { x: desired.x - this.lastValid.x, z: desired.z - this.lastValid.z },
      physics.PLAYER_RADIUS,
      this.sceneTime
    );

    rig.position.x += resolved.x - head.x;
    rig.position.z += resolved.z - head.z;
    this.lastMove = move.length();
    this.lastApplied = Math.hypot(resolved.x - head.x, resolved.z - head.z);
    this.lastValid = resolved;
    this.isMoving = move.lengthSq() > 1e-6;
  },

  requestPhaseShift() {
    const world = window.quantumWorld;
    const physics = window.quantumPhysics;
    if (!world || !physics || !this.tracker) return;

    this.updateBasis();
    const head = this.tracker.head.world;
    const target = physics.findPhaseTarget(
      world,
      { x: head.x, z: head.z },
      { x: this.forward.x, z: this.forward.z },
      this.sceneTime
    );

    const reason = target ? null : physics.phaseBlocker?.(
      world,
      { x: head.x, z: head.z },
      { x: this.forward.x, z: this.forward.z },
      this.sceneTime
    );
    this.el.sceneEl.emit(target ? 'phase-shift-attempt' : 'phase-shift-blocked', { target, reason });
  },

  teleportHead(x, z) {
    const head = this.tracker?.head.world;
    if (!head) return;

    this.el.object3D.position.x += x - head.x;
    this.el.object3D.position.z += z - head.z;
    head.x = x;
    head.z = z;
    this.lastValid = { x, z };
  },

  // Quando o colapso redesenha o labirinto, o jogador pode ficar dentro de uma parede.
  escapeSolidCell() {
    const world = window.quantumWorld;
    const physics = window.quantumPhysics;
    const head = this.tracker?.head.world;
    if (!world || !physics || !head) return;

    const current = physics.worldToCell(world, head.x, head.z);
    if (!physics.isCellSolid(world, current.x, current.z)) return;

    let nearest = null;
    world.maze.forEach((row, z) => {
      row.forEach((cell, x) => {
        if (cell !== '.') return;
        const distance = physics.cellDistance(current, { x, z });
        if (!nearest || distance < nearest.distance) nearest = { x, z, distance };
      });
    });

    if (nearest) {
      const target = physics.cellToWorld(world, nearest.x, nearest.z);
      this.teleportHead(target.x, target.z);
    }
  },
});
