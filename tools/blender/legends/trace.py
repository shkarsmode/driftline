"""
TRACE - recon scout, a DRIFTLINE legend.

A lean, athletic 1.88 m ranger in a hard-surface suit of rigid parts: a rounded olive helmet
with a tri-lens sensor (three round green lenses set in a triangle) and two small fins swept
back along its sides, a segmented short vest over a charcoal undersuit, sand webbing, a
utility belt with pouches, light shin guards and slim boots. A wrist scanner with a
fan-shaped emitter rides on the back of the right forearm; a slim array of three antenna
masts stands on a radio module at the top left of the comm pack between the shoulder blades.

Builds everything from nothing (Blender 4.5 LTS, bpy only), in the pipeline of tether.py:
  public/assets/legends/trace.glb             third person: the 20-bone TETHER rig, rigid parts
                                              parented to bones, 12 clips
  public/assets/legends/trace_fp_arms.glb     first-person arms for 2-bone IK
  public/assets/legends/trace_fp_arms.json    segment lengths, grip / support points, names
  docs/showcase/legends/trace-hero.png        3/4 hero shot
  docs/showcase/legends/trace-turnaround.png  front, side, back
  docs/showcase/legends/trace-poses.png       run, slide, ability, zipline_hang
  docs/showcase/legends/trace-fp-arms.png     first-person arms on a stand-in rifle

Run from the repository root (see tools/blender/legends/README.md):
  blender -b --factory-startup -P tools/blender/legends/trace.py -- [options]

The skeleton is TETHER's (same bone names, hierarchy, joint positions and bone axes), so the
first-person arms come out in exactly TETHER's default camera-space layout and the clips
share their contact points (zipline grip, foot pivots). TRACE is shorter only because the
helmet is: its crown tops out at 1.888 m.
"""

import argparse
import json
import math
import os
import sys
import time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = os.path.abspath(os.path.join(HERE, '..'))
if TOOLS not in sys.path:
    sys.path.insert(0, TOOLS)

import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Matrix, Quaternion, Vector  # noqa: E402

import legend_common as L  # noqa: E402
from legend_common import (box, boolean, fillet, fillet_path, loft, prism,  # noqa: E402
                           rot, xform)

ID = 'trace'
REPO = L.REPO

# --------------------------------------------------------------------------------------
# Palette (sRGB hex, converted to linear in the materials)
# --------------------------------------------------------------------------------------

SHELL = 'trace_shell'      # olive armor: helmet, vest segments, pauldrons, guards, pouches
SUIT = 'trace_suit'        # charcoal undersuit, joints, gloves, boots, scanner housing
STRAP = 'trace_strap'      # sand webbing: straps, belt, bands
STEEL = 'trace_steel'      # buckles, hinge pins, antenna masts
LENS = 'trace_lens'        # dark glass: lens bezels, the scanner window
LIGHT = 'trace_light'      # green emissive: the three lenses, the emitter edge, mast tips

MATERIALS = {
    SHELL: dict(hex_color='#5c6537', metallic=0.0, roughness=0.46),
    SUIT: dict(hex_color='#26292b', metallic=0.15, roughness=0.58),
    STRAP: dict(hex_color='#b19e76', metallic=0.0, roughness=0.70),
    STEEL: dict(hex_color='#878c91', metallic=1.0, roughness=0.34),
    LENS: dict(hex_color='#090c0a', metallic=0.0, roughness=0.08),
    LIGHT: dict(hex_color='#9be15d', metallic=0.0, roughness=0.30, emission='#9be15d',
                strength=6.0),
}


def make_materials():
    for name, spec in MATERIALS.items():
        L.make_material(name, **spec)


def purge_orphans():
    """Cutters are created with the armory default material; drop it once unused."""
    for m in list(bpy.data.materials):
        if m.users == 0 and m.name not in MATERIALS:
            bpy.data.materials.remove(m)


# --------------------------------------------------------------------------------------
# Skeleton (Blender space: character faces -Y, left = +X, feet on z=0). The TETHER rig,
# joint for joint, so every legend shares bone frames, first-person layout and contacts.
# --------------------------------------------------------------------------------------

FWD = Vector((0.0, -1.0, 0.0))
UP = Vector((0.0, 0.0, 1.0))

UPPER_ARM = 0.31
FOREARM = 0.32
HAND = 0.19
THIGH = 0.44
SHIN = 0.435
FOOT = 0.20

BONES = ['root', 'hips', 'spine', 'chest', 'neck', 'head',
         'shoulder_L', 'upperarm_L', 'forearm_L', 'hand_L',
         'shoulder_R', 'upperarm_R', 'forearm_R', 'hand_R',
         'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']

SHOULDER_PIVOT = (0.040, 0.005, 1.535)   # shoulder bone head (x mirrored per side)
SHOULDER_JOINT = (0.205, 0.010, 1.525)   # upper arm head
HIP_JOINT = (0.100, 0.000, 0.965)
REST_ABDUCT = 38.0      # A-pose: upper arm 38 degrees out from vertical
REST_SWING = 5.0        # and 5 degrees forward
REST_ELBOW = 15.0
REST_WRIST = 4.0
REST_KNEE = 4.0


def _ortho_z(y, z_hint):
    y = Vector(y).normalized()
    z = Vector(z_hint) - y * Vector(z_hint).dot(y)
    return z.normalized()


def arm_chain(side):
    """Rest frames of upperarm, forearm and hand for side +1 (left) or -1 (right):
    name -> (head, y_axis, z_axis, length). The three share local X (the elbow hinge)."""
    s = side
    S = Vector((SHOULDER_JOINT[0] * s, SHOULDER_JOINT[1], SHOULDER_JOINT[2]))
    ab = math.radians(REST_ABDUCT)
    sw = math.radians(REST_SWING)
    d = Vector((s * math.sin(ab) * math.cos(sw), -math.sin(sw), -math.cos(ab) * math.cos(sw)))
    d.normalize()
    zu = _ortho_z(d, FWD)
    xu = d.cross(zu)
    yf = Quaternion(xu, math.radians(REST_ELBOW)) @ d
    zf = xu.cross(yf)
    E = S + d * UPPER_ARM
    yh = Quaternion(xu, math.radians(REST_WRIST)) @ yf
    zh = xu.cross(yh)
    Wr = E + yf * FOREARM
    sfx = 'L' if s > 0 else 'R'
    return {
        'upperarm_' + sfx: (S, d, zu, UPPER_ARM),
        'forearm_' + sfx: (E, yf, zf, FOREARM),
        'hand_' + sfx: (Wr, yh, zh, HAND),
    }


def leg_chain(side):
    s = side
    H = Vector((HIP_JOINT[0] * s, HIP_JOINT[1], HIP_JOINT[2]))
    K = Vector((0.104 * s, -0.004, 0.525))
    yt = (K - H).normalized()
    zt = _ortho_z(yt, FWD)
    xt = yt.cross(zt)
    ys = Quaternion(xt, math.radians(-REST_KNEE)) @ yt
    zs = xt.cross(ys)
    A = H + yt * THIGH + ys * SHIN
    toe = Vector((math.sin(math.radians(4.0)) * s * 0.19, -0.19, -0.052))
    yfo = toe.normalized()
    zfo = _ortho_z(yfo, UP)
    sfx = 'L' if s > 0 else 'R'
    return {
        'thigh_' + sfx: (H, yt, zt, THIGH),
        'shin_' + sfx: (H + yt * THIGH, ys, zs, SHIN),
        'foot_' + sfx: (A, yfo, zfo, FOOT),
    }


def skeleton():
    """Bone list for L.build_armature (head, tail, roll from a z axis)."""
    out = []

    def add(name, parent, head, y, z, length):
        head = Vector(head)
        out.append(dict(name=name, parent=parent, head=tuple(head),
                        tail=tuple(head + Vector(y).normalized() * length), z=tuple(z)))

    def seg(name, parent, a, b, z=FWD):
        a, b = Vector(a), Vector(b)
        add(name, parent, a, b - a, _ortho_z(b - a, z), (b - a).length)

    seg('root', None, (0, 0, 0), (0, 0, 0.18))
    seg('hips', 'root', (0, 0, 0.990), (0, 0, 1.100))
    seg('spine', 'hips', (0, 0, 1.100), (0, 0.006, 1.290))
    seg('chest', 'spine', (0, 0.006, 1.290), (0, 0.0, 1.575))
    seg('neck', 'chest', (0, 0.0, 1.575), (0, -0.012, 1.672))
    seg('head', 'neck', (0, -0.012, 1.672), (0, -0.012, 1.860))
    for s, sfx in ((1, 'L'), (-1, 'R')):
        px, py, pz = SHOULDER_PIVOT
        seg('shoulder_' + sfx, 'chest', (px * s, py, pz), (0.190 * s, py, pz))
        chain = arm_chain(s)
        parent = 'shoulder_' + sfx
        for name in ('upperarm_', 'forearm_', 'hand_'):
            n = name + sfx
            head, y, z, length = chain[n]
            add(n, parent, head, y, z, length)
            parent = n
    for s, sfx in ((1, 'L'), (-1, 'R')):
        chain = leg_chain(s)
        parent = 'hips'
        for name in ('thigh_', 'shin_', 'foot_'):
            n = name + sfx
            head, y, z, length = chain[n]
            add(n, parent, head, y, z, length)
            parent = n
    order = {n: i for i, n in enumerate(BONES)}
    out.sort(key=lambda b: order[b['name']])
    return out


# --------------------------------------------------------------------------------------
# Geometry helpers
# --------------------------------------------------------------------------------------

class Q:
    """Detail level: third person (TP) or first person (FP)."""
    fp = False


def nseg(n):
    """Round segment count for the current detail level: the numbers written in the part
    builders are nominal; third person uses 0.8x of them, first person 1.5x."""
    f = 1.5 if Q.fp else 0.8
    return max(6, int(round(n * f / 2.0)) * 2)


def cyl(r, a0, a1, segs, **kw):
    return L.cyl(r, a0, a1, nseg(segs), **kw)


def tube(r_out, r_in, a0, a1, segs, **kw):
    return L.tube(r_out, r_in, a0, a1, nseg(segs), **kw)


def revolve(prof, segs, **kw):
    return L.revolve(prof, nseg(segs), **kw)


def se(a, b, e, t):
    c, s_ = math.cos(t), math.sin(t)
    return (a * math.copysign(abs(c) ** (2.0 / e), c), b * math.copysign(abs(s_) ** (2.0 / e), s_))


def se_ring(a, b, e, n, t0=0.0, t1=None):
    if t1 is None:
        return [se(a, b, e, t0 + 2.0 * math.pi * i / n) for i in range(n)]
    return [se(a, b, e, t0 + (t1 - t0) * i / (n - 1)) for i in range(n)]


def _ring(axis, w, cu, cv, pts):
    if axis == 'Z':
        return [Vector((cu + u, cv + v, w)) for u, v in pts]
    if axis == 'Y':
        return [Vector((cu + u, w, cv + v)) for u, v in pts]
    return [Vector((w, cu + u, cv + v)) for u, v in pts]


def loft_se(stations, n, axis='Z', grow=0.0, cap0=True, cap1=True, **kw):
    """Loft through superellipse sections. stations: (w, a, b, e, cu, cv); for axis Z the
    section is (x, y), for Y it is (x, z), for X it is (y, z)."""
    rings = []
    n = nseg(n)
    for w, a, b, e, cu, cv in stations:
        rings.append(_ring(axis, w, cu, cv, se_ring(a + grow, b + grow, e, n)))
    return loft(rings, cap0=cap0, cap1=cap1, **kw)


def cshell(stations, n, t0, t1, thick, axis='Y', grow=0.0, **kw):
    """Partial superellipse shell (C-section between angles t0 and t1) lofted along an
    axis; stations as in loft_se. Angle 0 is +u, pi/2 is +v of the section."""
    rings = []
    n = nseg(n)
    for w, a, b, e, cu, cv in stations:
        outer = se_ring(a + grow, b + grow, e, n, t0, t1)
        inner = se_ring(max(a + grow - thick, 1e-3), max(b + grow - thick, 1e-3), e, n, t0, t1)
        rings.append(_ring(axis, w, cu, cv, outer + inner[::-1]))
    return loft(rings, **kw)


def band(stations, n, thick, axis='Y', grow=0.0, **kw):
    """Closed ring (a full turn) with a wall of the given thickness through superellipse
    stations: belts, straps and cuffs around a body or a limb."""
    n = nseg(n)
    outer, inner = [], []
    for w, a, b, e, cu, cv in stations:
        outer.append(_ring(axis, w, cu, cv, se_ring(a + grow, b + grow, e, n)))
        inner.append(_ring(axis, w, cu, cv, se_ring(a + grow - thick, b + grow - thick, e, n)))
    return loft(outer + inner[::-1], closed=True, **kw)


def station_at(st, w, grow=0.0):
    """Interpolated superellipse section (a, b, e, cu, cv) at w of a station list."""
    if w <= st[0][0]:
        i, t = 0, 0.0
    elif w >= st[-1][0]:
        i, t = len(st) - 2, 1.0
    else:
        i = max(k for k in range(len(st) - 1) if st[k][0] <= w)
        t = (w - st[i][0]) / (st[i + 1][0] - st[i][0])
    a0, a1 = st[i], st[i + 1]
    return tuple(L.lerp(a0[k], a1[k], t) + (grow if k in (1, 2) else 0.0) for k in range(1, 6))


def sub_stations(st, ws, grow=0.0, da=0.0, db=0.0):
    """Stations of st resampled at the heights ws, grown (and widened by da, db)."""
    out = []
    for w in ws:
        a, b, e, cu, cv = station_at(st, w, grow)
        out.append((w, a + da, b + db, e, cu, cv))
    return out


def surface_point(st, w, t, grow=0.0):
    """Point on a superellipse loft (axis Z) at height w and section angle t."""
    a, b, e, cu, cv = station_at(st, w, grow)
    u, v = se(a, b, e, t)
    return Vector((cu + u, cv + v, w))


