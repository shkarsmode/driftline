# Legend build scripts (Blender)

Procedural builds of the DRIFTLINE legends. Each script generates the character from
nothing (no downloads, no image textures, bpy only), exports the game assets, renders the
showcase sheets and then re-imports and checks what it wrote.

| File | What it is |
| --- | --- |
| `tools/blender/legends/tether.py` | TETHER, the grapple and zipline robot |
| `tools/blender/legends/veil.py` | VEIL, the phase-step courier with a slatted cape |
| `tools/blender/legends/salvo.py` | SALVO, the artillery spotter with a shoulder launcher |
| `tools/blender/legends/bastion.py` | BASTION, the heavy guardian with a shield generator |
| `tools/blender/legends/trace.py` | TRACE, the recon scout with a wrist scanner |
| `tools/blender/legend_common.py` | helpers shared by the legend scripts (rig, clips, export, glTF checks, studio renders) |

`legend_common.py` imports the armory helpers from `tools/blender/weapons/common.py`
(geometry builders, materials, GPU setup, render base) and never modifies them.

## Running

Blender 4.5 LTS. The repo uses the portable build in `.tools/`. Run it from PowerShell (in
bash the portable exe fails with Permission denied), from the repository root:

```powershell
.\.tools\blender\blender-4.5.17-windows-x64\blender.exe -b --factory-startup --python tools\blender\legends\tether.py
```

In a very deep checkout (an exe path of about 240 characters) Blender misreads its own
command line and stops with `File format is not supported in file ...blender.exe`. Start
it from its 8.3 short path then:

```powershell
$exe = (New-Object -ComObject Scripting.FileSystemObject).GetFile((Resolve-Path .tools\blender\blender-4.5.17-windows-x64\blender.exe).Path).ShortPath
& $exe -b --factory-startup --python tools\blender\legends\tether.py
```

Every legend script runs the same way and takes the same options; TETHER is the example
below. A full build, renders included (four 1600 x 900 Cycles frames, GPU), takes about a
minute and ends with `done in ...s, 0 problem(s)`. TETHER's build writes:

| Output | Content |
| --- | --- |
| `public/assets/legends/tether.glb` | third person: 20-bone armature, rigid parts, 12 clips |
| `public/assets/legends/tether_fp_arms.glb` | first-person arms (6 segments + launcher) |
| `public/assets/legends/tether_fp_arms.json` | segment lengths, grip and support points, object names, default layout |
| `docs/showcase/legends/tether-hero.png` | 3/4 hero shot |
| `docs/showcase/legends/tether-turnaround.png` | front, side and back (orthographic) |
| `docs/showcase/legends/tether-poses.png` | run, slide, grapple_fire, zipline_hang |
| `docs/showcase/legends/tether-fp-arms.png` | first-person arms with a stand-in rifle, inset: the player's view |

Options go after `--`. In PowerShell quote comma lists, or they arrive split:

| Option | Meaning |
| --- | --- |
| `--out DIR` | where the GLBs and the JSON go (default `public/assets/legends`) |
| `--showcase DIR` | where the PNGs go (default `docs/showcase/legends`) |
| `--samples N` | Cycles samples per render (default 160; 32 is enough for a look) |
| `--no-render` | skip the PNGs |
| `--only 'tp,fp,renders,verify'` | run only these steps |
| `--shots 'hero,turnaround,poses,fp'` | render only these sheets |
| `--clips 'walk,run'` | build only these clips (quick tests; the export then has only them) |
| `--sheets DIR` | workbench contact sheets of each clip (8 frames, 3/4 and side), then stop |
| `--preview DIR` | workbench previews of the rest pose (front, side, back, 3/4), then stop |
| `--report` | triangles per part |

Example, a quick look into a scratch folder:

```powershell
.\.tools\blender\blender-4.5.17-windows-x64\blender.exe -b --factory-startup --python tools\blender\legends\tether.py -- --out C:\tmp\tether --showcase C:\tmp\tether --samples 32
```

## Conventions

### Space and scale

* Meters. Blender modeling space is +Z up, the character faces -Y, its left side is +X.
  The exporter writes glTF +Y up: in three.js the character faces **+Z**, its left side is
  +X (the right hand, with the launcher, is on -X).
* Feet on y = 0, origin on the floor between the feet. TETHER stands 1.95 m (the game hull
  is 1.829 m standing, 1.194 m crouched: the head tops out at about 1.95, 1.33 crouched).
