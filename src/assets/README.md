# Assets

## Yasu's Backrooms Material Pack

The wall, floor and ceiling textures are from Yasu's pack and are licensed
under CC BY 4.0. The original license and README are kept in `textures/yasu/`.

The Level 0 set used by the game lives in `textures/level0/`. These files were
resized from the 4K originals so they load fast and fit in the Quest's memory:

| File | Source | Size |
| --- | --- | --- |
| `wallpaper-color.jpg` | `Backrooms_Wallpaper_01_Color` | 1024 |
| `carpet-color.jpg` | `Backrooms_Carpet_01_Color` | 1024 |
| `carpet-normal.jpg` | `Backrooms_Carpet_01_Normal` | 512 |
| `ceiling-tile-color.jpg` | `Backrooms_Ceiling_01_Color` | 512 |
| `light-panel.jpg` | `Backrooms_Ceiling_04_Color` + `Backrooms_Ceiling_04_Emissive` | 512 |

Attribution: Yasu / @mvyasu
Source: https://mvyasu.itch.io/backrooms-material-pack

## Game Ready Backrooms Asset Pack Vol. 2

`models/backrooms-vol2.glb` comes from Oxygen's pack. The itch.io page lists
the pack as CC0 1.0 Universal.
Its embedded texture atlas was re-encoded from a 2048 PNG to a 1024 JPEG to
cut the file from 5.8 MB to 1.3 MB.

Source: https://oxygen3d.itch.io/game-ready-backrooms-asset-pack-vol-2

## Ottoman Empire Signs

The sign texture is used as a temporary wall prop. The original Blender source
is preserved in `assets-source/ottoman/` because the downloaded package does
not include a machine-readable license file. Confirm the creator's usage terms
before publishing or distributing the project.

Source: https://bluebarrytv.itch.io/ottoman-empire-signs

## PSX Liminal Kit Free

`models/door-yellow.glb` comes from the PSX Liminal Kit Free asset pack and
is licensed under CC BY 4.0. The original license is preserved in
`psx-liminal-kit/LICENSE.txt`.

Attribution: heyheythere
Source: https://heyheythere.itch.io/psx-liminal-kit

`models/psx-exit-sign.glb`, `models/psx-vent.glb` and
`models/psx-door-nowhere.glb` come from the same kit (PSX Liminal Kit Free, CC
BY 4.0). The kit's GLBs point to an external `atlas.png`; the atlas is embedded
in each of these files (and in `door-yellow.glb`) because the external texture
rendered black in the browser. `textures/psx/damp-stain.png` and
`textures/psx/wall-stain.png` are decals derived from the kit's damp carpet and
stained wallpaper textures.

## Almond Water

`models/almond-water.glb` is "Almond Water [Backrooms]" by CrZ, licensed CC BY
4.0. Its 2048 label texture was converted to a 1024 JPEG to cut the file from
584 KB to 186 KB.

