"""
SALVO - artillery spotter with a shoulder launcher, the ASSAULT legend of DRIFTLINE.

A stocky 1.80 m soldier in a hard-surface armored suit built from rigid parts: red-coral
plates over dark gunmetal fatigues, warm gray webbing and amber lights. A rounded helmet with
one wide amber-red visor band and a short antenna on its left side. On the back a swivel arm
carries a box launcher with four round tubes (2 x 2) that rises over the right shoulder; for
the smoke launcher it swings forward over the shoulder and fires. A chest rig with a row of
smoke canister pouches, knee pads, heavy boots and the barrage marker beacon clipped to the
belt.

Builds everything from nothing (Blender 4.5 LTS, bpy only):
  public/assets/legends/salvo.glb            third person: the 20-bone armature of every
                                             legend, rigid parts parented to bones, 12 clips
  public/assets/legends/salvo_fp_arms.glb    first-person arms for 2-bone IK
  public/assets/legends/salvo_fp_arms.json   segment lengths, grip / support points, names
  docs/showcase/legends/salvo-hero.png       3/4 hero shot
  docs/showcase/legends/salvo-turnaround.png front, side, back
  docs/showcase/legends/salvo-poses.png      run, slide, ability, zipline_hang
  docs/showcase/legends/salvo-fp-arms.png    first-person arms (only with --shots ...,fp)

Run from the repository root (see tools/blender/legends/README.md):
  blender -b --factory-startup -P tools/blender/legends/salvo.py -- [options]

The launcher
  One rigid node, salvo_launcher, a child of the chest bone. It turns about a single lateral
  hinge (its local X) on a mast behind the right shoulder: 0 degrees is stowed (tubes up, the
  pod on the back rising over the shoulder), about 90 degrees is deployed (the pod sits over
  the shoulder, tubes forward). The hinge is behind and above the shoulder and the pod hangs
  off the swing arm on its far side, so the whole sweep passes over the shoulder plate and
  beside the helmet. The canisters leave along the salvo_muzzle empty (a child of the
  launcher node).

The first-person arms are SALVO's arms posed on the shared reference body (the proportions of
tether.py), so every legend's arms load into the same default camera-space layout.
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
from legend_common import (box, boolean, circle, fillet, loft, prism, rot,  # noqa: E402
                           rrect, sweep, xform)

ID = 'salvo'
REPO = L.REPO

# --------------------------------------------------------------------------------------
# Palette (sRGB hex, converted to linear in the materials)
# --------------------------------------------------------------------------------------

ARMOR = 'salvo_armor'       # red-coral armor plates (#ff4f5e family)
FATIGUE = 'salvo_fatigue'   # dark gunmetal fatigues under the plates, boot soles
FRAME = 'salvo_frame'       # gunmetal hard parts: joints, frames, launcher arm, boots
STRAP = 'salvo_strap'       # warm gray webbing: chest rig, belt, pouches, straps
STEEL = 'salvo_steel'       # axles, buckles, antenna, canister bodies
VISOR = 'salvo_visor'       # amber-red emissive visor band
LIGHT = 'salvo_light'       # amber emissive lights

MATERIALS = {
    ARMOR: dict(hex_color='#e43a4a', metallic=0.0, roughness=0.40),
    FATIGUE: dict(hex_color='#30353c', metallic=0.0, roughness=0.74),
    FRAME: dict(hex_color='#454b54', metallic=0.55, roughness=0.40),
    STRAP: dict(hex_color='#8b8276', metallic=0.0, roughness=0.84),
    STEEL: dict(hex_color='#8a9098', metallic=1.0, roughness=0.32),
    VISOR: dict(hex_color='#ff6a1e', metallic=0.0, roughness=0.18, emission='#ff6a1e',
                strength=2.4),
    LIGHT: dict(hex_color='#ffae3a', metallic=0.0, roughness=0.30, emission='#ffae3a',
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
# Skeleton (Blender space: character faces -Y, left = +X, feet on z=0)
# --------------------------------------------------------------------------------------

FWD = Vector((0.0, -1.0, 0.0))
UP = Vector((0.0, 0.0, 1.0))

UPPER_ARM = 0.31
FOREARM = 0.32
HAND = 0.19

BONES = ['root', 'hips', 'spine', 'chest', 'neck', 'head',
         'shoulder_L', 'upperarm_L', 'forearm_L', 'hand_L',
         'shoulder_R', 'upperarm_R', 'forearm_R', 'hand_R',
         'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']

# SALVO: 1.80 m to the top of the helmet, short legs, a long broad torso, broad shoulders.
# The arm segments keep the lengths every legend shares (the first-person arms use them).
BODY = dict(
    hips=((0.0, 0.0, 0.925), (0.0, 0.0, 1.035)),
    spine=((0.0, 0.0, 1.035), (0.0, 0.006, 1.215)),
    chest=((0.0, 0.006, 1.215), (0.0, 0.0, 1.490)),
    neck=((0.0, 0.0, 1.490), (0.0, -0.010, 1.585)),
    head=((0.0, -0.010, 1.585), (0.0, -0.010, 1.755)),
    shoulder_pivot=(0.046, 0.010, 1.452), shoulder_tail=0.205,
    shoulder_joint=(0.234, 0.014, 1.442),
    hip_joint=(0.108, 0.0, 0.902), knee=(0.112, -0.004, 0.502),
    abduct=36.0, swing=5.0, elbow=15.0, wrist=4.0, knee_bend=4.0,
    arm=(UPPER_ARM, FOREARM, HAND), leg=(0.405, 0.400, 0.180), toe=(0.17, 0.050),
)
# the shared first-person reference body: the proportions of tether.py's skeleton(), so the
# arms come in the same default camera-space layout as tether_fp_arms
REF_BODY = dict(
    hips=((0.0, 0.0, 0.990), (0.0, 0.0, 1.100)),
    spine=((0.0, 0.0, 1.100), (0.0, 0.006, 1.290)),
    chest=((0.0, 0.006, 1.290), (0.0, 0.0, 1.575)),
    neck=((0.0, 0.0, 1.575), (0.0, -0.012, 1.672)),
    head=((0.0, -0.012, 1.672), (0.0, -0.012, 1.860)),
    shoulder_pivot=(0.040, 0.005, 1.535), shoulder_tail=0.190,
    shoulder_joint=(0.205, 0.010, 1.525),
    hip_joint=(0.100, 0.0, 0.965), knee=(0.104, -0.004, 0.525),
    abduct=38.0, swing=5.0, elbow=15.0, wrist=4.0, knee_bend=4.0,
    arm=(0.31, 0.32, 0.19), leg=(0.44, 0.435, 0.20), toe=(0.19, 0.052),
)

THIGH, SHIN, FOOT = BODY['leg']
SHOULDER_PIVOT = BODY['shoulder_pivot']
SHOULDER_JOINT = BODY['shoulder_joint']
HIP_JOINT = BODY['hip_joint']
REST_ELBOW = BODY['elbow']
REST_KNEE = BODY['knee_bend']


def _ortho_z(y, z_hint):
    y = Vector(y).normalized()
    z = Vector(z_hint) - y * Vector(z_hint).dot(y)
    return z.normalized()


def arm_chain(side, D=BODY):
    """Rest frames of upperarm, forearm and hand for side +1 (left) or -1 (right):
    name -> (head, y_axis, z_axis, length). The three share local X (the elbow hinge)."""
    s = side
    jx, jy, jz = D['shoulder_joint']
    S = Vector((jx * s, jy, jz))
    ab = math.radians(D['abduct'])
    sw = math.radians(D['swing'])
    d = Vector((s * math.sin(ab) * math.cos(sw), -math.sin(sw), -math.cos(ab) * math.cos(sw)))
    d.normalize()
    zu = _ortho_z(d, FWD)
    xu = d.cross(zu)
    yf = Quaternion(xu, math.radians(D['elbow'])) @ d
    zf = xu.cross(yf)
    ua, fa, ha = D['arm']
    E = S + d * ua
    yh = Quaternion(xu, math.radians(D['wrist'])) @ yf
    zh = xu.cross(yh)
    Wr = E + yf * fa
    sfx = 'L' if s > 0 else 'R'
    return {
        'upperarm_' + sfx: (S, d, zu, ua),
        'forearm_' + sfx: (E, yf, zf, fa),
        'hand_' + sfx: (Wr, yh, zh, ha),
    }


def leg_chain(side, D=BODY):
    s = side
    hx, hy, hz = D['hip_joint']
    kx, ky, kz = D['knee']
    H = Vector((hx * s, hy, hz))
    K = Vector((kx * s, ky, kz))
    th, sh, fo = D['leg']
    yt = (K - H).normalized()
    zt = _ortho_z(yt, FWD)
    xt = yt.cross(zt)
    ys = Quaternion(xt, math.radians(-D['knee_bend'])) @ yt
    zs = xt.cross(ys)
    A = H + yt * th + ys * sh
    tl, td = D['toe']
    toe = Vector((math.sin(math.radians(4.0)) * s * tl, -tl, -td))
    yfo = toe.normalized()
    zfo = _ortho_z(yfo, UP)
    sfx = 'L' if s > 0 else 'R'
    return {
        'thigh_' + sfx: (H, yt, zt, th),
        'shin_' + sfx: (H + yt * th, ys, zs, sh),
        'foot_' + sfx: (A, yfo, zfo, fo),
    }


def skeleton(D=BODY):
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
    for n, par in (('hips', 'root'), ('spine', 'hips'), ('chest', 'spine'), ('neck', 'chest'),
                   ('head', 'neck')):
        a, b = D[n]
        seg(n, par, a, b)
    for s, sfx in ((1, 'L'), (-1, 'R')):
        px, py, pz = D['shoulder_pivot']
        seg('shoulder_' + sfx, 'chest', (px * s, py, pz), (D['shoulder_tail'] * s, py, pz))
        chain = arm_chain(s, D)
        parent = 'shoulder_' + sfx
        for name in ('upperarm_', 'forearm_', 'hand_'):
            n = name + sfx
            head, y, z, length = chain[n]
            add(n, parent, head, y, z, length)
            parent = n
    for s, sfx in ((1, 'L'), (-1, 'R')):
        chain = leg_chain(s, D)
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
    axis; stations as in loft_se."""
    rings = []
    n = nseg(n)
    for w, a, b, e, cu, cv in stations:
        outer = se_ring(a + grow, b + grow, e, n, t0, t1)
        inner = se_ring(max(a + grow - thick, 1e-3), max(b + grow - thick, 1e-3), e, n, t0, t1)
        rings.append(_ring(axis, w, cu, cv, outer + inner[::-1]))
    return loft(rings, **kw)


def se_band(stations, n, thick, axis='Z', grow=0.0, **kw):
    """Closed band: a superellipse tube with a wall `thick`, lofted through stations (a
    belt, a strap around a limb, a collar)."""
    n = nseg(n)
    outer, inner = [], []
    for w, a, b, e, cu, cv in stations:
        outer.append(_ring(axis, w, cu, cv, se_ring(a + grow, b + grow, e, n)))
        inner.append(_ring(axis, w, cu, cv, se_ring(max(a + grow - thick, 1e-3),
                                                     max(b + grow - thick, 1e-3), e, n)))
    return loft(outer + inner[::-1], closed=True, **kw)


def station_at(st, w):
    """Interpolated (a, b, e, cu, cv) of a station list at w (clamped to its ends)."""
    if w <= st[0][0]:
        return tuple(st[0][1:])
    for i in range(len(st) - 1):
        if st[i][0] <= w <= st[i + 1][0]:
            t = (w - st[i][0]) / (st[i + 1][0] - st[i][0])
            return tuple(L.lerp(st[i][k], st[i + 1][k], t) for k in range(1, 6))
    return tuple(st[-1][1:])


def se_depth(a, b, e, u):
    """Half depth of a superellipse (half axes a, b) at offset u along its a axis."""
    k = 1.0 - min(1.0, abs(u / a)) ** e
    return b * k ** (1.0 / e)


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


def aim_x(d):
    q = Vector((1, 0, 0)).rotation_difference(Vector(d).normalized())
    return q.to_matrix().to_4x4()


def torus(c, axis, R, r, segs=24, rsegs=8, **kw):
    prof = [(R + r * math.cos(2 * math.pi * i / rsegs), r * math.sin(2 * math.pi * i / rsegs))
            for i in range(rsegs)]
    kw.setdefault('bw', 0.0)
    return revolve(prof, segs, axis=axis, c=c, closed=True, **kw)


def stripe(surface, cutter_center, cutter_size, **kw):
    """Accent stripe: a slightly grown copy of a surface intersected with a box."""
    cut = box(cutter_center, cutter_size, group=None, mat=FRAME)
    boolean(surface, cut, op='INTERSECT')
    L.tag(surface, **kw)
    return surface


def ribbon(points, outward, width, thick, n=3, rad=0.02, **kw):
    """Flat strap along a 3D path: `outward` gives the direction its face looks at each
    (smoothed) path point (a function of the point)."""
    pts = L.fillet_path([Vector(p) for p in points], rad, n=n)
    rings = []
    for i, p in enumerate(pts):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == len(pts) - 1:
            t = pts[-1] - pts[-2]
        else:
            t = (pts[i + 1] - pts[i - 1])
        t.normalize()
        nrm = Vector(outward(p))
        nrm = (nrm - t * nrm.dot(t)).normalized()
        w = t.cross(nrm).normalized()
        hw, ht = width * 0.5, thick * 0.5
        rings.append([p - w * hw - nrm * ht, p + w * hw - nrm * ht, p + w * hw + nrm * ht,
                      p - w * hw + nrm * ht])
    kw.setdefault('ba', 40.0)
    return loft(rings, **kw)


def bar(a, b, r, segs=10, **kw):
    """Round bar from a to b (world space)."""
    a, b = Vector(a), Vector(b)
    d = b - a
    o = cyl(r, 0.0, d.length, segs, axis='Y', **kw)
    return xform(o, Matrix.Translation(a) @ aim_y(d))


# --------------------------------------------------------------------------------------
# Head and neck (world space)
# --------------------------------------------------------------------------------------

HELMET_ST = [  # z, half width, half depth, exponent, cx, cy
    (1.580, 0.084, 0.098, 2.3, 0.0, 0.016),
    (1.596, 0.100, 0.114, 2.4, 0.0, 0.010),
    (1.624, 0.111, 0.124, 2.5, 0.0, 0.004),
    (1.665, 0.115, 0.129, 2.5, 0.0, 0.000),
    (1.715, 0.114, 0.128, 2.5, 0.0, -0.002),
    (1.750, 0.107, 0.121, 2.4, 0.0, -0.002),
    (1.774, 0.091, 0.104, 2.3, 0.0, 0.000),
    (1.789, 0.067, 0.078, 2.2, 0.0, 0.003),
    (1.797, 0.036, 0.043, 2.1, 0.0, 0.005),
    (1.800, 0.010, 0.012, 2.0, 0.0, 0.006),
]
VISOR_Z0, VISOR_Z1 = 1.656, 1.704     # the visor band
VISOR_T = 0.32         # the band runs from t = pi + VISOR_T to 2 pi - VISOR_T (front, both sides)
EAR = (0.014, 1.684)   # ear modules (y, z) on both sides of the helmet
ANTENNA_TIP = Vector((0.128, 0.074, 1.826))


