# DRIFTLINE research reference

Unofficial engineering reference for DRIFTLINE movement, camera, grapple, zipline and combat tuning. Condensed from the raw research notes (kept out of the public repository because they quote game data) and checked against src/sim/movement/params.ts.

## 1. Introduction

- **Purpose.** DRIFTLINE is an original browser battle royale (three.js, Rapier, TypeScript) whose movement and combat should feel like Apex Legends. This file turns the raw research into decision-ready tables that can be implemented without opening the raw notes. Apex names below only identify where a reference number comes from; DRIFTLINE has its own names, characters, weapons and map.
- **Unofficial.** Compiled on 2026-12-07 from public community datamines (R5Reloaded and R5Flowstate extractions of player settings, weapon files, scripts and a 2019 cvar dump, plus community SDK reconstructions), community wiki stat tables, community measurements and patch notes. Not endorsed by Respawn or EA. No assets, names or text are reused.
- **Units.** 1 engine unit (u; the combat notes write hu) = 1 inch = 0.0254 m. Evidence: the wiki walk, sprint and crouch speeds (5.07, 7.59, 2.34 m/s) are exactly the datamined 173.5, 260 and 80 u/s x 1.15 x 0.0254, and the 850 u grapple is described as 21 m. The code writes `u(x) = x * 0.0254`. Speeds are u/s, accelerations u/s^2, times s, angles deg.
- **Tags.**
  - [datamined]: read from game data or code (player settings, weapon files, scripts, cvar dump, SDK reconstruction) or from wiki stat tables built from game files. A datamined number with an undocumented meaning is [datamined] for the number and [estimate] for the meaning.
  - [measured]: a community measurement or tool, or a wiki statement without a stated origin.
  - [derived]: plain arithmetic from tagged inputs; as reliable as its inputs.
  - [estimate]: an inference or a DRIFTLINE design decision, with the reasoning next to it.
  - [official]: kept from the raw notes for Respawn or EA patch notes and statements.
- **Seasons.** S0 = launch cvar dump (2019-04-03). S3 = R5Reloaded asset set (late 2019). S21 = 2024 scripts, weapon files and SDK reconstruction. S30 = 2026 player settings; a key-by-key check found all 316 core movement keys identical to S3. S31 = "Cipher", live since 2026-11-03. Movement values are the S30 (= S3) settings, with S0 cvars where no newer key exists and S21 files for weapons, zoom and the grapple. Combat values are S31.
- **When seasons disagree** we take the newest datamined value because it is closest to the live game, and an S31 patch note without a number (the 50% slide lateral-control cut) does not override S30 data.
- Source keys such as [A1] or [W-R301] resolve in section 8.

## 2. Movement

Tables use Parameter | Units | Metric | Tag | Sources. Metric = units x 0.0254; a hyphen means not applicable.

### 2.1 Hull, eye height, steps and slopes

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Hull w x d x h standing / crouched height, origin at the feet | 32 x 32 x 72 / 47 u | 0.81 x 0.81 x 1.83 / 1.19 m | [datamined] | [A1][A4] |
| Eye height standing / crouched (crouch drops the eye 28 u) | 60 / 32 u | 1.52 / 0.81 m (drop 0.71 m) | [datamined] | [A1][A4] |
| Tall / short legend hull (S3 only: Pathfinder, Caustic, Revenant, gunner file / Lifeline, closer file) | 80 / 66 u, eye 70 / 56 u | 2.03 / 1.68 m, eye 1.78 / 1.42 m | [datamined] | [A3][A4] |
| Step height / step test distance | 22 / 10 u | 0.56 / 0.25 m | [datamined] | [A1] |
| Max walkable slope | no key; ground normal z >= 0.7 | 45.6 deg | [estimate] | [R2] |
| Slip speed / slip accel / air-control restriction after | 150 u/s / 1000 u/s^2 / 1.0 s | 3.81 m/s / 25.4 m/s^2 | [datamined], meaning [estimate] | [A1] |
| Crouch transition | no key; 0.2 s down, 0.2 s up | - | [estimate] | [R1] |

### 2.2 Gravity, jump, coyote time and jump fatigue

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Gravity (sv_gravity; gravityScale 1.0) | 750 u/s^2 | 19.05 m/s^2 | [datamined] | [A5][A1] |
| Jump height / takeoff speed sqrt(2 x g x h); time to apex / flat-ground air time | 56 u / 289.8 u/s; 0.386 / 0.773 s | 1.42 m / 7.36 m/s | [datamined], [derived] | [A1] |
| Slide-jump height / takeoff / time to apex | 50 u / 273.9 u/s / 0.365 s | 1.27 m / 6.96 m/s | [datamined], [derived] | [A1] |
| Coyote time (jump_graceperiod) | 0.2 s | - | [datamined] | [A5] |
| Jump fatigue: height fraction / full until / recovered at; fatigued jump | 0.3 / 0.15 s / 0.75 s; 16.8 u, takeoff 158.7 u/s | 0.43 m, 4.03 m/s | [datamined], meaning [estimate] | [A1][C4] |
| doubleJump / canJumpWhileCrouched; air friction / air drag | false / false; 0 / 0 | - | [datamined] | [A1] |

### 2.3 Ground speeds and acceleration

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Walk, weapon drawn / holstered | 173.5 / 199.5 u/s | 4.41 / 5.07 m/s | [datamined], [measured] | [A1][A4][W1] |
| Sprint, drawn / holstered | 260 / 299 u/s | 6.60 / 7.59 m/s | [datamined], [measured] | [A1][A4][W1] |
| Crouch walk, drawn / holstered | 80 / 92 u/s | 2.03 / 2.34 m/s | [datamined], [measured] | [A1][A4][W1] |
| Holster multiplier (move_speed_modifier of the melee "weapon") | x1.15 (wiki: weapon out = -13%); no per-weapon hipfire speed, only ADS changes it (5.5) | - | [datamined] | [A11][W1] |
| Strafe / backpedal speed scale | 1.0 / 1.0 (no penalty) | - | [datamined] | [A1] |
| Accel below lowSpeed 120 u/s / up to walk / up to sprint | 2500 / 450 / 100 u/s^2 | 63.5 / 11.43 / 2.54 m/s^2 | [datamined], switch point [estimate] | [A1] |
| Crouch accel / decel (walk and sprint) | 2500 / 1250 u/s^2 | 63.5 / 31.75 m/s^2 | [datamined] | [A1] |
| 0 to 120 / to 173.5 / to 260 u/s | 0.048 / 0.119 / 0.865 s; total 1.03 s (holstered about 1.2 s) | - | [derived] | - |
| Sprint to stop from 260 / 299 u/s | 0.21 s, 27 u / 0.24 s, 36 u | 0.69 / 0.91 m | [derived] | - |
| Legacy sv_friction; sv_stopspeed / sv_maxspeed / sv_maxvelocity per axis | 4; 100 / 320 / 12100 u/s | 2.54 / 8.13 / 307 m/s | [datamined], superseded by settings | [A5] |

### 2.4 Sprint rules

- Sprint needs forward input: diagonal forward keeps it, pure sideways or backward does not [estimate]. Rule: wish direction within about 50 deg of view forward [estimate], referenced to the S0 slide limit slide_max_angle_dot 0.6 = 53.1 deg [A5].
- No sprint while crouched, while using a heal (-40% speed) [W1], or in the first 70% of a hard-landing slowdown [A1] (meaning [estimate]).
- Transition keys [datamined, A1]: sprintStartDelay 0.2 s, sprintStartDuration 0.8 s, sprintStartFastDuration 0.2 s, sprintEndDuration 0.15 s. They look like animation and view timings [estimate]; speed itself follows the accelerations (walk to sprint 0.87 s) [derived].

### 2.5 Air control and lurch (tap-strafe)

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Air wish-speed cap (airSpeed) / air acceleration | 60 u/s / 500 u/s^2 | 1.52 m/s / 12.7 m/s^2 | [datamined] | [A1] |
| Separate air-strafe system (airStrafeEnabled) | off for legends | - | [datamined] | [A1] |
| Lurch full strength until / zero at; strength (share of the change toward the new direction) | 0.2 / 0.5 s after the jump; 0.7 | - | [datamined] | [A5] |
| Lurch max change, 0.7 x sprint speed | 182 u/s (209 holstered) | 4.6 m/s (5.3) | [datamined], [derived] | [A5] |
| Lurch ignored above (jump_grace_cutoff_speed) | 1100 u/s | 27.9 m/s | [datamined] (reconstruction) | [A13] |

- Air model [estimate]: Quake/Source acceleration with the wish speed capped: each tick add min(500 x dt, 60 - dot(v, wishdir)) along wishdir. Momentum is kept, players curve with strafe plus mouse, and speed gain is small; sideways input turns a 300 u/s player at about 95 deg/s.
- Lurch mechanism [A13]: evaluated in the air when a direction key (forward, back, left, right) is newly pressed; each new press inside the window pulls velocity 70% toward the new wish direction, within the cap. Tap-strafing (many forward presses, for example on the mouse wheel, while turning) allows near-180 deg turns that keep speed, and more frames process more presses. Impossible on controller [W1]. A successful Mantle Boost suppresses lurch until the next traversal or landing [A14].
- History [official]: removal announced in 2021, then delayed [O4]; Season 12 reports of limits, low reliability [O6]; a buffer added on January 7, 2025 was reverted about a day later [O5]. The S0 values are assumed live [estimate].

### 2.6 Slide

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Min start speed on the ground / when landing with crouch held | 200 / 90 u/s | 5.08 / 2.29 m/s | [datamined], landing meaning [estimate] | [A1] |
| Boost at slide start / boost cap / cooldown | +150 u/s / 400 u/s / 2.0 s | +3.81 / 10.16 m/s | [datamined], cap meaning [estimate] | [A1][A5] |
| Friction (slideDecel) / when trying to stop; slideVelocityDecay (meaning unknown) | 100 / 400 u/s^2; 0.7 | 2.54 / 10.16 m/s^2 | [datamined], meaning [estimate] | [A1] |
| Steering accel (slideAccel) | 50 u/s^2 | 1.27 m/s^2 | [datamined], meaning [estimate] | [A1] |
| Slope gravity | 750 x sin(slope); speeds up above 7.7 deg | - | [estimate] | [W1] |
| Speed lost per unit of step climbed | 10 u/s per u (10 u curb: -100 u/s) | 10 m/s per m | [datamined] | [A5] |
| Slide ends below | 125 u/s | 3.18 m/s | [datamined], meaning [estimate] | [A1] |
| slideMaxStopSpeed (stand-up clamp) / slideMaxJumpSpeed (slide-jump cap) | 350 / 350 u/s | 8.89 m/s | [datamined], meaning [estimate] | [A1] |
| Max slide speed | no key; only sv_maxvelocity 12100 u/s per axis | 307 m/s | [datamined] | [A5] |
| S0 rules: angle limit while sprinting; start in mid-air; auto stand at the end | dot 0.6 = 53.1 deg (use unverified); no; no | - | [datamined] | [A5] |
| Slide super jump (disabled for legends) | 65 u, once per 2 s | 1.65 m | [datamined] | [A1][A15] |
| S31 change | lateral slide control -50%, no number | - | [official] | [EA-S31] |

