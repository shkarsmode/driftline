import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { devSave, stamp } from '../core/devSave';
import { Input } from '../core/input';
import { FixedLoop } from '../core/loop';
import { DEG } from '../core/math';
import { settings } from '../core/settings';
import { buildLevelPhysics } from '../levels/physicsBuild';
import { movementLab } from '../levels/movementLab';
import { Environment } from '../render/environment';
import { buildLevelMeshes } from '../render/levelMeshes';
import { Renderer } from '../render/renderer';
import { buildZiplineMeshes } from '../render/ziplineMeshes';
import { Mover, type MoveCmd } from '../sim/movement/mover';
import { DEFAULT_MOVE } from '../sim/movement/params';
import { initPhysics, PhysicsWorld } from '../sim/physics';
import { DevOverlay } from '../ui/devOverlay';
import { LabMenu } from '../ui/labMenu';
import { CameraRig } from './cameraRig';
import { PlayerInput } from './playerInput';
import { Telemetry } from './telemetry';

const HZ = 120;

const HINTS: Record<string, string> = {
  Spawn: 'Sprint lane with markers every 10 m',
  'Slope bay top': 'Slide down 10 to 50 degree ramps',
  'Mantle walls': '0.5 to 7 m walls: mantle, climb, limits',
  'Steps and snags': 'Curbs, stairs and debris',
  'Gap jumps': '2 to 8 m gaps',
  'Wall bounce': 'Wall kicks and tap-strafes',
  'Grapple park': 'Towers, a beam to swing under, ziplines',
  'Tower roof': '28 m drop for the hard landing',
};