def helmet_station(z, grow=0.0):
    """Helmet section at height z -> (a, b, e, cy)."""
    a, b, e, cx, cy = station_at(HELMET_ST, z)
    return a + grow, b + grow, e, cy


def helmet_front(x, z, grow=0.0):
    """y of the helmet's front surface at (x, z)."""
    a, b, e, cy = helmet_station(z, grow)
    return cy - se_depth(a, b, e, x)


def build_head():
    g = 'head'
    shell = loft_se(HELMET_ST, 32, axis='Z', mat=ARMOR, group=g, bw=0.004, bs=2, ba=40.0)
    # visor groove: a C band around the face, 9 mm deep, with crisp edges
    st = []
    for z in (VISOR_Z0, VISOR_Z1):
        a, b, e, cy = helmet_station(z)
        st.append((z, a + 0.02, b + 0.02, e, 0.0, cy))
    cut = cshell(st, 44, math.pi + VISOR_T, 2 * math.pi - VISOR_T, 0.029, axis='Z', group=None,
                 mat=FRAME)
    boolean(shell, cut, pre_bevel=True)
    # the emissive band in the groove, 5 mm under the shell surface
    st = []
    for z in (VISOR_Z0 + 0.0008, VISOR_Z1 - 0.0008):
        a, b, e, cy = helmet_station(z)
        st.append((z, a - 0.005, b - 0.005, e, 0.0, cy))
    cshell(st, 44, math.pi + VISOR_T + 0.012, 2 * math.pi - VISOR_T - 0.012, 0.006, axis='Z',
           mat=VISOR, group=g, bw=0.0, bs=0)
    # gunmetal jaw plate over the lower face with two small grilles
    st = []
    for z in (1.588, 1.618, 1.648):
        a, b, e, cy = helmet_station(z)
        st.append((z, a + 0.005, b + 0.006, e, 0.0, cy))
    cshell(st, 36, math.pi + 0.62, 2 * math.pi - 0.62, 0.016, axis='Z', mat=FRAME, group=g,
           bw=0.003, bs=1)
    y = helmet_front(0.0, 1.617, 0.006)
    obox((0.0, y - 0.005, 1.617), (0.016, 0.012, 0.050), mat=FRAME, group=g, bw=0.003, bs=1)
    for sx in (-1.0, 1.0):
        for z in (1.604, 1.616, 1.628):
            x = 0.040 * sx
            yy = helmet_front(x, z, 0.006)
            ang = math.atan2(x, 0.07)
            obox((x, yy - 0.001, z), (0.026, 0.006, 0.0055), R=Matrix.Rotation(ang, 3, 'Z'),
                 mat=FATIGUE, group=g, bw=0.0015, bs=1)
    # gunmetal crest over the top, front to back
    crest = loft_se(HELMET_ST, 32, axis='Z', grow=0.0018, group=g, mat=FRAME)
    stripe(crest, (0.0, 0.0, 1.80), (0.024, 0.32, 0.17), group=g, bw=0.001, bs=1)
    # ear modules; the left one carries the antenna
    ey, ez = EAR
    for sx in (-1.0, 1.0):
        a, b, e, cy = helmet_station(ez)
        cyl(0.031, (a - 0.006) * sx, (a + 0.013) * sx, 20, axis='X', c=(0.0, ey, ez), mat=FRAME,
            group=g, bw=0.003, bs=1)
        cyl(0.018, (a + 0.010) * sx, (a + 0.017) * sx, 14, axis='X', c=(0.0, ey, ez), mat=STEEL,
            group=g, bw=0.0015, bs=1)
    a, b, e, cy = helmet_station(ez)
    base = Vector((a + 0.006, ey + 0.016, ez + 0.020))
    d = ANTENNA_TIP - base
    bar(base - d.normalized() * 0.010, base + d * 0.22, 0.0085, 12, mat=FRAME, group=g, bw=0.002,
        bs=1)
    bar(base, ANTENNA_TIP, 0.0032, 8, mat=STEEL, group=g, bw=0.0)
    sphere(tuple(ANTENNA_TIP), 0.0068, segs=10, rings=5, mat=LIGHT, group=g)
    # amber tally light at the back, neck seal ring under the helmet
    a, b, e, cy = helmet_station(1.650)
    obox((0.0, cy + b + 0.0005, 1.650), (0.034, 0.006, 0.009), mat=LIGHT, group=g, bw=0.0015, bs=1)
    tube(0.070, 0.058, 1.574, 1.592, 24, axis='Z', mat=FRAME, group=g, bw=0.003, bs=1)


def build_neck():
    """A short, thick neck seal: two gunmetal rings between the collar and the helmet."""
    g = 'neck'
    cyl(0.056, 1.470, 1.600, 20, axis='Z', mat=FATIGUE, group=g, bw=0.002, bs=1)
    for z in (1.530, 1.556):
        cyl(0.063, z - 0.008, z + 0.008, 22, axis='Z', mat=FRAME, group=g, bw=0.003, bs=1)


# --------------------------------------------------------------------------------------
# Torso: chest with the chest rig, the backpack frame and the launcher mast; the launcher;
# the abdomen; the pelvis with the belt; the marker beacon
# --------------------------------------------------------------------------------------

CHEST_ST = [  # z, a, b, e, cx, cy (fatigue core)
    (1.182, 0.136, 0.104, 2.6, 0.0, 0.010),
    (1.225, 0.164, 0.114, 2.8, 0.0, 0.008),
    (1.295, 0.184, 0.124, 3.0, 0.0, 0.006),
    (1.360, 0.182, 0.128, 3.0, 0.0, 0.006),
    (1.418, 0.158, 0.124, 3.0, 0.0, 0.008),
    (1.462, 0.128, 0.110, 2.8, 0.0, 0.010),
    (1.500, 0.094, 0.086, 2.6, 0.0, 0.012),
]


PLATE_GROW = 0.010      # the armor plates stand this far off the core
PLATE_Z = (1.300, 1.340, 1.385, 1.428, 1.462, 1.480)      # front plate stations
BACK_Z = (1.292, 1.340, 1.390, 1.434, 1.466, 1.480)       # back plate stations
POUCH_X = (-0.108, -0.036, 0.036, 0.108)    # smoke canister pouches on the chest rig
POUCH_R = 0.027
CAN_R = 0.0215
PACK = dict(z0=1.245, z1=1.445, w=0.224, y0=0.141, d=0.046)   # backpack frame on the back
# launcher swivel: the hinge axis runs along X through LAUNCHER_H; the bearing (chest) spans
# HINGE_X, the hub (launcher) continues outward from it
LAUNCHER_H = Vector((-0.121, 0.160, 1.548))
HINGE_X = (-0.106, -0.134)
POD_W = 0.155            # square section of the launcher pod
POD_LEN = 0.26           # pod length along the tubes
POD_X = -0.235           # pod center x
POD_OFF = (0.130, 0.110)  # pod center from the hinge when stowed: back, up
POD_C = Vector((POD_X, LAUNCHER_H.y + POD_OFF[0], LAUNCHER_H.z + POD_OFF[1]))
TUBE_R = 0.0265          # bore radius (53 mm canisters)
TUBE_PITCH = 0.068       # tube spacing (2 x 2)


def chest_station(z, grow=0.0):
    a, b, e, cx, cy = station_at(CHEST_ST, z)
    return (z, a + grow, b + grow, e, cx, cy)


def chest_front(x, z, grow=0.0):
    """y of the front surface of the chest core (grown by `grow`) at (x, z)."""
    a, b, e, cx, cy = station_at(CHEST_ST, z)
    return cy - se_depth(a + grow, b + grow, e, x)


def plate_front(x, z, grow=0.0):
    """y of the outer surface of the front armor plate at (x, z)."""
    return chest_front(x, z, PLATE_GROW + grow)


def pouch_y(x):
    """Pouch center y: on the chest rig band, its canister clear of the plate above."""
    band = chest_front(x, 1.265, 0.012)
    return min(band - POUCH_R + 0.006, plate_front(x, 1.338) - CAN_R - 0.004)


def build_chest():
    g = 'chest'
    loft_se(CHEST_ST, 32, axis='Z', mat=FATIGUE, group=g, bw=0.004, bs=2, ba=40.0)
    # front plate: two pectoral plates split by a channel, an amber status light
    st = [chest_station(z) for z in PLATE_Z]
    front = cshell(st, 28, math.pi + 0.10, 2 * math.pi - 0.10, 0.016, axis='Z',
                   grow=PLATE_GROW, mat=ARMOR, group=g, bw=0.006, bs=2, ba=40.0)
    boolean(front, box((0.0, -0.17, 1.40), (0.016, 0.10, 0.24), group=None, mat=FRAME),
            pre_bevel=True)
    x, z = 0.120, 1.446
    y = plate_front(x, z)
    obox((x, y - 0.0012, z), (0.026, 0.005, 0.008), R=Matrix.Rotation(math.atan2(x, 0.2), 3, 'Z'),
         mat=LIGHT, group=g, bw=0.0015, bs=1)
    # back plate
    st = [chest_station(z) for z in BACK_Z]
    cshell(st, 28, 0.10, math.pi - 0.10, 0.016, axis='Z', grow=PLATE_GROW, mat=ARMOR, group=g,
           bw=0.006, bs=2, ba=40.0)
    # collar (gorget) around the base of the neck, cut lower at the back so the helmet
    # can tilt back over it
    collar = se_band([(1.466, 0.116, 0.104, 2.6, 0.0, 0.008),
                      (1.505, 0.106, 0.098, 2.6, 0.0, 0.006),
                      (1.536, 0.096, 0.092, 2.5, 0.0, 0.004)], 30, 0.020, axis='Z',
                     mat=ARMOR, group=g, bw=0.004, bs=1)
    a = math.radians(-25.0)
    boolean(collar, obox((0.0, 0.05 - 0.1 * math.sin(a), 1.508 + 0.1 * math.cos(a)),
                         (0.4, 0.4, 0.2), R=Matrix.Rotation(a, 3, 'X'), group=None, mat=FRAME),
            pre_bevel=True)
    # chest rig: a webbing band with four smoke canister pouches, two straps up to the collar
    rig = [chest_station(z) for z in (1.232, 1.265, 1.298)]
    se_band(rig, 32, 0.016, axis='Z', grow=0.012, mat=STRAP, group=g, bw=0.003, bs=1)
    for x in POUCH_X:
        y = pouch_y(x)
        cyl(POUCH_R, 1.212, 1.296, 18, axis='Z', c=(x, y, 0.0), mat=STRAP, group=g, bw=0.004,
            bs=1)
        cyl(POUCH_R + 0.0015, 1.250, 1.262, 18, axis='Z', c=(x, y, 0.0), mat=FATIGUE, group=g,
            bw=0.0, bs=0)
        cyl(CAN_R, 1.280, 1.322, 16, axis='Z', c=(x, y, 0.0), mat=STEEL, group=g, bw=0.0015,
            bs=1)
        cyl(CAN_R + 0.0008, 1.322, 1.336, 16, axis='Z', c=(x, y, 0.0), mat=ARMOR, group=g,
            bw=0.002, bs=1)
        cyl(0.0055, 1.336, 1.341, 8, axis='Z', c=(x, y, 0.0), mat=STEEL, group=g, bw=0.0)
    for sx_ in (-1.0, 1.0):
        x = 0.090 * sx_
        pts = [Vector((x, plate_front(x, z) - 0.0035, z)) for z in (1.288, 1.330, 1.380, 1.430,
                                                                     1.462)]
        ribbon(pts, lambda p: Vector((p.x * 0.4, -1.0, 0.15)), 0.032, 0.006, mat=STRAP, group=g,
               bw=0.0015, bs=1)
        z = 1.372
        y = plate_front(x, z) - 0.0075
        obox((x, y, z), (0.040, 0.006, 0.022), R=Matrix.Rotation(math.atan2(x, 0.25), 3, 'Z'),
             mat=STEEL, group=g, bw=0.002, bs=1)
    # backpack frame: a gunmetal plate with two ribs and two spare canisters strapped across
    P_ = PACK
    zc = (P_['z0'] + P_['z1']) * 0.5
    yc = P_['y0'] + P_['d'] * 0.5
    box((0.0, yc, zc), (P_['w'], P_['d'], P_['z1'] - P_['z0']), mat=FRAME, group=g, bw=0.010,
        bs=2)
    yb = P_['y0'] + P_['d']
    for sx_ in (-1.0, 1.0):
        box((0.072 * sx_, yb + 0.004, zc), (0.020, 0.010, P_['z1'] - P_['z0'] - 0.03), mat=FRAME,
            group=g, bw=0.003, bs=1)
    box((0.0, yb + 0.003, zc + 0.045), (0.110, 0.008, 0.080), mat=ARMOR, group=g, bw=0.003, bs=1)
    for z in (1.282, 1.322):
        cyl(0.019, -0.095, 0.095, 16, axis='X', c=(0.0, yb + 0.020, z), mat=STEEL, group=g,
            bw=0.0015, bs=1)
        for sx_ in (-1.0, 1.0):
            cyl(0.0195, 0.095 * sx_, 0.108 * sx_, 16, axis='X', c=(0.0, yb + 0.020, z),
                mat=ARMOR, group=g, bw=0.0015, bs=1)
    for sx_ in (-1.0, 1.0):
        box((0.050 * sx_, yb + 0.020, 1.302), (0.020, 0.044, 0.090), mat=STRAP, group=g,
            bw=0.003, bs=1)
    # launcher mast from the backpack frame to the bearing behind the right shoulder
    H = LAUNCHER_H
    prof = fillet([(P_['y0'] + 0.004, P_['z1'] - 0.020), (yb - 0.002, P_['z1'] - 0.020),
                   (H.y + 0.030, H.z - 0.020), (H.y + 0.020, H.z + 0.020),
                   (H.y - 0.020, H.z + 0.020), (H.y - 0.026, H.z - 0.030)],
                  [0.006, 0.006, 0.02, 0.012, 0.012, 0.02], n=3)
    xm = (HINGE_X[0] + HINGE_X[1]) * 0.5
    prism(prof, abs(HINGE_X[1] - HINGE_X[0]) - 0.002, axis='X', at=xm, mat=FRAME, group=g,
          bw=0.004, bs=1)
    cyl(0.037, HINGE_X[0], HINGE_X[1], 22, axis='X', c=(0.0, H.y, H.z), mat=FRAME, group=g,
        bw=0.003, bs=2)
    cyl(0.020, HINGE_X[0] + 0.004, HINGE_X[0], 14, axis='X', c=(0.0, H.y, H.z), mat=STEEL,
        group=g, bw=0.0015, bs=1)