* Materials are shared by name (`tether_shell`, `tether_frame`, `tether_accent`,
  `tether_steel`, `tether_visor`, `tether_light`), plain PBR factors, no textures. The
  light material uses `KHR_materials_emissive_strength` (three.js supports it).

### Third-person GLB

* Hard-surface rigid parts, no skin weights: every part is a mesh node that is a child of
  its bone node (`tether_<bone>`), so three.js moves them by plain node transforms. The
  armature still writes one skin listing the 20 joints (no mesh uses it); GLTFLoader turns
  those nodes into `THREE.Bone`s, which only helps a `SkeletonHelper`.
* Node tree: `tether` (armature) > `root` > `hips` > `spine` > `chest` > `neck` > `head`;
  `chest` > `shoulder_L|R` > `upperarm_*` > `forearm_*` > `hand_*`; `hips` > `thigh_*` >
  `shin_*` > `foot_*`. Bone nodes keep Blender's bone axes: local +Y runs along the bone.
* Extra nodes:
  * `tether_spool` (child of `chest`): the cable reel, spins about its local X in
    `grapple_fire` (pays out) and `showcase` (winds in).
  * `tether_claw` (child of `forearm_R`): the claw seated in the launcher. Hide it while
    the game's own grapple claw is out (`src/render/grappleView.ts` draws claw and rope).
  * `tether_muzzle` (empty, child of `forearm_R`): the barrel mouth, at forearm_R local
    (0.086, 0.312, 0). The barrel points along forearm_R +Y (the empty's own local -Z).
    Start the rope here.
* Every clip keys all 22 animated nodes (20 bones, spool, claw: 66 channels), so a clip
  never leaves the reel or claw where the previous one put it. Clips are sampled at 30 fps.
  Loops start and end on the same pose (`run` lasts 0.62 s, 18.6 frames: it gets an exact
  closing key at 0.62).

| Clip | Length | Type | Notes |
| --- | --- | --- | --- |
| `idle` | 2.0 s | loop | weight shift, breathing, slow head turn |
| `walk` | 1.0 s | loop | 1.6 m/s, one stride per foot |
| `run` | 0.62 s | loop | 7.6 m/s (sprint, `params.ts`) |
| `crouch_idle` | 2.0 s | loop | launcher arm forward, ready |
| `crouch_walk` | 0.6 s | loop | 2.03 m/s (`crouchSpeed`) |
| `jump` | 0.4 s | one shot | take-off; ends on the first frame of `fall` |
| `fall` | 1.2 s | loop | airborne, arms out for balance, knees bent, slow drift |
| `slide` | 1.0 s | loop | low, leaning back, left leg forward, left hand trailing on the ground |
| `grapple_fire` | 0.7 s | one shot | arm up by 0.13 s, fires at 0.18 s (recoil), reel pays out 2 turns |
| `zipline_hang` | 2.0 s | loop | both fists on a line along the facing direction |
| `knocked_crawl` | 0.7 s | loop | 1.12 m/s on both knees and the left fist, launcher arm tucked |
| `showcase` | 4.0 s | loop | fist on hip, checks the launcher like a watch, spins the claw, aims, settles |

* Feet in `walk`, `run` and `crouch_walk` stay planted when the root moves forward at the
  listed speed (contact points drift back at that speed; heel and toe roll on the rounded
  sole edges). Play them at those speeds, or scale `timeScale` by speed / listed speed.
* `zipline_hang`: the line runs along the facing axis through glTF (0.152, 1.944, 0.406),
  the middle of the two fists (they are 0.15 m apart along it). That is where
  `zipline.ts` puts the line relative to the hull (gripAboveEye + eyeStand, viewBack,
  viewRight), so the model hangs right under it with the hull's transform.
* `grapple_fire` has the legs in a standing stance. To fire on the move, play it on the
  upper body only (spine, chest, neck, head, shoulders, arms) over the locomotion clip.
* No root motion: the clips play in place (the root never moves, the hips only bob and
  shift), the game moves the object.

### First-person arms GLB

* Objects: `upperarm_L`, `forearm_L`, `hand_L`, `upperarm_R`, `forearm_R`, `hand_R` at the
  top level, `launcher_R` (child of `forearm_R`, identity transform), `claw_R` (child of
  `launcher_R`, hide it while the grapple is out) and the empty `muzzle_R` (child of
  `launcher_R`, local +Y out of the barrel).
* Every segment has its origin on its proximal joint (shoulder, elbow, wrist) and local
  **+Y along the segment** toward the next joint, +X is the hinge axis, +Z is the front
  (the elbow folds the forearm toward the upper arm's +Z). Hands: +Y toward the fingers,
  +Z on the thumb side. The left side is mirrored. Lengths: upper arm 0.31 m, forearm
  0.32 m, hand 0.19 m (the same rig as the third-person model).
* The right hand is closed around a 30 x 48 mm pistol grip raked 18 degrees with the index
  fingertip on the trigger; the left hand is closed around a 34 mm vertical foregrip.
  `tether_fp_arms.json` gives, in each hand's local space, the grip point and axis (right),
  the support point and axis (left) and the trigger point. For two-bone IK place the hand
  so that its grip point lands on the weapon's grip, then solve upper arm and forearm.
* The file is exported in a default layout: camera space, the camera at the origin looking
  down -Z, +Y up; pistol grip at (0.17, -0.23, -0.40) (where `viewmodel.ts` holds a
  rifle at the hip) and foregrip at (0.15, -0.20, -0.60). `default_layout.nodes` in the
  JSON repeats those node transforms.
* The armory weapons have `grip_r` and `grip_l` empties: put the right hand's grip point
  on `grip_r`. `grip_l` is the underside of a handguard rather than a vertical foregrip,
  so expect to turn the left hand about the barrel axis there.

## The other four legends

VEIL, SALVO, BASTION and TRACE follow every convention above: TETHER's 20-bone rig (same
bone names, hierarchy and joint positions, so the first-person arms land in the same
default layout and the zipline grip and foot contacts match), part meshes named
`<legend>_<bone>` (`veil_chest`, ...), shared materials named `<legend>_<role>`, the
same 12 clips with `ability` (0.7 s, one shot) in place of `grapple_fire`, and outputs
named like TETHER's. The poses sheet shows run, slide, ability and zipline_hang.

| Legend | Height | Extra nodes in the third-person GLB | First-person extras |
| --- | --- | --- | --- |
| VEIL | 1.82 m | `veil_cape_0` .. `veil_cape_5`: cape slats, children of `chest`, each turning about its local X (positive swings it out and up) | none |
| SALVO | 1.80 m | `salvo_launcher`: child of `chest`, turns about its local X from 0 (stowed, tubes up) to about 90 degrees (over the shoulder, tubes forward); `salvo_muzzle`: empty the canisters leave along | none (the launcher stays out of view) |
| BASTION | 2.00 m | `bastion_dish`: child of `chest`, turns about its local +Y; `bastion_emitter`: child of `forearm_L`, +Y is the disc normal, spins in `ability` and `showcase`; `bastion_throw`: empty in the right fist where the dome is held | `emitter_L` (child of `forearm_L`, spins about +Y) |
| TRACE | 1.89 m | `trace_emitter`: empty at the apex of the wrist scanner fan, +Y the scan direction | `emitter_R` (empty, child of `forearm_R`; the JSON's `scanner_R` gives the fan apex and pulse direction) |

Every extra node is keyed in every clip, so no clip leaves a cape slat, launcher or dish
where the previous clip put it.

## Verification

Unless `--only` leaves it out, the script re-imports both GLBs and checks: node names,
the parent of every part, clip names and durations, channel counts, triangle counts,
materials, no image textures, that every clip played from the glTF data (the way
three.js plays it) matches the pose the script built, loop seams, the lowest point of
every clip, foot slip in the locomotion clips, part against part intersections (pairs that
touch at rest are ignored), and for the arms the joint chain, the segment axes and the
default grip and support points. Anything off is listed as a PROBLEM at the end of the log.

## Renders

Same studio as the armory sheets (`docs/showcase/armory`): Cycles, AgX Medium High
Contrast, a dark gray sweep, key, rim and fill lights. The poses sheet places static copies
of clip frames side by side (the zipline line and the claw in flight with its cable are
render-only props); the FP sheet adds a gray stand-in rifle that is not exported.

## Adding a legend

Copy the structure of `tether.py` (or of the closest of the other four): a part builder per bone, `build_tp()` (bake one mesh
per bone, parent to the armature), pose functions per clip, `export_tp()` /
`export_fp()`, the renders, then `verify_tp()` / `verify_fp()`. Keep shared code in
`legend_common.py` and leave `tools/blender/weapons` alone.
