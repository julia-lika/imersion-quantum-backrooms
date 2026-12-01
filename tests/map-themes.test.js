import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { DEFAULT_MAP, MAP_THEMES, normalizeMapId, themeForFloor, waterCells } from '../src/js/map-themes.js';
import { createGameState, advanceFloor, restoreGameState, serializeGameState } from '../src/js/game-state.js';
import { buildFloorQuads } from '../src/js/components/level-geometry.js';

test('mapas do solo: Backrooms é o padrão e id desconhecido cai nele', () => {
  assert.equal(DEFAULT_MAP, 'backrooms');
  assert.deepEqual(Object.keys(MAP_THEMES), ['backrooms', 'poolrooms']);
  assert.equal(normalizeMapId('poolrooms'), 'poolrooms');
  assert.equal(normalizeMapId('nivel-999'), 'backrooms');
  assert.equal(normalizeMapId(undefined), 'backrooms');
});

test('Poolrooms só troca o visual nos andares do solo (lobby e duo seguem Backrooms)', () => {
  assert.equal(themeForFloor({ map: 'poolrooms', floor: 1, solo: true }), 'poolrooms');
  assert.equal(themeForFloor({ map: 'poolrooms', floor: 0, solo: true }), 'backrooms');
  assert.equal(themeForFloor({ map: 'poolrooms', floor: 3, solo: false }), 'backrooms');
  assert.equal(themeForFloor({ map: 'backrooms', floor: 3, solo: true }), 'backrooms');
});

test('o save guarda o mapa escolhido e saves antigos continuam nas Backrooms', () => {
  const pool = advanceFloor(createGameState('010110101100', 0, 'poolrooms'), '111000111000');
  assert.equal(pool.map, 'poolrooms');
  assert.equal(restoreGameState(serializeGameState(pool)).map, 'poolrooms');

  const old = { ...createGameState('010110101100', 2) };
  delete old.map;
  assert.equal(restoreGameState(JSON.stringify(old)).map, 'backrooms');
  assert.equal(createGameState().map, 'backrooms');
});

test('água rasa: só nas salas abertas, fora da entrada e sem cobrir parede', () => {
  const maze = Array.from({ length: 8 }, (_, z) => Array.from({ length: 8 }, (_, x) => (
    x === 0 || z === 0 || x === 7 || z === 7 || (x === 4 && z === 5) ? '#' : '.'
  )));
  const regions = [
    { minX: 0, maxX: 3, minZ: 0, maxZ: 7, bit: '0' },
    { minX: 4, maxX: 7, minZ: 0, maxZ: 7, bit: '1' },
  ];
  const cells = waterCells(maze, regions);
  assert.ok(cells.length > 0);
  assert.ok(cells.every(({ x, z }) => x >= 4 && maze[z][x] === '.'));
  // Sem sala aberta, a maior região vira a piscina.
  assert.ok(waterCells(maze, regions.map((r) => ({ ...r, bit: '0' }))).length > 0);
  assert.ok(waterCells(maze, regions).every(({ x, z }) => !(x <= 2 && z <= 2)));
});

test('a água é um quad virado para cima por célula', () => {
  const buffers = buildFloorQuads([{ x: 1, z: 2 }, { x: 3, z: 3 }], { origin: 0, cellSize: 1, y: 0.07 });
  assert.equal(buffers.positions.length, 2 * 4 * 3);
  assert.equal(buffers.indices.length, 2 * 6);
  for (let i = 1; i < buffers.normals.length; i += 3) assert.equal(buffers.normals[i], 1);
  const [ax, , az, bx, , bz, cx, , cz] = buffers.positions;
  // Produto vetorial (b - a) x (c - a) aponta para +Y.
  const cross = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
  assert.ok(cross > 0);
});

test('a página traz a escolha de mapa e os assets das Poolrooms existem', () => {
  const html = readFileSync(new URL('../src/index.html', import.meta.url), 'utf8');
  assert.match(html, /data-map="backrooms"/);
  assert.match(html, /data-map="poolrooms"/);
  assert.match(html, /map-theme="name: backrooms"/);
  const assets = [...html.matchAll(/src="(assets\/(?:textures|models)\/poolrooms\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(assets.length >= 6);
  assets.forEach((path) => assert.ok(existsSync(new URL(`../src/${path}`, import.meta.url)), path));
});

test('água sem fundo: clara na borda e escurecendo até o abismo no meio', async () => {
  const { waterShade } = await import('../src/js/map-themes.js');
  const cells = [];
  for (let x = 0; x < 7; x += 1) for (let z = 0; z < 7; z += 1) cells.push({ x, z });
  const shade = waterShade(cells);
  const border = shade(0, 3, -1, 1);
  const middle = shade(3, 3, 1, 1);
  assert.ok(border > 0.99);
  assert.ok(middle < 0.2);
  assert.ok(shade(1, 3, 1, 1) > middle);
});

test('a água recebe cor por vértice quando há colorAt', () => {
  const buffers = buildFloorQuads([{ x: 0, z: 0 }], { origin: 0, cellSize: 1, colorAt: () => [0.1, 0.2, 0.3] });
  assert.equal(buffers.colors.length, 12);
});