def pod_tubes():
    """(x, y) of the four tube axes in the pod section."""
    h = TUBE_PITCH * 0.5
    return [(POD_C.x + i * h, POD_C.y + j * h) for i in (-1, 1) for j in (-1, 1)]


def build_launcher():
    """Swing arm, hub and the four-tube pod, stowed (tubes up). Group 'launcher', a node
    that turns about X through LAUNCHER_H."""
    g = 'launcher'
    H = LAUNCHER_H
    cx, cy, cz = POD_C
    hl = POD_LEN * 0.5
    top = cz + hl
    holes = [circle(x, y, TUBE_R, nseg(20)) for x, y in pod_tubes()]
    prism(rrect(cx, cy, POD_W, POD_W, 0.028, n=4), POD_LEN, axis='Z', at=cz, holes=holes,
          mat=ARMOR, group=g, bw=0.005, bs=2, ba=40.0)
    # gunmetal bands near both ends, a rear cap, a rail on the back and an amber strip
    for zc in (top - 0.032, cz - hl + 0.030):
        prism(rrect(cx, cy, POD_W + 0.006, POD_W + 0.006, 0.031, n=4), 0.024, axis='Z', at=zc,
              holes=[rrect(cx, cy, POD_W - 0.004, POD_W - 0.004, 0.026, n=4)], mat=FRAME,
              group=g, bw=0.0015, bs=1)
    box((cx, cy, cz - hl - 0.007), (POD_W - 0.012, POD_W - 0.012, 0.016), mat=FRAME, group=g,
        bw=0.004, bs=1)
    box((cx, cy + POD_W * 0.5 + 0.004, cz - 0.010), (0.050, 0.010, 0.150), mat=FRAME, group=g,
        bw=0.003, bs=1)
    box((cx - POD_W * 0.5 - 0.0012, cy - 0.036, cz + 0.040), (0.004, 0.012, 0.070), mat=LIGHT,
        group=g, bw=0.0012, bs=1)
    box((cx - POD_W * 0.5 - 0.004, cy + 0.020, cz - 0.020), (0.010, 0.030, 0.100), mat=FRAME,
        group=g, bw=0.003, bs=1)
    # tube rims, liners and the canister noses waiting in the bores
    for x, y in pod_tubes():
        tube(TUBE_R + 0.0045, TUBE_R - 0.0005, top - 0.006, top + 0.012, 20, axis='Z',
             c=(x, y, 0.0), mat=FRAME, group=g, bw=0.0015, bs=1)
        tube(TUBE_R + 0.0004, TUBE_R - 0.0030, top - 0.080, top - 0.004, 16, axis='Z',
             c=(x, y, 0.0), mat=FRAME, group=g, bw=0.0, bs=0)
        cyl(TUBE_R - 0.0032, top - 0.080, top - 0.046, 14, axis='Z', c=(x, y, 0.0), mat=STEEL,
            group=g, bw=0.0, bs=0)
        cyl(TUBE_R - 0.0032, top - 0.046, top - 0.036, 14, axis='Z', c=(x, y, 0.0), mat=ARMOR,
            group=g, bw=0.0, bs=0)
    # swing arm on the pod's inner face down to the hub on the hinge axis
    hull = L.W.circles_hull([(H.y, H.z, 0.034), (cy - 0.018, cz - 0.040, 0.054)], n=24)
    xa = cx + POD_W * 0.5 + 0.007
    prism(hull, 0.020, axis='X', at=xa, mat=FRAME, group=g, bw=0.004, bs=1)
    cyl(0.034, HINGE_X[1], xa - 0.010, 20, axis='X', c=(0.0, H.y, H.z), mat=FRAME, group=g,
        bw=0.003, bs=1)
    cyl(0.016, xa + 0.010, xa + 0.014, 12, axis='X', c=(0.0, H.y, H.z), mat=ARMOR, group=g,
        bw=0.0015, bs=1)


def muzzle_frame():
    """Center of the four tube mouths (stowed); local +Y runs out of the tubes."""
    return L.frame((POD_C.x, POD_C.y, POD_C.z + POD_LEN * 0.5 + 0.012), (1.0, 0.0, 0.0),
                   (0.0, 0.0, 1.0))


WAIST_ST = [
    (1.045, 0.136, 0.094, 2.6, 0.0, 0.006),
    (1.090, 0.150, 0.104, 2.7, 0.0, 0.004),
    (1.150, 0.152, 0.106, 2.7, 0.0, 0.004),
    (1.215, 0.146, 0.106, 2.7, 0.0, 0.008),
]


def build_waist():
    g = 'spine'
    loft_se(WAIST_ST, 28, axis='Z', mat=FATIGUE, group=g, bw=0.004, bs=2, ba=40.0)
    # segmented abdominal plates over the front, gunmetal panels on the flanks and the back
    for z0, z1 in ((1.058, 1.104), (1.112, 1.158), (1.166, 1.210)):
        st = [(z,) + station_at(WAIST_ST, z) for z in (z0, z1)]
        cshell(st, 16, math.pi + 0.58, 2 * math.pi - 0.58, 0.012, axis='Z', grow=0.008,
               mat=ARMOR, group=g, bw=0.004, bs=1)
    st = [(z,) + station_at(WAIST_ST, z) for z in (1.060, 1.135, 1.205)]
    for t0 in (-0.50, math.pi - 0.50):
        cshell(st, 10, t0, t0 + 1.0, 0.010, axis='Z', grow=0.005, mat=FRAME, group=g, bw=0.003,
               bs=1)
    cshell(st, 14, 0.62, math.pi - 0.62, 0.010, axis='Z', grow=0.005, mat=FRAME, group=g,
           bw=0.003, bs=1)


PELVIS_ST = [
    (0.842, 0.076, 0.068, 2.6, 0.0, 0.004),
    (0.880, 0.140, 0.096, 2.8, 0.0, 0.0),
    (0.940, 0.164, 0.106, 3.0, 0.0, 0.0),
    (1.000, 0.162, 0.104, 3.0, 0.0, 0.0),
    (1.058, 0.146, 0.100, 2.8, 0.0, 0.004),
]
BEACON_C = Vector((-0.208, 0.046, 0.994))   # marker beacon axis center (right hip, on the belt)


def build_pelvis():
    g = 'hips'
    loft_se(PELVIS_ST, 28, axis='Z', mat=FATIGUE, group=g, bw=0.004, bs=2, ba=40.0)
    # belt with a buckle, a pouch at the back left
    st = [(z,) + station_at(PELVIS_ST, z) for z in (0.986, 1.010, 1.034)]
    se_band(st, 32, 0.018, axis='Z', grow=0.012, mat=STRAP, group=g, bw=0.003, bs=1)
    a, b, e, cx, cy = station_at(PELVIS_ST, 1.010)
    yf = cy - b - 0.012
    obox((0.0, yf - 0.004, 1.010), (0.066, 0.010, 0.052), mat=FRAME, group=g, bw=0.004, bs=1)
    obox((0.0, yf - 0.0095, 1.010), (0.040, 0.004, 0.026), mat=STEEL, group=g, bw=0.0015, bs=1)
    yb = cy + b + 0.012
    obox((0.070, yb + 0.016, 1.000), (0.078, 0.034, 0.062), mat=STRAP, group=g, bw=0.006, bs=1)
    obox((0.070, yb + 0.034, 1.016), (0.074, 0.006, 0.032), mat=STRAP, group=g, bw=0.002, bs=1)
    # groin flap hanging from the belt: a coral plate with a gunmetal rib on a gunmetal backing
    back = fillet([(-0.058, 0.984), (0.058, 0.984), (0.050, 0.866), (-0.050, 0.866)],
                  [0.01, 0.01, 0.022, 0.022], n=4)
    front = fillet([(-0.051, 0.978), (0.051, 0.978), (0.044, 0.873), (-0.044, 0.873)],
                   [0.008, 0.008, 0.018, 0.018], n=4)
    for p in (prism(back, 0.014, axis='Y', at=-0.093, mat=FRAME, group=g, bw=0.004, bs=2),
              prism(front, 0.012, axis='Y', at=-0.104, mat=ARMOR, group=g, bw=0.004, bs=2),
              box((0.0, -0.1095, 0.950), (0.094, 0.004, 0.009), mat=FRAME, group=g, bw=0.0015,
                  bs=1)):
        xform(p, rot('X', -6.0, (0.0, -0.098, 0.95)))
    # coral hip plates over the flanks, under the belt
    st = [(z,) + station_at(PELVIS_ST, z) for z in (0.944, 0.986)]
    st[0] = (st[0][0], st[0][1] + 0.008, st[0][2] + 0.004) + st[0][3:]
    for t0 in (-0.62, math.pi - 0.62):
        cshell(st, 12, t0, t0 + 1.24, 0.012, axis='Z', grow=0.013, mat=ARMOR, group=g,
               bw=0.004, bs=1)


def build_beacon():
    """Barrage marker beacon clipped to the belt on the right hip (its own node, so the game
    can hide it while a thrown marker is out)."""
    g = 'beacon'
    x, y, z = BEACON_C
    c = (x, y, 0.0)
    obox((x + 0.024, y, z + 0.016), (0.022, 0.024, 0.056), mat=FRAME, group=g, bw=0.003, bs=1)
    cyl(0.023, z - 0.046, z + 0.040, 18, axis='Z', c=c, mat=FRAME, group=g, bw=0.003, bs=1)
    for zz in (z - 0.028, z - 0.010, z + 0.008):
        cyl(0.0245, zz, zz + 0.007, 18, axis='Z', c=c, mat=FATIGUE, group=g, bw=0.0, bs=0)
    cyl(0.026, z + 0.040, z + 0.056, 18, axis='Z', c=c, mat=ARMOR, group=g, bw=0.003, bs=1)
    revolve([(0.0, z + 0.073), (0.010, z + 0.071), (0.016, z + 0.064), (0.017, z + 0.056),
             (0.0, z + 0.056)], 16, axis='Z', c=c, mat=LIGHT, group=g, bw=0.0)
    revolve([(0.0, z - 0.084), (0.005, z - 0.076), (0.012, z - 0.046), (0.0, z - 0.046)], 12,
            axis='Z', c=c, mat=STEEL, group=g, bw=0.0)


# --------------------------------------------------------------------------------------
# Shoulders: clavicle housing and shoulder plate (world space; built right, left mirrored)
# --------------------------------------------------------------------------------------

def build_shoulder(side):
    """Clavicle housing from the pivot by the collar out toward the joint. It stays low and
    short: the pauldron rides on the upper arm and sweeps over it when the arm is raised."""
    g = 'shoulder_' + ('L' if side > 0 else 'R')
    parts = []
    px, py, pz = SHOULDER_PIVOT
    parts.append(cyl(0.032, -0.050, 0.060, 18, axis='Y', c=(-px, py, pz), mat=FRAME, group=g,
                     bw=0.003, bs=1))
    prof = fillet([(-0.050, 1.424), (-0.110, 1.440), (-0.150, 1.442), (-0.152, 1.458),
                   (-0.110, 1.466), (-0.050, 1.478)], [0.02, 0.02, 0.006, 0.006, 0.02, 0.02],
                  n=3)
    parts.append(prism(prof, 0.064, axis='Y', at=0.010, mat=FRAME, group=g, bw=0.004, bs=1))
    if side > 0:
        for o in parts:
            L.mirrored(o)
    return parts


# The pauldron is a part of the upper arm, so a raised arm carries it along (a plate fixed
# to the shoulder bone would stand in the way of an arm going overhead). It is modelled in
# world space for the arm hanging PAULDRON_ABD degrees out, as in the idle, then carried
# into the upper arm's rest frame.
PAULDRON_ABD = 16.0
PAULDRON = [  # x, half depth (y), half height (z), e, center y, center z (right side)
    (-0.216, 0.084, 0.080, 2.6, 0.012, 1.452),
    (-0.234, 0.100, 0.098, 2.8, 0.012, 1.448),
    (-0.268, 0.104, 0.106, 3.0, 0.014, 1.444),
    (-0.302, 0.096, 0.098, 2.8, 0.014, 1.440),
    (-0.324, 0.076, 0.080, 2.6, 0.014, 1.438),
    (-0.336, 0.046, 0.050, 2.4, 0.014, 1.438),
]


def upperarm_frame(side, abd, D=BODY):
    """The upper arm's frame as arm_chain builds it, for the arm hanging abd degrees out."""
    jx, jy, jz = D['shoulder_joint']
    a, sw = math.radians(abd), math.radians(D['swing'])
    d = Vector((side * math.sin(a) * math.cos(sw), -math.sin(sw), -math.cos(a) * math.cos(sw)))
    d.normalize()
    zu = _ortho_z(d, FWD)
    return L.frame((jx * side, jy, jz), d.cross(zu), d)


def build_pauldron(side):
    """Coral pauldron over the shoulder joint, rounded at its outer end, with a gunmetal rim
    band; group upperarm_* (third person only)."""
    g = 'upperarm_' + ('L' if side > 0 else 'R')
    parts = []
    parts.append(cshell(PAULDRON, 24, 0.28, math.pi - 0.28, 0.016, axis='X', mat=ARMOR,
                        group=g, bw=0.005, bs=2, ba=40.0))
    rim = cshell(PAULDRON, 24, 0.28, math.pi - 0.28, 0.004, axis='X', grow=0.0018, group=g,
                 mat=FRAME)
    stripe(rim, (-0.300, 0.0, 1.50), (0.014, 0.30, 0.20), group=g, bw=0.001, bs=1)
    parts.append(rim)
    # dark padding between the plate and the arm, so the plate sits on the arm instead of
    # hovering over the joint
    parts.append(loft_se([(-0.318, 0.058, 0.050, 2.4, 0.014, 1.448),
                          (-0.300, 0.074, 0.064, 2.6, 0.014, 1.450),
                          (-0.270, 0.080, 0.070, 2.6, 0.014, 1.456),
                          (-0.240, 0.074, 0.066, 2.6, 0.012, 1.462),
                          (-0.222, 0.060, 0.052, 2.4, 0.012, 1.468)], 20, axis='X',
                         mat=FATIGUE, group=g, bw=0.004, bs=2))
    M = upperarm_frame(-1, BODY['abduct']) @ upperarm_frame(-1, PAULDRON_ABD).inverted()
    for o in parts:
        xform(o, M)
        if side > 0:
            L.mirrored(o)
    return parts


# --------------------------------------------------------------------------------------
# Arms (segment frames: +Y along the bone, +Z front, +X lateral for the right arm)
# --------------------------------------------------------------------------------------