def sphere(c, r, segs=16, rings=10, axis='Z', **kw):
    rings = max(4, nseg(rings * 2) // 2)
    prof = [(r * math.sin(math.pi * i / rings), -r * math.cos(math.pi * i / rings))
            for i in range(rings + 1)]
    kw.setdefault('bw', 0.0)
    return revolve(prof, segs, axis=axis, c=c, **kw)


def obox(c, size, R=None, **kw):
    """Box of size (sx, sy, sz) rotated by the 3x3 R and centered at c."""
    o = box((0.0, 0.0, 0.0), size, **kw)
    M = Matrix.Translation(Vector(c))
    if R is not None:
        M = M @ R.to_4x4()
    return xform(o, M)


def aim_y(d):
    """4x4 rotation taking +Y to direction d."""
    q = Vector((0, 1, 0)).rotation_difference(Vector(d).normalized())
    return q.to_matrix().to_4x4()


def aim_z(d):
    q = Vector((0, 0, 1)).rotation_difference(Vector(d).normalized())
    return q.to_matrix().to_4x4()


def frame_y(origin, y, z_hint):
    """4x4 frame at origin with +Y along y and +Z toward z_hint."""
    y = Vector(y).normalized()
    z = Vector(z_hint) - y * Vector(z_hint).dot(y)
    z.normalize()
    return Matrix.Translation(Vector(origin)) @ L.basis(y.cross(z), y, z).to_4x4()


def torus(c, axis, R, r, segs=24, rsegs=8, **kw):
    prof = [(R + r * math.cos(2 * math.pi * i / rsegs), r * math.sin(2 * math.pi * i / rsegs))
            for i in range(rsegs)]
    kw.setdefault('bw', 0.0)
    return revolve(prof, segs, axis=axis, c=c, closed=True, **kw)


def flat_strap(points, width, thick, out, rad=0.02, n=3, **kw):
    """Webbing strap (flat rectangular section) along a polyline; out(p) (or a vector) is
    the outward direction the strap's face looks along."""
    pts = fillet_path([Vector(p) for p in points], rad, n=n)
    rings = []
    hw, ht = width * 0.5, thick * 0.5
    for i, p in enumerate(pts):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == len(pts) - 1:
            t = pts[-1] - pts[-2]
        else:
            t = (pts[i + 1] - pts[i]).normalized() + (pts[i] - pts[i - 1]).normalized()
        t.normalize()
        o = Vector(out(p)) if callable(out) else Vector(out)
        nrm = (o - t * o.dot(t)).normalized()
        s = t.cross(nrm).normalized()
        rings.append([p - s * hw - nrm * ht, p + s * hw - nrm * ht, p + s * hw + nrm * ht,
                      p - s * hw + nrm * ht])
    kw.setdefault('mat', STRAP)
    kw.setdefault('ba', 50.0)
    return loft(rings, **kw)


def sector(cu, cv, r, a0, a1, n, r_in=0.0):
    """Fan outline: apex (or an inner arc of radius r_in) and an arc from a0 to a1."""
    outer = [(cu + r * math.cos(a0 + (a1 - a0) * i / n), cv + r * math.sin(a0 + (a1 - a0) * i / n))
             for i in range(n + 1)]
    if r_in <= 0.0:
        return [(cu, cv)] + outer
    inner = [(cu + r_in * math.cos(a0 + (a1 - a0) * i / n), cv + r_in * math.sin(a0 + (a1 - a0) * i / n))
             for i in range(n, -1, -1)]
    return outer + inner


def mirror_all(parts):
    for o in parts:
        L.mirrored(o)
    return parts


def surf_y(st, z, x, side=-1.0, grow=0.0):
    """y of a superellipse loft (axis Z) at height z and abscissa x, on the front (side -1)
    or the back (side +1)."""
    a, b, e, cu, cv = station_at(st, z, grow)
    r = max(0.0, 1.0 - min(1.0, abs(x - cu) / a) ** e)
    return cv + side * b * r ** (1.0 / e)


def surf_x(st, z, y, side=1.0, grow=0.0):
    """x of a superellipse loft (axis Z) at height z and ordinate y, on the left (side +1)
    or the right (side -1)."""
    a, b, e, cu, cv = station_at(st, z, grow)
    r = max(0.0, 1.0 - min(1.0, abs(y - cv) / b) ** e)
    return cu + side * a * r ** (1.0 / e)


def inside_loft(st, p, grow=0.0):
    if p.z < st[0][0] or p.z > st[-1][0]:
        return False
    a, b, e, cu, cv = station_at(st, p.z, grow)
    return (abs(p.x - cu) / a) ** e + (abs(p.y - cv) / b) ** e <= 1.0


def ray_exit(st, c, d, grow=0.0, smax=0.6):
    """Where the ray c + s d leaves a (star-shaped) superellipse loft grown by grow."""
    c, d = Vector(c), Vector(d).normalized()
    lo, hi = 0.0, smax
    for _ in range(40):
        mid = 0.5 * (lo + hi)
        if inside_loft(st, c + d * mid, grow):
            lo = mid
        else:
            hi = mid
    return c + d * lo


def surface_patch(st, rows, grow, thick, side=-1.0, n=10, **kw):
    """Plate lying on the front (side -1) or the back (+1) of a superellipse loft (axis Z):
    rows [(z, half width)], its outer face grown by grow, its wall thick."""
    rings = []
    for z, w in sorted(rows):
        xs = [-w + 2.0 * w * i / n for i in range(n + 1)]
        outer = [Vector((x, surf_y(st, z, x, side, grow), z)) for x in xs]
        inner = [Vector((x, surf_y(st, z, x, side, grow - thick), z)) for x in xs[::-1]]
        rings.append(outer + inner)
    return loft(rings, **kw)


# --------------------------------------------------------------------------------------
# Head and neck (world space)
# --------------------------------------------------------------------------------------

HEAD_ST = [  # z, half width, half depth, exponent, cx, cy: a rounded helmet
    (1.676, 0.060, 0.072, 2.4, 0.0, 0.010),
    (1.690, 0.078, 0.092, 2.5, 0.0, 0.004),
    (1.712, 0.089, 0.104, 2.6, 0.0, -0.002),
    (1.750, 0.096, 0.112, 2.7, 0.0, -0.006),
    (1.800, 0.097, 0.113, 2.7, 0.0, -0.007),
    (1.838, 0.091, 0.106, 2.6, 0.0, -0.006),
    (1.862, 0.078, 0.092, 2.5, 0.0, -0.004),
    (1.877, 0.058, 0.070, 2.4, 0.0, -0.002),
    (1.885, 0.034, 0.042, 2.3, 0.0, 0.000),
    (1.8885, 0.010, 0.012, 2.2, 0.0, 0.001),
]
HEAD_TOP = HEAD_ST[-1][0]     # overall height of the character
FACE_TOP = 1.818              # lower edge of the brow: the faceplate shows below it
LENSES = [(0.0, 1.794, 0.0150), (0.0265, 1.758, 0.0112), (-0.0265, 1.758, 0.0112)]  # x, z, r
SENSOR_Y = -0.1175            # front face of the sensor housing


def build_head():
    g = 'head'
    shell = loft_se(HEAD_ST, 40, axis='Z', mat=SHELL, group=g, bw=0.004, bs=2, ba=40.0)
    face = fillet([(-0.074, FACE_TOP), (0.074, FACE_TOP), (0.079, 1.748), (0.064, 1.650),
                   (-0.064, 1.650), (-0.079, 1.748)], [0.026, 0.026, 0.02, 0.0, 0.0, 0.02], n=4)
    boolean(shell, prism(face, 0.17, axis='Y', at=-0.115, group=None, mat=SUIT), pre_bevel=True)
    # charcoal faceplate behind the opening, following the helmet 7 mm in
    st = [(z,) + station_at(HEAD_ST, z, -0.007) for z in (1.680, 1.700, 1.730, 1.770, 1.800, 1.826)]
    cshell(st, 28, math.pi + 0.42, 2 * math.pi - 0.42, 0.012, axis='Z', mat=SUIT, group=g,
           bw=0.003, bs=1)
    # chin bar, a little proud of the faceplate
    st = [(z,) + station_at(HEAD_ST, z, -0.002) for z in (1.684, 1.698, 1.712)]
    cshell(st, 16, math.pi + 0.85, 2 * math.pi - 0.85, 0.010, axis='Z', mat=SUIT, group=g,
           bw=0.003, bs=1)
    # tri-lens sensor: a raised pod with three round lenses in a triangle, one over two
    hull = L.W.circles_hull([(x, z, r + 0.0075) for x, z, r in LENSES], n=nseg(28))
    prism(hull, 0.024, axis='Y', at=SENSOR_Y + 0.012, mat=LENS, group=g, bw=0.003, bs=1)
    for x, z, r in LENSES:
        tube(r + 0.0042, r - 0.0006, 0.0, 0.0065, 20, axis='Y', c=(x, SENSOR_Y + 0.003, z),
             sign=-1.0, mat=STEEL, group=g, bw=0.0012, bs=1)
        cyl(r, 0.0, 0.0045, 20, axis='Y', c=(x, SENSOR_Y + 0.002, z), sign=-1.0, mat=LIGHT,
            group=g, bw=0.0)
    # ear pods with two small fins swept back along the sides of the helmet
    for sx in (-1.0, 1.0):
        pod = (0.094 * sx, 0.004, 1.784)
        cyl(0.023, 0.0, 0.012, 20, axis='X', c=pod, sign=sx, mat=SUIT, group=g, bw=0.003, bs=1)
        cyl(0.012, 0.0, 0.0155, 14, axis='X', c=pod, sign=sx, mat=STEEL, group=g, bw=0.0015,
            bs=1)
        prof = fillet([(-0.014, 1.799), (0.013, 1.767), (0.078, 1.799), (0.103, 1.826),
                       (0.085, 1.831), (-0.003, 1.814)], [0.007, 0.011, 0.014, 0.003, 0.008, 0.008],
                      n=3)
        fin = prism(prof, 0.006, axis='X', at=0.1065 * sx, mat=SUIT, group=g, bw=0.0022, bs=1)
        xform(fin, rot('Z', 12.0 * sx, (0.100 * sx, 0.004, 1.784)))
    # module on the back of the helmet
    obox((0.0, 0.103, 1.752), (0.070, 0.024, 0.044), R=Matrix.Rotation(math.radians(-8.0), 3, 'X'),
         mat=SUIT, group=g, bw=0.006, bs=2)


def build_neck():
    g = 'neck'
    cyl(0.044, 1.560, 1.700, 18, axis='Z', mat=SUIT, group=g, bw=0.002, bs=1)
    for z in (1.598, 1.628):
        cyl(0.051, z - 0.008, z + 0.008, 20, axis='Z', mat=SUIT, group=g, bw=0.003, bs=1)


# --------------------------------------------------------------------------------------
# Torso: chest with the segmented vest, webbing, comm pack and masts; abdomen; pelvis
# --------------------------------------------------------------------------------------

CHEST_ST = [  # z, a, b, e, cx, cy (charcoal undersuit)
    (1.262, 0.114, 0.082, 2.6, 0.0, 0.008),
    (1.300, 0.128, 0.088, 2.7, 0.0, 0.006),
    (1.380, 0.150, 0.096, 2.8, 0.0, 0.004),
    (1.455, 0.160, 0.100, 2.9, 0.0, 0.004),
    (1.520, 0.155, 0.098, 2.9, 0.0, 0.006),
    (1.562, 0.128, 0.088, 2.7, 0.0, 0.008),
    (1.594, 0.074, 0.062, 2.5, 0.0, 0.008),
]
VEST_BACK = (0.30, math.pi - 0.30)
VEST_SEGS = [(1.452, 1.550, 0.017, 0.013, 0.42),  # z0, z1, grow at the bottom, grow at the top,
             (1.389, 1.446, 0.016, 0.012, 0.27),  # side cut (rad): the top plate leaves room
             (1.326, 1.383, 0.015, 0.011, 0.27)]  # for the arm swinging under the armpit
BACK_SEGS = [(1.426, 1.548, 0.016, 0.012),
             (1.330, 1.420, 0.015, 0.011)]
STRAP_X = 0.098           # shoulder straps
STERNUM_Z = 1.498
# the masts stand in a cluster over the left shoulder blade, where the helmet cannot reach
# them when the head tips back (crouch, crawl)
MASTS = [(0.064, 0.240, 2.0), (0.088, 0.300, 6.0), (0.112, 0.260, 10.0)]  # x, length, splay
MAST_X = 0.088            # mount center
MAST_BACK = 13.0          # the masts sweep back (deg)
MAST_R = 0.0036


def vest_plate(z0, z1, g0, g1, t0, t1, thick=0.011):
    st = []
    for z, gg in ((z0, g0), ((z0 + z1) * 0.5, (g0 + g1) * 0.5), (z1, g1)):
        st.append((z,) + station_at(CHEST_ST, z, gg))
    return cshell(st, 34, t0, t1, thick, axis='Z', mat=SHELL, group='chest', bw=0.004, bs=2,
                  ba=40.0)


def shoulder_strap_path(x):
    """Over the shoulder in the plane at x: down the front plate, over the top of the
    undersuit, down the back plate (on the plates where they are)."""
    c = Vector((x, 0.004, 1.47))
    pts = []
    for i in range(17):
        ph = math.radians(-34.0 + 248.0 * i / 16)
        d = Vector((0.0, -math.cos(ph), math.sin(ph)))
        p = ray_exit(CHEST_ST, c, d, 0.004)
        w = L.smoothstep((p.z - 1.535) / 0.025)          # 0 on the plates, 1 above them
        p = ray_exit(CHEST_ST, c, d, L.lerp(0.0195, 0.0045, w))
        pts.append(p)
    return pts, c


def build_chest():
    g = 'chest'
    loft_se(CHEST_ST, 32, axis='Z', mat=SUIT, group=g, bw=0.004, bs=2, ba=40.0)
    loft_se([(1.572, 0.082, 0.070, 2.4, 0.0, 0.006), (1.603, 0.066, 0.058, 2.4, 0.0, 0.006)], 26,
            axis='Z', mat=SUIT, group=g, bw=0.004, bs=1)        # collar
    for z0, z1, g0, g1, cut in VEST_SEGS:
        vest_plate(z0, z1, g0, g1, math.pi + cut, 2.0 * math.pi - cut)
    for z0, z1, g0, g1 in BACK_SEGS:
        vest_plate(z0, z1, g0, g1, *VEST_BACK)
    # webbing: shoulder straps, sternum strap with a buckle, side straps between the plates
    for sx in (-1.0, 1.0):
        pts, c = shoulder_strap_path(STRAP_X * sx)
        flat_strap(pts, 0.040, 0.006, lambda p, c=c: p - c, rad=0.01, group=g, bw=0.0015, bs=1)
        for z in (1.358, 1.414):
            ts = [-0.30 + 0.66 * i / 10 for i in range(11)]
            pts = [surface_point(CHEST_ST, z, t if sx > 0 else math.pi - t, 0.005) for t in ts]
            flat_strap(pts, 0.030, 0.006, lambda p: Vector((p.x, p.y, 0.0)), rad=0.01, group=g,
                       bw=0.0015, bs=1)
    xs = [STRAP_X * (-1.0 + 2.0 * i / 10) for i in range(11)]
    pts = [Vector((x, surf_y(CHEST_ST, STERNUM_Z, x, -1.0, 0.0195), STERNUM_Z)) for x in xs]
    flat_strap(pts, 0.026, 0.006, lambda p: Vector((p.x * 0.8, -0.12, 0.0)), rad=0.01, group=g,
               bw=0.0015, bs=1)
    yb = surf_y(CHEST_ST, STERNUM_Z, 0.0, -1.0, 0.0195)
    obox((0.0, yb - 0.004, STERNUM_Z), (0.036, 0.008, 0.030), mat=STEEL, group=g, bw=0.002, bs=1)
    obox((0.0, yb - 0.0085, STERNUM_Z), (0.020, 0.003, 0.014), mat=SUIT, group=g, bw=0.001, bs=1)
    # comm pack between the shoulder blades, the mast mount on top of it
    yk = surf_y(CHEST_ST, 1.44, 0.0, 1.0, 0.016)
    pc = Vector((0.0, yk + 0.026, 1.432))
    obox(pc, (0.150, 0.056, 0.196), mat=SUIT, group=g, bw=0.008, bs=2)
    obox(pc + Vector((0.0, 0.0295, 0.004)), (0.128, 0.006, 0.168), mat=SHELL, group=g,
         bw=0.002, bs=1)
    for x in (-0.040, 0.040):
        obox(pc + Vector((x, 0.0335, 0.0)), (0.018, 0.004, 0.202), mat=STRAP, group=g,
             bw=0.0012, bs=1)
    obox(pc + Vector((0.0, 0.034, 0.066)), (0.012, 0.004, 0.006), mat=LIGHT, group=g,
         bw=0.0012, bs=1)
    # radio module on the upper left corner of the pack, the antenna mount on top of it
    rm = pc + Vector((MAST_X, 0.004, 0.072))
    obox(rm, (0.062, 0.046, 0.060), mat=SUIT, group=g, bw=0.006, bs=2)
    obox(rm + Vector((0.0, 0.0235, 0.002)), (0.044, 0.004, 0.034), mat=SHELL, group=g,
         bw=0.0012, bs=1)
    obox(rm + Vector((-0.012, 0.0255, -0.010)), (0.008, 0.002, 0.004), mat=LIGHT, group=g,
         bw=0.0, bs=1)
    mount = rm + Vector((0.0, 0.006, 0.036))
    obox(mount, (0.070, 0.034, 0.014), mat=STEEL, group=g, bw=0.003, bs=1)
    for x, ln, splay in MASTS:
        base = mount + Vector((x - MAST_X, 0.004, 0.008))
        d = Vector((math.tan(math.radians(splay)), math.tan(math.radians(MAST_BACK)), 1.0))
        M = Matrix.Translation(base) @ aim_y(d)
        xform(cyl(0.0085, 0.0, 0.034, 12, axis='Y', mat=SUIT, group=g, bw=0.0015, bs=1), M)
        xform(cyl(MAST_R, 0.0, ln, 8, axis='Y', mat=STEEL, group=g, bw=0.0), M)
        sphere(tuple(M @ Vector((0.0, ln, 0.0))), 0.0058, segs=10, rings=5, mat=LIGHT, group=g)


# the abdomen tapers up into the chest, so the hem of the chest is the only edge that shows
WAIST_ST = [(1.080, 0.108, 0.080, 2.6, 0.0, 0.004), (1.160, 0.112, 0.080, 2.6, 0.0, 0.004),
            (1.230, 0.111, 0.079, 2.6, 0.0, 0.005), (1.300, 0.104, 0.075, 2.6, 0.0, 0.006)]


def build_waist():
    g = 'spine'
    loft_se(WAIST_ST, 30, axis='Z', mat=SUIT, group=g, bw=0.004, bs=2, ba=40.0)
    # flexible ribbed panel over the belly, a small lumbar plate at the back
    for z in (1.124, 1.160, 1.196, 1.232):
        cshell(sub_stations(WAIST_ST, [z - 0.014, z + 0.014], grow=0.005), 24,
               math.pi + 0.55, 2 * math.pi - 0.55, 0.010, axis='Z', mat=SUIT, group=g,
               bw=0.004, bs=1)
    cshell(sub_stations(WAIST_ST, [1.144, 1.192, 1.238], grow=0.008), 20, 0.80, math.pi - 0.80,
           0.010, axis='Z', mat=SHELL, group=g, bw=0.004, bs=2)


PELVIS_ST = [
    (0.880, 0.074, 0.062, 2.4, 0.0, 0.004),
    (0.915, 0.122, 0.084, 2.6, 0.0, 0.0),
    (0.985, 0.142, 0.094, 2.8, 0.0, 0.0),
    (1.050, 0.136, 0.092, 2.8, 0.0, 0.0),
    (1.112, 0.110, 0.080, 2.6, 0.0, 0.004),     # tucks into the abdomen
]
BELT = (1.036, 1.080)
BELT_GROW = 0.011


def pouch(c, out, w, d, h, g):
    """Utility pouch on the belt: body, flap, a webbing strap down its face."""
    out = Vector((out[0], out[1], 0.0)).normalized()
    up = Vector((0.0, 0.0, 1.0))
    R = L.basis(out.cross(up), out, up)
    c = Vector(c)
    obox(c, (w, d, h), R=R, mat=SHELL, group=g, bw=0.006, bs=2)
    obox(c + up * (h * 0.29) + out * 0.0015, (w + 0.004, d + 0.003, h * 0.42), R=R, mat=SHELL,
         group=g, bw=0.003, bs=1)
    obox(c + out * (d * 0.5 + 0.0035) + up * 0.004, (0.016, 0.004, h * 0.86), R=R, mat=STRAP,
         group=g, bw=0.0012, bs=1)


def build_pelvis():
    g = 'hips'
    loft_se(PELVIS_ST, 30, axis='Z', mat=SUIT, group=g, bw=0.004, bs=2, ba=40.0)
    band(sub_stations(PELVIS_ST, BELT, grow=BELT_GROW), 34, 0.013, axis='Z', mat=STRAP, group=g,
         bw=0.003, bs=1)
    zc = sum(BELT) * 0.5
    yf = surf_y(PELVIS_ST, zc, 0.0, -1.0, BELT_GROW)
    obox((0.0, yf - 0.004, zc), (0.054, 0.010, 0.040), mat=STEEL, group=g, bw=0.003, bs=1)
    obox((0.0, yf - 0.0095, zc), (0.030, 0.003, 0.020), mat=SUIT, group=g, bw=0.001, bs=1)
    # a narrow olive flap hanging from under the buckle, kept clear of the thighs when
    # they fold up to the chest
    surface_patch(PELVIS_ST, [(1.046, 0.040), (1.022, 0.036), (1.004, 0.029), (0.992, 0.021),
                              (0.985, 0.012)], 0.008, 0.011, n=10, mat=SHELL, group=g,
                  bw=0.003, bs=1)
    # pouches on the right hip and at the back (the front stays clear for the thighs, the
    # left hip for the fist in the showcase)
    x = surf_x(PELVIS_ST, 1.050, 0.052, -1.0, BELT_GROW)
    pouch((x - 0.016, 0.052, 1.050), (-1.0, 0.0), 0.076, 0.032, 0.074, g)
    for sx in (-1.0, 1.0):
        y = surf_y(PELVIS_ST, 1.046, 0.070 * sx, 1.0, BELT_GROW)
        out = Vector((0.26 * sx, 1.0, 0.0))
        pouch(Vector((0.070 * sx, y, 1.046)) + out.normalized() * 0.016, out, 0.060, 0.032, 0.072, g)


# --------------------------------------------------------------------------------------
# Shoulders: a two-plate pauldron over the shoulder joint on a short yoke (world space;
# built left, the right one mirrored). The shoulder bones only turn about their local Z.
# --------------------------------------------------------------------------------------

PAULDRON_C = (0.205, 0.010, 1.532)


def build_shoulder(side):
    g = 'shoulder_' + ('L' if side > 0 else 'R')
    parts = []
    cx, cy, cz = PAULDRON_C
    cap = [(cy - 0.064, 0.052, 0.046, 2.4, cx, cz), (cy - 0.046, 0.067, 0.061, 2.6, cx, cz),
           (cy + 0.058, 0.067, 0.061, 2.6, cx, cz), (cy + 0.078, 0.052, 0.046, 2.4, cx, cz)]
    parts.append(cshell(cap, 22, 0.50, 1.98, 0.011, axis='Y', mat=SHELL, group=g, bw=0.004,
                        bs=2, ba=40.0))
    lip = [(cy - 0.052, 0.050, 0.044, 2.4, cx, cz), (cy - 0.036, 0.061, 0.056, 2.6, cx, cz),
           (cy + 0.050, 0.061, 0.056, 2.6, cx, cz), (cy + 0.066, 0.050, 0.044, 2.4, cx, cz)]
    parts.append(cshell(lip, 16, -0.42, 0.72, 0.010, axis='Y', mat=SHELL, group=g, bw=0.004,
                        bs=2, ba=40.0))
    parts.append(obox((0.161, 0.008, 1.560), (0.066, 0.070, 0.040),
                      R=Matrix.Rotation(math.radians(18.0), 3, 'Y'), mat=SUIT, group=g,
                      bw=0.008, bs=2))
    parts.append(cyl(0.0075, -0.040, 0.040, 10, axis='Y', c=(cx + 0.010, cy, cz + 0.048),
                     mat=STEEL, group=g, bw=0.0))
    if side < 0:
        mirror_all(parts)
    return parts


# --------------------------------------------------------------------------------------
# Arms (segment frames: +Y along the bone, +Z front, +X lateral for the right arm; built
# right, the left side mirrored)
# --------------------------------------------------------------------------------------

def build_upperarm(g, right):
    parts = []
    parts.append(sphere((0, 0, 0), 0.050, segs=16, rings=8, axis='Y', mat=SUIT, group=g))
    parts.append(loft_se([(0.025, 0.044, 0.046, 2.4, 0.0, 0.0), (0.130, 0.047, 0.049, 2.4, 0.0, 0.0),
                          (0.250, 0.041, 0.044, 2.4, 0.0, 0.0), (0.300, 0.035, 0.038, 2.4, 0.0, 0.0)],
                         18, axis='Y', mat=SUIT, group=g, bw=0.003, bs=2))
    st = [(0.072, 0.051, 0.052, 2.8, 0.0, 0.0), (0.120, 0.055, 0.056, 3.0, 0.0, 0.0),
          (0.196, 0.052, 0.054, 3.0, 0.0, 0.0), (0.228, 0.047, 0.050, 2.8, 0.0, 0.0)]
    parts.append(cshell(st, 16, -1.30, 1.30, 0.010, axis='Y', mat=SHELL, group=g, bw=0.004,
                        bs=2, ba=40.0))
    parts.append(band([(0.236, 0.043, 0.046, 2.4, 0.0, 0.0), (0.254, 0.042, 0.045, 2.4, 0.0, 0.0)],
                      20, 0.008, axis='Y', grow=0.004, mat=STRAP, group=g, bw=0.0015, bs=1))
    parts.append(cyl(0.036, -0.032, 0.032, 20, axis='X', c=(0.0, UPPER_ARM, 0.0), mat=SUIT,
                     group=g, bw=0.003, bs=2))
    if not right:
        mirror_all(parts)
    return parts


# wrist scanner (right forearm frame: +X the back of the forearm, +Y toward the hand). The
# fan-shaped emitter lies on the housing, hinged at its apex, its front tilted off the arm.
SCAN_TP = dict(apex=(0.071, 0.152, 0.0), r=0.100, half=34.0, tilt=10.0, house=(0.051, 0.178, 0.026,
               0.120, 0.058), straps=(0.128, 0.226))
SCAN_FP = dict(apex=(0.064, 0.166, 0.0), r=0.078, half=30.0, tilt=8.0, house=(0.0485, 0.186, 0.020,
               0.104, 0.050), straps=(0.142, 0.232))
# forearm undersuit sections (y, half width, half depth, exponent, cx, cz) and the guard on
# the back of the left forearm (between the angles -FOREARM_GUARD and FOREARM_GUARD)
FOREARM_ST = [(0.010, 0.040, 0.041, 2.5, 0.0, 0.0), (0.090, 0.045, 0.046, 2.5, 0.0, 0.0),
              (0.200, 0.040, 0.041, 2.5, 0.0, 0.0), (0.285, 0.033, 0.034, 2.5, 0.0, 0.0)]
GUARD_ST = [(0.112, 0.048, 0.048, 2.8, 0.0, 0.0), (0.180, 0.046, 0.046, 2.8, 0.0, 0.0),
            (0.258, 0.040, 0.041, 2.8, 0.0, 0.0)]
FOREARM_GUARD = 1.65


def fan_frame(spec):
    """Fan frame in the forearm frame: origin at the apex (the hinge), +Y along the fan's
    center line, +X out of its face. The scan leaves along +Y."""
    return Matrix.Translation(spec['apex']) @ Matrix.Rotation(math.radians(-spec['tilt']), 4, 'Z')


def build_scanner(g, spec):
    parts = []
    hx, hy, hw, hl, hd = spec['house']
    parts.append(obox((hx, hy, 0.0), (hw, hl, hd), mat=SUIT, group=g, bw=0.006, bs=2))
    for y in spec['straps']:     # straps hugging the palm side, their ends under the housing
        parts.append(cshell(sub_stations(FOREARM_ST, [y, y + 0.016]), 20, 0.55, 2 * math.pi - 0.55,
                            0.007, axis='Y', grow=0.0055, mat=STRAP, group=g, bw=0.0012, bs=1))
    # readout window of dark glass in front of the fan hinge, a status light beside it
    parts.append(obox((hx + hw * 0.5, hy - hl * 0.5 + 0.0125, -hd * 0.10), (0.003, 0.016, hd * 0.56),
                      mat=LENS, group=g, bw=0.001, bs=1))
    parts.append(obox((hx + hw * 0.5, hy - hl * 0.5 + 0.012, hd * 0.32), (0.003, 0.010, 0.006),
                      mat=LIGHT, group=g, bw=0.001, bs=1))
    r, h = spec['r'], math.radians(spec['half'])
    fan = [prism(L.W.dedupe(sector(0.0, 0.0, r, -h, h, 14)), 0.006, axis='X', at=0.0, mat=SUIT,
                 group=g, bw=0.0016, bs=1),
           prism(sector(0.0, 0.0, r * 0.74, -h + 0.07, h - 0.07, 10, r_in=0.022), 0.003, axis='X',
                 at=0.0042, mat=SHELL, group=g, bw=0.0008, bs=1),
           prism(sector(0.0, 0.0, r + 0.0012, -h - 0.012, h + 0.012, 16, r_in=r - 0.0085), 0.0086,
                 axis='X', at=0.0, mat=LIGHT, group=g, bw=0.0012, bs=1),
           cyl(0.0075, -0.024, 0.024, 12, axis='Z', mat=STEEL, group=g, bw=0.0012, bs=1),
           obox((-0.0055, 0.016, 0.0), (0.009, 0.040, 0.030), mat=SUIT, group=g, bw=0.002, bs=1)]
    for i in (-1, 1):            # two ribs on the cover, splitting the fan in three
        a = 0.36 * h * i
        rib = obox((0.0, 0.0, 0.0), (0.0034, r * 0.50, 0.004), mat=SUIT, group=g, bw=0.0008, bs=1)
        xform(rib, Matrix.Rotation(a, 4, 'X') @ Matrix.Translation((0.0050, r * 0.47, 0.0)))
        fan.append(rib)
    F = fan_frame(spec)
    for o in fan:
        xform(o, F)
    return parts + fan


def build_forearm(g, right, scan=None):
    parts = []
    # guard over the point of the elbow (-Z); the hinge is the local X axis. Down the forearm
    # it stands a plate's edge proud of the sleeve
    st = ([(-0.040, 0.032, 0.030, 2.4, 0.0, 0.0), (-0.006, 0.046, 0.045, 2.5, 0.0, 0.0)] +
          sub_stations(FOREARM_ST, [0.030, 0.064], grow=0.0065))
    parts.append(cshell(st, 16, -math.pi / 2 - 1.05, -math.pi / 2 + 1.05, 0.010, axis='Y',
                        mat=SHELL, group=g, bw=0.004, bs=2))
    parts.append(loft_se(FOREARM_ST, 18, axis='Y', mat=SUIT, group=g, bw=0.003, bs=2))
    parts.append(tube(0.0375, 0.020, 0.276, 0.302, 22, axis='Y', mat=SUIT, group=g, bw=0.003,
                      bs=1))
    if right:
        parts += build_scanner(g, scan or SCAN_TP)
    else:
        ga = FOREARM_GUARD
        parts.append(cshell(GUARD_ST, 16, -ga, ga, 0.010, axis='Y', mat=SHELL, group=g, bw=0.004,
                            bs=2, ba=40.0))
        for y in (0.132, 0.236):      # straps over the guard, stepping down onto the suit
            ys = [y, y + 0.016]
            parts.append(cshell(sub_stations(GUARD_ST, ys), 16, -ga, ga, 0.007, axis='Y',
                                grow=0.0035, mat=STRAP, group=g, bw=0.0012, bs=1))
            parts.append(cshell(sub_stations(FOREARM_ST, ys), 14, ga, 2 * math.pi - ga, 0.007,
                                axis='Y', grow=0.0035, mat=STRAP, group=g, bw=0.0012, bs=1))
        mirror_all(parts)
    return parts


# --------------------------------------------------------------------------------------
# Hands (frame: +Y toward the fingers, +X back of the hand, +Z thumb side, palm faces -X;
# built as a right hand, the left one is mirrored). TETHER's hand rig, gloved.
# --------------------------------------------------------------------------------------

PALM_T = 0.034          # palm thickness
MCP_Y = 0.096           # knuckle line
FINGERS = [  # name, z, phalanx lengths, width
    ('index', 0.0285, (0.040, 0.026, 0.022), 0.0165),
    ('middle', 0.0095, (0.043, 0.028, 0.023), 0.0170),
    ('ring', -0.0095, (0.041, 0.026, 0.022), 0.0165),
    ('pinky', -0.0280, (0.033, 0.021, 0.019), 0.0150),
]
FINGER_T = 0.0165       # finger thickness (dorsal - palmar)
THUMB_LEN = (0.034, 0.026, 0.022)


def ellipse_poly(c, ax, ay, n=64):
    return [Vector((c[0] + ax * math.cos(2 * math.pi * i / n), c[1] + ay * math.sin(2 * math.pi * i / n)))
            for i in range(n)]


def wrap_chain(p0, lengths, poly, center):
    """Finger joints (2D, hand XY plane) wrapping counterclockwise around a convex polygon:
    each phalanx leaves its joint along the tangent that keeps the shape on its left."""
    pts = [Vector(p0)]
    p = Vector(p0)
    for ln in lengths:
        d0 = (Vector(center) - p).normalized()
        best, best_ang = None, 1e9
        for v in poly:
            w = v - p
            if w.length < 1e-6:
                continue
            ang = math.atan2(d0.x * w.y - d0.y * w.x, d0.dot(w))
            if ang < best_ang:
                best_ang, best = ang, w
        p = p + best.normalized() * ln
        pts.append(p.copy())
    return pts


def chain_from_angles(p0, d0, lengths, bends):
    """2D joints from a start direction and successive bend angles (degrees; positive curls
    toward the palm, counterclockwise for a finger along +Y)."""
    pts = [Vector(p0)]
    ang = math.atan2(d0[1], d0[0])
    p = Vector(p0)
    for ln, b in zip(lengths, bends):
        ang += math.radians(b)
        p = p + Vector((math.cos(ang), math.sin(ang))) * ln
        pts.append(p.copy())
    return pts


def phalanges(g, pts3, width, thick=FINGER_T, first_shell=True):
    """Rounded boxes between joint points with knuckle pins at the joints."""
    parts = []
    n = len(pts3) - 1
    for i in range(n):
        a, b = pts3[i], pts3[i + 1]
        d = b - a
        ln = d.length
        y = d.normalized()
        zw = Vector((0, 0, 1)) - y * y.z
        zw.normalize()
        x = y.cross(zw)
        R = L.basis(x, y, zw)
        last = i == n - 1
        extra = 0.004 if last else 0.002
        c = (a + b) * 0.5 + y * (extra * 0.5)
        w = width * (0.97 ** i)
        t = thick * (0.95 ** i)
        parts.append(obox(c, (t, ln + extra, w), R=R, mat=SUIT, group=g,
                          bw=min(0.0045, t * 0.3) if last else 0.003, bs=2 if Q.fp else 1))
        if i == 0 and first_shell and Q.fp:
            parts.append(obox(c + x * (t * 0.5 + 0.0008), (0.0035, ln * 0.70, w * 0.82), R=R,
                              mat=SHELL, group=g, bw=0.0012, bs=1))
        if i > 0 and Q.fp:
            pin = cyl(t * 0.44, -w * 0.53, w * 0.53, 10, axis='Z', mat=SUIT, group=g, bw=0.0)
            xform(pin, Matrix.Translation(a) @ R.to_4x4())
            parts.append(pin)
    return parts


def build_hand(g, pose):
    """pose: {'fingers': name -> 4 joint points, 'thumb': 4 joint points} (right hand)."""
    parts = []
    parts.append(sphere((0, 0, 0), 0.026, segs=16, rings=8, axis='Y', mat=SUIT, group=g))
    parts.append(box((-0.002, 0.056, -0.001), (PALM_T, 0.080, 0.076), mat=SUIT, group=g,
                     bw=0.008, bs=2))
    prof = fillet([(0.020, -0.034), (0.094, -0.039), (0.096, 0.037), (0.022, 0.032)],
                  [0.01, 0.008, 0.008, 0.01], n=3)
    parts.append(prism(prof, 0.010, axis='X', at=0.0195, mat=SHELL, group=g, bw=0.003, bs=2))
    parts.append(box((0.0255, 0.036, 0.0), (0.003, 0.014, 0.068), mat=STRAP, group=g,
                     bw=0.001, bs=1))
    parts.append(cyl(0.0105, -0.039, 0.037, 12, axis='Z', c=(0.0, MCP_Y, 0.0), mat=SUIT,
                     group=g, bw=0.0015, bs=1))
    for name, z, lengths, width in FINGERS:
        parts += phalanges(g, pose['fingers'][name], width)
    th = pose['thumb']
    parts.append(sphere(tuple(th[0]), 0.0135, segs=12, rings=6, mat=SUIT, group=g))
    parts += phalanges(g, th, 0.018, thick=0.0175)
    return parts


def hand_pose_wrap(center, ax, ay, rake=0.0, thumb='wrap', index_tip=None, index_curl=None):
    """Fingers wrapped around an elliptic grip (half axes ax, ay) whose axis runs along the
    hand's Z axis through center (x, y); rake (degrees) leans the grip so that its top
    (+Z) moves toward +Y. index_tip: (x, y, z) target for the index fingertip pad (a
    trigger), index_curl: explicit (mcp, pip) bend angles for the index finger."""
    fingers = {}
    for name, z, lengths, width in FINGERS:
        cy = center[1] + z * math.tan(math.radians(rake))
        poly = ellipse_poly((center[0], cy), ax + FINGER_T * 0.5, ay + FINGER_T * 0.5)
        if name == 'index' and index_tip is not None:
            pts2 = _index_to(Vector((0.0, MCP_Y)), lengths, Vector(index_tip[:2]))
            zt = index_tip[2]
            pts3 = [Vector((p.x, p.y, z + (zt - z) * min(1.0, i / 2.0))) for i, p in enumerate(pts2)]
        elif name == 'index' and index_curl is not None:
            a1, a2 = index_curl
            pts2 = chain_from_angles(Vector((0.0, MCP_Y)), (0, 1), lengths, (a1, a2, a2 * 0.7))
            pts3 = [Vector((p.x, p.y, z)) for p in pts2]
        else:
            pts2 = wrap_chain((0.0, MCP_Y), lengths, poly, (center[0], cy))
            pts3 = [Vector((p.x, p.y, z)) for p in pts2]
        fingers[name] = pts3
    return dict(fingers=fingers, thumb=_thumb(thumb))


def _index_to(p0, lengths, target):
    """Index joints (2D) whose tip reaches target, DIP bend at 70 percent of the PIP bend."""
    best = None
    for a1 in range(-10, 91, 2):
        for a2 in range(0, 111, 2):
            pts = chain_from_angles(p0, (0, 1), lengths, (a1, a2, a2 * 0.7))
            err = (pts[-1] - target).length
            if best is None or err < best[0]:
                best = (err, pts)
    return best[1]


def _thumb(mode):
    base = Vector((-0.010, 0.028, 0.036))
    if mode == 'wrap':        # over the index finger, closing the fist
        dirs = [Vector((-0.55, 0.75, 0.10)), Vector((-0.80, 0.55, -0.20)), Vector((-0.45, 0.70, -0.55))]
    elif mode == 'along':     # straight along the grip (support hand)
        dirs = [Vector((-0.45, 0.55, 0.70)), Vector((-0.35, 0.45, 0.82)), Vector((-0.20, 0.35, 0.92))]
    elif mode == 'side':      # down the side of a pistol grip
        dirs = [Vector((-0.60, 0.70, 0.38)), Vector((-0.75, 0.45, -0.10)), Vector((-0.55, 0.45, -0.70))]
    else:                     # relaxed
        dirs = [Vector((-0.45, 0.80, 0.30)), Vector((-0.55, 0.80, 0.10)), Vector((-0.50, 0.85, 0.0))]
    pts = [base]
    for d, ln in zip(dirs, THUMB_LEN):
        pts.append(pts[-1] + d.normalized() * ln)
    return pts


# third person: loose fist around a 3 cm bar (it also holds a zipline cable)
TP_GRIP = dict(center=(-0.034, 0.080), ax=0.015, ay=0.015)


# --------------------------------------------------------------------------------------
# Legs (frames: +Y down the bone, +Z front, +X lateral for the right leg)
# --------------------------------------------------------------------------------------

def build_thigh(g, right):
    parts = []
    parts.append(sphere((0, 0, 0), 0.058, segs=16, rings=8, axis='Y', mat=SUIT, group=g))
    parts.append(loft_se([(0.030, 0.056, 0.060, 2.5, 0.0, 0.0), (0.180, 0.062, 0.066, 2.5, 0.0, 0.004),
                          (0.360, 0.050, 0.054, 2.5, 0.0, 0.0), (0.420, 0.045, 0.049, 2.5, 0.0, 0.0)],
                         18, axis='Y', mat=SUIT, group=g, bw=0.003, bs=2))
    st = [(0.120, 0.064, 0.069, 3.0, 0.0, 0.004), (0.200, 0.068, 0.073, 3.0, 0.0, 0.005),
          (0.300, 0.062, 0.066, 3.0, 0.0, 0.003), (0.352, 0.055, 0.059, 2.8, 0.0, 0.0)]
    parts.append(cshell(st, 16, 0.30, 2.50, 0.010, axis='Y', grow=0.004, mat=SHELL, group=g,
                        bw=0.004, bs=2, ba=40.0))
    parts.append(cyl(0.044, -0.034, 0.034, 20, axis='X', c=(0.0, THIGH, 0.0), mat=SUIT,
                     group=g, bw=0.003, bs=2))
    if right:
        # thigh rig: a strap round the thigh and a slim pouch on its outer side
        parts.append(band([(0.150, 0.064, 0.068, 2.8, 0.0, 0.004), (0.172, 0.065, 0.069, 2.8, 0.0, 0.004)],
                          22, 0.008, axis='Y', grow=0.010, mat=STRAP, group=g, bw=0.0015, bs=1))
        parts.append(obox((0.083, 0.212, -0.004), (0.026, 0.086, 0.064), mat=SHELL, group=g,
                          bw=0.005, bs=2))
        parts.append(obox((0.0845, 0.186, -0.004), (0.029, 0.034, 0.067), mat=SHELL, group=g,
                          bw=0.003, bs=1))
        parts.append(obox((0.0975, 0.214, -0.004), (0.003, 0.076, 0.014), mat=STRAP, group=g,
                          bw=0.001, bs=1))
    else:
        mirror_all(parts)
    return parts


def build_shin(g, right):
    parts = []
    for sx in (-1.0, 1.0):
        prof = fillet([(-0.036, -0.036), (0.095, -0.042), (0.095, 0.042), (-0.036, 0.036)],
                      [0.028, 0.012, 0.012, 0.028], n=4)
        parts.append(prism(prof, 0.012, axis='X', at=0.043 * sx, mat=SUIT, group=g, bw=0.003,
                           bs=2))
    parts.append(cyl(0.014, -0.050, 0.050, 12, axis='X', mat=STEEL, group=g, bw=0.0015, bs=1))
    cap = [(-0.052, 0.040, 0.040, 2.6, 0.0, 0.020), (-0.020, 0.050, 0.052, 2.8, 0.0, 0.022),
           (0.040, 0.054, 0.060, 3.0, 0.0, 0.016), (0.096, 0.052, 0.060, 3.0, 0.0, 0.010)]
    parts.append(cshell(cap, 12, 0.42, math.pi - 0.42, 0.014, axis='Y', mat=SHELL, group=g,
                        bw=0.005, bs=1))
    parts.append(loft_se([(0.050, 0.046, 0.052, 2.5, 0.0, -0.010), (0.170, 0.049, 0.058, 2.5, 0.0, -0.016),
                          (0.340, 0.037, 0.042, 2.5, 0.0, -0.004), (0.410, 0.033, 0.037, 2.5, 0.0, 0.0)],
                         18, axis='Y', mat=SUIT, group=g, bw=0.003, bs=2))
    st = [(0.105, 0.054, 0.053, 3.0, 0.0, 0.0), (0.220, 0.054, 0.053, 3.0, 0.0, -0.002),
          (0.330, 0.045, 0.048, 2.8, 0.0, -0.002), (0.372, 0.041, 0.045, 2.8, 0.0, -0.002)]
    parts.append(cshell(st, 14, 0.55, math.pi - 0.55, 0.010, axis='Y', mat=SHELL, group=g,
                        bw=0.004, bs=2, ba=40.0))
    parts.append(band([(0.300, 0.046, 0.050, 2.8, 0.0, -0.002), (0.318, 0.045, 0.049, 2.8, 0.0, -0.002)],
                      20, 0.007, axis='Y', grow=0.003, mat=STRAP, group=g, bw=0.0012, bs=1))
    parts.append(sphere((0.0, SHIN, 0.0), 0.034, segs=14, rings=7, axis='Y', mat=SUIT, group=g))
    if not right:
        mirror_all(parts)
    return parts


FOOT_HEEL = 0.075      # sole reaches this far behind the ankle
FOOT_TOE = 0.205       # and this far in front of it


def build_foot(g, A):
    """Right boot in world space around the ankle A (the left one is mirrored after). The
    sole has TETHER's side profile: its rounded heel and toe edges (radius 22 and 30 mm)
    are the pivots the gait rolls about."""
    parts = []
    ax, ay, az = A
    hy, ty = ay + FOOT_HEEL, ay - FOOT_TOE
    outline = fillet([(ax - 0.039, hy), (ax + 0.037, hy), (ax + 0.046, ay - 0.090),
                      (ax + 0.040, ty + 0.014), (ax - 0.006, ty), (ax - 0.047, ty + 0.022),
                      (ax - 0.049, ay - 0.090)], [0.024, 0.024, 0.04, 0.03, 0.03, 0.03, 0.04], n=3)
    side = fillet([(hy, 0.0), (ty, 0.0), (ty, 0.032), (hy, 0.032)], [0.022, 0.030, 0.0, 0.0], n=6)
    sole = prism(outline, 0.040, axis='Z', at=0.012, mat=SUIT, group=g, bw=0.0)
    boolean(sole, prism(side, 0.2, axis='X', at=ax, group=None, mat=SUIT), op='INTERSECT')
    L.tag(sole, group=g, bw=0.003, bs=1, ba=35.0)
    parts.append(sole)
    # sand midsole stripe
    mid = prism(L.W.offset_poly(outline, 0.0016), 0.009, axis='Z', at=0.0255, mat=STRAP, group=g,
                bw=0.0)
    boolean(mid, prism(L.W.offset_poly(side, 0.0016), 0.2, axis='X', at=ax, group=None, mat=SUIT),
            op='INTERSECT')
    L.tag(mid, group=g, bw=0.0, ba=35.0)
    parts.append(mid)
    up = fillet([(hy - 0.004, 0.024), (ty + 0.010, 0.024), (ty + 0.008, 0.040), (ty + 0.040, 0.064),
                 (ay - 0.072, 0.086), (ay - 0.047, 0.122), (ay + 0.050, 0.124), (hy - 0.006, 0.070)],
                [0.0, 0.0, 0.014, 0.02, 0.03, 0.010, 0.012, 0.02], n=3)
    taper_pts = fillet([(ax - 0.052, hy + 0.01), (ax + 0.050, hy + 0.01), (ax + 0.050, ay - 0.10),
                        (ax + 0.036, ty - 0.01), (ax - 0.026, ty - 0.01), (ax - 0.052, ay - 0.10)],
                       [0.02, 0.02, 0.05, 0.03, 0.03, 0.05], n=3)
    upper = prism(up, 0.080, axis='X', at=ax - 0.001, mat=SUIT, group=g, bw=0.006, bs=2)
    boolean(upper, prism(taper_pts, 0.3, axis='Z', at=0.1, group=None, mat=SUIT), op='INTERSECT')
    L.tag(upper, group=g, bw=0.0, ba=40.0)
    parts.append(upper)
    # olive toe cap and heel counter: the upper grown 2 mm, cut to the front and the back
    for y0, y1, z1 in ((ty - 0.02, ay - 0.112, 0.2), (ay + 0.034, hy + 0.02, 0.086)):
        cap = prism(L.W.offset_poly(up, 0.002), 0.084, axis='X', at=ax - 0.001, mat=SHELL, group=g,
                    bw=0.0)
        boolean(cap, prism(L.W.offset_poly(taper_pts, 0.002), 0.3, axis='Z', at=0.1, group=None,
                           mat=SUIT), op='INTERSECT')
        boolean(cap, box((ax, (y0 + y1) * 0.5, (0.020 + z1) * 0.5), (0.2, abs(y1 - y0), z1 - 0.020),
                         group=None, mat=SUIT), op='INTERSECT')
        L.tag(cap, group=g, bw=0.0, ba=40.0)
        parts.append(cap)
    # ankle strap with a buckle on the outer side
    st = [(0.096, 0.0425, 0.0605, 3.0, ax - 0.001, ay - 0.001),
          (0.110, 0.0425, 0.0605, 3.0, ax - 0.001, ay - 0.001)]
    parts.append(band(st, 26, 0.006, axis='Z', grow=0.003, mat=STRAP, group=g, bw=0.0012, bs=1))
    parts.append(box((ax - 0.0465, ay + 0.004, 0.103), (0.004, 0.020, 0.018), mat=STEEL, group=g,
                     bw=0.0012, bs=1))
    return parts


# --------------------------------------------------------------------------------------
# Third-person assembly
# --------------------------------------------------------------------------------------

class TP:
    arm = None
    rig = None
    meshes = {}
    empties = {}
    frames = {}
    stats = {}


MESH_BONE = {}          # part group -> bone, where they differ (none: one mesh per bone)
TP_MESH_NAMES = {}      # part group -> mesh node name (kept for the checks after re-import)


def part_report(top=45):
    """Debug: triangles per part after the modifier stack (heaviest first)."""
    parts = [o for o in bpy.context.scene.objects if o.type == 'MESH' and 'group' in o]
    rows = []
    for o in parts:
        L.add_stack(o)
    dg = bpy.context.evaluated_depsgraph_get()
    for o in parts:
        oe = o.evaluated_get(dg)
        me = oe.to_mesh()
        me.calc_loop_triangles()
        n = len(me.loop_triangles)
        oe.to_mesh_clear()
        c = sum((Vector(b) for b in o.bound_box), Vector()) / 8.0
        mat = o.data.materials[0].name if o.data.materials else '-'
        rows.append((n, o['group'], mat, int(o.get('bs', 0)), len(o.data.polygons),
                     tuple(round(v, 3) for v in c)))
    for o in parts:
        o.modifiers.clear()
    rows.sort(key=lambda r: -r[0])
    for r in rows[:top]:
        L.log('  part %5d %-12s %-14s bs=%d faces=%d at %s' % r)
    by = {}
    for r in rows:
        by[(r[1], r[3])] = by.get((r[1], r[3]), 0) + r[0]
    L.log('  by group/bs:', sorted(by.items(), key=lambda kv: -kv[1])[:30])


def build_tp(report=False):
    L.reset_scene()
    make_materials()
    Q.fp = False
    arm = L.build_armature(ID, skeleton())
    rig = L.Rig(arm)
    frames = {n: rig.rest[n].copy() for n in BONES}

    build_head()
    build_neck()
    build_chest()
    build_waist()
    build_pelvis()
    for side in (-1, 1):
        build_shoulder(side)
    tp_hand = hand_pose_wrap(TP_GRIP['center'], TP_GRIP['ax'], TP_GRIP['ay'], thumb='wrap')
    for side, sfx in ((-1, 'R'), (1, 'L')):
        right = side < 0
        L.place(build_upperarm('upperarm_' + sfx, right), frames['upperarm_' + sfx])
        L.place(build_forearm('forearm_' + sfx, right), frames['forearm_' + sfx])
        hp = build_hand('hand_' + sfx, tp_hand)
        if not right:
            mirror_all(hp)
        L.place(hp, frames['hand_' + sfx])
        L.place(build_thigh('thigh_' + sfx, right), frames['thigh_' + sfx])
        L.place(build_shin('shin_' + sfx, right), frames['shin_' + sfx])
        A_ = frames['foot_' + sfx].translation
        parts = build_foot('foot_' + sfx, (-abs(A_.x), A_.y, A_.z))
        if not right:
            mirror_all(parts)

    # third person: one bevel segment everywhere (weighted normals keep the edges soft) and
    # no bevel at all on small parts, where it would not show at game distances
    for o in bpy.context.scene.objects:
        if o.type == 'MESH' and 'group' in o:
            o['bs'] = min(int(o.get('bs', 1)), 1)
            if float(o.get('bw', 0.0)) < 0.0021:
                o['bw'] = 0.0
    if report:
        part_report()
    stats = {}
    made = L.bake_groups(ID + '_', frames, stats=stats)
    purge_orphans()
    L.apply_pose(arm, rig.pose())
    for g, obj in made.items():
        L.parent_to_bone(obj, arm, MESH_BONE.get(g, g), frames[g])
    em = L.new_empty(ID + '_emitter', frames['forearm_R'] @ fan_frame(SCAN_TP))
    L.parent_to_bone(em, arm, 'forearm_R')
    TP.arm, TP.rig, TP.meshes = arm, rig, made
    TP_MESH_NAMES.clear()
    TP_MESH_NAMES.update({g: o.name for g, o in made.items()})
    TP.empties = {'emitter': em}
    TP.frames = frames
    TP.stats = stats
    total = sum(L.tri_count(o) for o in made.values())
    pts = np.array([tuple(p) for p in L.eval_points(list(made.values()))])
    L.log('tp bounds min', np.round(pts.min(axis=0), 4), 'max', np.round(pts.max(axis=0), 4))
    L.log('tp triangles', total)
    for g, o in sorted(made.items(), key=lambda kv: -L.tri_count(kv[1])):
        L.log('  %-12s %6d' % (g, L.tri_count(o)))
    return TP


# --------------------------------------------------------------------------------------
# Animation: rest data and pose helpers (Blender space: forward -Y, left +X, up +Z)
# --------------------------------------------------------------------------------------

WALK_SPEED = 1.6        # m/s (brief)
RUN_SPEED = 7.6         # sprint, holstered (src/sim/movement/params.ts)
CROUCH_SPEED = 2.03     # params.ts crouchSpeed
CRAWL_SPEED = 1.12      # knocked crawl
# zipline.ts hangs the hull so that the grip on the line is gripAboveEye + eyeStand = 1.944 m
# above the feet, viewBack = 0.406 m ahead of the hull center and viewRight = 0.152 m to the
# left of it (the hull hangs back and to the right of the line): the same point as TETHER
ZIP_GRIP = Vector((0.152, -0.406, 1.944))
LEG_REACH = (THIGH + SHIN) * 0.985      # knees never lock fully straight

CLIPS = [  # name, duration (s), loops
    ('idle', 2.0, True), ('walk', 1.0, True), ('run', 0.62, True),
    ('crouch_idle', 2.0, True), ('crouch_walk', 0.6, True), ('jump', 0.4, False),
    ('fall', 1.2, True), ('slide', 1.0, True), ('ability', 0.7, False),
    ('zipline_hang', 2.0, True), ('knocked_crawl', 0.7, True), ('showcase', 4.0, True),
]


class A:
    """Rest data the clips are built from (filled by anim_setup)."""
    R = {}          # bone -> rest world rotation (3x3)
    H = {}          # bone -> rest head (world)
    ankle = {}      # side -> rest ankle
    heel = {}       # side -> heel pivot (center of the rounded back edge of the sole)
    toe = {}        # side -> toe pivot (center of the rounded front edge of the sole)
    fist = 0.11     # wrist -> far end of the fist along the hand's +Y
    knee_front = 0.07
    hip_spot = Vector()


def sx(side):
    return 'L' if side > 0 else 'R'


def anim_setup():
    rig = TP.rig
    for n in BONES:
        A.R[n] = rig.rest[n].to_3x3()
        A.H[n] = rig.rest[n].translation.copy()
    for s in (1, -1):
        a = A.H['foot_' + sx(s)].copy()
        A.ankle[s] = a
        A.heel[s] = Vector((a.x, a.y + FOOT_HEEL - 0.022, 0.022))
        A.toe[s] = Vector((a.x, a.y - FOOT_TOE + 0.030, 0.030))
    A.fist = max(v.co.y for v in TP.meshes['hand_R'].data.vertices)
    # how far the knee pad stands in front of the knee hinge (shin frame: +Z is the front)
    A.knee_front = max(v.co.z for v in TP.meshes['shin_R'].data.vertices if v.co.y < 0.12)
    # left side of the belt where a fist can rest (hips bone frame)
    z0 = 1.058
    side = []
    o = TP.meshes['hips']
    for v in o.data.vertices:
        w = o.matrix_world @ v.co
        if abs(w.z - z0) < 0.03 and abs(w.y) < 0.04 and w.x > 0.0:
            side.append(w.x)
    A.hip_spot = rig.rest['hips'].inverted() @ Vector((max(side) + 0.003, 0.0, z0))


def Rw(yaw=0.0, pitch=0.0, roll=0.0):
    """World-axis rotation in degrees: yaw about +Z turns the character to its left, pitch
    about +X leans it forward, roll about +Y leans it to its left."""
    return (Matrix.Rotation(math.radians(yaw), 3, 'Z') @
            Matrix.Rotation(math.radians(pitch), 3, 'X') @
            Matrix.Rotation(math.radians(roll), 3, 'Y'))


def new_pose():
    return TP.rig.pose()


def extras():
    """Animated nodes besides the bones: none (the scanner fan is fixed to the forearm)."""
    return {}


def torso(p, off=(0.0, 0.0, 0.0), hips=(0, 0, 0), spine=(0, 0, 0), chest=(0, 0, 0),
          head=(0, 0, 0), head_world=True, neck=0.45):
    """Pelvis offset (m) and world-axis (yaw, pitch, roll) of hips, spine and chest, each on
    top of its parent's. head: world orientation (a steady gaze) or relative to the chest."""
    p.set_world_loc('hips', A.H['hips'] + Vector(off))
    R = Rw(*hips)
    p.set_world_rot('hips', R @ A.R['hips'])
    R = R @ Rw(*spine)
    p.set_world_rot('spine', R @ A.R['spine'])
    R = R @ Rw(*chest)
    p.set_world_rot('chest', R @ A.R['chest'])
    Rh = Rw(*head) if head_world else R @ Rw(*head)
    Rn = R.to_quaternion().slerp(Rh.to_quaternion(), neck).to_matrix()
    p.set_world_rot('neck', Rn @ A.R['neck'])
    p.set_world_rot('head', Rh @ A.R['head'])
    return R


def shrug(p, side, deg):
    """Raise (deg > 0) or drop a shoulder: the shoulder bones only ever turn about their
    local Z (the forward axis through the pivot near the collar)."""
    p.rot('shoulder_' + sx(side), L.q_axis((0.0, 0.0, 1.0), deg * side))


def limb_dir(flex, abd, side):
    """Unit direction of a limb hanging down, swung forward by flex and out by abd (deg)."""
    a, b = math.radians(abd), math.radians(flex)
    return Vector((side * math.sin(a), -math.cos(a) * math.sin(b), -math.cos(a) * math.cos(b)))


def _front(flex):
    b = math.radians(flex)
    return Vector((0.0, -math.cos(b), math.sin(b)))


def hand_local(p, side, flex=0.0, dev=0.0, twist=0.0):
    """Wrist: flex bends toward the palm, dev toward the thumb side, twist about the hand."""
    p.rot('hand_' + sx(side), L.q_euler(x=dev, y=twist, z=-side * flex))


def arm_fk(p, side, flex=0.0, abd=22.0, twist=0.0, elbow=15.0, wrist=(0.0, 0.0, 0.0)):
    """Upper arm swung forward (flex) and out (abd), turned inward by twist, elbow bent."""
    d = limb_dir(flex, abd, side)
    z = Quaternion(d, math.radians(side * twist)) @ _front(flex)
    p.aim('upperarm_' + sx(side), d, z)
    p.rot('forearm_' + sx(side), L.q_axis((1.0, 0.0, 0.0), elbow - REST_ELBOW))
    hand_local(p, side, *wrist)


def arm_ik(p, side, wrist, pole, hand=None, hand_R=None):
    """Wrist to a world point, elbow toward pole; hand: local (flex, dev, twist) or a world
    rotation hand_R."""
    miss = L.ik_two_bone(p, 'upperarm_' + sx(side), 'forearm_' + sx(side), Vector(wrist),
                         Vector(pole), flex_sign=1.0)
    if hand_R is not None:
        p.set_world_rot('hand_' + sx(side), hand_R)
    else:
        hand_local(p, side, *(hand or (0.0, 0.0, 0.0)))
    return miss


def leg_fk(p, side, flex=0.0, abd=0.0, knee=5.0, ankle=0.0, twist=0.0):
    """Thigh swung forward (flex) and out (abd), knee bent, ankle (> 0 lifts the toes)."""
    d = limb_dir(flex, abd, side)
    z = Quaternion(d, math.radians(side * twist)) @ _front(flex)
    p.aim('thigh_' + sx(side), d, z)
    p.rot('shin_' + sx(side), L.q_axis((1.0, 0.0, 0.0), -(knee - REST_KNEE)))
    p.rot('foot_' + sx(side), L.q_axis((1.0, 0.0, 0.0), ankle))


def leg_ik(p, side, ankle, Rf=None, pole=None):
    """Ankle to a world point (knee toward pole, forward by default); Rf: world rotation of
    the foot relative to its rest orientation."""
    if pole is None:
        pole = Vector((0.12 * side, -1.0, 0.0))
    miss = L.ik_two_bone(p, 'thigh_' + sx(side), 'shin_' + sx(side), Vector(ankle),
                         Vector(pole), flex_sign=-1.0)
    p.set_world_rot('foot_' + sx(side), (Rf if Rf is not None else Matrix.Identity(3))
                    @ A.R['foot_' + sx(side)])
    return miss


def foot_rot(side, pitch=0.0, toe_out=0.0, roll=0.0):
    """Foot rotation: pitch > 0 lifts the toes, toe_out turns the toes outward."""
    return Rw(toe_out * side, -pitch, roll * side)


def planted(side, pitch=0.0, toe_out=0.0, at=None):
    """Ankle position of a foot whose heel (pitch > 0) or toe (pitch < 0) edge rests on the
    ground where the flat foot would be (ankle `at`, rest by default). The rounded edge rolls
    without slipping: its center (at the edge radius above the ground) sits radius * pitch
    behind (heel) or ahead of (toe) where it is on the flat foot."""
    at = A.ankle[side] if at is None else Vector(at)
    Ry = Rw(toe_out * side)
    Rf = foot_rot(side, pitch, toe_out)
    if pitch == 0.0:
        return at, Rf
    piv = A.heel[side] if pitch > 0 else A.toe[side]
    off = piv - A.ankle[side]
    roll = Ry @ Vector((0.0, piv.z * math.radians(pitch), 0.0))
    return at + Ry @ off - Rf @ off + roll, Rf


def periodic_smooth(vals, sig):
    if sig <= 0:
        return vals.copy()
    r = int(math.ceil(3 * sig))
    k = np.arange(-r, r + 1)
    w = np.exp(-0.5 * (k / sig) ** 2)
    w /= w.sum()
    out = np.zeros_like(vals)
    for j, wj in zip(k, w):
        out += wj * np.roll(vals, -j)
    return out


def hermite_chain(keys, s, m0, m1):
    """Cubic Hermite spline through keys [(s_i, value)] for s in [0, 1]; m0 and m1 are the
    derivatives (per unit s) at the ends, the inner tangents are Catmull-Rom."""
    ss = [k[0] for k in keys]
    vs = [np.asarray(k[1], dtype=np.float64) for k in keys]
    n = len(keys)
    ms = []
    for i in range(n):
        if i == 0:
            ms.append(np.asarray(m0, dtype=np.float64))
        elif i == n - 1:
            ms.append(np.asarray(m1, dtype=np.float64))
        else:
            ms.append((vs[i + 1] - vs[i - 1]) / (ss[i + 1] - ss[i - 1]))
    for i in range(n - 1):
        if s <= ss[i + 1] or i == n - 2:
            h = ss[i + 1] - ss[i]
            u = min(1.0, max(0.0, (s - ss[i]) / h))
            return L.hermite(vs[i], vs[i + 1], ms[i] * h, ms[i + 1] * h, u)
    return vs[-1]


def wave(t, T, k=1, phase=0.0):
    """sin of k cycles per clip length T (keeps loops seamless)."""
    return math.sin(2.0 * math.pi * (k * t / T + phase))


class FootCycle:
    """One foot over a locomotion cycle: stance from phase 0 (touchdown) to `duty`, then
    swing. In the stance the contact edge (heel, sole, then toe) moves backward (+Y) at the
    ground speed, so the foot stays planted when the game moves the character at that
    speed; heel strike and push-off roll about the rounded edges of the sole. `lift` (m)
    adds a smooth rise to the start of the swing (over its first `lift_end`), so the toe
    clears the ground right after push-off instead of scuffing forward."""

    def __init__(self, side, T, v, duty, f_td, x, strike, push, flat_at, heel_at, toe_out,
                 swing, offset=0.0, tan=(0.5, 0.5), lift=0.0, lift_end=0.3):
        self.side, self.T, self.v, self.duty = side, T, v, duty
        self.f_td, self.x = f_td, x
        self.strike, self.push = strike, push
        self.flat_at, self.heel_at = flat_at, heel_at
        self.toe_out = toe_out
        self.offset = offset
        self.lift, self.lift_end = lift, lift_end
        e = 1e-4
        a, pa, _ = self._stance(duty)
        b, pb, _ = self._stance(duty - e)
        end0 = np.array([a.x, a.y, a.z, pa])
        d0 = (end0 - np.array([b.x, b.y, b.z, pb])) / e * (1.0 - duty)
        a, pa, _ = self._stance(0.0)
        b, pb, _ = self._stance(e)
        end1 = np.array([a.x, a.y, a.z, pa])
        d1 = (np.array([b.x, b.y, b.z, pb]) - end1) / e * (1.0 - duty)
        self.keys = ([(0.0, end0)] + [(k[0], np.array([x, k[1], k[2], k[3]])) for k in swing]
                     + [(1.0, end1)])
        # the swing leaves and meets the ground moving with it, scaled down so the foot does
        # not overshoot (tan = 1 would match the ground speed exactly)
        self.d0, self.d1 = d0 * tan[0], d1 * tan[1]

    def _stance(self, ph):
        s = self.side
        u = ph / self.duty
        F = Vector((self.x, self.f_td + self.v * self.T * ph, A.ankle[s].z))
        if u < self.flat_at:
            pitch = self.strike * (1.0 - L.smoothstep(u / self.flat_at))
        elif u > self.heel_at:
            k = (u - self.heel_at) / (1.0 - self.heel_at)
            pitch = -self.push * k * k
        else:
            pitch = 0.0
        a, Rf = planted(s, pitch, self.toe_out, at=F)
        return a, pitch, Rf

    def state(self, t):
        ph = (t / self.T - self.offset) % 1.0
        if ph < self.duty:
            a, pitch, Rf = self._stance(ph)
            return a, Rf, True
        s = (ph - self.duty) / (1.0 - self.duty)
        x, y, z, pitch = hermite_chain(self.keys, s, self.d0, self.d1)
        if self.lift and s < self.lift_end:
            u = s / self.lift_end            # bump with zero value and slope at both ends
            z += self.lift * 16.0 * u * u * (1.0 - u) * (1.0 - u)
        return Vector((x, y, z)), foot_rot(self.side, pitch, self.toe_out), False


def gait(T, feet, torso_fn, arms_fn, dz_design, margin=0.008, sigma=0.03, pole=None,
         extra_fn=None, name='gait'):
    """Locomotion clip. torso_fn(ph) -> torso() kwargs with off=(x, y); dz_design(ph) is the
    wanted pelvis drop. Wherever a leg could not reach its foot the pelvis is lowered, then
    the height curve is smoothed (and kept below the reach limit), so no foot ever slips
    because a knee ran out of length."""
    n = 240
    req = np.zeros(n)
    des = np.zeros(n)
    worst = 0.0
    for i in range(n):
        ph = i / n
        p = new_pose()
        kw = dict(torso_fn(ph))
        kw['off'] = (kw['off'][0], kw['off'][1], 0.0)
        torso(p, **kw)
        lim = 1e9
        for s, fc in feet.items():
            a, Rf, c = fc.state(ph * T)
            H = p.unposed('thigh_' + sx(s)).translation
            dxy = math.hypot(a.x - H.x, a.y - H.y)
            worst = max(worst, dxy - LEG_REACH)
            dz = math.sqrt(max(0.0, LEG_REACH ** 2 - dxy ** 2))
            lim = min(lim, a.z + dz - H.z)
        req[i] = lim - margin
        des[i] = dz_design(ph)
    if worst > 0:
        L.log('  %s: a foot is %.3f m out of reach' % (name, worst))
    z = np.minimum(des, req)
    z = periodic_smooth(z, sigma * n)
    z -= max(0.0, float(np.max(z - req)))
    zz = np.append(z, z[0])

    def pose_fn(t):
        ph = (t / T) % 1.0
        p = new_pose()
        kw = dict(torso_fn(ph))
        kw['off'] = (kw['off'][0], kw['off'][1],
                     float(np.interp(ph * n, np.arange(n + 1), zz)))
        torso(p, **kw)
        for s, fc in feet.items():
            a, Rf, c = fc.state(t)
            leg_ik(p, s, a, Rf, pole=pole(s, ph) if pole else None)
        arms_fn(p, ph)
        if extra_fn:
            extra_fn(p, ph)
        return p

    pose_fn.z = z
    pose_fn.des = des
    return pose_fn


def track(keys, t, ease=L.smootherstep):
    """Eased interpolation through [(time, value)] keys; values are numbers or tuples."""
    times = [k[0] for k in keys]
    vals = [np.asarray(k[1], dtype=np.float64) for k in keys]
    r = L.keyframe_track(times, vals, t, ease=ease)
    return r if np.ndim(r) else float(r)


# --------------------------------------------------------------------------------------
# Clips. TRACE moves like TETHER where the contacts matter (the foot cycles, the crouch,
# the zipline grip and the crawl are TETHER's, so speeds and contact points agree), with
# a scout's habits on top: a slight forward lean, a little more bend in the elbows and a
# head that keeps scanning.
# --------------------------------------------------------------------------------------

def idle_arms(p, t, T, k=1.0):
    """Relaxed arms hanging a little away from the hips, breathing with the chest."""
    b = wave(t, T, 1, 0.1)
    for s in (-1, 1):
        w = Vector((0.330 * s, -0.048, 0.944 + 0.006 * b))
        arm_ik(p, s, w, Vector((0.55 * s, 1.0, -0.15)), hand=(8.0, 2.0, 0.0))
        shrug(p, s, 1.2 * b * k)


def clip_idle():
    T = 2.0

    def pose(t):
        p = new_pose()
        sway = wave(t, T)
        br = wave(t, T, 1, 0.15)
        torso(p, off=(0.016 * sway, 0.006, -0.022 + 0.003 * wave(t, T, 2, 0.25)),
              hips=(1.5 * sway, 4.0, -1.8 * sway),
              spine=(-0.8 * sway, 2.0 + 0.6 * br, 1.0 * sway),
              chest=(-0.8 * sway, 1.0 + 1.1 * br, 0.6 * sway),
              # the head sweeps the horizon, a scout's habit
              head=(9.0 * wave(t, T, 1, 0.3), -2.0 + 1.5 * wave(t, T, 1, 0.55), 1.2 * sway))
        for s in (-1, 1):
            a, Rf = planted(s, 0.0, 6.0, at=A.ankle[s] + Vector((0.034 * s, -0.012, 0.0)))
            leg_ik(p, s, a, Rf)
        idle_arms(p, t, T)
        return p
    return pose


def clip_walk():
    T, v, duty = 1.0, WALK_SPEED, 0.60
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.455, x=0.094 * s, strike=14.0, push=30.0,
                            flat_at=0.16, heel_at=0.50, toe_out=5.0,
                            swing=[(0.28, 0.17, 0.205, -14.0), (0.60, -0.18, 0.185, 4.0),
                                   (0.86, -0.43, 0.125, 14.0)], offset=off)

    def tor(ph):
        c = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.30))
        return dict(off=(-0.020 * r, 0.0),
                    hips=(5.0 * c, 5.0, 3.0 * r),
                    spine=(-3.5 * c, 2.0, -1.8 * r),
                    chest=(-4.5 * c, 1.5 + 1.0 * math.cos(4 * math.pi * (ph - 0.1)), -1.2 * r),
                    head=(4.0 * math.sin(2 * math.pi * (ph - 0.2)), -1.0, 0.0))

    def arms(p, ph):
        for s in (-1, 1):
            sw = -math.cos(2 * math.pi * ((ph if s < 0 else ph - 0.5) - 0.05))
            arm_fk(p, s, flex=3.0 + 19.0 * sw, abd=21.0, twist=24.0,
                   elbow=30.0 + 18.0 * max(0.0, sw), wrist=(6.0, 3.0, 0.0))
            shrug(p, s, 1.2 * sw)

    return gait(T, feet, tor, arms, lambda ph: -0.018, name='walk')