- Boost rule: new speed = min(speed + 150, 400), only if 2 s have passed since the last boost; a slide started sooner still slides, unboosted. 260 + 150 and 299 + 150 both clamp to 400, so every sprint slide starts at 400 u/s (10.16 m/s) and crouch spam gains nothing [derived]. Already at or above 400 u/s (downhill, superglide): no boost [estimate].
- Flat ground, 400 down to 125 u/s (models [estimate], results [derived]). The wiki says a flat sprint slide holds speed for about 1 s before slowing [W1]; after 1 s model A keeps 75% and model B 49%, so A (or C) fits better.

| Model | Rule | Duration | Distance |
|---|---|---|---|
| A: linear | dv/dt = -100 | 2.75 s | 722 u = 18.3 m |
| B: linear plus decay | dv/dt = -(100 + 0.357 x v), 0.357 = -ln(0.7) | 1.45 s | 364 u = 9.2 m |
| C: hold, then B | 400 u/s for 1 s, then B | 2.45 s | 764 u = 19.4 m |

- Slide-jump: 50 u high; boost-derived horizontal speed capped at 350 u/s, slope speed carries [estimate]; the air has no friction, so jumping out keeps speed longer than sliding [W1]. Jump-slide: landing with crouch held at 90 u/s or more starts the slide on touchdown, boosted if off cooldown; slide-hops get the boost at most every 2 s and jump fatigue lowers quick re-jumps [estimate].
- End: below 125 u/s the slide ends and the player stays crouched [A1][A5]; releasing crouch, jumping, mantling or leaving the ground also ends it [estimate].
- "Better slide" mods show Respawn's tuning direction for character variety: Ash slide_boost has cooldown 0.3 s, boost 50, cap 550, slideDecel 15, decay 0.8, slideAccel 125, slideMaxStopSpeed 125, slideWantToStopDecel 300, slideMaxJumpSpeed 550 [A1]; the Axle versions raise decay to 0.9 and slideAccel to 400 or 600 [A2].

### 2.7 Hard landing

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Slowdown above a fall of / full strength at | 300 u (Octane, Axle: 400 u) / 800 u | 7.62 m (10.16 m) / 20.32 m | [datamined] | [A1][A2][A4] |
| Duration / curve power / start multiplier (landSlowdownFrac) / no-sprint fraction | 1.0 s / 2.0 / 0.0 / 0.7 | - | [datamined], meaning [estimate] | [A1] |
| impactSpeed; hardFallDist; landDistLow / Medium / High | 380 u/s; 20; 3 / 11 / 33 | 9.65 m/s; others unclear | [datamined], purpose unknown | [A1] |
| Fall damage | none | - | [measured] | [W1] |

- Reading [estimate]: a fall over 300 u triggers the slowdown and its strength scales to full at 800 u; over 1.0 s the speed multiplier recovers from landSlowdownFrac to 1 along a power-2 curve, and sprint is blocked for the first 70%. The raw notes propose a tunable start multiplier of about 0.3 because 0 is very punishing in a browser game [estimate]. Mods that remove the slowdown set the duration to 0 [A2]; some abilities cancel it [C4]; Pathfinder's Landing Gear upgrade recovers faster, no numbers [O1].

### 2.8 Mantle

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Max mantle height / while knocked | 80 / 42 u | 2.03 / 1.07 m | [datamined] | [A1][A5] |
| Duration below / level / above / high | 0.7 / 0.6 / 0.5 / 0.35 s (S0: 1.11 / 1.0 / 0.5 / 0.35) | - | [datamined] | [A1][A5] |
| Animation selection: height above the ledge for below / level / above (S0) | -10 / 10 / 30 u | -0.25 / 0.25 / 0.76 m | [datamined]; the measured point is not stated | [A5] |
| Cooldown between mantles; max push and view angle from the wall | 0.25 s; 50 and 50 deg | - | [datamined] | [A5] |
| Ledge search: forward / min / search distance | 30 / 18 / 5 u | 0.76 / 0.46 / 0.13 m | [datamined] | [A5] |
| Gun re-enabled at eye height above the ledge / dangle space needed | 33 / 60 u | 0.84 / 1.52 m | [datamined] | [A5] |
| Jump-off max animation fraction / duration; pulling back aborts before fraction | 0.5 / 0.1 s; 0.7 | - | [datamined] | [A5] |
| Exit speed | about 260 u/s (standing sprint speed) | 6.60 m/s | [estimate] | [A14] |
| Mantle pull, community | about 0.3 s; looking up over 25 deg, back input does not cancel; camera turn stops near 80 deg | - | [measured] | [C1] |

### 2.9 Superglide and Mantle Boost

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Input | sprint (Sprint Control set to Press) into a mantle; in its last 0.15 s press jump, then crouch exactly 1 frame later | - | [measured] | [C1][C2] |
| Crouch window (1 frame) at 60 / 144 / 240 / 300 FPS | 16.7 / 6.9 / 4.2 / 3.3 ms | - | [derived] | [C2] |
| Success chance with crouch e frames after jump; best consistency | e x 100% for e < 1, (2 - e) x 100% for 1 <= e < 2, else 0; about 99% | - | [measured] | [C3][C2] |
| Exit speed | about 405 u/s, equal to the slide cap 400 | 10.3 m/s | [measured] | [W1] |
| Walking into the mantle | window about the last 0.01 s, less speed | - | [measured] | [C1] |
| Mantle Boost sweet spot (S27, reconstruction) | mantle camera pitch within 1.5 deg of eye pitch, about the last 0.10 to 0.13 s | - | [estimate] | [A14] |
| Mantle Boost exit speed / jump height | 338 u/s (260 x 1.3) / 90 u, takeoff 367 u/s | 8.6 m/s / 2.29 m, 9.3 m/s | [estimate] | [A14] |

- Mechanism (community theory that matches the data): slide start and jump in the same frame while airborne, so no ground friction applies; the exit speed equals the slide cap and a successful superglide shows the slide FOV change [C1][C2]. Discovered by Verzz, posted March 30, 2021 [C1].
- Mantle Boost became official for every legend in Season 27 (November 2025) with a remappable input and no published numbers [O2]. S21 cvars: mantle_boost_enabled 1, input setting 1 (0 off, 1 jump, 2 crouch, 3 ability), require decreasing view angle 1, min valid traversal fraction 0.5, disables tap strafes 1 [A14][A19]. Reconstruction: a mistimed press gives a normal 56 u jump; success grants a slide and turns lurch off until the next traversal or landing [A14].

### 2.10 Wall climb and wall kick

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Climb height / vertical gain cap on a wall (verticalGainCutoff_wallrun) | 100 / 175 u | 2.54 / 4.45 m | [datamined], cap meaning [estimate] | [A1] |
| Climb speed start / end; accel / decel | 200 / 50 u/s; 500 / 300 u/s^2 | 5.08 / 1.27 m/s; 12.7 / 7.62 m/s^2 | [datamined] | [A1] |
| Sideways speed / accel / decel | 100 u/s / 100 u/s^2 / 500 u/s^2 | 2.54 m/s / 2.54 / 12.7 m/s^2 | [datamined] | [A1] |
| Final hop at the top (climbFinalJumpUpHeight) | 28 u | 0.71 m | [datamined] | [A1] |
| Full 100 u climb | about 1.25 s (200 to 50 u/s in 0.5 s, then 37.5 u at 50 u/s) | - | [derived] | - |
| Reachable ledge above takeoff | about 255 to 265 u (wiki: about 6 m) | 6.5 to 6.7 m | [estimate], [measured] | [W1] |
| Wall kick up / out / along input (wallrunJump keys; wallrun itself is off) | 240 / 188 / 75 u/s | 6.10 / 4.78 / 1.91 m/s | [datamined], use [estimate] | [A1] |
| Glide-bounce / glide-boost object height | 30 to 50 u / 90 to 100 u | 0.76 to 1.27 / 2.29 to 2.54 m | [measured] | [C1] |

- Any vertical surface can be climbed, sideways movement is allowed, a ledge leads to a mantle, otherwise the player falls off [W1]. A slide can start right off a climb [A2].
- Wall bounce: slide-hop into a wall and tap jump for a brief climb that redirects momentum and adds height [W1]. Mechanism [estimate]: an airborne wall touch starts the climb (200 u/s up) and a quick jump out applies the wall kick above.

## 3. Camera

### 3.1 FOV basis and conversion

| Item | Value | Tag | Sources |
|---|---|---|---|
| Default FOV / viewmodel FOV; slider range | 70 / 70; 70 to 110 | [datamined], [measured] | [A1][W5] |
| cl_fovScale at slider 70 / 90 / 110 / 120 | 1.00 / 1.27 / 1.55 / 1.70; fit 1 + (slider - 70) x 0.01375 | [measured], [derived] | [C5] |
| Basis | the number is the horizontal FOV at 4:3; wider screens add horizontal view (Hor+) | [measured] | [C6] |
| Pitch limit | 89 deg up, 89 deg down | [datamined] | [A1] |

Conversion [derived], with f the 4:3 horizontal FOV:
- Vertical FOV, what three.js takes: vFOV = 2 x atan(3/4 x tan(f/2)). It does not depend on the screen aspect and reproduces Hor+ on screens 4:3 or wider.
- 16:9 horizontal = 2 x atan(4/3 x tan(f/2)); 21:9 (64:27) horizontal = 2 x atan(16/9 x tan(f/2)).

| Slider f | three.js vFOV | 16:9 hFOV | 21:9 hFOV |
|---|---|---|---|
| 70 | 55.4 | 86.1 | 102.4 |
| 80 | 64.4 | 96.4 | 112.3 |
| 90 | 73.7 | 106.3 | 121.3 |
| 100 | 83.6 | 115.6 | 129.5 |
| 104 | 87.7 | 119.3 | 132.6 |
| 110 | 93.9 | 124.6 | 137.0 |
| 120 (config only) | 104.8 | 133.2 | 144.0 |

### 3.2 Slide, sprint and landing

| Item | Value | Tag | Sources |
|---|---|---|---|
| Slide FOV | x1.1, eased in over 0.25 s and out over 0.25 s; from 70 that is 77.0 deg if the angle is scaled, 75.2 deg if the tangent is | [datamined], [derived] | [A1] |
| Slide roll (S0) | up to 15 deg when looking sideways, full at 400 u/s, rise 5 deg/s, fall 2.5 deg/s | [datamined] | [A5] |
| Sprint view offset / tilt; timings: start delay / start / fast start / end | -6 u (eye 0.15 m lower) / roll up to 2 deg; 0.2 / 0.8 / 0.2 / 0.15 s | [datamined], meanings [estimate] | [A1] |
| Sprint FOV change / sprint view shake | none found / a user setting in Apex | [estimate], [measured] | [A1][A12][W5] |
| Landing view kick: viewkickFallDistMin / Max / MaxScale | 10 / 70 / 12 (0.25 / 1.78 m if units) | [datamined], meaning [estimate] | [A1] |
| Mantle view clamps (S0) | pitch -80 to 35 deg, yaw 60 deg (90 on high mantles), corrected at 180 deg/s | [datamined] | [A5] |
| Ability roll: grapple / zipline / ziprail | up to 20 / 25 / 40 deg (sections 4.4, 4.6, 4.7) | [datamined] | [A1] |

### 3.3 ADS zoom FOV

zoom_fov uses the same 4:3 horizontal convention; magnification vs hipfire 70 = tan(35 deg) / tan(zoom_fov / 2) [A11, S21]. Whether Apex ADS FOV follows the slider (Classic vs Scaled by FOV) was not verified; the data values are relative to 70.