def build_upperarm(g, right):
    parts = []
    parts.append(sphere((0, 0, 0), 0.056, segs=16, rings=8, axis='Y', mat=FRAME, group=g))
    sleeve = [(0.030, 0.056, 0.059, 2.4, 0.0, 0.0), (0.150, 0.061, 0.064, 2.4, 0.0, 0.0),
              (0.255, 0.055, 0.058, 2.4, 0.0, 0.0), (0.292, 0.048, 0.051, 2.4, 0.0, 0.0)]
    parts.append(loft_se(sleeve, 18, axis='Y', mat=FATIGUE, group=g, bw=0.003, bs=2))
    # coral plate over the outside of the upper arm with a gunmetal band near its lower edge
    pl = [(0.082, 0.066, 0.069, 2.8, 0.002, 0.0), (0.150, 0.070, 0.073, 3.0, 0.003, 0.0),
          (0.222, 0.064, 0.067, 2.8, 0.002, 0.0)]
    parts.append(cshell(pl, 18, -1.6, 1.6, 0.011, axis='Y', mat=ARMOR, group=g, bw=0.004, bs=2,
                        ba=40.0))
    trim = cshell(pl, 18, -1.6, 1.6, 0.004, axis='Y', grow=0.0016, group=g, mat=FRAME)
    stripe(trim, (0.0, 0.196, 0.0), (0.2, 0.012, 0.2), group=g, bw=0.001, bs=1)
    parts.append(trim)
    parts.append(se_band([(0.238, 0.0545, 0.0575, 2.4, 0.0, 0.0),
                          (0.256, 0.0535, 0.0565, 2.4, 0.0, 0.0)], 18, 0.008, axis='Y',
                         grow=0.004, mat=STRAP, group=g, bw=0.002, bs=1))
    parts.append(cyl(0.048, -0.036, 0.036, 20, axis='X', c=(0.0, UPPER_ARM, 0.0), mat=FRAME,
                     group=g, bw=0.003, bs=2))
    parts.append(cyl(0.015, -0.054, 0.054, 10, axis='X', c=(0.0, UPPER_ARM, 0.0), mat=STEEL,
                     group=g, bw=0.0))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


def build_forearm(g, right):
    parts = []
    for sx_ in (-1.0, 1.0):
        prof = fillet([(-0.050, -0.032), (0.088, -0.046), (0.088, 0.046), (-0.050, 0.032)],
                      [0.03, 0.012, 0.012, 0.03], n=4)
        parts.append(prism(prof, 0.013, axis='X', at=0.0465 * sx_, mat=FRAME, group=g, bw=0.003,
                           bs=2))
    core = [(0.040, 0.050, 0.054, 2.6, 0.0, 0.002), (0.120, 0.054, 0.058, 2.6, 0.0, 0.004),
            (0.230, 0.049, 0.052, 2.6, 0.0, 0.002), (0.300, 0.041, 0.044, 2.6, 0.0, 0.0)]
    parts.append(loft_se(core, 18, axis='Y', mat=FATIGUE, group=g, bw=0.003, bs=2))
    gl = [(0.072, 0.060, 0.064, 2.8, 0.002, 0.003), (0.140, 0.064, 0.068, 3.0, 0.003, 0.004),
          (0.230, 0.059, 0.062, 2.9, 0.002, 0.002), (0.274, 0.052, 0.055, 2.8, 0.0, 0.0)]
    parts.append(cshell(gl, 18, -1.75, 1.75, 0.012, axis='Y', mat=ARMOR, group=g, bw=0.004,
                        bs=2, ba=40.0))
    parts.append(tube(0.050, 0.026, 0.280, 0.304, 22, axis='Y', mat=FRAME, group=g, bw=0.003,
                      bs=2))
    if right:
        # launcher remote on the outside of the right forearm
        parts.append(box((0.071, 0.165, 0.0), (0.012, 0.066, 0.040), mat=FRAME, group=g,
                         bw=0.003, bs=1))
        parts.append(box((0.0775, 0.150, 0.0), (0.003, 0.018, 0.022), mat=LIGHT, group=g,
                         bw=0.001, bs=1))
        parts.append(box((0.0775, 0.182, 0.0), (0.003, 0.016, 0.022), mat=STEEL, group=g,
                         bw=0.001, bs=1))
    else:
        parts.append(se_band([(0.112, 0.0635, 0.0675, 3.0, 0.003, 0.004),
                              (0.130, 0.0635, 0.0675, 3.0, 0.003, 0.004)], 18, 0.010, axis='Y',
                             grow=0.004, mat=STRAP, group=g, bw=0.002, bs=1))
        for o in parts:
            L.mirrored(o)
    return parts


# --------------------------------------------------------------------------------------
# Hands (frame: +Y toward the fingers, +X back of the hand, +Z thumb side, palm faces -X;
# built as a right hand, the left one is mirrored). The finger kinematics are the shared
# ones (tether.py), so the grip and support points match every legend's.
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


def phalanges(g, pts3, width, thick=FINGER_T, plates=True):
    """Rounded boxes between joint points; gunmetal plates on the first phalanx and knuckle
    pins at the joints."""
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
        parts.append(obox(c, (t, ln + extra, w), R=R, mat=FATIGUE, group=g,
                          bw=min(0.0045, t * 0.3) if last else 0.003, bs=2 if Q.fp else 1))
        if i == 0 and plates:
            parts.append(obox(c + x * (t * 0.5 + 0.0008), (0.0040, ln * 0.72, w * 0.84), R=R,
                              mat=FRAME, group=g, bw=0.0012 if Q.fp else 0.0, bs=1))
        if i > 0 and Q.fp:
            pin = cyl(t * 0.44, -w * 0.53, w * 0.53, 10, axis='Z', mat=FRAME, group=g, bw=0.0)
            xform(pin, Matrix.Translation(a) @ R.to_4x4())
            parts.append(pin)
    return parts


def build_hand(g, pose):
    """pose: {'fingers': name -> 4 joint points, 'thumb': 4 joint points} (right hand)."""
    parts = []
    parts.append(sphere((0, 0, 0), 0.026, segs=16, rings=8, axis='Y', mat=FRAME, group=g))
    parts.append(box((-0.002, 0.056, -0.001), (PALM_T, 0.080, 0.076), mat=FATIGUE, group=g,
                     bw=0.008, bs=2))
    prof = fillet([(0.016, -0.034), (0.092, -0.039), (0.094, 0.037), (0.018, 0.032)],
                  [0.01, 0.008, 0.008, 0.01], n=3)
    parts.append(prism(prof, 0.010, axis='X', at=0.0195, mat=ARMOR, group=g, bw=0.003, bs=2))
    parts.append(box((0.0255, 0.036, 0.0), (0.003, 0.010, 0.046), mat=FRAME, group=g,
                     bw=0.001, bs=1))
    parts.append(cyl(0.0108, -0.040, 0.038, 12, axis='Z', c=(0.0, MCP_Y, 0.0), mat=FRAME,
                     group=g, bw=0.0015, bs=1))
    for name, z, lengths, width in FINGERS:
        parts += phalanges(g, pose['fingers'][name], width)
    th = pose['thumb']
    parts.append(sphere(tuple(th[0]), 0.0135, segs=12, rings=6, mat=FATIGUE, group=g))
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
    parts.append(sphere((0, 0, 0), 0.066, segs=16, rings=8, axis='Y', mat=FRAME, group=g))
    tr = [(0.030, 0.074, 0.078, 2.5, 0.0, 0.002), (0.170, 0.080, 0.085, 2.5, 0.0, 0.006),
          (0.330, 0.068, 0.072, 2.5, 0.0, 0.004), (0.385, 0.060, 0.064, 2.5, 0.0, 0.0)]
    parts.append(loft_se(tr, 20, axis='Y', mat=FATIGUE, group=g, bw=0.003, bs=2))
    pl = [(0.080, 0.086, 0.091, 3.0, 0.0, 0.006), (0.150, 0.093, 0.099, 3.0, 0.0, 0.010),
          (0.250, 0.088, 0.094, 3.0, 0.0, 0.008), (0.318, 0.077, 0.082, 2.8, 0.0, 0.004)]
    parts.append(cshell(pl, 16, -0.50, math.pi / 2 + 0.40, 0.014, axis='Y', mat=ARMOR, group=g,
                        bw=0.005, bs=2))
    for y0 in (0.112, 0.300):
        st = [(y,) + station_at(tr, y) for y in (y0, y0 + 0.020)]
        parts.append(se_band(st, 20, 0.010, axis='Y', grow=0.006, mat=STRAP, group=g, bw=0.002,
                             bs=1))
    if right:
        # a flat pouch on the outside of the right thigh
        parts.append(box((0.100, 0.200, -0.004), (0.026, 0.080, 0.070), mat=STRAP, group=g,
                         bw=0.006, bs=1))
        parts.append(box((0.114, 0.176, -0.004), (0.006, 0.036, 0.072), mat=STRAP, group=g,
                         bw=0.002, bs=1))
    parts.append(cyl(0.054, -0.040, 0.040, 20, axis='X', c=(0.0, THIGH, 0.0), mat=FRAME,
                     group=g, bw=0.003, bs=2))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


def build_shin(g, right):
    parts = []
    for sx_ in (-1.0, 1.0):
        prof = fillet([(-0.046, -0.046), (0.110, -0.052), (0.110, 0.052), (-0.046, 0.046)],
                      [0.03, 0.014, 0.014, 0.03], n=4)
        parts.append(prism(prof, 0.013, axis='X', at=0.0525 * sx_, mat=FRAME, group=g, bw=0.003,
                           bs=2))
    parts.append(cyl(0.017, -0.062, 0.062, 12, axis='X', mat=STEEL, group=g, bw=0.0015, bs=1))
    # knee pad: a thick coral cap with a gunmetal plate bolted on
    cap = [(-0.060, 0.050, 0.050, 2.6, 0.0, 0.028), (-0.024, 0.064, 0.066, 2.8, 0.0, 0.030),
           (0.036, 0.068, 0.074, 3.0, 0.0, 0.024), (0.096, 0.064, 0.070, 3.0, 0.0, 0.016)]
    parts.append(cshell(cap, 14, 0.40, math.pi - 0.40, 0.020, axis='Y', mat=ARMOR, group=g,
                        bw=0.006, bs=2))
    a, b, e, cu, cv = station_at(cap, 0.012)
    parts.append(box((0.0, 0.012, cv + b - 0.002), (0.044, 0.036, 0.008), mat=FRAME, group=g,
                     bw=0.003, bs=1))
    lower = [(0.060, 0.060, 0.066, 2.6, 0.0, -0.006), (0.170, 0.064, 0.070, 2.6, 0.0, -0.010),
             (0.235, 0.064, 0.069, 2.6, 0.0, -0.008)]
    parts.append(loft_se(lower, 18, axis='Y', mat=FATIGUE, group=g, bw=0.003, bs=2))
    # heavy boot shaft with two straps and buckles
    shaft = [(0.205, 0.070, 0.076, 2.7, 0.0, -0.004), (0.300, 0.070, 0.077, 2.7, 0.0, 0.0),
             (0.370, 0.066, 0.073, 2.7, 0.0, 0.004), (0.390, 0.060, 0.066, 2.6, 0.0, 0.004)]
    parts.append(loft_se(shaft, 20, axis='Y', mat=FRAME, group=g, bw=0.004, bs=2, ba=40.0))
    for y0 in (0.238, 0.318):
        st = [(y,) + station_at(shaft, y) for y in (y0, y0 + 0.018)]
        parts.append(se_band(st, 20, 0.010, axis='Y', grow=0.004, mat=STRAP, group=g, bw=0.002,
                             bs=1))
        a, b, e, cu, cv = station_at(shaft, y0 + 0.009)
        parts.append(box((a + 0.006, y0 + 0.009, cv), (0.006, 0.024, 0.020), mat=STEEL, group=g,
                         bw=0.0015, bs=1))
    parts.append(sphere((0.0, SHIN, 0.0), 0.044, segs=14, rings=7, axis='Y', mat=FRAME, group=g))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


FOOT_HEEL = 0.080      # sole reaches this far behind the ankle
FOOT_TOE = 0.205       # and this far in front of it
R_HEEL = 0.024         # radius of the rounded heel edge of the sole (side view)
R_TOE = 0.032          # radius of the rounded toe edge
SOLE_T = 0.040         # sole thickness


def build_foot(g, A):
    """Right boot in world space around the ankle A (the left one is mirrored after)."""
    parts = []
    ax, ay, az = A
    hy, ty = ay + FOOT_HEEL, ay - FOOT_TOE
    top = fillet([(ax - 0.052, hy), (ax + 0.050, hy), (ax + 0.062, ay - 0.090),
                  (ax + 0.056, ty + 0.014), (ax - 0.008, ty), (ax - 0.064, ty + 0.022),
                  (ax - 0.066, ay - 0.090)], [0.028, 0.028, 0.04, 0.03, 0.03, 0.03, 0.04], n=3)
    sole = prism(top, SOLE_T, axis='Z', at=SOLE_T * 0.5, mat=FATIGUE, group=g, bw=0.0)
    side = fillet([(hy, 0.0), (ty, 0.0), (ty, 0.09), (hy, 0.09)], [R_HEEL, R_TOE, 0.0, 0.0], n=6)
    boolean(sole, prism(side, 0.3, axis='X', at=ax, group=None, mat=FRAME), op='INTERSECT')
    L.tag(sole, group=g, bw=0.003, bs=1, ba=35.0)
    parts.append(sole)
    up = [(hy - 0.004, SOLE_T - 0.010), (ty + 0.010, SOLE_T - 0.010), (ty + 0.008, SOLE_T + 0.010),
          (ty + 0.046, 0.086), (ay - 0.072, 0.104), (ay - 0.034, 0.126), (ay + 0.050, 0.130),
          (hy - 0.004, 0.094)]
    upr = [0.0, 0.0, 0.016, 0.024, 0.03, 0.01, 0.014, 0.022]
    taper = fillet([(ax - 0.066, hy + 0.01), (ax + 0.064, hy + 0.01), (ax + 0.064, ay - 0.10),
                    (ax + 0.048, ty - 0.01), (ax - 0.036, ty - 0.01), (ax - 0.068, ay - 0.10)],
                   [0.02, 0.02, 0.05, 0.03, 0.03, 0.05], n=3)
    upper = prism(fillet(up, upr, n=3), 0.116, axis='X', at=ax - 0.002, mat=FRAME, group=g,
                  bw=0.006, bs=2)
    boolean(upper, prism(taper, 0.3, axis='Z', at=0.1, group=None, mat=FRAME), op='INTERSECT')
    L.tag(upper, group=g, bw=0.0, ba=40.0)
    parts.append(upper)
    # coral toe cap: a grown copy of the upper, kept over the front of the toes
    cap = prism(fillet(L.offset_poly(up, 0.0028), upr, n=3), 0.120, axis='X', at=ax - 0.002,
                mat=ARMOR, group=g, bw=0.0)
    boolean(cap, prism(L.offset_poly(taper, 0.0028), 0.3, axis='Z', at=0.1, group=None,
                       mat=FRAME), op='INTERSECT')
    boolean(cap, box((ax, ty + 0.030, 0.10), (0.3, 0.080, 0.2), group=None, mat=FRAME),
            op='INTERSECT')
    L.tag(cap, group=g, bw=0.0, ba=40.0)
    parts.append(cap)
    # webbing straps across the instep
    for yy, zz, ang in ((ay - 0.060, 0.110, 24.0), (ay - 0.020, 0.126, 8.0)):
        parts.append(obox((ax - 0.002, yy, zz), (0.122, 0.018, 0.008),
                          R=Matrix.Rotation(math.radians(ang), 3, 'X'), mat=STRAP, group=g,
                          bw=0.002, bs=1))
    # ankle yokes, axle, coral heel counter
    for sx_ in (-1.0, 1.0):
        yoke = fillet([(ay - 0.040, 0.054), (ay + 0.046, 0.054), (ay + 0.040, az + 0.022),
                       (ay - 0.012, az + 0.036), (ay - 0.040, az + 0.012)],
                      [0.01, 0.01, 0.02, 0.02, 0.01], n=3)
        parts.append(prism(yoke, 0.012, axis='X', at=ax + 0.0635 * sx_, mat=FRAME, group=g,
                           bw=0.003, bs=2))
    parts.append(cyl(0.014, -0.071, 0.071, 12, axis='X', c=(ax, ay, az), mat=STEEL, group=g,
                     bw=0.0015, bs=1))
    parts.append(box((ax, hy - 0.006, 0.070), (0.056, 0.014, 0.040), mat=ARMOR, group=g,
                     bw=0.004, bs=1))
    return parts