/** The Movement Lab: the course, the player, the camera and all measuring tools. */
export async function startLab(root: HTMLElement) {
  const boot = document.createElement('div');
  boot.className = 'boot';
  boot.innerHTML = '<div><div class="logo">DRIFTLINE</div><div class="bar"><i></i></div></div>';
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

  const canvas = document.createElement('canvas');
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

  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = `<div class="crosshair"><i class="dot"></i></div>
    <div class="speedo"><b>0.0</b><span>M/S</span></div><div class="toast"></div>`;
  root.appendChild(hud);
  const speedo = hud.querySelector('.speedo b') as HTMLElement;
  const toastEl = hud.querySelector('.toast') as HTMLElement;
  let toastTimer = 0;
  const toast = (text: string, secs = 1.6) => {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    toastTimer = secs;
  };

  const overlay = new DevOverlay(root);
  overlay.setVisible(settings.showDevOverlay);

  const stations = level.stations ?? [{ name: 'Spawn', pos: level.spawn.pos, yaw: level.spawn.yaw }];
  let stationIndex = 0;
  const goStation = (i: number) => {
    stationIndex = (i + stations.length) % stations.length;
    const s = stations[stationIndex];
    mover.teleport(new Vector3(...s.pos));
    look.reset(s.yaw, 0);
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
  };
  input.onLockChange = (locked) => {
    if (locked) menu.hide();
    else menu.show();
  };
  menu.show();
  canvas.addEventListener('click', () => {
    if (!input.locked) input.lock();
  });

  // Scripted input for automated captures and playtests (window.__driftline.sequence).
  interface ScriptStep {
    cmd: Partial<MoveCmd>;
    seconds: number;
    /** Absolute view angles applied when the step starts, in degrees. */
    yaw?: number;
    pitch?: number;
  }
  const script: { step: ScriptStep; ticks: number; started: boolean }[] = [];
  let scriptDone: (() => void) | null = null;
  let paused = false;
  /** Detached photo camera for showcase shots: position and view angles in degrees. */
  let freeCam: { pos: Vector3; yaw: number; pitch: number } | null = null;

  let captureRequest: string | null = null;
  const devKey = (action: string, code: string) => settings.bindings[action]?.includes(code);
  input.onKeyDown = (code, e) => {
    const devActions = ['devOverlay', 'devTrail', 'devRecord', 'devReset', 'devCapture'];
    if (devActions.some((a) => devKey(a, code))) e.preventDefault();
    if (e.repeat) return;
    if (devKey('devOverlay', code)) {
      settings.showDevOverlay = !settings.showDevOverlay;
      overlay.setVisible(settings.showDevOverlay);
    } else if (devKey('devTrail', code)) {
      settings.showTrail = !settings.showTrail;
      tel.setTrail(settings.showTrail);
      toast(settings.showTrail ? 'TRAIL ON' : 'TRAIL OFF', 0.8);
    } else if (devKey('devRecord', code)) {
      toggleRecord();
    } else if (devKey('devReset', code)) {
      goStation(stationIndex);
    } else if (devKey('devCapture', code)) {
      captureRequest = `docs/showcase/lab-${stamp()}.png`;
    }
  };

  const toggleRecord = () => {
    if (!tel.recording) {
      tel.startRecording(`run-${stamp()}`);
      overlay.status = '● RECORDING';
      toast('RECORDING', 1);
    } else {
      const r = tel.stopRecording();
      overlay.status = '';
      if (r) {
        devSave(`docs/telemetry/${r.name}.json`, JSON.stringify(r))
          .then((p) => toast(`SAVED ${p.split('/').pop()}`, 2))
          .catch(() => toast('SAVE FAILED', 2));
      }
    }
  };

  const loop = new FixedLoop(
    HZ,
    (dt) => {
      if (paused) {
        input.endTick();
        return;
      }
      const cmd = look.build(mover, dt);
      const head = script[0];
      if (head) {
        if (!head.started) {
          head.started = true;
          if (head.step.yaw !== undefined) look.yaw = head.step.yaw * DEG;
          if (head.step.pitch !== undefined) look.pitch = head.step.pitch * DEG;
          cmd.yaw = look.yaw;
          cmd.pitch = look.pitch;
          Object.assign(cmd, head.step.cmd);
        } else {
          // Edge-triggered inputs only fire on the first tick of a step.
          Object.assign(cmd, head.step.cmd, { jump: false, crouchPressed: false });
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
      mover.tick(cmd, dt);
      rig.onTick(mover);
      overlay.onTick(mover);
      tel.tick(mover, cmd);
      for (const e of mover.events) if (e.type === 'superglide') toast('SUPERGLIDE', 1.2);
      input.endTick();
      // Fell out of the world.
      if (mover.pos.y < -50) goStation(stationIndex);
    },
    (alpha, frameDt) => {
      rig.update(mover, look, alpha, frameDt);
      if (freeCam) {
        camera.position.copy(freeCam.pos);
        camera.rotation.set(freeCam.pitch * DEG, freeCam.yaw * DEG, 0, 'YXZ');
      }
      env.follow(freeCam ? freeCam.pos : rig.eye);
      tel.setResolution(renderer.width, renderer.height);
      renderer.render(frameDt);
      if (captureRequest) {
        const path = captureRequest;
        captureRequest = null;
        canvas.toBlob((b) => {
          if (b)
            devSave(path, b)
              .then(() => toast('CAPTURED', 1))
              .catch(() => toast('CAPTURE FAILED', 2));
        }, 'image/png');
      }
      overlay.frame(frameDt, mover, tel, look, input, HZ);
      speedo.textContent = mover.hSpeed().toFixed(1);
      if (toastTimer > 0) {
        toastTimer -= frameDt;
        if (toastTimer <= 0) toastEl.classList.remove('show');
      }
    },
  );
  loop.beforeTicks = () => look.look();
  loop.fpsCap = settings.fpsCap;
  loop.start();
  boot.classList.add('done');
  setTimeout(() => boot.remove(), 600);

  // Automation hooks for playtests and captures from the browser console or test harness.
  (window as any).__driftline = {
    mover,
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
      for (const step of steps) script.push({ step, ticks: Math.max(1, Math.round(step.seconds * HZ)), started: false });
      return new Promise((res) => (scriptDone = res));
    },
    pause(on = true) {
      paused = on;
    },
    freeCam(x: number | null, y = 0, z = 0, yawDeg = 0, pitchDeg = 0) {
      freeCam = x === null ? null : { pos: new Vector3(x, y, z), yaw: yawDeg, pitch: pitchDeg };
    },
    capture(name: string) {
      captureRequest = `docs/showcase/${name}.png`;
    },
    hideUi(hide = true) {
      hud.style.display = hide ? 'none' : '';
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