def clip_run():
    T, v, duty = 0.62, RUN_SPEED, 0.17
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.27, x=0.070 * s, strike=6.0, push=46.0,
                            flat_at=0.22, heel_at=0.40, toe_out=3.0,
                            swing=[(0.14, 0.40, 0.33, -55.0), (0.32, 0.22, 0.55, -60.0),
                                   (0.55, -0.12, 0.52, -24.0), (0.76, -0.37, 0.33, 0.0),
                                   (0.92, -0.33, 0.16, 6.0)],
                            offset=off, tan=(0.30, 0.35))

    def tor(ph):
        c = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.25))
        return dict(off=(-0.010 * r, -0.035),
                    hips=(8.0 * c, 13.0, 2.0 * r),
                    spine=(-5.5 * c, 4.5, -1.0 * r),
                    chest=(-6.5 * c, 3.0, -0.8 * r),
                    head=(0.0, 10.0, 0.0))

    def arms(p, ph):
        for s in (-1, 1):
            sw = -math.cos(2 * math.pi * ((ph if s < 0 else ph - 0.5) - 0.03))
            back = max(0.0, -sw)          # out a little on the back swing to clear the hip
            arm_fk(p, s, flex=2.0 + 44.0 * sw, abd=18.0 + 10.0 * back, twist=20.0 - 8.0 * back,
                   elbow=86.0 + 10.0 * sw, wrist=(8.0, 4.0, 0.0))
            shrug(p, s, 2.5 * sw)

    return gait(T, feet, tor, arms,
                lambda ph: -0.060 + 0.024 * math.cos(4 * math.pi * (ph - 0.335)), name='run')


