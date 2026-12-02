// Boneco simples do outro jogador no modo duo (corpo, cabeça e um visor que
// aponta para onde ele olha). Usado quando o explorador chega à sala do
// operador: os dois se veem no lobby.
export function createAvatar(color = '#39ff88') {
  const root = document.createElement('a-entity');
  const body = document.createElement('a-cylinder');
  body.setAttribute('radius', 0.2);
  body.setAttribute('height', 1.1);
  body.setAttribute('position', '0 0.75 0');
  body.setAttribute('material', `color: #2b2f33; roughness: 0.7`);
  root.appendChild(body);
  const head = document.createElement('a-sphere');
  head.setAttribute('radius', 0.14);
  head.setAttribute('position', '0 1.5 0');
  head.setAttribute('material', 'color: #c9b48a; roughness: 0.6');
  root.appendChild(head);
  const visor = document.createElement('a-box');
  visor.setAttribute('width', 0.22);
  visor.setAttribute('height', 0.07);
  visor.setAttribute('depth', 0.06);
  visor.setAttribute('position', '0 1.52 -0.12');
  visor.setAttribute('material', `color: ${color}; emissive: ${color}; emissiveIntensity: 0.8`);
  root.appendChild(visor);
  const light = document.createElement('a-entity');
  light.setAttribute('light', `type: point; color: ${color}; intensity: 0.4; distance: 2.2`);
  light.setAttribute('position', '0 1.6 0');
  root.appendChild(light);
  root.object3D.visible = false;
  return root;
}

// Põe o boneco na célula (x, z) do mundo atual, olhando para (dirX, dirZ).
export function placeAvatar(avatar, world, pose) {
  if (!avatar || !world || !pose) return;
  avatar.object3D.position.set(world.origin + pose.x * world.cellSize, 0, world.origin + pose.z * world.cellSize);
  if (Number.isFinite(pose.dirX) && Number.isFinite(pose.dirZ) && (pose.dirX || pose.dirZ)) {
    avatar.object3D.rotation.set(0, Math.atan2(-pose.dirX, -pose.dirZ), 0);
  }
}
