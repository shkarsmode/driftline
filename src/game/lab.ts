import { PerspectiveCamera, Scene, Vector3 } from "three";
import { devSave, stamp } from "../core/devSave";
import { Input } from "../core/input";
import { FixedLoop } from "../core/loop";
import { DEG } from "../core/math";
import { settings } from "../core/settings";
import { buildLevelPhysics } from "../levels/physicsBuild";
import { movementLab } from "../levels/movementLab";
import { Environment } from "../render/environment";
import { buildLevelMeshes } from "../render/levelMeshes";
import { Renderer } from "../render/renderer";
import { buildZiplineMeshes } from "../render/ziplineMeshes";
import { GrappleView } from "../render/grappleView";
import { Grapple, type GrappleEvent } from "../sim/abilities/grapple";
import { GRAPPLE } from "../sim/abilities/grappleParams";
import { Mover, type MoveCmd } from "../sim/movement/mover";
import { DEFAULT_MOVE } from "../sim/movement/params";
import { initPhysics, PhysicsWorld } from "../sim/physics";
import { DevOverlay } from "../ui/devOverlay";
import { LabMenu } from "../ui/labMenu";
import { CameraRig } from "./cameraRig";
import { PlayerInput } from "./playerInput";
import { Telemetry } from "./telemetry";

const HZ = 120;

const HOOK_ICON = `<svg viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
  <path d="M4.5 37.5 C 8 35.5, 6.5 32, 10.4 30.6" stroke-width="2"/>
  <g transform="rotate(42 20 20)">
    <path d="M20 29 V7" stroke-width="2.8"/>
    <path d="M17.4 10 L20 6.4 L22.6 10" stroke-width="2.4"/>
    <path d="M20 13.5 C 14 13.5, 11 17, 11.5 22.5 l -2.3 -2.6" stroke-width="2.6"/>
    <path d="M20 13.5 C 26 13.5, 29 17, 28.5 22.5 l 2.3 -2.6" stroke-width="2.6"/>
    <circle cx="20" cy="31.6" r="2.4" stroke-width="2.2"/>
  </g>
</svg>`;

function fmtGrapple(e: GrappleEvent): string | null {
  switch (e.type) {
    case "attach":
      return `grapple hit ${e.distance.toFixed(1)} m`;
    case "miss":
      return "grapple missed";
    case "release":
      return `grapple off: ${e.reason}, ${e.speed.toFixed(1)} m/s`;
    default:
      return null;
  }
}

const HINTS: Record<string, string> = {
  Spawn: "Sprint lane with markers every 10 m",
  "Slope bay top": "Slide down 10 to 50 degree ramps",
  "Mantle walls": "0.5 to 7 m walls: mantle, climb, limits",
  "Steps and snags": "Curbs, stairs and debris",
  "Gap jumps": "2 to 8 m gaps",
  "Wall bounce": "Wall kicks and tap-strafes",
  "Grapple park": "Towers, a beam to swing under, ziplines",
  "Tower roof": "28 m drop for the hard landing",
};