| Sight | zoom_fov | Magnification | three.js vFOV | 16:9 hFOV |
|---|---|---|---|---|
| Hipfire (reference) | 70 | 1.00 | 55.4 | 86.1 |
| Iron sights: SMG, pistol, shotgun | 60 | 1.21 | 46.8 | 75.2 |
| Iron sights: AR, LMG, marksman, sniper | 55 | 1.35 | 42.7 | 69.5 |
| 1x optics | 60 | 1.21 | 46.8 | 75.2 |
| 2x (2x-4x at 2x) | 38.590698 | 2.00 | 29.4 | 50.1 |
| 3x | 26.2756 | 3.00 | 19.9 | 34.6 |
| 4x (4x-8x and 4x-10x at 4x) | 19.858299 | 4.00 | 15.0 | 26.3 |
| 6x (also the .50 sniper scope) | 13.3128 | 6.00 | 10.0 | 17.7 |
| 8x / 10x (computed, not read) | 10.004 / 8.011 | 8 / 10 | 7.5 / 6.0 [derived] | 13.3 / 10.7 [derived] |

## 4. Grapple and zipline

Grapple values are Pathfinder's: S3 Pathfinder overrides, S30 base settings, S0 cvars, S21 weapon file and script.

### 4.1 Grapple: hook and attach

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Max length, horizontal and vertical | 850 u (wiki: 21 m) | 21.6 m | [datamined], [measured] | [A6][A8][A10][W2] |
| Special-mode lengths | 1100 u (SP), 1800 u (at a hover tank), 3000 u (pm1, pm2); x2 in an infinite-abilities mod | 27.9 / 45.7 / 76.2 m | [datamined] | [A6][A8] |
| Hook speed until October 1, 2019 (grapple_shootVel) / after the -33% projectile cut; flight to 850 u | 3000 / about 2000 u/s; 0.28 / 0.43 s [derived] | 76.2 / about 50.8 m/s | [datamined] / [official] change, value [estimate] | [A5][W2] |
| Missed hook retract / forced retract / fall speed | 6000 / 3000 / 300 u/s | 152.4 / 76.2 / 7.62 m/s | [datamined] | [A5] |
| Auto-aim cone | 10 deg | - | [datamined], meaning [estimate] | [A1] |
| Speed kept on attach: horizontal / vertical; min initial speed | 1.0 / 0.4; 0 | - | [datamined] | [A5] |
| Attach impulse toward the anchor / off the ground | 350 / 50 u/s | 8.89 / 1.27 m/s | [datamined], off-ground meaning [estimate] | [A5] |
| Vertical boost on attach (Pathfinder; base 0) | 200 u/s | 5.08 m/s | [datamined] | [A3][A1] |
| Pull delay after attach / grace period (a mistake costs no charge) | 0.2 / 0.25 s | - | [datamined], grace use unverified | [A5] |
| Touch ground on attach / on detach | false / false | - | [datamined] | [A1] |

The hook attaches to the first solid object, players and ziplines included, and the crosshair shows an in-range state [W2][A6].

### 4.2 Grapple: pull

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Pull accel (S0 cvar: 1000) | 1500 u/s^2 | 38.1 m/s^2 | [datamined] | [A1][A3][A5] |
| Speed-limit ramp min / max / time | 50 to 800 u/s over 1.5 s | 1.27 to 20.32 m/s | [datamined] | [A1][A5] |
| Decel of velocity not aimed at the anchor | 425 u/s^2 | 10.8 m/s^2 | [datamined] | [A1][A5] |
| dontFightGravity / letGravityHelpCosAngle | 1 (downward speed exempt from that decel) / 0.8 (gravity counts when pulling down this steeply) | - | [datamined] | [A5] |
| Gravity fraction min / max while pulled; push-under gravity | 0.25 / 0.7; x2 when pushing forward while looking under the anchor | - | [datamined], fraction meaning [estimate] | [A1][A5] |
| Pull target above the hook (lift) | 25 u | 0.64 m | [datamined] | [A5] |
| Around-obstacle accel / window check distance | 1000 u/s^2 / 150 u | 25.4 m/s^2 / 3.81 m | [datamined] | [A5] |
| Air control while attached: max speed / accel | 420 u/s / 650 u/s^2 | 10.67 m/s / 16.51 m/s^2 | [datamined], meaning [estimate] | [A1] |
| Jump velocity multiplier while grappled; weapons disabled while active | 1.0; true | - | [datamined] | [A5][A1][W2] |
| Swing mode (off): hold time / min length / accel / max speed; speed ramp | 0.4 s / 150 u / 2000 u/s^2 / 1000 u/s; 10 to 800 u/s over 3 s | 3.81 m / 50.8 m/s^2 / 25.4 m/s | [datamined] | [A1] |

Pull model [estimate]: speed toward the anchor = max(attach impulse 350, 50 + 500 x t) capped at 800 u/s, t from attach. The 1500 u/s^2 accel is faster than the 500 u/s^2 ramp, so the ramp limits speed after t = 0.6 s, and 800 u/s is reached only at t = 1.5 s. Time from attach to within 50 u of the anchor, no gravity [estimate]:

| Anchor distance | With 350 u/s impulse | Without impulse |
|---|---|---|
| 300 u (7.6 m) | 0.71 s | 0.91 s |
| 500 u (12.7 m) | 1.10 s | 1.25 s |
| 850 u (21.6 m) | 1.59 s | 1.70 s |

Add the hook flight (0.15 to 0.43 s at about 2000 u/s). Short grapples feel snappy because of the impulse, long ones like a building yank.

### 4.3 Grapple: release and end

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Release near the anchor / arrival pop up (its max) | within 33 to 50 u / 300 u/s (300) | 0.84 to 1.27 m / 7.62 m/s | [datamined], meaning [estimate] | [A1] |
| Low-speed release: below / for (air, wall, ground) | 250 u/s / 1.5, 1.2, 0.7 s | 6.35 m/s | [datamined], meaning [estimate] | [A1] |
| Low-speed variants: melee / swing | 100 u/s for 1.0 s / 1000 u/s for 0.2 s | 2.54 / 25.4 m/s | [datamined], meaning [estimate] | [A1] |
| Release when moving away faster than | 500 u/s | 12.7 m/s | [datamined], meaning [estimate] | [A1] |
| Speed loss on release / not below (arrival and moving away; letting go by hand keeps it all) | 300 / 460 u/s | 7.62 / 11.68 m/s | [datamined], meaning [estimate] | [A1] |
| Jump while attached: up boost / up max / horizontal max | 200 / 200 / 600 u/s | 5.08 / 5.08 / 15.24 m/s | [datamined], meaning [estimate] | [A1] |
| Reduced gravity after release: time / scale / speed | 0 s (off) / 0.5 / 200 u/s | 5.08 m/s | [datamined], meaning [estimate] | [A1] |
| Swing release; manual cancel; tactical again | rope past 90 deg, momentum kept; crouch, fire or tactical; detachOnGrapple true with a 0.5 s debounce | - | [measured], [datamined] | [W2][A1] |
| Maximum duration | none; cooldown tracking stops at 5 s | - | [datamined], [official] | [A7][W3] |

Jump on the rope, as DRIFTLINE reads it [estimate]: a jump never lets go. Within 0.5 s of a bite on the ground it is a full jump on top of the attach pop, and the yank then throws the player up and over the anchor; later it is one hop of up to 200 u/s up. The 600 u/s horizontal key is not used. Crouch, fire or the tactical key let go and keep all the speed, which is how a launch is cut loose.

### 4.4 Grapple: control, camera and techniques

- The view picks the anchor at fire time; aiming to the side swings instead of pulling straight in [W2]. After that the camera steers through air control (650 u/s^2 up to 420 u/s), and looking under the anchor while pushing forward doubles gravity to swing under it [A5] (reading [estimate]). Camera roll, cosmetic [estimate]: strength 1, max 20 deg, view angle 0 to 65 deg, distance 0 to 150 u (0 to 3.81 m) [A1].
- Slingshot: jumping right after the hook connects stacks the jump onto the yank [W2][C4]. The ground quick launch builds on it: hook the ground a few metres ahead and jump as the pull starts, and the player is flung forward instead of reeled in [C7][C8]. Grappling an enemy pulls both together and knocks an enemy off a zipline [W2]. A silence cancels the grapple mid-air [W3].
- Ziplines: grappling one and reeling onto it starts riding; since June 4, 2019 zipline grapples target a point below the line [W2][W3]; mounting stops the cooldown tracker [A7]; grapple re-use after a zipline: 0.5 s [A1].
- Ground vs air [estimate]: from the ground the pull starts slower (friction acts until the attach boosts lift the player) and the low-speed release comes sooner (0.7 s vs 1.5 s). Landing Gear upgrade (June 2026): more air control, faster hard-landing recovery, no numbers [O1]. S21 GrappleData holds up to 4 grapple points and flags for attached, pulling, swinging and retracting [A18].

### 4.5 Grapple: cooldown, classic vs modern

- **Modern (since June 23, 2026):** 2 charges, flat 20 s each [O1]. Implementation [estimate]: two charges of 200 ammo at 10/s; the S21 upgrade_reduced_grapple_cooldown mod already uses 200 ammo = 20 s [A6].
- **Classic (distance-scaled; November 2020 to January 2025 and May 2025 to June 2026):** cooldown = clamp(10 + 30 x (d - 300) / 4200, 10, 30) s, where d is the 2D path length in u from firing until the grapple has ended and speed is at or below 500 u/s, or 5 s pass, or a zipline is mounted [A7][A10]. Script form: base cost 100 of 300 ammo plus up to 300 more scaled over 300 to 4500 u, regen 10/s. Playlist var pathfinder_grapple_scaled_ammo_drain (default true) turns scaling off, which costs the full 30 s [A7].

| 2D path d | Cooldown (max dist 4500, playlist default) | If max dist were 2800 (struct initializer) |
|---|---|---|
| 300 u (7.6 m) or less | 10.0 s | 10.0 s |
| 500 u (12.7 m) | 11.4 s | 12.4 s |
| 850 u (21.6 m, one full pull) | 13.9 s | 16.6 s |
| 1575 u (40 m) | 19.1 s | 25.3 s |
| 2362 u (60 m) | 24.7 s | 30 s |
| 3100 u (78.7 m) or more | 30 s | 30 s |

- Weapon data [datamined]: cooldown_type ammo. S21: clip 300, ammo_min_to_fire 300, regen 10/s (30 s per full charge), grapple_power_required 100; armor cooldown mods regen x1.25 with power x0.8, or regen x1.5 [A6]. S3: clip 150 at 10/s = 15 s [A8]. Player settings: power_regen_delay 3 s; power_regen_rate 10 for S3 Pathfinder, 100 in the S30 base file [A3][A1].
- History [official unless noted]: 2019 about 13 s per the wiki vs 15 s in the S3 data [W2][A8]; April 7, 2020 13 to 15 s (undocumented, [measured]); May 12, 2020 15 to 35 s; October 6, 2020 distance-scaled 10 to 35 s; November 4, 2020 max 30 s, tracking capped at 5 s, finish threshold 300 to 500 u/s, distance to max roughly doubled, no ground touch needed; January 7, 2025 flat 30 s [W2][W3]; May 5 to 6, 2025 variable 10 to 30 s plus a second-charge upgrade [O3]; June 23, 2026 two charges, flat 20 s, Landing Gear replaces the charge upgrade [O1]. No later change found (search on 2026-12-07).

