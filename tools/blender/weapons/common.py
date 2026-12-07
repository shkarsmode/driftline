"""
DRIFTLINE armory - shared helpers for the procedural weapon generators.

Blender 4.5 LTS, bpy only, no external assets.

Modeling space (Blender): +Y forward (muzzle), +Z up, +X is the weapon's right side,
meters at real-world scale. The glTF exporter (export_yup=True) turns this into
three.js space: -Z forward, +Y up, +X right.

Workflow used by every weapon script:
  1. reset_scene(); CTX.lod = FP or WORLD
  2. build parts with the mesh builders below (prism, revolve, loft, sweep, box ...).
     Every part carries its material, the moving-part group it belongs to ("body",
     "mag", "bolt", "trigger", ...) and its bevel settings as custom properties.
  3. finalize(): per part bevel -> weighted normals -> triangulate, then every group is
     baked into one mesh (custom normals preserved), parented to the root empty, and
     the named empties are added.
  4. export_glb(), render_showcase(), inspect_glb() for the manifest.
"""

import json
import math
import os
import struct
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

FP = 0      # first-person detail
WORLD = 1   # low-detail pickup version

DEFAULT_BW = 0.0022   # default bevel width (m)


# --------------------------------------------------------------------------------------
# Build context
# --------------------------------------------------------------------------------------

class BuildContext:
    def __init__(self):
        self.lod = FP
        self.palette = {}

    @property
    def fp(self):
        return self.lod == FP

    def seg(self, n, world=None):
        """Circle resolution for the current level of detail."""
        if self.lod == FP:
            return n
        if world is not None:
            return world
        return max(6, int(round(n * 0.5)))


CTX = BuildContext()


def log(*args):
    print('[armory]', *args, flush=True)


# --------------------------------------------------------------------------------------
# Scene
# --------------------------------------------------------------------------------------

def reset_scene():
    """Remove every object and datablock the generators create; keep preferences."""
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.curves, bpy.data.lights,
                 bpy.data.cameras, bpy.data.node_groups):
        for block in list(coll):
            coll.remove(block)
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    for img in list(bpy.data.images):
        if img.users == 0:
            bpy.data.images.remove(img)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    scene.unit_settings.scale_length = 1.0
    CTX.palette = {}


# --------------------------------------------------------------------------------------
# Materials (Principled BSDF only)
# --------------------------------------------------------------------------------------

PALETTE = {
    'gunmetal':        dict(color=(0.085, 0.088, 0.095), metallic=1.0, roughness=0.40),
    'steel_worn':      dict(color=(0.30, 0.30, 0.31), metallic=1.0, roughness=0.33),
    'steel_brushed':   dict(color=(0.52, 0.53, 0.54), metallic=1.0, roughness=0.24),
    'polymer_dark':    dict(color=(0.022, 0.023, 0.025), metallic=0.0, roughness=0.55),
    'rubber':          dict(color=(0.014, 0.014, 0.014), metallic=0.0, roughness=0.88),
    'paint_offwhite':  dict(color=(0.60, 0.58, 0.52), metallic=0.0, roughness=0.50),
    'paint_olive':     dict(color=(0.062, 0.070, 0.036), metallic=0.0, roughness=0.56),
    'paint_tan':       dict(color=(0.42, 0.31, 0.18), metallic=0.0, roughness=0.56),
    'paint_orange':    dict(color=(0.88, 0.24, 0.020), metallic=0.0, roughness=0.42),
    'paint_redorange': dict(color=(0.78, 0.065, 0.012), metallic=0.0, roughness=0.42),
    'paint_yellow':    dict(color=(0.80, 0.45, 0.004), metallic=0.0, roughness=0.42),
    'anodized_gold':   dict(color=(0.78, 0.52, 0.17), metallic=1.0, roughness=0.30),
    'glass_dark':      dict(color=(0.006, 0.006, 0.006), metallic=0.0, roughness=0.04),
    'accent_emissive': dict(color=(1.0, 0.36, 0.05), metallic=0.0, roughness=0.30,
                            emission=(1.0, 0.36, 0.05), strength=6.0),
}


def set_palette(**overrides):
    """Per-weapon palette overrides, e.g. set_palette(accent_emissive=dict(...))."""
    CTX.palette.update(overrides)


def material(name):
    m = bpy.data.materials.get(name)
    if m is not None:
        return m
    spec = dict(PALETTE.get(name, PALETTE['gunmetal']))
    spec.update(CTX.palette.get(name, {}))
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    col = spec['color']
    bsdf.inputs['Base Color'].default_value = (col[0], col[1], col[2], 1.0)
    bsdf.inputs['Metallic'].default_value = spec.get('metallic', 0.0)
    bsdf.inputs['Roughness'].default_value = spec.get('roughness', 0.5)
    if 'emission' in spec:
        e = spec['emission']
        bsdf.inputs['Emission Color'].default_value = (e[0], e[1], e[2], 1.0)
        bsdf.inputs['Emission Strength'].default_value = spec.get('strength', 1.0)
    m.diffuse_color = (col[0], col[1], col[2], 1.0)
    m.metallic = spec.get('metallic', 0.0)
    m.roughness = spec.get('roughness', 0.5)
    return m


# --------------------------------------------------------------------------------------
# 2D profile helpers (closed polygons as lists of (u, v))
# --------------------------------------------------------------------------------------

def rect(u0, v0, u1, v1):
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def circle(cu, cv, r, n, phase=0.0):
    return [(cu + r * math.cos(phase + 2 * math.pi * i / n),
             cv + r * math.sin(phase + 2 * math.pi * i / n)) for i in range(n)]


def arc(cu, cv, r, a0, a1, n):
    """Points on an arc from angle a0 to a1 (radians), n segments, endpoints included."""
    return [(cu + r * math.cos(a0 + (a1 - a0) * k / n),
             cv + r * math.sin(a0 + (a1 - a0) * k / n)) for k in range(n + 1)]


def stadium(cu, cv, length, width, n=6, angle=0.0):
    """Slot / oval vent outline, long axis along u rotated by angle (radians)."""
    r = width * 0.5
    hl = max(0.0, length * 0.5 - r)
    pts = []
    for k in range(n + 1):
        a = -math.pi / 2 + math.pi * k / n
        pts.append((hl + r * math.cos(a), r * math.sin(a)))
    for k in range(n + 1):
        a = math.pi / 2 + math.pi * k / n
        pts.append((-hl + r * math.cos(a), r * math.sin(a)))
    ca, sa = math.cos(angle), math.sin(angle)
    return [(cu + x * ca - y * sa, cv + x * sa + y * ca) for x, y in pts]


def rrect(cu, cv, w, h, r, n=4):
    """Rounded rectangle centered at (cu, cv)."""
    r = min(r, w * 0.5 - 1e-6, h * 0.5 - 1e-6)
    hw, hh = w * 0.5 - r, h * 0.5 - r
    pts = []
    for cx, cy, a0 in ((hw, -hh, -math.pi / 2), (hw, hh, 0.0), (-hw, hh, math.pi / 2),
                       (-hw, -hh, math.pi)):
        for k in range(n + 1):
            a = a0 + (math.pi / 2) * k / n
            pts.append((cu + cx + r * math.cos(a), cv + cy + r * math.sin(a)))
    return dedupe(pts)