# crouch: pelvis drop and lean shared by crouch_idle and crouch_walk (TETHER's, the gaze a
# little lower: a tracker reads the ground ahead)
CROUCH = dict(dz=-0.47, hp=30.0, sp=9.0, cp=6.0, ep=13.0)


def crouch_arms(p, sw=0.0, br=0.0):
    """Ready pose: the scanner arm forward and a little high, the left hand beside it."""
    arm_fk(p, -1, flex=34.0 + 8.0 * sw, abd=23.0, twist=38.0, elbow=82.0 + 5.0 * sw + 2.0 * br,
           wrist=(2.0, 0.0, 0.0))
    arm_fk(p, 1, flex=24.0 - 9.0 * sw, abd=23.0, twist=34.0, elbow=74.0 - 5.0 * sw + 2.0 * br,
           wrist=(10.0, 0.0, 0.0))
    shrug(p, -1, 3.0 + 1.0 * br)
    shrug(p, 1, 3.0 + 1.0 * br)


def clip_crouch_idle():
    T = 2.0
    c = CROUCH

    def pose(t):
        p = new_pose()
        br = wave(t, T, 1, 0.1)
        sway = wave(t, T, 1, 0.35)
        torso(p, off=(0.010 * sway, 0.03, c['dz'] + 0.006 * br),
              hips=(-7.0 + 1.0 * sway, c['hp'], -1.0 * sway),
              spine=(3.5, c['sp'] + 0.8 * br, 0.5 * sway),
              chest=(3.5, c['cp'] + 1.2 * br, 0.0),
              head=(-3.0 + 8.0 * wave(t, T, 1, 0.6), c['ep'] + 1.5 * wave(t, T, 1, 0.8), 0.0))
        aL, RfL = planted(1, 0.0, 12.0, at=(0.160, -0.17, A.ankle[1].z))
        aR, RfR = planted(-1, -32.0, 6.0, at=(-0.150, 0.17, A.ankle[-1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.40, -1.0, 0.0)))
        leg_ik(p, -1, aR, RfR, pole=Vector((-0.30, -1.0, -0.35)))
        crouch_arms(p, 0.0, br)
        return p
    return pose