# --------------------------------------------------------------------------------------
# Third-person assembly
# --------------------------------------------------------------------------------------

class TP:
    arm = None
    rig = None
    meshes = {}
    launcher = None
    empties = {}
    frames = {}
    gframes = {}
    stats = {}


# extra mesh nodes -> the bone they hang on (every other part group is named after its bone)
MESH_BONE = {'launcher': 'chest', 'beacon': 'hips'}
TP_MESH_NAMES = {}      # part group -> mesh node name (kept for the checks after re-import)


def parent_keep(child, par):
    """Parent an object to another object (not a bone), keeping its world transform."""
    bpy.context.view_layer.update()
    W_ = child.matrix_world.copy()
    child.parent = par
    child.parent_type = 'OBJECT'
    child.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    child.matrix_world = W_
    bpy.context.view_layer.update()
    return child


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
        by[r[1]] = by.get(r[1], 0) + r[0]
    L.log('  by group:', sorted(by.items(), key=lambda kv: -kv[1]))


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
    build_launcher()
    build_waist()
    build_pelvis()
    build_beacon()
    for side in (-1, 1):
        build_shoulder(side)
    tp_hand = hand_pose_wrap(TP_GRIP['center'], TP_GRIP['ax'], TP_GRIP['ay'], thumb='wrap')
    for side, sfx in ((-1, 'R'), (1, 'L')):
        right = side < 0
        L.place(build_upperarm('upperarm_' + sfx, right), frames['upperarm_' + sfx])
        build_pauldron(side)
        L.place(build_forearm('forearm_' + sfx, right), frames['forearm_' + sfx])
        hp = build_hand('hand_' + sfx, tp_hand)
        if not right:
            for o in hp:
                L.mirrored(o)
        L.place(hp, frames['hand_' + sfx])
        L.place(build_thigh('thigh_' + sfx, right), frames['thigh_' + sfx])
        L.place(build_shin('shin_' + sfx, right), frames['shin_' + sfx])
        a = frames['foot_' + sfx].translation
        parts = build_foot('foot_' + sfx, (-abs(a.x), a.y, a.z))
        if not right:
            for o in parts:
                L.mirrored(o)

    # third person: one bevel segment everywhere (weighted normals keep the edges soft) and
    # no bevel at all on small parts, where it would not show at game distances
    for o in bpy.context.scene.objects:
        if o.type == 'MESH' and 'group' in o:
            o['bs'] = min(int(o.get('bs', 1)), 1)
            if float(o.get('bw', 0.0)) < 0.0021:
                o['bw'] = 0.0
    if report:
        part_report()
    gframes = dict(frames)
    gframes['launcher'] = Matrix.Translation(LAUNCHER_H)     # origin on the hinge axis
    gframes['beacon'] = Matrix.Translation(BEACON_C)
    stats = {}
    made = L.bake_groups(ID + '_', gframes, stats=stats)
    purge_orphans()
    L.apply_pose(arm, rig.pose())
    for g, obj in made.items():
        L.parent_to_bone(obj, arm, MESH_BONE.get(g, g), gframes[g])
    lz = made['launcher']                # animated node: swings about its local X
    lz.rotation_mode = 'QUATERNION'
    lz['rest_q'] = list(lz.rotation_quaternion)
    mz = L.new_empty(ID + '_muzzle', muzzle_frame())
    parent_keep(mz, lz)
    TP.arm, TP.rig, TP.meshes, TP.launcher = arm, rig, made, lz
    TP_MESH_NAMES.clear()
    TP_MESH_NAMES.update({g: o.name for g, o in made.items()})
    TP.empties = {'muzzle': mz}
    TP.frames = frames
    TP.gframes = gframes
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
# left of it (the hull hangs back and to the right of the line)
ZIP_GRIP = Vector((0.152, -0.406, 1.944))
LEG_REACH = (THIGH + SHIN) * 0.985      # knees never lock fully straight
LAUNCH_DEG = 86.0       # launcher deployed: tubes forward, 4 degrees above the horizon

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
    knee_front = 0.08
    hip_spot = None
    verts = {}      # part group -> vertices in its node frame (numpy)
    rel = {}        # part group -> node frame in its bone's rest frame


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
        A.heel[s] = Vector((a.x, a.y + FOOT_HEEL - R_HEEL, R_HEEL))
        A.toe[s] = Vector((a.x, a.y - FOOT_TOE + R_TOE, R_TOE))
    A.fist = max(v.co.y for v in TP.meshes['hand_R'].data.vertices)
    # how far the knee pad stands in front of the knee hinge (shin frame: +Z is the front)
    A.knee_front = max(v.co.z for v in TP.meshes['shin_R'].data.vertices if v.co.y < 0.12)
    for g, o in TP.meshes.items():
        A.verts[g] = np.array([tuple(v.co) for v in o.data.vertices])
        A.rel[g] = rig.rest[MESH_BONE.get(g, g)].inverted() @ TP.gframes[g]
    # left side of the belt where a fist can rest (hips bone frame)
    z0 = 1.02
    side = []
    for g in ('hips', 'spine'):
        o = TP.meshes[g]
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            if abs(w.z - z0) < 0.03 and abs(w.y) < 0.04:
                side.append(w.x)
    A.hip_spot = rig.rest['hips'].inverted() @ Vector((max(side) + 0.003, 0.0, z0))


def posed_points(p, g):
    """World vertices of part group g in pose p (the way the rig will carry them)."""
    M = p.G(MESH_BONE.get(g, g)) @ A.rel[g]
    if g == 'launcher':
        M = M @ p.extra.get('launcher', Quaternion()).to_matrix().to_4x4()
    R = np.array(M.to_3x3())
    t = np.array(M.translation)
    return A.verts[g] @ R.T + t


def lowest(p, groups=None):
    return min(float(posed_points(p, g)[:, 2].min()) for g in (groups or list(A.verts)))


def Rw(yaw=0.0, pitch=0.0, roll=0.0):
    """World-axis rotation in degrees: yaw about +Z turns the character to its left, pitch
    about +X leans it forward, roll about +Y leans it to its left."""
    return (Matrix.Rotation(math.radians(yaw), 3, 'Z') @
            Matrix.Rotation(math.radians(pitch), 3, 'X') @
            Matrix.Rotation(math.radians(roll), 3, 'Y'))


def new_pose():
    p = TP.rig.pose()
    p.extra['launcher'] = Quaternion()      # keyed in every clip, so no clip leaves it out
    return p


def extras():
    return {'launcher': TP.launcher}


def launcher_at(p, deg):
    """Swing the launcher about its hinge: 0 stowed (tubes up), LAUNCH_DEG deployed over the
    right shoulder (tubes forward); lower angles on the way tilt the tubes up."""
    p.extra['launcher'] = Quaternion((1.0, 0.0, 0.0), math.radians(deg))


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
    """Raise (deg > 0) or drop a shoulder: the shoulder bones only turn about their local Z
    (the forward axis through the clavicle pivot)."""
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


def track(keys, t, ease=L.smootherstep):
    """Eased interpolation through [(time, value)] keys; values are numbers or tuples."""
    times = [k[0] for k in keys]
    vals = [np.asarray(k[1], dtype=np.float64) for k in keys]
    r = L.keyframe_track(times, vals, t, ease=ease)
    return r if np.ndim(r) else float(r)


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
    L.log('  %s: pelvis drop %.3f .. %.3f m' % (name, float(z.min()), float(z.max())))
    return pose_fn


# --------------------------------------------------------------------------------------
# Clips
# --------------------------------------------------------------------------------------

def idle_arms(p, t, T, k=1.0):
    """Relaxed arms hanging clear of the hips, breathing with the chest."""
    b = wave(t, T, 1, 0.1)
    for s in (-1, 1):
        w = Vector((0.352 * s, -0.026, 0.862 + 0.006 * b))
        arm_ik(p, s, w, Vector((0.55 * s, 1.0, -0.15)), hand=(8.0, 2.0, 0.0))
        shrug(p, s, 1.2 * b * k)


def clip_idle():
    T = 2.0

    def pose(t):
        p = new_pose()
        sway = wave(t, T)
        br = wave(t, T, 1, 0.15)
        torso(p, off=(0.016 * sway, 0.0, -0.018 + 0.003 * wave(t, T, 2, 0.25)),
              hips=(1.5 * sway, 2.0, -1.8 * sway),
              spine=(-0.8 * sway, 0.5 + 0.6 * br, 1.0 * sway),
              chest=(-0.8 * sway, -0.8 + 1.1 * br, 0.6 * sway),
              head=(5.0 * wave(t, T, 1, 0.3), -1.5 + 1.5 * wave(t, T, 1, 0.55), 1.2 * sway))
        for s in (-1, 1):
            a, Rf = planted(s, 0.0, 7.0, at=A.ankle[s] + Vector((0.036 * s, -0.012, 0.0)))
            leg_ik(p, s, a, Rf)
        idle_arms(p, t, T)
        launcher_at(p, 0.6 * wave(t, T, 1, 0.05))      # settles on its hinge with the breath
        return p
    return pose


def clip_walk():
    T, v, duty = 1.0, WALK_SPEED, 0.58
    z0 = A.ankle[1].z
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.385, x=0.100 * s, strike=16.0, push=40.0,
                            flat_at=0.16, heel_at=0.46, toe_out=5.0,
                            swing=[(0.25, 0.25, z0 + 0.110, -16.0),
                                   (0.58, -0.10, z0 + 0.078, 4.0),
                                   (0.86, -0.34, z0 + 0.032, 14.0)], offset=off)

    def tor(ph):
        c = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.30))
        return dict(off=(-0.022 * r, 0.0),
                    hips=(7.0 * c, 4.0, 3.0 * r),
                    spine=(-4.5 * c, 1.5, -1.8 * r),
                    chest=(-5.5 * c, 0.5 + 1.0 * math.cos(4 * math.pi * (ph - 0.1)), -1.2 * r),
                    head=(0.0, 2.0, 0.0))

    def arms(p, ph):
        for s in (-1, 1):
            sw = -math.cos(2 * math.pi * ((ph if s < 0 else ph - 0.5) - 0.05))
            arm_fk(p, s, flex=2.0 + 20.0 * sw, abd=22.0, twist=24.0,
                   elbow=26.0 + 16.0 * max(0.0, sw), wrist=(6.0, 3.0, 0.0))
            shrug(p, s, 1.2 * sw)

    def pod(p, ph):
        launcher_at(p, 1.2 * math.cos(4 * math.pi * (ph - 0.12)))   # bobs with each step

    return gait(T, feet, tor, arms, lambda ph: -0.050, extra_fn=pod, name='walk')


def clip_run():
    T, v, duty = 0.62, RUN_SPEED, 0.17
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.26, x=0.072 * s, strike=6.0, push=46.0,
                            flat_at=0.22, heel_at=0.40, toe_out=3.0,
                            swing=[(0.14, 0.38, 0.31, -55.0), (0.32, 0.20, 0.50, -60.0),
                                   (0.55, -0.11, 0.48, -24.0), (0.76, -0.34, 0.31, 0.0),
                                   (0.92, -0.31, 0.155, 6.0)],
                            offset=off, tan=(0.30, 0.35))

    def tor(ph):
        c = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.25))
        return dict(off=(-0.010 * r, -0.035),
                    hips=(8.0 * c, 12.0, 2.0 * r),
                    spine=(-5.5 * c, 4.0, -1.0 * r),
                    chest=(-6.5 * c, 3.0, -0.8 * r),
                    head=(0.0, 12.0, 0.0))

    def arms(p, ph):
        for s in (-1, 1):
            sw = -math.cos(2 * math.pi * ((ph if s < 0 else ph - 0.5) - 0.03))
            back = max(0.0, -sw)          # out a little on the back swing to clear the hip
            arm_fk(p, s, flex=2.0 + 44.0 * sw, abd=19.0 + 10.0 * back, twist=20.0 - 8.0 * back,
                   elbow=86.0 + 10.0 * sw, wrist=(8.0, 4.0, 0.0))
            shrug(p, s, 2.5 * sw)

    def pod(p, ph):
        launcher_at(p, 2.0 * math.cos(4 * math.pi * (ph - 0.10)))

    return gait(T, feet, tor, arms,
                lambda ph: -0.060 + 0.022 * math.cos(4 * math.pi * (ph - 0.335)), extra_fn=pod,
                name='run')


# crouch: pelvis drop and lean shared by crouch_idle and crouch_walk
CROUCH = dict(dz=-0.405, hp=24.0, sp=7.0, cp=14.0, ep=16.0)


def crouch_arms(p, sw=0.0, br=0.0):
    """Ready: both forearms up in front of the chest rig, fists loose."""
    arm_fk(p, -1, flex=30.0 + 9.0 * sw, abd=24.0, twist=34.0, elbow=80.0 + 5.0 * sw + 2.0 * br,
           wrist=(6.0, 0.0, 0.0))
    arm_fk(p, 1, flex=26.0 - 9.0 * sw, abd=24.0, twist=34.0, elbow=76.0 - 5.0 * sw + 2.0 * br,
           wrist=(10.0, 0.0, 0.0))
    shrug(p, -1, 2.0 + 1.0 * br)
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
              head=(-3.0 + 5.0 * wave(t, T, 1, 0.6), c['ep'] + 1.5 * wave(t, T, 1, 0.8), 0.0))
        aL, RfL = planted(1, 0.0, 12.0, at=(0.150, -0.16, A.ankle[1].z))
        aR, RfR = planted(-1, -32.0, 6.0, at=(-0.140, 0.155, A.ankle[-1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.40, -1.0, 0.0)))
        leg_ik(p, -1, aR, RfR, pole=Vector((-0.30, -1.0, -0.35)))
        crouch_arms(p, 0.0, br)
        launcher_at(p, 0.6 * wave(t, T, 1, 0.0))
        return p
    return pose