Attribution: CrZ (https://sketchfab.com/CrZZ)
Source: https://sketchfab.com/3d-models/almond-water-backrooms-c63de5037da941da9c8a636c7a25a73b

## Bacteria (Backrooms)

`models/bacteria-backrooms.glb` is the Bacteria (Backrooms) model by
peter.griffin. Its embedded metadata identifies it as CC BY 4.0.

Attribution: peter.griffin
Source: https://sketchfab.com/3d-models/bacteria-backrooms-e4bf372871f343359a6c23a72639d983

## Furniture Pack

`models/furniture-pack.glb` is the "Furniture Pack" by the soppy prisma
models, licensed CC BY 4.0. It furnishes the phase 0 lobby (sofa, armchair,
desk, chairs, metal table and CRT terminal).

Source: https://sketchfab.com/3d-models/furniture-pack-497aaaef39ff470f8438aadf6369c149

## Dead Hazmat Female

`models/dead-hazmat-agent.glb` is "Dead Hazmat Female" by OHR3D, licensed
CC BY 4.0. It is the missing agent found on floor 5 of the solo campaign. The
glass and wall placeholders were removed, the specular-glossiness material
(not supported by the three.js in A-Frame 1.8) was converted to
metallic-roughness, and the textures were resized to 1024 (normal map 512),
cutting the file from 4.9 MB to 1.9 MB.

Attribution: OHR3D (https://sketchfab.com/ohrtg)
Source: https://sketchfab.com/3d-models/dead-hazmat-female-2e879c914d6b4e15a05f8496977854fd

## Backrooms Level 37 Poolrooms

The Poolrooms map (second solo map) uses Cenji's free "Backrooms Level 37
Poolrooms" pack. Only the pieces the game uses were imported, not the whole
pack (the license does not allow redistributing it as an asset pack):

| File | Source |
| --- | --- |
| `textures/poolrooms/tile-color.png` | `Cenji_Tile_BaseColor`, extracted from the GLBs |
| `textures/poolrooms/tile-normal.png` | `Cenji_Tile_Normal`, extracted from the GLBs |
| `models/poolrooms/PRP_02_FloorDrain.glb` | unchanged |
| `models/poolrooms/PRP_03_WallVent.glb` | unchanged |
| `models/poolrooms/PRP_06_WallLight.glb` | unchanged |
| `models/poolrooms/PRP_08_TiledBench.glb` | unchanged |

The bottomless water is drawn by the game (`quantum-map.js`), not taken from the pack.
The original license is kept in `models/poolrooms/LICENSE.txt`: personal and
commercial use allowed, attribution appreciated.

Created by Cenji.

## Water monster (Poolrooms)

`models/water-monster.glb` is the monster model provided by the project owner
(a textured bust with painted eyes, originally 18.8 MB with 670k triangles and
a 4096 texture). It was reduced for the Quest with meshoptimizer's
attribute-aware simplifier (`simplifyWithAttributes` with the `Permissive`
flag, so it can collapse across the many UV seams without breaking the shape):
60k triangles, smooth normals baked from welded positions, the original
texture, plus a small emissive mask with only the painted eyes so they glow in
the dark. Positions are quantized with gltf-transform (1.9 MB).

## Operator corridor door and buttons (duo)

`models/operator-doorframe.glb` is "fnaf 3 windows from and door of help wanted"
by manielp68, licensed CC BY 4.0. Only the door frame is shown; the window
pieces are hidden in code.
Attribution: manielp68 (https://sketchfab.com/manielp68)
Source: https://sketchfab.com/3d-models/fnaf-3-windows-from-and-door-of-help-wanted-700cd729195944d6b643659e3c4d963f

`models/retro-button.glb` is "Retro Style Button" by MatthewGrantJohnson,
licensed CC BY 4.0.
Attribution: MatthewGrantJohnson (https://sketchfab.com/MatthewGrantJohnson)
Source: https://sketchfab.com/3d-models/retro-style-button-b30938a876a34b39917f83bb83a2db42

`models/partygoer.glb` is "Partygoer from Backrooms (Updated)" by FilinMinv,
licensed CC BY 4.0. Textures were resized to 1024 px with gltf-transform
(10.7 MB → 3.5 MB).
Attribution: FilinMinv (https://sketchfab.com/FilinMinv)
Source: https://sketchfab.com/3d-models/partygoer-from-backrooms-updated-472b932845a447a788712a81305526c6

## Duo sounds

Provided by the project owner (original file names kept as reference):

- `audio/operator-ambience.mp3`: "backrooms ambience 2" (godbi_3, 522106). The
  operator's looping ambience in their lobby.
- `audio/explorer-ambience.mp3`: "whose is this creepy ambient sound"
  (u_sw4m729ttd, 232423). The explorer's looping ambience in the backrooms.
- `audio/partygoer-approach.mp3`: "creature screams in the distance"
  (distancingmyselffromthis, 223558). Plays while the partygoer walks down the
  operator's corridor.
- `audio/walls-closing.mp3`: "high tension retro monster sfx" (kuzu420, 627754).
  Plays for the explorer when the AI starts closing walls around them.
- `audio/sanity-jumpscare.mp3`: "backrooms smiler jumpscare" (unr3al_backr00ms,
  123798). Plays when sanity runs out, in single player and for the duo explorer.
- `audio/solo-ending.mp3`: "looking for leviathans" (arcaneaxolotl, 391207).
  Plays during the single-player ending.
- `audio/operator-ambience.mp3` also loops in the single-player lobby and on floors 1 to 5.
- `audio/solo-floors-6-10.mp3`: "voltage element" (moodmode, 217820). Loops on
  floors 6 to 10 of the single-player campaign.
- `audio/door-opening.mp3`: "door opening" (dragon-studio, 454242). Plays when
  the yellow door to the next floor opens (single player and duo explorer).
- `audio/door-bang-echo.mp3`: "door bang echo" (tanweraman, 505135). Plays a
  few times while the partygoer pounds on the operator's closed iron door.
  `audio/door-bang.mp3` is its first hit alone, played when the door shuts.
- `audio/almond-gulp.mp3`: one gulp cut from "gulping water" (freesound_community,
  83421). Plays when the player drinks Almond Water.
- `audio/almond-pickup.mp3`: "glass clink 7" (floraphonic, 188132). Plays when the
  player picks up an Almond Water bottle (desktop and VR).
- `audio/gear-pickup.mp3`: one pickup cut from "pickup plastic object"
  (freesound_community, 91036). Plays when picking up the QPS, Q-LINK or Zeta Visor.
- `audio/computer-click.mp3`: "computer mouse click" (universfield, 352734).
  Plays when the lobby computer is clicked, opened with E or touched in VR.

`models/smiler-repellent.glb` is the SMILER REPELLENT spray can, built for this
project from Lika's three.js reference (procedural label with the Smiler face, red
cap, metal shoulder and nozzle) and exported with GLTFExporter (label at 1024 px,
~0.18 MB). In duo it is the REPELENTE DE SORRISOS found in the last phase and used
in the finale. The node `cap` is hidden after the first spray.

`models/hazmat-agent.glb` is "Backrooms Rigged Hazmat" by Loco, licensed CC BY 4.0.
Textures were resized to 512 px with gltf-transform (3.2 MB → 2.4 MB). In duo it is
the skin of both agents: when the explorer reaches the operator's room, each player
sees the other as this hazmat agent (walk animation while moving, arms down when still).
Attribution: Loco (https://sketchfab.com/Loco420)
Source: https://sketchfab.com/3d-models/backrooms-rigged-hazmat-64d0069ed0cc420d8b3158ab8a3e6405

## Otimização para o Quest (04/12)

Os modelos foram passados pelo glTF-Transform (dedup, prune, weld) sem mudar
os nomes dos nós que o código procura. Texturas acima de 1024 px foram
reduzidas e PNGs sem transparência viraram JPEG:

| Arquivo | Antes | Depois | O que mudou |
| --- | --- | --- | --- |
| `partygoer.glb` | 3,5 MB | 1,0 MB | mapa ORM em JPEG |
| `retro-button.glb` | 3,0 MB | 0,2 MB | texturas 2048 → 1024 em JPEG |
| `water-monster.glb` | 1,9 MB | 1,4 MB | textura 4096 → 1024 (era ~85 MB na GPU) |
| `relogio-qlink.glb` | 3,6 MB | 2,4 MB | 96 peças viraram 9 (menos draw calls) |
| `chip-qps.glb` | 1,7 MB | 1,0 MB | 156 peças viraram 7, malha simplificada |
| `hazmat-agent.glb` / `dead-hazmat-agent.glb` | 2,4 / 1,9 MB | 1,9 / 1,3 MB | mapas PNG em JPEG |

Personagens escaneados (monstro d'água, agentes, bactéria) não foram
simplificados: a simplificação abria costuras de UV visíveis.

O carregamento em tempo de execução fica em `js/vr-performance.js` (cache de
modelos, pré-aquecimento de shaders e texturas e orçamento de luzes).