def clip_crouch_walk():
    # quick short steps: a long stride this low would drop the trailing knee to the floor
    T, v, duty = 0.6, CROUCH_SPEED, 0.52
    c = CROUCH
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.30, x=0.140 * s, strike=10.0, push=24.0,
                            flat_at=0.15, heel_at=0.55, toe_out=8.0,
                            swing=[(0.28, 0.22, 0.160, -12.0), (0.58, -0.04, 0.190, 0.0),
                                   (0.85, -0.25, 0.13, 8.0)], offset=off, tan=(1.0, 0.5),
                            lift=0.03, lift_end=0.25)

    def tor(ph):
        cc = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.3))
        return dict(off=(-0.020 * r, 0.03),
                    hips=(5.0 * cc, c['hp'] + 2.0, 2.5 * r),
                    spine=(-3.5 * cc, c['sp'], -1.5 * r),
                    chest=(-3.0 * cc, c['cp'], -1.0 * r),
                    head=(0.0, c['ep'], 0.0))

    def arms(p, ph):
        crouch_arms(p, -math.cos(2 * math.pi * (ph - 0.05)))

    return gait(T, feet, tor, arms,
                lambda ph: c['dz'] + 0.02 + 0.012 * math.cos(4 * math.pi * (ph - 0.3)),
                pole=lambda s, ph: Vector((0.35 * s, -1.0, 0.0)), name='crouch_walk')


# ----- parametric bodies (FK limbs, or planted feet) for the one-shot and airborne clips ----

BASE = dict(
    px=0.0, py=0.006, pz=-0.022,               # pelvis offset (m)
    hy=0.0, hp=4.0, hr=0.0,                    # hips yaw, pitch, roll (deg, world axes)
    sy=0.0, sp=2.0, sr=0.0,                    # spine
    cy=0.0, cp=1.0, cr=0.0,                    # chest
    ey=0.0, ep=-2.0, er=0.0,                   # head (world)
    rf=5.0, ra=21.0, rt=25.0, re=27.0, rw=6.0, rs=0.0,   # right arm: flex, abd, twist,
    lf=5.0, la=21.0, lt=25.0, le=25.0, lw=6.0, ls=0.0,   # elbow, wrist, shrug; left arm
    Rf=0.0, Ra=2.0, Rk=6.0, Rn=0.0,            # right leg (FK): flex, abd, knee, ankle
    Lf=0.0, La=2.0, Lk=6.0, Ln=0.0,            # left leg
)


def P(**kw):
    d = dict(BASE)
    d.update(kw)
    return d


def keys_at(keys, t, loop=None):
    """Interpolate parameter dicts [(time, dict)] with Catmull-Rom tangents (periodic when
    loop is the clip length and the last key repeats the first), so motion flows through
    the keys instead of stopping at each one."""
    times = [k[0] for k in keys]
    n = len(keys)
    if loop is not None:
        t = t % loop
    if t <= times[0]:
        return dict(keys[0][1])
    if t >= times[-1]:
        return dict(keys[-1][1])
    i = max(j for j in range(n - 1) if times[j] <= t)
    h = times[i + 1] - times[i]
    u = (t - times[i]) / h

    def tangent(j):
        if loop is not None:
            jm, tm = (j - 1, times[j - 1]) if j > 0 else (n - 2, times[n - 2] - loop)
            jp, tp = (j + 1, times[j + 1]) if j < n - 1 else (1, times[1] + loop)
        else:
            if j == 0 or j == n - 1:
                return {k: 0.0 for k in keys[j][1]}
            jm, tm, jp, tp = j - 1, times[j - 1], j + 1, times[j + 1]
        return {k: (keys[jp][1][k] - keys[jm][1][k]) / (tp - tm) for k in keys[j][1]}

    m0, m1 = tangent(i), tangent(i + 1)
    a, b = keys[i][1], keys[i + 1][1]
    return {k: float(L.hermite(a[k], b[k], m0[k] * h, m1[k] * h, u)) for k in a}


def body(Pm, feet=None, knee_pole=None):
    """Pose from a parameter dict. feet: None for FK legs, else {side: (x, y, toe_out,
    pitch)} planted on the ground (IK)."""
    p = new_pose()
    torso(p, off=(Pm['px'], Pm['py'], Pm['pz']), hips=(Pm['hy'], Pm['hp'], Pm['hr']),
          spine=(Pm['sy'], Pm['sp'], Pm['sr']), chest=(Pm['cy'], Pm['cp'], Pm['cr']),
          head=(Pm['ey'], Pm['ep'], Pm['er']))
    for s, k in ((-1, 'r'), (1, 'l')):
        shrug(p, s, Pm[k + 's'])
        arm_fk(p, s, flex=Pm[k + 'f'], abd=Pm[k + 'a'], twist=Pm[k + 't'], elbow=Pm[k + 'e'],
               wrist=(Pm[k + 'w'], 0.0, 0.0))
    if feet is None:
        for s, k in ((-1, 'R'), (1, 'L')):
            leg_fk(p, s, flex=Pm[k + 'f'], abd=Pm[k + 'a'], knee=Pm[k + 'k'], ankle=Pm[k + 'n'])
    else:
        for s, (x, y, to, pitch) in feet.items():
            a, Rf = planted(s, pitch, to, at=(x, y, A.ankle[s].z))
            leg_ik(p, s, a, Rf, pole=knee_pole(s) if knee_pole else None)
    return p


def fall_params(t, T=1.2):
    w1, w2 = wave(t, T, 1), wave(t, T, 1, 0.25)
    return P(pz=0.030 + 0.006 * w2, hp=6.0 + 1.5 * w1, sp=3.0, cp=1.0 + 1.5 * w2,
             ey=3.0 * w1, ep=10.0 + 2.0 * w2,
             rf=12.0 + 8.0 * w1, ra=76.0 + 6.0 * w2, rt=-18.0, re=58.0 + 8.0 * w2, rw=8.0,
             rs=14.0 + 2.0 * w2,
             lf=16.0 - 8.0 * w1, la=74.0 - 6.0 * w2, lt=-18.0, le=62.0 - 8.0 * w2, lw=8.0,
             ls=14.0 - 2.0 * w2,
             Rf=6.0 - 6.0 * w1, Ra=8.0, Rk=56.0 + 8.0 * w2, Rn=-24.0 - 4.0 * w1,
             Lf=42.0 + 6.0 * w1, La=8.0, Lk=72.0 - 8.0 * w2, Ln=-10.0 + 4.0 * w1)


def clip_fall():
    T = 1.2

    def pose(t):
        return body(fall_params(t, T))
    return pose


def clip_jump():
    T = 0.4
    keys = [
        (0.00, P(pz=0.100, hp=5.0, sp=2.0, cp=1.0, ep=6.0,
                 rf=52.0, ra=20.0, rt=20.0, re=48.0, rs=4.0, lf=58.0, la=20.0, lt=20.0, le=44.0,
                 ls=4.0, Rf=-2.0, Ra=3.0, Rk=14.0, Rn=-40.0, Lf=-7.0, La=3.0, Lk=12.0, Ln=-42.0)),
        (0.12, P(pz=0.070, hp=2.0, sp=1.0, cp=0.0, ep=2.0,
                 rf=50.0, ra=40.0, rt=8.0, re=52.0, rs=8.0, lf=52.0, la=40.0, lt=8.0, le=50.0,
                 ls=8.0, Rf=20.0, Ra=5.0, Rk=58.0, Rn=-26.0, Lf=36.0, La=5.0, Lk=66.0, Ln=-22.0)),
        (0.26, P(pz=0.050, hp=6.0, sp=2.5, cp=1.0, ep=7.0,
                 rf=30.0, ra=58.0, rt=-4.0, re=46.0, rs=9.0, lf=32.0, la=56.0, lt=-4.0, le=48.0,
                 ls=9.0, Rf=16.0, Ra=7.0, Rk=60.0, Rn=-20.0, Lf=42.0, La=7.0, Lk=58.0, Ln=-16.0)),
        (0.40, fall_params(0.0)),
    ]

    def pose(t):
        return body(keys_at(keys, t))
    return pose


def clip_slide():
    T = 1.0

    def pose(t):
        j = wave(t, T, 5)                   # ground rumble
        j2 = wave(t, T, 3, 0.3)
        p = new_pose()
        torso(p, off=(0.0, 0.10, -0.715 + 0.0035 * j),
              hips=(-8.0, -44.0 + 0.6 * j2, -5.0), spine=(4.0, 11.0, 3.0),
              chest=(6.0, 12.0 + 0.8 * j2, 2.0),
              head=(-3.0 + 2.0 * wave(t, T, 1, 0.2), 4.0 + 0.8 * j, 0.0))
        # leading left leg stretched out, heel on the ground, toes up
        aL, RfL = planted(1, 36.0, 6.0, at=(0.135, -0.76, A.ankle[1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.15, 0.0, 1.0)))
        # right leg folded under it, the shin flat on the ground pointing inward
        aR = Vector((0.000, -0.185, 0.125))
        leg_ik(p, -1, aR, foot_rot(-1, -18.0, 62.0, 70.0), pole=Vector((-0.85, -0.45, -0.25)))
        # left hand trails on the ground, the scanner arm up and ready
        wz = A.fist + 0.004
        Rh = L.basis(Vector((-1.0, 0.0, 0.0)), Vector((0.0, 0.0, -1.0)), Vector((0.0, -1.0, 0.0)))
        arm_ik(p, 1, Vector((0.43, 0.20 + 0.004 * j2, wz)), Vector((0.6, 0.7, 0.5)), hand_R=Rh)
        shrug(p, 1, -2.0)
        arm_fk(p, -1, flex=64.0 + 1.5 * j2, abd=26.0, twist=62.0, elbow=56.0,
               wrist=(4.0, 0.0, 0.0))
        shrug(p, -1, 9.0)
        return p
    return pose


def clip_ability():
    """PULSE SCAN, one shot: the right arm comes up, the forearm turned so the scanner faces
    the sky and the fan points ahead, and sweeps a wide arc in front from right to left with
    the hips, chest and head turning after it; then the arm comes halfway down. The feet
    stay planted."""
    feet = {1: (0.140, -0.10, 9.0, 0.0), -1: (-0.135, 0.12, 6.0, 0.0)}
    up = dict(rf=82.0, ra=46.0, rt=88.0, re=17.0, rw=-6.0, rs=8.0,
              lf=-6.0, la=27.0, lt=20.0, le=36.0, ls=2.0,
              hy=-6.0, sy=-4.0, cy=-8.0, ey=-25.0, ep=-1.0, er=2.0, pz=-0.034, px=-0.010)
    left = dict(up, rf=86.0, ra=-28.0, rt=92.0, hy=7.0, sy=6.0, cy=12.0, ey=21.0, er=-3.0,
                px=0.012, pz=-0.040, lf=2.0, la=25.0)
    settle = dict(rf=46.0, ra=14.0, rt=58.0, re=64.0, rw=4.0, rs=3.0, lf=2.0, la=23.0, le=30.0,
                  hy=3.0, sy=2.0, cy=5.0, ey=8.0, er=0.0, pz=-0.030, px=0.004)
    keys = [
        (0.00, P()),
        (0.14, P(**up)),
        (0.19, P(**dict(up, ra=41.0, cy=-7.0, ey=-21.0))),
        (0.45, P(**left)),
        (0.53, P(**dict(left, ra=-33.0, cy=13.0, ey=23.0))),
        (0.70, P(**settle)),
    ]

    def pose(t):
        return body(keys_at(keys, t), feet=feet)
    return pose


def zip_hand(side, grip, toward):
    """Hand rotation and wrist position for a fist closed around the zipline (the line
    runs along Y): thumb back along the line, fingers continuing the arm sideways."""
    Z = Vector((0.0, 1.0, 0.0))
    y = Vector((toward.x, 0.0, toward.z)).normalized()
    Y = (y - Z * y.dot(Z)).normalized()
    X = Y.cross(Z)
    R = L.basis(X, Y, Z)
    gl = Vector((0.034 * side, 0.080, 0.0))      # grip axis in the hand (TP_GRIP, mirrored)
    return R, grip - R @ gl


