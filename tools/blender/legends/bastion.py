"""
BASTION - shield generator guardian, the CONTROLLER legend of DRIFTLINE.

The biggest legend: a 2.0 m heavy guardian robot in a fully enclosed hard-surface suit built
from rigid parts, off-white and slate gray armor plates over dark steel joints with blue light
strips. A squared helmet with a narrow T-shaped blue visor, layered shoulder plates (a big
pauldron on each shoulder housing over a slate plate on the upper arm), thick gauntlets and
heavy boots. On the back a large rectangular shield generator: vertical cooling fins over a
glowing core and a small sensor dish on top. On the left forearm a hexagonal emitter disc (the
shield projector) with a blue light rim.

Builds everything from nothing (Blender 4.5 LTS, bpy only):
  public/assets/legends/bastion.glb            third person: the 20-bone armature of every
                                               legend, rigid parts parented to bones, 12 clips
  public/assets/legends/bastion_fp_arms.glb    first-person arms for 2-bone IK
  public/assets/legends/bastion_fp_arms.json   segment lengths, grip / support points, names
  docs/showcase/legends/bastion-hero.png       3/4 hero shot
  docs/showcase/legends/bastion-turnaround.png front, side, back
  docs/showcase/legends/bastion-poses.png      run, slide, ability, zipline_hang
  docs/showcase/legends/bastion-fp-arms.png    first-person arms

Run from the repository root (see tools/blender/legends/README.md):
  blender -b --factory-startup -P tools/blender/legends/bastion.py -- [options]

Special nodes besides the bones and their parts (glTF names and axes):
  bastion_dish     child of chest: the sensor dish on the generator pack. It turns about its
                   mast, the node's local +Y (vertical at rest), in idle, crouch_idle and
                   showcase; every clip keys it.
  bastion_emitter  child of forearm_L: the hexagonal emitter disc. Its local +Y is the disc
                   normal (out of the arm), the origin the middle of the disc's mount face. It
                   spins about +Y in ability and showcase; every clip keys it.
  bastion_throw    empty, child of hand_R: the middle of the fist, where the dome generator is
                   held in `ability`. The clip lets go of it at RELEASE seconds.

Shoulders: the pauldron is part of the shoulder (clavicle) bone and the plate under it part of
the upper arm. Both are shells around the ball of the shoulder joint, the pauldron outside
radius PAULDRON_IN and everything the upper arm carries near the joint inside DELTOID_OUT, so
the arm can turn under the pauldron in any direction without the two touching.

The first-person arms are BASTION's arms posed on the shared reference body (the proportions of
tether.py's skeleton), so every legend's arms load into the same default camera-space layout;
the arm segments keep the lengths every legend shares, in third person too.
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
from legend_common import (box, boolean, fillet, loft, prism, rot, rrect,  # noqa: E402
                           xform)

ID = 'bastion'
REPO = L.REPO

# --------------------------------------------------------------------------------------
# Palette (sRGB hex, converted to linear in the materials)
# --------------------------------------------------------------------------------------

PLATE = 'bastion_plate'    # off-white armor plates
SLATE = 'bastion_slate'    # slate gray plates and trims
STEEL = 'bastion_steel'    # dark steel joints, frames, soles
METAL = 'bastion_metal'    # bare metal: axles, piston rods, cooling fins
GLASS = 'bastion_glass'    # dark glass: lenses and sensor windows
LIGHT = 'bastion_light'    # blue emissive light strips (BASTION's signature color)

MATERIALS = {
    PLATE: dict(hex_color='#e2e0da', metallic=0.0, roughness=0.40),
    SLATE: dict(hex_color='#5a636e', metallic=0.05, roughness=0.46),
    STEEL: dict(hex_color='#282c33', metallic=0.50, roughness=0.42),
    METAL: dict(hex_color='#8c929b', metallic=1.0, roughness=0.30),
    GLASS: dict(hex_color='#0a0e14', metallic=0.0, roughness=0.08),
    LIGHT: dict(hex_color='#4fa8ff', metallic=0.0, roughness=0.30, emission='#4fa8ff',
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

# BASTION: 2.0 m to the top of the helmet, long legs, a broad deep chest, very broad shoulders.
# The arm segments keep the lengths every legend shares (the first-person arms use them).
BODY = dict(
    hips=((0.0, 0.0, 1.020), (0.0, 0.0, 1.135)),
    spine=((0.0, 0.0, 1.135), (0.0, 0.006, 1.330)),
    chest=((0.0, 0.006, 1.330), (0.0, 0.0, 1.630)),
    neck=((0.0, 0.0, 1.630), (0.0, -0.012, 1.738)),
    head=((0.0, -0.012, 1.738), (0.0, -0.012, 1.930)),
    shoulder_pivot=(0.064, 0.010, 1.596), shoulder_tail=0.290,
    shoulder_joint=(0.310, 0.015, 1.580),
    hip_joint=(0.128, 0.0, 0.995), knee=(0.134, -0.004, 0.540),
    abduct=38.0, swing=5.0, elbow=15.0, wrist=4.0, knee_bend=4.0,
    arm=(UPPER_ARM, FOREARM, HAND), leg=(0.455, 0.440, 0.205), toe=(0.20, 0.056),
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
    """Closed ring wall through superellipse stations, `thick` m thick inward (a collar)."""
    n = nseg(n)
    outer, inner = [], []
    for w, a, b, e, cu, cv in stations:
        outer.append(_ring(axis, w, cu, cv, se_ring(a + grow, b + grow, e, n)))
        inner.append(_ring(axis, w, cu, cv, se_ring(a + grow - thick, b + grow - thick, e, n)))
    return loft(outer + inner[::-1], closed=True, **kw)


def sphere(c, r, segs=16, rings=10, axis='Z', **kw):
    rings = max(4, nseg(rings * 2) // 2)
    prof = [(r * math.sin(math.pi * i / rings), -r * math.cos(math.pi * i / rings))
            for i in range(rings + 1)]
    kw.setdefault('bw', 0.0)
    return revolve(prof, segs, axis=axis, c=c, **kw)


def sphere_cap(c, n, u, r0, r1, A, B, e=3.0, rings=6, segs=28, s0=0.05, **kw):
    """Curved plate between the spheres of radius r0 < r1 around c, over the directions
    normalize(n + s * (a u + b v)), (a, b) on a superellipse with half axes A, B (tangents of
    the angular half sizes along u and v = n x u) and s up to 1. Such a plate stays concentric
    with a ball joint at c whatever the joint does."""
    c, n = Vector(c), Vector(n).normalized()
    u = Vector(u)
    u = (u - n * u.dot(n)).normalized()
    v = n.cross(u)
    outline = se_ring(A, B, e, nseg(segs))
    ss = [s0 + (1.0 - s0) * i / (rings - 1) for i in range(rings)]

    def ring(s, r):
        return [c + (n + (u * a + v * b) * s).normalized() * r for a, b in outline]

    rs = [ring(s, r1) for s in ss] + [ring(s, r0) for s in reversed(ss)]
    return loft(rs, cap0=True, cap1=True, **kw)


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


def stripe(surface, cutter_center, cutter_size, **kw):
    """Trim stripe: a slightly grown copy of a surface intersected with a box."""
    cut = box(cutter_center, cutter_size, group=None, mat=STEEL)
    boolean(surface, cut, op='INTERSECT')
    L.tag(surface, **kw)
    return surface


def hexagon(R, phase=math.pi / 2.0, rf=0.0, c=(0.0, 0.0)):
    """Regular hexagon of circumradius R (a corner at angle `phase`), corners rounded by rf."""
    pts = [(c[0] + R * math.cos(phase + math.pi * i / 3.0),
            c[1] + R * math.sin(phase + math.pi * i / 3.0)) for i in range(6)]
    return fillet(pts, rf, n=3) if rf > 0.0 else pts


# --------------------------------------------------------------------------------------
# Helmet and neck (world space)
# --------------------------------------------------------------------------------------

HEAD_ST = [  # z, half width, half depth, exponent, cx, cy: a squared helmet
    (1.752, 0.062, 0.070, 3.0, 0.0, 0.004),
    (1.762, 0.086, 0.096, 3.8, 0.0, -0.002),
    (1.782, 0.098, 0.111, 4.8, 0.0, -0.008),
    (1.835, 0.102, 0.116, 5.2, 0.0, -0.010),
    (1.905, 0.100, 0.114, 5.2, 0.0, -0.010),
    (1.950, 0.094, 0.107, 4.8, 0.0, -0.008),
    (1.974, 0.082, 0.094, 4.2, 0.0, -0.006),
    (1.988, 0.062, 0.072, 3.6, 0.0, -0.004),
    (1.995, 0.032, 0.038, 3.0, 0.0, -0.002),
    (1.998, 0.010, 0.012, 2.6, 0.0, 0.0),
]
VISOR_Z = 1.876          # the bar of the T visor
T_BAR = (0.074, 0.0075)  # its half length and half height
T_STEM = (0.0065, 0.054) # half width and length (from the bar's middle down) of the stem
HEAD_TOP = 1.998


def head_station(z, grow=0.0):
    """Interpolated helmet section at height z -> (a, b, e, cy)."""
    st = HEAD_ST
    for i in range(len(st) - 1):
        if st[i][0] <= z <= st[i + 1][0]:
            t = (z - st[i][0]) / (st[i + 1][0] - st[i][0])
            a = L.lerp(st[i][1], st[i + 1][1], t) + grow
            b = L.lerp(st[i][2], st[i + 1][2], t) + grow
            e = L.lerp(st[i][3], st[i + 1][3], t)
            cy = L.lerp(st[i][5], st[i + 1][5], t)
            return a, b, e, cy
    raise ValueError(z)


def head_front_y(x, z, grow=0.0):
    """y of the helmet's front surface at (x, z)."""
    a, b, e, cy = head_station(z, grow)
    return cy - b * max(0.0, 1.0 - abs(x / a) ** e) ** (1.0 / e)


def t_outline(grow=0.0):
    """The T visor in the (x, z) plane."""
    hx, hz = T_BAR[0] + grow, T_BAR[1] + grow
    sw, sl = T_STEM[0] + grow, T_STEM[1] + grow
    z = VISOR_Z
    pts = [(-hx, z + hz), (-hx, z - hz), (-sw, z - hz), (-sw, z - sl), (sw, z - sl),
           (sw, z - hz), (hx, z - hz), (hx, z + hz)]
    return fillet(pts, [0.006, 0.006, 0.003, 0.005, 0.005, 0.003, 0.006, 0.006], n=3)


def build_head():
    g = 'head'
    shell = loft_se(HEAD_ST, 32, axis='Z', mat=PLATE, group=g, bw=0.004, bs=2, ba=40.0)
    # slate face plate over the front, the T cut through it and the shell
    st = []
    for z in (1.796, 1.830, 1.870, 1.905, 1.934):
        a, b, e, cy = head_station(z)
        st.append((z, a, b, e, 0.0, cy))
    face = cshell(st, 26, math.pi + 0.52, 2 * math.pi - 0.52, 0.010, axis='Z', grow=0.003,
                  mat=SLATE, group=g, bw=0.003, bs=1)
    boolean(shell, prism(t_outline(), 0.10, axis='Y', at=-0.125, group=None, mat=STEEL),
            pre_bevel=True)
    boolean(face, prism(t_outline(), 0.10, axis='Y', at=-0.125, group=None, mat=STEEL))
    # the glowing T, 6 mm behind the helmet surface
    lit = loft_se(HEAD_ST, 32, axis='Z', grow=-0.006, group=g, mat=LIGHT)
    boolean(lit, prism(t_outline(0.0012), 0.10, axis='Y', at=-0.125, group=None, mat=STEEL),
            op='INTERSECT')
    L.tag(lit, group=g, bw=0.0, bs=0)
    # slate crest over the crown, front to back
    crest = loft_se(HEAD_ST, 32, axis='Z', grow=0.005, group=g, mat=SLATE)
    stripe(crest, (0.0, 0.0, 1.982), (0.034, 0.30, 0.10), group=g, bw=0.002, bs=1)
    # ear blocks with a light strip each
    for sx in (-1.0, 1.0):
        a, b, e, cy = head_station(1.850)
        ear = prism(rrect(0.014, 1.852, 0.094, 0.082, 0.020, n=3), 0.022, axis='X',
                    at=(a + 0.007) * sx, mat=STEEL, group=g, bw=0.003, bs=1)
        L.tag(ear, group=g, ba=40.0)
        obox(((a + 0.0185) * sx, 0.010, 1.852), (0.004, 0.056, 0.0085), mat=LIGHT, group=g,
             bw=0.0, bs=0)
    # chin guard with three dark vent slots
    st = []
    for z in (1.758, 1.776, 1.797):
        a, b, e, cy = head_station(z)
        st.append((z, a + 0.003, b + 0.004, e, 0.0, cy))
    cshell(st, 16, math.pi + 0.92, 2 * math.pi - 0.92, 0.022, axis='Z', mat=STEEL, group=g,
           bw=0.003, bs=1)
    for k in range(3):
        z = 1.768 + 0.010 * k
        y = head_front_y(0.0, z, 0.007)
        obox((0.0, y - 0.0005, z), (0.044 - 0.006 * k, 0.004, 0.0045), mat=GLASS, group=g,
             bw=0.0, bs=0)
    # socket ring under the helmet
    tube(0.064, 0.036, 1.736, 1.760, 22, axis='Z', mat=STEEL, group=g, bw=0.003, bs=1)


def build_neck():
    g = 'neck'
    cyl(0.050, 1.640, 1.752, 18, axis='Z', mat=STEEL, group=g, bw=0.002, bs=1)
    for z in (1.672, 1.697, 1.722):
        cyl(0.060, z - 0.008, z + 0.008, 22, axis='Z', mat=STEEL, group=g, bw=0.003, bs=1)
    for sx in (-1.0, 1.0):
        cyl(0.0075, 1.640, 1.742, 8, axis='Z', c=(0.040 * sx, -0.050, 0.0), mat=METAL, group=g,
            bw=0.0)
        cyl(0.0125, 1.640, 1.690, 10, axis='Z', c=(0.040 * sx, -0.050, 0.0), mat=STEEL, group=g,
            bw=0.0015, bs=1)


# --------------------------------------------------------------------------------------
# Torso: chest with the generator pack, the sensor dish, waist, pelvis
# --------------------------------------------------------------------------------------

