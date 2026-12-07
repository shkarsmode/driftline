import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GRAPPLE, type GrappleModel } from '../src/sim/abilities/grappleParams';
import { DT, runScenario, SCENARIOS, type GrappleRun, type Scenario, type TrajSample } from './grappleHarness';

/**
 * Trajectory report for the grapple. Runs every lab scenario with both pull models and writes
 * docs/telemetry/grapple/: report.md, an SVG side view and speed plot per scenario, and the
 * per-tick trajectories as CSV. Off by default:
 *
 *   GRAPPLE_REPORT=1 npx vitest run tests/grappleReport.test.ts
 */
const ON = !!process.env.GRAPPLE_REPORT;
const OUT = fileURLToPath(new URL('../docs/telemetry/grapple/', import.meta.url));
const U = 0.0254;

// Reference chart palette: two categorical slots (validated for CVD separation), recessive chrome.
const C = {
  surface: '#ffffff',
  ink: '#191919',
  ink2: '#666666',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  geo: '#efefef',
};
const FONT = "system-ui, -apple-system, 'Segoe UI', sans-serif";
const MODELS: { key: GrappleModel; label: string; color: string }[] = [
  { key: 'pull', label: 'pull (datamined)', color: '#257de0' },
  { key: 'rope', label: 'rope (prototype)', color: '#f47230' },
];

interface Series {
  key: GrappleModel;
  label: string;
  color: string;
  run: GrappleRun;
}

const px = (n: number) => n.toFixed(1);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Rough text width for 11 px system UI text, for label placement. */
const textW = (s: string, size = 11) => s.length * size * 0.56;

