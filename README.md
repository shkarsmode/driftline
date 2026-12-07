# DRIFTLINE

An original hero battle royale for the browser. Duos drop onto a compact island, loot, fight
bot squads and outrun the ring, with fast momentum movement: slides, slide-jumps, air strafing,
mantles, wall climbs, ziplines and a grappling hook. Written in TypeScript on three.js and
Rapier, without a game engine.

> DRIFTLINE is an original project. Its name, legends, weapons, island, models, sounds, icons
> and interface were all made for it. It belongs to the hero battle royale and movement shooter
> genres and studies how such games feel, but it is not affiliated with, endorsed by or built
> from the assets of any existing game or publisher.

**Play:** [driftline-game.vercel.app](https://driftline-game.vercel.app) - **How it was built:** [development showcase](https://driftline-game.vercel.app/?mode=showcase)

![TETHER, VEIL, SALVO, BASTION and TRACE](docs/showcase/legends/lineup.png)

| | |
|---|---|
| ![A fight in RELAY](docs/showcase/br-03-fight.png) | ![TIDEBREAK from over SALTWORKS](docs/showcase/island-01-vista.png) |
| ![The dropship over the island](docs/showcase/br-01-dropship.png) | ![Movement Lab speed trail](docs/showcase/lab-01-slide-hop-trail.png) |

## Modes

| Mode | URL | What it is |
|---|---|---|
| Main menu | `/` | Pick a legend on the landing pad, change settings, deploy |
| Duos battle royale | `/?mode=br` | 10 squads of two on TIDEBREAK: you, an AI teammate and 18 bots |
| Legends | `/?mode=legends` | The five legends: bios, abilities and their animations |
| Movement Lab | `/?mode=lab` | A training course with a speed trail, telemetry and a dev overlay |
| Free roam | `/?mode=island` | The whole island with no match, for movement and sightseeing |
| Armory | `/?mode=armory` | The six weapons on a turntable, with stats, recoil and time to kill |
| HUD demo | `/?mode=hud` | The battle royale HUD on scripted data, every state on one page |
| Development showcase | `/?mode=showcase` | How the game was built, in screenshots and charts |

Match options in the URL: `legend=tether|veil|salvo|bastion|trace`, `seed=<number>`,
`teams=<number>`.

## Controls

Defaults; every key can be rebound in Settings.

| Action | Key | Action | Key |
|---|---|---|---|
| Move | W A S D | Fire / aim | Left / right mouse |
| Jump | Space | Reload | R |
| Crouch / slide (hold) | Left Ctrl | Weapons 1 / 2, holster | 1 / 2 / 3 |
| Crouch (toggle) | C | Heal | H |
| Sprint | Left Shift | Interact, revive | E |
| Tactical ability | Q | Ping | Middle mouse |
| Ultimate | Z | Inventory / map | Tab / M |
| Melee | V | Inspect weapon | N |

Dev keys in the Lab: F1 overlay, F2 speed trail, F3 record telemetry, F4 reset, F9 screenshot.

Play goes fullscreen and locks the keyboard, so crouching (Ctrl) while pressing W, T or N stays in
the game instead of closing the tab or opening a new one. Esc leaves fullscreen and pauses. To play in
a window, turn off Settings > Video > Fullscreen in play: there the browser keeps Ctrl+W, so leaving
the page mid-match asks first, and rebinding crouch away from Ctrl avoids it entirely.

## Movement

The movement model is a source-style momentum controller running at a fixed 120 Hz, tuned
against the research in [docs/RESEARCH.md](docs/RESEARCH.md): ground friction and
acceleration, sprint, crouch and slide with a downhill boost, slide-jumps that keep speed, air
strafing, coyote time and jump fatigue, mantling and wall climbing, wall bounces, tap-strafing,
superglides, and ziplines you can ride, jump off and swap between. A dev overlay shows speed,
state, inputs and timers, and the Lab records runs as telemetry.

## Legends

| Legend | Role | Passive | Tactical | Ultimate |
|---|---|---|---|---|
| TETHER | Skirmisher | LINEWALKER: faster ziplines | GRAPPLE: claw and reel, slingshot on jump (2 charges) | ZIPLINE GUN: string a zipline where you aim |
| VEIL | Skirmisher | TREMOR: a chime when an unseen enemy aims at you | PHASE STEP: 1.6 s out of phase, untouchable but unable to shoot | RIFT: run up to 70 m to stretch a two-way portal that lasts 60 s |
| SALVO | Assault | DRIVE: taking fire makes you faster for a moment | SMOKE LAUNCHER: a canister that bursts into a smoke wall (2 charges) | BARRAGE: a thrown marker, then shells walk across the area |
| BASTION | Controller | GUN SHIELD: aiming raises a 50 HP shield | BULWARK DOME: a dome that stops bullets both ways for 12 s | SANCTUM: a field that restores shields and speeds up revives |
| TRACE | Recon | SPOOR: enemies' footprints from the last 40 s glow | PULSE SCAN: enemies in a 70 m cone show through walls | HUNT: 25 s of speed and sight of every enemy within 60 m |

The grapple is a real physics model: a rope with a pull that ramps up, swinging, a jump that keeps
the rope (hook the ground ahead and jump as it bites to launch over it), and limits on range, angle
and time. [docs/telemetry/grapple](docs/telemetry/grapple)
has the trajectory report the tests generate.

Bots use every legend's abilities too, from the same situation the HUD shows you.

Every legend is an original robot built by a Python script in Blender
([tools/blender/legends](tools/blender/legends)): modeled from primitives, rigged, animated
(idle, walk, run, crouch, slide, jump, fall, zipline hang, the knocked crawl, ability casts and
a showcase pose) and exported as one glTF with its clips. A second export holds the legend's
first-person arms, which the game fits onto the grips of whichever gun is out with two-bone IK.

| | |
|---|---|
| ![VEIL's rift](docs/showcase/legends/veil-rift.png) | ![SALVO's barrage](docs/showcase/legends/salvo-barrage.png) |
| ![BASTION's dome](docs/showcase/legends/bastion-dome.png) | ![TRACE's pulse scan](docs/showcase/legends/trace-scan.png) |

## Weapons

Six original guns, modeled in Blender with PBR materials and a stylized look:

| Gun | Class | Ammo | Feel |
|---|---|---|---|
| PIKE | Assault rifle | Light | Fast, flat, easy to hold on target |
| BRUTE | Assault rifle | Heavy | Hits hard, kicks harder |
| WASP | SMG | Light | Close range, zig-zag climb |
| VERDICT | Revolver | Heavy | Big rounds that reward headshots |
| WARDEN | Bolt-action rifle | Sniper | One kick per shot, resettles on the bolt |
| GOLIATH | Anti-materiel rifle | Special | Four shots, no refills |

Bullets are projectiles with speed and drop. Recoil has a pattern, view kick and recovery, and
damage depends on the hit zone and the target's shield.

![Armory lineup](docs/showcase/armory/lineup.png)

## The match

- **TIDEBREAK**, an island about a kilometer across with eight points of interest: HARBOR,
  SALTWORKS, OLD TOWN, RELAY, TURBINE RIDGE, THE DAM, QUARRY and GREENHOUSES, joined by roads
  and ziplines.
- **Dropship and skydive**: jump when you like, steer and dive; the ship pushes out anyone left
  aboard at its last pass over land.
- **Loot** in four rarities: guns, ammo, shield cores, knockdown shields, backpacks and heals.
  The inventory has stacks and weapon slots, and swapping drops what you held.
- **Knockdowns and revives**: a downed player crawls, bleeds out and can raise a knockdown
  shield; a teammate can revive them. The dead leave a death box with their gear.
- **The ring** closes in six rounds and burns more each round.
- **Pings, a kill feed, squad cards, a minimap and a full map.**
- **Bots** with personalities (aggression, aim, reaction, turn rate, greed, favorite guns). They
  pick drops, loot by need, fight at their preferred range, heal, revive, rotate with the ring,
  and walk on a navigation mesh baked from the island's own collision geometry. Their aim is a
  human-like model: reaction time, tracking error that settles, target leading and recoil
  control limited by turn speed. Your teammate follows you, fights with you and revives you.

## Tech

- **Simulation**: fixed 120 Hz step, meters, Rapier for hull collision and raycasts. Movement,
  grapple, ziplines, weapons and the match run without the renderer, which is how the tests run
  whole bot matches in node.
- **Rendering**: three.js with postprocessing (ambient occlusion, bloom, SMAA, AgX tone
  mapping), a sun shadow map sized by the quality preset, and merged meshes per map chunk.
- **Navigation**: Recast/Detour through recast-navigation (WebAssembly). `npm run bake:nav`
  bakes the mesh offline; the game loads the baked file.
- **Audio**: every sound is synthesized at load (no samples), with 3D positioning.
- **Assets**: weapons and legend models are built by Python scripts in Blender
  ([tools/blender](tools/blender)) and exported as glTF.

## Performance

Measured in a live match with 17 players alive, the High preset at 1600 x 900, headless
Chrome with vsync off, on an RTX 4070 and a Core i5-13600KF:

| View | Average | Median frame | Draw calls |
|---|---|---|---|
| OLD TOWN, street level (the densest view) | about 140 FPS | 7.0 ms | 270 |
| RELAY, looking over the island | about 205 FPS | 4.9 ms | 169 |

The frame is bound by the CPU, not the GPU: halving the render resolution changes nothing.
About half of it is three.js submitting the scene, and a fifth is the 120 Hz simulation of
every soldier. What keeps it there:

- Map chunks merged per material, loot drawn instanced, ziplines merged into two meshes.
- Every legend body baked into one skinned mesh per material sharing one skeleton (one
  bone upload per body a frame), and past 50 m into a single vertex-colored mesh that
  animates at half rate. Held guns are baked into a few meshes and hidden past 110 m.
- Above 90 FPS the sun's shadow map is redrawn every other frame.
- Ambient occlusion at half resolution, without its transparency passes.

## Development

```
npm install
npm run dev        # http://localhost:5173
npm test           # unit and simulation tests
npm run typecheck
npm run build      # production build in dist/
npm run bake:nav   # re-bake the bot navmesh after changing the island
```

`SLOW=1 npm test` also runs a full 20-bot match to the end.

| Folder | What is in it |
|---|---|
| `src/sim` | Movement, grapple, ziplines, weapons, physics: no rendering |
| `src/br` | The match: island, structures, loot, inventory, ring, dropship, soldiers |
| `src/legends` | Legend roster and ability kits |
| `src/ai` | Bot brain and navigation |
| `src/render` | Views, effects, environment and postprocessing |
| `src/ui` | HUD, settings panel, icons |
| `src/front` | Main menu and legend gallery |
| `src/showroom` | Armory and the development showcase |
| `src/game` | Modes that tie it all together (Lab, battle royale) |
| `tests` | Vitest suites, including headless bot matches |
| `docs` | Research, telemetry reports and screenshots |
| `tools` | Blender model scripts and the navmesh bake |

## License

MIT, for the code and for the models, sounds and images made for this project.
