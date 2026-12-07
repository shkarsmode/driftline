/** Persisted player settings. Values use familiar shooter conventions so muscle memory carries over. */
export interface Settings {
  /** Hipfire sensitivity on the common 0.022 degrees per count scale. */
  sensitivity: number;
  /** Multiplier applied on top of the zoom-ratio scaling while aiming down sights. */
  adsMultiplier: number;
  /** Hold or toggle to aim down sights. */
  adsMode: 'hold' | 'toggle';
  invertY: boolean;
  /** Field of view on the 4:3 horizontal basis most competitive shooters use (70 to 110). */
  fov: number;
  /** Slide and ability FOV changes. */
  fovAbilityScaling: boolean;
  /** Sprint head bob and tilt, 0 to 1. */
  viewShake: number;
  sprintMode: 'hold' | 'toggle' | 'auto';
  crouchMode: 'hold' | 'toggle';
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  quality: 'low' | 'medium' | 'high' | 'ultra';
  renderScale: number;
  shadows: 'off' | 'low' | 'high';
  ambientOcclusion: boolean;
  bloom: boolean;
  fpsCap: number;
  /**
   * Go fullscreen when play starts and lock the keyboard there. In a window the browser keeps
   * Ctrl+W, Ctrl+T and Ctrl+N for itself, so crouching (Ctrl) and pressing forward (W) would
   * close the tab.
   */
  fullscreen: boolean;
  showDevOverlay: boolean;
  showTrail: boolean;
  /** Lab: which grapple pull model runs ('pull' is the shipped one). */
  grappleModel: 'pull' | 'rope';
  /** Lab: two 20 s charges, or one charge with a cooldown scaled by distance travelled. */
  grappleCooldown: 'charges' | 'distance';
  /** Lab: abilities recharge ten times faster. */
  labFastCooldowns: boolean;
  /** Lab: tier of weapons taken from the bench (0 basic .. 3 epic). */
  labWeaponTier: number;
  bindings: Record<string, string[]>;
}

export const DEFAULT_BINDINGS: Record<string, string[]> = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  jump: ['Space'],
  crouch: ['ControlLeft'],
  crouchToggle: ['KeyC'],
  sprint: ['ShiftLeft'],
  tactical: ['KeyQ'],
  ultimate: ['KeyZ'],
  interact: ['KeyE'],
  reload: ['KeyR'],
  fire: ['Mouse0'],
  ads: ['Mouse2'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  holster: ['Digit3'],
  cycleWeapon: [],
  ping: ['Mouse1'],
  inventory: ['Tab'],
  map: ['KeyM'],
  heal: ['KeyH'],
  inspect: ['KeyN'],
  melee: ['KeyV'],
  devOverlay: ['F1'],
  devTrail: ['F2'],
  devRecord: ['F3'],
  devReset: ['F4'],
  devCapture: ['F9'],
};

export const DEFAULT_SETTINGS: Settings = {
  sensitivity: 1.6,
  adsMultiplier: 1.0,
  adsMode: 'hold',
  invertY: false,
  fov: 104,
  fovAbilityScaling: true,
  viewShake: 0.5,
  sprintMode: 'hold',
  crouchMode: 'hold',
  masterVolume: 0.8,
  sfxVolume: 1,
  musicVolume: 0.5,
  quality: 'high',
  renderScale: 1,
  shadows: 'high',
  ambientOcclusion: true,
  bloom: true,
  fpsCap: 0,
  fullscreen: true,
  showDevOverlay: true,
  showTrail: false,
  grappleModel: 'pull',
  grappleCooldown: 'charges',
  labFastCooldowns: true,
  labWeaponTier: 3,
  bindings: DEFAULT_BINDINGS,
};

const KEY = 'driftline.settings.v1';

function load(): Settings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      ...structuredClone(DEFAULT_SETTINGS),
      ...parsed,
      bindings: { ...DEFAULT_BINDINGS, ...(parsed.bindings ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export const settings: Settings = load();
const listeners = new Set<(s: Settings) => void>();

export function saveSettings() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage may be unavailable */
  }
  listeners.forEach((l) => l(settings));
}

export function onSettingsChange(fn: (s: Settings) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Convert a 4:3-basis horizontal FOV to the vertical FOV three.js expects. */
export function verticalFovFrom43(fov43Deg: number): number {
  const h = (fov43Deg * Math.PI) / 180;
  const v = 2 * Math.atan(Math.tan(h / 2) / (4 / 3));
  return (v * 180) / Math.PI;
}