CHEST_ST = [  # z, a, b, e, cx, cy (dark steel core)
    (1.300, 0.134, 0.098, 2.6, 0.0, 0.010),
    (1.345, 0.168, 0.112, 2.8, 0.0, 0.008),
    (1.420, 0.200, 0.124, 3.0, 0.0, 0.006),
    (1.500, 0.214, 0.130, 3.2, 0.0, 0.006),
    (1.570, 0.208, 0.126, 3.2, 0.0, 0.008),
    (1.618, 0.172, 0.110, 3.0, 0.0, 0.010),
    (1.650, 0.100, 0.080, 2.6, 0.0, 0.010),
]
UPPER_ST = [  # z, a, b, e: upper breastplate (front half)
    (1.432, 0.232, 0.158, 3.4),
    (1.500, 0.240, 0.164, 3.4),
    (1.560, 0.234, 0.158, 3.4),
    (1.602, 0.210, 0.144, 3.2),
    (1.632, 0.176, 0.124, 3.0),
]
LOWER_ST = [  # z, a, b, e: lower breastplate (front half), under the upper one
    (1.335, 0.172, 0.130, 3.0),
    (1.380, 0.200, 0.144, 3.2),
    (1.425, 0.222, 0.152, 3.4),
    (1.452, 0.228, 0.154, 3.4),
]
BACK_ST = [  # z, a, b, e: back plate (back half)
    (1.330, 0.162, 0.112, 2.8),
    (1.400, 0.200, 0.126, 3.0),
    (1.480, 0.222, 0.134, 3.2),
    (1.560, 0.218, 0.130, 3.2),
    (1.612, 0.184, 0.118, 3.0),
]
PACK = dict(x=0.186, y0=0.124, y1=0.318, z0=1.236, z1=1.660)   # generator pack box
FIN_Z = (1.316, 1.612)                                         # cooling fin span
FIN_X = [-0.1170 + 0.0260 * i for i in range(10)]
DISH_BASE = Vector((0.112, 0.272, 1.671))                      # dish turntable (top of the pack)
DISH_TILT = 40.0                                               # dish faces up and back


def _half_plate(st, t0, t1, grow=0.0, cy=0.004, n=26, **kw):
    rings = []
    n = nseg(n)
    for z, a, b, e in st:
        pts = se_ring(a + grow, b + grow, e, n, t0, t1)
        rings.append([Vector((u, cy + v, z)) for u, v in pts])
    return loft(rings, **kw)


def build_chest():
    g = 'chest'
    loft_se(CHEST_ST, 34, axis='Z', mat=STEEL, group=g, bw=0.004, bs=2, ba=40.0)
    up = _half_plate(UPPER_ST, math.pi + 0.06, 2 * math.pi - 0.06, mat=PLATE, group=g,
                     bw=0.006, bs=2, ba=40.0)
    boolean(up, box((0.0, -0.17, 1.53), (0.008, 0.10, 0.22), group=None, mat=STEEL),
            pre_bevel=True)
    low = _half_plate(LOWER_ST, math.pi + 0.10, 2 * math.pi - 0.10, mat=SLATE, group=g,
                      bw=0.005, bs=2, ba=40.0)
    boolean(low, box((0.0, -0.15, 1.392), (0.40, 0.10, 0.007), group=None, mat=STEEL),
            pre_bevel=True)
    # two light strips across the upper breastplate, split at the sternum
    band = _half_plate(UPPER_ST, math.pi + 0.06, 2 * math.pi - 0.06, grow=0.0016, group=g,
                       mat=LIGHT)
    stripe(band, (0.0, -0.13, 1.588), (0.26, 0.10, 0.009), group=g, bw=0.0, bs=0)
    boolean(band, box((0.0, -0.15, 1.588), (0.06, 0.12, 0.03), group=None, mat=STEEL))
    # back plate (mostly under the pack)
    _half_plate(BACK_ST, 0.16, math.pi - 0.16, mat=PLATE, group=g, bw=0.006, bs=2, ba=40.0)
    # high collar: low in front, high at the back and the sides
    col = se_band([(1.598, 0.162, 0.124, 3.0, 0.0, 0.012), (1.645, 0.152, 0.116, 3.0, 0.0, 0.014),
                   (1.682, 0.134, 0.107, 2.8, 0.0, 0.016), (1.694, 0.128, 0.103, 2.8, 0.0, 0.016)],
                  30, 0.020, axis='Z', mat=SLATE, group=g, bw=0.004, bs=2, ba=40.0)
    boolean(col, obox((0.0, -0.11, 1.700), (0.36, 0.16, 0.10),
                      R=Matrix.Rotation(math.radians(20.0), 3, 'X'), group=None, mat=STEEL))
    # shoulder pivot bosses (the shoulder housings turn about these)
    for sx in (-1.0, 1.0):
        px, py, pz = SHOULDER_PIVOT
        cyl(0.031, -0.066, 0.066, 20, axis='Y', c=(px * sx, py, pz), mat=STEEL, group=g,
            bw=0.003, bs=2)


def build_pack():
    """The shield generator on the back (part of the chest)."""
    g = 'chest'
    x, y0, y1, z0, z1 = PACK['x'], PACK['y0'], PACK['y1'], PACK['z0'], PACK['z1']
    zc = 0.5 * (FIN_Z[0] + FIN_Z[1])
    zh = FIN_Z[1] - FIN_Z[0]
    # housing: a rounded box whose back face sweeps in toward the bottom
    side = fillet([(y0, z0), (y1 - 0.040, z0), (y1, z0 + 0.075), (y1, z1 - 0.020),
                   (y1 - 0.020, z1), (y0, z1)], [0.004, 0.030, 0.050, 0.020, 0.020, 0.004], n=4)
    housing = prism(side, 2.0 * x, axis='X', mat=SLATE, group=g, bw=0.0)
    boolean(housing, prism(rrect(0.0, 0.5 * (y0 + y1), 2.0 * x, y1 - y0 + 0.012, 0.036, n=4),
                           z1 - z0 + 0.04, axis='Z', at=0.5 * (z0 + z1), group=None, mat=STEEL),
            op='INTERSECT')
    boolean(housing, box((0.0, y1, zc), (0.264, 0.060, zh + 0.012), group=None, mat=STEEL))
    L.tag(housing, group=g, bw=0.006, bs=2, ba=40.0)
    # glowing core behind vertical cooling fins
    box((0.0, y1 - 0.0285, zc), (0.262, 0.004, zh + 0.010), mat=LIGHT, group=g, bw=0.0, bs=0)
    for fx in FIN_X:
        box((fx, y1 - 0.012, zc), (0.0075, 0.036, zh - 0.006), mat=METAL, group=g, bw=0.0015,
            bs=1)
    # off-white side panels with a light strip along the back edge
    sp = fillet([(y0 + 0.018, z0 + 0.028), (y1 - 0.048, z0 + 0.028), (y1 - 0.016, z0 + 0.088),
                 (y1 - 0.016, z1 - 0.034), (y1 - 0.036, z1 - 0.014), (y0 + 0.018, z1 - 0.014)],
                [0.010, 0.020, 0.040, 0.016, 0.016, 0.010], n=3)
    for sx in (-1.0, 1.0):
        prism(sp, 0.012, axis='X', at=(x + 0.004) * sx, mat=PLATE, group=g, bw=0.004, bs=2)
        obox(((x + 0.0105) * sx, y1 - 0.040, 0.5 * (z0 + z1) + 0.020), (0.003, 0.009, 0.25),
             mat=LIGHT, group=g, bw=0.0, bs=0)
    # top cap, a dark sensor window and the dish turntable boss
    prism(rrect(0.0, 0.5 * (y0 + y1) + 0.004, 2.0 * x - 0.030, y1 - y0 - 0.026, 0.026, n=3),
          0.014, axis='Z', at=z1 + 0.004, mat=PLATE, group=g, bw=0.004, bs=2)
    box((-0.060, 0.5 * (y0 + y1) + 0.010, z1 + 0.0115), (0.110, 0.050, 0.004), mat=GLASS,
        group=g, bw=0.0, bs=0)
    cyl(0.024, z1 + 0.008, DISH_BASE.z + 0.002, 16, axis='Z', c=(DISH_BASE.x, DISH_BASE.y, 0.0),
        mat=STEEL, group=g, bw=0.002, bs=1)
    # dark steel base with two exhaust slots
    prism(rrect(0.0, 0.5 * (y0 + y1), 2.0 * x - 0.020, y1 - y0 - 0.030, 0.024, n=3), 0.016,
          axis='Z', at=z0 - 0.002, mat=STEEL, group=g, bw=0.003, bs=1)
    for sx in (-1.0, 1.0):
        box((0.085 * sx, 0.5 * (y0 + y1) + 0.010, z0 - 0.010), (0.090, 0.030, 0.004), mat=GLASS,
            group=g, bw=0.0, bs=0)


def dish_frame():
    """The dish node's frame (world at rest): origin on the turntable, axes of the world, so
    its local Z (glTF +Y) is the mast it turns about."""
    return Matrix.Translation(DISH_BASE)


def build_dish():
    """Sensor dish on a short mast (group 'dish', turns about the vertical mast)."""
    g = 'dish'
    parts = []
    parts.append(cyl(0.018, 0.0, 0.012, 16, axis='Z', mat=STEEL, group=g, bw=0.002, bs=1))
    parts.append(cyl(0.0075, 0.010, 0.052, 10, axis='Z', mat=METAL, group=g, bw=0.0))
    parts.append(obox((0.0, 0.0, 0.056), (0.026, 0.016, 0.016), mat=STEEL, group=g, bw=0.003,
                      bs=1))
    M = Matrix.Translation((0.0, 0.0, 0.064)) @ Matrix.Rotation(math.radians(-DISH_TILT), 4, 'X')
    prof = [(0.0, -0.006), (0.030, -0.003), (0.052, 0.006), (0.060, 0.013), (0.060, 0.017),
            (0.052, 0.011), (0.030, 0.003), (0.0, 0.000)]
    bowl = [revolve(prof, 28, axis='Z', closed=True, mat=PLATE, group=g, bw=0.0),
            tube(0.0615, 0.0585, 0.012, 0.018, 28, axis='Z', mat=SLATE, group=g, bw=0.0),
            cyl(0.0042, 0.0, 0.036, 8, axis='Z', mat=METAL, group=g, bw=0.0),
            sphere((0.0, 0.0, 0.038), 0.0068, segs=10, rings=5, mat=LIGHT, group=g)]
    for o in bowl:
        xform(o, M)
    parts += bowl
    L.place(parts, dish_frame())
    return parts


def build_waist():
    g = 'spine'
    cyl(0.084, 1.112, 1.345, 24, axis='Z', mat=STEEL, group=g, bw=0.002, bs=1)
    for z in (1.165, 1.205, 1.245, 1.285):
        cyl(0.112, z - 0.009, z + 0.009, 28, axis='Z', c=(0.0, 0.004, 0.0), mat=STEEL,
            group=g, bw=0.003, bs=2)
    # armored abdomen: two slate bands in front, a steel plate at the back
    for (z0, z1, a, b) in ((1.150, 1.212, 0.132, 0.116), (1.216, 1.282, 0.142, 0.122)):
        cshell([(z0, a, b, 2.8, 0.0, 0.004), (z1, a + 0.008, b + 0.006, 2.8, 0.0, 0.004)], 16,
               math.pi + 0.50, 2 * math.pi - 0.50, 0.018, axis='Z', mat=SLATE, group=g,
               bw=0.004, bs=2)
    cshell([(1.146, 0.124, 0.112, 2.8, 0.0, 0.006), (1.296, 0.138, 0.120, 2.8, 0.0, 0.006)], 16,
           0.55, math.pi - 0.55, 0.018, axis='Z', mat=STEEL, group=g, bw=0.004, bs=2)
    # two pistons on the flanks (spine actuators)
    for sx in (-1.0, 1.0):
        cyl(0.0085, 1.150, 1.300, 8, axis='Z', c=(0.124 * sx, 0.034, 0.0), mat=METAL,
            group=g, bw=0.0)
        cyl(0.0145, 1.142, 1.222, 10, axis='Z', c=(0.124 * sx, 0.034, 0.0), mat=STEEL,
            group=g, bw=0.0015, bs=1)


def build_pelvis():
    g = 'hips'
    loft_se([(0.900, 0.070, 0.060, 2.6, 0.0, 0.008), (0.945, 0.140, 0.088, 2.8, 0.0, 0.006),
             (1.012, 0.172, 0.110, 3.0, 0.0, 0.0), (1.082, 0.162, 0.106, 3.0, 0.0, 0.0),
             (1.150, 0.122, 0.094, 2.8, 0.0, 0.004)], 30, axis='Z', mat=STEEL, group=g,
            bw=0.004, bs=2, ba=40.0)
    se_band([(1.090, 0.162, 0.106, 3.0, 0.0, 0.0), (1.124, 0.150, 0.102, 3.0, 0.0, 0.002)], 30,
            0.012, axis='Z', grow=0.006, mat=SLATE, group=g, bw=0.003, bs=1)
    front = fillet([(-0.098, 1.112), (0.098, 1.112), (0.090, 1.082), (0.050, 1.058),
                    (0.030, 0.995), (-0.030, 0.995), (-0.050, 1.058), (-0.090, 1.082)],
                   [0.012, 0.012, 0.016, 0.020, 0.010, 0.010, 0.020, 0.016], n=4)
    p = prism(front, 0.030, axis='Y', at=-0.112, mat=PLATE, group=g, bw=0.006, bs=2)
    xform(p, rot('X', -7.0, (0.0, -0.112, 1.02)))
    back = fillet([(-0.100, 1.118), (0.100, 1.118), (0.110, 1.022), (0.046, 0.942),
                   (-0.046, 0.942), (-0.110, 1.022)], [0.012, 0.012, 0.024, 0.014, 0.014, 0.024],
                  n=4)
    p = prism(back, 0.028, axis='Y', at=0.110, mat=PLATE, group=g, bw=0.006, bs=2)
    xform(p, rot('X', 8.0, (0.0, 0.110, 1.02)))
    # hip guards: slate plates over the flanks, above the hip joints, with a light strip
    st = [(1.000, 0.178, 0.112, 3.0, 0.0, 0.0), (1.048, 0.174, 0.110, 3.0, 0.0, 0.0),
          (1.090, 0.162, 0.106, 3.0, 0.0, 0.002)]
    for t0 in (-0.60, math.pi - 0.60):
        cshell(st, 12, t0, t0 + 1.20, 0.016, axis='Z', grow=0.012, mat=SLATE, group=g,
               bw=0.004, bs=1)
        band = cshell(st, 12, t0, t0 + 1.20, 0.004, axis='Z', grow=0.0136, mat=LIGHT, group=g)
        stripe(band, (0.0, 0.0, 1.030), (0.5, 0.3, 0.008), group=g, bw=0.0, bs=0)


# --------------------------------------------------------------------------------------
# Shoulders: clavicle housing and pauldron (world space; built right, left mirrored)
# --------------------------------------------------------------------------------------

PAULDRON_IN = 0.116      # the pauldron stays outside this radius around the shoulder ball
PAULDRON_OUT = 0.138
DELTOID_OUT = 0.100      # the upper arm stays inside this radius near the ball
PAULDRON_N = (-0.36, 0.0, 0.933)     # pauldron middle direction (right side)