def clip_crouch_walk():
    # quick short steps: a long stride this low would drop the trailing knee to the floor
    T, v, duty = 0.6, CROUCH_SPEED, 0.52
    c = CROUCH
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.29, x=0.135 * s, strike=10.0, push=24.0,
                            flat_at=0.15, heel_at=0.55, toe_out=8.0,
                            swing=[(0.28, 0.21, 0.150, -12.0), (0.58, -0.05, 0.178, 0.0),
                                   (0.85, -0.24, 0.125, 8.0)], offset=off, tan=(1.0, 0.5),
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

    def pod(p, ph):
        launcher_at(p, 1.0 * math.cos(4 * math.pi * (ph - 0.15)))

    return gait(T, feet, tor, arms,
                lambda ph: c['dz'] + 0.02 + 0.012 * math.cos(4 * math.pi * (ph - 0.3)),
                pole=lambda s, ph: Vector((0.35 * s, -1.0, 0.0)), extra_fn=pod,
                name='crouch_walk')


# ----- parametric bodies (FK limbs, or planted feet) for the one-shot and airborne clips ----

BASE = dict(
    px=0.0, py=0.0, pz=-0.018,                 # pelvis offset (m)
    hy=0.0, hp=2.0, hr=0.0,                    # hips yaw, pitch, roll (deg, world axes)
    sy=0.0, sp=0.5, sr=0.0,                    # spine
    cy=0.0, cp=-0.8, cr=0.0,                   # chest
    ey=0.0, ep=-1.5, er=0.0,                   # head (world)
    rf=4.0, ra=22.0, rt=25.0, re=22.0, rw=6.0, rs=0.0,   # right arm: flex, abd, twist,
    lf=4.0, la=22.0, lt=25.0, le=22.0, lw=6.0, ls=0.0,   # elbow, wrist, shrug; left arm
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
             rf=12.0 + 8.0 * w1, ra=58.0 + 5.0 * w2, rt=-18.0, re=58.0 + 8.0 * w2, rw=8.0,
             rs=14.0 + 2.0 * w2,
             lf=16.0 - 8.0 * w1, la=58.0 - 5.0 * w2, lt=-18.0, le=62.0 - 8.0 * w2, lw=8.0,
             ls=14.0 - 2.0 * w2,
             Rf=6.0 - 6.0 * w1, Ra=8.0, Rk=56.0 + 8.0 * w2, Rn=-24.0 - 4.0 * w1,
             Lf=42.0 + 6.0 * w1, La=8.0, Lk=72.0 - 8.0 * w2, Ln=-10.0 + 4.0 * w1)


def fall_pod(t, T=1.2):
    """The launcher rides the air a little behind the body."""
    return -2.0 + 1.5 * wave(t, T, 1, 0.15)


def clip_fall():
    T = 1.2

    def pose(t):
        p = body(fall_params(t, T))
        launcher_at(p, fall_pod(t, T))
        return p
    return pose


def clip_jump():
    T = 0.4
    push = P(pz=0.0, hp=5.0, sp=2.0, cp=1.0, ep=6.0,
             rf=52.0, ra=20.0, rt=20.0, re=48.0, rs=4.0, lf=58.0, la=20.0, lt=20.0, le=44.0,
             ls=4.0, Rf=-2.0, Ra=3.0, Rk=14.0, Rn=-40.0, Lf=-7.0, La=3.0, Lk=12.0, Ln=-42.0)
    # the take-off frame stands on its toes: lift the pelvis until the lowest point is on y=0
    push['pz'] = -lowest(body(push))
    keys = [
        (0.00, push),
        (0.12, P(pz=push['pz'] - 0.030, hp=2.0, sp=1.0, cp=0.0, ep=2.0,
                 rf=50.0, ra=36.0, rt=8.0, re=52.0, rs=7.0, lf=52.0, la=36.0, lt=8.0, le=50.0,
                 ls=8.0, Rf=20.0, Ra=5.0, Rk=58.0, Rn=-26.0, Lf=36.0, La=5.0, Lk=66.0, Ln=-22.0)),
        (0.26, P(pz=0.050, hp=6.0, sp=2.5, cp=1.0, ep=7.0,
                 rf=30.0, ra=48.0, rt=-4.0, re=46.0, rs=11.0, lf=32.0, la=48.0, lt=-4.0, le=48.0,
                 ls=11.0, Rf=16.0, Ra=7.0, Rk=60.0, Rn=-20.0, Lf=42.0, La=7.0, Lk=58.0, Ln=-16.0)),
        (0.40, fall_params(0.0)),
    ]
    pkeys = [(0.0, 0.0), (0.10, -4.0), (0.26, 1.5), (0.40, fall_pod(0.0))]

    def pose(t):
        p = body(keys_at(keys, t))
        launcher_at(p, track(pkeys, t))
        return p
    return pose


def clip_slide():
    T = 1.0
    c0 = dict(hips=(-8.0, -44.0, -5.0), spine=(4.0, 11.0, 3.0), chest=(6.0, 12.0, 2.0))
    # pelvis height: the lowest point of the pelvis and the beacon 3 cm above the ground
    p = new_pose()
    torso(p, off=(0.0, 0.10, 0.0), **c0)
    dz0 = 0.030 - lowest(p, ['hips', 'beacon'])
    # leading leg: heel down, the ankle at 97 percent of the reach from the hip
    p = new_pose()
    torso(p, off=(0.0, 0.10, dz0), **c0)
    H = p.unposed('thigh_L').translation
    a0, _ = planted(1, 36.0, 6.0, at=(0.130, 0.0, A.ankle[1].z))
    dz = a0.z - H.z
    y_lead = H.y - a0.y - math.sqrt(max(0.0, (0.97 * (THIGH + SHIN)) ** 2 - dz * dz
                                        - (a0.x - H.x) ** 2))
    # right leg folded under the left one, the knee out to the side: the ankle height that
    # sets the leg's lowest point on the ground
    fold_xy = (-0.090, -0.140)
    fold_pole = Vector((-1.0, -0.35, 0.05))
    fold_R = foot_rot(-1, -18.0, 25.0, 70.0)

    def fold_low(z):
        p = new_pose()
        torso(p, off=(0.0, 0.10, dz0), **c0)
        leg_ik(p, -1, Vector((fold_xy[0], fold_xy[1], z)), fold_R, pole=fold_pole)
        return lowest(p, ['thigh_R', 'shin_R', 'foot_R'])

    lo, hi = 0.02, 0.40
    for _ in range(24):
        mid = 0.5 * (lo + hi)
        if fold_low(mid) < 0.004:
            lo = mid
        else:
            hi = mid
    fold_z = 0.5 * (lo + hi)
    L.log('  slide: pelvis offset %.3f m, leading ankle at y %.3f, folded ankle at z %.3f' % (
        dz0, y_lead, fold_z))

    def pose(t):
        j = wave(t, T, 5)                   # ground rumble
        j2 = wave(t, T, 3, 0.3)
        p = new_pose()
        torso(p, off=(0.0, 0.10, dz0 + 0.0035 * j),
              hips=(-8.0, -44.0 + 0.6 * j2, -5.0), spine=(4.0, 11.0, 3.0),
              chest=(6.0, 12.0 + 0.8 * j2, 2.0),
              head=(-3.0 + 2.0 * wave(t, T, 1, 0.2), 4.0 + 0.8 * j, 0.0))
        # leading left leg stretched out, heel on the ground, toes up
        aL, RfL = planted(1, 36.0, 6.0, at=(0.130, y_lead, A.ankle[1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.15, 0.0, 1.0)))
        # right leg folded under it, the knee out to the side, the shin on the ground
        leg_ik(p, -1, Vector((fold_xy[0], fold_xy[1], fold_z)), fold_R, pole=fold_pole)
        # left hand trails on the ground, the right fist up and ready
        wz = A.fist + 0.004
        Rh = L.basis(Vector((-1.0, 0.0, 0.0)), Vector((0.0, 0.0, -1.0)), Vector((0.0, -1.0, 0.0)))
        arm_ik(p, 1, Vector((0.42, 0.17 + 0.004 * j2, wz)), Vector((0.25, 1.0, 0.1)), hand_R=Rh)
        shrug(p, 1, -2.0)
        arm_fk(p, -1, flex=60.0 + 1.5 * j2, abd=26.0, twist=62.0, elbow=60.0,
               wrist=(4.0, 0.0, 0.0))
        shrug(p, -1, 6.0)
        launcher_at(p, -2.0 + 0.6 * j2)
        return p
    return pose


def clip_ability():
    """Smoke launcher: the pod swings forward over the right shoulder by 0.16 s, fires at
    0.22 s (it kicks up and back, the chest rocks back, the pelvis drops), recovers and
    stows by 0.67 s. The legs hold a braced stance; to fire on the move, play it on the
    upper body only."""
    T = 0.7
    fire = 0.22
    feet = {1: (0.150, -0.140, 10.0, 0.0), -1: (-0.145, 0.150, 9.0, 0.0)}
    brace = dict(pz=-0.050, px=0.008, hy=6.0, hp=7.0, hr=1.0, sp=3.0, cy=5.0, cp=2.0,
                 ey=-3.0, ep=-3.0, er=2.0,
                 rf=-6.0, ra=26.0, rt=30.0, re=64.0, rw=10.0, rs=-3.0,
                 lf=72.0, la=14.0, lt=60.0, le=22.0, lw=-4.0, ls=6.0)
    kick = dict(brace, pz=-0.064, hp=5.0, sp=0.5, cp=-3.5, ep=-8.0, lf=76.0, le=28.0, rs=-4.0)
    keys = [
        (0.00, P()),
        (0.16, P(**brace)),
        (fire, P(**brace)),
        (fire + 0.05, P(**kick)),
        (0.37, P(**dict(brace, pz=-0.054))),
        (0.54, P(**dict(brace, lf=40.0, le=30.0, pz=-0.036, cy=3.0, hy=4.0))),
        (0.70, P()),
    ]
    pkeys = [(0.0, 0.0), (0.16, LAUNCH_DEG + 3.0), (0.20, LAUNCH_DEG), (fire, LAUNCH_DEG),
             (fire + 0.04, LAUNCH_DEG - 14.0), (0.33, LAUNCH_DEG + 1.5), (0.42, LAUNCH_DEG),
             (0.67, 0.0), (0.70, 0.0)]

    def pose(t):
        p = body(keys_at(keys, t), feet=feet)
        launcher_at(p, track(pkeys, t))
        return p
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
        kw = dict(hips=(1.5 * sw, -12.0 + 3.0 * sw, 0.0), spine=(0.0, 0.0, 0.0),
                  chest=(-1.0 * sw, -4.0, 0.0),
                  head=(5.0 * wave(t, T, 1, 0.2), 6.0 + 1.5 * wave(t, T, 1, 0.4), 0.0))
        torso(p, off=(0.0, 0.0, 0.0), **kw)
        for s in (-1, 1):
            shrug(p, s, 8.0)
        m = (p.unposed('upperarm_R').translation + p.unposed('upperarm_L').translation) * 0.5
        target = Vector((0.100, ZIP_GRIP.y + 0.300 + 0.025 * sw, ZIP_GRIP.z - 0.505))
        off = target - m
        torso(p, off=tuple(off), **kw)
        for s in (-1, 1):
            S = p.unposed('upperarm_' + sx(s)).translation
            R, w = zip_hand(s, grips[s], grips[s] - S)
            arm_ik(p, s, w, Vector((0.6 * s, -1.0, -0.3)), hand_R=R)
        lag = wave(t, T, 1, -0.12)
        leg_fk(p, -1, flex=54.0 + 7.0 * lag, abd=6.0, knee=90.0 + 6.0 * lag, ankle=12.0)
        leg_fk(p, 1, flex=40.0 + 7.0 * lag, abd=6.0, knee=98.0 + 6.0 * lag, ankle=4.0)
        launcher_at(p, -1.0 + 1.5 * wave(t, T, 1, -0.2))
        return p
    return pose


def clip_crawl():
    """Knocked: crawling on the left fist and both knees, the right arm hanging limp.
    The knees and the fist stay planted while they bear weight (they move back at the crawl
    speed); the pelvis height and roll are solved each frame so both thighs reach their
    knees exactly."""
    T, v, duty = 0.7, CRAWL_SPEED, 0.5
    travel = v * T * duty
    kz = A.knee_front + 0.002          # knee hinge height with the knee pad on the ground
    wz = A.fist + 0.004                # wrist height with the knuckles on the ground
    hip_y = 0.10                       # knees stance centered under the hips
    knee_y0 = hip_y + 0.02 - travel * 0.5
    sh_y = hip_y - 0.50                # the fist centered under the shoulders
    hand_y0 = sh_y - travel * 0.5 + 0.02
    shin_up = math.radians(7.0)
    sdir = Vector((0.0, math.cos(shin_up), math.sin(shin_up)))

    def limb(ph, y0, z0, lift, x):
        """Contact point over the cycle: planted for `duty`, then lifted and carried
        forward (Hermite from the lift-off to the next touchdown)."""
        if ph < duty:
            return Vector((x, y0 + v * T * ph, z0)), True
        s = (ph - duty) / (1.0 - duty)
        y1, y2 = y0 + travel, y0
        m = v * T * (1.0 - duty) * 0.4
        y = L.hermite(y1, y2, m, m, s)
        z = z0 + lift * math.sin(math.pi * s) ** 1.2
        return Vector((x, y, z)), False

    def knee(s, t):
        ph = (t / T - (0.0 if s < 0 else 0.5)) % 1.0
        return limb(ph, knee_y0, kz, 0.055, 0.118 * s)

    def hand(t):
        ph = (t / T - 0.05) % 1.0       # steps with the right knee
        return limb(ph, hand_y0, wz, 0.085, 0.285)

    def build(t, dz, roll):
        ph = t / T
        c = math.cos(2 * math.pi * ph)
        p = new_pose()
        torso(p, off=(0.020 + 0.010 * c, hip_y, dz), hips=(3.0 * c, 68.0, roll),
              spine=(-2.0 * c, 2.0, 2.0 - 0.4 * roll), chest=(-2.5 * c, 1.0, 2.0 - 0.3 * roll),
              head=(2.0 * c, 50.0 + 1.5 * math.cos(4 * math.pi * ph), 0.0), neck=0.5)
        return p

    def pose(t):
        K = {s: knee(s, t)[0] for s in (-1, 1)}
        dz, roll = -0.45, 0.0
        for _ in range(6):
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
        arm_ik(p, 1, w, Vector((0.45, 1.0, 0.25)), hand_R=Rh)
        # the right arm hangs under its shoulder, the fist swinging just off the ground
        ph = t / T
        shrug(p, -1, -3.0)
        S = p.head('upperarm_R')
        out = -p.axes('chest')[0]              # the chest's right, level
        out.z = 0.0
        out.normalize()
        sw = math.cos(2 * math.pi * (ph - 0.2))
        wr = S + out * 0.125 + Vector((0.0, -0.05 + 0.035 * sw, 0.0))
        wr.z = A.fist + 0.075
        arm_ik(p, -1, wr, Vector((-0.3, 1.0, 0.0)), hand=(18.0, 0.0, 0.0))
        launcher_at(p, 1.5 * math.cos(2 * math.pi * (ph - 0.1)))
        return p
    return pose