def clip_zipline():
    T = 2.0
    grips = {-1: ZIP_GRIP + Vector((0.0, -0.075, 0.0)), 1: ZIP_GRIP + Vector((0.0, 0.075, 0.0))}

    def pose(t):
        sw = wave(t, T)
        p = new_pose()
        kw = dict(hips=(1.5 * sw, 24.0 + 3.0 * sw, 0.0), spine=(0.0, 2.0, 0.0),
                  chest=(-1.0 * sw, -5.0, 0.0),
                  head=(7.0 * wave(t, T, 1, 0.2), 4.0 + 1.5 * wave(t, T, 1, 0.4), 0.0))
        torso(p, off=(0.0, 0.0, 0.0), **kw)
        for s in (-1, 1):
            shrug(p, s, 30.0)
        m = (p.unposed('upperarm_R').translation + p.unposed('upperarm_L').translation) * 0.5
        target = Vector((0.065, ZIP_GRIP.y + 0.215 + 0.025 * sw, ZIP_GRIP.z - 0.505))
        off = target - m
        torso(p, off=tuple(off), **kw)
        for s in (-1, 1):
            S = p.unposed('upperarm_' + sx(s)).translation
            R, w = zip_hand(s, grips[s], grips[s] - S)
            arm_ik(p, s, w, Vector((1.0 * s, 0.35, -0.25)), hand_R=R)
        lag = wave(t, T, 1, -0.12)
        leg_fk(p, -1, flex=38.0 + 7.0 * lag, abd=6.0, knee=84.0 + 6.0 * lag, ankle=12.0)
        leg_fk(p, 1, flex=24.0 + 7.0 * lag, abd=6.0, knee=92.0 + 6.0 * lag, ankle=4.0)
        return p
    return pose


# right wrist and elbow pole for the hugged scanner arm in knocked_crawl (chest frame: +X
# left, +Y up the spine, +Z out of the belly)
CRAWL_TUCK = (-0.165, -0.02, 0.18)
CRAWL_TUCK_POLE = (-1.0, -0.3, 0.4)


def clip_crawl():
    """Knocked: crawling on the left fist and both knees, the scanner arm hugged under the
    chest. The knees and the fist stay planted while they bear weight (they move back at the
    crawl speed); the pelvis height and roll are solved each frame so both thighs reach
    their knees exactly."""
    T, v, duty = 0.7, CRAWL_SPEED, 0.5
    travel = v * T * duty
    kz = A.knee_front + 0.002          # knee hinge height with the knee cap on the ground
    wz = A.fist + 0.004                # wrist height with the knuckles on the ground
    hip_y = 0.10                       # knees stance centered under the hips
    knee_y0 = hip_y + 0.02 - travel * 0.5
    sh_y = hip_y - 0.53                # the fist centered under the shoulders
    hand_y0 = sh_y - travel * 0.5 + 0.02
    shin_up = math.radians(7.0)
    sdir = Vector((0.0, math.cos(shin_up), math.sin(shin_up)))

    def limb(ph, y0, z0, lift, x, out=0.0):
        """Contact point over the cycle: planted for `duty`, then lifted and carried
        forward (Hermite from the lift-off to the next touchdown) in an arc `out` (m) wide."""
        if ph < duty:
            return Vector((x, y0 + v * T * ph, z0)), True
        s = (ph - duty) / (1.0 - duty)
        y1, y2 = y0 + travel, y0
        m = v * T * (1.0 - duty) * 0.4
        y = L.hermite(y1, y2, m, m, s)
        z = z0 + lift * math.sin(math.pi * s) ** 1.2
        return Vector((x + out * math.sin(math.pi * s), y, z)), False

    def knee(s, t):
        ph = (t / T - (0.0 if s < 0 else 0.5)) % 1.0
        return limb(ph, knee_y0, kz, 0.055, 0.115 * s)

    def hand(t):
        ph = (t / T - 0.05) % 1.0       # steps with the right knee
        return limb(ph, hand_y0, wz, 0.075, 0.218, out=0.040)

    def build(t, dz, roll):
        ph = t / T
        c = math.cos(2 * math.pi * ph)
        p = new_pose()
        torso(p, off=(0.020 + 0.010 * c, hip_y, dz), hips=(3.0 * c, 68.0, roll),
              spine=(-2.0 * c, 2.0, 2.0 - 0.4 * roll), chest=(-2.5 * c, 1.0, 2.0 - 0.3 * roll),
              head=(4.0 * c, 44.0 + 1.5 * math.cos(4 * math.pi * ph), 0.0), neck=0.5)
        return p

    def pose(t):
        K = {s: knee(s, t)[0] for s in (-1, 1)}
        dz, roll = -0.49, 0.0
        for _ in range(5):
            def err(dz_, roll_):
                p = build(t, dz_, roll_)
                return [((K[s] - p.unposed('thigh_' + sx(s)).translation).length - THIGH)
                        for s in (-1, 1)]
            e = err(dz, roll)
            if max(abs(x) for x in e) < 1e-5:
                break
            h = 1e-4
            ez = err(dz + h, roll)
            er = err(dz, roll + 0.01)
            J = np.array([[(ez[0] - e[0]) / h, (er[0] - e[0]) / 0.01],
                          [(ez[1] - e[1]) / h, (er[1] - e[1]) / 0.01]])
            d = np.linalg.solve(J, -np.array(e))
            dz += float(d[0])
            roll += float(d[1])
        p = build(t, dz, roll)
        for s in (-1, 1):
            n = sx(s)
            H = p.unposed('thigh_' + n).translation
            k = K[s]
            tdir = (k - H).normalized()
            zh = -(sdir - tdir * sdir.dot(tdir))
            p.aim('thigh_' + n, tdir, zh)
            X = p.axes('thigh_' + n)[0]
            sd = (sdir - X * sdir.dot(X)).normalized()
            p.set_world_rot('shin_' + n, L.basis(X, sd, X.cross(sd)))
            fy = Vector((0.0, math.cos(math.radians(26.0)), -math.sin(math.radians(26.0))))
            fy = (fy - X * fy.dot(X)).normalized()
            p.set_world_rot('foot_' + n, L.basis(X, fy, X.cross(fy)))
        Rh = L.basis(Vector((-1.0, 0.0, 0.0)), Vector((0.0, 0.0, -1.0)), Vector((0.0, -1.0, 0.0)))
        w, c = hand(t)
        arm_ik(p, 1, w, Vector((1.20, 1.0, 0.25)), hand_R=Rh)
        # scanner arm hugged under the chest, forearm across the belly
        G = p.G('chest')
        ph = t / T
        shrug(p, -1, -3.0)
        x, y, z = CRAWL_TUCK
        wr = G @ Vector((x, y + 0.006 * math.cos(2 * math.pi * ph), z))
        arm_ik(p, -1, wr, G.to_3x3() @ Vector(CRAWL_TUCK_POLE), hand=(25.0, 0.0, 0.0))
        return p
    return pose


def hand_on_hip(p, w=1.0, lift=0.0):
    """Left fist against the side of the waist, elbow out (IK, blended over the current
    left arm by w); lift (m) holds the fist that far off the waist, so it comes and goes
    without brushing the belt."""
    arm_l = ('upperarm_L', 'forearm_L', 'hand_L')
    Gh = p.G('hips')
    spot = Gh @ A.hip_spot
    Y = Gh.to_3x3() @ Vector((-0.80, -0.45, 0.25)).normalized()   # into the waist, down
    Z = Gh.to_3x3() @ Vector((0.0, 0.0, 1.0))                     # thumb forward
    Z = (Z - Y * Z.dot(Y)).normalized()
    Rh = L.basis(Y.cross(Z), Y, Z)
    wr = spot - Y * (A.fist + 0.004 + lift)
    fk = {b: p.q[b].copy() for b in arm_l}
    arm_ik(p, 1, wr, Gh.to_3x3() @ Vector((1.0, 0.0, -0.6)), hand_R=Rh)
    for b in arm_l:
        p.rot(b, fk[b].slerp(p.q[b], w))


def clip_showcase():
    """4 s of personality: left fist on the hip, lifts the wrist scanner to read it like a
    watch with a couple of curious head tilts, holds it out and sweeps the ground ahead from
    left to right, glances at the readout once more, then settles."""
    T = 4.0
    feet = {1: (0.140, -0.03, 8.0, 0.0), -1: (-0.140, 0.03, 6.0, 0.0)}
    # elbow out at chest height, forearm across the chest, the scanner facing up at the eyes
    look = dict(rf=78.0, ra=18.0, rt=90.0, re=96.0, rw=10.0, rs=8.0, ey=-20.0, ep=28.0,
                er=-6.0, cy=-6.0, cp=2.0, hy=-3.0, lf=10.0, la=40.0, lt=10.0, le=70.0,
                ls=4.0, pz=-0.020, px=-0.012)
    tilt1 = dict(look, rt=82.0, rf=75.0, er=9.0, ep=24.0, ey=-15.0)
    tilt2 = dict(look, rt=97.0, rf=81.0, er=-5.0, ep=31.0, ey=-23.0)
    # arm held out ahead, the fan pointing where the head looks
    out_l = dict(rf=80.0, ra=-18.0, rt=90.0, re=20.0, rw=-4.0, rs=8.0, ey=14.0, ep=4.0,
                 er=-2.0, hy=4.0, sy=3.0, cy=7.0, cp=2.0, pz=-0.030, px=0.006)
    out_r = dict(out_l, ra=40.0, ey=-24.0, er=2.0, hy=-5.0, sy=-3.0, cy=-8.0, px=-0.010)
    keys = [
        (0.00, P()),
        (0.50, P(**look)),
        (0.90, P(**tilt1)),
        (1.30, P(**tilt2)),
        (1.75, P(**out_l)),
        (2.55, P(**out_r)),
        (2.80, P(**dict(out_r, ra=36.0, ey=-21.0))),
        (3.25, P(**dict(look, ey=-17.0, ep=24.0, er=3.0))),
        (4.00, P()),
    ]

    def pose(t):
        p = body(keys_at(keys, t, loop=T), feet=feet)
        w = L.envelope(t, 0.20, 0.62, 3.30, 3.85)
        if w > 0.0:
            hand_on_hip(p, w, lift=0.06 * (1.0 - w))
        return p
    return pose


CLIP_BUILDERS = {
    'idle': clip_idle,
    'walk': clip_walk,
    'run': clip_run,
    'crouch_idle': clip_crouch_idle,
    'crouch_walk': clip_crouch_walk,
    'jump': clip_jump,
    'fall': clip_fall,
    'slide': clip_slide,
    'ability': clip_ability,
    'zipline_hang': clip_zipline,
    'knocked_crawl': clip_crawl,
    'showcase': clip_showcase,
}


def clip_poses():
    """name -> (pose_fn, duration, loops) for every clip that has a builder."""
    out = {}
    for name, dur, loop in CLIPS:
        if name in CLIP_BUILDERS:
            out[name] = (CLIP_BUILDERS[name](), dur, loop)
    return out


# --------------------------------------------------------------------------------------
# Third-person export
# --------------------------------------------------------------------------------------

GAIT_SPEED = {'walk': WALK_SPEED, 'run': RUN_SPEED, 'crouch_walk': CROUCH_SPEED}
AIRBORNE = ('jump', 'fall', 'zipline_hang')     # the feet are off the ground: no floor check


def key_clips(poses):
    """Key every clip at 30 fps as an NLA track on the armature; the exporter turns each
    track into one glTF animation."""
    ex = extras()
    for name, (fn, dur, loop) in poses.items():
        L.key_clip(TP.arm, TP.rig, name, int(math.floor(dur * L.FPS + 1e-6)), fn, ex)
    for o in [TP.arm] + list(ex.values()):
        if o.animation_data:
            o.animation_data.action = None


def clear_clips():
    """Drop the NLA tracks again, so the renders can pose the rig directly."""
    TP.arm.animation_data_clear()
    L.apply_pose(TP.arm, new_pose(), extras())


def export_tp(path, poses):
    key_clips(poses)
    objs = [TP.arm] + list(TP.meshes.values()) + list(TP.empties.values())
    L.export_glb(path, objs, active=TP.arm, animations=True)
    for name, (fn, dur, loop) in poses.items():
        # a cycle that is not a whole number of frames (run, 0.62 s) gets a closing key
        if loop and abs(dur * L.FPS - round(dur * L.FPS)) > 1e-6:
            L.glb_close_loop(path, name, dur)
    clear_clips()
    L.log('wrote %s (%.0f KB)' % (path, os.path.getsize(path) / 1024.0))
    return path


# --------------------------------------------------------------------------------------
# First-person arms (TETHER's convention: same segment frames, grip and support points
# and default camera-space layout; the scanner instead of the launcher)
# --------------------------------------------------------------------------------------