function niceStep(range: number, target: number) {
  const raw = range / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function ticks(a: number, b: number, step: number) {
  const out: number[] = [];
  for (let v = Math.ceil(a / step - 1e-9) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

class Svg {
  private parts: string[] = [];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {}
  raw(s: string) {
    this.parts.push(s);
  }
  text(
    x: number,
    y: number,
    s: string,
    o: { size?: number; fill?: string; anchor?: string; weight?: number; rotate?: boolean } = {},
  ) {
    const tr = o.rotate ? ` transform="rotate(-90 ${px(x)} ${px(y)})"` : '';
    this.parts.push(
      `<text x="${px(x)}" y="${px(y)}" font-size="${o.size ?? 11}" fill="${o.fill ?? C.ink2}" text-anchor="${o.anchor ?? 'start'}"${o.weight ? ` font-weight="${o.weight}"` : ''}${tr}>${esc(s)}</text>`,
    );
  }
  line(x1: number, y1: number, x2: number, y2: number, stroke: string, width = 1) {
    this.parts.push(
      `<line x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round"/>`,
    );
  }
  rect(x: number, y: number, w: number, h: number, fill: string, stroke?: string) {
    this.parts.push(
      `<rect x="${px(x)}" y="${px(y)}" width="${px(w)}" height="${px(h)}" fill="${fill}"${stroke ? ` stroke="${stroke}" stroke-width="1"` : ''}/>`,
    );
  }
  path(pts: number[][], stroke: string, width = 2) {
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${px(p[0])} ${px(p[1])}`).join('');
    this.parts.push(
      `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`,
    );
  }
  /** Attach marker: filled dot with a 2 px surface ring. */
  dot(x: number, y: number, fill: string) {
    this.parts.push(`<circle cx="${px(x)}" cy="${px(y)}" r="4.5" fill="${fill}" stroke="${C.surface}" stroke-width="2"/>`);
  }
  /** Release marker: filled diamond with a 2 px surface ring. */
  diamond(x: number, y: number, fill: string) {
    const r = 5.5;
    this.parts.push(
      `<path d="M${px(x)} ${px(y - r)}L${px(x + r)} ${px(y)}L${px(x)} ${px(y + r)}L${px(x - r)} ${px(y)}Z" fill="${fill}" stroke="${C.surface}" stroke-width="2"/>`,
    );
  }
  /** Fire marker: hollow ring in secondary ink. */
  ring(x: number, y: number) {
    this.parts.push(`<circle cx="${px(x)}" cy="${px(y)}" r="3.5" fill="${C.surface}" stroke="${C.ink2}" stroke-width="1.5"/>`);
  }
  toString() {
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" font-family="${FONT}">` +
      `<rect width="${this.w}" height="${this.h}" fill="${C.surface}"/>` +
      this.parts.join('') +
      '</svg>\n'
    );
  }
}

function legend(svg: Svg, x: number, y: number, series: Series[], withFire: boolean) {
  let cx = x;
  for (const se of series) {
    svg.line(cx, y - 4, cx + 16, y - 4, se.color, 2);
    svg.text(cx + 22, y, se.label, { fill: C.ink });
    cx += 22 + textW(se.label) + 18;
  }
  if (withFire) {
    svg.ring(cx + 4, y - 4);
    svg.text(cx + 13, y, 'fire');
    cx += 13 + textW('fire') + 14;
  }
  svg.dot(cx + 4, y - 4, C.ink2);
  svg.text(cx + 13, y, 'attach');
  cx += 13 + textW('attach') + 14;
  svg.diamond(cx + 5, y - 4, C.ink2);
  svg.text(cx + 15, y, 'release');
}

/** The tick sample recorded at the end of the step an event happened in. */
function sampleAfter(run: GrappleRun, eventT: number): TrajSample {
  return run.samples.find((p) => p.t >= eventT + DT - 1e-6) ?? run.samples[run.samples.length - 1];
}

function eventOf(run: GrappleRun, type: 'attach' | 'release') {
  return run.events.find((x) => x.e.type === type) ?? null;
}

/** Direct labels at line ends: kept in the same vertical order as the ends, pushed apart, kept above `maxY`. */
function endLabels(svg: Svg, ends: { x: number; y: number; text: string }[], maxY: number) {
  const items = ends.map((e) => ({ ...e, ly: e.y - 7 })).sort((a, b) => a.ly - b.ly);
  for (let i = 1; i < items.length; i++) items[i].ly = Math.max(items[i].ly, items[i - 1].ly + 14);
  const over = items.length ? items[items.length - 1].ly - maxY : 0;
  if (over > 0) for (const it of items) it.ly -= over;
  for (const e of items) {
    const right = e.x + 8 + textW(e.text) < svg.w - 4;
    svg.text(right ? e.x + 8 : e.x - 8, e.ly, e.text, { fill: C.ink, anchor: right ? 'start' : 'end' });
  }
}

/** Side view (forward distance against height of the feet), equal scale on both axes. */
function sideView(s: Scenario, series: Series[]) {
  const all = series.flatMap((se) => se.run.samples);
  const att = eventOf(series[0].run, 'attach');
  const anchor = att && att.e.type === 'attach' ? att.e.point : null;
  let x0 = Math.min(...all.map((p) => -p.z));
  let x1 = Math.max(...all.map((p) => -p.z));
  let yTop = Math.max(...all.map((p) => p.y), anchor ? anchor.y : 0);
  for (const pr of s.prims) {
    if (pr.kind !== 'box') continue;
    const front = -(pr.center[2] + pr.size[2] / 2);
    x0 = Math.min(x0, front - 1);
    x1 = Math.max(x1, front + 1.5);
    yTop = Math.max(yTop, Math.min(pr.center[1] + pr.size[1] / 2, yTop + 2.5));
  }
  x0 -= 1;
  x1 += 1.5;
  const y0 = -0.6;
  const y1 = yTop + 1.6;
  const scale = Math.min(640 / (x1 - x0), 340 / (y1 - y0));
  const pw = (x1 - x0) * scale;
  const ph = (y1 - y0) * scale;
  const ml = 48;
  const mr = 20;
  const mt = 60;
  const mb = 44;
  const svg = new Svg(Math.round(ml + pw + mr), Math.round(mt + ph + mb));
  const X = (v: number) => ml + (v - x0) * scale;
  const Y = (v: number) => mt + (y1 - v) * scale;

  svg.text(ml, 22, `${s.name}: side view`, { size: 13, fill: C.ink, weight: 600 });
  legend(svg, ml, 46, series, true);

  const step = niceStep(Math.max(x1 - x0, y1 - y0), 9);
  for (const v of ticks(x0, x1, step)) {
    svg.line(X(v), mt, X(v), mt + ph, C.grid);
    svg.text(X(v), mt + ph + 16, `${v}`, { anchor: 'middle' });
  }
  for (const v of ticks(0, y1, step)) {
    svg.line(ml, Y(v), ml + pw, Y(v), C.grid);
    svg.text(ml - 8, Y(v) + 4, `${v}`, { anchor: 'end' });
  }
  svg.raw(`<defs><clipPath id="plot"><rect x="${px(ml)}" y="${px(mt)}" width="${px(pw)}" height="${px(ph)}"/></clipPath></defs>`);
  svg.raw('<g clip-path="url(#plot)">');
  svg.rect(ml, Y(0), pw, Y(y0) - Y(0), C.geo);
  for (const pr of s.prims) {
    if (pr.kind !== 'box') continue;
    const fa = -(pr.center[2] + pr.size[2] / 2);
    const ya = pr.center[1] - pr.size[1] / 2;
    const yb = pr.center[1] + pr.size[1] / 2;
    svg.rect(X(fa), Y(yb), pr.size[2] * scale, (yb - ya) * scale, C.geo, C.axis);
  }
  svg.line(ml, Y(0), ml + pw, Y(0), C.axis);
  for (const se of series)
    svg.path(
      se.run.samples.map((p) => [X(-p.z), Y(p.y)]),
      se.color,
    );
  svg.raw('</g>');

  // Fire point (shared), then per-model attach and release markers.
  const f = sampleAfter(series[0].run, series[0].run.fireT - DT);
  svg.ring(X(-f.z), Y(f.y));
  for (const se of series) {
    const a = eventOf(se.run, 'attach');
    const r = eventOf(se.run, 'release');
    if (a) {
      const p = sampleAfter(se.run, a.t);
      svg.dot(X(-p.z), Y(p.y), se.color);
    }
    if (r) {
      const p = sampleAfter(se.run, r.t);
      svg.diamond(X(-p.z), Y(p.y), se.color);
    }
  }
  if (anchor) {
    const ax = X(-anchor.z);
    const ay = Y(anchor.y);
    svg.line(ax - 5, ay - 5, ax + 5, ay + 5, C.ink, 1.5);
    svg.line(ax - 5, ay + 5, ax + 5, ay - 5, C.ink, 1.5);
    svg.text(ax + 9, ay - 6, 'anchor', { fill: C.ink });
  }
  endLabels(
    svg,
    series.map((se) => {
      const e = se.run.samples[se.run.samples.length - 1];
      return { x: X(-e.z), y: Y(e.y), text: se.key };
    }),
    mt + ph - 4,
  );
  svg.text(ml + pw / 2, mt + ph + 36, 'forward distance from the start, m', { anchor: 'middle' });
  svg.text(14, mt + ph / 2, 'height of the feet, m', { anchor: 'middle', rotate: true });
  return svg.toString();
}

/** Speed against time since the hook was fired, with the pull speed cap as a reference line. */
function speedPlot(s: Scenario, series: Series[]) {
  const t0 = -(s.runUp ?? 0);
  const t1 = s.duration;
  const vmax = Math.max(GRAPPLE.rampMax, ...series.flatMap((se) => se.run.samples.map((p) => p.speed)));
  const v1 = Math.ceil((vmax + 1) / 5) * 5;
  const pw = 640;
  const ph = 210;
  const ml = 48;
  const mr = 44;
  const mt = 60;
  const mb = 44;
  const svg = new Svg(ml + pw + mr, mt + ph + mb);
  const X = (t: number) => ml + ((t - t0) / (t1 - t0)) * pw;
  const Y = (v: number) => mt + (1 - v / v1) * ph;

  svg.text(ml, 22, `${s.name}: speed over time`, { size: 13, fill: C.ink, weight: 600 });
  legend(svg, ml, 46, series, false);
  for (const v of ticks(0, v1, 5)) {
    svg.line(ml, Y(v), ml + pw, Y(v), v === 0 ? C.axis : C.grid);
    svg.text(ml - 8, Y(v) + 4, `${v}`, { anchor: 'end' });
  }
  const ts = niceStep(t1 - t0, 10);
  for (const t of ticks(t0, t1, ts)) {
    svg.line(X(t), mt + ph, X(t), mt + ph + 4, C.axis);
    svg.text(X(t), mt + ph + 16, t.toFixed(1), { anchor: 'middle' });
  }
  if (t0 < 0) {
    svg.line(X(0), mt, X(0), mt + ph, C.axis);
    svg.text(X(0) + 5, mt + 12, 'fire');
  }
  svg.line(ml, Y(GRAPPLE.rampMax), ml + pw, Y(GRAPPLE.rampMax), C.ink2);
  svg.text(ml + pw, Y(GRAPPLE.rampMax) - 5, 'pull speed cap, 800 u/s', { anchor: 'end' });
  for (const se of series)
    svg.path(
      se.run.samples.map((p) => [X(p.t - se.run.fireT), Y(p.speed)]),
      se.color,
    );
  for (const se of series) {
    const a = eventOf(se.run, 'attach');
    const r = eventOf(se.run, 'release');
    if (a) {
      const p = sampleAfter(se.run, a.t);
      svg.dot(X(p.t - se.run.fireT), Y(p.speed), se.color);
    }
    if (r) {
      const p = sampleAfter(se.run, r.t);
      svg.diamond(X(p.t - se.run.fireT), Y(p.speed), se.color);
    }
  }
  endLabels(
    svg,
    series.map((se) => {
      const e = se.run.samples[se.run.samples.length - 1];
      return { x: X(e.t - se.run.fireT), y: Y(e.speed), text: se.key };
    }),
    mt + ph - 4,
  );
  svg.text(ml + pw / 2, mt + ph + 36, 'seconds since the hook was fired', { anchor: 'middle' });
  svg.text(14, mt + ph / 2, 'speed, m/s', { anchor: 'middle', rotate: true });
  return svg.toString();
}

function csv(run: GrappleRun) {
  const head = 't,x,y,z,speed,hspeed,move_state,hook_state';
  const rows = run.samples.map((p) =>
    [
      (p.t - run.fireT).toFixed(4),
      p.x.toFixed(4),
      p.y.toFixed(4),
      p.z.toFixed(4),
      p.speed.toFixed(4),
      p.hs.toFixed(4),
      p.state,
      p.hook,
    ].join(','),
  );
  return [head, ...rows].join('\n') + '\n';
}

const ms = (v: number) => `${v.toFixed(2)} (${Math.round(v / U)} u/s)`;

function paramTable() {
  const p = GRAPPLE;
  const rows: [string, string][] = [
    ['Hook speed / range', `${ms(p.hookSpeed)} / ${p.maxLength.toFixed(2)} m (${Math.round(p.maxLength / U)} u)`],
    [
      'Attach',
      `keeps ${p.keepHorizontalFrac * 100}% horizontal, ${p.keepVerticalFrac * 100}% vertical; +${Math.round(p.attachImpulse / U)} u/s toward the anchor, +${Math.round(p.attachVerticalBoost / U)} u/s up`,
    ],
    [
      'Pull',
      `after ${p.pullDelay} s: ${Math.round(p.accel / U)} u/s² toward the anchor, speed limit ramps ${Math.round(p.rampMin / U)} to ${Math.round(p.rampMax / U)} u/s over ${p.rampTime} s`,
    ],
    ['Side drag', `${Math.round(p.decel / U)} u/s² on velocity that does not point at the anchor`],
    ['Gravity while pulled', `${p.gravityFracMax * 100}% when pulled level, ${p.gravityFracMin * 100}% when pulled straight up`],
    ['Air control', `${Math.round(p.airAccel / U)} u/s² up to ${Math.round(p.airSpeedMax / U)} u/s`],
    [
      'Release',
      `arrive within ${Math.round(p.detachLengthMin / U)} to ${Math.round(p.detachLengthMax / U)} u (+${Math.round(p.impactVerticalBoost / U)} u/s up); swing past ${p.swingReleaseAngleDeg}°; away faster than ${Math.round(p.awaySpeed / U)} u/s; slower than ${Math.round(p.lowSpeed / U)} u/s for ${p.lowSpeedAirTime}/${p.lowSpeedWallTime}/${p.lowSpeedGroundTime} s (air/wall/ground); ${p.maxDuration} s timeout`,
    ],
    [
      'Jump',
      `keeps the rope; within ${p.groundJumpWindow} s of a bite on the ground a full jump, later one hop of +${Math.round(p.jumpVerticalBoost / U)} u/s up`,
    ],
    [
      'Speed loss on release',
      `arrive and away: minus ${Math.round(p.detachSpeedLoss / U)} u/s, never below ${Math.round(p.detachSpeedLossMin / U)} u/s; letting go by hand keeps it all`,
    ],
  ];
  return ['| Parameter | Value |', '| --- | --- |', ...rows.map(([a, b]) => `| ${a} | ${b} |`)].join('\n');
}

describe.skipIf(!ON)('grapple trajectory report', () => {
  it('writes docs/telemetry/grapple', async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const table: string[] = [
      '| Scenario | Model | Attach, s | Pull, s | Release | Speed at release, m/s | Peak, m/s | End state | End height, m |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ];
    const sections: string[] = [];
    for (const s of SCENARIOS) {
      const series: Series[] = [];
      for (const m of MODELS) series.push({ ...m, run: await runScenario(s, { model: m.key }) });
      fs.writeFileSync(`${OUT}${s.name}-side.svg`, sideView(s, series));
      fs.writeFileSync(`${OUT}${s.name}-speed.svg`, speedPlot(s, series));
      for (const se of series) {
        fs.writeFileSync(`${OUT}${s.name}-${se.key}.csv`, csv(se.run));
        const r = se.run;
        const end = r.samples[r.samples.length - 1];
        const pull = r.attachT !== null && r.releaseT !== null ? (r.releaseT - r.attachT).toFixed(2) : 'n/a';
        table.push(
          `| ${s.name} | ${se.key} | ${r.attachT?.toFixed(3) ?? 'miss'} | ${pull} | ${r.releaseReason ?? 'none'} | ${r.releaseReason ? r.releaseSpeed.toFixed(2) : 'n/a'} | ${r.peakSpeed.toFixed(2)} | ${end.state} | ${end.y.toFixed(2)} |`,
        );
      }
      sections.push(
        [
          `### ${s.name}`,
          '',
          s.about,
          '',
          `![${s.name} side view](${s.name}-side.svg)`,
          '',
          `![${s.name} speed over time](${s.name}-speed.svg)`,
          '',
          `Per-tick data: [pull](${s.name}-pull.csv), [rope](${s.name}-rope.csv).`,
        ].join('\n'),
      );
    }
    const md = [
      '# Grapple trajectories',
      '',
      'Generated by `GRAPPLE_REPORT=1 npx vitest run tests/grappleReport.test.ts`. Every scenario runs',
      "the real mover and grapple code at the game's fixed 120 Hz step (gravity 19.05 m/s², the",
      "reference game's 750 u/s²), with the hook fired from eye height. 1 u = 1 inch = 0.0254 m.",
      '',
      'Two pull models are compared:',
      '',
      '- **pull (datamined)** is the shipped model: a speed-limited pull toward a point just above the',
      '  anchor, side drag and reduced gravity, with the release rules of the reference game.',
      '- **rope (prototype)** is a reeling pendulum: full gravity, the rope only stops outward motion',
      '  and shortens at the same ramped speed. It is kept for comparison in the lab.',
      '',
      'Markers: a hollow ring where the hook was fired, a dot where it attached, a diamond where the',
      'player let go. Side views use the same scale on both axes and plot the feet of the collision',
      'hull, so a path that ends at a roof height is standing on that roof.',
      '',
      '## Results',
      '',
      ...table,
      '',
      '## Scenarios',
      '',
      sections.join('\n\n'),
      '',
      '## Pull model parameters',
      '',
      paramTable(),
      '',
    ].join('\n');
    fs.writeFileSync(`${OUT}report.md`, md);
    expect(fs.existsSync(`${OUT}report.md`)).toBe(true);
  });
});