def chamfer_rect(cu, cv, w, h, c):
    """Rectangle with 45 degree chamfered corners; c may be a 4-tuple (br, tr, tl, bl)."""
    cs = c if isinstance(c, (list, tuple)) else (c, c, c, c)
    hw, hh = w * 0.5, h * 0.5
    # corner, direction we arrive along, direction we leave along (CCW walk)
    corners = (((hw, -hh), (1, 0), (0, 1)), ((hw, hh), (0, 1), (-1, 0)),
               ((-hw, hh), (-1, 0), (0, -1)), ((-hw, -hh), (0, -1), (1, 0)))
    pts = []
    for ((x, y), arrive, leave), cc in zip(corners, cs):
        if cc <= 0:
            pts.append((cu + x, cv + y))
        else:
            pts.append((cu + x - arrive[0] * cc, cv + y - arrive[1] * cc))
            pts.append((cu + x + leave[0] * cc, cv + y + leave[1] * cc))
    return dedupe(pts)


def dedupe(pts, eps=1e-7):
    out = []
    for p in pts:
        if not out or (abs(p[0] - out[-1][0]) > eps or abs(p[1] - out[-1][1]) > eps):
            out.append((p[0], p[1]))
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < eps and abs(out[0][1] - out[-1][1]) < eps:
        out.pop()
    return out


def fillet(pts, r, n=4):
    """Round the corners of a closed polygon. r is a float or a per-vertex list (0 = sharp)."""
    N = len(pts)
    rs = list(r) if isinstance(r, (list, tuple)) else [r] * N
    out = []
    for i in range(N):
        p = Vector(pts[i])
        a = Vector(pts[i - 1])
        b = Vector(pts[(i + 1) % N])
        ri = rs[i]
        d1, d2 = a - p, b - p
        l1, l2 = d1.length, d2.length
        if ri <= 0 or l1 < 1e-9 or l2 < 1e-9:
            out.append((p.x, p.y))
            continue
        d1 /= l1
        d2 /= l2
        ang = math.acos(max(-1.0, min(1.0, d1.dot(d2))))
        if ang < 1e-3 or abs(math.pi - ang) < 1e-3:
            out.append((p.x, p.y))
            continue
        t = ri / math.tan(ang * 0.5)
        tmax = min(l1, l2) * 0.5
        if t > tmax:
            t = tmax
            ri = t * math.tan(ang * 0.5)
        t1 = p + d1 * t
        t2 = p + d2 * t
        bis = (d1 + d2).normalized()
        c = p + bis * (ri / math.sin(ang * 0.5))
        a1 = math.atan2(t1.y - c.y, t1.x - c.x)
        a2 = math.atan2(t2.y - c.y, t2.x - c.x)
        da = a2 - a1
        while da > math.pi:
            da -= 2 * math.pi
        while da < -math.pi:
            da += 2 * math.pi
        for k in range(n + 1):
            ak = a1 + da * k / n
            out.append((c.x + ri * math.cos(ak), c.y + ri * math.sin(ak)))
    return dedupe(out)


def offset_poly(pts, d):
    """Miter offset of a closed polygon (positive d grows a CCW polygon)."""
    N = len(pts)
    area = poly_area(pts)
    sign = 1.0 if area > 0 else -1.0
    out = []
    for i in range(N):
        p = Vector(pts[i])
        a = Vector(pts[i - 1])
        b = Vector(pts[(i + 1) % N])
        e1 = (p - a).normalized()
        e2 = (b - p).normalized()
        n1 = Vector((e1.y, -e1.x)) * sign
        n2 = Vector((e2.y, -e2.x)) * sign
        m = (n1 + n2)
        if m.length < 1e-9:
            m = n1
        m.normalize()
        cosh = max(0.2, m.dot(n1))
        q = p + m * (d / cosh)
        out.append((q.x, q.y))
    return out


def poly_area(pts):
    s = 0.0
    for i in range(len(pts)):
        x0, y0 = pts[i - 1]
        x1, y1 = pts[i]
        s += x0 * y1 - x1 * y0
    return s * 0.5


def point_in_poly(pt, poly):
    x, y = pt
    inside = False
    n = len(poly)
    for i in range(n):
        x0, y0 = poly[i - 1]
        x1, y1 = poly[i]
        if (y1 > y) != (y0 > y):
            xi = x0 + (y - y0) * (x1 - x0) / (y1 - y0)
            if x < xi:
                inside = not inside
    return inside


def hull2d(pts):
    """Convex hull (CCW) of 2D points, monotone chain."""
    p = sorted(set((round(u, 9), round(v, 9)) for u, v in pts))
    if len(p) < 3:
        return p

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower, upper = [], []
    for q in p:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], q) <= 0:
            lower.pop()
        lower.append(q)
    for q in reversed(p):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], q) <= 0:
            upper.pop()
        upper.append(q)
    return lower[:-1] + upper[:-1]


def circles_hull(circles, n=24):
    """Rounded outline around several (cu, cv, r) circles."""
    pts = []
    for cu, cv, r in circles:
        pts += circle(cu, cv, r, n)
    return hull2d(pts)


def xform2(pts, du=0.0, dv=0.0, ang=0.0, su=1.0, sv=1.0):
    ca, sa = math.cos(ang), math.sin(ang)
    return [(du + (u * su) * ca - (v * sv) * sa, dv + (u * su) * sa + (v * sv) * ca) for u, v in pts]


# --------------------------------------------------------------------------------------
# Object creation
# --------------------------------------------------------------------------------------

_counter = [0]


def _name(base):
    _counter[0] += 1
    return 'p_%s_%04d' % (base, _counter[0])


def _caller():
    """Name of the first function outside this module (used for per-part statistics)."""
    f = sys._getframe(1)
    while f is not None and f.f_code.co_filename == __file__:
        f = f.f_back
    return f.f_code.co_name if f is not None else '?'