### 4.6 Zipline

| Parameter | Units | Metric | Tag | Sources |
|---|---|---|---|---|
| Ride speed / accel / accel after jumping on | 600 u/s / 400 u/s^2 / 1000 u/s^2 | 15.24 m/s / 10.16 / 25.4 m/s^2 | [datamined], jump-on meaning [estimate] | [A1] |
| Jump-off speed / damp scale; melee while riding | 400 u/s / 1; no | 10.16 m/s | [datamined] | [A1] |
| Exit at the end of a rope / max vertical exit | exactly 600 u/s along the end segment / 1500 u/s | 15.24 / 38.1 m/s | [datamined] | [A1][A17] |
| Mount time / re-use cooldown; re-mount lockout ladder, cleared on landing | 0.5 / 0.4 s; 0.1, 0.2, 1.0, 3.0, 5.0 s | - | [datamined] (ladder: reconstruction) | [A1][A16] |
| Use range / authored auto-detach radius; per-zipline speed scale | 120 / 350 u; exists | 3.05 / 8.89 m | [datamined] (radius and scale: reconstruction) | [A5][A17] |
| Camera roll strength / max / view angle range; view offset | 0.7 / 25 deg / 30 to 50 deg; (-16, -6, 0) u | (-0.41, -0.15, 0) m | [datamined] | [A1] |
| Standstill to 600 u/s | 1.5 s and 450 u (0.6 s at 1000 u/s^2) | 11.4 m | [derived] | - |
| Fast zipline mods: fast_zipline / feeling_zippy_zipline (live status unknown) | 1000 / 1350 u/s, accel x0.7 / x0.8, jump-on x0.8 / x0.9, vertical exit 800 | 25.4 / 34.3 m/s | [datamined] | [A1][A2] |

- Mount with interact; you travel the way you aim and vertical ziplines prefer up; jump or crouch dismounts at any time and the end ejects the rider; weapons fire with much worse accuracy and heals cannot be used [W4]. Community re-attach tech works after 600 u/s [C4].

### 4.7 Ziprail and zipline gun

- Ziprail (curved rail), S30 settings and S21 SDK agree [datamined] [A1][A17]: ziprailAcceleration 150 u/s^2 (3.81 m/s^2), pathGravityAcceleration 400 u/s^2 (10.16 m/s^2), minSpeedFraction 0.57, maxSpeedMultiplier 1.2, maxCameraRoll 40 deg, viewInfluenceOnJumpDirection 0.5, minJumpOffSpeed 100 u/s (2.54 m/s), maxJumpOffSpeed 550 u/s (13.97 m/s), maxBankAngle 120 deg, bankCurveDist 1500 u (38.1 m), detachDirMaxUpAngle 26 deg, detachDirMaxDownAngle 10 deg, ziprailDetachSpeed 450 u/s (11.43 m/s), ziprailMaxCurvatureRollAngle 18 deg.
- Zipline gun (Pathfinder ultimate): length 700 to 8000 u (17.8 to 203.2 m), wiki about 200 m; projectile 2600 u/s (66.0 m/s); auto-detach 100 u (2.54 m); snap distance 250 u (6.35 m), snap angle 10 deg [A11][W4]. Rider speed 66% above a normal zipline: 600 x 1.66 = 996, matching the 1000 u/s fast_zipline mod (25.4 m/s) [W2][W4][A1]; February 14, 2023: speed +66%, range about +60% [W2].
- Zipline gun charge: 180 at 1/s = 3 min in S21 data [A11]; June 23, 2026: 3 to 2 min and a faster projectile (no amount) [O1]; May 2025: a second-charge upgrade [O3].

## 5. Combat

All values S31 unless marked. Tables use Item | Value | Tag | Sources.

### 5.1 Health and shields

| Item | Value | Tag | Sources |
|---|---|---|---|
| Health | 100 HP for every character | [datamined] | [W-HP] |
| Shield core L1 / L2 / L3 (white / blue / purple) | 50 / 75 / 100; L1 at start, L2 at 450 EVO, L3 at 1700 EVO | [official] | [W-CORE][W-P-S24] |
| Red shield | 125, only through the Over Armor Amp (+25, capped at 125), S26+ | [official] | [W-AMP][EA-S26] |
| Reference target | 200 EHP (100 HP + 100 purple shield) | [derived] | - |
| Passive shield regen; ring and gas damage | none in BR; ring and gas go to health and skip shields | [datamined] | [W-HP] |
| Shield refills and overcharge | full refill on a finisher, on a core level-up at full shield, and for the dead player's core in a box; a higher core taken from a box keeps the extra 30 s, then drains | [measured], [datamined] | [W-FIN][W-HP][W-BOX][W-CORE] |
| Helmets | none since S24, so no headshot reduction | [official] | [W-P-S24][W-HELM] |

### 5.2 Heal items and healing movement

| Item | Restores | Use time | Stack | Tag | Sources |
|---|---|---|---|---|---|
| Shield Cell | 25 shield | 2.5 s | 6 | [official] | [W-P-S24][W-REGEN] |
| Syringe | 25 health | 4 s | 6 | [official] | [W-P-S24][W-REGEN] |
| Shield Battery | full shield | 5 s | 2 | [datamined] | [W-REGEN] |
| Med Kit | full health | 8 s | 2 | [datamined] | [W-REGEN] |
| Phoenix Kit | full health and shield | 10 s | 1 | [datamined] | [W-REGEN] |

- While healing: movement -40%, no sprint, slide, ledge hang or other item; the heal can be cancelled [W-MOVE][W-REGEN]. About 3.0 m/s if the 40% applies to the unarmed walk (5.07 x 0.6) [estimate].
- Starter kit: L1 shield core, L1 knockdown shield, 4 cells, 4 syringes [W-P-S24][W-BR]; respawned players return with 2 syringes and 2 cells (wiki text that may predate S24) [W-RB]. Chain healing (S29): Off, Single (default, each heal queued manually) or Auto (repeat the item until EHP is full) [W-P-S29].

### 5.3 Knockdown, bleedout and revive

| Item | Value | Tag | Sources |
|---|---|---|---|
| Knockdown shield L1 / L2 / L3 | 200 / 450 / 750 HP | [datamined] | [W-KDS] |
| Knockdown shield coverage and use | front only, also over and behind the head, no angle in the data; raised by holding fire; once broken it stays broken until the next knock | [official], [datamined] | [W-KDS] |
| Knockdown shield tier source (S28+) | legend level; level 1 = white | [official] | [EA-S28][ESI-S28] |
| Crawl speed with the shield raised | x0.55 of normal; no absolute crawl speed found | [official] | [W-KDS] |
| Bleedout for knock 1 / 2 / 3 / 4+ in a match | 90 / 60 / 30 / 15 s | [datamined] | [R5-BLEED][W-HP] |
| Downed health | 100 bleedout HP; leftover shield does not absorb | [datamined] | [W-HP] |
| Revive time; Support class | 5 s (S3 data: 6.0 s); 33% faster, about 3.75 s | [measured], [estimate] | [W-HP][R5-BLEED][W-LEG] |
| Health after revive | 20 HP (max x 0.2) plus the remaining shield | [datamined] | [R5-BLEED][R5-BLEED-SV][W-HP] |
| Revive range / height difference | 112 u (2.8 m) / 48 to 70 u (1.22 to 1.78 m) | [datamined] | [R5-BLEED] |
| Finisher | 4.5 to 6.5 s, range 90 u (2.3 m), target immune, refills the finisher's shield | [measured], [datamined] | [W-FIN][R5-BLEED] |
| Self-revive | none in standard BR | [official] | [W-KDS] |

- The bleedout step rises after each successful revive and resets only on connect, so in effect once per match [R5-BLEED-SV].
- A revive ends when the reviver releases use, dies or is downed, the animation is interrupted or force-stopped, the target dies, or the target is grabbed for a finisher [R5-BLEED-SV]. If the timer runs out mid-revive, the player dies only if the revive is then interrupted [W-HP].
- When nobody on a team can still fight, every downed member dies at once, so in duos the second knock ends the team [R5-BLEED][W-HP].

### 5.4 Hit zones and headshot multipliers

| Class | Head | Limb (legs) | Headshot max distance | Tag | Sources |
|---|---|---|---|---|---|
| Assault rifle | 1.3 | 0.75 | 11828 u = 300 m | [official], [datamined] | [W-P-S24][W-R301] |
| SMG | 1.25 (1.2 in S24, +1 head damage in S25) | 0.8 | 1500 u = 38 m | [official], [datamined] | [W-P-S24][EA-S25][W-ALT] |
| LMG | 1.25 | not checked | not found in research | [official] | [W-P-S24] |
| Pistol | 1.25 | not checked | 1500 u = 38 m (base pistol) | [official] | [W-P-S24] |
| Wingman (revolver) | 1.5; Akimbo 1.25 | 0.9 | 10000 u = 254 m | [official], [datamined] | [EA-S31][W-WING] |
| Marksman | 1.6 in S24, lowered in S27 (value not given) | not checked | not found in research | [official] | [W-P-S24][EA-S27] |
| Sniper (Sentinel, Longbow) | 1.8 | Sentinel 0.9, Longbow 0.8 | 29528 u = 750 m | [official] | [W-P-S24][EA-S25] |
| Kraber (.50) | 1.4 | 0.8 | 29528 u = 750 m | [official], [datamined] | [W-KRAB] |
| Shotgun | none since S24, except the Mozambique and care-package guns (S30 care-package 30-30: 1.25) | not checked | not found in research | [official] | [W-P-S24][EA-S30] |

- Damage = base x multiplier, rounded for display (15 x 1.3 = 19.5 shows 20; 15 x 0.75 = 11.25 shows 11) [W-R301]; past the headshot max distance a head hit counts as body. Before S24 the multipliers were higher: AR 1.75, SMG 1.25 (1.5 earlier), pistol 1.5, Wingman 2.15, sniper 2.0, Kraber 2 to 3 [R5-BASE-AR][W-WING][W-KRAB].
- Hit slow: 0.25 s, at most once every 3 s; amount 10% [W-WEAP] or 40% [W-AMMO], unresolved. Fortified (large hitbox rig): -15% body damage, headshots not reduced, immune to hit slow [W-PERK]; rigs come in large, medium and small [W-LEG].

### 5.5 ADS move speed

The m/s column assumes the scale multiplies the weapon-drawn pose speed (173.5 u/s) [derived].

| Class | ADS scale | ADS walk speed | Metric | Tag | Sources |
|---|---|---|---|---|---|
| Pistol, revolver | 1.0 | 173.5 u/s | 4.41 m/s | [datamined] | [A11][W-WEAP] |
| Shotgun | 0.9 | 156.2 u/s | 3.97 m/s | [datamined] | [A11] |
| Bow | 0.85 (mods 0.82 down to 0.5) | 147.5 u/s | 3.75 m/s | [datamined] | [A11] |
| SMG | 0.75 (Alternator 0.85 until S18) | 130.1 u/s | 3.31 m/s | [datamined] | [A11][W-WEAP] |
| AR | 0.5 | 86.8 u/s | 2.20 m/s | [datamined] | [A11][R5-BASE-AR] |
| Marksman | 0.425 | 73.7 u/s | 1.87 m/s | [datamined] | [A11] |
| LMG | 0.4 | 69.4 u/s | 1.76 m/s | [datamined] | [A11] |
| Sniper | 0.35 | 60.7 u/s | 1.54 m/s | [datamined] | [A11][W-WEAP] |

