// Visor Zeta no VR: com o visor ligado, o mapa do QPS e o circuito quântico
// aparecem flutuando na parte de baixo do campo de visão, como um HUD de
// óculos. No desktop esses painéis ficam na tela (phase-telemetry, H e M).
// O HUD acompanha a cabeça com um pequeno atraso para não parecer colado.
const HUD_DISTANCE = 0.62;
const HUD_DROP = 0.2;
const HUD_SPREAD = 0.15;
const MAP_SIZE = { width: 0.19, height: 0.228 };
const CIRCUIT_SIZE = { width: 0.26, height: 0.116 };
const FOLLOW = 5;

function hudMaterial(map) {
  return new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    opacity: 0,
    toneMapped: false,
    fog: false,
    depthWrite: false,
    depthTest: false,
  });
}

AFRAME.registerComponent('visor-hud', {
  init() {
    this.opacity = 0;
    this.forward = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.placed = false;

    this.group = new THREE.Group();
    this.mapMaterial = hudMaterial(null);
    this.mapPanel = new THREE.Mesh(new THREE.PlaneGeometry(MAP_SIZE.width, MAP_SIZE.height), this.mapMaterial);
    this.mapPanel.position.set(-HUD_SPREAD, 0.03, 0);
    this.mapPanel.rotation.y = 0.28;
    this.mapPanel.renderOrder = 950;
    this.group.add(this.mapPanel);

    // O canvas do circuito (phase-telemetry) é transparente: no visor ele vai
    // para um canvas próprio, com fundo escuro e título, para ler no headset.
    this.source = document.getElementById('circuit-canvas');
    this.circuitCanvas = document.createElement('canvas');
    this.circuitCanvas.width = 600;
    this.circuitCanvas.height = 268;
    this.circuitTexture = this.source ? new THREE.CanvasTexture(this.circuitCanvas) : null;
    if (this.circuitTexture && 'colorSpace' in this.circuitTexture) this.circuitTexture.colorSpace = THREE.SRGBColorSpace;
    this.circuitMaterial = hudMaterial(this.circuitTexture);
    this.circuitPanel = new THREE.Mesh(new THREE.PlaneGeometry(CIRCUIT_SIZE.width, CIRCUIT_SIZE.height), this.circuitMaterial);
    this.circuitPanel.position.set(HUD_SPREAD + 0.03, 0, 0);
    this.circuitPanel.rotation.y = -0.28;
    this.circuitPanel.renderOrder = 950;
    this.group.add(this.circuitPanel);

    this.el.setObject3D('mesh', this.group);
    this.el.object3D.visible = false;
    this.lastCircuit = 0;
  },

  remove() {
    this.el.removeObject3D('mesh');
    [this.mapPanel, this.circuitPanel].forEach((panel) => panel.geometry.dispose());
    this.mapMaterial.dispose();
    this.circuitMaterial.dispose();
    this.circuitTexture?.dispose();
  },

  drawCircuit() {
    const ctx = this.circuitCanvas.getContext('2d');
    const { width, height } = this.circuitCanvas;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(8, 8, 4, 0.9)';
    ctx.fillRect(2, 2, width - 4, height - 4);
    ctx.strokeStyle = 'rgba(228, 199, 125, 0.45)';
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, width - 4, height - 4);
    ctx.fillStyle = '#d8bc75';
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.textBaseline = 'top';
    ctx.fillText('CIRCUITO // 12 QUBITS', 16, 10);
    ctx.drawImage(this.source, 20, 38, width - 40, height - 48);
    this.circuitTexture.needsUpdate = true;
  },

  tick(time, delta) {
    const tracker = this.el.parentEl?.components['xr-hands'];
    if (!tracker) return;
    const player = window.quantumPlayer;
    const show = Boolean(tracker.inVr && player?.visor && player?.active);

    if (!this.mapMaterial.map) {
      const map = this.el.parentEl.querySelector('[qps-map]')?.components['qps-map'];
      if (map?.texture) {
        this.mapMaterial.map = map.texture;
        this.mapMaterial.needsUpdate = true;
      }
    }
    // O circuito é desenhado uma vez por andar (phase-zero.js); atualiza de vez em quando.
    if (show && this.circuitTexture && time - this.lastCircuit > 1000) {
      this.lastCircuit = time;
      this.drawCircuit();
    }

    const dt = Math.min(0.1, delta / 1000);
    if (show) {
      const head = tracker.head;
      this.forward.copy(head.forward).setY(0);
      if (this.forward.lengthSq() < 1e-4) this.forward.set(0, 0, -1);
      this.forward.normalize();
      this.target.copy(head.world).addScaledVector(this.forward, HUD_DISTANCE).add({ x: 0, y: -HUD_DROP, z: 0 });
      const parent = this.el.object3D.parent;
      const local = parent ? parent.worldToLocal(this.target.clone()) : this.target.clone();
      if (!this.placed || this.opacity < 0.05) {
        this.el.object3D.position.copy(local);
        this.placed = true;
      } else {
        this.el.object3D.position.lerp(local, Math.min(1, dt * FOLLOW));
      }
      this.el.object3D.getWorldPosition(this.center);
      this.el.object3D.lookAt(head.world.x, this.center.y, head.world.z);
    }

    this.opacity += ((show ? 0.95 : 0) - this.opacity) * Math.min(1, dt * 6);
    this.mapMaterial.opacity = this.opacity;
    this.circuitMaterial.opacity = this.circuitTexture ? this.opacity : 0;
    this.el.object3D.visible = this.opacity > 0.02;
  },
});