def _finish(bm, kw):
    """Turn a bmesh into a linked object carrying the part metadata."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(_name(kw.get('name', 'part')))
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(me.name, me)
    bpy.context.scene.collection.objects.link(obj)
    mats = kw.get('mat', 'gunmetal')
    if not isinstance(mats, (list, tuple)):
        mats = [mats]
    for m in mats:
        me.materials.append(material(m))
    me.shade_smooth()
    tag(obj, **kw)
    obj['src'] = kw.get('src', _caller())
    return obj


def tag(obj, **kw):
    """(Re)assign part metadata: group, bevel width/segments/angle, shading mode."""
    group = kw.get('group', 'body')
    if group is None:
        obj['cutter'] = 1
        if 'group' in obj:
            del obj['group']
    else:
        obj['group'] = group
    obj['bw'] = kw.get('bw', obj.get('bw', DEFAULT_BW))
    obj['bs'] = kw.get('bs', obj.get('bs', 2))
    obj['ba'] = kw.get('ba', obj.get('ba', 30.0))
    obj['wn'] = kw.get('wn', obj.get('wn', 1))
    obj['sharp'] = kw.get('sharp', obj.get('sharp', 0))
    return obj


def _axis_map(axis):
    """Return f(u, v, w) -> Vector for a profile plane perpendicular to axis."""
    if axis == 'X':
        return lambda u, v, w: Vector((w, u, v))
    if axis == 'Y':
        return lambda u, v, w: Vector((u, w, v))
    return lambda u, v, w: Vector((u, v, w))


_AXV = {'X': Vector((1, 0, 0)), 'Y': Vector((0, 1, 0)), 'Z': Vector((0, 0, 1))}


def prism(pts, depth, axis='X', at=0.0, holes=(), **kw):
    """Extrude a closed 2D profile along axis, centered on `at`.

    axis 'X': profile is (y, z) - side view, extruded across the width.
    axis 'Y': profile is (x, z) - cross-section, extruded along the barrel axis.
    axis 'Z': profile is (x, y) - top view, extruded vertically.
    holes: optional closed polygons cut through the profile.
    """
    pts = dedupe(pts)
    P = _axis_map(axis)
    w0, w1 = at - depth * 0.5, at + depth * 0.5
    bm = bmesh.new()
    if not holes:
        a = [bm.verts.new(P(u, v, w0)) for u, v in pts]
        b = [bm.verts.new(P(u, v, w1)) for u, v in pts]
        n = len(pts)
        bm.faces.new(a)
        bm.faces.new(b)
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
        return _finish(bm, kw)
    loops = [pts] + [dedupe(h) for h in holes]
    edges = []
    vloops = []
    for loop in loops:
        vs = [bm.verts.new(P(u, v, w0)) for u, v in loop]
        vloops.append(vs)
        for i in range(len(vs)):
            edges.append(bm.edges.new((vs[i], vs[(i + 1) % len(vs)])))
    # keep triangles: a triangle centroid is a reliable inside/outside test for the holes
    res = bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=False, edges=edges,
                                  normal=_AXV[axis])
    faces = [g for g in res['geom'] if isinstance(g, bmesh.types.BMFace)]
    # drop anything that filled a hole
    inv = {'X': (1, 2), 'Y': (0, 2), 'Z': (0, 1)}[axis]
    kill = []
    for f in faces:
        c = f.calc_center_median()
        c2 = (c[inv[0]], c[inv[1]])
        if any(point_in_poly(c2, h) for h in loops[1:]):
            kill.append(f)
    if kill:
        bmesh.ops.delete(bm, geom=kill, context='FACES_ONLY')
        faces = [f for f in faces if f not in kill]
    top = {}
    for v in list(bm.verts):
        top[v] = bm.verts.new(v.co + _AXV[axis] * depth)
    for f in faces:
        if f.is_valid:
            bm.faces.new([top[v] for v in f.verts])
    for vs in vloops:
        n = len(vs)
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((vs[i], vs[j], top[vs[j]], top[vs[i]]))
    return _finish(bm, kw)


def box(center, size, **kw):
    """Axis aligned box. center (x, y, z), size (sx, sy, sz)."""
    cx, cy, cz = center
    sx, sy, sz = size
    return prism(rect(cy - sy / 2, cz - sz / 2, cy + sy / 2, cz + sz / 2), sx, axis='X', at=cx, **kw)


def revolve(prof, segs, axis='Y', c=(0.0, 0.0, 0.0), phase=0.0, closed=False, sign=1.0, **kw):
    """Lathe a profile of (radius, axial) pairs around an axis through c.

    Rings with radius 0 become poles. Open profiles get flat caps on their end rings.
    closed=True treats the profile as a closed loop (tubes, rings).
    """
    c = Vector(c)
    bm = bmesh.new()

    def P(r, a, t):
        ct, st = math.cos(t), math.sin(t)
        a *= sign
        if axis == 'Y':
            return c + Vector((r * ct, a, r * st))
        if axis == 'X':
            return c + Vector((a, r * ct, r * st))
        return c + Vector((r * ct, r * st, a))

    rings = []
    for r, a in prof:
        if r <= 1e-9:
            rings.append([bm.verts.new(P(0.0, a, 0.0))])
        else:
            rings.append([bm.verts.new(P(r, a, phase + 2 * math.pi * i / segs)) for i in range(segs)])
    pairs = list(zip(range(len(rings) - 1), range(1, len(rings))))
    if closed:
        pairs.append((len(rings) - 1, 0))
    for i0, i1 in pairs:
        A, B = rings[i0], rings[i1]
        if len(A) == 1 and len(B) == 1:
            continue
        if len(A) == 1:
            for k in range(segs):
                bm.faces.new((A[0], B[(k + 1) % segs], B[k]))
        elif len(B) == 1:
            for k in range(segs):
                bm.faces.new((A[k], A[(k + 1) % segs], B[0]))
        else:
            for k in range(segs):
                k2 = (k + 1) % segs
                bm.faces.new((A[k], A[k2], B[k2], B[k]))
    if not closed:
        if len(rings[0]) > 1:
            bm.faces.new(rings[0])
        if len(rings[-1]) > 1:
            bm.faces.new(rings[-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=1e-7)
    if 'ba' not in kw and segs >= 10:
        kw['ba'] = max(30.0, 360.0 / segs + 6.0)
    return _finish(bm, kw)


def cyl(r, a0, a1, segs, axis='Y', c=(0.0, 0.0, 0.0), phase=0.0, **kw):
    """Solid cylinder along axis from a0 to a1 (axial coordinates relative to c)."""
    return revolve([(r, a0), (r, a1)], segs, axis=axis, c=c, phase=phase, **kw)


def capsule_y(c, r, y0, y1, segs=12, steps=3, **kw):
    """Round bar along +Y from y0 to y1 with hemispherical ends (flute cutters, rods)."""
    prof = [(0.0, y0 - r)]
    for j in range(1, steps):
        a = math.radians(90.0 * j / steps)
        prof.append((r * math.sin(a), y0 - r * math.cos(a)))
    prof += [(r, y0), (r, y1)]
    for j in range(steps - 1, 0, -1):
        a = math.radians(90.0 * j / steps)
        prof.append((r * math.sin(a), y1 + r * math.cos(a)))
    prof.append((0.0, y1 + r))
    return revolve(prof, segs, axis='Y', c=(c[0], 0.0, c[2]), **kw)


def tube(r_out, r_in, a0, a1, segs, axis='Y', c=(0.0, 0.0, 0.0), phase=0.0, **kw):
    return revolve([(r_in, a0), (r_out, a0), (r_out, a1), (r_in, a1)], segs, axis=axis, c=c,
                   phase=phase, closed=True, **kw)


def loft(rings, cap0=True, cap1=True, closed=False, **kw):
    """Skin a list of rings (lists of 3D points with equal counts)."""
    bm = bmesh.new()
    vr = [[bm.verts.new(Vector(p)) for p in ring] for ring in rings]
    n = len(rings[0])
    pairs = list(zip(range(len(vr) - 1), range(1, len(vr))))
    if closed:
        pairs.append((len(vr) - 1, 0))
    for i0, i1 in pairs:
        A, B = vr[i0], vr[i1]
        for k in range(n):
            k2 = (k + 1) % n
            bm.faces.new((A[k], A[k2], B[k2], B[k]))
    if not closed:
        if cap0:
            bm.faces.new(vr[0])
        if cap1:
            bm.faces.new(vr[-1])
    return _finish(bm, kw)


def ring3(center, xa, ya, pts2):
    """Place 2D points in 3D on the plane spanned by xa (u) and ya (v) around center."""
    c, xa, ya = Vector(center), Vector(xa), Vector(ya)
    return [c + xa * u + ya * v for u, v in pts2]


def superellipse(a, b, e, n):
    pts = []
    for i in range(n):
        t = 2 * math.pi * i / n
        ct, st = math.cos(t), math.sin(t)
        x = a * math.copysign(abs(ct) ** (2.0 / e), ct)
        y = b * math.copysign(abs(st) ** (2.0 / e), st)
        pts.append((x, y))
    return pts


def fillet_path(points, r, n=4):
    """Round interior corners of an open 3D polyline."""
    pts = [Vector(p) for p in points]
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        p, a, b = pts[i], pts[i - 1], pts[i + 1]
        d1, d2 = (a - p), (b - p)
        l1, l2 = d1.length, d2.length
        d1.normalize()
        d2.normalize()
        ang = math.acos(max(-1.0, min(1.0, d1.dot(d2))))
        if ang < 1e-3 or abs(math.pi - ang) < 1e-3 or r <= 0:
            out.append(p)
            continue
        t = min(r / math.tan(ang / 2), l1 * 0.5, l2 * 0.5)
        rr = t * math.tan(ang / 2)
        t1, t2 = p + d1 * t, p + d2 * t
        bis = (d1 + d2).normalized()
        cc = p + bis * (rr / math.sin(ang / 2))
        v1, v2 = (t1 - cc), (t2 - cc)
        for k in range(n + 1):
            f = k / n
            v = v1.slerp(v2, f) if hasattr(v1, 'slerp') else v1.lerp(v2, f)
            out.append(cc + v.normalized() * rr)
    out.append(pts[-1])
    return out


def sweep(path, r, segs=12, cap=True, **kw):
    """Round tube along a 3D polyline using parallel-transport frames."""
    pts = [Vector(p) for p in path]
    tangents = []
    for i in range(len(pts)):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == len(pts) - 1:
            t = pts[-1] - pts[-2]
        else:
            t = (pts[i + 1] - pts[i]).normalized() + (pts[i] - pts[i - 1]).normalized()
        tangents.append(t.normalized())
    ref = Vector((0, 0, 1)) if abs(tangents[0].z) < 0.9 else Vector((1, 0, 0))
    nrm = tangents[0].cross(ref).normalized()
    rings = []
    for i, p in enumerate(pts):
        if i > 0:
            axis = tangents[i - 1].cross(tangents[i])
            if axis.length > 1e-9:
                ang = tangents[i - 1].angle(tangents[i])
                nrm = Matrix.Rotation(ang, 3, axis.normalized()) @ nrm
        bin_ = tangents[i].cross(nrm).normalized()
        nrm = bin_.cross(tangents[i]).normalized()
        ring = [p + (nrm * math.cos(2 * math.pi * k / segs) + bin_ * math.sin(2 * math.pi * k / segs))
                * r for k in range(segs)]
        rings.append(ring)
    if 'ba' not in kw:
        kw['ba'] = max(30.0, 360.0 / segs + 6.0)
    return loft(rings, cap0=cap, cap1=cap, **kw)


# --------------------------------------------------------------------------------------
# Object level operations
# --------------------------------------------------------------------------------------

def rot(axis, deg, pivot=(0.0, 0.0, 0.0)):
    p = Vector(pivot)
    ax = _AXV[axis] if isinstance(axis, str) else Vector(axis)
    return Matrix.Translation(p) @ Matrix.Rotation(math.radians(deg), 4, ax) @ Matrix.Translation(-p)


def xform(obj, M):
    obj.data.transform(M)
    obj.data.update()
    return obj


def move(obj, d):
    return xform(obj, Matrix.Translation(Vector(d)))


def copy_part(obj, M=None):
    new = obj.copy()
    new.data = obj.data.copy()
    new.name = _name('copy')
    bpy.context.scene.collection.objects.link(new)
    if M is not None:
        xform(new, M)
    return new


def mirror_x(obj, keep=True):
    """Mirrored copy across the X=0 plane (left/right symmetric details)."""
    new = copy_part(obj)
    new.data.transform(Matrix.Scale(-1.0, 4, (1, 0, 0)))
    new.data.flip_normals()
    new.data.update()
    if not keep:
        delete(obj)
    return new


def delete(obj):
    me = obj.data if obj.type == 'MESH' else None
    bpy.data.objects.remove(obj, do_unlink=True)
    if me is not None and me.users == 0:
        bpy.data.meshes.remove(me)


def apply_modifiers(obj):
    dg = bpy.context.evaluated_depsgraph_get()
    oe = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(oe, preserve_all_data_layers=True, depsgraph=dg)
    old = obj.data
    obj.modifiers.clear()
    obj.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return obj


def join(objs, **kw):
    """Merge several part objects into one (materials are merged by name)."""
    objs = [o for o in objs if o is not None]
    if not objs:
        return None
    bm = bmesh.new()
    mats = []
    for o in objs:
        me = o.data.copy()
        me.transform(o.matrix_world)
        local = []
        for m in me.materials:
            if m not in mats:
                mats.append(m)
            local.append(mats.index(m))
        nf = len(bm.faces)
        bm.from_mesh(me)
        bm.faces.ensure_lookup_table()
        for f in bm.faces[nf:]:
            f.material_index = local[f.material_index] if local else 0
        bpy.data.meshes.remove(me)
    first = objs[0]
    props = {k: first[k] for k in ('group', 'bw', 'bs', 'ba', 'wn', 'sharp') if k in first}
    if first.get('cutter'):
        props['group'] = None
    src = first.get('src', '?')
    props.update(kw)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    me = bpy.data.meshes.new(_name('join'))
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    me.shade_smooth()
    obj = bpy.data.objects.new(me.name, me)
    bpy.context.scene.collection.objects.link(obj)
    for o in objs:
        delete(o)
    tag(obj, **props)
    obj['src'] = src
    return obj


def bevel_now(obj, width=None, segments=None, angle=None):
    """Bake the part's bevel into its mesh right away (used before boolean cuts so the
    cut edges stay crisp and cheap). The part is then shaded smooth-by-angle."""
    bw = float(width if width is not None else obj.get('bw', DEFAULT_BW))
    bs = int(segments if segments is not None else obj.get('bs', 2))
    if not CTX.fp:
        bs = 1 if bw >= 0.0016 else 0
    ang = float(angle if angle is not None else obj.get('ba', 30.0))
    if bw > 0 and bs > 0:
        b = obj.modifiers.new('bevel', 'BEVEL')
        b.width = bw
        b.segments = bs
        b.limit_method = 'ANGLE'
        b.angle_limit = math.radians(ang)
        b.use_clamp_overlap = True
        b.loop_slide = True
        b.miter_outer = 'MITER_ARC'
        apply_modifiers(obj)
    obj['bw'] = 0.0
    # bevel steps are at most ~30 degrees; real corners (cuts) stay sharp
    obj['ba'] = 41.0
    return obj


def boolean(target, cutters, op='DIFFERENCE', solver='EXACT', pre_bevel=False):
    """Apply a boolean against one or more cutter objects (cutters are consumed).

    pre_bevel=True bevels the target first; the cut edges are then left sharp."""
    if not isinstance(cutters, (list, tuple)):
        cutters = [cutters]
    cutters = [c for c in cutters if c is not None]
    if not cutters:
        return target
    if pre_bevel and float(target.get('bw', 0.0)) > 0:
        bevel_now(target)
    cut = join(cutters, group=None) if len(cutters) > 1 else cutters[0]
    m = target.modifiers.new('bool', 'BOOLEAN')
    m.operation = op
    m.solver = solver
    m.object = cut
    if solver == 'EXACT':
        # joined cutters may overlap each other; without self intersection the exact
        # solver can classify everything as inside and return an empty mesh
        m.use_self = True
    before = len(target.data.polygons)
    apply_modifiers(target)
    delete(cut)
    me = target.data
    if before and not me.polygons:
        raise RuntimeError('boolean emptied part %s (%s)' % (target.name, target.get('src', '?')))
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=2e-6)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges[:])
    loose = [v for v in bm.verts if not v.link_faces]
    if loose:
        bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    return target


def set_material(obj, name):
    obj.data.materials.clear()
    obj.data.materials.append(material(name))
    for p in obj.data.polygons:
        p.material_index = 0
    return obj


# --------------------------------------------------------------------------------------
# Small reusable details
# --------------------------------------------------------------------------------------

def screw(pos, axis='X', sign=1.0, r=0.0021, h=0.0009, socket=0.0010, mat='steel_worn', **kw):
    """Socket head screw sitting on a surface whose outward normal is sign*axis."""
    if not CTX.fp:
        return None
    prof = [(0.0, -0.0004), (socket, -0.0004), (socket, h), (r * 0.82, h), (r, h * 0.45),
            (r, -0.0012), (0.0, -0.0012)]
    kw.setdefault('bw', 0.0)
    kw.setdefault('src', 'screw')
    return revolve(prof, CTX.seg(10), axis=axis, c=pos, sign=sign, mat=mat, **kw)


def pin(pos, length, r=0.0026, axis='X', mat='steel_worn', **kw):
    """Through pin showing a domed head on both sides."""
    a = length * 0.5
    prof = [(0.0, -a - 0.0006), (r * 0.7, -a - 0.0006), (r, -a), (r, a), (r * 0.7, a + 0.0006),
            (0.0, a + 0.0006)]
    kw.setdefault('bw', 0.0)
    kw.setdefault('src', 'pin')
    return revolve(prof, CTX.seg(12, 8), axis=axis, c=pos, mat=mat, **kw)


def picatinny(y0, y1, z0, pitch=0.010, tooth=0.0052, width=0.0212, h_base=0.0070,
              h_tooth=0.0040, mat='gunmetal', group='body', x=0.0):
    """Top rail standing on z0 between y0 and y1. Returns the height of the tooth tops.

    First-person: separate crossbar teeth with sharp edges on a slotted dovetail base.
    World: the teeth collapse into one continuous block."""
    hw = width * 0.5
    neck = hw * 0.74
    z1 = z0 + h_base
    sec = [(x - neck, z0), (x + neck, z0), (x + neck, z0 + 0.0025), (x + hw, z0 + 0.0048),
           (x + hw, z1), (x - hw, z1), (x - hw, z0 + 0.0048), (x - neck, z0 + 0.0025)]
    prism(sec, y1 - y0, axis='Y', at=(y0 + y1) * 0.5, mat=mat, group=group, bw=0.0006, bs=1,
          src='rail')
    tp = [(x - hw, z1 - 0.0004), (x + hw, z1 - 0.0004), (x + hw, z1 + 0.0016),
          (x + hw - 0.0017, z1 + h_tooth), (x - hw + 0.0017, z1 + h_tooth), (x - hw, z1 + 0.0016)]
    if CTX.fp:
        n = int((y1 - y0 - tooth) / pitch) + 1
        start = (y0 + y1) * 0.5 - (n - 1) * pitch * 0.5
        teeth = [prism(tp, tooth, axis='Y', at=start + i * pitch, mat=mat, group=group, bw=0.0,
                       src='rail') for i in range(n)]
        join(teeth, bw=0.0)
    else:
        prism(tp, y1 - y0 - 0.002, axis='Y', at=(y0 + y1) * 0.5, mat=mat, group=group, bw=0.0,
              src='rail')
    return z1 + h_tooth


def grip_axis(top, rake, length, t):
    """Point at fraction t down a pistol grip axis that leans back by `rake` degrees."""
    r = math.radians(rake)
    return Vector((top[0], top[1] - math.sin(r) * length * t, top[2] - math.cos(r) * length * t))


def pistol_grip(top, rake, length, stations, exp=3.0, n=24, **kw):
    """Loft a grip down a raked axis. stations: (t, half_width, half_depth, fore_offset)."""
    r = math.radians(rake)
    p = Vector((0.0, math.cos(r), -math.sin(r)))      # forward, perpendicular to the axis
    rings = []
    for t, a, b, off in stations:
        c = grip_axis(top, rake, length, t) + p * off
        rings.append(ring3(c, (1, 0, 0), p, superellipse(a, b, exp, CTX.seg(n, max(10, n // 2)))))
    kw.setdefault('ba', 50.0)
    return loft(rings, **kw)


def u_loop(p0, p1, drop, r=0.0022, mat='steel_worn', **kw):
    """Sling loop: a round bar leaving the surface at p0, dropping by `drop` (a vector)
    and returning at p1."""
    p0, p1, drop = Vector(p0), Vector(p1), Vector(drop)
    path = fillet_path([p0, p0 + drop, p1 + drop, p1], r * 3.0, n=4)
    kw.setdefault('bw', 0.0)
    return sweep(path, r, CTX.seg(10, 6), mat=mat, **kw)


def striped_band(c, r_in, r_out, a0, a1, pairs=8, twist=1.0, sub=3, rows=3,
                 mats=('paint_yellow', 'polymer_dark'), **kw):
    """Thin ring around a +Y axis through c whose outer face carries diagonal two-color
    stripes (hazard band). twist is the angular offset (radians) across the band."""
    c = Vector(c)
    n = pairs * 2 * sub
    bm = bmesh.new()

    def P(r, a, t):
        return c + Vector((r * math.cos(t), a, r * math.sin(t)))

    outer = []
    for j in range(rows):
        f = j / (rows - 1)
        off = twist * f
        outer.append([bm.verts.new(P(r_out, a0 + (a1 - a0) * f, off + 2 * math.pi * k / n))
                      for k in range(n)])
    inner0 = [bm.verts.new(P(r_in, a0, 2 * math.pi * k / n)) for k in range(n)]
    inner1 = [bm.verts.new(P(r_in, a1, twist + 2 * math.pi * k / n)) for k in range(n)]
    for j in range(rows - 1):
        A, B = outer[j], outer[j + 1]
        for k in range(n):
            k2 = (k + 1) % n
            f = bm.faces.new((A[k], A[k2], B[k2], B[k]))
            f.material_index = (k // sub) % 2
    for k in range(n):
        k2 = (k + 1) % n
        for quad in ((inner0[k2], inner0[k], inner1[k], inner1[k2]),
                     (inner0[k], inner0[k2], outer[0][k2], outer[0][k]),
                     (outer[-1][k], outer[-1][k2], inner1[k2], inner1[k])):
            f = bm.faces.new(quad)
            f.material_index = 1
    kw.setdefault('bw', 0.0)
    kw['mat'] = list(mats)
    return _finish(bm, kw)


def ribs(y0, y1, z0, z1, x, count, rib_w, rib_h, axis_dir='Z', **kw):
    """Row of rectangular ribs on a side face at x (used for grips and pads)."""
    out = []
    for i in range(count):
        t = (i + 0.5) / count
        if axis_dir == 'Z':
            zc = z0 + (z1 - z0) * t
            out.append(box((x, (y0 + y1) / 2, zc), (rib_h, y1 - y0, rib_w), **kw))
        else:
            yc = y0 + (y1 - y0) * t
            out.append(box((x, yc, (z0 + z1) / 2), (rib_h, rib_w, z1 - z0), **kw))
    return join(out)


# --------------------------------------------------------------------------------------
# Finalize: modifiers, bake per group, hierarchy, empties
# --------------------------------------------------------------------------------------

class Built:
    def __init__(self, wid, root, groups, empties, pivots, parents):
        self.id = wid
        self.root = root
        self.groups = groups
        self.empties = empties
        self.pivots = pivots
        self.parents = parents

    def tris(self):
        n = 0
        for o in self.groups.values():
            o.data.calc_loop_triangles()
            n += len(o.data.loop_triangles)
        return n


def _add_stack(o):
    me = o.data
    bw = float(o.get('bw', DEFAULT_BW))
    bs = int(o.get('bs', 2))
    if not CTX.fp:
        bs = 1 if bw >= 0.0016 else 0
    if bw > 0 and bs > 0:
        b = o.modifiers.new('bevel', 'BEVEL')
        b.width = bw
        b.segments = bs
        b.limit_method = 'ANGLE'
        b.angle_limit = math.radians(float(o.get('ba', 30.0)))
        b.use_clamp_overlap = True
        b.loop_slide = True
        b.harden_normals = False
        b.profile = 0.5
        b.miter_outer = 'MITER_ARC'
        wn = o.modifiers.new('wn', 'WEIGHTED_NORMAL')
        wn.mode = 'FACE_AREA'
        wn.weight = 80
        wn.thresh = 0.01
        wn.keep_sharp = True
    else:
        # unbeveled parts: smooth by angle, hard edges stay crisp
        me.set_sharp_from_angle(angle=math.radians(float(o.get('ba', 30.0))))
        if o.get('wn', 1):
            wn = o.modifiers.new('wn', 'WEIGHTED_NORMAL')
            wn.mode = 'FACE_AREA'
            wn.weight = 60
            wn.keep_sharp = True
    t = o.modifiers.new('tri', 'TRIANGULATE')
    t.quad_method = 'BEAUTY'
    t.ngon_method = 'BEAUTY'
    t.keep_custom_normals = True


def _bake(objs, name, pivot, stats=None):
    """Evaluate every part (all modifiers applied) and merge into one mesh, keeping the
    final per-corner normals as custom normals."""
    dg = bpy.context.evaluated_depsgraph_get()
    verts, faces, fmat, cnorm = [], [], [], []
    mats = []
    piv = Matrix.Translation(-Vector(pivot))
    for o in objs:
        oe = o.evaluated_get(dg)
        me = oe.to_mesh()
        if stats is not None:
            s = stats.setdefault(o.get('src', '?'), [0, 0])
            s[0] += len(me.polygons)
            s[1] += sum(1 for p in me.polygons if p.area < 1e-11)
        M = piv @ o.matrix_world
        Rn = M.to_3x3().inverted_safe().transposed()
        base = len(verts)
        verts.extend([tuple(M @ v.co) for v in me.vertices])
        local = []
        for m in me.materials:
            # evaluated meshes point at depsgraph copies; always keep the original ID
            m = m.original if m is not None else None
            if m not in mats:
                mats.append(m)
            local.append(mats.index(m))
        cn = me.corner_normals
        loops = me.loops
        for p in me.polygons:
            if p.area < 1e-10:
                continue    # zero-area slivers from clamped bevels and cuts (< 0.0001 mm2)
            idx = list(p.loop_indices)
            faces.append(tuple(base + loops[i].vertex_index for i in idx))
            fmat.append(local[p.material_index] if local else 0)
            for i in idx:
                n = Rn @ cn[i].vector
                n.normalize()
                cnorm.append(tuple(n))
        oe.to_mesh_clear()
    # drop vertices no face uses any more
    used = sorted({v for f in faces for v in f})
    remap = {old: new for new, old in enumerate(used)}
    verts = [verts[i] for i in used]
    faces = [tuple(remap[v] for v in f) for f in faces]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    for m in mats:
        me.materials.append(m)
    me.polygons.foreach_set('material_index', fmat)
    me.shade_smooth()
    me.normals_split_custom_set(cnorm)
    me.update()
    obj = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def new_empty(name, loc, parent=None, size=0.01):
    e = bpy.data.objects.new(name, None)
    e.empty_display_type = 'PLAIN_AXES'
    e.empty_display_size = size
    bpy.context.scene.collection.objects.link(e)
    if parent is not None:
        e.parent = parent
    e.location = Vector(loc)
    return e


def finalize(wid, pivots=None, parents=None, empties=None):
    """Bake all parts into group meshes under a root empty named wid."""
    pivots = {k: Vector(v) for k, v in (pivots or {}).items()}
    parents = dict(parents or {})
    empties = {k: Vector(v) for k, v in (empties or {}).items()}
    leftovers = [o for o in bpy.context.scene.objects if o.get('cutter')]
    for o in leftovers:
        delete(o)
    parts = [o for o in bpy.context.scene.objects if o.type == 'MESH' and 'group' in o]
    groups = {}
    for o in parts:
        groups.setdefault(o['group'], []).append(o)
    for o in parts:
        _add_stack(o)
    # rename part objects so the final names are free
    for o in parts:
        o.name = 'tmp_' + o.name
    root = new_empty(wid, (0, 0, 0), None, size=0.05)
    made = {}
    order = []

    def visit(g):
        if g in order:
            return
        p = parents.get(g)
        if p and p in groups:
            visit(p)
        order.append(g)

    for g in groups:
        visit(g)
    stats = {}
    for g in order:
        piv = pivots.get(g, Vector((0, 0, 0)))
        obj = _bake(groups[g], g, piv, stats)
        made[g] = obj
        p = parents.get(g)
        if p and p in made:
            obj.parent = made[p]
            obj.location = piv - pivots.get(p, Vector((0, 0, 0)))
        else:
            obj.parent = root
            obj.location = piv
    for o in parts:
        delete(o)
    for name, loc in empties.items():
        new_empty(name, loc, root)
    bpy.context.view_layer.update()
    top = sorted(stats.items(), key=lambda kv: -kv[1][0])
    log(wid, 'lod', CTX.lod, 'tris by part:',
        ', '.join('%s %d%s' % (k, v[0], (' (%d degenerate)' % v[1]) if v[1] else '')
                  for k, v in top))
    return Built(wid, root, made, empties, pivots, parents)


# --------------------------------------------------------------------------------------
# Checks
# --------------------------------------------------------------------------------------

def mesh_report(built):
    """Basic hygiene numbers: triangles, loose verts, degenerate faces, n-gons."""
    out = {}
    for g, o in built.groups.items():
        me = o.data
        bm = bmesh.new()
        bm.from_mesh(me)
        loose = sum(1 for v in bm.verts if not v.link_faces)
        degenerate = sum(1 for f in bm.faces if f.calc_area() < 1e-11)
        ngons = sum(1 for f in bm.faces if len(f.verts) > 3)
        out[g] = dict(tris=len(bm.faces), loose=loose, degenerate=degenerate, ngons=ngons)
        bm.free()
    return out


def check_sightline(built, sight, rear_y, front_y, tol=0.0008):
    """Ray-cast along +Y from the sight empty to confirm the iron sights line up.

    Returns a dict: first hit along the exact line (should be beyond the rear sight,
    i.e. through the aperture or notch), the hit just below the line (should be the
    front post) and the hit just above (should clear the front post)."""
    scene = bpy.context.scene
    dg = bpy.context.evaluated_depsgraph_get()
    s = Vector(sight)
    res = {}
    for label, dz in (('on_line', 0.0), ('below', -tol), ('above', tol)):
        hit, loc, nrm, idx, obj, mat = scene.ray_cast(dg, s + Vector((0, 0, dz)), Vector((0, 1, 0)))
        res[label] = (round(loc.y, 4) if hit else None, obj.name if hit else None)
    ok_line = res['on_line'][0] is None or res['on_line'][0] > rear_y + 0.004
    ok_below = res['below'][0] is not None and abs(res['below'][0] - front_y) < 0.03
    ok_above = res['above'][0] is None or res['above'][0] > front_y + 0.01
    res['ok'] = bool(ok_line and ok_below and ok_above)
    return res


def _hit_material(obj, idx):
    try:
        me = obj.data
        m = me.materials[me.polygons[idx].material_index]
        return m.name if m is not None else None
    except (AttributeError, IndexError):
        return None


def check_optic(built, sight, ocular_y, objective_y, r_test=0.004, glass='glass_dark'):
    """Scoped weapons: rays from the eye point along +Y (on the axis and offset by r_test
    up, down, left and right) must land on the eyepiece glass, and a ray shot back along
    the same line from in front of the scope must land on the objective glass. Both
    lenses are then centered on the line of sight."""
    scene = bpy.context.scene
    dg = bpy.context.evaluated_depsgraph_get()
    s = Vector(sight)
    fwd = Vector((0, 1, 0))
    res = {}
    ok = True
    for label, d in (('axis', (0, 0, 0)), ('up', (0, 0, r_test)), ('down', (0, 0, -r_test)),
                     ('left', (-r_test, 0, 0)), ('right', (r_test, 0, 0))):
        hit, loc, nrm, idx, obj, mat = scene.ray_cast(dg, s + Vector(d), fwd)
        name = _hit_material(obj, idx) if hit else None
        res[label] = (round(loc.y, 4) if hit else None, name)
        ok = ok and hit and name == glass and abs(loc.y - ocular_y) < 0.004
    hit, loc, nrm, idx, obj, mat = scene.ray_cast(dg, Vector((s.x, objective_y + 0.5, s.z)), -fwd)
    name = _hit_material(obj, idx) if hit else None
    res['objective'] = (round(loc.y, 4) if hit else None, name)
    ok = ok and hit and name == glass and abs(loc.y - objective_y) < 0.004
    res['ok'] = bool(ok)
    return res


# --------------------------------------------------------------------------------------
# Export and inspection
# --------------------------------------------------------------------------------------

def export_glb(built, path):
    bpy.ops.object.select_all(action='DESELECT')
    objs = [built.root] + list(built.root.children_recursive)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = built.root
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_extras=False,
        export_normals=True,
        export_tangents=False,
        export_texcoords=False,
        export_vertex_color='NONE',
        export_morph=False,
        export_skins=False,
    )
    return path


def read_glb_json(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    assert magic == b'glTF', 'not a GLB file'
    clen, ctype = struct.unpack_from('<II', data, 12)
    return json.loads(data[20:20 + clen].decode('utf-8'))


def b2g(v):
    """Blender (x, y, z) -> glTF / three.js (x, z, -y)."""
    return [round(v[0], 5), round(v[2], 5), round(-v[1], 5)]


def inspect_glb(path):
    """Re-import a GLB into an empty scene and report what the game will get."""
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=path)
    bpy.context.view_layer.update()
    objs = list(bpy.context.scene.objects)
    tris = 0
    meshes = {}
    mats = []
    lo = Vector((1e9, 1e9, 1e9))
    hi = Vector((-1e9, -1e9, -1e9))
    for o in objs:
        if o.type != 'MESH':
            continue
        me = o.data
        me.calc_loop_triangles()
        nt = len(me.loop_triangles)
        tris += nt
        meshes[o.name] = nt
        for m in me.materials:
            if m and m.name not in mats:
                mats.append(m.name)
        M = o.matrix_world
        for v in me.vertices:
            w = M @ v.co
            lo = Vector((min(lo.x, w.x), min(lo.y, w.y), min(lo.z, w.z)))
            hi = Vector((max(hi.x, w.x), max(hi.y, w.y), max(hi.z, w.z)))
    empties = {}
    for o in objs:
        if o.type == 'EMPTY' and o.parent is not None:
            empties[o.name] = b2g(o.matrix_world.translation)
    roots = [o.name for o in objs if o.parent is None]
    g_lo = b2g(lo)
    g_hi = b2g(hi)
    bb_min = [min(g_lo[i], g_hi[i]) for i in range(3)]
    bb_max = [max(g_lo[i], g_hi[i]) for i in range(3)]
    size = [round(bb_max[i] - bb_min[i], 4) for i in range(3)]
    return dict(tris=tris, meshes=meshes, materials=sorted(mats), empties=empties, roots=roots,
                bbox_min=bb_min, bbox_max=bb_max, bbox_size=size)


def glb_counts(path):
    """Triangle count and node names straight from the GLB JSON chunk."""
    j = read_glb_json(path)
    tris = 0
    for mesh in j.get('meshes', []):
        for prim in mesh['primitives']:
            if 'indices' in prim:
                tris += j['accessors'][prim['indices']]['count'] // 3
            else:
                tris += j['accessors'][prim['attributes']['POSITION']]['count'] // 3
    nodes = [n.get('name') for n in j.get('nodes', [])]
    return tris, nodes, j


# --------------------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------------------

def setup_gpu():
    """Enable OptiX (or CUDA) for Cycles if present, otherwise stay on the CPU."""
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
    except KeyError:
        return 'CPU'
    for kind in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        try:
            prefs.refresh_devices()
        except Exception:
            prefs.get_devices()
        found = False
        for d in prefs.devices:
            d.use = (d.type == kind)
            found = found or d.type == kind
        if found:
            return kind
    prefs.compute_device_type = 'NONE'
    return 'CPU'


LOOK = 'AgX - Medium High Contrast'
EXPOSURE = 0.0
KEY = dict(key=52.0, rim=95.0, fill=22.0, top=14.0)


def setup_render(samples=96, res=(1600, 900)):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    kind = setup_gpu()
    scene.cycles.device = 'GPU' if kind != 'CPU' else 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.01
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = 'OPTIX' if kind == 'OPTIX' else 'OPENIMAGEDENOISE'
    except TypeError:
        pass
    scene.cycles.max_bounces = 8
    scene.cycles.glossy_bounces = 4
    scene.cycles.transparent_max_bounces = 4
    scene.cycles.caustics_reflective = False
    scene.cycles.caustics_refractive = False
    scene.cycles.blur_glossy = 0.5
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.color_depth = '8'
    vs = scene.view_settings
    try:
        vs.view_transform = 'AgX'
    except TypeError:
        vs.view_transform = 'Filmic'
    # the look enum is filled at run time, so assign by name and fall back quietly
    for want in (LOOK, 'AgX - Medium High Contrast', 'Medium High Contrast'):
        try:
            vs.look = want
            break
        except TypeError:
            continue
    vs.exposure = EXPOSURE
    vs.gamma = 1.0
    return kind


def _world(color=(0.004, 0.004, 0.0044), strength=1.0):
    scene = bpy.context.scene
    w = scene.world or bpy.data.worlds.new('studio_world')
    scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (color[0], color[1], color[2], 1.0)
    bg.inputs['Strength'].default_value = strength
    return w


def _studio_mat(name, color, rough):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (color[0], color[1], color[2], 1.0)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = 0.0
    return m


def look_at(obj, target, up=Vector((0, 0, 1))):
    eye = obj.location
    f = (Vector(target) - eye).normalized()
    r = f.cross(up)
    if r.length < 1e-6:
        r = f.cross(Vector((0, 1, 0)))
    r.normalize()
    u = r.cross(f)
    M = Matrix(((r.x, u.x, -f.x), (r.y, u.y, -f.y), (r.z, u.z, -f.z)))
    obj.rotation_euler = M.to_euler()


def area_light(name, loc, target, size, size_y, energy, color=(1.0, 1.0, 1.0), spread=180.0):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.shape = 'RECTANGLE'
    ld.size = size
    ld.size_y = size_y
    ld.energy = energy
    ld.color = color
    ld.spread = math.radians(spread)
    lo = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(lo)
    lo.location = Vector(loc)
    look_at(lo, target)
    lo['studio'] = 1
    return lo


def world_points(objs):
    pts = []
    for o in objs:
        if o.type != 'MESH':
            continue
        M = o.matrix_world
        pts.extend([M @ v.co for v in o.data.vertices])
    return pts


def _cyclorama(center_xy, floor_z, facing, width=12.0, depth=5.0, height=5.0, radius=1.2, back=2.0):
    """Seamless floor-to-wall sweep. facing: horizontal unit vector from the subject
    toward the camera; the wall stands `back` meters behind the subject."""
    prof = [(-depth, 0.0), (back, 0.0), (back, height)]
    prof = fillet(prof + [(-depth, height)], [0, radius, 0, 0], n=16)
    # keep only the floor + curve + wall (drop the closing top-left corner)
    prof = [p for p in prof if not (abs(p[0] + depth) < 1e-6 and abs(p[1] - height) < 1e-6)]
    bm = bmesh.new()
    fwd = -Vector((facing.x, facing.y, 0)).normalized()   # from subject away from camera
    side = Vector((-fwd.y, fwd.x, 0))
    base = Vector((center_xy[0], center_xy[1], floor_z))
    rows = []
    for s in (-width / 2, width / 2):
        rows.append([bm.verts.new(base + fwd * u + Vector((0, 0, v)) + side * s) for u, v in prof])
    for i in range(len(prof) - 1):
        bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
    me = bpy.data.meshes.new('cyclorama')
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    o = bpy.data.objects.new('cyclorama', me)
    bpy.context.scene.collection.objects.link(o)
    me.materials.append(_studio_mat('studio_backdrop', (0.0075, 0.0075, 0.008), 0.5))
    o['studio'] = 1
    return o


def _fit_perspective(cam_obj, pts, target, direction, lens, aspect, margin):
    import numpy as np
    d = Vector(direction).normalized()
    f = -d
    r = f.cross(Vector((0, 0, 1))).normalized()
    u = r.cross(f)
    P = np.array([tuple(p) for p in pts], dtype=np.float64)
    T = np.array(tuple(target))
    rel = P - T
    xr = rel @ np.array(tuple(r))
    yu = rel @ np.array(tuple(u))
    zf = rel @ np.array(tuple(f))
    cam = cam_obj.data
    cam.lens = lens
    cam.sensor_fit = 'HORIZONTAL'
    cam.sensor_width = 36.0
    tan_h = (cam.sensor_width * 0.5) / lens
    tan_v = tan_h / aspect
    lo_d, hi_d = 0.05, 50.0
    for _ in range(60):
        mid = 0.5 * (lo_d + hi_d)
        z = zf + mid
        if np.any(z <= 0.01):
            lo_d = mid
            continue
        x = xr / z
        y = yu / z
        hw = (x.max() - x.min()) * 0.5
        hh = (y.max() - y.min()) * 0.5
        if hw <= tan_h * margin and hh <= tan_v * margin:
            hi_d = mid
        else:
            lo_d = mid
    dist = hi_d
    z = zf + dist
    x = xr / z
    y = yu / z
    cx = (x.max() + x.min()) * 0.5
    cy = (y.max() + y.min()) * 0.5
    cam_obj.location = Vector(target) + d * dist
    look_at(cam_obj, target)
    cam.shift_x = cx / (2 * tan_h)
    cam.shift_y = cy / (2 * tan_h)
    return dist


def clear_studio():
    for o in list(bpy.data.objects):
        if o.get('studio'):
            data = o.data
            bpy.data.objects.remove(o, do_unlink=True)
            if data is not None and getattr(data, 'users', 1) == 0:
                if isinstance(data, bpy.types.Mesh):
                    bpy.data.meshes.remove(data)
                elif isinstance(data, bpy.types.Light):
                    bpy.data.lights.remove(data)
                elif isinstance(data, bpy.types.Camera):
                    bpy.data.cameras.remove(data)


def studio_lights(target, facing, scale=1.0, key=1.0):
    """Soft key (camera left, high), rim (behind, camera right) and a weak fill
    (camera right, low). Lights use a limited spread so the backdrop stays dark."""
    t = Vector(target)
    h = Vector((facing.x, facing.y, 0)).normalized()   # subject -> camera, horizontal
    right = Vector((-h.y, h.x, 0))                     # camera right
    s = scale
    up = Vector((0, 0, 1))
    area_light('key', t + (h * 1.15 - right * 1.10 + up * 1.45) * s, t,
               1.4 * s, 1.0 * s, KEY['key'] * key * s * s, spread=75.0)
    area_light('rim', t + (-h * 1.45 + right * 0.95 + up * 0.95) * s, t,
               2.2 * s, 0.30 * s, KEY['rim'] * key * s * s, color=(0.90, 0.95, 1.0), spread=55.0)
    area_light('fill', t + (h * 1.55 + right * 1.45 + up * 0.15) * s, t,
               2.0 * s, 1.5 * s, KEY['fill'] * key * s * s, color=(1.0, 0.97, 0.93), spread=90.0)
    area_light('top', t + (up * 1.7 + h * 0.15) * s, t,
               2.0 * s, 0.55 * s, KEY['top'] * key * s * s, spread=45.0)


def render_showcase(built, path, yaw=-35.0, pitch=13.0, side='left', lens=70.0, samples=96,
                    margin=0.86, float_height=None):
    """Three-quarter render of a built weapon on a dark-gray studio sweep."""
    clear_studio()
    scene = bpy.context.scene
    setup_render(samples=samples)
    _world()
    objs = [o for o in built.root.children_recursive if o.type == 'MESH']
    pts = world_points(objs)
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    zs = [p.z for p in pts]
    lo = Vector((min(xs), min(ys), min(zs)))
    hi = Vector((max(xs), max(ys), max(zs)))
    center = (lo + hi) * 0.5
    length = max(hi.y - lo.y, 0.2)
    # camera direction (from the weapon toward the camera): side 'left' puts the camera on
    # the weapon's -X side; yaw turns it from the pure side view toward the muzzle (+Y)
    s = -1.0 if side == 'left' else 1.0
    yaw_r = math.radians(yaw)
    pitch_r = math.radians(pitch)
    hdir = Vector((s * math.cos(yaw_r), math.sin(yaw_r), 0.0))
    direction = Vector((hdir.x * math.cos(pitch_r), hdir.y * math.cos(pitch_r), math.sin(pitch_r)))
    cam_data = bpy.data.cameras.new('cam')
    cam = bpy.data.objects.new('cam', cam_data)
    cam['studio'] = 1
    scene.collection.objects.link(cam)
    scene.camera = cam
    aspect = scene.render.resolution_x / scene.render.resolution_y
    _fit_perspective(cam, pts, center, direction, lens, aspect, margin)
    cam_data.clip_start = 0.01
    cam_data.clip_end = 100.0
    gap = float_height if float_height is not None else 0.16 * length + 0.05
    floor_z = lo.z - gap
    _cyclorama((center.x, center.y), floor_z, hdir, back=max(0.9, length * 0.9), radius=0.8)
    studio_lights(center, hdir, scale=max(0.6, length * 0.9))
    scene.render.filepath = path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    clear_studio()
    return path