The weapon-out penalty (-13% vs holstered) is the same for every class; the S30 Agile Standard Stock removes it [W-WEAP][EA-S30]. A heartbeat-sensor x0.767 and two x1.15 mods (gold sniper stock, a shotgun mod) look mode-specific [A11] [estimate].

### 5.6 Ring damage per round

| Round | Wait | Close | Damage per tick | Per s | Diameter after | Time to die from 100 HP |
|---|---|---|---|---|---|---|
| 1 | 75 s | about 260 s | 3 | 2.0 | about 1200 m | about 51 s |
| 2 | 120 s | about 65 s | 4 | 2.7 | 650 m | about 38 s |
| 3 | 90 s | 45 s | 10 | 6.7 | 400 m | 15 s |
| 4 | 90 s | 40 s (S18 notes: about 50 s) | 15 | 10 | 200 m | 10.5 s |
| 5 | 75 s | 50 s | 20 | 13.3 | 100 m | 7.5 s |
| 6 | 60 s | 120 s | 25 | 16.7 | about 0 | 6 s |

- A tick every 1.5 s [R5-RING][W-RING]; damage is a percent of max health (equal to HP at 100) and ignores shields [datamined], [official]. Timings are the S18 rework, still listed for S31 [W-RING]. Per s = tick / 1.5 and time to die = ceil(100 / tick) x 1.5 s, without healing [estimate].
- Shrink speeds: ring 1 160 u/s on small maps (about 165 on large), ring 2 140 u/s, ring 4 85 u/s, ring 5 40 u/s; max match length about 19 min on small maps, 20 min on large [W-RING]. Heat shields were removed in S27 [EA-S27].
- Scaled for 10 duos [estimate]: the S3 start circle (radius 65000 u = 1.65 km [R5-RING]) at the same player density gives a circle about 1.9 km across, and about 14 min of ring phase if close times scale with diameter.

### 5.7 Weapon archetypes

Reference values from S31 wiki infoboxes checked against patch history [W-R301][W-FLAT][W-ALT][W-WING][W-SENT][W-KRAB]; gravity, drag and recoil from S3 files [R5-R301][R5-FLAT][R5-ALT][R5-WING][R5-SENT][R5-KRAB][R5-BASE-AR][R5-BASE-SMG][R5-BASE-PIS][R5-BASE-SNI]. TTK is [estimate]: shots = ceil(200 / damage), TTK = (shots - 1) x 60 / RPM, every shot hits.

| Stat | R-301 style carbine | Flatline style heavy AR | Alternator style SMG | Wingman style revolver | Sentinel style bolt sniper | Kraber style .50 sniper |
|---|---|---|---|---|---|---|
| Class, ammo (reference) | AR, light | AR, heavy | SMG, light | pistol, heavy (S31) | sniper, sniper | sniper, care package only |
| Damage body / head / legs | 15 / 20 / 11 | 20 / 26 / 15 | 18 / 23 / 14 | 45 / 68 / 41 | 70 / 126 / 63 | 150 / 210 / 120 |
| Head / limb multiplier | 1.3 / 0.75 | 1.3 / 0.75 | 1.25 / 0.8 | 1.5 / 0.9 | 1.8 / 0.9 | 1.4 / 0.8 |
| Fire rate | 810 RPM (13.5/s) | 600 RPM (10/s) | 600 RPM (10/s) | 168 RPM (2.8/s) | fire_rate 3.1/s + 1.6 s rechamber; cycle 1.6 to 1.92 s | fire_rate 1.2/s + 1.6 s rechamber = 2.43 s (25 RPM) |
| Magazine base / white / blue / purple | 21 / 23 / 28 / 31 (overflow 37) | 19 / 23 / 27 / 29 (overflow 35) | 18 / 20 / 22 / 26 (overflow 32) | 5 / 6 / 7 / 8 | 4 / 5 / 6 / 7 | 4; 12 rounds per match, no refill |
| Tactical reload, stock 0 / 1 / 2 / 3 | 2.4 / 2.32 / 2.24 / 2.16 s | 2.4 / 2.32 / 2.24 / 2.16 s | 1.9 / 1.84 / 1.77 / 1.71 s | 2.1 s (no stock) | 3.0 / 2.9 / 2.8 / 2.7 s | 3.2 s |
| Empty reload, stock 0 / 1 / 2 / 3 | 3.2 / 3.09 / 2.99 / 2.88 s | 3.1 / 3.0 / 2.89 / 2.79 s | 2.2 / 2.1 / 2.08 / 2.01 s | 2.1 s | 4.0 / 3.87 / 3.73 / 3.6 s | 4.3 s |
| Projectile speed | 29000 u/s = 737 m/s | 24000 u/s = 610 m/s | 19000 u/s = 483 m/s | 18000 u/s = 457 m/s | 31000 u/s = 787 m/s | 29500 u/s = 749 m/s |
| Gravity scale / drag; zero / headshot max distance | 1.3 / 0.0025; 50 / 300 m | 1.3 / 0.0025; 50 / 300 m | 1.2 (S20+) / 0.0025; 35 / 38 m | 1.0 / 0.0025; 35 / 254 m | 1.4 / 0; 50 / 750 m | 1.4 / 0.0033; 50 / 750 m |
| ADS in / out, ADS move scale; draw / holster | 0.27 / 0.23 s, 0.5; 0.6 / 0.55 s | 0.27 / 0.23 s, 0.5; 0.6 / 0.55 s | 0.22 / 0.2 s, 0.75; 0.35 / 0.3 s | 0.18 / 0.16 s, 1.0; 0.4 / 0.36 s | 0.31 / 0.28 s, 0.35; 1.0 / 0.7 s | 0.58 / 0.55 s, 0.35; 1.2 / 0.8 s |
| Hipfire spread stand / walk / sprint / crouch / air | 6.5 / 8.5 / 9.5 / 5 / 9.5 (pre-S20) | as carbine | 2 / 3 / 5 / 1.6 / 7 | 2.4 / 3 / 4 / 1.5 / 6 | 8 / 10 / 11 / 6 / 10 | 8 / 10 / 11 / 6 / 10 |
| Recoil feel | climbs up with slight right drift, settles; least sideways motion | strongest first kick, then wide side-to-side sway | left-right zig-zag every shot while climbing; strongest early climb | one big vertical snap per shot, slight sideways drift when spammed | one sharp upward kick per shot, resettles during the bolt | one strong kick per shot |
| Recoil data (S3) | pitch soft 2.325 / hard 0.35; yaw soft 0.725 / hard 0.35; random 0.25 to 0.45 | pitch soft 2.0 / hard 0.45; yaw soft 3.0 (about 4x carbine); hipfire kick up to 1.33x; random 0.15 to 0.5 | pitch 1.6 / 0.35; yaw 0.8 / 0.2; random 0.4 then 0.3 | per shot pitch 4.4 (random 0.8), yaw 0.6 (random 0.5); up to 2x when sustained | pitch kick 1.35 (random 0.35), yaw 0.75 (random 0.35) | pitch kick 1.61 (random 1.12), yaw 1.05 (random 1.14) |
| TTK vs 200 EHP, body / all head | 0.96 / 0.67 s | 0.90 / 0.70 s | 1.10 / 0.80 s | 1.43 / 0.71 s | 3.2 to 3.8 / 1.6 to 1.9 s | 2.43 s / instant |

Recoil path, cumulative aim offset after N bullets in pattern units (x = right, y = up; converted from the raw file signs, where negative pitch is up and negative yaw is right) [R5-VK]. Units are scaled per weapon by softScale and hardScale; conversion to degrees is unverified.

| After bullet | 5 | 10 | 15 | 20 | 25 | last |
|---|---|---|---|---|---|---|
| R-301 style (28) | +0.63, +2.69 | +1.35, +3.31 | +0.40, +4.16 | +0.30, +4.66 | +1.31, +4.61 | +1.29, +4.94 |
| Flatline style (30) | -0.79, +2.29 | -0.09, +2.86 | -0.97, +3.50 | -1.81, +4.65 | -1.26, +5.41 | -0.48, +6.26 |
| Alternator style (26) | -0.37, +3.25 | +1.12, +5.72 | +0.87, +7.25 | +0.43, +8.57 | -1.24, +9.20 | -0.90, +9.48 |

- Wingman style, S31 Akimbo: a second gun enters Akimbo with 1.25x head (56), 2-round bursts at about 170 RPM, magazine 10 / 12 / 14 / 16, reload 2.6 s (overflow 2.9), no ADS [EA-S31][W-WING]. The sideways kick sign is unconfirmed; one source describes up and left [DEX-RECOIL].
- Sentinel style amp: one shield cell, 5 s to charge, lasts 150 s minus 14 s per shot, reloads the weapon; amped body 88, legs 79, head 141 per the wiki infobox vs 158 from 88 x 1.8; bigger projectile [W-SENT].
- Kraber style: 4 + 8 rounds for the whole match, no refill, no inventory space; 6x to 10x scope; disable_zoomed_rechamber = 1; penetration 64 u keeping 0.8 of the damage (live behavior unverified) [R5-KRAB][W-KRAB][W-WEAP].
- Sniper projectiles grow in flight: hit size 0.33 / 1.25 / 2.0 at 0.127 / 0.254 / 0.381 s (Sentinel) and 0.133 / 0.267 / 0.4 s (Kraber), about 100 / 200 / 300 m [R5-SENT][R5-KRAB]. ADS spread stand / crouch / air: AR and snipers 0 / 0 / 6, Alternator 0.35 / 0.25 / 5, Wingman not listed [W-R301][W-ALT]. The bullet gravity base value was not found (decision in 6.5).

## 6. Open questions and our decisions

Each bullet names the ambiguity in parentheses, then the DRIFTLINE decision.

### 6.1 Base movement, lurch and landing

- **Slopes** (no walkable-slope key; the wiki says slope changes walking speed without numbers; slip meaning estimated): walkable up to ground normal z >= 0.7 (45.6 deg); no extra slope speed modifier, the pose speed applies along the ground plane; steeper surfaces push the player off at up to 150 u/s with 1000 u/s^2 and limited air control for 1 s [estimate].
- **Crouch transition** (no key): 0.2 s down and up; the hull shrinks at once and grows only after a head-clearance check [estimate].
- **lowSpeed and holstered acceleration** (switch-point meaning estimated; no holstered keys): 2500 u/s^2 below 120 u/s, 450 up to walk speed, 100 up to sprint; holstered uses the same rates with the switch points scaled by 1.15 [estimate].
- **Sprint rules** (no direction key; transition keys look like animation timing): sprint needs forward input and a wish direction within 50 deg of view forward; the 0.2 / 0.8 / 0.2 / 0.15 s keys drive camera and animation only [estimate].
- **Jumping** (canJumpWhileCrouched false has an unknown meaning; the antiMultiJump meaning is estimated): jumping from a crouch is allowed, standing up first when there is room and crouch is released; jump fatigue gives height x 0.3 when re-jumping within 0.15 s of the previous takeoff, rising linearly to full height at 0.75 s [estimate].
- **Air model** (formula undocumented): Quake/Source wish-speed cap, 60 u/s at 500 u/s^2 [estimate].
- **Legacy and unknown keys** (S0 skip cvars, sv_airaccelerate 10, player_extraairaccelleration 2.0, poseSettings[2] and [3], magneticRange, impactSpeed, hardFallDist, landDist tiers): not used; landDist tiers may later drive landing sounds [estimate].
- **Lurch trigger, fade, budget and cap** (Apex lurches per press event, so more frames allow more lurches; the cap is 0.7 x 260 = 182 or 0.7 x 299 = 209 u/s): each newly pressed direction key within 0.5 s of takeoff pulls horizontal velocity 70% toward the wish direction at the current speed, full to 0.2 s then a linear fade; no per-jump budget; presses sampled per 120 Hz tick; the cap scales with the pose, 182 drawn, 209 holstered [estimate].
- **Lurch today** (S0 values; cutoff only from a reconstruction; S12 reports unreliable): S0 values plus the 1100 u/s cutoff, since lurch still exists and the 2025 buffer was reverted; lurch off after a superglide until landing [estimate].
- **Hard landing curve** (landSlowdownFrac 0 is very punishing and the raw notes suggest about 0.3; curve shape unknown): start multiplier 0.25 as in params.ts, so the speed multiplier is 1 - strength x 0.75 x k^2, with k the remaining fraction of the 1.0 s and strength rising linearly from a 300 u fall to 1.0 at 800 u; sprint blocked for the first 70% at full strength and for less on softer landings [estimate].
- **viewkickFallDist 10 / 70 / 12** (meaning and units unclear): fall distance in u, no kick below 10 u, full at 70 u; 12 read as eye travel in u [estimate].