# right hand: pistol grip 30 x 48 mm raked 18 degrees, index fingertip on the trigger
FP_GRIP = dict(center=(-0.034, 0.076), ax=0.015, ay=0.024, rake=18.0)
FP_TRIGGER = (-0.037, 0.127, 0.027)
# left hand: around a 34 mm vertical foregrip, thumb up along it
FP_SUPPORT = dict(center=(-0.035, 0.080), ax=0.017, ay=0.017)
FP_EYE = Vector((0.0, -0.075, 1.755))    # first-person camera in the third-person model
# default layout (camera space, Blender axes: x right, y forward, z up): the pistol grip
# where the viewmodel holds a rifle at the hip (src/render/viewmodel.ts), the foregrip 20 cm
# ahead of it; the torso turns 25 degrees to the right to bring the left shoulder forward
FP_GRIP_AT = Vector((0.17, 0.40, -0.23))
FP_SUPPORT_AT = Vector((0.15, 0.60, -0.20))
FP_TWIST = -25.0
FP_SUPPORT_TURN = -20.0      # left hand turned about the foregrip, toward the forearm (deg)
FP_SEGMENTS = ['upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'hand_R']
FP_NEXT = {'upperarm_L': 'forearm_L', 'forearm_L': 'hand_L',
           'upperarm_R': 'forearm_R', 'forearm_R': 'hand_R'}
# Blender object frame for a segment frame F: local +Z along the segment, which the glTF
# exporter turns into local +Y (its x, y, z = Blender x, z, -y)
TO_GLTF_Y = Matrix.Rotation(-math.pi / 2.0, 4, 'X')


class FP:
    frames = {}      # segment -> camera-space frame (x hinge, y along, z front)
    objs = {}        # object name -> object
    meshes = {}


def fp_camera():
    """Third-person space -> camera space (the camera at the eye, looking along +Y)."""
    return Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Translation(-FP_EYE)


def fp_layout():
    """Default first-person pose solved on the third-person rig (same joints and lengths):
    both hands on a rifle-like weapon. Returns segment -> camera-space frame."""
    C = fp_camera()
    Ci = C.inverted()
    R = Ci.to_3x3()                  # hands square to the camera: x right, y fwd, z up
    p = new_pose()
    torso(p, spine=(FP_TWIST * 0.4, 0.0, 0.0), chest=(FP_TWIST * 0.6, 0.0, 0.0))
    # right hand square to the weapon (which points from the grip to the foregrip), elbow
    # down so the scanner rides on the outside of the forearm, clear of the weapon
    d = FP_SUPPORT_AT - FP_GRIP_AT
    yaw = math.atan2(-d.x, d.y)
    Rr = R @ Matrix.Rotation(yaw, 3, 'Z')
    g = Vector((FP_GRIP['center'][0], FP_GRIP['center'][1], 0.0))
    miss_r = arm_ik(p, -1, Ci @ FP_GRIP_AT - Rr @ g, R @ Vector((0.25, -0.3, -1.0)), hand_R=Rr)
    # left hand turned about the round foregrip toward the forearm
    Rl = R @ Matrix.Rotation(math.radians(FP_SUPPORT_TURN), 3, 'Z')
    s = Vector((-FP_SUPPORT['center'][0], FP_SUPPORT['center'][1], 0.0))
    miss_l = arm_ik(p, 1, Ci @ FP_SUPPORT_AT - Rl @ s, R @ Vector((-0.6, -0.2, -1.0)), hand_R=Rl)
    L.log('  fp layout: reach miss R %.4f L %.4f m' % (miss_r, miss_l))
    return {b: C @ p.G(b) for b in FP_SEGMENTS}


def build_fp():
    L.reset_scene()
    make_materials()
    Q.fp = True
    frames = fp_layout()
    grip = hand_pose_wrap(FP_GRIP['center'], FP_GRIP['ax'], FP_GRIP['ay'], rake=FP_GRIP['rake'],
                          thumb='side', index_tip=FP_TRIGGER)
    support = hand_pose_wrap(FP_SUPPORT['center'], FP_SUPPORT['ax'], FP_SUPPORT['ay'],
                             thumb='along')
    for side, sfx in ((-1, 'R'), (1, 'L')):
        right = side < 0
        L.place(build_upperarm('upperarm_' + sfx, right), frames['upperarm_' + sfx])
        L.place(build_forearm('forearm_' + sfx, right, scan=SCAN_FP), frames['forearm_' + sfx])
        hp = build_hand('hand_' + sfx, grip if right else support)
        if not right:
            mirror_all(hp)
        L.place(hp, frames['hand_' + sfx])
    F = frames['forearm_R']
    gframes = {b: frames[b] @ TO_GLTF_Y for b in FP_SEGMENTS}
    stats = {}
    made = L.bake_groups('', gframes, stats=stats)
    purge_orphans()
    em = L.new_empty('emitter_R', F @ fan_frame(SCAN_FP) @ TO_GLTF_Y)
    W_ = em.matrix_world.copy()
    em.parent = made['forearm_R']
    em.matrix_parent_inverse = Matrix.Identity(4)
    em.matrix_world = W_
    bpy.context.view_layer.update()
    FP.frames = frames
    FP.meshes = made
    FP.objs = dict(made)
    FP.objs['emitter_R'] = em
    for sfx in ('R', 'L'):
        xf = frames['forearm_' + sfx].to_3x3().col[0]
        xh = frames['hand_' + sfx].to_3x3().col[0]
        yf = frames['forearm_' + sfx].to_3x3().col[1]
        yh = frames['hand_' + sfx].to_3x3().col[1]
        L.log('  wrist %s: bend %.1f deg, hinge axes %.1f deg apart' % (
            sfx, math.degrees(yf.angle(yh)), math.degrees(xf.angle(xh))))
    total = sum(L.tri_count(o) for o in made.values())
    L.log('fp triangles', total)
    for g, o in sorted(made.items(), key=lambda kv: -L.tri_count(kv[1])):
        L.log('  %-12s %6d' % (g, L.tri_count(o)))
    Q.fp = False
    return FP


def _r(v, n=4):
    return [round(float(x), n) for x in v]


def export_fp(path, json_path):
    objs = list(FP.objs.values())
    L.export_glb(path, objs, active=FP.meshes['forearm_R'], animations=False)
    # the node transforms as exported (glTF space), for the default layout in the json
    j, _ = L.glb_read(path)
    nodes = {n.get('name'): n for n in j['nodes']}
    layout = {}
    for name in FP_SEGMENTS + ['emitter_R']:
        n = nodes[name]
        layout[name] = dict(translation=_r(n.get('translation', [0, 0, 0]), 5),
                            rotation=_r(n.get('rotation', [0, 0, 0, 1]), 6))
    ax = math.radians(FP_GRIP['rake'])
    E = fan_frame(SCAN_FP)
    data = {
        'name': 'trace_fp_arms',
        'file': os.path.basename(path),
        'units': 'meters',
        'objects': {
            'segments': list(FP_SEGMENTS),
            'emitter_R': 'empty, child of forearm_R: apex of the wrist scanner fan on the back '
                         'of the right forearm, local +Y the scan direction, local +X out of '
                         'the face of the fan',
        },
        'axes': 'glTF axes in every segment: origin at the proximal joint (shoulder, elbow, '
                'wrist), +Y along the segment toward the next joint, +X the hinge axis. The '
                'elbow folds the forearm toward the upper arm +Z. Hands: +Y toward the '
                'fingers, +Z thumb side; +X is the back of the right hand and the palm of the '
                'left hand (the left side is mirrored). The scanner sits on forearm_R +X.',
        'lengths': {'upperarm': UPPER_ARM, 'forearm': FOREARM, 'hand': HAND},
        'hand_R': {
            'grip_point': _r((FP_GRIP['center'][0], FP_GRIP['center'][1], 0.0)),
            'grip_axis': _r((0.0, math.sin(ax), math.cos(ax))),
            'grip_size': [0.030, 0.048],
            'trigger_point': _r(FP_TRIGGER),
            'note': 'grip_point: middle of the pistol grip inside the fist; grip_axis runs up '
                    'the grip toward the thumb; trigger_point: index fingertip',
        },
        'hand_L': {
            'support_point': _r((-FP_SUPPORT['center'][0], FP_SUPPORT['center'][1], 0.0)),
            'support_axis': [0.0, 0.0, 1.0],
            'support_diameter': 2 * FP_SUPPORT['ax'],
            'note': 'support_point: center of a vertical foregrip inside the fist; '
                    'support_axis runs up the foregrip toward the thumb',
        },
        'scanner_R': {
            'emitter_point': _r(E.translation),
            'emitter_direction': _r(E.to_3x3().col[1]),
            'fan_radius': SCAN_FP['r'],
            'fan_half_angle_deg': SCAN_FP['half'],
            'note': 'in forearm_R space: the fan apex (the emitter_R node) and the direction '
                    'the pulse leaves it, along the fan',
        },
        'default_layout': {
            'note': 'node transforms as exported: camera space, the camera at the origin '
                    'looking down -Z (+X right, +Y up); both hands on a rifle',
            'grip_point_camera': _r((FP_GRIP_AT.x, FP_GRIP_AT.z, -FP_GRIP_AT.y)),
            'support_point_camera': _r((FP_SUPPORT_AT.x, FP_SUPPORT_AT.z, -FP_SUPPORT_AT.y)),
            'nodes': layout,
        },
    }
    with open(json_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, indent=2)
        f.write('\n')
    L.log('wrote %s and %s' % (path, json_path))
    return data


# --------------------------------------------------------------------------------------
# Checks on the exported files (re-import in Blender, then play the clips the way three.js
# does with the glTF evaluator in legend_common)
# --------------------------------------------------------------------------------------

def reimport(path):
    """Import a GLB into an empty scene; returns (objects by name, actions)."""
    L.reset_scene()
    bpy.ops.import_scene.gltf(filepath=path)
    objs = {o.name: o for o in bpy.context.scene.objects}
    return objs, list(bpy.data.actions)


def check(cond, msg, problems):
    L.log('  %s %s' % ('ok  ' if cond else 'FAIL', msg))
    if not cond:
        problems.append(msg)


def verify_fp(path, json_path):
    problems = []
    L.log('verify', path)
    with open(json_path, encoding='utf-8') as f:
        meta = json.load(f)
    objs, _ = reimport(path)
    want = FP_SEGMENTS + ['emitter_R']
    missing = [n for n in want if n not in objs]
    check(not missing, 'objects present after re-import %s' % (missing or ''), problems)
    par = {n: (objs[n].parent.name if objs[n].parent else None) for n in want if n in objs}
    check(par.get('emitter_R') == 'forearm_R' and all(par.get(n) is None for n in FP_SEGMENTS),
          'hierarchy %s' % par, problems)
    meshes = [o for o in objs.values() if o.type == 'MESH']
    tris = sum(L.tri_count(o) for o in meshes)
    L.log('  triangles after re-import: %d (%s)' % (tris, ', '.join(
        '%s %d' % (o.name, L.tri_count(o)) for o in sorted(meshes, key=lambda o: o.name))))
    mats = sorted({m.name for o in meshes for m in o.data.materials if m})
    check(set(mats) <= set(MATERIALS), 'materials %s' % mats, problems)
    P = L.GltfPlayer(path)
    Wm = P.world(None, 0.0)
    idx = {n: i for i, n in enumerate(P.names)}
    lengths = {'upperarm': UPPER_ARM, 'forearm': FOREARM}
    for a, b in FP_NEXT.items():
        M = Wm[idx[a]]
        ln = lengths[a.split('_')[0]]
        tip = M[:3, :3] @ np.array([0.0, ln, 0.0]) + M[:3, 3]
        err = float(np.linalg.norm(tip - Wm[idx[b]][:3, 3]))
        check(err < 1e-4, '%s: origin + %.2f m along local +Y lands on %s (%.6f)' % (
            a, ln, b, err), problems)
    for hand, key, at in (('hand_R', 'grip_point', FP_GRIP_AT),
                          ('hand_L', 'support_point', FP_SUPPORT_AT)):
        M = Wm[idx[hand]]
        pt = M[:3, :3] @ np.array(meta[hand][key]) + M[:3, 3]
        want_pt = np.array((at.x, at.z, -at.y))
        err = float(np.linalg.norm(pt - want_pt))
        check(err < 1e-3, '%s %s in camera space %s (off by %.5f)' % (hand, key, _r(pt, 3),
                                                                       err), problems)
    # the emitter node sits where the json says, pointing the way it says
    Mf, Me = Wm[idx['forearm_R']], Wm[idx['emitter_R']]
    ep = Mf[:3, :3] @ np.array(meta['scanner_R']['emitter_point']) + Mf[:3, 3]
    ed = Mf[:3, :3] @ np.array(meta['scanner_R']['emitter_direction'])
    err = float(np.linalg.norm(ep - Me[:3, 3]))
    ang = math.degrees(math.acos(max(-1.0, min(1.0, float(np.dot(ed, Me[:3, 1]) /
                                                     np.linalg.norm(Me[:3, 1]))))))
    check(err < 1e-4 and ang < 0.1, 'emitter_R at the json emitter point (%.6f m), +Y along '
          'its direction (%.3f deg)' % (err, ang), problems)
    # the hand meshes must not swallow their grip axes: no vertex closer than the grip radius
    for hand, key, r in (('hand_R', 'grip_point', FP_GRIP['ax']),
                         ('hand_L', 'support_point', FP_SUPPORT['ax'])):
        pts, _ = P.mesh_points([np.eye(4)] * len(P.nodes), idx[hand])
        c = np.array(meta[hand][key])
        d = np.linalg.norm(pts[:, [0, 1]] - c[[0, 1]], axis=1)
        near = (np.abs(pts[:, 2] - c[2]) < 0.03)
        L.log('  %s: closest vertex to the grip axis %.4f m (grip half width %.3f)' % (
            hand, float(d[near].min()), r))
    L.log('verify done: %d problem(s)' % len(problems))
    for pmsg in problems:
        L.log('  PROBLEM', pmsg)
    return problems


# Pairs that meet at a joint are skipped by the overlap check (their joint shells overlap by
# design); the armor on one side of such a joint is still checked against the other side.
PLATE_CHECKS = [('hips', SHELL, 'thigh_L'), ('hips', SHELL, 'thigh_R'),
                ('chest', SHELL, 'spine'), ('spine', SHELL, 'hips'),
                ('forearm_R', SHELL, 'hand_R'), ('forearm_R', LIGHT, 'hand_R')]


def material_mask(P, i, mat):
    """Which triangles of mesh node i use the material (in GltfPlayer order)."""
    j = P.j
    names = [m.get('name') for m in j.get('materials', [])]
    mask = []
    for prim in j['meshes'][P.nodes[i]['mesh']]['primitives']:
        n = j['accessors'][prim['indices']]['count'] // 3
        mask += [('material' in prim and names[prim['material']] == mat)] * n
    return np.array(mask, dtype=bool)


def plate_overlaps(P, Wm, checks):
    """Triangle intersections between part of a mesh (one material) and another mesh."""
    from mathutils.bvhtree import BVHTree
    out = {}
    for (a, ia, mask), b, ib in checks:
        pa, Ia = P.mesh_points(Wm, ia)
        pb, Ib = P.mesh_points(Wm, ib)
        ta = BVHTree.FromPolygons([tuple(v) for v in pa], [tuple(f) for f in Ia[mask]],
                                  all_triangles=True, epsilon=0.0)
        tb = BVHTree.FromPolygons([tuple(v) for v in pb], [tuple(f) for f in Ib],
                                  all_triangles=True, epsilon=0.0)
        hits = ta.overlap(tb)
        if hits:
            out[(a, b)] = len(hits)
    return out


def explain_overlap(pose, ga, gb):
    """Debug: which materials of two parts intersect in a pose, and where they sit on the
    rest model (to find the piece to move)."""
    from mathutils.bvhtree import BVHTree
    L.apply_pose(TP.arm, pose, extras())
    oa, ob = TP.meshes[ga], TP.meshes[gb]

    def tree(o):
        M = o.matrix_world
        return BVHTree.FromPolygons([M @ v.co for v in o.data.vertices],
                                    [tuple(p.vertices) for p in o.data.polygons])
    by = {}
    for ia, ib in tree(oa).overlap(tree(ob)):
        pa, pb = oa.data.polygons[ia], ob.data.polygons[ib]
        key = (oa.data.materials[pa.material_index].name, ob.data.materials[pb.material_index].name)
        by.setdefault(key, []).append((TP.frames[ga] @ pa.center, TP.frames[gb] @ pb.center))
    for (ma, mb), cs in sorted(by.items(), key=lambda kv: -len(kv[1])):
        ca = sum((c[0] for c in cs), Vector()) / len(cs)
        cb = sum((c[1] for c in cs), Vector()) / len(cs)
        L.log('  %s %s x %s %s: %d pairs, at rest %s / %s' % (
            ga, ma, gb, mb, len(cs), _r(ca, 3), _r(cb, 3)))
    L.apply_pose(TP.arm, new_pose(), extras())


def verify_tp(path, poses):
    problems = []
    L.log('verify', path)
    s = L.glb_summary(path)
    j, _ = L.glb_read(path)
    # --- Blender re-import: node names, clips, triangles, materials
    objs, acts = reimport(path)
    meshes = [o for o in objs.values() if o.type == 'MESH']
    tris = sum(L.tri_count(o) for o in meshes)
    arms = [o for o in objs.values() if o.type == 'ARMATURE']
    names = set(objs)
    for a in arms:
        names |= {b.name for b in a.data.bones}
    missing = [b for b in BONES if b not in names]
    check(not missing, 'all 20 bones present after re-import %s' % (missing or ''), problems)
    mats = sorted({m.name for o in meshes for m in o.data.materials if m})
    check(set(mats) == set(MATERIALS), 'materials %s' % mats, problems)
    check(20000 <= tris <= 35000, 'triangles after re-import: %d' % tris, problems)
    check(not j.get('images') and not j.get('textures'), 'no image textures', problems)
    clip_names = [a['name'] for a in s['animations']]
    check(sorted(clip_names) == sorted(poses), 'clips %s' % clip_names, problems)
    for a in s['animations']:
        dur = poses[a['name']][1] if a['name'] in poses else -1
        check(abs(a['duration'] - dur) < 1e-3,
              'clip %-13s %.3f s, %d channels, %d keys, nodes %d' % (
                  a['name'], a['duration'], a['channels'], a['max_keys'], len(a['targets'])),
              problems)
    act_ranges = {}
    for a in acts:
        fr = a.frame_range
        act_ranges[a.name] = round((fr[1] - fr[0]) / L.FPS, 3)
    L.log('  re-imported actions:', sorted(act_ranges.items()))
    # --- glTF evaluator: hierarchy, motion
    P = L.GltfPlayer(path)
    idx = {n: i for i, n in enumerate(P.names)}
    parent_name = {n: (P.names[P.parent[i]] if P.parent[i] >= 0 else None)
                   for n, i in idx.items()}
    bad_parent = []
    for g, o in TP_MESH_NAMES.items():
        want = MESH_BONE.get(g, g)
        if parent_name.get(o) != want:
            bad_parent.append((o, parent_name.get(o)))
    check(not bad_parent, 'every part is a child of its bone node %s' % (bad_parent or ''),
          problems)
    em = ID + '_emitter'
    check(parent_name.get(em) == 'forearm_R', '%s is a child of forearm_R' % em, problems)
    W0 = P.world(None, 0.0)
    top = max(float(P.mesh_points(W0, i)[0][:, 1].max()) for i in range(len(P.nodes))
              if 'mesh' in P.nodes[i])
    L.log('  height at rest %.4f m' % top)
    joint_nodes = [idx[b] for b in BONES]
    mesh_nodes = [i for i, n in enumerate(P.nodes) if 'mesh' in n]
    feet = {s: idx[TP_MESH_NAMES['foot_' + sx(s)]] for s in (-1, 1)}
    # pairs that touch by design: neighbors across a joint, and whatever touches at rest
    skip = set()
    for g, o in TP_MESH_NAMES.items():
        b = MESH_BONE.get(g, g)
        pb = TP.rig.parent.get(b)
        for g2, o2 in TP_MESH_NAMES.items():
            if MESH_BONE.get(g2, g2) in (pb, b) and o2 != o:
                skip.add(tuple(sorted((o, o2))))
    rest = L.overlap_pairs(P, W0, mesh_nodes, set())
    skip |= set(rest)
    L.log('  touching at rest (ignored):', sorted(k for k in rest))
    plates = []
    for a, mat, b in PLATE_CHECKS:
        ia, ib = idx[TP_MESH_NAMES[a]], idx[TP_MESH_NAMES[b]]
        plates.append(((a + ':' + mat, ia, material_mask(P, ia, mat)), b, ib))
    rest_p = plate_overlaps(P, W0, plates)
    check(not rest_p, 'armor clear of the neighbor joints at rest %s' % (rest_p or ''),
          problems)
    report = {}
    for name, (fn, dur, loop) in poses.items():
        n = int(math.floor(dur * L.FPS + 1e-6))
        times = [k / L.FPS for k in range(n + 1)]
        if times[-1] < dur - 1e-6:
            times.append(dur)
        low = 1e9
        worst_fk = 0.0
        hits = {}
        for k, t in enumerate(times):
            Wm = P.world(name, t)
            for i in mesh_nodes:
                pts, _ = P.mesh_points(Wm, i)
                low = min(low, float(pts[:, 1].min()))
            if k % 3 == 0 and t <= dur - 1e-6:
                # the glTF clip against the pose the build script asked for
                p = fn(t)
                for b, ji in zip(BONES, joint_nodes):
                    hb = L.gltf_to_blender(Wm[ji][:3, 3])
                    worst_fk = max(worst_fk, float(np.linalg.norm(hb - np.array(p.head(b)))))
            found = dict(L.overlap_pairs(P, Wm, mesh_nodes, skip))
            found.update(plate_overlaps(P, Wm, plates))
            for pair, c in found.items():
                if c > hits.get(pair, (0, 0))[0]:
                    hits[pair] = (c, round(t, 3))
        seam = 0.0
        if loop:
            W0_, W1_ = P.world(name, 0.0), P.world(name, dur)
            for ji in joint_nodes + mesh_nodes:
                seam = max(seam, float(np.abs(W0_[ji] - W1_[ji]).max()))
        slip = None
        if name in GAIT_SPEED:
            v = GAIT_SPEED[name]
            dt = 1.0 / L.FPS
            worst = []
            for s_ in (-1, 1):
                i = feet[s_]
                vmax, vsum, cnt, tmax = 0.0, 0.0, 0, 0.0
                for t in times[:-1]:
                    a, _ = P.mesh_points(P.world(name, t), i)
                    b, _ = P.mesh_points(P.world(name, t + dt), i)
                    c = (a[:, 1] < 0.004) & (b[:, 1] < 0.004)
                    if not c.any():
                        continue
                    d = b[c] - a[c]
                    d[:, 2] += v * dt          # planted points drift back (-Z) at the speed
                    sp = np.hypot(d[:, 0], d[:, 2]).mean() / dt
                    if sp > vmax:
                        vmax, tmax = sp, t
                    vsum += sp
                    cnt += 1
                worst.append((round(vmax, 3), round(tmax, 3), round(vsum / max(1, cnt), 3), cnt))
            slip = worst
        report[name] = dict(low=round(low, 4), fk=worst_fk, seam=seam, hits=hits, slip=slip)
        L.log('  %-13s lowest %.3f, max |glTF - pose| %.5f, seam %.5f, slip m/s (max, at, '
              'mean, frames) %s' % (name, low, worst_fk, seam, slip))
        if hits:
            L.log('      overlaps (pair: triangle pairs, time):',
                  sorted(hits.items(), key=lambda kv: -kv[1][0])[:8])
        check(worst_fk < 1e-3, '%s plays as built' % name, problems)
        check(not hits, '%s: no part passes through another' % name, problems)
        if name not in AIRBORNE:
            check(low > -0.012, '%s: nothing sinks into the ground (lowest %.3f)' % (name, low),
                  problems)
        if loop:
            check(seam < 2e-3, '%s loops seamlessly' % name, problems)
        if slip:
            check(max(w[0] for w in slip) < 0.12, '%s: planted feet do not slide' % name,
                  problems)
    L.log('verify done: %d problem(s)' % len(problems))
    for pmsg in problems:
        L.log('  PROBLEM', pmsg)
    return report, problems


# --------------------------------------------------------------------------------------
# Contact sheets (workbench) for checking the clips
# --------------------------------------------------------------------------------------

def _floor():
    bpy.ops.mesh.primitive_plane_add(size=12.0, location=(0.0, 0.0, 0.0))
    o = bpy.context.active_object
    o.name = 'sheet_floor'
    o['studio'] = 1
    m = bpy.data.materials.get('sheet_floor') or bpy.data.materials.new('sheet_floor')
    m.diffuse_color = (0.18, 0.18, 0.19, 1.0)
    o.data.materials.append(m)
    return o


def clip_sheet(folder, name, fn, dur, n=8, views=('q34', 'side_r'), cell=(300, 420)):
    """One image per clip: n evenly spaced frames per row, one row per view."""
    os.makedirs(folder, exist_ok=True)
    ex = extras()
    meshes = list(TP.meshes.values())
    times = [dur * i / n for i in range(n)]
    pts = []
    for t in times:
        L.apply_pose(TP.arm, fn(t), ex)
        pts += L.eval_points(meshes)[::7]
    floor = _floor()
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    sh = scene.display.shading
    sh.light = 'STUDIO'
    sh.color_type = 'MATERIAL'
    sh.show_cavity = True
    sh.cavity_type = 'BOTH'
    sh.show_shadows = False
    scene.display.render_aa = '8'
    scene.render.resolution_x, scene.render.resolution_y = cell
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    L.studio_world((0.30, 0.31, 0.33))
    sh.background_type = 'WORLD'
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    c = (lo + hi) * 0.5
    tops = []
    for t in times:
        L.apply_pose(TP.arm, fn(t), ex)
        z = [q.z for q in L.eval_points([TP.meshes['head']])]
        tops.append(max(z))
    L.log('  %s: lowest point %.3f, head top %.3f..%.3f' % (name, lo.z, min(tops), max(tops)))
    grid = []
    for v in views:
        cam = L.make_camera('sheet_' + v, (0, 0, 0), c, lens=60.0)
        L.fit_camera(cam, pts + [Vector((c.x, c.y, -0.05))], c, Vector(PREVIEW_DIRS[v]), 60.0,
                     cell[0] / cell[1], margin=0.92, ortho=True)
        row = []
        for i, t in enumerate(times):
            L.apply_pose(TP.arm, fn(t), ex)
            path = os.path.join(folder, '_cells', '%s_%s_%02d.png' % (name, v, i))
            L.render_to(path)
            row.append(path)
        grid.append(row)
        bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.objects.remove(floor, do_unlink=True)
    L.apply_pose(TP.arm, TP.rig.pose(), ex)
    return L.compose_images(grid, os.path.join(folder, 'clip_%s.png' % name), cell)


# --------------------------------------------------------------------------------------
# Quick previews (workbench) for checking shapes
# --------------------------------------------------------------------------------------

PREVIEW_DIRS = {'front': (0, -1, 0), 'back': (0, 1, 0), 'side_r': (-1, 0, 0), 'side_l': (1, 0, 0),
                'q34': (-0.75, -0.9, 0.25), 'q34b': (-0.8, 0.9, 0.2), 'top': (0.0, -0.3, 1.0)}


def preview(folder, tag='rest', views=('front', 'side_r', 'back', 'q34'), focus=None,
            res=(900, 1100), objs=None):
    os.makedirs(folder, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    sh = scene.display.shading
    sh.light = 'STUDIO'
    sh.color_type = 'MATERIAL'
    sh.show_cavity = True
    sh.cavity_type = 'BOTH'
    sh.show_shadows = False
    sh.show_specular_highlight = True
    scene.display.render_aa = '8'
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = 'PNG'
    L.studio_world((0.30, 0.31, 0.33))
    sh.background_type = 'WORLD'
    meshes = objs or [o for o in scene.objects if o.type == 'MESH' and not o.get('studio')]
    pts = L.eval_points(meshes)
    if focus is not None:
        c, r = Vector(focus[0]), focus[1]
        pts = [p for p in pts if (p - c).length < r] or pts
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    c = (lo + hi) * 0.5
    out = []
    for v in views:
        cam = L.make_camera('pv_' + v, (0, 0, 0), c, lens=60.0)
        L.fit_camera(cam, pts, c, Vector(PREVIEW_DIRS[v]), 60.0, res[0] / res[1], margin=0.94,
                     ortho=True)
        p = os.path.join(folder, '%s_%s.png' % (tag, v))
        L.render_to(p)
        out.append(p)
        bpy.data.objects.remove(cam, do_unlink=True)
    return out


# --------------------------------------------------------------------------------------
# Studio renders: Cycles at 1600 x 900 on a gray sweep with soft area lights and AgX, the
# look of the armory showcase renders (docs/showcase/armory)
# --------------------------------------------------------------------------------------

RES = (1600, 900)
ASPECT = RES[0] / RES[1]
SHOTS = ('hero', 'turnaround', 'poses', 'fp')
BACKDROP = 0.08          # albedo of the sweep
EXPOSURE = -0.5


def cam_dir(az, el):
    """Unit vector from the subject toward the camera: az degrees around from the front
    toward the character's right side (-X), el degrees above the horizon."""
    a, e = math.radians(az), math.radians(el)
    return Vector((-math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))


def show_rig(on):
    for o in TP.meshes.values():
        o.hide_render = not on


def snapshot(pose, M=None, tag='snap'):
    """Static copies of the posed character moved by M. The copies share their mesh data
    with the rig's parts and are studio objects, so L.clear_studio() removes them."""
    L.apply_pose(TP.arm, pose, extras())
    bpy.context.view_layer.update()
    M = M if M is not None else Matrix.Identity(4)
    out = {}
    for g, o in TP.meshes.items():
        c = L.link(bpy.data.objects.new('%s_%s' % (tag, o.name), o.data))
        c.matrix_world = M @ o.matrix_world
        c['studio'] = 1
        out[g] = c
    return out


def move_objs(objs, M):
    for o in objs:
        o.matrix_world = M @ o.matrix_world
    bpy.context.view_layer.update()


def bounds(pts):
    a = np.array([tuple(p) for p in pts])
    return Vector(a.min(axis=0)), Vector(a.max(axis=0))


def rod(a, b, r, mat, name='rod', segs=16):
    """Render-only cylinder from a to b (world space)."""
    a, b = Vector(a), Vector(b)
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=segs, radius=r, depth=d.length)
    o = bpy.context.active_object
    o.name = name
    q = Vector((0.0, 0.0, 1.0)).rotation_difference(d.normalized())
    o.matrix_world = Matrix.Translation((a + b) * 0.5) @ q.to_matrix().to_4x4()
    o.data.materials.append(bpy.data.materials[mat])
    o.data.shade_smooth()
    o['studio'] = 1
    return o


def scan_wave(M, dists=(0.26, 0.44, 0.64), half=20.0, name='scan_wave'):
    """Render-only pulse leaving the scanner: thin glowing rings across a cone around the
    scan direction, the way the PULSE SCAN cone reads in the game (M: the emitter's world
    frame, +Y the scan direction, the apex at its origin)."""
    out = []
    for k, d in enumerate(dists):
        o = torus((0.0, d, 0.0), 'Y', d * math.tan(math.radians(half)), 0.0048 - 0.0009 * k,
                  segs=48, rsegs=8, mat=LIGHT, group=None)
        xform(o, M)
        o.name = '%s_%d' % (name, k)
        o['studio'] = 1
        out.append(o)
    return out


def row_layout(groups, gap, riders=None):
    """Shift each group of objects along X so they stand left to right with `gap` meters
    between their bounding boxes, the row centered on x = 0 and every group on y = 0.
    riders[i]: objects that move with group i but do not count for its extent."""
    riders = riders or [[] for _ in groups]
    ext = []
    for objs in groups:
        lo, hi = bounds(L.eval_points(objs))
        ext.append((lo, hi))
    total = sum(hi.x - lo.x for lo, hi in ext) + gap * (len(ext) - 1)
    x = -total / 2.0
    for objs, extra, (lo, hi) in zip(groups, riders, ext):
        move_objs(objs + extra, Matrix.Translation((x - lo.x, -(lo.y + hi.y) * 0.5, 0.0)))
        x += (hi.x - lo.x) + gap


def shoot(path, objs, direction, lens=50.0, margin=0.86, ortho=False, scale=1.9, back=2.4,
          key=1.0, samples=160, floor_z=0.0):
    """Frame objs from `direction`, put the sweep and the lights around them and render."""
    L.setup_render(samples=samples, res=RES, exposure=EXPOSURE)
    pts = L.eval_points(objs)
    lo, hi = bounds(pts)
    c = (lo + hi) * 0.5
    cam = L.make_camera('shot_cam', (0.0, 0.0, 0.0), c, lens=lens)
    L.fit_camera(cam, pts, c, direction, lens, ASPECT, margin=margin, ortho=ortho)
    h = Vector((direction.x, direction.y, 0.0)).normalized()
    L.studio_world()
    L.cyclorama((c.x, c.y), h, width=40.0, back=back, radius=1.6, albedo=BACKDROP,
                floor_z=floor_z)
    L.studio_lights(c, h, scale=scale, key=key)
    L.render_to(path)
    L.log('rendered', path)
    return path


# ----- third person -----

HERO_FEET = {-1: (-0.170, 0.120, 14.0, 0.0), 1: (0.190, -0.190, 24.0, 0.0)}


def hero_pose():
    """Left foot forward, weight on the right leg, left fist on the hip, the scanner
    forearm raised ahead with the fan turned out to the camera, head turned to it."""
    p = body(P(px=-0.030, py=0.010, pz=-0.040, hy=-12.0, hp=5.0, hr=3.0, sp=3.0, sr=-1.5,
               cy=8.0, cp=2.0, cr=-2.0, ey=-30.0, ep=4.0, er=4.0,
               rf=55.0, ra=18.0, rt=30.0, re=70.0, rw=-8.0, rs=4.0),
             feet=HERO_FEET)
    hand_on_hip(p)
    return p


def render_hero(path, samples):
    L.clear_studio()
    objs = list(snapshot(hero_pose(), tag='hero').values())
    shoot(path, objs, cam_dir(62.0, 2.0), lens=65.0, margin=0.92, samples=samples)
    L.clear_studio()


def render_turnaround(path, samples):
    """Rest pose (A-pose) from the front, the right side and the back, orthographic."""
    L.clear_studio()
    groups = []
    for i, yaw in enumerate((0.0, 90.0, 180.0)):
        M = Matrix.Rotation(math.radians(yaw), 4, 'Z')
        groups.append(list(snapshot(new_pose(), M, tag='turn%d' % i).values()))
    row_layout(groups, 0.16)
    objs = [o for g in groups for o in g]
    shoot(path, objs, cam_dir(0.0, 4.0), ortho=True, margin=0.93, scale=2.6, back=2.2,
          samples=samples)
    L.clear_studio()


def widest_stride(fn, dur):
    """Time of the widest stride with a foot on the ground."""
    best, bt = -1.0, 0.0
    for i in range(int(round(dur * L.FPS))):
        t = i / L.FPS
        p = fn(t)
        a, b = p.head('foot_L'), p.head('foot_R')
        if min(a.z, b.z) > A.ankle[1].z + 0.03:
            continue
        d = abs(a.y - b.y)
        if d > best:
            best, bt = d, t
    return bt


POSE_SHOTS = [  # clip, time (s) or None for the widest stride, yaw of the copy (deg), lift (m)
    ('run', None, 62.0, 0.0),
    ('slide', 0.0, 66.0, 0.0),
    ('ability', 0.30, 40.0, 0.0),
    ('zipline_hang', 0.5, 32.0, 0.22),
]


def render_poses(path, samples, poses):
    L.clear_studio()
    groups, riders = [], []
    for i, (name, t, yaw, lift) in enumerate(POSE_SHOTS):
        fn, dur, loop = poses[name]
        if t is None:
            t = widest_stride(fn, dur)
        M = Matrix.Translation((0.0, 0.0, lift)) @ Matrix.Rotation(math.radians(yaw), 4, 'Z')
        parts = snapshot(fn(t), M, tag='pose%d' % i)
        objs = list(parts.values())
        extra = []
        if name == 'zipline_hang':
            # the line, sloping down ahead: it runs on out of the picture to the right and
            # stops short of the neighbor on the left (it does not count for the spacing)
            slope = math.tan(math.radians(4.0))
            a = M @ (ZIP_GRIP + Vector((0.0, -2.4, -2.4 * slope)))
            b = M @ (ZIP_GRIP + Vector((0.0, 0.65, 0.65 * slope)))
            extra.append(rod(a, b, 0.0075, STEEL, name='zip_line', segs=20))
        if name == 'ability':
            # the pulse on its way out of the fan (render only)
            objs += scan_wave(M @ TP.empties['emitter'].matrix_world)
        L.log('  pose %s at %.3f s' % (name, t))
        groups.append(objs)
        riders.append(extra)
    bpy.context.view_layer.update()
    row_layout(groups, 0.22, riders)
    objs = [o for g in groups for o in g]
    shoot(path, objs, cam_dir(0.0, 7.0), lens=50.0, margin=0.90, scale=2.6, back=2.6,
          samples=samples)
    L.clear_studio()


# ----- first person -----

VM_FOV43 = 72.0          # src/render/viewmodel.ts: viewmodel fov on the 4:3 basis


def _proxy_part(name, bm, M, mat, bevel=0.003):
    me = bpy.data.meshes.new(name)
    bm.transform(M)
    bm.to_mesh(me)
    bm.free()
    o = L.link(bpy.data.objects.new(name, me))
    o.data.materials.append(mat)
    if bevel > 0.0:
        b = o.modifiers.new('bevel', 'BEVEL')
        b.width = bevel
        b.segments = 2
        b.limit_method = 'ANGLE'
        b.harden_normals = True
    for f in me.polygons:
        f.use_smooth = True
    o['proxy'] = 1
    return o


def _proxy_box(name, M, size, mat, bevel=0.003):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bm.transform(Matrix.Diagonal((size[0], size[1], size[2], 1.0)))
    return _proxy_part(name, bm, M, mat, bevel)


def _proxy_cyl(name, M, r, h, mat, segs=24, bevel=0.002):
    """Cylinder along the local Y of M, centered on its origin."""
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=h)
    bm.transform(Matrix.Rotation(-math.pi / 2.0, 4, 'X'))
    return _proxy_part(name, bm, M, mat, bevel)