/** The Movement Lab: the course, the player, the camera and all measuring tools. */
export async function startLab(root: HTMLElement) {
  const boot = document.createElement("div");
  boot.className = "boot";
  boot.innerHTML =
    '<div><div class="logo">DRIFTLINE</div><div class="bar"><i></i></div></div>';
  document.body.appendChild(boot);

  await Promise.all([
    initPhysics(),
    document.fonts.load('700 64px "Barlow Condensed"'),
    document.fonts.load('600 16px "Barlow Condensed"'),
    document.fonts.load('400 14px "Barlow"'),
  ]);

  const level = movementLab();
  const phys = new PhysicsWorld(-DEFAULT_MOVE.gravity, 1 / HZ);
  buildLevelPhysics(phys, level);

  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  root.appendChild(canvas);
  const scene = new Scene();
  const camera = new PerspectiveCamera(70, 1, 0.05, 4000);
  const renderer = new Renderer(canvas, scene, camera);
  const env = new Environment(scene, renderer.gl);
  scene.add(buildLevelMeshes(level));
  scene.add(buildZiplineMeshes(level.ziplines));

  const input = new Input(canvas);
  const look = new PlayerInput(input);
  const mover = new Mover(phys);
  mover.poseScale = DEFAULT_MOVE.holsterScale; // no weapon in the lab: holstered speeds
  const rig = new CameraRig(camera);
  const tel = new Telemetry(HZ);
  tel.attach(scene);
  tel.setTrail(settings.showTrail);

  // Grapple (the lab's tactical ability).
  const grapple = new Grapple(phys, mover, {
    ...GRAPPLE,
    model: settings.grappleModel,
    cooldownMode: settings.grappleCooldown,
  });
  const grappleView = new GrappleView();
  scene.add(grappleView.root);
  let grappleRoll = 0;
  const tmpEye = new Vector3();
  const tmpAim = new Vector3();
  const tmpHand = new Vector3();
  const renderHand = new Vector3();
  const eyePos = (out: Vector3) =>
    out.copy(mover.pos).setY(mover.pos.y + mover.eyeHeight);
  const aimDir = (out: Vector3) =>
    out.set(
      -Math.sin(look.yaw) * Math.cos(look.pitch),
      Math.sin(look.pitch),
      -Math.cos(look.yaw) * Math.cos(look.pitch),
    );
  /** Right hand, relative to a view origin: slightly right, low and forward. */
  const handFrom = (eye: Vector3, out: Vector3) => {
    const sy = Math.sin(look.yaw);
    const cy = Math.cos(look.yaw);
    return out.set(
      eye.x + cy * 0.18 - sy * 0.3,
      eye.y - 0.22,
      eye.z - sy * 0.18 - cy * 0.3,
    );
  };

  const hud = document.createElement("div");
  hud.className = "hud";
  hud.innerHTML = `<div class="crosshair"><i class="dot"></i><i class="range"></i></div>
    <div class="ability" data-state="ready"><div class="tile"><div class="fill"></div>${HOOK_ICON}<div class="cd"></div></div>
      <div class="key">Q</div><div class="pips"></div><div class="name">GRAPPLE</div></div>
    <div class="speedo"><b>0.0</b><span>M/S</span></div><div class="toast"></div>`;
  root.appendChild(hud);
  const abilityEl = hud.querySelector(".ability") as HTMLElement;
  const abilityFill = hud.querySelector(".ability .fill") as HTMLElement;
  const abilityCd = hud.querySelector(".ability .cd") as HTMLElement;
  const abilityPips = hud.querySelector(".ability .pips") as HTMLElement;
  const rangeEl = hud.querySelector(".crosshair .range") as HTMLElement;
  let hudKey = "";
  const speedo = hud.querySelector(".speedo b") as HTMLElement;
  const toastEl = hud.querySelector(".toast") as HTMLElement;
  let toastTimer = 0;
  const toast = (text: string, secs = 1.6) => {
    toastEl.textContent = text;
    toastEl.classList.add("show");
    toastTimer = secs;
  };

  const overlay = new DevOverlay(root);
  overlay.setVisible(settings.showDevOverlay);

  const stations = level.stations ?? [
    { name: "Spawn", pos: level.spawn.pos, yaw: level.spawn.yaw },
  ];
  let stationIndex = 0;
  const goStation = (i: number) => {
    stationIndex = (i + stations.length) % stations.length;
    const s = stations[stationIndex];
    mover.teleport(new Vector3(...s.pos));
    look.reset(s.yaw, 0);
    grapple.reset(handFrom(eyePos(tmpEye), tmpHand));
    tel.clearTrail();
    tel.peakSpeed = 0;
  };
  goStation(0);

  const menu = new LabMenu(
    root,
    stations.map((s) => ({ name: s.name, hint: HINTS[s.name] })),
  );
  menu.onPlay = (i) => {
    if (i !== null) goStation(i);
    input.lock();
  };
  menu.onSettings = () => {
    renderer.applySettings();
    loop.fpsCap = settings.fpsCap;
    if (
      grapple.p.model !== settings.grappleModel ||
      grapple.p.cooldownMode !== settings.grappleCooldown
    ) {
      grapple.setParams({
        model: settings.grappleModel,
        cooldownMode: settings.grappleCooldown,
      });
    }
  };
  input.onLockChange = (locked) => {
    if (locked) menu.hide();
    else menu.show();
  };
  menu.show();
  canvas.addEventListener("click", () => {
    if (!input.locked) input.lock();
  });

  // Scripted input for automated captures and playtests (window.__driftline.sequence).
  interface ScriptStep {
    cmd: Partial<MoveCmd>;
    seconds: number;
    /** Absolute view angles applied when the step starts, in degrees. */
    yaw?: number;
    pitch?: number;
    /** Press the tactical (grapple) key on the first tick of the step. */
    tactical?: boolean;
  }
  const script: { step: ScriptStep; ticks: number; started: boolean }[] = [];
  let scriptDone: (() => void) | null = null;
  let paused = false;
  /** Detached photo camera for showcase shots: position and view angles in degrees. */
  let freeCam: { pos: Vector3; yaw: number; pitch: number } | null = null;

  let captureRequest: string | null = null;
  const devKey = (action: string, code: string) =>
    settings.bindings[action]?.includes(code);
  input.onKeyDown = (code, e) => {
    const devActions = [
      "devOverlay",
      "devTrail",
      "devRecord",
      "devReset",
      "devCapture",
    ];
    if (devActions.some((a) => devKey(a, code))) e.preventDefault();
    if (e.repeat) return;
    if (devKey("devOverlay", code)) {
      settings.showDevOverlay = !settings.showDevOverlay;
      overlay.setVisible(settings.showDevOverlay);
    } else if (devKey("devTrail", code)) {
      settings.showTrail = !settings.showTrail;
      tel.setTrail(settings.showTrail);
      toast(settings.showTrail ? "TRAIL ON" : "TRAIL OFF", 0.8);
    } else if (devKey("devRecord", code)) {
      toggleRecord();
    } else if (devKey("devReset", code)) {
      goStation(stationIndex);
    } else if (devKey("devCapture", code)) {
      captureRequest = `docs/showcase/lab-${stamp()}.png`;
    }
  };

  const toggleRecord = () => {
    if (!tel.recording) {
      tel.startRecording(`run-${stamp()}`);
      overlay.status = "● RECORDING";
      toast("RECORDING", 1);
    } else {
      const r = tel.stopRecording();
      overlay.status = "";
      if (r) {
        devSave(`docs/telemetry/${r.name}.json`, JSON.stringify(r))
          .then((p) => toast(`SAVED ${p.split("/").pop()}`, 2))
          .catch(() => toast("SAVE FAILED", 2));
      }
    }
  };

  const simTick = (dt: number) => {
    const cmd = look.build(mover, dt);
    let tactical = input.consumePressed("tactical") > 0;
    const head = script[0];
    if (head) {
      if (!head.started) {
        head.started = true;
        if (head.step.tactical) tactical = true;
        if (head.step.yaw !== undefined) look.yaw = head.step.yaw * DEG;
        if (head.step.pitch !== undefined) look.pitch = head.step.pitch * DEG;
        cmd.yaw = look.yaw;
        cmd.pitch = look.pitch;
        Object.assign(cmd, head.step.cmd);
      } else {
        // Edge-triggered inputs only fire on the first tick of a step.
        Object.assign(cmd, head.step.cmd, {
          jump: false,
          crouchPressed: false,
        });
      }
      if (--head.ticks <= 0) {
        script.shift();
        if (!script.length && scriptDone) {
          const done = scriptDone;
          scriptDone = null;
          done();
        }
      }
    }
    // Grapple input: Q fires (or lets go after 0.5 s), crouch or fire drops the rope.
    if (tactical) grapple.activate(eyePos(tmpEye), aimDir(tmpAim));
    if (input.consumePressed("fire") > 0 && grapple.state !== "idle")
      grapple.cancel();
    if (cmd.crouchPressed && grapple.attached) grapple.cancel();
    mover.tick(cmd, dt);
    grapple.tick(dt, handFrom(eyePos(tmpEye), tmpHand));
    for (const e of grapple.events) {
      const s = fmtGrapple(e);
      if (s) overlay.note(mover.t, s);
      if (e.type === "denied")
        toast(
          grapple.charges.lockout > 0 ? "GRAPPLE LOCKED" : "GRAPPLE RECHARGING",
          0.7,
        );
    }
    grapple.events.length = 0;
    rig.onTick(mover);
    overlay.onTick(mover);
    tel.tick(mover, cmd);
    for (const e of mover.events)
      if (e.type === "superglide") toast("SUPERGLIDE", 1.2);
    input.endTick();
    // Fell out of the world.
    if (mover.pos.y < -50) goStation(stationIndex);
  };

  const renderFrame = (alpha: number, frameDt: number) => {
    // Rope roll: lean toward the side the rope pulls.
    const rollTarget = grapple.cameraRoll(look.yaw);
    grappleRoll += (rollTarget - grappleRoll) * (1 - Math.exp(-8 * frameDt));
    rig.abilityRoll = grappleRoll;
    rig.update(mover, look, alpha, frameDt);
    if (freeCam) {
      camera.position.copy(freeCam.pos);
      camera.rotation.set(freeCam.pitch * DEG, freeCam.yaw * DEG, 0, "YXZ");
    }
    camera.updateMatrixWorld();
    // First person: the rope leaves from just under the view. Photo camera: from the body.
    if (freeCam) handFrom(rig.eye, renderHand);
    else camera.localToWorld(renderHand.set(0.2, -0.33, -0.3));
    grappleView.update(grapple, renderHand, camera.position, alpha, frameDt);
    env.follow(freeCam ? freeCam.pos : rig.eye);
    tel.setResolution(renderer.width, renderer.height);
    renderer.render(frameDt);
    if (captureRequest) {
      const path = captureRequest;
      captureRequest = null;
      canvas.toBlob((b) => {
        if (b)
          devSave(path, b)
            .then(() => toast("CAPTURED", 1))
            .catch(() => toast("CAPTURE FAILED", 2));
      }, "image/png");
    }
    updateGrappleHud();
    overlay.frame(frameDt, mover, tel, look, input, HZ);
    speedo.textContent = mover.hSpeed().toFixed(1);
    if (toastTimer > 0) {
      toastTimer -= frameDt;
      if (toastTimer <= 0) toastEl.classList.remove("show");
    }
  };

  const loop = new FixedLoop(
    HZ,
    (dt) => {
      if (paused) {
        input.endTick();
        return;
      }
      simTick(dt);
    },
    renderFrame,
  );
  function updateGrappleHud() {
    const ch = grapple.charges;
    const state =
      grapple.state !== "idle" ? "active" : ch.ready ? "ready" : "cooldown";
    const cd =
      ch.count === 0 && ch.pending < 1000
        ? Math.ceil(ch.pending).toString()
        : "";
    const key = `${state}|${ch.count}|${ch.max}|${cd}`;
    abilityFill.style.setProperty(
      "--p",
      (ch.count > 0 ? 1 : ch.progress).toFixed(3),
    );
    if (key !== hudKey) {
      hudKey = key;
      abilityEl.dataset.state = state;
      abilityCd.textContent = cd;
      abilityPips.innerHTML = Array.from(
        { length: ch.max },
        (_, i) => `<i class="${i < ch.count ? "full" : ""}"></i>`,
      ).join("");
    }
    // In-range ticks around the crosshair while the hook is ready.
    let inRange = false;
    if (grapple.state === "idle" && ch.ready && !freeCam) {
      const hit = grapple.probe(eyePos(tmpEye), aimDir(tmpAim));
      inRange = !!hit && hit.ok;
    }
    rangeEl.classList.toggle("on", inRange);
    const t = grapple.attachedFor();
    overlay.extra = `<div class="row"><span>GRAPPLE</span><b class="${grapple.attached ? "ok" : ""}">${grapple.state.toUpperCase()}</b>${
      grapple.attached
        ? `<span>ROPE</span><b>${grapple.distance.toFixed(1)}</b><em>m</em><span>T</span><b>${t.toFixed(2)}</b><em>s</em>`
        : `<span>CHARGES</span><b>${ch.count}/${ch.max}</b>${ch.count < ch.max && ch.pending < 1000 ? `<em>${ch.pending.toFixed(1)} s</em>` : ""}`
    }<span>MODEL</span><b>${grapple.p.model.toUpperCase()}</b></div>`;
  }

  loop.beforeTicks = () => look.look();
  loop.fpsCap = settings.fpsCap;
  loop.start();
  boot.classList.add("done");
  setTimeout(() => boot.remove(), 600);

  // Automation hooks for playtests and captures from the browser console or test harness.
  (window as any).__driftline = {
    mover,
    grapple,
    look,
    tel,
    renderer,
    env,
    scene,
    stations,
    goStation,
    setView(yawDeg: number, pitchDeg = 0) {
      look.yaw = yawDeg * DEG;
      look.pitch = pitchDeg * DEG;
    },
    teleport(x: number, y: number, z: number, yawDeg = 0, pitchDeg = 0) {
      mover.teleport(new Vector3(x, y, z));
      look.reset(yawDeg * DEG, pitchDeg * DEG);
    },
    /** Run input steps back to back on the simulation clock; resolves when the last ends. */
    sequence(steps: ScriptStep[]): Promise<void> {
      script.length = 0;
      for (const step of steps)
        script.push({
          step,
          ticks: Math.max(1, Math.round(step.seconds * HZ)),
          started: false,
        });
      return new Promise((res) => (scriptDone = res));
    },
    pause(on = true) {
      paused = on;
    },
    /** Step the simulation by `seconds` right now (works while paused), then draw one frame. */
    advance(seconds: number) {
      const n = Math.max(1, Math.round(seconds * HZ));
      for (let i = 0; i < n; i++) simTick(1 / HZ);
      renderFrame(1, 1 / HZ);
    },
    freeCam(x: number | null, y = 0, z = 0, yawDeg = 0, pitchDeg = 0) {
      freeCam =
        x === null
          ? null
          : { pos: new Vector3(x, y, z), yaw: yawDeg, pitch: pitchDeg };
    },
    capture(name: string) {
      captureRequest = `docs/showcase/${name}.png`;
    },
    hideUi(hide = true) {
      hud.style.display = hide ? "none" : "";
      overlay.setVisible(!hide && settings.showDevOverlay);
      if (hide) menu.hide();
    },
    menu,
    toggleRecord,
    setTrail(on: boolean) {
      settings.showTrail = on;
      tel.setTrail(on);
    },
  };
}