def build_shoulder(side):
    g = 'shoulder_' + ('L' if side > 0 else 'R')
    parts = []
    J = Vector((-SHOULDER_JOINT[0], SHOULDER_JOINT[1], SHOULDER_JOINT[2]))
    P0 = Vector((-SHOULDER_PIVOT[0], SHOULDER_PIVOT[1], SHOULDER_PIVOT[2]))
    # clavicle housing from the pivot boss over the top of the chest to under the pauldron
    prof = fillet([(-0.046, 1.566), (-0.130, 1.606), (-0.196, 1.660), (-0.208, 1.698),
                   (-0.136, 1.680), (-0.064, 1.630)], [0.02, 0.03, 0.01, 0.01, 0.03, 0.02], n=3)
    parts.append(prism(prof, 0.092, axis='Y', at=0.012, mat=STEEL, group=g, bw=0.005, bs=1))
    parts.append(cyl(0.038, -0.044, 0.044, 18, axis='Y', c=tuple(P0), mat=STEEL, group=g,
                     bw=0.004, bs=1))
    # the pauldron, layered: a big plate concentric with the shoulder ball, a slate plate
    # over its top, and a slate lame stepping out from under its lower edge
    u = Vector((0.0, 1.0, 0.0))
    parts.append(sphere_cap(J, PAULDRON_N, u, PAULDRON_IN, PAULDRON_OUT,
                            math.tan(math.radians(54.0)), math.tan(math.radians(64.0)), e=3.2,
                            rings=7, segs=30, mat=PLATE, group=g, bw=0.004, bs=2, ba=40.0))
    parts.append(sphere_cap(J, (-0.52, 0.0, 0.854), u, PAULDRON_OUT - 0.002, PAULDRON_OUT + 0.010,
                            math.tan(math.radians(42.0)), math.tan(math.radians(36.0)), e=3.0,
                            rings=5, segs=26, mat=SLATE, group=g, bw=0.003, bs=1, ba=40.0))
    parts.append(sphere_cap(J, (-0.9994, 0.0, 0.035), u, PAULDRON_IN, PAULDRON_IN + 0.014,
                            math.tan(math.radians(46.0)), math.tan(math.radians(12.0)), e=3.4,
                            rings=4, segs=24, mat=SLATE, group=g, bw=0.003, bs=1, ba=40.0))
    # light strip under the slate plate's front edge
    lit = sphere_cap(J, (-0.52, 0.0, 0.854), u, PAULDRON_OUT - 0.002, PAULDRON_OUT + 0.0035,
                     math.tan(math.radians(48.0)), math.tan(math.radians(30.0)), e=3.0, rings=4,
                     segs=26, mat=LIGHT, group=g)
    stripe(lit, (J.x - 0.06, J.y - 0.11, J.z + 0.08), (0.17, 0.05, 0.17), group=g, bw=0.0, bs=0)
    parts.append(lit)
    if side > 0:
        for o in parts:
            L.mirrored(o)
    return parts


# --------------------------------------------------------------------------------------
# Arms (segment frames: +Y along the bone, +Z front, +X lateral for the right arm)
# --------------------------------------------------------------------------------------

def elbow_cutter(c, r):
    """Cutter that scallops a shell at the inside of the elbow: everything on the front
    (+Z) side within r of the hinge axis through (0, c, 0)."""
    prof = [(c + r * math.cos(t), r * math.sin(t))
            for t in [0.10 + (math.pi - 0.20) * i / 23 for i in range(24)]]
    return prism(prof, 0.30, axis='X', group=None, mat=STEEL)


def build_upperarm(g, right):
    parts = []
    parts.append(sphere((0, 0, 0), 0.066, segs=18, rings=9, axis='Y', mat=STEEL, group=g))
    # slate plate over the ball, under the pauldron (and concentric with it)
    parts.append(sphere_cap((0, 0, 0), (0.90, -0.42, 0.0), (0, 0, 1), 0.082, DELTOID_OUT,
                            math.tan(math.radians(68.0)), math.tan(math.radians(62.0)), e=3.0,
                            rings=6, segs=26, mat=SLATE, group=g, bw=0.003, bs=2, ba=40.0))
    parts.append(loft_se([(0.030, 0.046, 0.049, 2.6, 0.0, 0.0), (0.160, 0.050, 0.053, 2.6, 0.0, 0.0),
                          (0.270, 0.044, 0.048, 2.6, 0.0, 0.0), (0.296, 0.038, 0.041, 2.6, 0.0, 0.0)],
                         18, axis='Y', mat=STEEL, group=g, bw=0.003, bs=2))
    # armor sleeve with a slate band, scalloped at the inside of the elbow
    st = [(0.104, 0.060, 0.062, 3.0, 0.004, 0.0), (0.152, 0.072, 0.074, 3.2, 0.006, 0.002),
          (0.226, 0.070, 0.072, 3.2, 0.005, 0.002), (0.270, 0.060, 0.063, 3.0, 0.003, 0.0)]
    sleeve = loft_se(st, 22, axis='Y', mat=PLATE, group=g, bw=0.0)
    boolean(sleeve, elbow_cutter(UPPER_ARM, 0.124))
    L.tag(sleeve, group=g, bw=0.005, bs=2, ba=40.0)
    parts.append(sleeve)
    band = loft_se(st, 22, axis='Y', grow=0.002, mat=SLATE, group=g)
    stripe(band, (0.0, 0.126, 0.0), (0.2, 0.026, 0.2), group=g, bw=0.002, bs=1)
    parts.append(band)
    # elbow hinge
    parts.append(cyl(0.046, -0.036, 0.036, 20, axis='X', c=(0.0, UPPER_ARM, 0.0), mat=STEEL,
                     group=g, bw=0.003, bs=2))
    parts.append(cyl(0.017, -0.054, 0.054, 12, axis='X', c=(0.0, UPPER_ARM, 0.0), mat=METAL,
                     group=g, bw=0.0015, bs=1))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


EMIT_Y = 0.162      # emitter disc middle along the left forearm
EMIT_X = 0.086      # its mount face, this far out from the forearm axis (lateral)
EMIT_R = 0.084      # hexagon circumradius (third person)
EMIT_FP_R = 0.058   # slimmer disc for the first-person arms


def emitter_frame(x=EMIT_X):
    """Emitter frame in the left forearm frame: origin in the middle of the mount face, local
    Z out of the arm (the forearm's -X is lateral on the left), local Y along the forearm."""
    return Matrix(((0.0, 0.0, -1.0, -x),
                   (0.0, 1.0, 0.0, EMIT_Y),
                   (1.0, 0.0, 0.0, 0.0),
                   (0.0, 0.0, 0.0, 1.0)))


def build_forearm(g, right, emitter_x=EMIT_X):
    parts = []
    for sx in (-1.0, 1.0):
        prof = fillet([(-0.050, -0.032), (0.086, -0.048), (0.086, 0.048), (-0.050, 0.032)],
                      [0.030, 0.014, 0.014, 0.030], n=4)
        parts.append(prism(prof, 0.013, axis='X', at=0.045 * sx, mat=STEEL, group=g,
                           bw=0.003, bs=2))
    parts.append(cyl(0.016, -0.054, 0.054, 14, axis='X', mat=METAL, group=g, bw=0.0015, bs=1))
    # the gauntlet: a heavy shell, scalloped at the inside of the elbow
    shell_st = [(0.054, 0.058, 0.062, 2.8, 0.0, 0.004), (0.112, 0.068, 0.072, 3.0, 0.0, 0.006),
                (0.200, 0.068, 0.072, 3.2, 0.0, 0.004), (0.262, 0.060, 0.064, 3.0, 0.0, 0.0),
                (0.290, 0.054, 0.058, 2.8, 0.0, 0.0)]
    shell = loft_se(shell_st, 20, axis='Y', mat=PLATE, group=g, bw=0.0)
    boolean(shell, elbow_cutter(0.0, 0.114))
    L.tag(shell, group=g, bw=0.005, bs=2, ba=40.0)
    parts.append(shell)
    # slate panel on the palm side
    parts.append(cshell([(0.080, 0.068, 0.072, 3.0, 0.0, 0.005), (0.250, 0.062, 0.066, 3.0, 0.0, 0.002)],
                        12, math.pi - 0.85, math.pi + 0.85, 0.010, axis='Y', grow=0.0025,
                        mat=SLATE, group=g, bw=0.003, bs=2))
    # heavy wrist cuff
    parts.append(tube(0.062, 0.024, 0.282, 0.310, 22, axis='Y', mat=STEEL, group=g, bw=0.003,
                      bs=2))
    if right:
        band = loft_se(shell_st, 20, axis='Y', grow=0.0016, mat=LIGHT, group=g)
        stripe(band, (0.080, 0.170, 0.0), (0.04, 0.130, 0.010), group=g, bw=0.0, bs=0)
        parts.append(band)
    else:
        # emitter mount on the outer side (the disc itself is its own node)
        parts.append(box((emitter_x - 0.013, EMIT_Y, 0.0), (0.026, 0.100, 0.050), mat=STEEL,
                         group=g, bw=0.004, bs=2))
        for o in parts:
            L.mirrored(o)
    return parts


def build_emitter(g, R=EMIT_R, k=1.0):
    """Hexagonal emitter disc in its own frame: the disc in the XY plane, its mount face on
    z = 0, the face toward +Z; corners along +-Y (the forearm). k scales the thickness."""
    parts = []
    parts.append(prism(hexagon(R, rf=0.010), 0.012 * k, axis='Z', at=0.006 * k, mat=STEEL,
                       group=g, bw=0.003, bs=1))
    # light rim
    parts.append(prism(hexagon(R + 0.002, rf=0.011), 0.006 * k, axis='Z', at=0.014 * k,
                       holes=[hexagon(R - 0.010, rf=0.006)], mat=LIGHT, group=g, bw=0.0, bs=0))
    # slate face, cut into six segments around the lens
    face = prism(hexagon(R - 0.011, rf=0.007), 0.012 * k, axis='Z', at=0.017 * k, mat=SLATE,
                 group=g, bw=0.0)
    cuts = []
    for i in range(3):
        a = math.pi / 2.0 + math.pi * i / 3.0
        cuts.append(obox((0.0, 0.0, 0.023 * k), (0.004, 2.2 * R, 0.010 * k),
                         R=Matrix.Rotation(a, 3, 'Z'), group=None, mat=STEEL))
    boolean(face, cuts)
    L.tag(face, group=g, bw=0.002, bs=1)
    parts.append(face)
    parts.append(prism(hexagon(0.030 * R / EMIT_R, phase=0.0, rf=0.004), 0.008 * k, axis='Z',
                       at=0.026 * k, mat=PLATE, group=g, bw=0.002, bs=1))
    parts.append(cyl(0.019 * R / EMIT_R, 0.0, 0.0315 * k, 18, axis='Z', mat=GLASS, group=g,
                     bw=0.0))
    parts.append(cyl(0.008 * R / EMIT_R, 0.0, 0.0330 * k, 10, axis='Z', mat=LIGHT, group=g,
                     bw=0.0))
    return parts


# --------------------------------------------------------------------------------------
# Hands (frame: +Y toward the fingers, +X back of the hand, +Z thumb side, palm faces -X;
# built as a right hand, the left one is mirrored). The palm and fingers keep tether.py's
# dimensions, so the grip and support points are the same for every legend.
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
        parts.append(obox(c, (t, ln + extra, w), R=R, mat=STEEL, group=g,
                          bw=min(0.0045, t * 0.3) if last else 0.003, bs=2 if Q.fp else 1))
        if i < 2 and first_shell and (Q.fp or i == 0):
            parts.append(obox(c + x * (t * 0.5 + 0.0008), (0.0035, ln * 0.70, w * 0.82), R=R,
                              mat=PLATE if i == 0 else SLATE, group=g, bw=0.0012, bs=1))
        if i > 0 and Q.fp:
            pin = cyl(t * 0.44, -w * 0.53, w * 0.53, 10, axis='Z', mat=STEEL, group=g, bw=0.0)
            xform(pin, Matrix.Translation(a) @ R.to_4x4())
            parts.append(pin)
    return parts


def build_hand(g, pose):
    """pose: {'fingers': name -> 4 joint points, 'thumb': 4 joint points} (right hand)."""
    parts = []
    parts.append(sphere((0, 0, 0), 0.027, segs=16, rings=8, axis='Y', mat=STEEL, group=g))
    parts.append(box((-0.002, 0.056, -0.001), (PALM_T, 0.080, 0.078), mat=STEEL, group=g,
                     bw=0.008, bs=2))
    # thick armored back of the gauntlet and a slate knuckle guard
    prof = fillet([(0.012, -0.042), (0.096, -0.046), (0.098, 0.044), (0.014, 0.040)],
                  [0.012, 0.008, 0.008, 0.012], n=3)
    parts.append(prism(prof, 0.021, axis='X', at=0.0245, mat=PLATE, group=g, bw=0.004, bs=2))
    parts.append(box((0.0352, 0.044, 0.0), (0.003, 0.036, 0.009), mat=LIGHT, group=g, bw=0.0,
                     bs=0))
    parts.append(box((0.021, MCP_Y + 0.003, -0.001), (0.024, 0.026, 0.092), mat=SLATE, group=g,
                     bw=0.004, bs=2))
    parts.append(cyl(0.0110, -0.040, 0.038, 12, axis='Z', c=(0.0, MCP_Y, 0.0), mat=STEEL,
                     group=g, bw=0.0015, bs=1))
    for name, z, lengths, width in FINGERS:
        parts += phalanges(g, pose['fingers'][name], width)
    th = pose['thumb']
    parts.append(sphere(tuple(th[0]), 0.0140, segs=12, rings=6, mat=STEEL, group=g))
    parts += phalanges(g, th, 0.019, thick=0.018)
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


# third person: loose fist around a 3 cm bar (it also holds a zipline cable and the dome
# generator before the throw)
TP_GRIP = dict(center=(-0.034, 0.080), ax=0.015, ay=0.015)


# --------------------------------------------------------------------------------------
# Legs (frames: +Y down the bone, +Z front, +X lateral for the right leg)
# --------------------------------------------------------------------------------------

def build_thigh(g, right):
    parts = []
    parts.append(sphere((0, 0, 0), 0.068, segs=16, rings=8, axis='Y', mat=STEEL, group=g))
    parts.append(loft_se([(0.030, 0.060, 0.064, 2.6, 0.0, 0.0), (0.200, 0.064, 0.068, 2.6, 0.0, 0.0),
                          (0.395, 0.054, 0.056, 2.6, 0.0, 0.006), (0.442, 0.048, 0.050, 2.6, 0.0, 0.006)],
                         18, axis='Y', mat=STEEL, group=g, bw=0.003, bs=2))
    # cuisse: a big plate over the front and the outside, a slate panel on the outside and a
    # slate plate over the back of the thigh
    st = [(0.122, 0.078, 0.082, 3.0, 0.0, 0.006), (0.196, 0.088, 0.094, 3.2, 0.0, 0.010),
          (0.302, 0.086, 0.092, 3.2, 0.0, 0.008), (0.396, 0.072, 0.076, 3.0, 0.0, 0.004)]
    parts.append(cshell(st, 16, -0.70, math.pi / 2 + 0.95, 0.018, axis='Y', mat=PLATE, group=g,
                        bw=0.005, bs=2, ba=40.0))
    parts.append(cshell([(0.166, 0.088, 0.094, 3.2, 0.0, 0.010), (0.332, 0.084, 0.090, 3.2, 0.0, 0.008)],
                        10, -0.45, 0.50, 0.008, axis='Y', grow=0.004, mat=SLATE, group=g,
                        bw=0.003, bs=1))
    parts.append(cshell([(0.132, 0.074, 0.072, 3.0, 0.0, 0.0), (0.205, 0.080, 0.077, 3.0, 0.0, 0.0),
                         (0.290, 0.076, 0.074, 3.0, 0.0, 0.0)],
                        12, math.pi + 0.55, 2 * math.pi - 0.80, 0.014, axis='Y', mat=SLATE,
                        group=g, bw=0.004, bs=1))
    parts.append(cyl(0.056, -0.038, 0.038, 20, axis='X', c=(0.0, THIGH, 0.0), mat=STEEL,
                     group=g, bw=0.003, bs=2))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