def hand_on_hip(p, side=1, w=1.0):
    """Fist against the side of the belt, elbow out (IK, blended over the current arm by
    w)."""
    s = side
    arm = tuple(b + sx(s) for b in ('upperarm_', 'forearm_', 'hand_'))
    Gh = p.G('hips')
    spot = Gh @ Vector((A.hip_spot.x * s, A.hip_spot.y, A.hip_spot.z))
    Y = Gh.to_3x3() @ Vector((-0.80 * s, -0.45, 0.25)).normalized()   # into the waist, down
    Z = Gh.to_3x3() @ Vector((0.0, 0.0, 1.0))                         # thumb forward
    Z = (Z - Y * Z.dot(Y)).normalized()
    Rh = L.basis(Y.cross(Z), Y, Z)
    wr = spot - Y * (A.fist + 0.004)
    fk = {b: p.q[b].copy() for b in arm}
    arm_ik(p, s, wr, Gh.to_3x3() @ Vector((1.0 * s, 0.0, -0.6)), hand_R=Rh)
    for b in arm:
        p.rot(b, fk[b].slerp(p.q[b], w))


def clip_showcase():
    """4 s of personality: rolls the shoulders, raises the left fist, deploys the launcher
    and sweeps it across the field, fakes a shot, stows it and settles."""
    T = 4.0
    feet = {1: (0.150, -0.045, 8.0, 0.0), -1: (-0.150, 0.045, 7.0, 0.0)}
    roll_r = dict(rs=8.0, ls=-2.0, cr=-2.0, er=-4.0, ey=-6.0, pz=-0.022)
    roll_l = dict(rs=-2.0, ls=8.0, cr=2.0, er=4.0, ey=6.0, pz=-0.022)
    fist = dict(lf=88.0, la=20.0, lt=72.0, le=112.0, lw=4.0, ls=6.0, ey=8.0, ep=-4.0,
                rf=2.0, ra=24.0, rt=30.0, re=34.0, rs=-2.0, pz=-0.026)
    deploy = dict(fist, ey=-10.0, ep=-2.0, er=2.0, cy=-4.0, lf=62.0, le=86.0, rs=-3.0)
    sweep_r = dict(deploy, hy=-8.0, cy=-14.0, ey=-20.0)
    sweep_l = dict(deploy, hy=6.0, cy=10.0, ey=12.0)
    aim = dict(deploy, hy=2.0, cy=3.0, ey=-2.0, er=1.0, lf=76.0, la=14.0, lt=60.0, le=22.0,
               pz=-0.040)
    kick = dict(aim, cp=-4.0, sp=0.0, ep=-7.0, pz=-0.054)
    keys = [
        (0.00, P()),
        (0.35, P(**roll_r)),
        (0.70, P(**roll_l)),
        (1.05, P(**fist)),
        (1.45, P(**deploy)),
        (1.90, P(**sweep_r)),
        (2.40, P(**sweep_l)),
        (2.80, P(**aim)),
        (2.92, P(**kick)),
        (3.15, P(**aim)),
        (3.60, P(**dict(fist, lf=34.0, le=44.0, ey=0.0))),
        (4.00, P()),
    ]
    pkeys = [(0.0, 0.0), (1.15, 0.0), (1.55, LAUNCH_DEG + 2.0), (1.70, LAUNCH_DEG),
             (2.84, LAUNCH_DEG), (2.90, LAUNCH_DEG - 12.0), (3.05, LAUNCH_DEG + 1.0),
             (3.20, LAUNCH_DEG), (3.72, 0.0), (4.00, 0.0)]

    def pose(t):
        p = body(keys_at(keys, t, loop=T), feet=feet)
        launcher_at(p, track(pkeys, t))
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


def key_clips(poses):
    """Key every clip at 30 fps as an NLA track on the armature and on the launcher node;
    the exporter merges the tracks of one name into one glTF animation."""
    ex = extras()
    for name, (fn, dur, loop) in poses.items():
        L.key_clip(TP.arm, TP.rig, name, int(math.floor(dur * L.FPS + 1e-6)), fn, ex)
    for o in [TP.arm] + list(ex.values()):
        if o.animation_data:
            o.animation_data.action = None


def clear_clips():
    """Drop the NLA tracks again, so the renders can pose the rig directly."""
    for o in [TP.arm, TP.launcher]:
        o.animation_data_clear()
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
# First-person arms (the shared reference body, so the layout matches every legend's)
# --------------------------------------------------------------------------------------

# right hand: pistol grip 30 x 48 mm raked 18 degrees, index fingertip on the trigger
FP_GRIP = dict(center=(-0.034, 0.076), ax=0.015, ay=0.024, rake=18.0)
FP_TRIGGER = (-0.037, 0.127, 0.027)
# left hand: around a 34 mm vertical foregrip, thumb up along it
FP_SUPPORT = dict(center=(-0.035, 0.080), ax=0.017, ay=0.017)
FP_EYE = Vector((0.0, -0.075, 1.755))    # first-person camera on the reference body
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
FP_REFERENCE = os.path.join(REPO, 'public', 'assets', 'legends', 'tether_fp_arms.json')


class FP:
    frames = {}      # segment -> camera-space frame (x hinge, y along, z front)
    objs = {}        # object name -> object
    meshes = {}


def fp_camera():
    """Body space -> camera space (the camera at the eye, looking along +Y)."""
    return Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Translation(-FP_EYE)