### 6.2 Slide

- **Friction model** (A linear, B with decay, C hold then decay): model A, 100 u/s^2, 400 u/s^2 while holding back; slideVelocityDecay 0.7 unused [estimate].
- **Start and boost** (landing-start and cap meanings estimated): touchdown with crouch held at 90 u/s or more starts a slide; boost = min(speed + 150, 400) when off cooldown; at or above 400 u/s no boost and no cooldown spent [estimate].
- **slideMaxStopSpeed 350** (stand-up clamp, or the max speed for ending a slide by choice): clamp to 350 u/s when standing up out of a slide [estimate].
- **slideMaxJumpSpeed 350** (horizontal cap reading; downhill slide-jumps keep big speed): clamp to 350 at or below the 400 cap; above it subtract 50 so slope speed carries [estimate].
- **slideAccel and the S31 cut** (steering meaning estimated; S31 halves lateral control without a number): steering only (turns velocity, adds no speed) at the S30 value 50 u/s^2 [estimate].
- **Slope gravity and max speed** (model estimated; no cap key): full gravity along the slope (750 x sin(slope)) and a 40 m/s (1575 u/s) safety clamp [estimate].
- **Angle rule, end and super jump** (S0 angle rule unverified; only the 125 u/s end key exists; super jump disabled): angle rule not enforced; the slide ends below 125 u/s unless slope gravity still speeds it up, or on crouch release, jump or leaving the ground, and the player stays crouched; super jump off [estimate].

### 6.3 Mantle, superglide and climb

- **Animation selection** (S0 picks below / level / above / high at -10 / 10 / 30 u of height above the ledge without saying which point is measured): a bigger climb gets the longer animation, by ledge height above the feet: over 1.5 m 0.7 s, over 1.0 m 0.6 s, over 0.55 m 0.5 s, else 0.35 s [estimate].
- **Min mantle height and exit speed** (min not found; exit only from a reconstruction): 0.3 m minimum; exit at 260 u/s along the mantle direction [estimate].
- **S0 mantle extras** (search distances, view clamps, gun re-enable, back-off abort; S0 only): not implemented yet; use the S0 numbers when added [estimate].
- **Superglide** (Apex: crouch exactly 1 frame after the jump, frame-rate dependent; measured 405 u/s vs the 400 slide cap): jump then crouch, both inside the last 0.15 s of the mantle, judged in simulation time; exit at 400 u/s; walking into a mantle (smaller window, less speed) is not modeled [estimate].
- **Mantle Boost** (official, numbers only from a reconstruction): not implemented; superglide only [estimate].
- **Climb** (climbAccel 500 has no documented use; verticalGainCutoff_wallrun 175 u): start at max(200 u/s, current upward speed) and decay at 300 u/s^2 to 50 u/s; the gain cap is not modeled, since jump plus climb plus hop is 184 u and the cap would trim at most 9 u [estimate].
- **Wall kick** (wallrunJump keys, wallrun itself off): jump out of a climb = 240 up, 188 out, 75 u/s along input [estimate].

### 6.4 Zipline, grapple and camera

- **Zipline attach and jump-off** (no data on keeping higher speeds; jump-off meaning estimated; feeling_zippy live status unknown): keep the speed along the rope and converge to 600 u/s at 400 u/s^2 (1000 when jumping on); jump-off = 400 u/s along the view plus a normal jump; speed mods not used on normal lines [estimate].
- **Vertical ziplines and re-mount** (no separate speed key; 0.4 s cooldown vs the S21 ladder): 600 u/s both ways; 0.4 s cooldown, the ladder only if re-mount spam becomes a problem [estimate].
- **Hook speed now** (only the 2019 value is datamined): 2000 u/s (3000 x 0.67) [estimate].
- **Off-ground impulse 50 u/s** (lift-off pop, or the smaller impulse used from the ground): a small lift-off pop [estimate].
- **Pull model and gravity fraction** (how accel and ramp combine is undocumented; fraction 0.25 / 0.7 by rope angle or by speed): speed toward the anchor limited to max(350, 50 + 500 x t), capped at 800 u/s; gravity x0.25 when pulling up, x0.7 when pulling level or down [estimate].
- **Release, air-control and roll meanings; grace period; swing mode** (meanings estimated; grace use unverified; swing keys off): release rules and air control as read in 4.2 and 4.3, roll cosmetic; grace period and swing mode not used [estimate].
- **Distance cooldown constants** (playlist 4500 vs struct initializer 2800; May 2025 constants not in data; 2019 cooldown 13 vs 15 s): 4500; the 2019 values are historical only [estimate].
- **Modern charges** (2 charges of 20 s; layout not in data): two charges of 200 ammo at 10/s, refilling one at a time [estimate].
- **Character hull and Landing Gear** (Pathfinder 80 / 70 u exists only in S3 data, which the raw notes assume still holds; Landing Gear has no numbers): every DRIFTLINE character uses the base 72 / 60 u hull; Landing Gear not modeled [estimate].
- **FOV basis** (slider = 4:3 hFOV, or 70 x cl_fovScale where 110 may really be 108.5): slider = 4:3 horizontal FOV exactly [estimate].
- **Slide FOV** (scale the angle or the tangent): scale the tangent by 1.1 (75.2 deg from 70), eased over 0.25 s [estimate].
- **Slide roll rates 5 and 2.5** (deg/s or smoothing rates): smoothing rates in 1/s (time constants 0.2 s up, 0.4 s down), because a 5 deg/s ramp needs 3 s to reach 15 deg, longer than most slides [estimate].
- **Sprint camera** (no FOV key; sprintViewOffset meaning estimated): no sprint FOV change; the eye drops 6 u while sprinting [estimate].
- **ADS FOV** (Classic vs Scaled by FOV unverified; 8x and 10x computed, not read): zoom_fov is an absolute 4:3 FOV by default, with a scaled option later via tan(z/2) = tan(slider/2) / magnification; 8x and 10x use 10.004 and 8.011 deg [estimate].

### 6.5 Combat and match structure