def build_shin(g, right):
    parts = []
    for sx in (-1.0, 1.0):
        prof = fillet([(-0.046, -0.046), (0.118, -0.054), (0.118, 0.054), (-0.046, 0.046)],
                      [0.032, 0.015, 0.015, 0.032], n=4)
        parts.append(prism(prof, 0.014, axis='X', at=0.050 * sx, mat=STEEL, group=g, bw=0.003,
                           bs=2))
    parts.append(cyl(0.019, -0.061, 0.061, 12, axis='X', mat=METAL, group=g, bw=0.0015, bs=1))
    # knee cap and greave
    cap = [(-0.060, 0.046, 0.046, 2.6, 0.0, 0.024), (-0.024, 0.060, 0.062, 2.8, 0.0, 0.026),
           (0.046, 0.064, 0.070, 3.0, 0.0, 0.020), (0.108, 0.062, 0.070, 3.0, 0.0, 0.014)]
    parts.append(cshell(cap, 14, 0.40, math.pi - 0.40, 0.016, axis='Y', mat=SLATE, group=g,
                        bw=0.005, bs=1))
    st = [(0.102, 0.066, 0.074, 3.2, 0.0, 0.012), (0.215, 0.066, 0.072, 3.2, 0.0, 0.012),
          (0.345, 0.058, 0.058, 3.0, 0.0, 0.005), (0.405, 0.052, 0.050, 2.8, 0.0, 0.002)]
    parts.append(cshell(st, 14, 0.20, math.pi - 0.20, 0.016, axis='Y', mat=PLATE, group=g,
                        bw=0.005, bs=1))
    band = cshell(st, 14, 0.20, math.pi - 0.20, 0.004, axis='Y', grow=0.0016, mat=LIGHT,
                  group=g)
    stripe(band, (0.042, 0.175, 0.065), (0.012, 0.100, 0.080), group=g, bw=0.0, bs=0)
    parts.append(band)
    # calf, with a slate plate over its back below the knee
    parts.append(loft_se([(0.050, 0.054, 0.056, 2.6, 0.0, -0.004), (0.190, 0.060, 0.060, 2.6, 0.0, -0.009),
                          (0.360, 0.044, 0.048, 2.6, 0.0, -0.006), (0.420, 0.040, 0.044, 2.6, 0.0, 0.0)],
                         18, axis='Y', mat=STEEL, group=g, bw=0.003, bs=2))
    parts.append(cshell([(0.150, 0.064, 0.064, 3.0, 0.0, -0.010), (0.230, 0.064, 0.064, 3.0, 0.0, -0.012),
                         (0.320, 0.054, 0.054, 3.0, 0.0, -0.008)],
                        12, math.pi + 0.45, 2 * math.pi - 0.45, 0.012, axis='Y',
                        mat=SLATE, group=g, bw=0.003, bs=1))
    parts.append(cyl(0.0075, 0.250, 0.400, 10, axis='Y', c=(0.0, 0.0, -0.057), mat=METAL,
                     group=g, bw=0.0))
    parts.append(cyl(0.012, 0.325, 0.375, 12, axis='Y', c=(0.0, 0.0, -0.057), mat=STEEL,
                     group=g, bw=0.0015, bs=1))
    parts.append(sphere((0.0, SHIN, 0.0), 0.042, segs=14, rings=7, axis='Y', mat=STEEL,
                        group=g))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


FOOT_HEEL = 0.090      # sole reaches this far behind the ankle
FOOT_TOE = 0.232       # and this far in front of it
R_HEEL = 0.026         # radius of the rounded heel edge of the sole (side view)
R_TOE = 0.036          # radius of the rounded toe edge
SOLE_T = 0.046         # sole thickness


def _upper_prof(ay, hy, ty):
    return fillet([(hy - 0.004, 0.032), (ty + 0.012, 0.032), (ty + 0.008, 0.052),
                   (ty + 0.050, 0.084), (ay - 0.078, 0.101), (ay - 0.034, 0.126),
                   (ay + 0.060, 0.128), (hy - 0.004, 0.090)],
                  [0.0, 0.0, 0.016, 0.022, 0.032, 0.012, 0.014, 0.022], n=3)


def _foot_outline(ax, ay, hy, ty, grow=0.0):
    g_ = grow
    return fillet([(ax - 0.050 - g_, hy + g_), (ax + 0.048 + g_, hy + g_),
                   (ax + 0.064 + g_, ay - 0.100), (ax + 0.056 + g_, ty + 0.016 - g_),
                   (ax - 0.008, ty - g_), (ax - 0.066 - g_, ty + 0.024 - g_),
                   (ax - 0.068 - g_, ay - 0.100)],
                  [0.030, 0.030, 0.048, 0.036, 0.036, 0.036, 0.048], n=3)


def build_foot(g, A):
    """Right boot in world space around the ankle A (the left boot is mirrored after)."""
    parts = []
    ax, ay, az = A
    hy, ty = ay + FOOT_HEEL, ay - FOOT_TOE
    sole = prism(_foot_outline(ax, ay, hy, ty), 0.062, axis='Z', at=0.015, mat=STEEL, group=g,
                 bw=0.0)
    side = fillet([(hy, 0.0), (ty, 0.0), (ty, SOLE_T), (hy, SOLE_T)], [R_HEEL, R_TOE, 0.0, 0.0],
                  n=6)
    boolean(sole, prism(side, 0.24, axis='X', at=ax, group=None, mat=STEEL), op='INTERSECT')
    L.tag(sole, group=g, bw=0.003, bs=1, ba=35.0)
    parts.append(sole)
    upper = prism(_upper_prof(ay, hy, ty), 0.112, axis='X', at=ax - 0.002, mat=PLATE, group=g,
                  bw=0.006, bs=2)
    boolean(upper, prism(_foot_outline(ax, ay, hy, ty, -0.004), 0.3, axis='Z', at=0.1,
                         group=None, mat=STEEL), op='INTERSECT')
    L.tag(upper, group=g, bw=0.0, ba=40.0)
    parts.append(upper)
    # slate toe cap: the front of a slightly bigger upper
    cap = prism(_upper_prof(ay, hy, ty), 0.116, axis='X', at=ax - 0.002, mat=SLATE, group=g,
                bw=0.0)
    boolean(cap, prism(_foot_outline(ax, ay, hy, ty, -0.001), 0.3, axis='Z', at=0.1,
                       group=None, mat=STEEL), op='INTERSECT')
    boolean(cap, box((ax, ty + 0.040, 0.10), (0.2, 0.090, 0.2), group=None, mat=STEEL),
            op='INTERSECT')
    xform(cap, Matrix.Translation((0.0, 0.0, 0.002)))
    L.tag(cap, group=g, bw=0.0, ba=40.0)
    parts.append(cap)
    for sx in (-1.0, 1.0):
        yoke = fillet([(ay - 0.044, 0.056), (ay + 0.050, 0.056), (ay + 0.044, az + 0.022),
                       (ay - 0.012, az + 0.038), (ay - 0.044, az + 0.012)],
                      [0.012, 0.012, 0.022, 0.022, 0.012], n=3)
        parts.append(prism(yoke, 0.013, axis='X', at=ax + 0.058 * sx, mat=STEEL, group=g,
                           bw=0.003, bs=2))
    parts.append(cyl(0.016, -0.066, 0.066, 12, axis='X', c=(ax, ay, az), mat=METAL, group=g,
                     bw=0.0015, bs=1))
    parts.append(box((ax, hy - 0.010, 0.076), (0.046, 0.018, 0.036), mat=SLATE, group=g,
                     bw=0.004, bs=1))
    parts.append(box((ax - 0.002, ay - 0.150, 0.090), (0.100, 0.030, 0.010), mat=STEEL, group=g,
                     bw=0.002, bs=1))
    return parts


# --------------------------------------------------------------------------------------
# Third-person assembly
# --------------------------------------------------------------------------------------

class TP:
    arm = None
    rig = None
    meshes = {}
    dish = None
    emitter = None
    empties = {}
    frames = {}
    stats = {}


MESH_BONE = {'dish': 'chest', 'emitter': 'forearm_L'}
EXTRA_NODES = ('dish', 'emitter')
TP_MESH_NAMES = {}      # part group -> mesh node name (kept for the checks after re-import)


def throw_frame():
    """The fist's middle in the right hand frame (where the dome generator sits)."""
    return Matrix.Translation((TP_GRIP['center'][0], TP_GRIP['center'][1], 0.0))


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
                     o.get('src', '?'), tuple(round(v, 3) for v in c)))
    for o in parts:
        o.modifiers.clear()
    rows.sort(key=lambda r: -r[0])
    for r in rows[:top]:
        L.log('  part %5d %-12s %-14s bs=%d faces=%d %s at %s' % r)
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
    build_pack()
    build_dish()
    build_waist()
    build_pelvis()
    for side in (-1, 1):
        build_shoulder(side)
    tp_hand = hand_pose_wrap(TP_GRIP['center'], TP_GRIP['ax'], TP_GRIP['ay'], thumb='wrap')
    emit = frames['forearm_L'] @ emitter_frame()
    for side, sfx in ((-1, 'R'), (1, 'L')):
        right = side < 0
        L.place(build_upperarm('upperarm_' + sfx, right), frames['upperarm_' + sfx])
        L.place(build_forearm('forearm_' + sfx, right), frames['forearm_' + sfx])
        if not right:
            L.place(build_emitter('emitter'), emit)
        hp = build_hand('hand_' + sfx, tp_hand)
        if not right:
            for o in hp:
                L.mirrored(o)
        L.place(hp, frames['hand_' + sfx])
        L.place(build_thigh('thigh_' + sfx, right), frames['thigh_' + sfx])
        L.place(build_shin('shin_' + sfx, right), frames['shin_' + sfx])
        A_ = frames['foot_' + sfx].translation
        parts = build_foot('foot_' + sfx, (-abs(A_.x), A_.y, A_.z))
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
    gframes['dish'] = dish_frame()
    gframes['emitter'] = emit
    stats = {}
    made = L.bake_groups(ID + '_', gframes, stats=stats)
    purge_orphans()
    L.apply_pose(arm, rig.pose())
    for g, obj in made.items():
        L.parent_to_bone(obj, arm, MESH_BONE.get(g, g), gframes[g])
    for g in EXTRA_NODES:          # animated nodes (dish turn, emitter spin)
        o = made[g]
        o.rotation_mode = 'QUATERNION'
        o['rest_q'] = list(o.rotation_quaternion)
    th = L.new_empty(ID + '_throw', frames['hand_R'] @ throw_frame())
    L.parent_to_bone(th, arm, 'hand_R')
    TP.arm, TP.rig, TP.meshes = arm, rig, made
    TP.dish, TP.emitter = made['dish'], made['emitter']
    TP_MESH_NAMES.clear()
    TP_MESH_NAMES.update({g: o.name for g, o in made.items()})
    TP.empties = {'throw': th}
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
# left of it: the same line for every legend
ZIP_GRIP = Vector((0.152, -0.406, 1.944))
LEG_REACH = (THIGH + SHIN) * 0.985      # knees never lock fully straight
# BASTION's legs are longer than TETHER's: every foot placement of the gaits is scaled by
# this (the cycle times and ground speeds stay, the stance phases cover the same ground)
STRIDE = (THIGH + SHIN) / (0.44 + 0.435)
TETHER_ANKLE_Z = 0.091  # TETHER's rest ankle height: the swing heights below are TETHER's


def swing_z(z):
    """A swing key's ankle height, given as TETHER's: BASTION's taller boots lift the ankle,
    so the clearance above TETHER's ankle is kept (and scaled with the stride)."""
    return A.ankle[1].z + (z - TETHER_ANKLE_Z) * STRIDE
RELEASE = 0.36          # ability: the dome generator leaves the right hand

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
    ankle_rest = 78.0   # angle between the shin and the foot bones at rest (deg)
    boot = {}       # side -> boot vertices in the foot bone's frame (N x 3)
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
        A.heel[s] = Vector((a.x, a.y + FOOT_HEEL - R_HEEL, R_HEEL))
        A.toe[s] = Vector((a.x, a.y - FOOT_TOE + R_TOE, R_TOE))
    A.ankle_rest = math.degrees((A.R['shin_L'] @ Vector((0.0, 1.0, 0.0))).angle(
        A.R['foot_L'] @ Vector((0.0, 1.0, 0.0))))
    for s in (1, -1):
        A.boot[s] = np.array([tuple(v.co) for v in TP.meshes['foot_' + sx(s)].data.vertices])
    A.fist = max(v.co.y for v in TP.meshes['hand_R'].data.vertices)
    # how far the knee cap stands in front of the knee hinge (shin frame: +Z is the front)
    A.knee_front = max(v.co.z for v in TP.meshes['shin_R'].data.vertices if v.co.y < 0.12)
    # left side of the waist where a fist can rest (hips bone frame)
    z0 = 1.072
    side = []
    for g in ('hips', 'spine'):
        o = TP.meshes[g]
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            if abs(w.z - z0) < 0.03 and abs(w.y) < 0.04:
                side.append(w.x)
    A.hip_spot = rig.rest['hips'].inverted() @ Vector((max(side) + 0.003, 0.0, z0))
    L.log('anim: ankle %s, fist %.3f, knee front %.3f, hip spot %s' % (
        tuple(round(v, 3) for v in A.ankle[1]), A.fist, A.knee_front,
        tuple(round(v, 3) for v in A.hip_spot)))


def Rw(yaw=0.0, pitch=0.0, roll=0.0):
    """World-axis rotation in degrees: yaw about +Z turns the character to its left, pitch
    about +X leans it forward, roll about +Y leans it to its left."""
    return (Matrix.Rotation(math.radians(yaw), 3, 'Z') @
            Matrix.Rotation(math.radians(pitch), 3, 'X') @
            Matrix.Rotation(math.radians(roll), 3, 'Y'))


def new_pose():
    p = TP.rig.pose()
    p.extra['dish'] = Quaternion()       # keyed in every clip, so no clip leaves them turned
    p.extra['emitter'] = Quaternion()
    return p


def extras():
    return {'dish': TP.dish, 'emitter': TP.emitter}


def dish_turn(p, deg):
    """Turn the sensor dish about its mast (positive: counterclockwise seen from above)."""
    p.extra['dish'] = Quaternion((0.0, 0.0, 1.0), math.radians(deg))


def emitter_spin(p, deg):
    """Spin the emitter disc about its normal."""
    p.extra['emitter'] = Quaternion((0.0, 0.0, 1.0), math.radians(deg))


def torso(p, off=(0.0, 0.0, 0.0), hips=(0, 0, 0), spine=(0, 0, 0), chest=(0, 0, 0),
          head=(0, 0, 0), head_world=True, neck=0.45, pre=None):
    """Pelvis offset (m) and world-axis (yaw, pitch, roll) of hips, spine and chest, each on
    top of its parent's. head: world orientation (a steady gaze) or relative to the chest.
    pre: a world rotation of the pelvis alone (the spine above does not inherit it)."""
    p.set_world_loc('hips', A.H['hips'] + Vector(off))
    R = Rw(*hips)
    p.set_world_rot('hips', (R if pre is None else pre @ R) @ A.R['hips'])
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
    """Raise (deg > 0) or drop a shoulder housing and its pauldron: the shoulder bones only
    ever turn about their local Z (the pivot boss axis)."""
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