def proxy_weapon():
    """Plain gray stand-in rifle fitted to the default first-person layout: the pistol grip
    runs through the right hand's grip point along its grip axis and a vertical foregrip
    through the left hand's support point."""
    mat = L.studio_material('proxy_gray', (0.11, 0.11, 0.115), 0.6)
    Fr, Fl = FP.frames['hand_R'], FP.frames['hand_L']
    gc = Fr @ Vector((FP_GRIP['center'][0], FP_GRIP['center'][1], 0.0))
    rk = math.radians(FP_GRIP['rake'])
    ga = (Fr.to_3x3() @ Vector((0.0, math.sin(rk), math.cos(rk)))).normalized()
    sc = Fl @ Vector((-FP_SUPPORT['center'][0], FP_SUPPORT['center'][1], 0.0))
    f = Vector((sc.x - gc.x, sc.y - gc.y, 0.0)).normalized()     # weapon forward
    up = Vector((0.0, 0.0, 1.0))
    R = L.basis(f.cross(up), f, up)                               # x right, y fwd, z up

    def at(p):
        return Matrix.Translation(p) @ R.to_4x4()

    zb = gc.z + 0.100                                   # bore height
    base = Vector((gc.x, gc.y, zb))
    y0, y1 = 0.140, (sc - gc).dot(f) + 0.075            # handguard span ahead of the grip
    bx, cy = _proxy_box, _proxy_cyl
    out = [
        bx('proxy_receiver', at(base + f * 0.020 - up * 0.010), (0.046, 0.240, 0.066), mat),
        bx('proxy_rail', at(base + f * 0.040 + up * 0.030), (0.024, 0.200, 0.010), mat),
        bx('proxy_sight', at(base - f * 0.060 + up * 0.044), (0.028, 0.036, 0.022), mat),
        bx('proxy_handguard', at(base + f * ((y0 + y1) / 2.0) - up * 0.004),
           (0.048, y1 - y0, 0.054), mat),
        cy('proxy_barrel', at(base + f * (y1 + 0.045)), 0.011, 0.09, mat),
        cy('proxy_muzzle', at(base + f * (y1 + 0.100)), 0.016, 0.040, mat),
        bx('proxy_mag', at(base + f * 0.100 - up * 0.105) @
           Matrix.Rotation(math.radians(8.0), 4, 'X'), (0.028, 0.058, 0.120), mat),
        bx('proxy_stock', at(base - f * 0.200 - up * 0.022), (0.036, 0.180, 0.052), mat),
    ]

    def along(axis, a, b):
        """Frame with local +Y along axis, centered between a and b."""
        x = f.cross(axis).normalized()
        return Matrix.Translation((a + b) * 0.5) @ L.basis(x, axis, x.cross(axis)).to_4x4()

    # pistol grip along the hand's grip axis, from below the fist up into the receiver
    top = gc + ga * ((zb - 0.040 - gc.z) / ga.z)
    bot = gc - ga * 0.058
    out.append(_proxy_box('proxy_grip', along(ga, top, bot),
                          (2.0 * FP_GRIP['ax'], (top - bot).length, 2.0 * FP_GRIP['ay']), mat))
    # vertical foregrip through the support point, up to the handguard
    sa = (Fl.to_3x3() @ Vector((0.0, 0.0, 1.0))).normalized()
    ftop = sc + sa * ((zb - 0.030 - sc.z) / sa.z)
    fbot = sc - sa * 0.060
    out.append(_proxy_cyl('proxy_foregrip', along(sa, ftop, fbot), FP_SUPPORT['ax'] * 0.95,
                          (ftop - fbot).length, mat))
    return out


# player's view inset (pixels): the lower right part of the screen (center x, y from the top
# left, as fractions of the screen; width fraction), the screen center marked with a cross
FP_INSET = dict(size=(560, 315), pos=(1016, 561), crop=(0.64, 0.64, 0.72))


def render_fp(path, samples):
    """First-person arms on a stand-in rifle: a three-quarter studio view, with the player's
    view (camera at the eye, viewmodel field of view) inset in a corner."""
    import shutil
    import tempfile
    from mathutils.bvhtree import BVHTree
    proxy = proxy_weapon()
    objs = list(FP.meshes.values()) + proxy

    def tree(o):
        M = o.matrix_world
        return BVHTree.FromPolygons([M @ v.co for v in o.data.vertices],
                                    [tuple(f.vertices) for f in o.data.polygons])
    hits = [(a.name, b.name) for a in FP.meshes.values() for b in proxy
            if a.name not in ('hand_R', 'hand_L') and tree(a).overlap(tree(b))]
    L.log('  fp arms touching the stand-in rifle (hands excluded): %s' % (hits or 'none'))
    tmp = tempfile.mkdtemp(prefix='trace_fp_')
    studio_png = os.path.join(tmp, 'studio.png')
    view_png = os.path.join(tmp, 'view.png')
    lo, hi = bounds(L.eval_points(objs))
    # studio view, floating over the sweep like the armory weapons
    L.clear_studio()
    shoot(studio_png, objs, Vector((0.75, 0.50, 0.22)).normalized(), lens=70.0, margin=0.86,
          scale=0.8, back=1.4, samples=samples, floor_z=lo.z - 0.20)
    # the player's view: camera at the eye, the viewmodel field of view, cropped to the part
    # of the screen the arms are in (same perspective as the full view)
    L.clear_studio()
    L.setup_render(samples=samples, res=FP_INSET['size'], exposure=EXPOSURE)
    vfov = 2.0 * math.atan(math.tan(math.radians(VM_FOV43) / 2.0) * 0.75)
    hfov = 2.0 * math.atan(math.tan(vfov / 2.0) * ASPECT)
    cx, cy, k = FP_INSET['crop']
    L.make_camera('fp_cam', (0.0, 0.0, 0.0), (0.0, 1.0, 0.0),
                  lens=18.0 / math.tan(hfov / 2.0) / k,
                  shift=((cx - 0.5) / k, -(cy - 0.5) / ASPECT / k))
    L.gradient_world(inner=(0.30, 0.30, 0.31), outer=(0.05, 0.05, 0.052))
    L.studio_lights((lo + hi) * 0.5, Vector((0.0, -1.0, 0.0)), scale=0.8)
    L.render_to(view_png)
    L.clear_studio()
    for o in proxy:
        bpy.data.objects.remove(o, do_unlink=True)
    w, h = FP_INSET['size']
    mark = (int(round(((0.5 - cx) / k + 0.5) * w)), int(round(((0.5 - cy) / k + 0.5) * h)))
    L.paste_inset(studio_png, view_png, path, FP_INSET['pos'], cross=mark)
    shutil.rmtree(tmp, ignore_errors=True)
    L.log('rendered', path)
    return path


def render_tp(folder, samples, poses, shots):
    show_rig(False)
    if 'hero' in shots:
        render_hero(os.path.join(folder, ID + '-hero.png'), samples)
    if 'turnaround' in shots:
        render_turnaround(os.path.join(folder, ID + '-turnaround.png'), samples)
    if 'poses' in shots:
        render_poses(os.path.join(folder, ID + '-poses.png'), samples, poses)
    show_rig(True)
    L.apply_pose(TP.arm, new_pose(), extras())


# --------------------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------------------

def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser(prog='trace.py')
    ap.add_argument('--out', default=os.path.join(REPO, 'public', 'assets', 'legends'))
    ap.add_argument('--showcase', default=os.path.join(REPO, 'docs', 'showcase', 'legends'))
    ap.add_argument('--preview', default='', help='folder for workbench previews')
    ap.add_argument('--pose', default='', help='preview a clip frame instead of the rest pose: '
                    'clip:seconds (or "hero")')
    ap.add_argument('--focus', default='', help='preview close-ups around x,y,z,radius')
    ap.add_argument('--explain', default='', help='debug intersections: clip:seconds:partA,partB'
                    ' (several separated by ";")')
    ap.add_argument('--samples', type=int, default=160)
    ap.add_argument('--no-render', action='store_true')
    ap.add_argument('--only', default='')
    ap.add_argument('--report', action='store_true', help='print triangles per part')
    ap.add_argument('--clips', default='', help='comma separated clip names (default: all)')
    ap.add_argument('--sheets', default='', help='folder for clip contact sheets')
    ap.add_argument('--shots', default=','.join(SHOTS),
                    help='comma separated renders: ' + ', '.join(SHOTS))
    return ap.parse_args(argv)


def main():
    args = parse_args()
    t0 = time.time()
    only = {x for x in args.only.split(',') if x}

    def want(step):
        return not only or step in only

    build_tp(report=args.report)
    anim_setup()
    poses = clip_poses()
    keep = [c for c in args.clips.split(',') if c]
    if keep:
        poses = {k: v for k, v in poses.items() if k in keep}
    if args.explain:
        for item in args.explain.split(';'):
            name, t, parts = item.split(':')
            ga, gb = parts.split(',')
            L.log('explain %s at %s s:' % (name, t))
            explain_overlap(clip_poses()[name][0](float(t)), ga, gb)
        return
    if args.sheets or args.preview:
        for name, (fn, dur, loop) in poses.items():
            if args.sheets:
                clip_sheet(args.sheets, name, fn, dur)
                L.log('sheet', name)
        if args.preview:
            tag = 'rest'
            if args.pose == 'hero':
                L.apply_pose(TP.arm, hero_pose(), extras())
                tag = 'hero'
            elif args.pose:
                name, t = args.pose.split(':')
                L.apply_pose(TP.arm, clip_poses()[name][0](float(t)), extras())
                tag = '%s_%s' % (name, t)
            if args.focus:
                x, y, z, r = (float(v) for v in args.focus.split(','))
                preview(args.preview, tag=tag + '_focus', views=('front', 'side_r', 'q34', 'top'),
                        focus=((x, y, z), r), res=(800, 800))
            else:
                preview(args.preview, tag=tag)
        L.log('done in %.1fs' % (time.time() - t0))
        return
    tp_path = os.path.join(args.out, ID + '.glb')
    fp_path = os.path.join(args.out, ID + '_fp_arms.glb')
    fp_json = os.path.join(args.out, ID + '_fp_arms.json')
    shots = {s for s in args.shots.split(',') if s}
    renders = want('renders') and not args.no_render
    if want('tp'):
        export_tp(tp_path, poses)
    if renders and shots & {'hero', 'turnaround', 'poses'}:
        render_tp(args.showcase, args.samples, poses, shots)
    if want('fp') or (renders and 'fp' in shots):
        build_fp()
        if want('fp'):
            export_fp(fp_path, fp_json)
        if renders and 'fp' in shots:
            render_fp(os.path.join(args.showcase, ID + '-fp-arms.png'), args.samples)
    problems = []
    if want('verify'):
        problems += verify_tp(tp_path, poses)[1]
        problems += verify_fp(fp_path, fp_json)
    L.log('done in %.1fs, %d problem(s)' % (time.time() - t0, len(problems)))


if __name__ == '__main__':
    main()
