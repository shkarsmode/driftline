"""
VEIL - phase-step courier, a DRIFTLINE legend (skirmisher). "Gone before the shot lands."

A slender, light 1.82 m courier who folds a step sideways out of the world. Segmented
armored suit built from rigid hard-surface parts: a smooth rounded helmet with one
mirrored, featureless faceplate and a high collar, rounded shoulder plates, a short
articulated cape of six rigid slats hung from a hinge bar between the shoulder blades,
phase emitter rings with violet light bands around both forearms, thin violet light seams
down the outer legs, a courier satchel on the left hip and slim boots. Charcoal suit, pale
lavender plates, violet accents and lights.

Builds everything from nothing (Blender 4.5 LTS, bpy only), the same way as tether.py:
  public/assets/legends/veil.glb              third person: the 20-bone armature shared by
                                              every legend, rigid parts parented to bones,
                                              six animated cape slats, 12 clips
  public/assets/legends/veil_fp_arms.glb      first-person arms for 2-bone IK
  public/assets/legends/veil_fp_arms.json     segment lengths, grip / support points, names
  docs/showcase/legends/veil-hero.png         3/4 hero shot
  docs/showcase/legends/veil-turnaround.png   front, side, back
  docs/showcase/legends/veil-poses.png        run, slide, ability, zipline_hang
  docs/showcase/legends/veil-fp-arms.png      first-person arms

Run from the repository root (see tools/blender/legends/README.md):
  blender -b --factory-startup -P tools/blender/legends/veil.py -- [options]

Cape: six slats, each on its own knuckle around one hinge bar that is part of the chest
(an arc in plan view). The slats are the nodes veil_cape_0 .. veil_cape_5 (0 on the
character's right, 5 on its left), children of the chest bone. Each one turns only about
its own local X (the hinge); a positive angle swings it out and up, away from the back.
They are keyed in every clip, so no clip leaves the cape where another one put it.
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
from legend_common import (box, boolean, fillet, loft, offset_poly, prism, rrect,  # noqa: E402
                           rot, sweep, xform)

ID = 'veil'
REPO = L.REPO

# --------------------------------------------------------------------------------------
# Palette (sRGB hex, converted to linear in the materials)
# --------------------------------------------------------------------------------------

SUIT = 'veil_suit'         # charcoal under-suit, joints, gloves, boots
PLATE = 'veil_plate'       # pale lavender armor plates
ACCENT = 'veil_accent'     # violet trims and stripes
DEEP = 'veil_deep'         # deep violet: cape slats, satchel
STEEL = 'veil_steel'       # pins and the cape hinge bar
VISOR = 'veil_visor'       # mirrored faceplate, dark with a violet sheen
LIGHT = 'veil_light'       # violet emissive bands and seams

MATERIALS = {
    SUIT: dict(hex_color='#2a2830', metallic=0.30, roughness=0.52),
    PLATE: dict(hex_color='#c2b5e8', metallic=0.0, roughness=0.36),
    ACCENT: dict(hex_color='#9b6bff', metallic=0.0, roughness=0.40),
    DEEP: dict(hex_color='#3a1f7a', metallic=0.10, roughness=0.40),
    STEEL: dict(hex_color='#8b8898', metallic=1.0, roughness=0.30),
    VISOR: dict(hex_color='#2a1f45', metallic=0.85, roughness=0.07),
    LIGHT: dict(hex_color='#a47cff', metallic=0.0, roughness=0.30, emission='#8f5cff',
                strength=5.0),
}


def make_materials():
    for name, spec in MATERIALS.items():
        L.make_material(name, **spec)


def purge_orphans():
    """Cutters may be created with the armory default material; drop it once unused."""
    for m in list(bpy.data.materials):
        if m.users == 0 and m.name not in MATERIALS:
            bpy.data.materials.remove(m)


# --------------------------------------------------------------------------------------
# Skeleton (Blender space: character faces -Y, left = +X, feet on z=0). Same 20 bones,
# names and hierarchy as every legend; the proportions are VEIL's.
# --------------------------------------------------------------------------------------

FWD = Vector((0.0, -1.0, 0.0))
UP = Vector((0.0, 0.0, 1.0))

UPPER_ARM = 0.300
FOREARM = 0.270
HAND = 0.180
THIGH = 0.420
SHIN = 0.425
FOOT = 0.180

BONES = ['root', 'hips', 'spine', 'chest', 'neck', 'head',
         'shoulder_L', 'upperarm_L', 'forearm_L', 'hand_L',
         'shoulder_R', 'upperarm_R', 'forearm_R', 'hand_R',
         'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R']

SHOULDER_PIVOT = (0.036, 0.012, 1.466)   # shoulder bone head (x mirrored per side)
SHOULDER_JOINT = (0.174, 0.016, 1.452)   # upper arm head
HIP_JOINT = (0.090, 0.004, 0.925)
KNEE = (0.093, 0.000, 0.505)
REST_ABDUCT = 34.0      # A-pose: upper arm 34 degrees out from vertical
REST_SWING = 5.0        # and 5 degrees forward
REST_ELBOW = 14.0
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
    K = Vector((KNEE[0] * s, KNEE[1], KNEE[2]))
    yt = (K - H).normalized()
    zt = _ortho_z(yt, FWD)
    xt = yt.cross(zt)
    ys = Quaternion(xt, math.radians(-REST_KNEE)) @ yt
    zs = xt.cross(ys)
    A_ = H + yt * THIGH + ys * SHIN
    toe = Vector((math.sin(math.radians(4.0)) * s * 0.18, -0.18, -0.050))
    yfo = toe.normalized()
    zfo = _ortho_z(yfo, UP)
    sfx = 'L' if s > 0 else 'R'
    return {
        'thigh_' + sfx: (H, yt, zt, THIGH),
        'shin_' + sfx: (H + yt * THIGH, ys, zs, SHIN),
        'foot_' + sfx: (A_, yfo, zfo, FOOT),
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
    seg('hips', 'root', (0, 0.004, 0.950), (0, 0.004, 1.055))
    seg('spine', 'hips', (0, 0.004, 1.055), (0, 0.010, 1.235))
    seg('chest', 'spine', (0, 0.010, 1.235), (0, 0.004, 1.500))
    seg('neck', 'chest', (0, 0.004, 1.500), (0, -0.004, 1.605))
    seg('head', 'neck', (0, -0.004, 1.605), (0, -0.004, 1.780))
    for s, sfx in ((1, 'L'), (-1, 'R')):
        px, py, pz = SHOULDER_PIVOT
        seg('shoulder_' + sfx, 'chest', (px * s, py, pz), (0.160 * s, py, pz))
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


def station(st, w, grow=0.0):
    """Section (a, b, e, cu, cv) of a station list (w, a, b, e, cu, cv) at w, interpolated;
    grow is added to the half axes."""
    for i in range(len(st) - 1):
        if st[i][0] <= w <= st[i + 1][0]:
            t = (w - st[i][0]) / (st[i + 1][0] - st[i][0])
            v = [L.lerp(st[i][k], st[i + 1][k], t) for k in range(1, 6)]
            return v[0] + grow, v[1] + grow, v[2], v[3], v[4]
    raise ValueError(w)


def st_at(st, ws, grow=0.0):
    """Stations of st resampled at the positions ws (with grown half axes)."""
    return [(w,) + station(st, w, grow) for w in ws]


def se_y(st, z, x, back=False):
    """y of a Z-axis station surface at height z and x (front side unless back)."""
    a, b, e, cu, cv = station(st, z)
    k = max(0.0, 1.0 - abs((x - cu) / a) ** e)
    v = b * k ** (1.0 / e)
    return cv + v if back else cv - v


def ring_loft(rings, n, e, cy, **kw):
    """Closed ring (no caps) through superellipse loops (z0, a, b, tilt) around the Z axis;
    every point sits at z0 + tilt * v / b, v being its front-back offset, so a positive tilt
    makes the loop lower in front than at the back."""
    n = nseg(n)
    loops = []
    for z0, a, b, tilt in rings:
        loops.append([Vector((u, cy + v, z0 + tilt * v / b)) for u, v in se_ring(a, b, e, n)])
    return loft(loops, closed=True, **kw)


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


def stripe(surface, cutter_center, cutter_size, **kw):
    """Accent stripe: a slightly grown copy of a surface intersected with a box."""
    cut = box(cutter_center, cutter_size, group=None, mat=SUIT)
    boolean(surface, cut, op='INTERSECT')
    L.tag(surface, **kw)
    return surface


def deform(obj, fn):
    """Move every vertex of a part: co -> fn(co)."""
    me = obj.data
    for v in me.vertices:
        v.co = fn(v.co.copy())
    me.update()
    return obj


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


# --------------------------------------------------------------------------------------
# Helmet and neck (world space)
# --------------------------------------------------------------------------------------

HEAD_ST = [  # z, half width, half depth, exponent, cx, cy (the low rows form the jaw)
    (1.590, 0.040, 0.044, 2.2, 0.0, -0.044),
    (1.603, 0.055, 0.062, 2.3, 0.0, -0.032),
    (1.622, 0.068, 0.082, 2.4, 0.0, -0.015),
    (1.646, 0.079, 0.098, 2.5, 0.0, -0.002),
    (1.674, 0.086, 0.107, 2.6, 0.0, 0.003),
    (1.707, 0.089, 0.111, 2.6, 0.0, 0.004),
    (1.740, 0.089, 0.111, 2.6, 0.0, 0.004),
    (1.770, 0.085, 0.106, 2.5, 0.0, 0.006),
    (1.793, 0.075, 0.094, 2.4, 0.0, 0.008),
    (1.809, 0.059, 0.076, 2.3, 0.0, 0.010),
    (1.8175, 0.038, 0.050, 2.2, 0.0, 0.011),
    (1.8210, 0.014, 0.019, 2.1, 0.0, 0.011),
]
HEAD_TOP = 1.821         # overall height of the character
FACE_TOP = 1.753         # brow line of the faceplate


def build_head():
    g = 'head'
    loft_se(HEAD_ST, 34, axis='Z', mat=PLATE, group=g, bw=0.004, bs=2, ba=40.0)
    # one mirrored, featureless faceplate: a shell over the front of the helmet, 3.5 mm
    # proud of it, cut to a shield outline
    st = [s for s in HEAD_ST if s[0] <= 1.776]
    face = cshell(st, 34, math.pi + 0.28, 2 * math.pi - 0.28, 0.0055, axis='Z', grow=0.0035,
                  mat=VISOR, group=g)
    outline = fillet([(-0.080, 1.708), (-0.071, FACE_TOP), (0.071, FACE_TOP), (0.080, 1.708),
                      (0.062, 1.636), (0.026, 1.598), (-0.026, 1.598), (-0.062, 1.636)],
                     [0.012, 0.022, 0.022, 0.012, 0.03, 0.016, 0.016, 0.03], n=4)
    boolean(face, prism(outline, 0.24, axis='Y', at=-0.10, group=None, mat=SUIT),
            op='INTERSECT')
    L.tag(face, group=g, bw=0.0024, bs=2, ba=40.0)
    # violet line from the edge of the faceplate back along each side, sloping down
    band = loft_se(HEAD_ST, 34, axis='Z', grow=0.0014, group=g, mat=ACCENT)
    boolean(band, obox((0.0, 0.0, 1.724), (0.30, 0.144, 0.0056),
                       R=Matrix.Rotation(math.radians(-9.0), 3, 'X'), group=None, mat=SUIT),
            op='INTERSECT')
    L.tag(band, group=g, bw=0.0, bs=0)
    # small phase nodes over the ears: a charcoal disc with a light ring
    zc, yc = 1.700, 0.034
    a, b, e, cu, cv = station(HEAD_ST, zc)
    xs = a * max(0.0, 1.0 - abs((yc - cv) / b) ** e) ** (1.0 / e)
    for sx_ in (-1.0, 1.0):
        c = (xs * sx_, yc, zc)
        cyl(0.021, -0.005, 0.0035, 20, axis='X', c=c, sign=sx_, mat=SUIT, group=g,
            bw=0.0022, bs=1)
        tube(0.0145, 0.0092, 0.0035, 0.0052, 20, axis='X', c=c, sign=sx_, mat=LIGHT, group=g,
             bw=0.0, bs=0)


def build_neck():
    """Ribbed neck seal."""
    g = 'neck'
    cyl(0.047, 1.488, 1.628, 18, axis='Z', c=(0.0, 0.004, 0.0), mat=SUIT, group=g,
        bw=0.002, bs=1)
    for z in (1.531, 1.551, 1.571, 1.591):
        cyl(0.0525, z - 0.0062, z + 0.0062, 20, axis='Z', c=(0.0, 0.004, 0.0), mat=SUIT,
            group=g, bw=0.0024, bs=1)


# --------------------------------------------------------------------------------------
# Torso: chest with collar and the cape hinge, cape slats, waist, pelvis, satchel
# --------------------------------------------------------------------------------------

CHEST_ST = [  # z, a, b, e, cx, cy
    (1.228, 0.112, 0.083, 2.6, 0.0, 0.012),
    (1.280, 0.127, 0.090, 2.8, 0.0, 0.008),
    (1.340, 0.136, 0.096, 3.0, 0.0, 0.004),
    (1.395, 0.135, 0.098, 3.0, 0.0, 0.004),
    (1.440, 0.124, 0.095, 2.9, 0.0, 0.006),
    (1.472, 0.110, 0.086, 2.7, 0.0, 0.008),
    (1.495, 0.090, 0.072, 2.5, 0.0, 0.010),
    (1.512, 0.062, 0.056, 2.4, 0.0, 0.010),
]
PLATE_ST = [  # z, a, b, e (front plate over the core)
    (1.262, 0.112, 0.096, 2.8),
    (1.305, 0.130, 0.106, 3.0),
    (1.355, 0.140, 0.114, 3.0),
    (1.405, 0.139, 0.114, 3.0),
    (1.445, 0.127, 0.106, 2.9),
    (1.472, 0.108, 0.094, 2.7),
]
BACK_ST = [
    (1.300, 0.122, 0.100, 2.8),
    (1.355, 0.136, 0.108, 3.0),
    (1.405, 0.136, 0.108, 3.0),
    (1.445, 0.124, 0.102, 2.9),
    (1.472, 0.106, 0.092, 2.7),
]
COLLAR = [  # z0, a, b, tilt: outer wall up, inner wall down (low in front, high at the back,
    # flaring a little at the top)
    (1.480, 0.104, 0.086, 0.000),
    (1.528, 0.094, 0.080, 0.012),
    (1.566, 0.095, 0.081, 0.016),
    (1.570, 0.087, 0.074, 0.016),
    (1.532, 0.080, 0.068, 0.012),
    (1.494, 0.086, 0.073, 0.000),
]
COLLAR_CY = 0.010

# cape: six slats on a hinge bar that runs in a shallow arc across the upper back
CAPE_N = 6
CAPE_HINGE_Z = 1.430
CAPE_TOP_Y = 0.128          # hinge axis at the middle of the back
CAPE_R = 0.42               # plan-view radius of the hinge arc
CAPE_PITCH = 0.0455
CAPE_W = 0.040              # slat width
CAPE_T = 0.008              # slat thickness
CAPE_KNUCKLE = 0.030        # knuckle length along the bar
CAPE_LEN = (0.270, 0.300, 0.324, 0.324, 0.300, 0.270)
CAPE_DROP = 0.022           # the tip is this much lower on the spine side
CAPE_LEAN = 3.5             # rest angle of the plates away from the back (deg)
CAPE_BOW = 0.0028           # outward bow across a slat
CAPE_X_END = 0.142          # half length of the hinge bar
BAR_R = 0.0055


def cape_node(i):
    return 'cape_%d' % i


def cape_x(i):
    return (i - (CAPE_N - 1) * 0.5) * CAPE_PITCH


def cape_frame(i, x=None):
    """Hinge frame of slat i (or of any point x along the bar): origin on the bar axis, +X
    along the bar (the hinge), +Y out from the back, +Z up."""
    x = cape_x(i) if x is None else x
    phi = math.asin(x / CAPE_R)
    o = Vector((CAPE_R * math.sin(phi), CAPE_TOP_Y - CAPE_R + CAPE_R * math.cos(phi),
                CAPE_HINGE_Z))
    M = L.basis(Vector((math.cos(phi), -math.sin(phi), 0.0)),
                Vector((math.sin(phi), math.cos(phi), 0.0)), UP).to_4x4()
    M.translation = o
    return M


def _half_plate(st, t0, t1, grow=0.0, cy=0.004, n=26, **kw):
    rings = []
    n = nseg(n)
    for z, a, b, e in st:
        pts = se_ring(a + grow, b + grow, e, n, t0, t1)
        rings.append([Vector((u, cy + v, z)) for u, v in pts])
    return loft(rings, **kw)


def build_chest():
    g = 'chest'
    loft_se(CHEST_ST, 32, axis='Z', mat=SUIT, group=g, bw=0.004, bs=2, ba=40.0)
    _half_plate(PLATE_ST, math.pi + 0.20, 2 * math.pi - 0.20, mat=PLATE, group=g, bw=0.006,
                bs=2, ba=40.0)
    # the fold: one diagonal violet line across the chest plate
    fold = _half_plate(PLATE_ST, math.pi + 0.20, 2 * math.pi - 0.20, grow=0.0013, group=g,
                       mat=ACCENT)
    boolean(fold, obox((0.018, -0.12, 1.368), (0.0055, 0.10, 0.40),
                       R=Matrix.Rotation(math.radians(30.0), 3, 'Y'), group=None, mat=SUIT),
            op='INTERSECT')
    L.tag(fold, group=g, bw=0.0, bs=0)
    _half_plate(BACK_ST, 0.16, math.pi - 0.16, mat=PLATE, group=g, bw=0.006, bs=2, ba=40.0)
    # high collar: a closed ring, lower in front than at the back, open at the throat
    collar = ring_loft(COLLAR, 32, 2.5, COLLAR_CY, mat=PLATE, group=g, bw=0.004, bs=2,
                       ba=40.0)
    notch = fillet([(-0.040, 1.600), (0.040, 1.600), (0.011, 1.514), (-0.011, 1.514)],
                   [0.0, 0.0, 0.007, 0.007], n=3)
    boolean(collar, prism(notch, 0.12, axis='Y', at=-0.10, group=None, mat=SUIT))
    # cape hinge: the bar, three brackets in the gaps between the knuckles, end caps
    xs = [CAPE_X_END * (2.0 * i / 16 - 1.0) for i in range(17)]
    sweep([cape_frame(0, x).translation for x in xs], BAR_R, segs=nseg(10), cap=True,
          mat=STEEL, group=g, bw=0.0)
    for x in (-2.0 * CAPE_PITCH, 0.0, 2.0 * CAPE_PITCH):
        prof = fillet([(-0.036, -0.009), (0.0, -0.009), (0.0095, 0.0), (0.0, 0.009),
                       (-0.036, 0.009)], [0.002, 0.006, 0.008, 0.006, 0.002], n=3)
        xform(prism(prof, 0.005, axis='X', mat=SUIT, group=g, bw=0.0), cape_frame(0, x))
    for sgn in (-1.0, 1.0):
        xform(cyl(0.0095, -0.004, 0.004, 14, axis='X', mat=PLATE, group=g, bw=0.0015, bs=1),
              cape_frame(0, sgn * CAPE_X_END))


def build_cape_slat(i):
    """Slat i in its hinge frame: a knuckle around the bar and a plate hanging down -Z,
    leaning back a little and bowed outward; the tip is lower on the spine side."""
    g = cape_node(i)
    parts = []
    ln = CAPE_LEN[i]
    k = 1.0 if cape_x(i) < 0.0 else -1.0       # local +X points to the spine on the right
    w = CAPE_W * 0.5
    kn = CAPE_KNUCKLE * 0.5

    def zb(x):
        return -ln - CAPE_DROP * (0.5 + 0.5 * k * x / w)

    parts.append(tube(0.0115, BAR_R + 0.0017, -kn, kn, 16, axis='X', mat=PLATE, group=g,
                      bw=0.0012, bs=1))
    outline = fillet([(-kn, -0.0085), (kn, -0.0085), (kn, -0.020), (w, -0.031), (w, zb(w)),
                      (-w, zb(-w)), (-w, -0.031), (-kn, -0.020)],
                     [0.0025, 0.0025, 0.004, 0.004, 0.005, 0.005, 0.004, 0.004], n=3)
    plate = prism(outline, CAPE_T, axis='Y', mat=DEEP, group=g, bw=0.0024, bs=2, ba=40.0)
    parts.append(plate)
    # raised violet rib down the middle of the slat
    rib = obox((0.0, CAPE_T * 0.5 + 0.0008, -0.040 - (ln - 0.070) * 0.5),
               (0.0046, 0.0020, ln - 0.070), mat=ACCENT, group=g, bw=0.0, bs=0)
    parts.append(rib)

    def bow(co):
        f = L.smoothstep(-co.z / 0.06) * max(0.0, 1.0 - (co.x / w) ** 2)
        co.y += CAPE_BOW * f
        return co

    for o in (plate, rib):
        deform(o, bow)
        xform(o, rot('X', CAPE_LEAN))
    return parts


WAIST_ST = [
    (1.030, 0.100, 0.074, 2.6, 0.0, 0.006),
    (1.090, 0.104, 0.076, 2.6, 0.0, 0.006),
    (1.150, 0.103, 0.076, 2.6, 0.0, 0.007),
    (1.205, 0.108, 0.079, 2.6, 0.0, 0.008),
    (1.262, 0.112, 0.082, 2.6, 0.0, 0.010),
]


def build_waist():
    g = 'spine'
    loft_se(WAIST_ST, 28, axis='Z', mat=SUIT, group=g, bw=0.003, bs=2)
    # three segmented ab bands and a lumbar plate
    for z0, z1 in ((1.082, 1.114), (1.121, 1.153), (1.160, 1.192)):
        cshell(st_at(WAIST_ST, (z0, z1), 0.009), 16, math.pi + 0.55, 2 * math.pi - 0.55,
               0.012, axis='Z', mat=PLATE, group=g, bw=0.003, bs=1)
    cshell(st_at(WAIST_ST, (1.086, 1.140, 1.196), 0.009), 14, 0.55, math.pi - 0.55, 0.012,
           axis='Z', mat=PLATE, group=g, bw=0.003, bs=1)


PELVIS_ST = [
    (0.840, 0.062, 0.058, 2.4, 0.0, 0.006),
    (0.872, 0.118, 0.082, 2.7, 0.0, 0.006),
    (0.920, 0.146, 0.096, 3.0, 0.0, 0.006),
    (0.975, 0.146, 0.097, 3.0, 0.0, 0.006),
    (1.025, 0.132, 0.092, 2.9, 0.0, 0.006),
    (1.062, 0.118, 0.087, 2.7, 0.0, 0.006),
]
BELT = [(0.985, 0.153, 0.103, 0.0), (1.013, 0.150, 0.101, 0.0),
        (1.013, 0.138, 0.092, 0.0), (0.985, 0.141, 0.094, 0.0)]


def build_pelvis():
    g = 'hips'
    loft_se(PELVIS_ST, 30, axis='Z', mat=SUIT, group=g, bw=0.004, bs=2, ba=40.0)
    # deep violet courier belt (like the satchel and the cape) with a lavender buckle
    ring_loft(BELT, 32, 3.0, 0.006, mat=DEEP, group=g, bw=0.0022, bs=1)
    obox((0.0, se_y(PELVIS_ST, 0.999, 0.0) - 0.0105, 0.999), (0.044, 0.008, 0.030),
         mat=PLATE, group=g, bw=0.0024, bs=1)
    obox((0.0, se_y(PELVIS_ST, 0.999, 0.0) - 0.0148, 0.999), (0.026, 0.002, 0.008),
         mat=ACCENT, group=g, bw=0.0, bs=0)
    # plate over the sacrum, below the belt at the back
    cshell(st_at(PELVIS_ST, (0.925, 0.950, 0.978), 0.008), 14, 0.95, math.pi - 0.95, 0.012,
           axis='Z', mat=PLATE, group=g, bw=0.004, bs=1)
    # hip guard on the right side only (the satchel hangs on the left)
    st = st_at(PELVIS_ST, (0.905, 0.945, 0.978), 0.010)
    t0 = math.pi - 0.55
    cshell(st, 12, t0, t0 + 1.10, 0.012, axis='Z', mat=PLATE, group=g, bw=0.004, bs=1)
    band = cshell(st, 12, t0, t0 + 1.10, 0.004, axis='Z', grow=0.0016, mat=ACCENT, group=g)
    stripe(band, (0.0, 0.0, 0.928), (0.4, 0.3, 0.008), group=g, bw=0.0, bs=0)


SATCHEL = {}
SAT_T, SAT_L, SAT_H = 0.046, 0.176, 0.118      # bag thickness, length, height
SAT_AT = 0.68                                    # angle on the pelvis section (rad)
SAT_Z = 0.970
SAT_GAP = 0.011


def satchel_frame():
    """Frame of the bag: +X out from the pelvis, +Y along it (toward the back), +Z up."""
    a, b, e, cu, cv = station(PELVIS_ST, SAT_Z)
    p0 = Vector(se(a, b, e, SAT_AT)) + Vector((cu, cv))
    p1 = Vector(se(a, b, e, SAT_AT + 1e-3)) + Vector((cu, cv))
    d = (p1 - p0).normalized()
    n = Vector((d.y, -d.x))
    X = Vector((n.x, n.y, 0.0))
    M = L.basis(X, Vector((d.x, d.y, 0.0)), UP).to_4x4()
    M.translation = Vector((p0.x, p0.y, SAT_Z)) + X * (SAT_GAP + SAT_T * 0.5)
    return M


def build_satchel():
    """Courier satchel on the left hip (its own node under the hips bone)."""
    g = 'satchel'
    M = satchel_frame()
    T, Lg, H = SAT_T, SAT_L, SAT_H
    parts = [prism(rrect(0.0, 0.0, T, Lg, 0.014, n=4), H, axis='Z', mat=DEEP, group=g,
                   bw=0.006, bs=2)]
    flap = fillet([(-T * 0.5 - 0.003, H * 0.5 - 0.004), (-T * 0.5 - 0.003, H * 0.5 + 0.005),
                   (T * 0.5 + 0.005, H * 0.5 + 0.005), (T * 0.5 + 0.005, -H * 0.12),
                   (T * 0.5 - 0.001, -H * 0.12), (T * 0.5 - 0.001, H * 0.5 - 0.004)],
                  [0.0, 0.003, 0.012, 0.003, 0.0, 0.008], n=3)
    parts.append(prism(flap, Lg + 0.008, axis='Y', mat=PLATE, group=g, bw=0.003, bs=2))
    parts.append(box((T * 0.5 + 0.008, 0.0, -H * 0.10), (0.006, 0.030, 0.020), mat=ACCENT,
                     group=g, bw=0.0022, bs=1))
    for y in (-Lg * 0.3, Lg * 0.3):
        parts.append(box((-T * 0.5 - 0.006, y, H * 0.5 - 0.008), (0.008, 0.020, 0.050),
                         mat=SUIT, group=g, bw=0.0022, bs=1))
    for o in parts:
        xform(o, M)
    SATCHEL.update(M=M, spot=M @ Vector((T * 0.5 + 0.005, 0.0, H * 0.24)),
                   n=M.to_3x3().col[0].copy())
    return parts


# --------------------------------------------------------------------------------------
# Shoulders (world space; built right, left mirrored)
# --------------------------------------------------------------------------------------

def build_shoulder(side):
    """A short axle along the shoulder line from inside the chest to the arm ball, with a
    lavender bearing ring where it comes out; it rises and falls with the shoulder."""
    g = 'shoulder_' + ('L' if side > 0 else 'R')
    a = Vector((-0.078, 0.013, 1.461))
    b = Vector((-0.127, 0.015, 1.455))
    d = b - a
    M = Matrix.Translation(a) @ aim_y(d)
    parts = [xform(cyl(0.034, 0.0, d.length, 18, axis='Y', mat=SUIT, group=g, bw=0.003,
                       bs=1), M),
             xform(tube(0.037, 0.028, d.length * 0.84, d.length * 0.97, 18, axis='Y',
                        mat=PLATE, group=g, bw=0.0022, bs=1), M)]
    if side > 0:
        for o in parts:
            L.mirrored(o)
    return parts


# --------------------------------------------------------------------------------------
# Arms (segment frames: +Y along the bone, +Z front, +X lateral for the right arm)
# --------------------------------------------------------------------------------------

UA_CORE = [(0.028, 0.034, 0.035, 2.4, 0.0, 0.0), (0.090, 0.039, 0.041, 2.5, 0.0, 0.0),
           (0.170, 0.041, 0.042, 2.5, 0.0, 0.0), (0.255, 0.036, 0.038, 2.5, 0.0, 0.0),
           (0.287, 0.032, 0.034, 2.4, 0.0, 0.0)]
PAULDRON = [  # s, a (lateral), b (front-back), e, cx, cz: a dome over the side of the shoulder
    (-0.030, 0.020, 0.030, 2.4, 0.036, 0.0),
    (-0.018, 0.036, 0.046, 2.5, 0.022, 0.0),
    (0.000, 0.048, 0.056, 2.6, 0.012, 0.0),
    (0.030, 0.056, 0.061, 2.7, 0.006, 0.0),
    (0.065, 0.058, 0.061, 2.8, 0.004, 0.002),
    (0.100, 0.055, 0.058, 2.8, 0.002, 0.002),
    (0.118, 0.051, 0.054, 2.7, 0.0, 0.002),
]


def build_upperarm(g, right):
    parts = []
    parts.append(sphere((0, 0, 0), 0.046, segs=16, rings=8, axis='Y', mat=SUIT, group=g))
    parts.append(loft_se(UA_CORE, 18, axis='Y', mat=SUIT, group=g, bw=0.003, bs=2))
    parts.append(cshell(PAULDRON, 18, -1.95, 1.95, 0.010, axis='Y', mat=PLATE, group=g,
                        bw=0.004, bs=2, ba=40.0))
    trim = cshell(PAULDRON, 18, -1.95, 1.95, 0.004, axis='Y', grow=0.0014, mat=ACCENT,
                  group=g)
    stripe(trim, (0.0, 0.104, 0.0), (0.2, 0.009, 0.2), group=g, bw=0.0, bs=0)
    parts.append(trim)
    parts.append(cyl(0.033, -0.024, 0.024, 20, axis='X', c=(0.0, UPPER_ARM, 0.0), mat=SUIT,
                     group=g, bw=0.003, bs=2))
    cop = [(UPPER_ARM - 0.045, 0.040, 0.041, 2.6, 0.0, -0.002),
           (UPPER_ARM - 0.012, 0.042, 0.044, 2.6, 0.0, -0.004),
           (UPPER_ARM + 0.014, 0.036, 0.040, 2.4, 0.0, -0.004)]
    parts.append(cshell(cop, 14, math.pi + 0.60, 2 * math.pi - 0.60, 0.008, axis='Y',
                        mat=PLATE, group=g, bw=0.003, bs=1))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


VAMBRACE = [(0.040, 0.038, 0.040, 2.8, 0.0, 0.003), (0.085, 0.042, 0.045, 2.9, 0.0, 0.004),
            (0.140, 0.040, 0.043, 2.9, 0.0, 0.003), (0.190, 0.036, 0.038, 2.8, 0.0, 0.002),
            (0.238, 0.031, 0.033, 2.6, 0.0, 0.0), (0.252, 0.029, 0.031, 2.5, 0.0, 0.0)]
EMITTERS = [(0.112, 0.148, 0.054), (0.188, 0.208, 0.047)]   # s0, s1, outer radius


def emitter(g, s0, s1, r):
    """Phase emitter ring: a grooved charcoal ring with a violet light band in the groove."""
    rim, d = 0.0045, 0.0028
    prof = [(r - 0.015, s0), (r - 0.002, s0), (r, s0 + 0.002), (r, s0 + rim),
            (r - d, s0 + rim + 0.0015), (r - d, s1 - rim - 0.0015), (r, s1 - rim),
            (r, s1 - 0.002), (r - 0.002, s1), (r - 0.015, s1)]
    return [revolve(prof, 28, axis='Y', closed=True, mat=SUIT, group=g, bw=0.0, ba=50.0),
            tube(r - d + 0.0014, r - d - 0.003, s0 + rim + 0.0008, s1 - rim - 0.0008, 28,
                 axis='Y', mat=LIGHT, group=g, bw=0.0, bs=0)]


def build_forearm(g, right):
    parts = []
    for sx_ in (-1.0, 1.0):
        prof = fillet([(-0.028, -0.024), (0.068, -0.032), (0.068, 0.032), (-0.028, 0.024)],
                      [0.024, 0.010, 0.010, 0.024], n=4)
        parts.append(prism(prof, 0.008, axis='X', at=0.030 * sx_, mat=SUIT, group=g,
                           bw=0.002, bs=1))
    parts.append(cyl(0.0095, -0.037, 0.037, 12, axis='X', mat=STEEL, group=g, bw=0.0015,
                     bs=1))
    parts.append(loft_se(VAMBRACE, 20, axis='Y', mat=PLATE, group=g, bw=0.004, bs=2, ba=40.0))
    # charcoal panel on the palm side
    parts.append(cshell([(0.060, 0.042, 0.045, 2.9, 0.0, 0.004), (0.235, 0.032, 0.034, 2.6, 0.0, 0.0)],
                        10, math.pi - 0.75, math.pi + 0.75, 0.008, axis='Y', grow=0.002,
                        mat=SUIT, group=g, bw=0.003, bs=1))
    for s0, s1, r in EMITTERS:
        parts += emitter(g, s0, s1, r)
    parts.append(tube(0.033, 0.018, 0.250, 0.268, 22, axis='Y', mat=SUIT, group=g, bw=0.003,
                      bs=1))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


# --------------------------------------------------------------------------------------
# Hands (frame: +Y toward the fingers, +X back of the hand, +Z thumb side, palm faces -X;
# built as a right hand, the left one is mirrored)
# --------------------------------------------------------------------------------------

PALM_T = 0.030          # palm thickness
PALM_X = -0.004         # palm box center (its grip side at x = -0.019)
MCP_Y = 0.094           # knuckle line
FINGERS = [  # name, z, phalanx lengths, width
    ('index', 0.0255, (0.038, 0.024, 0.020), 0.0150),
    ('middle', 0.0085, (0.041, 0.026, 0.021), 0.0155),
    ('ring', -0.0085, (0.039, 0.024, 0.020), 0.0150),
    ('pinky', -0.0250, (0.031, 0.019, 0.017), 0.0135),
]
FINGER_T = 0.0150       # finger thickness (dorsal - palmar)
THUMB_LEN = (0.032, 0.024, 0.020)
THUMB_BASE = (-0.010, 0.027, 0.033)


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
                          bw=min(0.0042, t * 0.3) if last else 0.003, bs=2 if Q.fp else 1))
        if i == 0 and first_shell and Q.fp:
            parts.append(obox(c + x * (t * 0.5 + 0.0008), (0.0032, ln * 0.70, w * 0.82), R=R,
                              mat=PLATE, group=g, bw=0.0012, bs=1))
        if i > 0 and Q.fp:
            pin = cyl(t * 0.44, -w * 0.53, w * 0.53, 10, axis='Z', mat=SUIT, group=g, bw=0.0)
            xform(pin, Matrix.Translation(a) @ R.to_4x4())
            parts.append(pin)
    return parts


def build_hand(g, pose):
    """pose: {'fingers': name -> 4 joint points, 'thumb': 4 joint points} (right hand)."""
    parts = []
    parts.append(sphere((0, 0, 0), 0.024, segs=16, rings=8, axis='Y', mat=SUIT, group=g))
    parts.append(box((PALM_X, 0.056, -0.001), (PALM_T, 0.078, 0.068), mat=SUIT, group=g,
                     bw=0.007, bs=2))
    back = PALM_X + PALM_T * 0.5
    prof = fillet([(0.020, -0.031), (0.090, -0.035), (0.092, 0.033), (0.022, 0.029)],
                  [0.01, 0.008, 0.008, 0.01], n=3)
    parts.append(prism(prof, 0.008, axis='X', at=back + 0.003, mat=PLATE, group=g, bw=0.003,
                       bs=2))
    parts.append(box((back + 0.0075, 0.042, 0.0), (0.003, 0.011, 0.044), mat=ACCENT, group=g,
                     bw=0.001, bs=1))
    parts.append(cyl(0.0095, -0.035, 0.033, 12, axis='Z', c=(0.0, MCP_Y, 0.0), mat=SUIT,
                     group=g, bw=0.0015, bs=1))
    for name, z, lengths, width in FINGERS:
        parts += phalanges(g, pose['fingers'][name], width)
    th = pose['thumb']
    parts.append(sphere(tuple(th[0]), 0.0125, segs=12, rings=6, mat=SUIT, group=g))
    parts += phalanges(g, th, 0.0165, thick=0.016)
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
    base = Vector(THUMB_BASE)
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

SEAM = 0.045            # half angle (rad) of the light seam down the outer leg
THIGH_CORE = [(0.030, 0.052, 0.054, 2.4, 0.004, 0.0), (0.085, 0.064, 0.068, 2.6, 0.006, 0.004),
              (0.180, 0.062, 0.066, 2.6, 0.005, 0.004), (0.295, 0.054, 0.058, 2.6, 0.003, 0.002),
              (0.385, 0.046, 0.049, 2.5, 0.0, 0.0), (0.412, 0.043, 0.046, 2.4, 0.0, 0.0)]
THIGH_PLATE = [(0.100, 0.070, 0.075, 2.8, 0.006, 0.006), (0.180, 0.070, 0.074, 2.8, 0.005, 0.006),
               (0.290, 0.062, 0.066, 2.8, 0.003, 0.004), (0.360, 0.054, 0.058, 2.7, 0.001, 0.002)]
SHIN_PLATE = [(0.095, 0.050, 0.056, 3.0, 0.0, 0.006), (0.200, 0.050, 0.055, 3.0, 0.0, 0.004),
              (0.320, 0.043, 0.047, 2.8, 0.0, 0.002), (0.348, 0.041, 0.045, 2.8, 0.0, 0.002)]


def build_thigh(g, right):
    parts = []
    parts.append(sphere((0, 0, 0), 0.054, segs=16, rings=8, axis='Y', mat=SUIT, group=g))
    parts.append(loft_se(THIGH_CORE, 20, axis='Y', mat=SUIT, group=g, bw=0.003, bs=2))
    parts.append(cshell(THIGH_PLATE, 16, SEAM + 0.03, math.pi / 2 + 0.85, 0.012, axis='Y',
                        mat=PLATE, group=g, bw=0.004, bs=2))
    parts.append(cshell(THIGH_PLATE, 10, -0.80, -SEAM - 0.03, 0.012, axis='Y', mat=PLATE,
                        group=g, bw=0.004, bs=2))
    parts.append(cshell(THIGH_PLATE, 4, -SEAM, SEAM, 0.006, axis='Y', grow=-0.004, mat=LIGHT,
                        group=g, bw=0.0, bs=0))
    parts.append(cyl(0.042, -0.030, 0.030, 20, axis='X', c=(0.0, THIGH, 0.0), mat=SUIT,
                     group=g, bw=0.003, bs=2))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


def build_shin(g, right):
    parts = []
    for sx_ in (-1.0, 1.0):
        prof = fillet([(-0.036, -0.036), (0.095, -0.042), (0.095, 0.042), (-0.036, 0.036)],
                      [0.028, 0.012, 0.012, 0.028], n=4)
        parts.append(prism(prof, 0.010, axis='X', at=0.037 * sx_, mat=SUIT, group=g,
                           bw=0.003, bs=1))
    parts.append(cyl(0.013, -0.046, 0.046, 12, axis='X', mat=STEEL, group=g, bw=0.0015, bs=1))
    cap = [(-0.048, 0.036, 0.036, 2.6, 0.0, 0.018), (-0.018, 0.046, 0.048, 2.8, 0.0, 0.020),
           (0.036, 0.050, 0.055, 3.0, 0.0, 0.015), (0.086, 0.048, 0.054, 3.0, 0.0, 0.010)]
    parts.append(cshell(cap, 12, 0.45, math.pi - 0.45, 0.012, axis='Y', mat=PLATE, group=g,
                        bw=0.004, bs=1))
    parts.append(loft_se([(0.040, 0.042, 0.046, 2.6, 0.0, -0.006), (0.160, 0.045, 0.051, 2.6, 0.0, -0.012),
                          (0.330, 0.035, 0.040, 2.6, 0.0, -0.004), (0.398, 0.031, 0.035, 2.6, 0.0, 0.0)],
                         18, axis='Y', mat=SUIT, group=g, bw=0.003, bs=2))
    parts.append(cshell(SHIN_PLATE, 14, SEAM + 0.03, math.pi - 0.30, 0.012, axis='Y',
                        mat=PLATE, group=g, bw=0.004, bs=1))
    parts.append(cshell(SHIN_PLATE, 10, -0.95, -SEAM - 0.03, 0.011, axis='Y', mat=PLATE,
                        group=g, bw=0.004, bs=1))
    parts.append(cshell(SHIN_PLATE, 4, -SEAM, SEAM, 0.006, axis='Y', grow=-0.004, mat=LIGHT,
                        group=g, bw=0.0, bs=0))
    # lavender cuff at the top of the boot, and the ankle ball
    parts.append(loft_se([(0.356, 0.041, 0.045, 2.6, 0.0, 0.0), (0.382, 0.039, 0.043, 2.6, 0.0, 0.0)],
                         20, axis='Y', mat=PLATE, group=g, bw=0.0024, bs=1))
    parts.append(sphere((0.0, SHIN, 0.0), 0.033, segs=14, rings=7, axis='Y', mat=SUIT,
                        group=g))
    if not right:
        for o in parts:
            L.mirrored(o)
    return parts


FOOT_HEEL = 0.068        # sole reaches this far behind the ankle
FOOT_TOE = 0.190         # and this far in front of it
FOOT_HEEL_R = 0.022      # radius of the rounded back edge of the sole
FOOT_TOE_R = 0.030       # radius of the rounded front edge of the sole


def build_foot(g, A_):
    """Right boot in world space around the ankle A_ (the left one is mirrored after)."""
    parts = []
    ax, ay, az = A_
    hy, ty = ay + FOOT_HEEL, ay - FOOT_TOE
    top = fillet([(ax - 0.037, hy), (ax + 0.035, hy), (ax + 0.046, ay - 0.080),
                  (ax + 0.040, ty + 0.012), (ax - 0.007, ty), (ax - 0.047, ty + 0.020),
                  (ax - 0.049, ay - 0.080)], [0.022, 0.022, 0.04, 0.03, 0.03, 0.03, 0.04], n=3)
    sole = prism(top, 0.040, axis='Z', at=0.012, mat=SUIT, group=g, bw=0.0)
    side = fillet([(hy, 0.0), (ty, 0.0), (ty, 0.060), (hy, 0.060)],
                  [FOOT_HEEL_R, FOOT_TOE_R, 0.0, 0.0], n=6)
    boolean(sole, prism(side, 0.2, axis='X', at=ax, group=None, mat=SUIT), op='INTERSECT')
    L.tag(sole, group=g, bw=0.003, bs=1, ba=35.0)
    parts.append(sole)
    up = fillet([(hy - 0.004, 0.020), (ty + 0.010, 0.020), (ty + 0.006, 0.036),
                 (ty + 0.040, 0.060), (ay - 0.062, 0.082), (ay - 0.026, 0.110),
                 (ay + 0.048, 0.114), (hy - 0.004, 0.070)],
                [0.0, 0.0, 0.012, 0.02, 0.03, 0.01, 0.012, 0.02], n=3)
    taper_pts = fillet([(ax - 0.052, hy + 0.01), (ax + 0.049, hy + 0.01), (ax + 0.049, ay - 0.095),
                        (ax + 0.035, ty - 0.01), (ax - 0.027, ty - 0.01), (ax - 0.052, ay - 0.095)],
                       [0.02, 0.02, 0.05, 0.03, 0.03, 0.05], n=3)
    upper = prism(up, 0.080, axis='X', at=ax - 0.002, mat=SUIT, group=g, bw=0.006, bs=2)
    boolean(upper, prism(taper_pts, 0.3, axis='Z', at=0.1, group=None, mat=SUIT),
            op='INTERSECT')
    L.tag(upper, group=g, bw=0.0, ba=40.0)
    parts.append(upper)
    # lavender toe cap and heel counter: a grown copy of the upper, cut front and back
    for lo, hi, zmax in ((ty - 0.05, ay - 0.088, 0.30), (ay + 0.030, hy + 0.05, 0.062)):
        shell = prism(offset_poly(up, 0.0022), 0.0844, axis='X', at=ax - 0.002, mat=PLATE,
                      group=g)
        boolean(shell, prism(offset_poly(taper_pts, 0.0022), 0.3, axis='Z', at=0.1,
                             group=None, mat=SUIT), op='INTERSECT')
        boolean(shell, box((ax, (lo + hi) * 0.5, zmax * 0.5 + 0.01), (0.2, hi - lo, zmax),
                           group=None, mat=SUIT), op='INTERSECT')
        L.tag(shell, group=g, bw=0.0, ba=40.0)
        parts.append(shell)
    for sx_ in (-1.0, 1.0):
        yoke = fillet([(ay - 0.036, 0.048), (ay + 0.040, 0.048), (ay + 0.036, az + 0.018),
                       (ay - 0.010, az + 0.031), (ay - 0.036, az + 0.010)],
                      [0.01, 0.01, 0.02, 0.02, 0.01], n=3)
        parts.append(prism(yoke, 0.010, axis='X', at=ax + 0.040 * sx_, mat=SUIT, group=g,
                           bw=0.0024, bs=1))
    parts.append(cyl(0.012, -0.048, 0.048, 12, axis='X', c=(ax, ay, az), mat=STEEL, group=g,
                     bw=0.0015, bs=1))
    parts.append(box((ax, hy - 0.004, 0.050), (0.024, 0.012, 0.022), mat=ACCENT, group=g,
                     bw=0.0022, bs=1))
    return parts


# --------------------------------------------------------------------------------------
# Third-person assembly
# --------------------------------------------------------------------------------------

class TP:
    arm = None
    rig = None
    meshes = {}
    capes = []
    frames = {}
    stats = {}


MESH_BONE = {'satchel': 'hips'}
MESH_BONE.update({cape_node(i): 'chest' for i in range(CAPE_N)})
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
        rows.append((n, o['group'], mat, int(o.get('bs', 0)), len(o.data.polygons), tuple(round(v, 3) for v in c)))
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
    build_satchel()
    for i in range(CAPE_N):
        L.place(build_cape_slat(i), cape_frame(i))
    for side in (-1, 1):
        build_shoulder(side)
    tp_hand = hand_pose_wrap(TP_GRIP['center'], TP_GRIP['ax'], TP_GRIP['ay'], thumb='wrap')
    for side, sfx in ((-1, 'R'), (1, 'L')):
        right = side < 0
        L.place(build_upperarm('upperarm_' + sfx, right), frames['upperarm_' + sfx])
        L.place(build_forearm('forearm_' + sfx, right), frames['forearm_' + sfx])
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
    gframes['satchel'] = SATCHEL['M']
    for i in range(CAPE_N):
        gframes[cape_node(i)] = cape_frame(i)
    stats = {}
    made = L.bake_groups(ID + '_', gframes, stats=stats)
    purge_orphans()
    L.apply_pose(arm, rig.pose())
    for g, obj in made.items():
        L.parent_to_bone(obj, arm, MESH_BONE.get(g, g), gframes[g])
    capes = [made[cape_node(i)] for i in range(CAPE_N)]
    for o in capes:                       # animated nodes: they swing about their local X
        o.rotation_mode = 'QUATERNION'
        o['rest_q'] = list(o.rotation_quaternion)
    TP.arm, TP.rig, TP.meshes, TP.capes = arm, rig, made, capes
    TP_MESH_NAMES.clear()
    TP_MESH_NAMES.update({g: o.name for g, o in made.items()})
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

WALK_SPEED = 1.6        # m/s, the ground speeds every legend's clips are made for
RUN_SPEED = 7.6
CROUCH_SPEED = 2.03
CRAWL_SPEED = 1.12
# the hands meet the zipline at the same point as TETHER's: 1.944 m above the feet, 0.406 m
# ahead of the hull center and 0.152 m to the left of it (the hull hangs back and to the
# right of the line)
ZIP_GRIP = Vector((0.152, -0.406, 1.944))
LEG_REACH = (THIGH + SHIN) * 0.985      # knees never lock fully straight

CLIPS = [  # name, duration (s), loops: TETHER's list, with `ability` for grapple_fire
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
    knee_front = 0.05
    sat_spot = Vector()     # middle of the satchel flap (hips bone frame)
    sat_n = Vector()        # outward normal of the flap (hips bone frame)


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
        A.heel[s] = Vector((a.x, a.y + FOOT_HEEL - FOOT_HEEL_R, FOOT_HEEL_R))
        A.toe[s] = Vector((a.x, a.y - FOOT_TOE + FOOT_TOE_R, FOOT_TOE_R))
    A.fist = max(v.co.y for v in TP.meshes['hand_R'].data.vertices)
    # how far the knee cap stands in front of the knee hinge (shin frame: +Z is the front)
    A.knee_front = max(v.co.z for v in TP.meshes['shin_R'].data.vertices if v.co.y < 0.12)
    Hi = rig.rest['hips'].inverted()
    A.sat_spot = Hi @ SATCHEL['spot']
    A.sat_n = (Hi.to_3x3() @ SATCHEL['n']).normalized()


def Rw(yaw=0.0, pitch=0.0, roll=0.0):
    """World-axis rotation in degrees: yaw about +Z turns the character to its left, pitch
    about +X leans it forward, roll about +Y leans it to its left."""
    return (Matrix.Rotation(math.radians(yaw), 3, 'Z') @
            Matrix.Rotation(math.radians(pitch), 3, 'X') @
            Matrix.Rotation(math.radians(roll), 3, 'Y'))


def new_pose():
    p = TP.rig.pose()
    for i in range(CAPE_N):          # keyed in every clip, so no clip leaves the cape swung
        p.extra[cape_node(i)] = Quaternion()
    return p


def extras():
    return {cape_node(i): o for i, o in enumerate(TP.capes)}


CAPE_LAG = 0.04     # s: the outer slats follow the middle of the cape this much later


def cape_k(i):
    """0.2 for the middle pair of slats, 0.6 for the next pair, 1 for the outer pair."""
    h = (CAPE_N - 1) * 0.5
    return abs(i - h) / h


def cape_set(p, angles):
    """Swing angle (deg) of every slat about its hinge; positive swings it out from the
    back. Never negative: the slats rest against the back at their lean."""
    for i, a in enumerate(angles):
        p.extra[cape_node(i)] = L.q_axis((1.0, 0.0, 0.0), max(0.0, a))


def cape(p, fn, t, fan=0.0, lag=CAPE_LAG):
    """fn(t): angle of the middle of the cape; the outer slats follow it `lag` s later and
    open `fan` degrees wider."""
    cape_set(p, [fn(t - lag * cape_k(i)) + fan * cape_k(i) for i in range(CAPE_N)])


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


def shrug(p, side, deg, fwd=0.0):
    """Raise (deg > 0) or drop a shoulder; fwd > 0 brings it forward (protraction)."""
    p.rot('shoulder_' + sx(side), L.q_axis((0.0, 0.0, 1.0), deg * side) @
          L.q_axis((1.0, 0.0, 0.0), fwd))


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
    """Relaxed arms hanging from wherever the shoulders are, breathing with the chest."""
    b = wave(t, T, 1, 0.1)
    for s in (-1, 1):
        S = p.unposed('upperarm_' + sx(s)).translation
        w = S + Vector((0.126 * s, -0.041, -0.522 + 0.006 * b))
        arm_ik(p, s, w, Vector((0.55 * s, 1.0, -0.15)), hand=(8.0, 2.0, 0.0))
        shrug(p, s, 1.0 * b * k)


def clip_idle():
    """Contrapposto: the weight on the right leg, the left foot forward and turned out, the
    hips tilted and the shoulders countering them, a slow look around."""
    T = 2.0

    def pose(t):
        p = new_pose()
        sway = wave(t, T)
        br = wave(t, T, 1, 0.15)
        torso(p, off=(-0.022 + 0.005 * sway, 0.004, -0.024 + 0.003 * wave(t, T, 2, 0.25)),
              hips=(-4.0 + 1.0 * sway, 1.5, 4.0 + 0.8 * sway),
              spine=(2.0, 0.5 + 0.5 * br, -2.5 - 0.5 * sway),
              chest=(2.0, -0.8 + 1.0 * br, -2.5 - 0.4 * sway),
              head=(-4.0 + 4.0 * wave(t, T, 1, 0.3), -1.0 + 1.5 * wave(t, T, 1, 0.55),
                    -3.0 + 1.0 * sway))
        aR, RfR = planted(-1, 0.0, 8.0, at=A.ankle[-1] + Vector((-0.010, 0.010, 0.0)))
        aL, RfL = planted(1, 0.0, 14.0, at=A.ankle[1] + Vector((0.040, -0.070, 0.0)))
        leg_ik(p, -1, aR, RfR)
        leg_ik(p, 1, aL, RfL, pole=Vector((0.35, -1.0, 0.0)))
        idle_arms(p, t, T)
        cape(p, lambda u: 1.2 + 0.8 * wave(u, T, 1, 0.2), t)
        return p
    return pose


def clip_walk():
    T, v, duty = 1.0, WALK_SPEED, 0.60
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.440, x=0.090 * s, strike=14.0, push=30.0,
                            flat_at=0.16, heel_at=0.50, toe_out=5.0,
                            swing=[(0.28, 0.165, 0.198, -14.0), (0.60, -0.175, 0.178, 4.0),
                                   (0.86, -0.415, 0.120, 14.0)], offset=off)

    def tor(ph):
        c = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.30))
        return dict(off=(-0.020 * r, 0.0),
                    hips=(5.0 * c, 3.0, 3.0 * r),
                    spine=(-3.5 * c, 1.0, -1.8 * r),
                    chest=(-4.5 * c, 0.0 + 1.0 * math.cos(4 * math.pi * (ph - 0.1)), -1.2 * r),
                    head=(0.0, 1.0, 0.0))

    def arms(p, ph):
        for s in (-1, 1):
            sw = -math.cos(2 * math.pi * ((ph if s < 0 else ph - 0.5) - 0.05))
            back = max(0.0, -sw)          # out a little on the back swing, past the satchel
            arm_fk(p, s, flex=2.0 + 18.0 * sw, abd=19.0 + 7.0 * back, twist=24.0 - 6.0 * back,
                   elbow=22.0 + 14.0 * max(0.0, sw), wrist=(6.0, 3.0, 0.0))
            shrug(p, s, 1.2 * sw)

    def capes(p, ph):
        cape(p, lambda u: 4.0 + 2.0 * wave(u, T, 2, 0.1), ph * T, fan=1.0)

    return gait(T, feet, tor, arms, lambda ph: -0.016, extra_fn=capes, name='walk')


def clip_run():
    T, v, duty = 0.62, RUN_SPEED, 0.17
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.26, x=0.066 * s, strike=6.0, push=46.0,
                            flat_at=0.22, heel_at=0.40, toe_out=3.0,
                            swing=[(0.14, 0.38, 0.31, -55.0), (0.32, 0.21, 0.52, -60.0),
                                   (0.55, -0.11, 0.49, -24.0), (0.76, -0.35, 0.31, 0.0),
                                   (0.92, -0.31, 0.15, 6.0)],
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
            arm_fk(p, s, flex=2.0 + 44.0 * sw, abd=18.0 + 10.0 * back, twist=20.0 - 8.0 * back,
                   elbow=86.0 + 10.0 * sw, wrist=(8.0, 4.0, 0.0))
            shrug(p, s, 2.5 * sw)

    def capes(p, ph):
        # streams out behind, bouncing with each step and fluttering
        cape(p, lambda u: 26.0 + 6.0 * wave(u, T, 2, 0.15) + 2.0 * wave(u, T, 5, 0.4),
             ph * T, fan=4.0)

    return gait(T, feet, tor, arms,
                lambda ph: -0.058 + 0.023 * math.cos(4 * math.pi * (ph - 0.335)),
                extra_fn=capes, name='run')


# crouch: pelvis drop and lean shared by crouch_idle and crouch_walk
CROUCH = dict(dz=-0.45, hp=28.0, sp=5.0, cp=8.0, ep=21.0)


def crouch_arms(p, sw=0.0, br=0.0):
    """Ready pose: both forearms up in front, the right hand leading."""
    arm_fk(p, -1, flex=30.0 + 9.0 * sw, abd=23.0, twist=34.0, elbow=80.0 + 5.0 * sw + 2.0 * br,
           wrist=(4.0, 0.0, 0.0))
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
              head=(-3.0 + 5.0 * wave(t, T, 1, 0.6), c['ep'] + 1.5 * wave(t, T, 1, 0.8), 0.0))
        aL, RfL = planted(1, 0.0, 12.0, at=(0.150, -0.16, A.ankle[1].z))
        aR, RfR = planted(-1, -32.0, 6.0, at=(-0.142, 0.16, A.ankle[-1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.40, -1.0, 0.0)))
        leg_ik(p, -1, aR, RfR, pole=Vector((-0.30, -1.0, -0.35)))
        crouch_arms(p, 0.0, br)
        cape(p, lambda u: 1.0 + 0.5 * wave(u, T, 1, 0.2), t)
        return p
    return pose


def clip_crouch_walk():
    # quick short steps: a long stride this low would drop the trailing knee to the floor
    T, v, duty = 0.6, CROUCH_SPEED, 0.52
    c = CROUCH
    feet = {}
    for s, off in ((-1, 0.0), (1, 0.5)):
        feet[s] = FootCycle(s, T, v, duty, f_td=-0.29, x=0.133 * s, strike=10.0, push=24.0,
                            flat_at=0.15, heel_at=0.55, toe_out=8.0,
                            swing=[(0.28, 0.21, 0.152, -12.0), (0.58, -0.04, 0.180, 0.0),
                                   (0.85, -0.24, 0.124, 8.0)], offset=off, tan=(1.0, 0.5),
                            lift=0.028, lift_end=0.25)

    def tor(ph):
        cc = math.cos(2 * math.pi * ph)
        r = math.cos(2 * math.pi * (ph - 0.3))
        return dict(off=(-0.020 * r, 0.03),
                    hips=(5.0 * cc, c['hp'] - 2.0, 2.5 * r),
                    spine=(-3.5 * cc, c['sp'], -1.5 * r),
                    chest=(-3.0 * cc, c['cp'] + 4.0, -1.0 * r),
                    head=(0.0, c['ep'], 0.0))

    def arms(p, ph):
        crouch_arms(p, -math.cos(2 * math.pi * (ph - 0.05)))

    def capes(p, ph):
        cape(p, lambda u: 3.0 + 1.5 * wave(u, T, 2, 0.2), ph * T, fan=1.0)

    return gait(T, feet, tor, arms,
                lambda ph: c['dz'] + 0.02 + 0.012 * math.cos(4 * math.pi * (ph - 0.3)),
                pole=lambda s, ph: Vector((0.35 * s, -1.0, 0.0)), extra_fn=capes,
                name='crouch_walk')


# ----- parametric bodies (FK limbs, or planted feet) for the one-shot and airborne clips ----

BASE = dict(
    px=0.0, py=0.0, pz=-0.016,                 # pelvis offset (m)
    hy=0.0, hp=2.0, hr=0.0,                    # hips yaw, pitch, roll (deg, world axes)
    sy=0.0, sp=0.5, sr=0.0,                    # spine
    cy=0.0, cp=-0.8, cr=0.0,                   # chest
    ey=0.0, ep=-1.5, er=0.0,                   # head (world)
    rf=4.0, ra=21.0, rt=25.0, re=22.0, rw=6.0, rs=0.0,   # right arm: flex, abd, twist,
    lf=4.0, la=21.0, lt=25.0, le=22.0, lw=6.0, ls=0.0,   # elbow, wrist, shrug; left arm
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


FALL_T = 1.2


def fall_params(t, T=FALL_T):
    w1, w2 = wave(t, T, 1), wave(t, T, 1, 0.25)
    return P(pz=0.030 + 0.006 * w2, hp=6.0 + 1.5 * w1, sp=3.0, cp=1.0 + 1.5 * w2,
             ey=3.0 * w1, ep=10.0 + 2.0 * w2,
             rf=12.0 + 8.0 * w1, ra=76.0 + 6.0 * w2, rt=-18.0, re=58.0 + 8.0 * w2, rw=8.0,
             rs=14.0 + 2.0 * w2,
             lf=16.0 - 8.0 * w1, la=74.0 - 6.0 * w2, lt=-18.0, le=62.0 - 8.0 * w2, lw=8.0,
             ls=14.0 - 2.0 * w2,
             Rf=6.0 - 6.0 * w1, Ra=8.0, Rk=56.0 + 8.0 * w2, Rn=-24.0 - 4.0 * w1,
             Lf=42.0 + 6.0 * w1, La=8.0, Lk=72.0 - 8.0 * w2, Ln=-10.0 + 4.0 * w1)


def fall_cape(i, u):
    """Slat i while falling: the air pushes the cape up and out, swaying."""
    k = cape_k(i)
    v = u - CAPE_LAG * k
    return (52.0 + 8.0 * wave(v, FALL_T, 1, 0.1) + 2.0 * wave(v, FALL_T, 3, 0.3)) + 6.0 * k


def clip_fall():
    def pose(t):
        p = body(fall_params(t, FALL_T))
        cape_set(p, [fall_cape(i, t) for i in range(CAPE_N)])
        return p
    return pose


JUMP_T = 0.4


def clip_jump():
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
        (JUMP_T, fall_params(0.0)),
    ]

    def pose(t):
        p = body(keys_at(keys, t))
        # the cape stays down through the push, then rises into the fall clip's first frame
        w = L.smoothstep((t - 0.10) / 0.30)
        cape_set(p, [L.lerp(2.0, fall_cape(i, t - JUMP_T), w) for i in range(CAPE_N)])
        return p
    return pose


def clip_slide():
    T = 1.0

    def pose(t):
        j = wave(t, T, 5)                   # ground rumble
        j2 = wave(t, T, 3, 0.3)
        p = new_pose()
        torso(p, off=(0.0, 0.095, -0.682 + 0.0035 * j),
              hips=(-8.0, -44.0 + 0.6 * j2, -5.0), spine=(4.0, 11.0, 3.0),
              chest=(6.0, 12.0 + 0.8 * j2, 2.0),
              head=(-3.0 + 2.0 * wave(t, T, 1, 0.2), 4.0 + 0.8 * j, 0.0))
        # leading left leg stretched out, heel on the ground, toes up
        aL, RfL = planted(1, 36.0, 6.0, at=(0.130, -0.725, A.ankle[1].z))
        leg_ik(p, 1, aL, RfL, pole=Vector((0.15, 0.0, 1.0)))
        # right leg folded under it, the shin flat on the ground pointing inward
        aR = Vector((0.000, -0.176, 0.118))
        leg_ik(p, -1, aR, foot_rot(-1, -18.0, 62.0, 70.0), pole=Vector((-0.85, -0.45, -0.25)))
        # left fist trails on the ground, the right arm up for balance
        wz = A.fist + 0.004
        Rh = L.basis(Vector((-1.0, 0.0, 0.0)), Vector((0.0, 0.0, -1.0)), Vector((0.0, -1.0, 0.0)))
        shrug(p, 1, 3.0)                    # the weight on the arm pushes the shoulder up
        arm_ik(p, 1, Vector((0.44, 0.19 + 0.004 * j2, wz)), Vector((0.9, 0.7, 0.5)), hand_R=Rh)
        arm_fk(p, -1, flex=60.0 + 1.5 * j2, abd=30.0, twist=50.0, elbow=60.0,
               wrist=(4.0, 0.0, 0.0))
        shrug(p, -1, 7.0)
        cape(p, lambda u: 30.0 + 3.0 * wave(u, T, 5) + 2.0 * wave(u, T, 3, 0.3), t, fan=4.0)
        return p
    return pose


ABILITY_T = 0.7


def clip_ability():
    """PHASE STEP / RIFT: both fists meet upright in front of the chest, backs together,
    then sweep apart and out as if opening a curtain in the air, and hold it open."""
    T = ABILITY_T
    feet = {1: (0.125, -0.05, 9.0, 0.0), -1: (-0.125, 0.05, 6.0, 0.0)}
    keys = [
        (0.00, P(pz=-0.016)),
        (0.17, P(pz=-0.040, hp=4.0, sp=2.0, cp=5.0, ep=4.0, rs=3.0, ls=3.0)),
        (0.30, P(pz=-0.034, hp=3.0, sp=1.0, cp=1.0, ep=0.0, rs=8.0, ls=8.0)),
        (0.42, P(pz=-0.018, hp=1.0, sp=-1.0, cp=-4.0, ep=-6.0, rs=5.0, ls=5.0)),
        (0.70, P(pz=-0.022, hp=1.5, sp=-0.5, cp=-3.0, ep=-4.0, rs=4.0, ls=4.0)),
    ]
    wk = [(0.00, dict(x=0.300, y=-0.025, z=0.930)),       # left wrist; the right is mirrored
          (0.17, dict(x=0.052, y=-0.300, z=1.280)),
          (0.30, dict(x=0.360, y=-0.350, z=1.360)),
          (0.42, dict(x=0.600, y=-0.240, z=1.400)),
          (0.70, dict(x=0.570, y=-0.190, z=1.350))]
    # fists upright, backs of the hands together (both: +X left, fingers up, thumbs forward)
    Rg = L.basis(Vector((1.0, 0.0, 0.0)), Vector((0.0, 0.0, 1.0)), Vector((0.0, -1.0, 0.0)))
    qg = Rg.to_quaternion()
    ck = [(0.00, 2.0), (0.17, 6.0), (0.30, 14.0), (0.42, 18.0), (0.70, 9.0)]

    def pose(t):
        p = body(keys_at(keys, t), feet=feet)
        w = L.smootherstep(t / 0.12)                 # out of the relaxed arms
        g = L.envelope(t, 0.04, 0.15, 0.26, 0.40)    # hands upright, backs together
        c = keys_at(wk, t)
        for s in (-1, 1):
            arm = ('upperarm_' + sx(s), 'forearm_' + sx(s), 'hand_' + sx(s))
            fk = {b: p.q[b].copy() for b in arm}
            arm_ik(p, s, Vector((c['x'] * s, c['y'], c['z'])), Vector((1.0 * s, 0.2, -1.0)),
                   hand=(10.0, 0.0, 0.0))
            q = p.G(arm[2]).to_3x3().to_quaternion().slerp(qg, g)
            p.set_world_rot(arm[2], q.to_matrix())
            for b in arm:
                p.rot(b, fk[b].slerp(p.q[b], w))
        cape(p, lambda u: track(ck, max(0.0, u)), t, fan=3.0)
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


ZIP_SHRUG = 20.0        # shoulders pulled up by the hang (deg)
ZIP_DROP = 0.47         # shoulder line below the cable (m)


def clip_zipline():
    T = 2.0
    grips = {-1: ZIP_GRIP + Vector((0.0, -0.075, 0.0)), 1: ZIP_GRIP + Vector((0.0, 0.075, 0.0))}

    def pose(t):
        sw = wave(t, T)
        p = new_pose()
        kw = dict(hips=(1.5 * sw, 22.0 + 3.0 * sw, 0.0), spine=(0.0, 2.0, 0.0),
                  chest=(-1.0 * sw, -4.0, 0.0),
                  head=(5.0 * wave(t, T, 1, 0.2), 4.0 + 1.5 * wave(t, T, 1, 0.4), 0.0))
        torso(p, off=(0.0, 0.0, 0.0), **kw)
        for s in (-1, 1):
            shrug(p, s, ZIP_SHRUG)
        m = (p.unposed('upperarm_R').translation + p.unposed('upperarm_L').translation) * 0.5
        target = Vector((0.060, ZIP_GRIP.y + 0.200 + 0.022 * sw, ZIP_GRIP.z - ZIP_DROP))
        off = target - m
        torso(p, off=tuple(off), **kw)
        for s in (-1, 1):
            S = p.unposed('upperarm_' + sx(s)).translation
            R, w = zip_hand(s, grips[s], grips[s] - S)
            arm_ik(p, s, w, Vector((1.0 * s, 0.35, -0.25)), hand_R=R)
        lag = wave(t, T, 1, -0.12)
        leg_fk(p, -1, flex=38.0 + 7.0 * lag, abd=6.0, knee=84.0 + 6.0 * lag, ankle=12.0)
        leg_fk(p, 1, flex=24.0 + 7.0 * lag, abd=6.0, knee=92.0 + 6.0 * lag, ankle=4.0)
        cape(p, lambda u: 18.0 + 4.0 * wave(u, T, 1, 0.1) + 1.5 * wave(u, T, 3, 0.35), t,
             fan=3.0)
        return p
    return pose


# right wrist and elbow pole for the arm hugged under the chest in knocked_crawl (chest
# frame: +X left, +Y up the spine, +Z out of the belly)
CRAWL_TUCK = (-0.13, 0.03, 0.18)
CRAWL_TUCK_POLE = (-1.0, -0.3, 0.4)
CRAWL_SOLVE = {}        # t -> (pelvis drop, roll, residual) of the last knocked_crawl solve


def clip_crawl():
    """Knocked: crawling on the left fist and both knees, the right arm hugged under the
    chest. The knees and the fist stay planted while they bear weight (they move back at the
    crawl speed); the pelvis height and roll are solved each frame so both thighs reach
    their knees exactly."""
    T, v, duty = 0.7, CRAWL_SPEED, 0.5
    travel = v * T * duty
    kz = A.knee_front + 0.002          # knee hinge height with the knee cap on the ground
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
        return limb(ph, knee_y0, kz, 0.030, 0.118 * s)

    def hand(t):
        ph = (t / T - 0.05) % 1.0       # steps with the right knee
        return limb(ph, hand_y0, wz, 0.085, 0.235)

    def build(t, dz, roll):
        """roll (deg) turns the pelvis about the forward axis, lifting the hip over the knee
        that is being carried forward; the back takes most of it out before the shoulders."""
        ph = t / T
        c = math.cos(2 * math.pi * ph)
        p = new_pose()
        torso(p, off=(0.020 + 0.010 * c, hip_y, dz), hips=(3.0 * c, 68.0, 0.0),
              spine=(-2.0 * c, 2.0, 2.0), chest=(-2.5 * c, 1.0, 2.0),
              head=(2.0 * c, 52.0 + 1.5 * math.cos(4 * math.pi * ph), 0.0), neck=0.5)
        chain = ('hips', 'spine', 'chest', 'neck', 'head')
        W = {b: p.G(b).to_3x3() for b in chain}
        for b, k in zip(chain, (1.0, 0.45, 0.15, 0.0, 0.0)):
            p.set_world_rot(b, Matrix.Rotation(math.radians(roll * k), 3, 'Y') @ W[b])
        return p

    def solve(t, K):
        """Pelvis drop and roll that put both hip joints a thigh length from their knees.
        Damped Newton from a level pelvis: the steps are capped so it settles on the
        solution nearest a level pelvis instead of jumping to a rolled-over one."""
        def err(dz_, roll_):
            p = build(t, dz_, roll_)
            return np.array([(K[s] - p.unposed('thigh_' + sx(s)).translation).length - THIGH
                             for s in (-1, 1)])
        dz, roll = -0.47, 0.0
        for _ in range(60):
            e = err(dz, roll)
            if float(np.max(np.abs(e))) < 1e-6:
                break
            h = 1e-4
            J = np.column_stack(((err(dz + h, roll) - e) / h, (err(dz, roll + 0.01) - e) / 0.01))
            d = np.linalg.lstsq(J, -e, rcond=None)[0]
            k = min(1.0, 0.015 / max(abs(float(d[0])), 1e-9), 2.0 / max(abs(float(d[1])), 1e-9))
            dz += float(d[0]) * k
            roll += float(d[1]) * k
        CRAWL_SOLVE[round(t, 4)] = (dz, roll, float(np.max(np.abs(err(dz, roll)))))
        return dz, roll

    def pose(t):
        K = {s: knee(s, t)[0] for s in (-1, 1)}
        dz, roll = solve(t, K)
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
        arm_ik(p, 1, w, Vector((0.6, 1.0, 0.25)), hand_R=Rh)
        G = p.G('chest')
        ph = t / T
        shrug(p, -1, -3.0)
        x, y, z = CRAWL_TUCK
        wr = G @ Vector((x, y + 0.006 * math.cos(2 * math.pi * ph), z))
        arm_ik(p, -1, wr, G.to_3x3() @ Vector(CRAWL_TUCK_POLE), hand=(25.0, 0.0, 0.0))
        cape(p, lambda u: 0.5 + 0.3 * wave(u, T), t)
        return p
    return pose


def hand_on_satchel(p, w=1.0, out=0.0):
    """Left fist resting on the satchel flap, knuckles on it, elbow out and back; out lifts
    the fist off the flap (m). Blended in by w along a path that stays outside the bag: from
    the arm's own pose to a point 5 cm off the flap (turning the fist square to it on the
    way), then straight in."""
    Gh = p.G('hips')
    G3 = Gh.to_3x3()
    spot = Gh @ A.sat_spot
    n = (G3 @ A.sat_n).normalized()
    up = G3 @ Vector((0.0, 0.0, 1.0))
    Y = (n * -1.0 - up * 0.12).normalized()        # knuckles square onto the flap
    Z = (up - Y * up.dot(Y)).normalized()           # thumb up
    Rh = L.basis(Y.cross(Z), Y, Z)
    rest_wr = spot + n * out - Y * (A.fist + 0.006)
    S = p.unposed('upperarm_L').translation
    fk_wr = p.head('hand_L')
    fk_elbow = p.head('forearm_L') - S
    fk_R = p.G('hand_L').to_3x3()
    b = 1.0 - max(0.0, min(1.0, w))                 # 0 on the flap, 1 in the arm's own pose
    m = L.smoothstep((b - 0.25) / 0.75)             # travel, the hand still hanging
    lift = 0.05 * L.smoothstep(b / 0.25)            # then straight in to the flap
    r = L.smoothstep((b - 0.05) / 0.5)              # turning the fist square to it
    wr = (rest_wr + n * lift).lerp(fk_wr, m)
    pole = (G3 @ Vector((1.0, 0.45, -0.4))).normalized().lerp(fk_elbow.normalized(), m)
    q = Rh.to_quaternion().slerp(fk_R.to_quaternion(), r)
    arm_ik(p, 1, wr, pole, hand_R=q.to_matrix())


def clip_showcase():
    """4 s of personality: a hand on the satchel while she glances down at it (two taps on
    the flap), then she raises the right forearm and reads the emitter rings like a watch,
    turning it over, and flicks the arm out to the side before settling."""
    T = 4.0
    feet = {1: (0.125, -0.04, 10.0, 0.0), -1: (-0.125, 0.03, 7.0, 0.0)}
    base = dict(px=-0.010, pz=-0.020, hy=4.0, hr=2.0, cr=-2.0)
    look_bag = dict(base, ey=24.0, ep=26.0, er=6.0, cy=6.0, cp=3.0)
    watch = dict(base, rf=70.0, ra=30.0, rt=88.0, re=104.0, rw=12.0, rs=6.0, ey=-18.0,
                 ep=24.0, er=-8.0, cy=-6.0, cp=2.0, hy=-4.0)
    watch2 = dict(watch, rt=74.0, rw=-6.0, er=8.0, ey=-14.0, ep=21.0)
    flick = dict(base, rf=40.0, ra=62.0, rt=10.0, re=18.0, rw=-4.0, rs=10.0, ey=-28.0,
                 ep=2.0, er=0.0, cy=-14.0, hy=-6.0, pz=-0.030, px=-0.020)
    keys = [
        (0.00, P(**base)),
        (0.50, P(**look_bag)),
        (1.10, P(**dict(look_bag, ey=20.0, ep=22.0))),
        (1.55, P(**watch)),
        (2.05, P(**watch2)),
        (2.45, P(**watch)),
        (2.80, P(**flick)),
        (3.20, P(**dict(flick, rf=30.0, ra=50.0, re=26.0, ey=-12.0))),
        (4.00, P(**base)),
    ]

    def cape_mid(u):
        u = u % T
        return 2.0 + 1.0 * wave(u, T, 2, 0.1) + 14.0 * L.envelope(u, 2.70, 2.95, 3.05, 3.60)

    def pose(t):
        p = body(keys_at(keys, t, loop=T), feet=feet)
        w = L.envelope(t, 0.15, 0.50, 1.35, 1.75)
        if w > 0.0:
            tap = 0.012 * (L.envelope(t, 0.62, 0.70, 0.70, 0.80) +
                           L.envelope(t, 0.86, 0.94, 0.94, 1.04))
            hand_on_satchel(p, w, out=tap)
        cape(p, cape_mid, t, fan=1.0)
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
    """Key every clip at 30 fps as an NLA track on the armature and on the six cape nodes;
    the exporter merges the tracks of one name into one glTF animation."""
    ex = extras()
    for name, (fn, dur, loop) in poses.items():
        L.key_clip(TP.arm, TP.rig, name, int(math.floor(dur * L.FPS + 1e-6)), fn, ex)
    for o in [TP.arm] + list(ex.values()):
        if o.animation_data:
            o.animation_data.action = None


def clear_clips():
    """Drop the NLA tracks again, so the renders can pose the rig directly."""
    for o in [TP.arm] + list(TP.capes):
        o.animation_data_clear()
    L.apply_pose(TP.arm, new_pose(), extras())


def export_tp(path, poses):
    key_clips(poses)
    objs = [TP.arm] + list(TP.meshes.values())
    L.export_glb(path, objs, active=TP.arm, animations=True)
    for name, (fn, dur, loop) in poses.items():
        # a cycle that is not a whole number of frames (run, 0.62 s) gets a closing key
        if loop and abs(dur * L.FPS - round(dur * L.FPS)) > 1e-6:
            L.glb_close_loop(path, name, dur)
    clear_clips()
    L.log('wrote %s (%.0f KB)' % (path, os.path.getsize(path) / 1024.0))
    return path


# --------------------------------------------------------------------------------------
# First-person arms (the tether_fp_arms convention, without a launcher)
# --------------------------------------------------------------------------------------

# right hand: pistol grip 30 x 48 mm raked 18 degrees, index fingertip on the trigger
FP_GRIP = dict(center=(-0.034, 0.076), ax=0.015, ay=0.024, rake=18.0)
FP_TRIGGER = (-0.037, 0.127, 0.027)
# left hand: around a 34 mm vertical foregrip, thumb up along it
FP_SUPPORT = dict(center=(-0.035, 0.080), ax=0.017, ay=0.017)
FP_EYE = Vector((0.0, -0.070, 1.700))    # first-person camera in the third-person model
# default layout (camera space, Blender axes: x right, y forward, z up), the same as
# TETHER's: the pistol grip where the viewmodel holds a rifle at the hip, the foregrip 20 cm
# ahead of it. VEIL's arms are shorter, so the torso turns 30 degrees to the right and both
# shoulders come forward to reach the foregrip.
FP_GRIP_AT = Vector((0.17, 0.40, -0.23))
FP_SUPPORT_AT = Vector((0.15, 0.60, -0.20))
FP_TWIST = -30.0
FP_PROTRACT = 16.0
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
    miss = (0.0, 0.0)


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
    for s in (-1, 1):
        shrug(p, s, 0.0, FP_PROTRACT)
    # right hand square to the weapon (which points from the grip to the foregrip), elbow
    # down and out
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
    FP.miss = (miss_r, miss_l)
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


def verify_fp(path, json_path):
    problems = []
    L.log('verify', path)
    with open(json_path, encoding='utf-8') as f:
        meta = json.load(f)
    objs, _ = reimport(path)
    missing = [n for n in FP_SEGMENTS if n not in objs]
    check(not missing, 'objects present after re-import %s' % (missing or ''), problems)
    extra = sorted(n for n in objs if n not in FP_SEGMENTS)
    check(not extra, 'no other objects %s' % (extra or ''), problems)
    par = {n: (objs[n].parent.name if objs[n].parent else None) for n in FP_SEGMENTS
           if n in objs}
    check(all(v is None for v in par.values()), 'hierarchy (all at the root) %s' % par,
          problems)
    meshes = [o for o in objs.values() if o.type == 'MESH']
    tris = sum(L.tri_count(o) for o in meshes)
    L.log('  triangles after re-import: %d (%s)' % (tris, ', '.join(
        '%s %d' % (o.name, L.tri_count(o)) for o in sorted(meshes, key=lambda o: o.name))))
    mats = sorted({m.name for o in meshes for m in o.data.materials if m})
    check(set(mats) <= set(MATERIALS), 'materials %s' % mats, problems)
    check(max(FP.miss) < 1e-4, 'default layout reachable (miss R %.4f L %.4f m)' % FP.miss,
          problems)
    P_ = L.GltfPlayer(path)
    Wm = P_.world(None, 0.0)
    idx = {n: i for i, n in enumerate(P_.names)}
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
    for hand, key, r in (('hand_R', 'grip_point', FP_GRIP['ax']),
                         ('hand_L', 'support_point', FP_SUPPORT['ax'])):
        pts, _ = P_.mesh_points([np.eye(4)] * len(P_.nodes), idx[hand])
        c = np.array(meta[hand][key])
        d = np.linalg.norm(pts[:, [0, 1]] - c[[0, 1]], axis=1)
        near = (np.abs(pts[:, 2] - c[2]) < 0.03)
        L.log('  %s: closest vertex to the grip axis %.4f m (grip half width %.3f)' % (
            hand, float(d[near].min()), r))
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


# clips with the character on the ground: the lowest point must be on the floor
GROUND_CLIPS = ('idle', 'walk', 'run', 'crouch_idle', 'crouch_walk', 'slide', 'ability',
                'knocked_crawl', 'showcase')
GLTF_TO_BLENDER = Matrix.Rotation(math.pi / 2.0, 4, 'X')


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
    check(set(mats) == set(MATERIALS) and all(m.startswith(ID + '_') for m in mats),
          'materials %s' % mats, problems)
    check(20000 <= tris <= 35000, 'triangles after re-import: %d' % tris, problems)
    check(not j.get('images') and not j.get('textures'), 'no image textures', problems)
    check(not any('skin' in n for n in j['nodes']),
          'rigid parts: no skinned mesh nodes', problems)
    clip_names = [a['name'] for a in s['animations']]
    check(sorted(clip_names) == sorted(poses), 'clips %s' % clip_names, problems)
    capes = [TP_MESH_NAMES[cape_node(i)] for i in range(CAPE_N)]
    for a in s['animations']:
        dur = poses[a['name']][1] if a['name'] in poses else -1
        need = set(BONES) | set(capes)
        lacking = sorted(need - set(a['targets']))
        check(abs(a['duration'] - dur) < 1e-3 and not lacking,
              'clip %-13s %.3f s, %d channels, %d keys, nodes %d %s' % (
                  a['name'], a['duration'], a['channels'], a['max_keys'], len(a['targets']),
                  ('lacking %s' % lacking) if lacking else ''), problems)
    act_ranges = {}
    for a in acts:
        fr = a.frame_range
        act_ranges[a.name] = round((fr[1] - fr[0]) / L.FPS, 3)
    L.log('  re-imported actions:', sorted(act_ranges.items()))
    # --- glTF evaluator: hierarchy, motion
    P_ = L.GltfPlayer(path)
    idx = {n: i for i, n in enumerate(P_.names)}
    parent_name = {n: (P_.names[P_.parent[i]] if P_.parent[i] >= 0 else None)
                   for n, i in idx.items()}
    bad_bones = [(b, parent_name.get(b)) for b in BONES
                 if TP.rig.parent[b] and parent_name.get(b) != TP.rig.parent[b]]
    check(not bad_bones, 'bone hierarchy as every legend %s' % (bad_bones or ''), problems)
    bad_parent = []
    for g, o in TP_MESH_NAMES.items():
        want = MESH_BONE.get(g, g)
        if parent_name.get(o) != want:
            bad_parent.append((o, parent_name.get(o)))
    check(not bad_parent, 'every part is a child of its bone node %s' % (bad_parent or ''),
          problems)
    joint_nodes = [idx[b] for b in BONES]
    mesh_nodes = [i for i, n in enumerate(P_.nodes) if 'mesh' in n]
    cape_nodes = [idx[c] for c in capes]
    feet = {sd: idx[TP_MESH_NAMES['foot_' + sx(sd)]] for sd in (-1, 1)}
    # pairs that touch by design: neighbors across a joint, and whatever touches at rest
    skip = set()
    for g, o in TP_MESH_NAMES.items():
        b = MESH_BONE.get(g, g)
        pb = TP.rig.parent.get(b)
        for g2, o2 in TP_MESH_NAMES.items():
            if MESH_BONE.get(g2, g2) in (pb, b) and o2 != o:
                skip.add(tuple(sorted((o, o2))))
    rest = L.overlap_pairs(P_, P_.world(None, 0.0), mesh_nodes, set())
    skip |= set(rest)
    L.log('  touching at rest (ignored):', sorted(k for k in rest))
    # the cape slats swing on their own hinges, so they are checked against everything they
    # hang over (and each other) even though they share the chest bone; the satchel against
    # the thighs
    strict = set()
    for c in capes:
        for g, o in TP_MESH_NAMES.items():
            if o != c and (g.startswith('cape_') or g in (
                    'chest', 'spine', 'hips', 'neck', 'satchel', 'shoulder_L', 'shoulder_R')):
                strict.add(tuple(sorted((c, o))))
    for sfx in 'LR':
        strict.add(tuple(sorted((TP_MESH_NAMES['satchel'], TP_MESH_NAMES['thigh_' + sfx]))))
    check(not (strict & set(rest)), 'cape and satchel clear of the body at rest %s' % (
        sorted(strict & set(rest)) or ''), problems)
    skip -= strict
    Cg = GLTF_TO_BLENDER
    Cgi = Cg.inverted()
    rest_chest_i = TP.rig.rest['chest'].inverted()
    report = {}
    for name, (fn, dur, loop) in poses.items():
        n = int(math.floor(dur * L.FPS + 1e-6))
        times = [k / L.FPS for k in range(n + 1)]
        if times[-1] < dur - 1e-6:
            times.append(dur)
        low = 1e9
        worst_fk = 0.0
        worst_cape = 0.0
        hits = {}
        for k, t in enumerate(times):
            Wm = P_.world(name, t)
            for i in mesh_nodes:
                pts, _ = P_.mesh_points(Wm, i)
                low = min(low, float(pts[:, 1].min()))
            if k % 3 == 0 and t <= dur - 1e-6:
                # the glTF clip against the pose the build script asked for
                p = fn(t)
                for b, ji in zip(BONES, joint_nodes):
                    hb = L.gltf_to_blender(Wm[ji][:3, 3])
                    worst_fk = max(worst_fk, float(np.linalg.norm(hb - np.array(p.head(b)))))
                Gc = p.G('chest') @ rest_chest_i
                for i, ci in enumerate(cape_nodes):
                    Wb = Gc @ cape_frame(i) @ p.extra[cape_node(i)].to_matrix().to_4x4()
                    Wg = np.array(Cgi @ Wb @ Cg)
                    worst_cape = max(worst_cape, float(np.abs(Wg - Wm[ci]).max()))
            if k % 2 == 0:
                for pair, c in L.overlap_pairs(P_, Wm, mesh_nodes, skip).items():
                    if c > hits.get(pair, (0, 0))[0]:
                        hits[pair] = (c, round(t, 3))
        seam = 0.0
        if loop:
            W0, W1 = P_.world(name, 0.0), P_.world(name, dur)
            for ji in joint_nodes + mesh_nodes:
                seam = max(seam, float(np.abs(W0[ji] - W1[ji]).max()))
        slip = None
        if name in GAIT_SPEED:
            v = GAIT_SPEED[name]
            dt = 1.0 / L.FPS
            worst = []
            for sd in (-1, 1):
                i = feet[sd]
                vmax, vsum, cnt, tmax = 0.0, 0.0, 0, 0.0
                for t in times[:-1]:
                    a, _ = P_.mesh_points(P_.world(name, t), i)
                    b, _ = P_.mesh_points(P_.world(name, t + dt), i)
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
        report[name] = dict(low=round(low, 4), fk=worst_fk, cape=worst_cape, seam=seam,
                            hits=hits, slip=slip)
        L.log('  %-13s lowest %.3f, max |glTF - pose| %.5f (cape %.5f), seam %.5f, slip m/s '
              '(max, at, mean, frames) %s' % (name, low, worst_fk, worst_cape, seam, slip))
        if hits:
            L.log('      overlaps (pair: triangle pairs, time):',
                  sorted(hits.items(), key=lambda kv: -kv[1][0])[:8])
        check(worst_fk < 1e-3 and worst_cape < 1e-3, '%s plays as built' % name, problems)
        check(not hits, '%s: no part passes through another' % name, problems)
        if loop:
            check(seam < 2e-3, '%s loops seamlessly' % name, problems)
        if name in GROUND_CLIPS:
            check(-0.008 <= low <= 0.012, '%s stands on the floor (lowest %.4f m)' % (name, low),
                  problems)
        if slip:
            check(all(x[0] < 0.08 and x[2] < 0.03 for x in slip),
                  '%s: feet planted at %.2f m/s' % (name, GAIT_SPEED[name]), problems)
    # the jump hands over to the fall without a jump
    if 'jump' in poses and 'fall' in poses:
        Wa, Wb_ = P_.world('jump', JUMP_T), P_.world('fall', 0.0)
        d = max(float(np.abs(Wa[i] - Wb_[i]).max()) for i in joint_nodes + mesh_nodes)
        check(d < 2e-3, 'jump ends where fall starts (%.5f)' % d, problems)
    # zipline: both fists closed on the line, at the same point as TETHER's (glTF: the line
    # runs along -Z through x 0.152, y 1.944; the grips 0.075 m to either side of z 0.406)
    if 'zipline_hang' in poses:
        dur = poses['zipline_hang'][1]
        far, along = 0.0, []
        for k in range(int(round(dur * L.FPS)) + 1):
            Wm = P_.world('zipline_hang', k / L.FPS)
            for sd in (-1, 1):
                M = Wm[idx['hand_' + sx(sd)]]
                g = M[:3, :3] @ np.array([0.034 * sd, 0.080, 0.0]) + M[:3, 3]
                far = max(far, float(math.hypot(g[0] - ZIP_GRIP.x, g[1] - ZIP_GRIP.z)))
                along.append(float(g[2]))
        check(far < 0.01 and abs(min(along) - (-ZIP_GRIP.y) + 0.075) < 0.03 and
              abs(max(along) - (-ZIP_GRIP.y) - 0.075) < 0.03,
              'zipline_hang: fists on the line (off by %.4f m, along %.3f .. %.3f)' % (
                  far, min(along), max(along)), problems)
    L.log('verify done: %d problem(s)' % len(problems))
    for pmsg in problems:
        L.log('  PROBLEM', pmsg)
    return report, problems


# --------------------------------------------------------------------------------------
# Contact sheets and quick previews (workbench) for checking the clips and shapes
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


PREVIEW_DIRS = {'front': (0, -1, 0), 'back': (0, 1, 0), 'side_r': (-1, 0, 0), 'side_l': (1, 0, 0),
                'q34': (-0.75, -0.9, 0.25), 'q34l': (0.75, -0.9, 0.25),
                'q34b': (-0.8, 0.9, 0.2), 'q34bl': (0.8, 0.9, 0.2), 'top': (0.0, -0.3, 1.0)}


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


def preview_poses(folder, poses, specs):
    """Workbench previews of single poses: specs like 'hero', 'ability@0.45' or 'rest'."""
    ex = extras()
    for spec in specs:
        if spec == 'hero':
            p = hero_pose()
        elif spec == 'rest':
            p = new_pose()
        else:
            name, t = spec.split('@')
            p = poses[name][0](float(t))
        L.apply_pose(TP.arm, p, ex)
        preview(folder, tag=spec.replace('@', '_'),
                views=('front', 'side_r', 'q34l', 'q34b', 'back'), res=(700, 900))
    L.apply_pose(TP.arm, new_pose(), ex)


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


def rift_ring(center, right, up, half_w, half_h, r=0.006, n=128, pinch=0.6, name='rift'):
    """Render-only: the thin violet outline of the rift the ability opens, an upright
    almond whose widest point runs through the fists (pinch narrows it toward the top and
    the bottom)."""
    import bmesh
    c, right, up = Vector(center), Vector(right).normalized(), Vector(up).normalized()
    nrm = right.cross(up)

    def at(a):
        return (c + right * (half_w * math.cos(a) * (1.0 - pinch * math.sin(a) ** 2)) +
                up * (half_h * math.sin(a)))

    bm = bmesh.new()
    segs = 10
    rings = []
    for i in range(n):
        a = 2.0 * math.pi * i / n
        p = at(a)
        t = (at(a + 1e-3) - at(a - 1e-3)).normalized()
        o1 = t.cross(nrm).normalized()
        rings.append([bm.verts.new(p + (o1 * math.cos(2 * math.pi * k / segs) +
                                        nrm * math.sin(2 * math.pi * k / segs)) * r)
                      for k in range(segs)])
    for i in range(n):
        A_, B_ = rings[i], rings[(i + 1) % n]
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new((A_[k], A_[k2], B_[k2], B_[k]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    o = L.link(bpy.data.objects.new(name, me))
    o.data.materials.append(bpy.data.materials[LIGHT])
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
          key=1.0, samples=160, floor_z=0.0, albedo=BACKDROP):
    """Frame objs from `direction`, put the sweep and the lights around them and render."""
    L.setup_render(samples=samples, res=RES, exposure=EXPOSURE)
    pts = L.eval_points(objs)
    lo, hi = bounds(pts)
    c = (lo + hi) * 0.5
    cam = L.make_camera('shot_cam', (0.0, 0.0, 0.0), c, lens=lens)
    L.fit_camera(cam, pts, c, direction, lens, ASPECT, margin=margin, ortho=ortho)
    h = Vector((direction.x, direction.y, 0.0)).normalized()
    L.studio_world()
    L.cyclorama((c.x, c.y), h, width=40.0, back=back, radius=1.6, albedo=albedo,
                floor_z=floor_z)
    L.studio_lights(c, h, scale=scale, key=key)
    L.render_to(path)
    L.log('rendered', path)
    return path


# ----- third person -----

HERO_FEET = {-1: (-0.150, 0.100, 12.0, 0.0), 1: (0.175, -0.170, 22.0, 0.0)}


def hero_pose():
    """Left foot forward, weight on the right leg, the left fist resting on the satchel,
    the right forearm up across the front with its emitter rings toward the camera, the
    cape still lifted from the last phase step, head turned to the camera (front left,
    where the satchel and the cape show)."""
    p = body(P(px=-0.028, py=0.010, pz=-0.036, hy=10.0, hp=3.0, hr=3.0, sp=2.0, sr=-1.5,
               cy=-6.0, cp=0.5, cr=-2.0, ey=24.0, ep=-2.0, er=-4.0,
               rf=38.0, ra=16.0, rt=62.0, re=92.0, rw=8.0, rs=3.0),
             feet=HERO_FEET)
    hand_on_satchel(p)
    cape(p, lambda u: 20.0, 0.0, fan=8.0)
    return p


HERO_DIR = (-50.0, 2.0)


def render_hero(path, samples):
    L.clear_studio()
    objs = list(snapshot(hero_pose(), tag='hero').values())
    # the wall further back than the default: at 2.4 m the long rim light behind her pokes
    # through it, which draws a noisy streak across the background in this view. A lighter
    # sweep makes up for the distance.
    shoot(path, objs, cam_dir(*HERO_DIR), lens=65.0, margin=0.92, back=4.4,
          albedo=BACKDROP * 2.0, samples=samples)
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
    ('ability', 0.45, 20.0, 0.0),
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
        p = fn(t)
        parts = snapshot(p, M, tag='pose%d' % i)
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
            # the rift being opened: an upright violet outline between the fists
            fr = [M @ (p.G('hand_' + k) @ Vector((0.0, A.fist * 0.55, 0.0))) for k in 'LR']
            c = (fr[0] + fr[1]) * 0.5
            right = fr[0] - fr[1]
            extra.append(rift_ring(c + (M.to_3x3() @ Vector((0.0, -0.03, 0.0))), right,
                                   Vector((0.0, 0.0, 1.0)), right.length * 0.5 + 0.02, 0.80,
                                   r=0.007))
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
    tmp = tempfile.mkdtemp(prefix='veil_fp_')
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
    ap = argparse.ArgumentParser(prog='veil.py')
    ap.add_argument('--out', default=os.path.join(REPO, 'public', 'assets', 'legends'))
    ap.add_argument('--showcase', default=os.path.join(REPO, 'docs', 'showcase', 'legends'))
    ap.add_argument('--preview', default='', help='folder for workbench previews')
    ap.add_argument('--poses', default='',
                    help="with --preview: comma separated poses to preview ('hero', "
                         "'rest', 'clip@seconds')")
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
            specs = [x for x in args.poses.split(',') if x]
            if specs:
                preview_poses(args.preview, clip_poses(), specs)
            else:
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
        render_tp(args.showcase, args.samples, clip_poses(), shots)
    if want('fp') or (renders and 'fp' in shots):
        build_fp()
        if want('fp'):
            export_fp(fp_path, fp_json)
        if renders and 'fp' in shots:
            render_fp(os.path.join(args.showcase, ID + '-fp-arms.png'), args.samples)
    problems = []
    if want('verify'):
        if os.path.exists(tp_path):
            problems += verify_tp(tp_path, poses)[1]
        if os.path.exists(fp_path):
            problems += verify_fp(fp_path, fp_json)
    L.log('done in %.1fs, %d problem(s)' % (time.time() - t0, len(problems)))


if __name__ == '__main__':
    main()