def arm_fk(p, side, flex=0.0, abd=22.0, twist=0.0, elbow=15.0, wrist=(0.0, 0.0, 0.0),
           yaw=0.0):
    """Upper arm swung forward (flex) and out (abd), turned inward by twist, elbow bent.
    The swing is a world direction; yaw (deg) turns it about the vertical, e.g. with the
    chest when the torso twists."""
    d = limb_dir(flex, abd, side)
    z = Quaternion(d, math.radians(side * twist)) @ _front(flex)
    if yaw:
        R = Quaternion((0.0, 0.0, 1.0), math.radians(yaw))
        d, z = R @ d, R @ z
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

    def swing_w(self, t, edge=0.12):
        ph = (t / self.T - self.offset) % 1.0
        s = (ph - self.duty) / (1.0 - self.duty)
        return max(0.0, min(1.0, s / edge, (1.0 - s) / edge))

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


ANKLE_SWING_MAX = 30.0  # a swinging foot bends its toes up toward the shin at most this far
SWING_CLEAR = 0.008     # beyond its rest angle (deg), and its sole stays this high (m)


def ankle_bend(p, s):
    """How far the toes are bent up toward the shin beyond the rest angle (deg)."""
    sy = p.axes('shin_' + sx(s))[1]
    fy = p.axes('foot_' + sx(s))[1]
    return math.degrees(sy.angle(fy)) - A.ankle_rest


def sole_low(p, s):
    """Height of the lowest point of the posed boot."""
    G = np.array(p.G('foot_' + sx(s)))
    return float((A.boot[s] @ G[2, :3]).min() + G[2, 3])


def swing_leg(p, s, a, Rf, pole, w):
    """Leg IK for a foot in the air: the toes bend up toward the shin at most
    ANKLE_SWING_MAX (deeper knee bends hang the foot down instead) and the sole keeps
    SWING_CLEAR * w above the ground (w fades it out at the swing's ends), the ankle rising
    if it must."""
    n = 'foot_' + sx(s)
    for _ in range(4):
        leg_ik(p, s, a, Rf, pole=pole)
        d = ankle_bend(p, s)
        if d > ANKLE_SWING_MAX and w > 0.0:
            X = p.axes(n)[0]
            R = p.G(n).to_3x3()
            for sign in (1.0, -1.0):
                turn = sign * (d - ANKLE_SWING_MAX) * L.smoothstep(w)
                p.set_world_rot(n, Quaternion(X, math.radians(turn)).to_matrix() @ R)
                if ankle_bend(p, s) < d - 1e-6:
                    break
        need = SWING_CLEAR * w - sole_low(p, s)
        if need <= 1e-5:
            break
        a = a + Vector((0.0, 0.0, need))
    return p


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
            pl = pole(s, ph) if pole else None
            if c:
                leg_ik(p, s, a, Rf, pole=pl)
            else:
                swing_leg(p, s, a, Rf, pl, fc.swing_w(t))
        arms_fn(p, ph)
        if extra_fn:
            extra_fn(p, ph)
        return p

    pose_fn.z = z
    pose_fn.des = des
    return pose_fn


# --------------------------------------------------------------------------------------
# Clips
# --------------------------------------------------------------------------------------

def idle_arms(p, t, T, k=1.0):
    """Heavy arms hanging away from the hip guards, breathing with the chest."""
    b = wave(t, T, 1, 0.1)
    for s in (-1, 1):
        J = A.H['upperarm_' + sx(s)]
        w = Vector((J.x + 0.150 * s, J.y - 0.040, J.z - 0.588 + 0.006 * b))
        arm_ik(p, s, w, Vector((0.55 * s, 1.0, -0.15)), hand=(8.0, 2.0, 0.0))
        shrug(p, s, 1.2 * b * k)


def clip_idle():
    T = 2.0

    def pose(t):
        p = new_pose()
        sway = wave(t, T)
        br = wave(t, T, 1, 0.15)
        torso(p, off=(0.014 * sway, 0.0, -0.018 + 0.003 * wave(t, T, 2, 0.25)),
              hips=(1.2 * sway, 2.0, -1.5 * sway),
              spine=(-0.6 * sway, 0.5 + 0.6 * br, 0.8 * sway),
              chest=(-0.6 * sway, -0.8 + 1.0 * br, 0.5 * sway),
              head=(5.0 * wave(t, T, 1, 0.3), -1.5 + 1.5 * wave(t, T, 1, 0.55), 1.0 * sway))
        for s in (-1, 1):
            a, Rf = planted(s, 0.0, 7.0, at=A.ankle[s] + Vector((0.040 * s, -0.012, 0.0)))
            leg_ik(p, s, a, Rf)
        idle_arms(p, t, T)
        dish_turn(p, 30.0 * wave(t, T, 1, 0.1))
        return p
    return pose


def clip_walk():
    T, v, duty = 1.0, WALK_SPEED, 0.60
    k = STRIDE
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.455 * k, x=0.110 * s, strike=14.0, push=30.0,
                            flat_at=0.16, heel_at=0.50, toe_out=6.0,
                            swing=[(0.28, 0.17 * k, swing_z(0.205), -14.0),
                                   (0.60, -0.18 * k, swing_z(0.185), 4.0),
                                   (0.86, -0.43 * k, swing_z(0.125), 14.0)], offset=off)

    def tor(ph):
        c = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.30))
        return dict(off=(-0.022 * r, 0.0),
                    hips=(4.5 * c, 3.0, 3.0 * r),
                    spine=(-3.0 * c, 1.0, -1.8 * r),
                    chest=(-4.0 * c, 0.0 + 1.0 * math.cos(4 * math.pi * (ph - 0.1)), -1.2 * r),
                    head=(0.0, 1.0, 0.0))

    def arms(p, ph):
        for s in (-1, 1):
            sw = -math.cos(2 * math.pi * ((ph if s < 0 else ph - 0.5) - 0.05))
            arm_fk(p, s, flex=2.0 + 17.0 * sw, abd=25.0, twist=24.0,
                   elbow=24.0 + 16.0 * max(0.0, sw), wrist=(6.0, 3.0, 0.0))
            shrug(p, s, 1.2 * sw)

    return gait(T, feet, tor, arms, lambda ph: -0.016, name='walk')


def clip_run():
    T, v, duty = 0.62, RUN_SPEED, 0.17
    k = STRIDE
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.27 * k, x=0.098 * s, strike=6.0, push=46.0,
                            flat_at=0.22, heel_at=0.40, toe_out=3.0,
                            swing=[(0.14, 0.40 * k, swing_z(0.33), -55.0),
                                   (0.32, 0.22 * k, swing_z(0.48), -60.0),
                                   (0.55, -0.12 * k, swing_z(0.47), -24.0),
                                   (0.76, -0.37 * k, swing_z(0.33), 0.0),
                                   (0.92, -0.33 * k, swing_z(0.16), 6.0)],
                            offset=off, tan=(0.30, 0.35))

    def tor(ph):
        c = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.25))
        return dict(off=(-0.010 * r, -0.035),
                    hips=(7.5 * c, 12.0, 2.0 * r),
                    spine=(-5.0 * c, 4.0, -1.0 * r),
                    chest=(-6.0 * c, 3.0, -0.8 * r),
                    head=(0.0, 12.0, 0.0))

    def arms(p, ph):
        for s in (-1, 1):
            sw = -math.cos(2 * math.pi * ((ph if s < 0 else ph - 0.5) - 0.03))
            back = max(0.0, -sw)          # out a little on the back swing to clear the hip
            arm_fk(p, s, flex=2.0 + 44.0 * sw, abd=22.0 + 10.0 * back, twist=20.0 - 8.0 * back,
                   elbow=86.0 + 10.0 * sw, wrist=(8.0, 4.0, 0.0))
            shrug(p, s, 2.5 * sw)

    return gait(T, feet, tor, arms,
                lambda ph: -0.060 * k + 0.024 * math.cos(4 * math.pi * (ph - 0.335)), name='run')


# crouch: pelvis drop and lean shared by crouch_idle and crouch_walk
CROUCH = dict(dz=-0.42, hp=24.0, sp=10.0, cp=6.0, ep=15.0)


def crouch_arms(p, sw=0.0, br=0.0):
    """Guard: the right fist forward, the emitter arm raised beside it."""
    arm_fk(p, -1, flex=30.0 + 9.0 * sw, abd=26.0, twist=34.0, elbow=80.0 + 5.0 * sw + 2.0 * br,
           wrist=(4.0, 0.0, 0.0))
    arm_fk(p, 1, flex=26.0 - 9.0 * sw, abd=27.0, twist=40.0, elbow=78.0 - 5.0 * sw + 2.0 * br,
           wrist=(10.0, 0.0, 0.0))
    shrug(p, -1, 3.0 + 1.0 * br)
    shrug(p, 1, 3.0 + 1.0 * br)


def clip_crouch_idle():
    T = 2.0
    c = CROUCH
    k = STRIDE

    def pose(t):
        p = new_pose()
        br = wave(t, T, 1, 0.1)
        sway = wave(t, T, 1, 0.35)
        torso(p, off=(0.010 * sway, 0.03, c['dz'] + 0.006 * br),
              hips=(-7.0 + 1.0 * sway, c['hp'], -1.0 * sway),
              spine=(3.5, c['sp'] + 0.8 * br, 0.5 * sway),
              chest=(3.5, c['cp'] + 1.2 * br, 0.0),
              head=(-3.0 + 5.0 * wave(t, T, 1, 0.6), c['ep'] + 1.5 * wave(t, T, 1, 0.8), 0.0))
        aL, RfL = planted(1, 0.0, 12.0, at=(0.176, -0.17 * k, A.ankle[1].z))
        aR, RfR = planted(-1, -30.0, 6.0, at=(-0.168, 0.20 * k, A.ankle[-1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.40, -1.0, 0.0)))
        leg_ik(p, -1, aR, RfR, pole=Vector((-0.30, -1.0, -0.35)))
        crouch_arms(p, 0.0, br)
        dish_turn(p, -24.0 * wave(t, T, 1, 0.3))
        return p
    return pose


def clip_crouch_walk():
    # quick short steps: a long stride this low would drop the trailing knee to the floor
    T, v, duty = 0.6, CROUCH_SPEED, 0.52
    c = CROUCH
    k = STRIDE
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.30 * k, x=0.150 * s, strike=10.0, push=40.0,
                            flat_at=0.15, heel_at=0.25, toe_out=8.0,
                            swing=[(0.28, 0.22 * k, swing_z(0.160), -22.0),
                                   (0.58, -0.04 * k, swing_z(0.175), -4.0),
                                   (0.85, -0.25 * k, swing_z(0.13), 8.0)], offset=off, tan=(1.0, 0.5),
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
                lambda ph: c['dz'] + 0.035 + 0.012 * math.cos(4 * math.pi * (ph - 0.3)),
                pole=lambda s, ph: Vector((0.35 * s, -1.0, 0.0)), name='crouch_walk')


# ----- parametric bodies (FK limbs, or planted feet) for the one-shot and airborne clips ----

BASE = dict(
    px=0.0, py=0.0, pz=-0.018,                 # pelvis offset (m)
    hy=0.0, hp=2.0, hr=0.0,                    # hips yaw, pitch, roll (deg, world axes)
    sy=0.0, sp=0.5, sr=0.0,                    # spine
    cy=0.0, cp=-0.8, cr=0.0,                   # chest
    ey=0.0, ep=-1.5, er=0.0,                   # head (world)
    rf=4.0, ra=24.0, rt=25.0, re=22.0, rw=6.0, rs=0.0,   # right arm: flex, abd, twist,
    lf=4.0, la=24.0, lt=25.0, le=22.0, lw=6.0, ls=0.0,   # elbow, wrist, shrug; left arm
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
             rf=12.0 + 8.0 * w1, ra=62.0 + 5.0 * w2, rt=-18.0, re=58.0 + 8.0 * w2, rw=8.0,
             rs=16.0 + 2.0 * w2,
             lf=16.0 - 8.0 * w1, la=61.0 - 5.0 * w2, lt=-18.0, le=62.0 - 8.0 * w2, lw=8.0,
             ls=16.0 - 2.0 * w2,
             Rf=6.0 - 6.0 * w1, Ra=8.0, Rk=56.0 + 8.0 * w2, Rn=-24.0 - 4.0 * w1,
             Lf=42.0 + 6.0 * w1, La=8.0, Lk=72.0 - 8.0 * w2, Ln=-10.0 + 4.0 * w1)


def clip_fall():
    T = 1.2

    def pose(t):
        return body(fall_params(t, T))
    return pose