def fp_layout():
    """Default first-person pose solved on the shared reference body (tether.py's joints and
    lengths, see REF_BODY): both hands on a rifle-like weapon. Returns segment ->
    camera-space frame."""
    arm = L.build_armature(ID + '_fp_reference', skeleton(REF_BODY))
    rig = L.Rig(arm)
    rest = {n: rig.rest[n].to_3x3() for n in BONES}
    C = fp_camera()
    Ci = C.inverted()
    R = Ci.to_3x3()                  # hands square to the camera: x right, y fwd, z up
    p = rig.pose()
    p.set_world_loc('hips', rig.rest['hips'].translation)
    p.set_world_rot('hips', rest['hips'])
    Rs = Rw(FP_TWIST * 0.4)
    p.set_world_rot('spine', Rs @ rest['spine'])
    Rc = Rs @ Rw(FP_TWIST * 0.6)
    p.set_world_rot('chest', Rc @ rest['chest'])
    p.set_world_rot('neck', Rc.to_quaternion().slerp(Quaternion(), 0.45).to_matrix()
                    @ rest['neck'])
    p.set_world_rot('head', rest['head'])
    # right hand square to the weapon (which points from the grip to the foregrip), elbow down
    d = FP_SUPPORT_AT - FP_GRIP_AT
    yaw = math.atan2(-d.x, d.y)
    Rr = R @ Matrix.Rotation(yaw, 3, 'Z')
    g = Vector((FP_GRIP['center'][0], FP_GRIP['center'][1], 0.0))
    miss_r = L.ik_two_bone(p, 'upperarm_R', 'forearm_R', Ci @ FP_GRIP_AT - Rr @ g,
                           R @ Vector((0.25, -0.3, -1.0)), flex_sign=1.0)
    p.set_world_rot('hand_R', Rr)
    # left hand turned about the round foregrip toward the forearm
    Rl = R @ Matrix.Rotation(math.radians(FP_SUPPORT_TURN), 3, 'Z')
    s = Vector((-FP_SUPPORT['center'][0], FP_SUPPORT['center'][1], 0.0))
    miss_l = L.ik_two_bone(p, 'upperarm_L', 'forearm_L', Ci @ FP_SUPPORT_AT - Rl @ s,
                           R @ Vector((-0.6, -0.2, -1.0)), flex_sign=1.0)
    p.set_world_rot('hand_L', Rl)
    L.log('  fp layout: reach miss R %.4f L %.4f m' % (miss_r, miss_l))
    frames = {b: C @ p.G(b) for b in FP_SEGMENTS}
    data = arm.data
    bpy.data.objects.remove(arm, do_unlink=True)
    bpy.data.armatures.remove(data)
    return frames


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
        L.place(build_forearm('forearm_' + sfx, right), frames['forearm_' + sfx])
        hp = build_hand('hand_' + sfx, grip if right else support)
        if not right:
            for o in hp:
                L.mirrored(o)
        L.place(hp, frames['hand_' + sfx])
    gframes = {b: frames[b] @ TO_GLTF_Y for b in FP_SEGMENTS}
    stats = {}
    made = L.bake_groups('', gframes, stats=stats)
    purge_orphans()
    bpy.context.view_layer.update()
    FP.frames = frames
    FP.meshes = made
    FP.objs = dict(made)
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
    for name in FP_SEGMENTS:
        n = nodes[name]
        layout[name] = dict(translation=_r(n.get('translation', [0, 0, 0]), 5),
                            rotation=_r(n.get('rotation', [0, 0, 0, 1]), 6))
    ax = math.radians(FP_GRIP['rake'])
    data = {
        'name': ID + '_fp_arms',
        'file': os.path.basename(path),
        'units': 'meters',
        'objects': {
            'segments': list(FP_SEGMENTS),
            'note': 'six segments at the top level, no other objects (the launcher rides on '
                    'the back and stays out of the first-person view)',
        },
        'axes': 'glTF axes in every segment: origin at the proximal joint (shoulder, elbow, '
                'wrist), +Y along the segment toward the next joint, +X the hinge axis. The '
                'elbow folds the forearm toward the upper arm +Z. Hands: +Y toward the '
                'fingers, +Z thumb side; +X is the back of the right hand and the palm of the '
                'left hand (the left side is mirrored).',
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
    missing = [n for n in FP_SEGMENTS if n not in objs]
    check(not missing, 'objects present after re-import %s' % (missing or ''), problems)
    others = sorted(n for n in objs if n not in FP_SEGMENTS)
    check(not others, 'no other objects %s' % (others or ''), problems)
    par = {n: (objs[n].parent.name if objs[n].parent else None) for n in FP_SEGMENTS if n in objs}
    check(all(v is None for v in par.values()), 'segments at the top level %s' % par, problems)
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
    # the hand meshes must not swallow their grip axes: no vertex closer than the grip radius
    for hand, key, r in (('hand_R', 'grip_point', FP_GRIP['ax']),
                         ('hand_L', 'support_point', FP_SUPPORT['ax'])):
        pts, _ = P.mesh_points([np.eye(4)] * len(P.nodes), idx[hand])
        c = np.array(meta[hand][key])
        d = np.linalg.norm(pts[:, [0, 1]] - c[[0, 1]], axis=1)
        near = (np.abs(pts[:, 2] - c[2]) < 0.03)
        L.log('  %s: closest vertex to the grip axis %.4f m (grip half width %.3f)' % (
            hand, float(d[near].min()), r))
    # the same default layout as the other legends' arms (tether_fp_arms.json)
    if os.path.exists(FP_REFERENCE):
        with open(FP_REFERENCE, encoding='utf-8') as f:
            ref = json.load(f)
        worst_t, worst_r = 0.0, 0.0
        for n in FP_SEGMENTS:
            a = meta['default_layout']['nodes'][n]
            b = ref['default_layout']['nodes'][n]
            worst_t = max(worst_t, float(np.linalg.norm(np.array(a['translation'])
                                                        - np.array(b['translation']))))
            qa = np.array(a['rotation'], dtype=np.float64)
            qb = np.array(b['rotation'], dtype=np.float64)
            qa /= np.linalg.norm(qa)
            qb /= np.linalg.norm(qb)
            if float(np.dot(qa, qb)) < 0.0:
                qb = -qb
            # rotation angle between the two (robust for tiny angles)
            ang = 4.0 * math.atan2(float(np.linalg.norm(qa - qb)), float(np.linalg.norm(qa + qb)))
            worst_r = max(worst_r, math.degrees(ang))
        same = all(meta[h][k] == ref[h][k] for h, k in (
            ('hand_R', 'grip_point'), ('hand_R', 'grip_axis'), ('hand_R', 'trigger_point'),
            ('hand_L', 'support_point'), ('hand_L', 'support_axis')))
        check(worst_t < 1e-3 and worst_r < 0.05 and same,
              'default layout and grip points match tether_fp_arms.json (%.5f m, %.3f deg)' % (
                  worst_t, worst_r), problems)
    L.log('verify done: %d problem(s)' % len(problems))
    for pmsg in problems:
        L.log('  PROBLEM', pmsg)
    return problems


def _world_from(P, trs):
    """World matrices of a glTF player from explicit local (t, r, s) per node."""
    Wm = [None] * len(P.nodes)
    for i in P.order:
        tt, r, s = trs[i]
        M = np.eye(4)
        M[:3, :3] = L._qmat(r) * np.asarray(s)[None, :]
        M[:3, 3] = tt
        p = P.parent[i]
        Wm[i] = M if p < 0 else Wm[p] @ M
    return Wm


def launcher_sweep(P, idx, mesh_nodes, skip):
    """The whole launcher swing (-6 to 96 degrees, 1 degree steps) on the rest pose: which
    parts would it pass through? Returns {(a, b): (triangle pairs, angle)}."""
    from mathutils.bvhtree import BVHTree
    li = idx[TP_MESH_NAMES['launcher']]
    trs = [list(x) for x in P.local(None, 0.0)]
    q0 = np.array(trs[li][1], dtype=np.float64)
    W0 = _world_from(P, trs)
    trees = {}
    for i in mesh_nodes:
        if i == li:
            continue
        pair = tuple(sorted((P.names[i], P.names[li])))
        if pair in skip:
            continue
        pts, tri = P.mesh_points(W0, i)
        trees[i] = BVHTree.FromPolygons([tuple(v) for v in pts], [tuple(f) for f in tri],
                                        all_triangles=True, epsilon=0.0)
    hits = {}
    for deg in range(-6, 97):
        h = math.radians(deg) * 0.5
        qx = np.array([math.sin(h), 0.0, 0.0, math.cos(h)])      # about local X (x, y, z, w)
        x1, y1, z1, w1 = q0
        x2, y2, z2, w2 = qx
        q = np.array([w1 * x2 + x1 * w2 + y1 * z2 - z1 * y2,
                      w1 * y2 - x1 * z2 + y1 * w2 + z1 * x2,
                      w1 * z2 + x1 * y2 - y1 * x2 + z1 * w2,
                      w1 * w2 - x1 * x2 - y1 * y2 - z1 * z2])
        trs[li][1] = q
        Wm = _world_from(P, trs)
        pts, tri = P.mesh_points(Wm, li)
        lt = BVHTree.FromPolygons([tuple(v) for v in pts], [tuple(f) for f in tri],
                                  all_triangles=True, epsilon=0.0)
        for i, tr in trees.items():
            n = len(lt.overlap(tr))
            if n:
                pair = tuple(sorted((P.names[i], P.names[li])))
                if n > hits.get(pair, (0, 0))[0]:
                    hits[pair] = (n, deg)
    return hits


GROUNDED = ('idle', 'walk', 'run', 'crouch_idle', 'crouch_walk', 'jump', 'slide', 'ability',
            'knocked_crawl', 'showcase')
SLIP_MAX = {'walk': 0.03, 'run': 0.08, 'crouch_walk': 0.03}     # m/s, worst frame
HEIGHT = (1.78, 1.84)    # top of the helmet (antenna tip excluded) at rest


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
    check(not missing and len(arms) == 1 and len(arms[0].data.bones) == len(BONES),
          'one armature with the 20 bones after re-import %s' % (missing or ''), problems)
    want_nodes = [ID + '_launcher', ID + '_muzzle', ID + '_beacon']
    gone = [n for n in want_nodes if n not in names]
    check(not gone, 'nodes %s present %s' % (', '.join(want_nodes), gone or ''), problems)
    mats = sorted({m.name for o in meshes for m in o.data.materials if m})
    check(set(mats) == set(MATERIALS), 'materials %s' % mats, problems)
    check(20000 <= tris <= 35000, 'triangles after re-import: %d' % tris, problems)
    check(not j.get('images') and not j.get('textures'), 'no image textures', problems)
    clip_names = [a['name'] for a in s['animations']]
    check(sorted(clip_names) == sorted(poses), 'clips %s' % clip_names, problems)
    n_anim = len(BONES) + 1
    for a in s['animations']:
        dur = poses[a['name']][1] if a['name'] in poses else -1
        check(abs(a['duration'] - dur) < 1e-3 and a['channels'] == 3 * n_anim and
              len(a['targets']) == n_anim and ID + '_launcher' in a['targets'],
              'clip %-13s %.3f s, %d channels, %d keys, nodes %d' % (
                  a['name'], a['duration'], a['channels'], a['max_keys'], len(a['targets'])),
              problems)
    act_ranges = {}
    for a in acts:
        fr = a.frame_range
        act_ranges[a.name] = round((fr[1] - fr[0]) / L.FPS, 3)
    L.log('  re-imported actions:', sorted(act_ranges.items()))
    # --- glTF evaluator: hierarchy, size, motion
    P = L.GltfPlayer(path)
    idx = {n: i for i, n in enumerate(P.names)}
    parent_name = {n: (P.names[P.parent[i]] if P.parent[i] >= 0 else None)
                   for n, i in idx.items()}
    bad_parent = []
    for g, o in TP_MESH_NAMES.items():
        want = MESH_BONE.get(g, g)
        if parent_name.get(o) != want:
            bad_parent.append((o, parent_name.get(o)))
    if parent_name.get(ID + '_muzzle') != ID + '_launcher':
        bad_parent.append((ID + '_muzzle', parent_name.get(ID + '_muzzle')))
    check(not bad_parent, 'every part is a child of its bone node, the muzzle of the launcher '
          '%s' % (bad_parent or ''), problems)
    joint_nodes = [idx[b] for b in BONES]
    mesh_nodes = [i for i, n in enumerate(P.nodes) if 'mesh' in n]
    W0 = P.world(None, 0.0)
    allp = np.vstack([P.mesh_points(W0, i)[0] for i in mesh_nodes])
    hp, _ = P.mesh_points(W0, idx[TP_MESH_NAMES['head']])
    # the helmet top without the antenna: the highest point within 6 cm of the center line
    top = float(hp[np.abs(hp[:, 0]) < 0.06][:, 1].max())
    fp_, _ = P.mesh_points(W0, idx[TP_MESH_NAMES['foot_L']])
    check(abs(float(allp[:, 1].min())) < 1e-3 and HEIGHT[0] <= top <= HEIGHT[1],
          'rest pose: feet on y = 0 (%.4f), helmet top %.3f m, antenna tip %.3f m' % (
              float(allp[:, 1].min()), top, float(allp[:, 1].max())), problems)
    check(float(fp_[:, 2].max()) > -float(fp_[:, 2].min()) + 0.05,
          'faces +Z (toes at z %.3f, heels at %.3f)' % (float(fp_[:, 2].max()),
                                                       float(fp_[:, 2].min())), problems)
    lp, _ = P.mesh_points(W0, idx[TP_MESH_NAMES['launcher']])
    check(float(lp[:, 0].max()) < -0.10 and float(lp[:, 2].max()) < 0.0,
          'launcher behind the right shoulder at rest (x %.3f..%.3f, z %.3f..%.3f)' % (
              float(lp[:, 0].min()), float(lp[:, 0].max()), float(lp[:, 2].min()),
              float(lp[:, 2].max())), problems)
    # pairs that meet by design: neighbors across a joint (except the shoulder plates and the
    # upper arms, which must stay apart), the launcher and the chest it is mounted on, the
    # beacon and the belt it is clipped to, and whatever touches at rest
    skip = set()
    groups = list(TP_MESH_NAMES.items())
    for g, o in groups:
        for g2, o2 in groups:
            if o2 <= o:
                continue
            pair = (o, o2)
            if g in MESH_BONE or g2 in MESH_BONE:
                if MESH_BONE.get(g) == g2 or MESH_BONE.get(g2) == g:
                    skip.add(pair)
                continue
            par, par2 = TP.rig.parent.get(g), TP.rig.parent.get(g2)
            if par == g2 or par2 == g:
                kinds = {g.split('_')[0], g2.split('_')[0]}
                if kinds != {'shoulder', 'upperarm'}:
                    skip.add(pair)
    rest = L.overlap_pairs(P, W0, mesh_nodes, set())
    skip |= set(rest)
    L.log('  touching at rest (ignored):', sorted(k for k in rest))
    sweep = launcher_sweep(P, idx, mesh_nodes, skip)
    check(not sweep, 'the launcher swings from -6 to 96 degrees without touching anything '
          '%s' % (sweep or ''), problems)
    report = {}
    feet = {s_: idx[TP_MESH_NAMES['foot_' + sx(s_)]] for s_ in (-1, 1)}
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
            for pair, c in L.overlap_pairs(P, Wm, mesh_nodes, skip).items():
                if c > hits.get(pair, (0, 0))[0]:
                    hits[pair] = (c, round(t, 3))
        seam = 0.0
        if loop:
            Wa, Wb = P.world(name, 0.0), P.world(name, dur)
            for ji in joint_nodes + mesh_nodes:
                seam = max(seam, float(np.abs(Wa[ji] - Wb[ji]).max()))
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
        if loop:
            check(seam < 2e-3, '%s loops seamlessly' % name, problems)
        check(not hits, '%s: no part passes through another' % name, problems)
        if name in GROUNDED:
            check(-0.012 <= low <= 0.012, '%s: on the ground (lowest %.4f)' % (name, low),
                  problems)
        elif name == 'fall':
            check(low > 0.0, '%s: airborne (lowest %.4f)' % (name, low), problems)
        else:
            check(low > -0.06, '%s: lowest %.4f' % (name, low), problems)
        if slip:
            check(max(w[0] for w in slip) <= SLIP_MAX[name] and min(w[3] for w in slip) > 0,
                  '%s: planted feet slip at most %.3f m/s' % (name, max(w[0] for w in slip)),
                  problems)
    L.log('verify done: %d problem(s)' % len(problems))
    for pmsg in problems:
        L.log('  PROBLEM', pmsg)
    return report, problems


# --------------------------------------------------------------------------------------
# Contact sheets (workbench) for checking the clips
# --------------------------------------------------------------------------------------

PREVIEW_DIRS = {'front': (0, -1, 0), 'back': (0, 1, 0), 'side_r': (-1, 0, 0), 'side_l': (1, 0, 0),
                'q34': (-0.75, -0.9, 0.25), 'q34b': (-0.8, 0.9, 0.2), 'top': (0.0, -0.3, 1.0)}


def _floor():
    bpy.ops.mesh.primitive_plane_add(size=12.0, location=(0.0, 0.0, 0.0))
    o = bpy.context.active_object
    o.name = 'sheet_floor'
    o['studio'] = 1
    m = bpy.data.materials.get('sheet_floor') or bpy.data.materials.new('sheet_floor')
    m.diffuse_color = (0.18, 0.18, 0.19, 1.0)
    o.data.materials.append(m)
    return o


def _workbench(res):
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
    _workbench(cell)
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
    L.apply_pose(TP.arm, new_pose(), ex)
    return L.compose_images(grid, os.path.join(folder, 'clip_%s.png' % name), cell)


# --------------------------------------------------------------------------------------
# Quick previews (workbench) for checking shapes
# --------------------------------------------------------------------------------------

def preview(folder, tag='rest', views=('front', 'side_r', 'back', 'q34'), focus=None,
            res=(900, 1100), objs=None):
    os.makedirs(folder, exist_ok=True)
    scene = bpy.context.scene
    _workbench(res)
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
DEFAULT_SHOTS = ('hero', 'turnaround', 'poses')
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


def canister(at, d, name):
    """Render-only smoke canister in flight along d (its coral nose ahead)."""
    at, d = Vector(at), Vector(d).normalized()
    return [rod(at - d * 0.036, at + d * 0.028, CAN_R, STEEL, name=name, segs=20),
            rod(at + d * 0.028, at + d * 0.044, CAN_R + 0.0008, ARMOR, name=name + '_nose',
                segs=20)]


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

HERO_FEET = {-1: (-0.165, 0.110, 12.0, 0.0), 1: (0.180, -0.180, 22.0, 0.0)}


def hero_pose():
    """Calling it in: left foot forward, the launcher deployed over the right shoulder, the
    left arm pointing the target out, the right fist low and braced."""
    p = body(P(px=-0.028, py=0.010, pz=-0.044, hy=-12.0, hp=4.0, hr=3.0, sp=2.0, sr=-1.5,
               cy=8.0, cp=1.0, cr=-2.0, ey=-4.0, ep=-3.0, er=1.5,
               rf=-4.0, ra=26.0, rt=32.0, re=62.0, rw=10.0, rs=-3.0,
               lf=74.0, la=14.0, lt=60.0, le=20.0, lw=-4.0, ls=6.0),
             feet=HERO_FEET)
    launcher_at(p, LAUNCH_DEG)
    return p


def render_hero(path, samples):
    L.clear_studio()
    objs = list(snapshot(hero_pose(), tag='hero').values())
    shoot(path, objs, cam_dir(38.0, 3.0), lens=65.0, margin=0.92, samples=samples)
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
    ('ability', 0.26, 52.0, 0.0),
    ('zipline_hang', 0.5, 32.0, 0.22),
]


def render_poses(path, samples, poses):
    L.clear_studio()
    groups, riders = [], []
    for i, (name, t, yaw, lift) in enumerate(POSE_SHOTS):
        if name not in poses:
            continue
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
            # two smoke canisters on their way out of the upper tubes
            mz = TP.empties['muzzle'].matrix_world
            R3 = M.to_3x3() @ mz.to_3x3()
            d = R3.col[1].normalized()
            o = M @ mz.translation
            h = TUBE_PITCH * 0.5
            for k, (u, w, dist) in enumerate(((-h, -h, 0.58), (h, -h, 0.30))):
                at = o + R3 @ Vector((u, 0.0, w)) + d * dist
                objs += canister(at, d, 'canister%d' % k)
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
    bx, cy_ = _proxy_box, _proxy_cyl
    out = [
        bx('proxy_receiver', at(base + f * 0.020 - up * 0.010), (0.046, 0.240, 0.066), mat),
        bx('proxy_rail', at(base + f * 0.040 + up * 0.030), (0.024, 0.200, 0.010), mat),
        bx('proxy_sight', at(base - f * 0.060 + up * 0.044), (0.028, 0.036, 0.022), mat),
        bx('proxy_handguard', at(base + f * ((y0 + y1) / 2.0) - up * 0.004),
           (0.048, y1 - y0, 0.054), mat),
        cy_('proxy_barrel', at(base + f * (y1 + 0.045)), 0.011, 0.09, mat),
        cy_('proxy_muzzle', at(base + f * (y1 + 0.100)), 0.016, 0.040, mat),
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
    tmp = tempfile.mkdtemp(prefix=ID + '_fp_')
    studio_png = os.path.join(tmp, 'studio.png')
    view_png = os.path.join(tmp, 'view.png')
    lo, hi = bounds(L.eval_points(objs))
    L.clear_studio()
    shoot(studio_png, objs, Vector((0.75, 0.50, 0.22)).normalized(), lens=70.0, margin=0.86,
          scale=0.8, back=1.4, samples=samples, floor_z=lo.z - 0.20)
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
    ap = argparse.ArgumentParser(prog='salvo.py')
    ap.add_argument('--out', default=os.path.join(REPO, 'public', 'assets', 'legends'))
    ap.add_argument('--showcase', default=os.path.join(REPO, 'docs', 'showcase', 'legends'))
    ap.add_argument('--preview', default='', help='folder for workbench previews')
    ap.add_argument('--samples', type=int, default=160)
    ap.add_argument('--no-render', action='store_true')
    ap.add_argument('--only', default='')
    ap.add_argument('--report', action='store_true', help='print triangles per part')
    ap.add_argument('--clips', default='', help='comma separated clip names (default: all)')
    ap.add_argument('--sheets', default='', help='folder for clip contact sheets')
    ap.add_argument('--shots', default=','.join(DEFAULT_SHOTS),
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
    if args.sheets or args.preview:
        for name, (fn, dur, loop) in poses.items():
            if args.sheets:
                clip_sheet(args.sheets, name, fn, dur)
                L.log('sheet', name)
        if args.preview:
            preview(args.preview)
            preview(args.preview, tag='head', views=('front', 'side_r', 'q34', 'q34b'),
                    focus=((0.0, 0.0, 1.62), 0.42))
            L.apply_pose(TP.arm, hero_pose(), extras())
            preview(args.preview, tag='hero', views=('front', 'side_r', 'q34', 'q34b'))
            L.apply_pose(TP.arm, new_pose(), extras())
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