- **Revive** (5 s S31 wiki vs 6.0 s S3 data; damage is not in the interrupt list): 5 s; damage alone does not interrupt [estimate].
- **Hit slow** (10% wiki Weapon page vs 40% wiki Ammo page from a video test): 10% for 0.25 s, at most once per 3 s, tunable [estimate].
- **Sentinel amped headshot and cycle** (141 wiki vs 158 computed; wiki 37 RPM ignores the 0.32 s fire interval that the Kraber's 25 RPM includes; amped 45 RPM unexplained): 158; 1.92 s cycle, the Kraber convention; amped cycle unchanged [estimate].
- **Raise and lower times** (Sentinel and Kraber swapped between wiki and S3): wiki values [estimate].
- **Spread and recoil** (AR hipfire after S20 unknown; spread probably degrees of cone; recoil units to degrees unverified): pre-S20 AR values as an upper bound; spread in degrees; recoil scale tuned by feel [estimate].
- **Wingman sideways kick and Akimbo RPM** (sign unconfirmed; 170 RPM counts bursts or rounds): left; bursts [estimate].
- **Hit-zone gaps** (only a leg multiplier field exists; the S27 marksman head cut has no value; the 38 m SMG and base pistol headshot range looks short, but wiki and S3 agree): arms count as body; no marksman archetype, with 1.6 as an upper bound if one is added; keep 38 m [estimate].
- **Knockdown shield arc and tiers** (no arc data, visual reading 120 to 150 deg; only level 1 = white stated): 120 deg front arc, tuned in playtests; level 2 blue, level 3 purple [estimate].
- **Crawl speed** (not found; must stay below crouch walk 2.34 m/s): 1.5 to 2.0 m/s with the shield down, 0.8 to 1.1 m/s with it up [estimate].
- **Healing speed base and respawn kit** (-40% of which speed; the 2 + 2 kit may predate S24): 60% of the unarmed walk, about 3.0 m/s; respawn kit 2 syringes and 2 cells [estimate].
- **EVO 1700 for L3** (cumulative or counted from L2): cumulative, as the wiki reads it [estimate].
- **Ring 4 close time** (40 s wiki table vs about 50 s S18 notes): 40 s [estimate].
- **Bullet gravity base** (not found): 750 u/s^2 times the class scale: AR 975, SMG 900, pistol 750, sniper 1050 u/s^2 [estimate].
- **Kraber zoomed rechamber and penetration** (disable_zoomed_rechamber meaning; penetration live behavior unverified): the bolt does not cycle while scoped; penetration not modeled [estimate].
- **Care packages** (S31 pool inferred; the wiki BR page says four per match, like the stale S19-era 2 + 1 + 1 table, while the S31 notes list 2 in ring 1 plus 1 and a Stronghold in ring 2): follow the S31 schedule; of the six archetypes only the .50 sniper is care-package-only [estimate].
- **Light ammo per pickup** (20 wiki vs 24 in the S22 notes): 20 [estimate].
- **Skydive** (top speed 35.6 m/s S3 script vs 25.1 m/s wiki; max glide not a fixed number): S3 script values; glide distance about 1.4 x drop height + 100 m [estimate].
- **Match length and dropship** (about 19 min official vs 21 min on the wiki BR page; dropship flight time and altitude not found): 19 min on small maps; dropship 60 to 90 s at roughly 560 to 700 m [estimate].

## 7. Code mapping

### 7.1 params.ts to research

Values in params.ts are meters and seconds; `u(x)` marks a value read in units.

| params.ts | Current | Research value (key) | Status |
|---|---|---|---|
| radius | u(16) | 32 x 32 u hull, half width 16 u | match (hull.ts uses a rounded cylinder, the data a box) |
| standHeight / crouchHeight / eyeStand / eyeCrouch | u(72) / u(47) / u(60) / u(32) | hull 72 / 47 u, eye 60 / 32 u | match |
| stepHeight | u(22) | stepHeight 22 u | match |
| crouchCameraTime / minWalkNormal | 0.2 / 0.7 | no keys; proposals 0.2 s and ground normal z 0.7 (45.6 deg) | match [estimate] |
| gravity / jumpHeight / slideJumpHeight / jumpGrace | u(750) / u(56) / u(50) / 0.2 | sv_gravity 750 u/s^2, jumpHeight 56 u, slideJumpHeight 50 u, jump_graceperiod 0.2 s | match |
| jumpFatigueFrac / jumpFatigueMin / jumpFatigueMax | 0.3 / 0.15 / 0.75 | antiMultiJumpHeightFrac / TimeMin / TimeMax 0.3 / 0.15 s / 0.75 s | match (meaning [estimate]) |
| groundEscapeSpeed | u(140) | not found in research | see 7.4 |
| walkSpeed / sprintSpeed / crouchSpeed / holsterScale | u(173.5) / u(260) / u(80) / 1.15 | pose speed / sprintspeed / crouch speed 173.5 / 260 / 80 u/s; move_speed_modifier 1.15 | match |
| lowSpeed / lowAccel / walkAccel / sprintAccel / crouchAccel / decel | u(120) / u(2500) / u(450) / u(100) / u(2500) / u(1250) | lowSpeed 120 u/s; lowAcceleration 2500, acceleration 450, sprintAcceleration 100, crouch acceleration 2500, deceleration and sprintDeceleration 1250 u/s^2 | match |
| sprintMaxAngleDeg | 50 | no key; about 50 deg (S0 slide dot 0.6 = 53.1 deg) | match [estimate] |
| airSpeedCap / airAccel | u(60) / u(500) | airSpeed 60 u/s, airAcceleration 500 u/s^2 | match |
| lurchFullTime / lurchFadeTime / lurchStrength / lurchMaxFrac | 0.2 / 0.5 / 0.7 / 0.7 | jump_keyboardgraceperiodmin / max 0.2 / 0.5 s, jump_keyboardgrace_strength 0.7, jump_keyboardgrace_max 0.7 | match (mover.ts scales the max by pose: 182 / 209 u/s) |
| lurchCutoffSpeed | u(1100) | jump_grace_cutoff_speed 1100 u/s (reconstruction) | match |
| slideStartSpeed / slideStartSpeedLanding | u(200) / u(90) | slideRequiredStartSpeed / slideRequiredStartSpeedAir 200 / 90 u/s | match (landing meaning [estimate]) |
| slideBoost / slideBoostCap / slideBoostCooldown | u(150) / u(400) / 2.0 | slideSpeedBoost 150, slideSpeedBoostCap 400 u/s, player_slideBoostCooldown 2.0 s | match |
| slideDecel / slideWantStopDecel | u(100) / u(400) | slideDecel 100, slideWantToStopDecel 400 u/s^2 | match (model A; stop rate while holding back) |
| slideAccel | u(50) | slideAccel 50 u/s^2 (S30); S31 lateral control -50% | see 7.4 |
| slideSteerSpeed | u(120) | not found in research | see 7.4 |
| slideGravityScale | 1 | full gravity along the slope (model) | match [estimate] |
| slideEndSpeed / slideStandMaxSpeed / slideJumpMaxSpeed | u(125) / u(350) / u(350) | slideStopSpeed 125, slideMaxStopSpeed 350, slideMaxJumpSpeed 350 u/s | match (meanings [estimate]) |
| slideMaxSpeed | 40 (m/s) | no slide cap in the data | see 7.4 |
| slideStepLossPerMeter | 10 | slide_step_velocity_reduction 10 (u/s per u, so also m/s per m) | match |
| slipSpeed | u(150) | slipSpeed 150 u/s | see 7.4 (unused) |
| hardLandMin / hardLandMax / hardLandDuration | u(300) / u(800) / 1.0 | landSlowdownHeightMin / Max 300 / 800 u, landSlowdownDuration 1.0 s | match |
| hardLandMinScale | 0.25 | landSlowdownFrac 0.0; raw-notes proposal about 0.3 | see 7.4 |
| hardLandNoSprintFrac | 0.7 | landSlowdownNoSprintFrac 0.7 | see 7.4 (usage) |
| mantleMinHeight | 0.3 (m) | not found in research | see 7.4 |
| mantleMaxHeight / mantleCooldown / mantleMaxAngleDeg | u(80) / 0.25 / 50 | mantleHeight 80 u, automantle_cooldown 0.25 s, automantle_maxangle_push / _view 50 deg | match |
| mantleExitSpeed | u(260) | about 260 u/s (reconstruction) | match [estimate] |
| superglideWindowEnd | 0.15 | last 0.15 s of the mantle | see 7.4 (usage) |
| superglideSpeed | u(400) | measured about 405 u/s; slide cap 400 u/s | match |
| climbSpeedStart / climbSpeedEnd / climbDecel | u(200) / u(50) / u(300) | climbSpeedStart / End 200 / 50 u/s, climbDecel 300 u/s^2 | match |
| climbHeight / climbFinalHop / climbSideSpeed | u(100) / u(28) / u(100) | climbHeight 100 u, climbFinalJumpUpHeight 28 u, climbHorzSpeed 100 u/s | match |
| wallKickUp / wallKickOut / wallKickAlong | u(240) / u(188) / u(75) | wallrunJump up / out / along 240 / 188 / 75 u/s, use unverified | match [estimate] |

### 7.2 Research values with no params.ts field

- Slip: slipAcceleration 1000 u/s^2 and slipAirRestrictDuration 1.0 s. Slide: slideVelocityDecay 0.7 (unused under model A). Climb: climbAccel 500, climbHorzAccel 100, climbHorzDecel 500 u/s^2 and verticalGainCutoff_wallrun 175 u.
- Mantle: the four durations and their selection heights (hardcoded in mover.ts), S0 search distances, view clamps, gun re-enable height and back-off fraction.
- Landing and camera: landSlowdownTimePower 2 (hardcoded as k^2 in mover.ts), impactSpeed, hardFallDist and landDist tiers; the view kick, sprint timings, sprint view offset, sprint tilt and all slide camera values live in cameraRig.ts.
- Grapple, zipline and ziprail: nothing from section 4 is in params.ts.

### 7.3 Related findings outside params.ts

- **Superglide crouch timing** (mover.ts): the crouch must be read exactly one 120 Hz tick after the mantle jump. A press is consumed by the first tick that reads it and every tick of one rendered frame sees the same input, so at 60 FPS (two ticks per frame) a crouch one frame later arrives two ticks later and fails, except when frame timing happens to run a single tick in the jump frame. At 120 FPS the crouch must come in the very next frame (8.3 ms).
- **Hard-landing strength floor** (mover.ts land): any fall over 300 u gets at least strength 0.2; not in the research.
- **Knocked crawl** (mover.ts groundPhysics): always crouchSpeed x 0.55 = 44 u/s (1.12 m/s). 0.55 is the raised-knockdown-shield multiplier; the research estimate is 1.5 to 2.0 m/s with the shield down.
- **Mantle durations** (mover.ts tryMantle): 0.35 / 0.5 / 0.6 / 0.7 s match the data; the switch heights 0.55 / 1.0 / 1.5 m above the feet are not from the research.
- **Jump from a held crouch** (mover.ts doJump): the player stands only when crouch is released, so a jump with crouch held stays crouched.
- **Landing view kick** (cameraRig.ts): the landing impact speed in u/s is compared with viewkickFallDist 10 to 70, which the key names as a fall distance, so any landing faster than 70 u/s gets the full kick (a 0.5 m drop already lands at about 172 u/s).
- **Sprint eye drop** (cameraRig.ts): 6 u x 0.5 = 3 u (0.08 m) instead of the 6 u sprintViewOffset; sprint tilt is also scaled by the view-shake setting (default 0.5).
- **Slide roll and ADS** (cameraRig.ts): the slide roll reads 5 and 2.5 as smoothing rates in 1/s while the raw notes list deg/s (decision in 6.4); ADS uses zoom_fov as an absolute 4:3 FOV with no scaled-by-FOV option yet.

### 7.4 Discrepancies

- **groundEscapeSpeed**: current u(140) = 3.56 m/s; research: not found in research. The code value looks right as an engine tuning constant [estimate]: it sits below every jump takeoff (158.7 u/s fatigued, 289.8 u/s full). Ground velocity follows the slope, though, so a 400 u/s slide up a slope steeper than about 20 deg (a 260 u/s sprint: about 33 deg) exceeds it and the mover leaves the ground [derived]; test on ramps.
- **slideAccel**: current u(50); research 50 u/s^2 in S3 to S30, but S31 cut lateral slide control by 50% without a number. Keep 50: by the season rule an unquantified S31 note does not override S30 data. If DRIFTLINE later follows S31 and slideAccel is that control, the value becomes 25 u/s^2 [estimate].
- **slideSteerSpeed**: current u(120) = 3.05 m/s; research: not found in research, and mover.ts never reads it. The research steering key is slideAccel, so the research looks right: remove the field or document it as a DRIFTLINE estimate.
- **slideMaxSpeed**: current 40 m/s (1575 u/s, written in meters, not u()); research: no slide speed cap, only sv_maxvelocity 12100 u/s (307 m/s) per axis. The code value looks right as a deliberate safety clamp [estimate], because under model A a slide accelerates without limit on slopes over 7.7 deg; its comment should say it is not from research.
- **slipSpeed**: current u(150); research slipSpeed 150 u/s, together with slipAcceleration 1000 u/s^2 and slipAirRestrictDuration 1.0 s. The value is right, but mover.ts never reads it and the two companion keys have no fields; steep surfaces currently act as walls.
- **hardLandMinScale**: current 0.25; research landSlowdownFrac 0.0 [datamined], and the raw notes propose about 0.3 because 0 is very punishing in a browser game. The code value looks right as a deliberate softening close to that proposal; label it [estimate].
- **hardLandNoSprintFrac**: current 0.7, equal to landSlowdownNoSprintFrac 0.7, but the usage differs: mover.ts blocks sprint while the remaining stun time is above 1.0 x (1 - 0.7) x strength, so a weak hard landing (strength 0.2) blocks sprint for 0.94 s and a full one for 0.7 s. The research reading (sprint blocked for the first 70% of the slowdown) looks right; a softer landing should not block sprint longer than a full one.
- **mantleMinHeight**: current 0.3 m (11.8 u, written in meters); research: not found in research. The code value looks reasonable as a code-side threshold [estimate]: ledges under 22 u are steps on the ground, and the mantle check only runs in the air.
- **superglideWindowEnd**: current 0.15 s, equal to the measured last 0.15 s of the mantle [C1][C2], but the usage differs from the research recommendation: mover.ts still requires the crouch exactly one 120 Hz tick after the jump, which in practice depends on the display frame rate (7.3). The research approach looks right: a time window in simulation time, not a one-frame input.

## 8. Sources

Merged from both sets of raw notes; duplicates share one entry and keep both keys.

**Datamined game files and code**

- [A1] S30 Ash player settings: community datamine mirror (not linked)
- [A2] S30 Axle player settings: community datamine mirror (not linked)
- [A3] S3 Pathfinder player settings: community datamine mirror (not linked)
- [A4] S3 other legend settings (pilot_survival_pilot, _stim, _stealthy, _gas, _gunner, _medic, _closer, _tracker, _barricade, _crypto, _firesupport, _holopilot, _loba, _rampart): community datamine mirror (not linked)
- [A5] S0 cvar dump (2019-04-03): community datamine mirror (not linked)
- [A6] S21 grapple weapon file: community datamine mirror (not linked)
- [A7] S21 grapple script: community datamine mirror (not linked)
- [A8] S3 grapple weapon file: community datamine mirror (not linked)
- [A9] S3 grapple script: community datamine mirror (not linked)
- [A10] Flowstate grapple weapon and script: community datamine mirror (not linked)
- [A11] S21 weapon files (file name + .txt, for example mp_weapon_melee_survival, mp_weapon_zipline, mp_weapon_r97, mp_weapon_rspn101, mp_weapon_sentinel, mp_weapon_mastiff, mp_weapon_bow): community datamine mirror (not linked)
- [A12] S21 Octane stim scripts: community datamine mirror (not linked)
- [A13] S21 SDK reconstruction, tap-strafe: community datamine mirror (not linked)
- [A14] S21 SDK reconstruction, mantle boost: community datamine mirror (not linked)
- [A15] S21 SDK reconstruction, slide super jump: community datamine mirror (not linked)
- [A16] S21 SDK reconstruction, zipline cooldown: community datamine mirror (not linked)
- [A17] S21 SDK reconstruction, zipline and ziprail exit: community datamine mirror (not linked)
- [A18] S21 SDK grapple data structure: community datamine mirror (not linked)
- [A19] S21 mantle boost script: community datamine mirror (not linked)

Season 3 era files, keys [R5-R301], [R5-FLAT], [R5-ALT], [R5-WING], [R5-SENT], [R5-KRAB], [R5-BASE-AR], [R5-BASE-SMG], [R5-BASE-PIS], [R5-BASE-SNI], [R5-VK], [R5-BLEED], [R5-BLEED-SV], [R5-FALL], [R5-RING], [R5-PING], [R5-AIR], [R5-BIN], [R5-SHIP]: weapon files (rifle, SMG, handgun and sniper bases, single weapons, view kick patterns) and gameplay scripts (bleed-out, freefall, ring, pings, airdrops, loot bins, dropship) read from a community datamine mirror. The mirror is not linked here.

**Official patch notes and statements**

- [O1] [EA-S29M] Overclocked mid-season patch notes (published 2026-06-22, live 2026-06-23): https://www.ea.com/games/apex-legends/apex-legends/news/overclocked-midseason-patch-notes
- [O2] [EA-S27] Amped (S27) patch notes, Mantle Boost: https://www.ea.com/games/apex-legends/apex-legends/news/amped-patch-notes
- [O3] [EA-S25] Prodigy (S25) patch notes, 2025-05-05: https://www.ea.com/games/apex-legends/apex-legends/news/prodigy-patch-notes and https://www.ea.com/games/apex-legends/news/prodigy-patch-notes
- [O4] Tap-strafe removal announcement and delay (2021), via search summaries: https://www.pcgamer.com/apex-legends-tap-strafing-removed , https://www.pcgamer.com/apex-legends-tap-strafing-nerf-has-been-delayed , https://www.pcgamer.com/uk/apex-legends-developer-explains-why-a-fan-favourite-movement-trick-has-to-die/ , https://forums.ea.com/discussions/apex-legends-general-discussion-en/breaking-tap-strafing-will-be-removed/5629074/replies/5629106
- [O5] Patch 23.1 tap-strafe buffer and revert (January 2025), via search summaries: https://jamtest.dexerto.com/apex-legends/apex-legends-devs-quickly-revert-tap-strafing-nerf-amid-wave-of-backlash-3025874
- [O6] Season 12 tap-strafe reports (low reliability): https://www.sportskeeda.com/esports/tap-strafe-changes-arriving-season-12-frustrate-professional-apex-legends-players-content-creators , https://gameriv.com/apex-legends-season-12-nerfs-tap-strafing-aim-assist-and-punch-boosting
- [EA-S24] Takeover (S24) patch notes, 2025-02-11: https://www.ea.com/games/apex-legends/news/takeover-patch-notes
- [EA-S26] Showdown (S26) patch notes, 2025-08-04: https://www.ea.com/games/apex-legends/news/showdown-patch-notes
- [EA-WW] Winter Wipeout event notes (S27 midseason, live 2026-01-06): https://www.ea.com/games/apex-legends/news/winter-wipeout-event
- [EA-S28] Breach (S28) patch notes, 2026-02: https://www.ea.com/en/games/apex-legends/apex-legends/news/breach-patch-notes
- [EA-AS] Aftershock event notes (S28 midseason, 2026-03-23): https://www.ea.com/games/apex-legends/news/aftershock-event
- [EA-S30] Marked (S30) patch notes, 2026-08: https://www.ea.com/games/apex-legends/news/marked-patch-notes
- [EA-S30M] Marked midseason patch notes (2026-09-14): https://www.ea.com/games/apex-legends/news/marked-midseason-patch-notes
- [EA-S31] Cipher (S31) patch notes, published 2026-11-02: https://www.ea.com/games/apex-legends/news/cipher-patch-notes
- [W-P-S24] February 11, 2025 Patch (wiki copy): https://apexlegends.wiki.gg/wiki/February_11,_2025_Patch
- [W-P-S29] May 5, 2026 Patch (wiki copy; original https://www.ea.com/games/apex-legends/news/overclocked-patch-notes): https://apexlegends.wiki.gg/wiki/May_5,_2026_Patch
- [W-P-S30] August 5, 2026 Patch (wiki copy): https://apexlegends.wiki.gg/wiki/August_5,_2026_Patch

**Community wiki (apexlegends.wiki.gg)**

| Key | URL | Key | URL | Key | URL |
|---|---|---|---|---|---|
| [W1] [W-MOVE] | https://apexlegends.wiki.gg/wiki/Movement | [W2] | https://apexlegends.wiki.gg/wiki/Pathfinder | [W3] | https://apexlegends.wiki.gg/wiki/Grappling_Hook |
| [W4] | https://apexlegends.wiki.gg/wiki/Zipline | [W5] | https://apexlegends.wiki.gg/wiki/Settings | [W-R301] | https://apexlegends.wiki.gg/wiki/R-301_Carbine |
| [W-FLAT] | https://apexlegends.wiki.gg/wiki/VK-47_Flatline | [W-ALT] | https://apexlegends.wiki.gg/wiki/Alternator_SMG | [W-WING] | https://apexlegends.wiki.gg/wiki/Wingman |
| [W-SENT] | https://apexlegends.wiki.gg/wiki/Sentinel | [W-KRAB] | https://apexlegends.wiki.gg/wiki/Kraber_.50-Cal_Sniper | [W-WEAP] | https://apexlegends.wiki.gg/wiki/Weapon |
| [W-HP] | https://apexlegends.wiki.gg/wiki/Health | [W-GEAR] | https://apexlegends.wiki.gg/wiki/Gear | [W-HELM] | https://apexlegends.wiki.gg/wiki/Helmet |
| [W-CORE] | https://apexlegends.wiki.gg/wiki/Shield_Core | [W-KDS] | https://apexlegends.wiki.gg/wiki/Knockdown_Shield | [W-REGEN] | https://apexlegends.wiki.gg/wiki/Regen |
| [W-RING] | https://apexlegends.wiki.gg/wiki/The_Ring | [W-BR] | https://apexlegends.wiki.gg/wiki/Battle_Royale | [W-CP] | https://apexlegends.wiki.gg/wiki/Care_Package |
| [W-SDW] | https://apexlegends.wiki.gg/wiki/Supply_Drop_Weapon | [W-PERK] | https://apexlegends.wiki.gg/wiki/Perk | [W-LEG] | https://apexlegends.wiki.gg/wiki/Legend |
| [W-LUP] | https://apexlegends.wiki.gg/wiki/Legend_Upgrade | [W-PING] | https://apexlegends.wiki.gg/wiki/Ping | [W-BOX] | https://apexlegends.wiki.gg/wiki/Death_Box |
| [W-FIN] | https://apexlegends.wiki.gg/wiki/Finisher | [W-AMMO] | https://apexlegends.wiki.gg/wiki/Ammo | [W-AMP] | https://apexlegends.wiki.gg/wiki/Amp |
| [W-LOOT] | https://apexlegends.wiki.gg/wiki/Loot | [W-BIN] | https://apexlegends.wiki.gg/wiki/Supply_Bin | [W-RB] | https://apexlegends.wiki.gg/wiki/Respawn_Beacon |
| [W-MRB] | https://apexlegends.wiki.gg/wiki/Mobile_Respawn_Beacon | [W-S31] | https://apexlegends.wiki.gg/wiki/Season_31 | | |

**Community tools, measurements and articles**

- [C1] apexmovement.tech, Superglide article: https://apexmovement.tech/wiki/tech/General%20Tech%3EMantle%20Tech%3ESuperglide%3ESuperglide%20article
- [C2] Superglide Trainer FAQ (apexmovement.tech): https://raw.githubusercontent.com/apexmovement-tech/superglidetrainer/main/src/lib/components/Faq.svelte
- [C3] Apex Superglide Practice Tool (chance model): https://raw.githubusercontent.com/AngryGroceries/Apex_Superglide_Practice_Tool/main/Practice%20Tool.ps1
- [C4] "Every single Movement Tech in Apex Legends" (Mokeysniper and contributors): https://docs.google.com/document/d/1J8a3d_FFwmoKMhQ3i2d9sevqfMfTzWNuvdwmKcdmrCw
- [C5] Galus autoexec (cl_fovScale to FOV map): https://raw.githubusercontent.com/Galus/apexlegends/master/autoexec.cfg
- [C6] mouse-sensitivity.com forum threads on Apex FOV, via search summaries: https://mouse-sensitivity.com/forums/topic/5433-apex-legends-fov-multiplier-conversion-is-wrong , https://mouse-sensitivity.com/forums/topic/7334-possible-bug-apex-legends-cl_fovscale-does-not-match-the-fov-the-calculator-says-it-will-give
- [C7] Dexerto, Pathfinder quick launch trick: https://www.dexerto.com/apex-legends/simple-apex-legends-trick-lets-pathfinder-quick-launch-for-easy-kills-1433577/
- [C8] TheGamer, Pathfinder grapple guide: https://www.thegamer.com/apex-legends-pathfinder-grapple-guide/
- [DEX-RECOIL] Dexerto, updated recoil patterns for all weapons (June 2022; some images are from Apex Mobile): https://dexerto.com/apex-legends/updated-recoil-patterns-for-all-weapons-in-apex-legends-1354210
- [DEX-DROP] Dexerto, how to drop faster after the v1.1.1 patch (2019, updated October 2020): https://www.dexerto.com/apex-legends/how-to-drop-faster-apex-legends-v111-patch-557546
- [ESI-S28] Esports Insider, Season 28 knockdown shields (February 2026): https://esportsinsider.com/2026/02/apex-legends-season-28-brings-breakable-windows-and-evo-knockdown-shields
- PC Gamer, how to drop faster and farther (wave gliding; no key): https://www.pcgamer.com/apex-legends-how-to-drop-faster-farther

**Engine reference, for estimates only**

- [R1] Source SDK 2013 shareddefs.h (TIME_TO_DUCK, TIME_TO_UNDUCK): https://raw.githubusercontent.com/ValveSoftware/source-sdk-2013/master/src/game/shared/shareddefs.h
- [R2] Source SDK 2013 gamemovement.cpp (walkable ground normal z >= 0.7): https://raw.githubusercontent.com/ValveSoftware/source-sdk-2013/master/src/game/shared/gamemovement.cpp