def clip_jump():
    keys = [
        (0.00, P(pz=0.100, hp=5.0, sp=2.0, cp=1.0, ep=6.0,
                 rf=52.0, ra=24.0, rt=20.0, re=48.0, rs=5.0, lf=58.0, la=24.0, lt=20.0, le=44.0,
                 ls=5.0, Rf=-2.0, Ra=3.0, Rk=14.0, Rn=-40.0, Lf=-7.0, La=3.0, Lk=12.0, Ln=-42.0)),
        (0.12, P(pz=0.070, hp=2.0, sp=1.0, cp=0.0, ep=2.0,
                 rf=50.0, ra=40.0, rt=8.0, re=52.0, rs=10.0, lf=52.0, la=40.0, lt=8.0, le=50.0,
                 ls=10.0, Rf=20.0, Ra=5.0, Rk=58.0, Rn=-26.0, Lf=36.0, La=5.0, Lk=66.0, Ln=-22.0)),
        (0.26, P(pz=0.050, hp=6.0, sp=2.5, cp=1.0, ep=7.0,
                 rf=30.0, ra=52.0, rt=-4.0, re=46.0, rs=12.0, lf=32.0, la=51.0, lt=-4.0, le=48.0,
                 ls=12.0, Rf=16.0, Ra=7.0, Rk=60.0, Rn=-20.0, Lf=42.0, La=7.0, Lk=58.0, Ln=-16.0)),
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
        torso(p, off=(0.0, 0.10, -0.745 + 0.0035 * j),
              hips=(-8.0, -44.0 + 0.6 * j2, -5.0), spine=(4.0, 11.0, 3.0),
              chest=(6.0, 12.0 + 0.8 * j2, 2.0),
              head=(-3.0 + 2.0 * wave(t, T, 1, 0.2), 4.0 + 0.8 * j, 0.0))
        # leading left leg stretched out, heel on the ground, toes up
        aL, RfL = planted(1, 36.0, 6.0, at=(0.150, -0.78, A.ankle[1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.15, 0.0, 1.0)))
        # right leg folded under it, the shin flat on the ground pointing inward
        aR = Vector((0.030, -0.290, 0.146))
        leg_ik(p, -1, aR, foot_rot(-1, -24.0, 62.0, 70.0), pole=Vector((-0.85, -0.45, -0.25)))
        # left hand trails on the ground, the right arm up and ready
        wz = A.fist + 0.004
        Rh = L.basis(Vector((-1.0, 0.0, 0.0)), Vector((0.0, 0.0, -1.0)), Vector((0.0, -1.0, 0.0)))
        arm_ik(p, 1, Vector((0.48, 0.20 + 0.004 * j2, wz)), Vector((0.6, 0.7, 0.5)), hand_R=Rh)
        shrug(p, 1, -2.0)
        arm_fk(p, -1, flex=64.0 + 1.5 * j2, abd=28.0, twist=62.0, elbow=56.0,
               wrist=(4.0, 0.0, 0.0))
        shrug(p, -1, 9.0)
        return p
    return pose


ABILITY_FEET = {1: (0.160, -0.150, 10.0, 0.0), -1: (-0.150, 0.140, 8.0, 0.0)}
# The emitter arm's guard: the forearm rises across the chest to a fist in front of the
# sternum. The disc's axis is the elbow's hinge axis, so it faces where the arm's plane lets
# it: here forward and to the left, out in front of the left shoulder.
BRACE = dict(lf=40.0, la=0.0, lt=30.0, le=100.0, lw=4.0, ls=6.0)


def clip_ability():
    """Dome generator throw: a quick underarm swing of the right arm from behind the hip,
    released at RELEASE about 60 degrees up in front, with the emitter arm braced across the
    chest the whole time; the weight shifts from the back foot onto the front one."""
    T = 0.7
    keys = [
        (0.00, P()),
        (0.17, P(**BRACE, pz=-0.085, hy=-16.0, hp=12.0, hr=-2.0, sp=3.0, cy=-12.0, cp=4.0,
                 ey=10.0, ep=4.0, rf=-42.0, ra=22.0, rt=12.0, re=18.0, rw=-12.0, rs=-2.0)),
        (0.29, P(**BRACE, pz=-0.095, hy=-4.0, hp=14.0, sp=4.0, cy=-2.0, cp=6.0, ey=4.0, ep=6.0,
                 rf=8.0, ra=18.0, rt=16.0, re=12.0, rw=-14.0, rs=0.0)),
        (RELEASE, P(**BRACE, pz=-0.080, hy=6.0, hp=12.0, cy=8.0, cp=4.0, ey=-2.0, ep=4.0,
                    rf=58.0, ra=16.0, rt=20.0, re=14.0, rw=8.0, rs=4.0)),
        (0.46, P(**BRACE, pz=-0.060, hy=9.0, hp=9.0, cy=11.0, cp=2.0, ey=-4.0, ep=2.0,
                 rf=80.0, ra=18.0, rt=22.0, re=20.0, rw=14.0, rs=6.0)),
        (0.70, P(**dict(BRACE, lf=34.0, le=90.0), pz=-0.040, hy=4.0, hp=5.0, cy=5.0, ep=0.0,
                 rf=30.0, ra=22.0, rt=24.0, re=40.0, rw=6.0)),
    ]

    def pose(t):
        k = keys_at(keys, t)
        p = body(k, feet=ABILITY_FEET)
        # the guard turns with the chest as the throw twists the torso
        arm_fk(p, 1, flex=k['lf'], abd=k['la'], twist=k['lt'], elbow=k['le'],
               wrist=(k['lw'], 0.0, 0.0), yaw=k['hy'] + k['sy'] + k['cy'])
        emitter_spin(p, 60.0 * L.smootherstep((t - 0.05) / 0.5))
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


ZIP_GRIPS = {-1: ZIP_GRIP + Vector((0.0, -0.075, 0.0)), 1: ZIP_GRIP + Vector((0.0, 0.075, 0.0))}


def clip_zipline():
    T = 2.0
    grips = ZIP_GRIPS

    def pose(t):
        sw = wave(t, T)
        p = new_pose()
        kw = dict(hips=(1.5 * sw, 24.0 + 3.0 * sw, 0.0), spine=(0.0, 2.0, 0.0),
                  chest=(-1.0 * sw, -1.0, 0.0),
                  head=(5.0 * wave(t, T, 1, 0.2), 2.0 + 1.5 * wave(t, T, 1, 0.4), 0.0))
        torso(p, off=(0.0, 0.0, 0.0), **kw)
        for s in (-1, 1):
            shrug(p, s, 26.0)
        m = (p.unposed('upperarm_R').translation + p.unposed('upperarm_L').translation) * 0.5
        target = Vector((0.080, ZIP_GRIP.y + 0.235 + 0.025 * sw, ZIP_GRIP.z - 0.440))
        off = target - m
        torso(p, off=tuple(off), **kw)
        for s in (-1, 1):
            S = p.unposed('upperarm_' + sx(s)).translation
            R, w = zip_hand(s, grips[s], grips[s] - S)
            arm_ik(p, s, w, Vector((1.0 * s, 0.35, -0.25)), hand_R=R)
        lag = wave(t, T, 1, -0.12)
        leg_fk(p, -1, flex=52.0 + 6.0 * lag, abd=8.0, knee=95.0 + 5.0 * lag, ankle=12.0)
        leg_fk(p, 1, flex=40.0 + 6.0 * lag, abd=8.0, knee=100.0 + 5.0 * lag, ankle=4.0)
        return p
    return pose


def clip_crawl():
    """Knocked: crawling on both fists and both knees, each fist stepping with the other
    knee. Knees and fists stay planted while they bear weight (they move back at the crawl
    speed); the pelvis height and roll are solved each frame so both thighs reach their
    knees exactly (only the pelvis rolls, the chest stays level)."""
    T, v, duty = 0.7, CRAWL_SPEED, 0.5
    travel = v * T * duty
    kz = A.knee_front + 0.002          # knee hinge height with the knee cap on the ground
    wz = A.fist + 0.004                # wrist height with the knuckles on the ground
    hip_y = 0.10                       # knees stance centered under the hips
    knee_y0 = hip_y + 0.07 - travel * 0.5
    sh_y = hip_y - 0.55                # the fist centered under the shoulders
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
        m = v * T * (1.0 - duty)       # leaves and meets the ground moving with it
        y = L.hermite(y1, y2, m, m, s)
        z = z0 + lift * math.sin(math.pi * s) ** 0.7     # off the ground before it slows
        return Vector((x, y, z)), False

    def knee(s, t):
        ph = (t / T - (0.0 if s < 0 else 0.5)) % 1.0
        return limb(ph, knee_y0, kz, 0.055, 0.128 * s)

    def hand(s, t):
        ph = (t / T - (0.05 if s > 0 else 0.55)) % 1.0     # with the other side's knee
        return limb(ph, hand_y0, wz, 0.085, 0.330 * s)

    def build(t, dz, roll):
        ph = t / T
        c = math.cos(2 * math.pi * ph)
        p = new_pose()
        # the roll that levels the hips over the knees is about the world's forward axis
        # (rolling the pitched pelvis about its own would twist it)
        # the back level, low enough for the fists to reach the ground
        torso(p, off=(0.0, hip_y, dz), hips=(3.0 * c, 57.0, 0.0),
              spine=(-2.0 * c, 15.0, 0.0), chest=(-2.5 * c, 13.0, 0.0),
              head=(2.0 * c, 62.0 + 1.5 * math.cos(4 * math.pi * ph), 0.0), neck=0.5,
              pre=Matrix.Rotation(math.radians(roll), 3, 'Y'))
        return p

    def pose(t):
        K = {s: knee(s, t)[0] for s in (-1, 1)}
        dz, roll = -0.50, 0.0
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
        # fists down, knuckles on the ground, thumbs forward (the mirrored hands share it)
        Rh = L.basis(Vector((-1.0, 0.0, 0.0)), Vector((0.0, 0.0, -1.0)), Vector((0.0, -1.0, 0.0)))
        for s in (-1, 1):
            shrug(p, s, -2.0)
            w, c = hand(s, t)
            arm_ik(p, s, w, Vector((0.45 * s, 1.0, 0.25)), hand_R=Rh)
        return p
    return pose


def hand_on_hip(p, w=1.0, side=1):
    """Fist against the side of the waist, elbow out (IK, blended over the current arm by
    w). side +1: left hand on the left hip, -1: right hand on the right hip."""
    arm_b = ('upperarm_' + sx(side), 'forearm_' + sx(side), 'hand_' + sx(side))
    Gh = p.G('hips')
    spot = Gh @ Vector((A.hip_spot.x * side, A.hip_spot.y, A.hip_spot.z))
    Y = Gh.to_3x3() @ Vector((-0.80 * side, -0.45, 0.25)).normalized()   # into the waist, down
    Z = Gh.to_3x3() @ Vector((0.0, 0.0, 1.0))                            # thumb forward
    Z = (Z - Y * Z.dot(Y)).normalized()
    Rh = L.basis(Y.cross(Z), Y, Z)
    wr = spot - Y * (A.fist + 0.004)
    fk = {b: p.q[b].copy() for b in arm_b}
    arm_ik(p, side, wr, Gh.to_3x3() @ Vector((1.0 * side, 0.0, -0.6)), hand_R=Rh)
    for b in arm_b:
        p.rot(b, fk[b].slerp(p.q[b], w))


def clip_showcase():
    """4 s of personality: right fist on the hip, BASTION raises the emitter arm across the
    chest and looks the disc over with a couple of head tilts while it spins a full turn and
    the dish sweeps, then takes the guard (BRACE) with both fists up, and settles."""
    T = 4.0
    feet = {1: (0.165, -0.05, 9.0, 0.0), -1: (-0.165, 0.04, 7.0, 0.0)}
    look = dict(lf=80.0, la=16.0, lt=90.0, le=96.0, lw=10.0, ls=8.0, ey=20.0, ep=26.0,
                er=6.0, cy=6.0, cp=2.0, hy=3.0, rf=10.0, ra=40.0, rt=10.0, re=70.0, rs=4.0,
                pz=-0.022, px=0.012)
    tilt1 = dict(look, lt=82.0, lf=77.0, er=-8.0, ep=22.0, ey=15.0)
    tilt2 = dict(look, lt=98.0, lf=82.0, er=7.0, ep=29.0, ey=23.0)
    brace = dict(BRACE, lw=2.0, ls=8.0,
                 rf=48.0, ra=26.0, rt=56.0, re=96.0, rw=6.0, rs=6.0,
                 hy=-6.0, hp=8.0, cy=-4.0, cp=3.0, ey=-3.0, ep=-3.0, er=0.0, pz=-0.075, px=0.0)
    keys = [
        (0.00, P()),
        (0.60, P(**look)),
        (1.00, P(**tilt1)),
        (1.45, P(**tilt2)),
        (1.90, P(**look)),
        (2.40, P(**brace)),
        (2.95, P(**dict(brace, pz=-0.085, hp=9.5))),
        (3.40, P(**dict(brace, pz=-0.062))),
        (4.00, P()),
    ]

    def pose(t):
        p = body(keys_at(keys, t, loop=T), feet=feet)
        w = L.envelope(t, 0.15, 0.60, 1.95, 2.35)
        if w > 0.0:
            hand_on_hip(p, w, side=-1)
        emitter_spin(p, 360.0 * L.smootherstep((t - 0.75) / 1.5))
        dish_turn(p, 50.0 * math.sin(2.0 * math.pi * t / T))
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

GAIT_SPEED = {'walk': WALK_SPEED, 'run': RUN_SPEED, 'crouch_walk': CROUCH_SPEED,
              'knocked_crawl': CRAWL_SPEED}
# what bears the weight in each locomotion clip (its points within `height` of the ground)
# and the largest slip allowed (m/s, the worst frame)
CONTACTS = {
    'walk': (('foot_L', 'foot_R'), 0.004, 0.03),
    'run': (('foot_L', 'foot_R'), 0.004, 0.08),
    'crouch_walk': (('foot_L', 'foot_R'), 0.004, 0.03),
    'knocked_crawl': (('shin_L', 'shin_R', 'hand_L', 'hand_R'), 0.008, 0.06),
}


def key_clips(poses):
    """Key every clip at 30 fps as an NLA track on the armature and on the dish and emitter
    nodes; the exporter merges the tracks of one name into one glTF animation."""
    ex = extras()
    for name, (fn, dur, loop) in poses.items():
        L.key_clip(TP.arm, TP.rig, name, int(math.floor(dur * L.FPS + 1e-6)), fn, ex)
    for o in [TP.arm] + list(ex.values()):
        if o.animation_data:
            o.animation_data.action = None


def clear_clips():
    """Drop the NLA tracks again, so the renders can pose the rig directly."""
    for o in [TP.arm, TP.dish, TP.emitter]:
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
# First-person arms
# --------------------------------------------------------------------------------------

# right hand: pistol grip 30 x 48 mm raked 18 degrees, index fingertip on the trigger
FP_GRIP = dict(center=(-0.034, 0.076), ax=0.015, ay=0.024, rake=18.0)
FP_TRIGGER = (-0.037, 0.127, 0.027)
# left hand: around a 34 mm vertical foregrip, thumb up along it
FP_SUPPORT = dict(center=(-0.035, 0.080), ax=0.017, ay=0.017)
# first-person camera in the reference body (the eye of tether.py's model)
FP_EYE = Vector((0.0, -0.075, 1.755))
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
EMIT_FP_X = 0.076            # the first-person emitter sits closer to the arm ...
EMIT_FP_K = 0.75             # ... and is thinner (EMIT_FP_R across)
TETHER_FP_JSON = os.path.join(REPO, 'public', 'assets', 'legends', 'tether_fp_arms.json')
TETHER_GLB = os.path.join(REPO, 'public', 'assets', 'legends', 'tether.glb')
VM_FOV43 = 72.0              # src/render/viewmodel.ts: viewmodel fov on the 4:3 basis


class FP:
    frames = {}      # segment -> camera-space frame (x hinge, y along, z front)
    objs = {}        # object name -> object
    meshes = {}


def fp_camera():
    """Reference body space -> camera space (the camera at the eye, looking along +Y)."""
    return Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Translation(-FP_EYE)


def fp_layout(rig):
    """Default first-person pose, solved on the shared reference body (the joints and
    lengths of tether.py's skeleton) exactly as tether.py solves it: both hands on a
    rifle-like weapon. Returns segment -> camera-space frame."""
    C = fp_camera()
    Ci = C.inverted()
    R = Ci.to_3x3()                  # hands square to the camera: x right, y fwd, z up
    p = rig.pose()
    Rs = Rw(FP_TWIST * 0.4)
    p.set_world_rot('spine', Rs @ rig.rest['spine'].to_3x3())
    p.set_world_rot('chest', Rs @ Rw(FP_TWIST * 0.6) @ rig.rest['chest'].to_3x3())
    # right hand square to the weapon (which points from the grip to the foregrip), elbow down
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


def _reparent(child, par):
    W_ = child.matrix_world.copy()
    child.parent = par
    child.matrix_parent_inverse = Matrix.Identity(4)
    child.matrix_world = W_


def build_fp():
    L.reset_scene()
    make_materials()
    ref = L.build_armature(ID + '_fp_reference', skeleton(REF_BODY))
    frames = fp_layout(L.Rig(ref))
    data = ref.data
    bpy.data.objects.remove(ref, do_unlink=True)
    bpy.data.armatures.remove(data)
    Q.fp = True
    grip = hand_pose_wrap(FP_GRIP['center'], FP_GRIP['ax'], FP_GRIP['ay'], rake=FP_GRIP['rake'],
                          thumb='side', index_tip=FP_TRIGGER)
    support = hand_pose_wrap(FP_SUPPORT['center'], FP_SUPPORT['ax'], FP_SUPPORT['ay'],
                             thumb='along')
    for side, sfx in ((-1, 'R'), (1, 'L')):
        right = side < 0
        L.place(build_upperarm('upperarm_' + sfx, right), frames['upperarm_' + sfx])
        L.place(build_forearm('forearm_' + sfx, right, emitter_x=EMIT_FP_X),
                frames['forearm_' + sfx])
        hp = build_hand('hand_' + sfx, grip if right else support)
        if not right:
            for o in hp:
                L.mirrored(o)
        L.place(hp, frames['hand_' + sfx])
    E = frames['forearm_L'] @ emitter_frame(EMIT_FP_X)
    L.place(build_emitter('emitter_L', R=EMIT_FP_R, k=EMIT_FP_K), E)
    gframes = {b: frames[b] @ TO_GLTF_Y for b in FP_SEGMENTS}
    gframes['emitter_L'] = E          # local Z (glTF +Y) is the disc normal, as in third person
    stats = {}
    made = L.bake_groups('', gframes, stats=stats)
    purge_orphans()
    _reparent(made['emitter_L'], made['forearm_L'])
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
    for name in FP_SEGMENTS + ['emitter_L']:
        n = nodes[name]
        layout[name] = dict(translation=_r(n.get('translation', [0, 0, 0]), 5),
                            rotation=_r(n.get('rotation', [0, 0, 0, 1]), 6))
    ax = math.radians(FP_GRIP['rake'])
    E = emitter_frame(EMIT_FP_X)
    data = {
        'name': ID + '_fp_arms',
        'file': os.path.basename(path),
        'units': 'meters',
        'objects': {
            'segments': list(FP_SEGMENTS),
            'emitter_L': 'child of forearm_L: the hexagonal shield emitter on the outside of '
                         'the left forearm; its local +Y is the disc normal (out of the arm) '
                         'and its origin the middle of the mount face, so it spins about +Y',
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
        'emitter_L': {
            'mount_point': _r((E.translation.x, E.translation.y, E.translation.z)),
            'normal': [-1.0, 0.0, 0.0],
            'radius': EMIT_FP_R,
            'face_height': round(0.033 * EMIT_FP_K, 4),
            'note': 'in forearm_L space: middle of the disc mount face and the disc normal '
                    '(out of the arm); the lens is face_height above the mount face',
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


def screen_ndc(pts_cam):
    """glTF camera-space points (camera at the origin looking down -Z) -> normalized screen
    coordinates (-1..1 across a 16:9 screen) with the viewmodel field of view."""
    vfov = 2.0 * math.atan(math.tan(math.radians(VM_FOV43) / 2.0) * 0.75)
    ty = math.tan(vfov / 2.0)
    tx = ty * ASPECT
    z = -pts_cam[:, 2]
    return np.stack([pts_cam[:, 0] / (z * tx), pts_cam[:, 1] / (z * ty)], axis=1)


def verify_fp(path, json_path):
    problems = []
    L.log('verify', path)
    with open(json_path, encoding='utf-8') as f:
        meta = json.load(f)
    objs, _ = reimport(path)
    want = FP_SEGMENTS + ['emitter_L']
    missing = [n for n in want if n not in objs]
    check(not missing, 'objects present after re-import %s' % (missing or ''), problems)
    par = {n: (objs[n].parent.name if objs[n].parent else None) for n in want if n in objs}
    check(par.get('emitter_L') == 'forearm_L' and all(par.get(n) is None for n in FP_SEGMENTS),
          'hierarchy %s' % par, problems)
    meshes = [o for o in objs.values() if o.type == 'MESH']
    tris = sum(L.tri_count(o) for o in meshes)
    L.log('  triangles after re-import: %d (%s)' % (tris, ', '.join(
        '%s %d' % (o.name, L.tri_count(o)) for o in sorted(meshes, key=lambda o: o.name))))
    mats = sorted({m.name for o in meshes for m in o.data.materials if m})
    check(set(mats) <= set(MATERIALS), 'materials %s' % mats, problems)
    pl = L.GltfPlayer(path)
    Wm = pl.world(None, 0.0)
    idx = {n: i for i, n in enumerate(pl.names)}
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
        pts, _ = pl.mesh_points([np.eye(4)] * len(pl.nodes), idx[hand])
        c = np.array(meta[hand][key])
        d = np.linalg.norm(pts[:, [0, 1]] - c[[0, 1]], axis=1)
        near = (np.abs(pts[:, 2] - c[2]) < 0.03)
        L.log('  %s: closest vertex to the grip axis %.4f m (grip half width %.3f)' % (
            hand, float(d[near].min()), r))
    # the emitter's axis as exported, and where it shows on screen
    Me = Wm[idx['emitter_L']]
    Mf = Wm[idx['forearm_L']]
    rel = np.linalg.inv(Mf) @ Me
    nrm = rel[:3, :3] @ np.array([0.0, 1.0, 0.0])
    check(float(np.dot(nrm, meta['emitter_L']['normal'])) > 0.9999 and
          float(np.linalg.norm(rel[:3, 3] - np.array(meta['emitter_L']['mount_point']))) < 1e-4,
          'emitter_L: local +Y %s and origin %s in forearm_L space match the json' % (
              _r(nrm, 3), _r(rel[:3, 3], 4)), problems)
    pts, _ = pl.mesh_points(Wm, idx['emitter_L'])
    ndc = screen_ndc(pts)
    inside = np.all(np.abs(ndc) < 1.0 / 3.0, axis=1)
    check(not inside.any(), 'emitter_L stays out of the middle of the view (screen x %.2f..%.2f, '
          'y %.2f..%.2f)' % (ndc[:, 0].min(), ndc[:, 0].max(), ndc[:, 1].min(),
                             ndc[:, 1].max()), problems)
    # every legend's arms load into one default layout: the same as tether_fp_arms
    if os.path.exists(TETHER_FP_JSON):
        with open(TETHER_FP_JSON, encoding='utf-8') as f:
            ref = json.load(f)
        worst_t, worst_q = 0.0, 0.0
        for n in FP_SEGMENTS:
            a = meta['default_layout']['nodes'][n]
            b = ref['default_layout']['nodes'][n]
            worst_t = max(worst_t, max(abs(x - y) for x, y in zip(a['translation'],
                                                                  b['translation'])))
            worst_q = max(worst_q, 1.0 - abs(float(np.dot(a['rotation'], b['rotation']))))
        check(worst_t < 2e-4 and worst_q < 1e-6, 'default layout equals tether_fp_arms '
              '(translation %.6f m, rotation 1 - |dot| %.2e)' % (worst_t, worst_q), problems)
        same = all(meta[h][k] == ref[h][k] for h, ks in (
            ('hand_R', ('grip_point', 'grip_axis', 'grip_size', 'trigger_point')),
            ('hand_L', ('support_point', 'support_axis', 'support_diameter'))) for k in ks)
        check(same and meta['lengths'] == ref['lengths'] and meta['axes'] == ref['axes'],
              'grip, support, lengths and axes as in tether_fp_arms', problems)
    else:
        L.log('  (no tether_fp_arms.json to compare with)')
    L.log('verify done: %d problem(s)' % len(problems))
    for pmsg in problems:
        L.log('  PROBLEM', pmsg)
    return problems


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


# radius (m) around a joint inside which the parts on its two sides nest by design (balls in
# sockets, clevis plates, collars); a part of one side passing through a part of the other
# farther out than this is a fault. Keyed by the bone whose head is the joint: 'upperarm'
# (the shoulder ball) covers the pauldron and its lame, which reach 0.148 m from the ball and
# ride over the top of the sleeve; 'shin' (the knee) covers the steel cores behind the knee,
# which fold together within 0.13 m of the hinge when the knee bends past 120 degrees.
JOINT_ZONE = {
    'spine': 0.15, 'chest': 0.15, 'neck': 0.10, 'head': 0.10, 'shoulder': 0.11,
    'upperarm': 0.15, 'forearm': 0.075, 'hand': 0.06, 'thigh': 0.12, 'shin': 0.13,
    'foot': 0.09, 'dish': 0.035, 'emitter': 0.065,
}


def joint_pairs(idx):
    """Mesh node pairs that meet at a joint -> (node whose origin is the joint, zone radius).
    A part meets the part of its parent bone at its bone's head; the dish and the emitter
    meet the chest and the left forearm at their own origins."""
    out = {}
    for g, o in TP_MESH_NAMES.items():
        b = MESH_BONE.get(g, g)
        pb = TP.rig.parent.get(b)
        for g2, o2 in TP_MESH_NAMES.items():
            if o2 == o:
                continue
            b2 = MESH_BONE.get(g2, g2)
            pair = tuple(sorted((o, o2)))
            if g in EXTRA_NODES and b2 == b:
                out[pair] = (idx[o], JOINT_ZONE[g])
            elif g not in EXTRA_NODES and g2 not in EXTRA_NODES and b2 == pb:
                out[pair] = (idx[b], JOINT_ZONE[b.split('_')[0]])
    return out


def isect_points(TA, TB):
    """Where intersecting triangle pairs cross. TA, TB: (n, 3, 3) corners of the pairs.
    Returns the points (an edge of one triangle piercing the other: the ends of each
    intersection segment) and, per point, the index of its pair."""
    pts, owner = [], []
    for P, Qt in ((TA, TB), (TB, TA)):
        q0 = Qt[:, 0]
        e1, e2 = Qt[:, 1] - q0, Qt[:, 2] - q0
        nrm = np.cross(e1, e2)
        d = np.einsum('nij,nj->ni', P - q0[:, None, :], nrm)
        d00, d01, d11 = (e1 * e1).sum(1), (e1 * e2).sum(1), (e2 * e2).sum(1)
        den = d00 * d11 - d01 * d01
        den = np.where(np.abs(den) < 1e-30, 1e-30, den)
        for i, j in ((0, 1), (1, 2), (2, 0)):
            di, dj = d[:, i], d[:, j]
            m = di * dj < 0.0
            t = np.where(m, di / np.where(m, di - dj, 1.0), 0.0)
            X = P[:, i] + t[:, None] * (P[:, j] - P[:, i])
            v2 = X - q0
            d20, d21 = (v2 * e1).sum(1), (v2 * e2).sum(1)
            v = (d11 * d20 - d01 * d21) / den
            w = (d00 * d21 - d01 * d20) / den
            ok = m & (v >= -1e-6) & (w >= -1e-6) & (v + w <= 1.0 + 1e-6)
            pts.append(X[ok])
            owner.append(np.nonzero(ok)[0])
    return np.vstack(pts), np.concatenate(owner)


def frame_contacts(pl, Wm, nodes, joints):
    """Triangle intersections between mesh nodes in one frame. Returns (hits, reach): hits
    {pair: (triangle pairs, middle of the crossing points)} for parts that never meet, reach
    {pair: (farthest crossing point from their joint, that point)} for the pairs in joints.
    The crossing points are where the surfaces actually cut each other (not the middles of
    the triangles, which on long panels can sit far from the cut)."""
    from mathutils.bvhtree import BVHTree
    trees, corners = {}, {}
    for i in nodes:
        pts, tri = pl.mesh_points(Wm, i)
        trees[i] = BVHTree.FromPolygons([tuple(v) for v in pts], [tuple(f) for f in tri],
                                        all_triangles=True, epsilon=0.0)
        corners[i] = pts[tri]
    hits, reach = {}, {}
    ids = list(nodes)
    for ai in range(len(ids)):
        for bi in range(ai + 1, len(ids)):
            a, b = ids[ai], ids[bi]
            ov = trees[a].overlap(trees[b])
            if not ov:
                continue
            pair = tuple(sorted((pl.names[a], pl.names[b])))
            ia = np.array([o[0] for o in ov])
            ib = np.array([o[1] for o in ov])
            X, _ = isect_points(corners[a][ia], corners[b][ib])
            if not len(X):     # touching or coplanar only: fall back to the triangle middles
                X = (corners[a][ia].mean(axis=1) + corners[b][ib].mean(axis=1)) * 0.5
            if pair in joints:
                J = Wm[joints[pair][0]][:3, 3]
                dd = np.linalg.norm(X - J, axis=1)
                k = int(dd.argmax())
                reach[pair] = (float(dd[k]), X[k])
            else:
                hits[pair] = (len(ov), X.mean(axis=0))
    return hits, reach


def short_pair(pair):
    return '/'.join(n.replace(ID + '_', '') for n in pair)


def rest_spot(pl, W0, Wm, name, X):
    """A world point of frame Wm carried back onto part name in the rest pose (Blender
    coordinates, rounded): tells which feature of the part is involved."""
    i = pl.names.index(name)
    M = W0[i] @ np.linalg.inv(Wm[i])
    return _r(L.gltf_to_blender((M @ np.append(X, 1.0))[:3]), 3)


GROUNDED = ('idle', 'walk', 'run', 'crouch_idle', 'crouch_walk', 'slide', 'ability',
            'knocked_crawl', 'showcase')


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
    lit = [m for m in j.get('materials', []) if m.get('name') == LIGHT]
    glow = [m.get('name') for m in j.get('materials', []) if any(m.get('emissiveFactor', [0])) and
            m.get('name') != LIGHT]
    strength = (lit[0].get('extensions', {}).get('KHR_materials_emissive_strength', {})
                .get('emissiveStrength') if lit else None)
    check(bool(lit) and not glow and strength is not None,
          'only %s is emissive (emissiveFactor %s, KHR_materials_emissive_strength %s)' % (
              LIGHT, lit[0].get('emissiveFactor') if lit else None, strength), problems)
    clip_names = [a['name'] for a in s['animations']]
    check(sorted(clip_names) == sorted(poses), 'clips %s' % clip_names, problems)
    want_targets = sorted(BONES + [TP_MESH_NAMES[g] for g in EXTRA_NODES])
    for a in s['animations']:
        dur = poses[a['name']][1] if a['name'] in poses else -1
        check(abs(a['duration'] - dur) < 1e-3 and a['targets'] == want_targets,
              'clip %-13s %.3f s, %d channels, %d keys, nodes %d' % (
                  a['name'], a['duration'], a['channels'], a['max_keys'], len(a['targets'])),
              problems)
    act_ranges = {}
    for a in acts:
        fr = a.frame_range
        act_ranges[a.name] = round((fr[1] - fr[0]) / L.FPS, 3)
    L.log('  re-imported actions:', sorted(act_ranges.items()))
    # --- glTF evaluator: hierarchy, motion
    pl = L.GltfPlayer(path)
    idx = {n: i for i, n in enumerate(pl.names)}
    parent_name = {n: (pl.names[pl.parent[i]] if pl.parent[i] >= 0 else None)
                   for n, i in idx.items()}
    bad_parent = []
    for g, o in TP_MESH_NAMES.items():
        want = MESH_BONE.get(g, g)
        if parent_name.get(o) != want:
            bad_parent.append((o, parent_name.get(o)))
    throw = ID + '_throw'
    if parent_name.get(throw) != 'hand_R':
        bad_parent.append((throw, parent_name.get(throw)))
    check(not bad_parent, 'every part is a child of its bone node, %s of hand_R %s' % (
        throw, bad_parent or ''), problems)
    # the skeleton every legend shares: the bone hierarchy and the clips of tether.glb
    if os.path.exists(TETHER_GLB):
        ref = L.GltfPlayer(TETHER_GLB)
        ridx = {n: i for i, n in enumerate(ref.names)}
        rpar = {b: (ref.names[ref.parent[ridx[b]]] if ref.parent[ridx[b]] >= 0 else None)
                for b in BONES if b in ridx}
        # the armature node carries the legend's name ('tether' there, ID here)
        rpar = {b: (ID if n == 'tether' else n) for b, n in rpar.items()}
        mine = {b: parent_name.get(b) for b in BONES}
        diff = [(b, rpar.get(b), mine[b]) for b in BONES if rpar.get(b) != mine[b]]
        check(not diff, 'bone names and hierarchy as in tether.glb %s' % (diff or ''), problems)
        rs = L.glb_summary(TETHER_GLB)
        rdur = {a['name']: a['duration'] for a in rs['animations']}
        odd = [(n, rdur.get(n), poses[n][1]) for n in poses if n != 'ability' and
               abs(rdur.get(n, -1.0) - poses[n][1]) > 1e-3]
        if len(poses) == len(CLIPS):
            odd += [(n, rdur[n], None) for n in rdur if n not in poses and n != 'grapple_fire']
        check(not odd, 'clip names and lengths as in tether.glb (ability instead of '
              'grapple_fire) %s' % (odd or ''), problems)
    else:
        L.log('  (no tether.glb to compare with)')
    joint_nodes = [idx[b] for b in BONES]
    mesh_nodes = [i for i, n in enumerate(pl.nodes) if 'mesh' in n]
    # --- rest: size, feet, facing, the special nodes
    W0 = pl.world(None, 0.0)
    allp = np.vstack([pl.mesh_points(W0, i)[0] for i in mesh_nodes])
    lo, hi = allp.min(axis=0), allp.max(axis=0)
    check(1.95 <= hi[1] <= 2.06 and abs(lo[1]) < 0.004,
          'rest: %.3f m tall, feet at y %.4f, %.3f m wide, %.3f m deep' % (
              hi[1], lo[1], hi[0] - lo[0], hi[2] - lo[2]), problems)
    fp_ = pl.mesh_points(W0, idx[TP_MESH_NAMES['foot_L']])[0]
    az = W0[idx['foot_L']][2, 3]
    check(fp_[:, 2].max() - az > az - fp_[:, 2].min() + 0.08,
          'faces +Z: toes %.3f m ahead of the ankle, heel %.3f m behind' % (
              fp_[:, 2].max() - az, az - fp_[:, 2].min()), problems)
    up = W0[idx[TP_MESH_NAMES['dish']]][:3, :3] @ np.array([0.0, 1.0, 0.0])
    en = W0[idx[TP_MESH_NAMES['emitter']]][:3, :3] @ np.array([0.0, 1.0, 0.0])
    check(up[1] > 0.9999 and en[0] > 0.5, 'rest axes: dish mast (local +Y) %s, emitter normal '
          '(local +Y) %s' % (_r(up, 3), _r(en, 3)), problems)
    joints = joint_pairs(idx)
    rest_hits, rest_reach = frame_contacts(pl, W0, mesh_nodes, joints)
    check(not rest_hits, 'rest: no parts touch except across a joint %s' % (
        sorted((k, _r(L.gltf_to_blender(X), 3)) for k, (c, X) in rest_hits.items()) or ''),
        problems)
    L.log('  rest: farthest contact from the joint per pair:', sorted(
        (short_pair(k), round(v[0], 3)) for k, v in rest_reach.items()))
    limit = {pair: max(z, rest_reach.get(pair, (0.0,))[0]) + 0.01
             for pair, (n, z) in joints.items()}
    # --- the throw: where and how fast the dome generator leaves the hand
    if 'ability' in poses:
        dt = 1.0 / 120.0
        a = pl.world('ability', RELEASE - dt)[idx[throw]][:3, 3]
        b = pl.world('ability', RELEASE + dt)[idx[throw]][:3, 3]
        c = pl.world('ability', RELEASE)[idx[throw]][:3, 3]
        v = (b - a) / (2.0 * dt)
        sp = float(np.linalg.norm(v))
        elev = math.degrees(math.atan2(v[1], math.hypot(v[0], v[2])))
        check(v[2] > 0.0 and v[1] > 0.0 and 4.0 < sp < 12.0,
              'ability: release at %.2f s at %s m, moving %.2f m/s, %.0f deg up, velocity %s' % (
                  RELEASE, _r(c, 3), sp, elev, _r(v, 2)), problems)
    report = {}
    for name, (fn, dur, loop) in poses.items():
        n = int(math.floor(dur * L.FPS + 1e-6))
        times = [k / L.FPS for k in range(n + 1)]
        if times[-1] < dur - 1e-6:
            times.append(dur)
        low = 1e9
        worst_fk = 0.0
        hits = {}
        far = {}
        for k, t in enumerate(times):
            Wm = pl.world(name, t)
            for i in mesh_nodes:
                pts, _ = pl.mesh_points(Wm, i)
                low = min(low, float(pts[:, 1].min()))
            if k % 3 == 0 and t <= dur - 1e-6:
                # the glTF clip against the pose the build script asked for
                p = fn(t)
                for bn, ji in zip(BONES, joint_nodes):
                    hb = L.gltf_to_blender(Wm[ji][:3, 3])
                    worst_fk = max(worst_fk, float(np.linalg.norm(hb - np.array(p.head(bn)))))
            if k % 2 == 0:
                h, r = frame_contacts(pl, Wm, mesh_nodes, joints)
                for pair, (c, X) in h.items():
                    if c > hits.get(pair, (0, 0))[0]:
                        hits[pair] = (c, round(t, 3), rest_spot(pl, W0, Wm, pair[0], X),
                                      rest_spot(pl, W0, Wm, pair[1], X))
                for pair, (d, X) in r.items():
                    if d > far.get(pair, (0.0, 0))[0]:
                        far[pair] = (d, round(t, 3), rest_spot(pl, W0, Wm, pair[0], X),
                                     rest_spot(pl, W0, Wm, pair[1], X))
        seam = 0.0
        if loop:
            Wa, Wb = pl.world(name, 0.0), pl.world(name, dur)
            for ji in joint_nodes + mesh_nodes:
                seam = max(seam, float(np.abs(Wa[ji] - Wb[ji]).max()))
        slip = None
        if name in CONTACTS:
            v = GAIT_SPEED[name]
            parts, height, slip_max = CONTACTS[name]
            dt = 1.0 / L.FPS
            slip = []
            for g in parts:
                i = idx[TP_MESH_NAMES[g]]
                vmax, vsum, cnt, tmax = 0.0, 0.0, 0, 0.0
                for t in times[:-1]:
                    a, _ = pl.mesh_points(pl.world(name, t), i)
                    b, _ = pl.mesh_points(pl.world(name, t + dt), i)
                    c = (a[:, 1] < height) & (b[:, 1] < height)
                    if not c.any():
                        continue
                    d = b[c] - a[c]
                    d[:, 2] += v * dt          # planted points drift back (-Z) at the speed
                    sp = np.hypot(d[:, 0], d[:, 2]).mean() / dt
                    if sp > vmax:
                        vmax, tmax = sp, t
                    vsum += sp
                    cnt += 1
                slip.append((g, round(vmax, 3), round(tmax, 3), round(vsum / max(1, cnt), 3), cnt))
            check(all(x[1] <= slip_max and x[4] > 0 for x in slip),
                  '%s: planted at %.2f m/s, slip m/s (part, max, at, mean, frames) %s' % (
                      name, v, slip), problems)
        over = {short_pair(pr): (round(v[0], 3), round(limit[pr], 3)) + v[1:]
                for pr, v in far.items() if v[0] > limit[pr]}
        report[name] = dict(low=round(low, 4), fk=worst_fk, seam=seam, hits=hits, far=far,
                            slip=slip)
        L.log('  %-13s lowest %.3f, max |glTF - pose| %.5f, seam %.5f' % (
            name, low, worst_fk, seam))
        if far:
            L.log('      joint contacts (pair, farthest from the joint m, time, limit):', sorted(
                (short_pair(k), round(v[0], 3), v[1], round(limit[k], 3))
                for k, v in far.items()))
        check(worst_fk < 1e-3, '%s plays as built' % name, problems)
        if loop:
            check(seam < 2e-3, '%s loops seamlessly' % name, problems)
        ground = name in GROUNDED
        check(low >= -0.025 and (low <= 0.012 or not ground),
              '%s: lowest point %.3f m%s' % (name, low, ' (on the ground)' if ground else ''),
              problems)
        # (pair, triangle pairs, time, where on the first and on the second part at rest)
        check(not hits, '%s: no part passes through another %s' % (
            name, sorted(((short_pair(k),) + v for k, v in hits.items()),
                         key=lambda x: -x[1])[:8] if hits else ''), problems)
        # (pair, farthest from the joint, limit, time, where on each part at rest)
        check(not over, '%s: parts meet only near their joints %s' % (name, over or ''),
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
    L.apply_pose(TP.arm, new_pose(), ex)
    return L.compose_images(grid, os.path.join(folder, 'clip_%s.png' % name), cell)


# --------------------------------------------------------------------------------------
# Quick previews (workbench) for checking shapes
# --------------------------------------------------------------------------------------

PREVIEW_DIRS = {'front': (0, -1, 0), 'back': (0, 1, 0), 'side_r': (-1, 0, 0), 'side_l': (1, 0, 0),
                'q34': (-0.75, -0.9, 0.25), 'q34l': (0.75, -0.9, 0.25), 'q34b': (-0.8, 0.9, 0.2),
                'top': (0.0, -0.3, 1.0)}


def preview(folder, tag='rest', views=('front', 'side_l', 'back', 'q34', 'q34l', 'q34b'),
            focus=None, res=(900, 1100), objs=None):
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
    kind = L.setup_render(samples=samples, res=RES, exposure=EXPOSURE)
    L.log('cycles on %s, %d samples' % (kind, samples))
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


def dome_generator(M):
    """Render-only prop: the dome generator BASTION throws, a hexagonal puck with a glowing
    waist band (its axis along the local Z of M)."""
    g = 'dome_prop'
    parts = [
        prism(hexagon(0.046, phase=0.0, rf=0.008), 0.044, axis='Z', mat=SLATE, group=g,
              bw=0.004, bs=2),
        prism(hexagon(0.049, phase=0.0, rf=0.009), 0.008, axis='Z', mat=LIGHT, group=g, bw=0.0,
              bs=0),
        cyl(0.017, 0.022, 0.030, 18, axis='Z', mat=GLASS, group=g, bw=0.0),
        cyl(0.007, 0.022, 0.032, 10, axis='Z', mat=LIGHT, group=g, bw=0.0),
    ]
    for sgn in (-1.0, 1.0):
        parts.append(prism(hexagon(0.040, phase=0.0, rf=0.007), 0.008, axis='Z',
                           at=0.024 * sgn, mat=PLATE, group=g, bw=0.003, bs=2))
    for o in parts:
        L.add_stack(o)
    obj = L.bake(parts, 'dome_generator', Matrix.Identity(4))
    obj.matrix_world = M
    for o in parts:
        bpy.data.objects.remove(o, do_unlink=True)
    obj['studio'] = 1
    return obj


# ----- third person -----

HERO_FEET = {1: (0.215, -0.175, 16.0, 0.0), -1: (-0.190, 0.120, 12.0, 0.0)}


def hero_pose():
    """Feet planted wide, the emitter arm up in its guard (BRACE) with the disc toward the
    camera (front left), the right fist on the hip, the helmet turned to the camera."""
    p = body(P(px=0.025, pz=-0.050, hy=8.0, hp=3.0, hr=-2.5, sp=2.0, sr=1.0, cy=-4.0, cp=1.0,
               cr=1.5, ey=22.0, ep=-3.0, er=-3.0, **BRACE,
               rf=8.0, ra=32.0, rt=30.0, re=40.0, rw=8.0, rs=2.0),
             feet=HERO_FEET)
    hand_on_hip(p, side=-1)
    dish_turn(p, 25.0)
    return p


def render_hero(path, samples):
    L.clear_studio()
    objs = list(snapshot(hero_pose(), tag='hero').values())
    shoot(path, objs, cam_dir(-48.0, 3.0), lens=65.0, margin=0.92, samples=samples)
    L.clear_studio()


def render_turnaround(path, samples):
    """Rest pose (A-pose) from the front, the left side (the emitter) and the back,
    orthographic."""
    L.clear_studio()
    groups = []
    for i, yaw in enumerate((0.0, -90.0, 180.0)):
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
    ('ability', RELEASE + 0.10, 52.0, 0.0),
    ('zipline_hang', 0.5, 32.0, 0.25),
]


def throw_point(fn, t):
    p = fn(t)
    return (p.G('hand_R') @ throw_frame()).translation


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
            # the dome generator in flight, on the path it left the hand on
            h = 1.0 / 120.0
            p0 = throw_point(fn, RELEASE)
            v = (throw_point(fn, RELEASE + h) - throw_point(fn, RELEASE - h)) / (2.0 * h)
            dt = t - RELEASE
            pos = p0 + v * dt + Vector((0.0, 0.0, -4.9 * dt * dt))
            spin = Matrix.Rotation(math.radians(35.0), 4, 'X') @ Matrix.Rotation(
                math.radians(20.0), 4, 'Y')
            objs.append(dome_generator(M @ Matrix.Translation(pos) @ spin))
            L.log('  ability prop %.2f s after the release, %.2f m from the hand' % (
                dt, (pos - throw_point(fn, t)).length))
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
    box_, cyl_ = _proxy_box, _proxy_cyl
    out = [
        box_('proxy_receiver', at(base + f * 0.020 - up * 0.010), (0.046, 0.240, 0.066), mat),
        box_('proxy_rail', at(base + f * 0.040 + up * 0.030), (0.024, 0.200, 0.010), mat),
        box_('proxy_sight', at(base - f * 0.060 + up * 0.044), (0.028, 0.036, 0.022), mat),
        box_('proxy_handguard', at(base + f * ((y0 + y1) / 2.0) - up * 0.004),
             (0.048, y1 - y0, 0.054), mat),
        cyl_('proxy_barrel', at(base + f * (y1 + 0.045)), 0.011, 0.09, mat),
        cyl_('proxy_muzzle', at(base + f * (y1 + 0.100)), 0.016, 0.040, mat),
        box_('proxy_mag', at(base + f * 0.100 - up * 0.105) @
             Matrix.Rotation(math.radians(8.0), 4, 'X'), (0.028, 0.058, 0.120), mat),
        box_('proxy_stock', at(base - f * 0.200 - up * 0.022), (0.036, 0.180, 0.052), mat),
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
    ap = argparse.ArgumentParser(prog='bastion.py')
    ap.add_argument('--out', default=os.path.join(REPO, 'public', 'assets', 'legends'))
    ap.add_argument('--showcase', default=os.path.join(REPO, 'docs', 'showcase', 'legends'))
    ap.add_argument('--preview', default='', help='folder for workbench previews')
    ap.add_argument('--samples', type=int, default=160)
    ap.add_argument('--no-render', action='store_true')
    ap.add_argument('--only', default='', help='comma separated steps: tp, fp, renders, verify')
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
    if args.sheets or args.preview:
        for name, (fn, dur, loop) in poses.items():
            if args.sheets:
                clip_sheet(args.sheets, name, fn, dur)
                L.log('sheet', name)
        if args.preview:
            preview(args.preview)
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
        for path, fn in ((tp_path, lambda: verify_tp(tp_path, poses)[1]),
                         (fp_path, lambda: verify_fp(fp_path, fp_json))):
            if os.path.exists(path):
                problems += fn()
            else:
                check(False, 'missing %s' % path, problems)
    L.log('done in %.1fs, %d problem(s)' % (time.time() - t0, len(problems)))


if __name__ == '__main__':
    main()
