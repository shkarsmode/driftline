"""
DRIFTLINE legends - shared helpers for the procedural character builds.

Blender 4.5 LTS, bpy only, no external assets. The legend scripts in tools/blender/legends/
import this module; see tools/blender/legends/README.md for how to run them.

Spaces
  Blender modeling space: +Z up, meters, the character faces -Y and its left side is +X.
  The glTF exporter (export_yup=True) maps (x, y, z) -> (x, z, -y): in three.js the
  character faces +Z, +Y is up and its left side is +X (the right hand is on -X).

What lives here
  * the armory geometry builders (prism, revolve, loft, sweep, profile helpers ...),
    imported read-only from tools/blender/weapons/common.py and re-exported;
  * palette materials from sRGB hex codes;
  * per-group baking of rigid parts into one mesh per bone (bevel, weighted normals,
    triangulate; the final normals are kept as custom normals);
  * armature construction with explicit bone frames, FK and two-bone IK pose math, clip
    keying on bones (and on extra nodes such as a spinning reel), NLA setup, GLB export;
  * GLB post-processing (closing a loop at a fractional duration, pruning) and a numpy
    glTF evaluator that plays the exported clips the way three.js does, for verification;
  * studio renders on a gray sweep in the style of the armory showcase renders.
"""

import json
import math
import os
import struct
import sys

sys.dont_write_bytecode = True   # never leave __pycache__ folders next to the tool scripts

import bmesh  # noqa: E402
import bpy  # noqa: E402
import numpy as np  # noqa: E402
from mathutils import Euler, Matrix, Quaternion, Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))


def _armory_common():
    """Import the armory helpers (tools/blender/weapons/common.py) without modifying them."""
    for d in (os.path.join(HERE, 'weapons'), HERE):
        if os.path.exists(os.path.join(d, 'common.py')):
            if d not in sys.path:
                sys.path.append(d)
            import common
            return common
    raise ImportError('tools/blender/weapons/common.py not found')


W = _armory_common()

# geometry builders and profile helpers shared with the armory (see weapons/common.py)
from common import (arc, box, boolean, chamfer_rect, circle, copy_part, cyl,  # noqa: E402,F401
                    dedupe, delete, fillet, fillet_path, join, loft, mirror_x, move,
                    offset_poly, prism, rect, revolve, ring3, rot, rrect, stadium,
                    superellipse, sweep, tag, tube, xform, xform2)

FPS = 30
CHAR_BW = 0.004     # default bevel width for character parts (m)


def log(*args):
    print('[legends]', *args, flush=True)


# --------------------------------------------------------------------------------------
# Scene
# --------------------------------------------------------------------------------------

def reset_scene():
    """Empty the file: objects, meshes, materials, armatures, actions, lights, cameras."""
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.curves, bpy.data.lights,
                 bpy.data.cameras, bpy.data.armatures, bpy.data.actions, bpy.data.node_groups):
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
    scene.render.fps = FPS
    scene.render.fps_base = 1.0
    scene.frame_set(0)


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


# --------------------------------------------------------------------------------------
# Materials
# --------------------------------------------------------------------------------------

def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hex_linear(h):
    h = h.lstrip('#')
    return tuple(srgb_to_linear(int(h[i:i + 2], 16) / 255.0) for i in (0, 2, 4))


def make_material(name, hex_color, metallic=0.0, roughness=0.5, emission=None, strength=1.0):
    """Principled BSDF material from an sRGB hex color (glTF: baseColorFactor is linear)."""
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    col = hex_linear(hex_color)
    b.inputs['Base Color'].default_value = (col[0], col[1], col[2], 1.0)
    b.inputs['Metallic'].default_value = metallic
    b.inputs['Roughness'].default_value = roughness
    if emission:
        e = hex_linear(emission)
        b.inputs['Emission Color'].default_value = (e[0], e[1], e[2], 1.0)
        b.inputs['Emission Strength'].default_value = strength
    # viewport / workbench colors for the QA contact sheets
    m.diffuse_color = (col[0], col[1], col[2], 1.0)
    m.metallic = metallic
    m.roughness = roughness
    return m


# --------------------------------------------------------------------------------------
# Frames
# --------------------------------------------------------------------------------------

def frame(origin, x, y):
    """4x4 matrix with the given origin, primary axis y and x hint (z = x cross y)."""
    y = Vector(y).normalized()
    x = Vector(x)
    x = (x - y * x.dot(y)).normalized()
    z = x.cross(y).normalized()
    M = Matrix.Identity(4)
    for i in range(3):
        M[i][0], M[i][1], M[i][2], M[i][3] = x[i], y[i], z[i], origin[i]
    return M


def basis(x, y, z):
    return Matrix(((x[0], y[0], z[0]), (x[1], y[1], z[1]), (x[2], y[2], z[2])))


def place(objs, M):
    """Transform freshly built part objects (geometry in local coordinates) by M."""
    for o in objs if isinstance(objs, (list, tuple)) else [objs]:
        if o is not None:
            xform(o, M)
    return objs


MIRROR_X = Matrix.Scale(-1.0, 4, (1.0, 0.0, 0.0))


def mirrored(obj, M=None):
    """Mirror a part across its local X=0 plane in place (left/right twin of a part)."""
    me = obj.data
    me.transform(MIRROR_X if M is None else M @ MIRROR_X @ M.inverted())
    me.flip_normals()
    me.update()
    return obj


# --------------------------------------------------------------------------------------
# Modifier stack and baking
# --------------------------------------------------------------------------------------

def add_stack(o):
    """Bevel (angle limited) + weighted normals + triangulate, like the armory stack but with
    character-scale defaults."""
    me = o.data
    bw = float(o.get('bw', CHAR_BW))
    bs = int(o.get('bs', 2))
    ba = float(o.get('ba', 30.0))
    if bw > 0 and bs > 0:
        b = o.modifiers.new('bevel', 'BEVEL')
        b.width = bw
        b.segments = bs
        b.limit_method = 'ANGLE'
        b.angle_limit = math.radians(ba)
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
        me.set_sharp_from_angle(angle=math.radians(ba))
        if o.get('wn', 1):
            wn = o.modifiers.new('wn', 'WEIGHTED_NORMAL')
            wn.mode = 'FACE_AREA'
            wn.weight = 60
            wn.keep_sharp = True
    t = o.modifiers.new('tri', 'TRIANGULATE')
    t.quad_method = 'BEAUTY'
    t.ngon_method = 'BEAUTY'
    t.keep_custom_normals = True


def bake(objs, name, to_local=None, stats=None):
    """Evaluate the parts (modifiers applied) and merge them into one mesh object.

    to_local maps world space into the target object's local space; the final per-corner
    normals are written as custom normals so the shading survives the merge."""
    to_local = Matrix.Identity(4) if to_local is None else to_local
    dg = bpy.context.evaluated_depsgraph_get()
    verts, faces, fmat, cnorm, mats = [], [], [], [], []
    for o in objs:
        oe = o.evaluated_get(dg)
        me = oe.to_mesh()
        M = to_local @ o.matrix_world
        Rn = M.to_3x3().inverted_safe().transposed()
        base = len(verts)
        verts.extend([tuple(M @ v.co) for v in me.vertices])
        local = []
        for m in me.materials:
            m = m.original if m is not None else None
            if m not in mats:
                mats.append(m)
            local.append(mats.index(m))
        cn = me.corner_normals
        loops = me.loops
        nf = 0
        for p in me.polygons:
            if p.area < 1e-11:
                continue
            idx = list(p.loop_indices)
            faces.append(tuple(base + loops[i].vertex_index for i in idx))
            fmat.append(local[p.material_index] if local else 0)
            for i in idx:
                n = Rn @ cn[i].vector
                n.normalize()
                cnorm.append(tuple(n))
            nf += 1
        if stats is not None:
            key = o.get('src', '?')
            stats[key] = stats.get(key, 0) + nf
        oe.to_mesh_clear()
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
    link(obj)
    return obj


def bake_groups(prefix, frames, parents=None, stats=None):
    """Bake every tagged part into one mesh per group.

    frames: group -> 4x4 world matrix of the group's mesh origin (a bone rest frame or any
    other frame). Returns group -> object (placed at its frame, not parented yet)."""
    parts = [o for o in bpy.context.scene.objects if o.type == 'MESH' and 'group' in o]
    for o in [o for o in bpy.context.scene.objects if o.get('cutter')]:
        delete(o)
    groups = {}
    for o in parts:
        groups.setdefault(o['group'], []).append(o)
    for o in parts:
        add_stack(o)
    made = {}
    for g, objs in groups.items():
        if g not in frames:
            raise KeyError('no frame for group %s' % g)
        F = frames[g]
        st = {} if stats is not None else None
        obj = bake(objs, prefix + g, F.inverted(), st)
        obj.matrix_world = F
        made[g] = obj
        if stats is not None:
            stats[g] = st
    for o in parts:
        delete(o)
    return made


def tri_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


# --------------------------------------------------------------------------------------
# Armature
# --------------------------------------------------------------------------------------

def build_armature(name, bones):
    """bones: list of dicts (name, parent, head, tail, z) in armature space. z is the
    direction the bone's local Z axis should face (the roll)."""
    data = bpy.data.armatures.new(name)
    arm = link(bpy.data.objects.new(name, data))
    vl = bpy.context.view_layer
    for o in vl.objects:
        o.select_set(False)
    vl.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    eb = data.edit_bones
    for b in bones:
        e = eb.new(b['name'])
        e.head = Vector(b['head'])
        e.tail = Vector(b['tail'])
        e.align_roll(Vector(b['z']))
        e.use_deform = True
    for b in bones:
        if b.get('parent'):
            eb[b['name']].parent = eb[b['parent']]
            eb[b['name']].use_connect = False
    bpy.ops.object.mode_set(mode='OBJECT')
    data.display_type = 'STICK'
    return arm


def parent_to_bone(obj, arm, bone, world=None):
    """Parent a mesh or empty to a bone, keeping (or setting) its world matrix."""
    W_ = obj.matrix_world.copy() if world is None else Matrix(world)
    obj.parent = arm
    obj.parent_type = 'BONE'
    obj.parent_bone = bone
    obj.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    obj.matrix_world = W_
    bpy.context.view_layer.update()
    return obj


def new_empty(name, M, size=0.03):
    e = link(bpy.data.objects.new(name, None))
    e.empty_display_type = 'PLAIN_AXES'
    e.empty_display_size = size
    e.matrix_world = M
    return e


# --------------------------------------------------------------------------------------
# Pose math (mirrors Blender's pose evaluation: G = G_parent @ rest_parent^-1 @ rest @ basis)
# --------------------------------------------------------------------------------------

def q_euler(x=0.0, y=0.0, z=0.0, order='XYZ'):
    """Quaternion from Euler angles in degrees (bone-local axes)."""
    return Euler((math.radians(x), math.radians(y), math.radians(z)), order).to_quaternion()


def q_axis(axis, deg):
    return Quaternion(Vector(axis).normalized(), math.radians(deg))


class Rig:
    def __init__(self, arm):
        self.arm = arm
        bones = arm.data.bones
        self.order = []
        seen = set()

        def visit(b):
            if b.name in seen:
                return
            if b.parent:
                visit(b.parent)
            seen.add(b.name)
            self.order.append(b.name)

        for b in bones:
            visit(b)
        self.parent = {b.name: (b.parent.name if b.parent else None) for b in bones}
        self.rest = {b.name: b.matrix_local.copy() for b in bones}
        self.length = {b.name: b.length for b in bones}
        self.rel = {}
        for n in self.order:
            p = self.parent[n]
            self.rel[n] = (self.rest[p].inverted() @ self.rest[n]) if p else self.rest[n].copy()
        self.children = {n: [c for c in self.order if self.parent[c] == n] for n in self.order}

    def pose(self):
        return Pose(self)


class Pose:
    def __init__(self, rig):
        self.rig = rig
        self.q = {n: Quaternion() for n in rig.order}
        self.t = {n: Vector((0.0, 0.0, 0.0)) for n in rig.order}
        self.extra = {}      # name -> Quaternion for non-bone animated nodes
        self._G = {}

    def copy(self):
        p = Pose(self.rig)
        p.q = {k: v.copy() for k, v in self.q.items()}
        p.t = {k: v.copy() for k, v in self.t.items()}
        p.extra = {k: v.copy() for k, v in self.extra.items()}
        return p

    def _dirty(self):
        self._G = {}

    def rot(self, name, q):
        """Set a bone's local rotation (relative to its rest frame)."""
        self.q[name] = q.copy()
        self._dirty()
        return self

    def turn(self, name, q):
        """Compose an extra local rotation on top of the current one."""
        self.q[name] = self.q[name] @ q
        self._dirty()
        return self

    def loc(self, name, v):
        """Set a bone's local translation (in its rest frame, meters)."""
        self.t[name] = Vector(v)
        self._dirty()
        return self

    def G(self, name):
        M = self._G.get(name)
        if M is not None:
            return M
        p = self.rig.parent[name]
        basis_m = Matrix.Translation(self.t[name]) @ self.q[name].to_matrix().to_4x4()
        M = (self.G(p) @ self.rig.rel[name] if p else self.rig.rel[name]) @ basis_m
        self._G[name] = M
        return M

    def head(self, name):
        return self.G(name).translation.copy()

    def tail(self, name):
        return self.G(name) @ Vector((0.0, self.rig.length[name], 0.0))

    def axes(self, name):
        R = self.G(name).to_3x3()
        return R.col[0].copy(), R.col[1].copy(), R.col[2].copy()

    def unposed(self, name):
        """Global matrix the bone would have with an identity local basis."""
        p = self.rig.parent[name]
        return self.G(p) @ self.rig.rel[name] if p else self.rig.rel[name].copy()

    def set_world_rot(self, name, R3):
        """Choose the bone's local rotation so its global rotation becomes R3 (3x3)."""
        U = self.unposed(name).to_3x3()
        q = (U.inverted() @ R3).to_quaternion()
        q.normalize()
        self.q[name] = q
        self._dirty()
        return self

    def set_world_loc(self, name, pos):
        """Translate a bone (in its parent's frame) so its head lands on pos."""
        U = self.unposed(name)
        local = U.inverted() @ Vector(pos)
        # basis = T(t) @ R, the head is U @ t
        self.t[name] = local
        self._dirty()
        return self

    def aim(self, name, y_dir, z_hint):
        """Point the bone's Y axis along y_dir with its Z axis toward z_hint (world)."""
        y = Vector(y_dir).normalized()
        z = Vector(z_hint)
        z = (z - y * z.dot(y))
        if z.length < 1e-6:
            z = y.orthogonal()
        z.normalize()
        x = y.cross(z)
        return self.set_world_rot(name, basis(x, y, z))


def ik_two_bone(pose, upper, lower, target, pole, flex_sign=1.0, max_reach=0.9995):
    """Analytic two-bone IK for a hinge joint (elbow or knee).

    The joint bends toward `pole`. Both segments share the hinge axis (local X); the lower
    bone ends up with a pure X rotation relative to the upper one. flex_sign=+1 when
    flexion is a positive rotation about X (arms), -1 when negative (legs).
    Returns the distance by which the end effector misses the target (0 if reachable)."""
    rig = pose.rig
    H = pose.unposed(upper).translation.copy()
    L1 = rig.length[upper]
    L2 = rig.length[lower]
    target = Vector(target)
    d = target - H
    D0 = d.length
    dn = d.normalized() if D0 > 1e-9 else Vector((0, 0, -1))
    D = min(max(D0, abs(L1 - L2) + 1e-4), (L1 + L2) * max_reach)
    ca = (L1 * L1 + D * D - L2 * L2) / (2.0 * L1 * D)
    a = math.acos(max(-1.0, min(1.0, ca)))
    pole = Vector(pole)
    pp = pole - dn * pole.dot(dn)
    if pp.length < 1e-6:
        pp = dn.orthogonal()
    pp.normalize()
    u = dn * math.cos(a) + pp * math.sin(a)
    K = H + u * L1
    E = H + dn * D
    lo = (E - K).normalized()
    n = u.cross(lo)
    if n.length < 1e-7:
        n = u.cross(pp)
    n.normalize()
    X = n * flex_sign
    pose.set_world_rot(upper, basis(X, u, X.cross(u)))
    pose.set_world_rot(lower, basis(X, lo, X.cross(lo)))
    return (target - E).length


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3.0 - 2.0 * t)


def smootherstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def hermite(p0, p1, m0, m1, s):
    s2, s3 = s * s, s * s * s
    return (p0 * (2 * s3 - 3 * s2 + 1) + m0 * (s3 - 2 * s2 + s) + p1 * (-2 * s3 + 3 * s2)
            + m1 * (s3 - s2))


def envelope(t, t0, t1, t2, t3):
    """0 before t0, eases to 1 by t1, holds, eases back to 0 between t2 and t3."""
    if t <= t0 or t >= t3:
        return 0.0
    if t < t1:
        return smoothstep((t - t0) / max(1e-9, t1 - t0))
    if t <= t2:
        return 1.0
    return 1.0 - smoothstep((t - t2) / max(1e-9, t3 - t2))


def keyframe_track(times, values, t, ease=smoothstep, loop=None):
    """Piecewise eased interpolation through (time, value) keys. Values may be floats,
    Vectors or Quaternions (slerp). With loop=T the keys wrap around."""
    if loop is not None:
        t = t % loop
    if t <= times[0]:
        return values[0]
    if t >= times[-1]:
        if loop is None:
            return values[-1]
    for i in range(len(times) - 1):
        if times[i] <= t <= times[i + 1]:
            s = ease((t - times[i]) / max(1e-9, times[i + 1] - times[i]))
            a, b = values[i], values[i + 1]
            if isinstance(a, Quaternion):
                return a.slerp(b, s)
            return a + (b - a) * s
    return values[-1]


# --------------------------------------------------------------------------------------
# Clip keying (bones + extra animated nodes), NLA tracks
# --------------------------------------------------------------------------------------

def _fcurve(action, datablock, path, index, group):
    if hasattr(action, 'fcurve_ensure_for_datablock'):
        return action.fcurve_ensure_for_datablock(datablock, path, index=index)
    fc = action.fcurves.find(path, index=index)
    return fc or action.fcurves.new(path, index=index, action_group=group)


def _write_keys(fc, frames, vals):
    kp = fc.keyframe_points
    kp.add(len(frames))
    co = []
    for f, v in zip(frames, vals):
        co.extend((float(f), float(v)))
    kp.foreach_set('co', co)
    for k in kp:
        k.interpolation = 'LINEAR'
    fc.update()


def key_clip(arm, rig, name, n_frames, pose_fn, extras=None):
    """Sample pose_fn(t) at every frame 0..n_frames (30 fps) and store it as an action named
    `name` on an NLA track named `name`. extras: dict node_name -> object; their rotation
    is read from pose.extra[node_name] and keyed into a separate action on a track with
    the same name, so the glTF exporter merges them into one animation."""
    frames = list(range(n_frames + 1))
    poses = [pose_fn(f / FPS) for f in frames]
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act      # slotted actions (4.4+) need the action assigned before keying
    for b in rig.order:
        qs = []
        prev = None
        for p in poses:
            q = p.q[b].normalized()
            if prev is not None and prev.dot(q) < 0.0:
                q = -q
            qs.append(q)
            prev = q
        path = 'pose.bones["%s"].rotation_quaternion' % b
        for i in range(4):
            _write_keys(_fcurve(act, arm, path, i, b), frames, [q[i] for q in qs])
        ts = [p.t[b] for p in poses]
        path = 'pose.bones["%s"].location' % b
        for i in range(3):
            _write_keys(_fcurve(act, arm, path, i, b), frames, [t[i] for t in ts])
    act.use_frame_range = True
    act.frame_start = 0
    act.frame_end = n_frames
    _push_nla(arm, act, name)
    extra_actions = []
    for node, obj in (extras or {}).items():
        if not any(node in p.extra for p in poses):
            continue
        ea = bpy.data.actions.new(name + '__' + node)
        ea.use_fake_user = True
        obj.rotation_mode = 'QUATERNION'
        base = obj.get('rest_q')
        base_q = Quaternion(base) if base is not None else obj.matrix_basis.to_quaternion()
        oad = obj.animation_data or obj.animation_data_create()
        oad.action = ea
        qs = []
        prev = None
        for p in poses:
            q = (base_q @ p.extra.get(node, Quaternion())).normalized()
            if prev is not None and prev.dot(q) < 0.0:
                q = -q
            qs.append(q)
            prev = q
        for i in range(4):
            _write_keys(_fcurve(ea, obj, 'rotation_quaternion', i, node), frames,
                        [q[i] for q in qs])
        ea.use_frame_range = True
        ea.frame_start = 0
        ea.frame_end = n_frames
        _push_nla(obj, ea, name)
        extra_actions.append(ea)
    return act, poses


def _push_nla(obj, act, track_name):
    ad = obj.animation_data or obj.animation_data_create()
    ad.action = None
    tr = ad.nla_tracks.new()
    tr.name = track_name
    st = tr.strips.new(track_name, 0, act)
    if hasattr(st, 'action_slot') and len(getattr(act, 'slots', [])) > 0:
        try:
            st.action_slot = act.slots[0]
        except Exception:
            pass
    st.extrapolation = 'NOTHING'
    tr.mute = False
    return tr


def apply_pose(arm, pose, extras=None):
    """Write a Pose straight onto the pose bones (no action), for renders."""
    for b in pose.rig.order:
        pb = arm.pose.bones[b]
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = pose.q[b]
        pb.location = pose.t[b]
    for node, obj in (extras or {}).items():
        if node in pose.extra:
            obj.rotation_mode = 'QUATERNION'
            base = obj.get('rest_q')
            q0 = Quaternion(base) if base is not None else Quaternion()
            obj.rotation_quaternion = q0 @ pose.extra[node]
    bpy.context.view_layer.update()


# --------------------------------------------------------------------------------------
# Export
# --------------------------------------------------------------------------------------

def export_glb(path, objs, active=None, animations=False):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    kw = dict(
        filepath=path, export_format='GLB', use_selection=True, export_yup=True,
        export_apply=False, export_materials='EXPORT', export_cameras=False,
        export_lights=False, export_extras=False, export_normals=True,
        export_tangents=False, export_texcoords=False, export_vertex_color='NONE',
        export_morph=False, export_skins=True, export_def_bones=False,
        export_animations=animations,
    )
    if animations:
        kw.update(export_animation_mode='ACTIONS', export_merge_animation='NLA_TRACK',
                  export_anim_slide_to_zero=True, export_force_sampling=True,
                  export_frame_step=1, export_optimize_animation_size=True,
                  export_optimize_animation_keep_anim_armature=True,
                  export_optimize_animation_keep_anim_object=True,
                  export_anim_single_armature=True, export_reset_pose_bones=True,
                  export_rest_position_armature=True)
    # the exporter samples clips by moving objects and can leave an animated non-bone node
    # displaced afterwards; put every object back where it was
    saved = {o.name: o.matrix_basis.copy() for o in bpy.context.scene.objects}
    bpy.ops.export_scene.gltf(**kw)
    for o in bpy.context.scene.objects:
        if o.name in saved:
            o.matrix_basis = saved[o.name]
    bpy.context.view_layer.update()
    return path


# --------------------------------------------------------------------------------------
# GLB files: read, write, prune, close loops
# --------------------------------------------------------------------------------------

_CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32,
       5126: np.float32}
_NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT2': 4, 'MAT3': 9, 'MAT4': 16}


def glb_read(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, version, length = struct.unpack_from('<4sII', data, 0)
    assert magic == b'glTF', 'not a GLB file'
    off = 12
    j, b = None, b''
    while off < length:
        clen, ctype = struct.unpack_from('<II', data, off)
        chunk = data[off + 8:off + 8 + clen]
        if ctype == 0x4E4F534A:
            j = json.loads(chunk.decode('utf-8'))
        elif ctype == 0x004E4942:
            b = bytes(chunk)
        off += 8 + clen
    return j, b


def glb_write(path, j, b):
    js = json.dumps(j, separators=(',', ':')).encode('utf-8')
    js += b' ' * ((4 - len(js) % 4) % 4)
    b = bytes(b) + b'\x00' * ((4 - len(b) % 4) % 4)
    if j.get('buffers'):
        j['buffers'][0]['byteLength'] = len(b)
        js = json.dumps(j, separators=(',', ':')).encode('utf-8')
        js += b' ' * ((4 - len(js) % 4) % 4)
    total = 12 + 8 + len(js) + (8 + len(b) if b else 0)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<II', len(js), 0x4E4F534A))
        f.write(js)
        if b:
            f.write(struct.pack('<II', len(b), 0x004E4942))
            f.write(b)


def accessor(j, b, idx):
    a = j['accessors'][idx]
    bv = j['bufferViews'][a['bufferView']]
    dt = np.dtype(_CT[a['componentType']])
    nc = _NC[a['type']]
    start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride', 0)
    if stride and stride != dt.itemsize * nc:
        rows = [np.frombuffer(b, dt, nc, start + i * stride) for i in range(a['count'])]
        return np.array(rows)
    arr = np.frombuffer(b, dt, a['count'] * nc, start)
    return arr.reshape(a['count'], nc) if nc > 1 else arr.copy()


def _append_accessor(j, blob, arr, gltf_type, with_minmax):
    arr = np.ascontiguousarray(arr, dtype=np.float32)
    while len(blob) % 4:
        blob.append(0)
    off = len(blob)
    blob.extend(arr.tobytes())
    j['bufferViews'].append(dict(buffer=0, byteOffset=off, byteLength=arr.nbytes))
    acc = dict(bufferView=len(j['bufferViews']) - 1, componentType=5126,
               count=int(arr.shape[0]), type=gltf_type)
    if with_minmax:
        flat = arr.reshape(arr.shape[0], -1)
        acc['min'] = [float(x) for x in flat.min(axis=0)]
        acc['max'] = [float(x) for x in flat.max(axis=0)]
    j['accessors'].append(acc)
    return len(j['accessors']) - 1


def glb_prune(j, b):
    """Drop accessors and buffer views nothing references any more; repack the buffer."""
    used_acc = set()
    for m in j.get('meshes', []):
        for p in m['primitives']:
            used_acc.update(p['attributes'].values())
            if 'indices' in p:
                used_acc.add(p['indices'])
            for t in p.get('targets', []):
                used_acc.update(t.values())
    for s in j.get('skins', []):
        if 'inverseBindMatrices' in s:
            used_acc.add(s['inverseBindMatrices'])
    for an in j.get('animations', []):
        for s in an['samplers']:
            used_acc.add(s['input'])
            used_acc.add(s['output'])
    acc_map = {}
    new_acc = []
    for i, a in enumerate(j.get('accessors', [])):
        if i in used_acc:
            acc_map[i] = len(new_acc)
            new_acc.append(a)
    used_bv = {a['bufferView'] for a in new_acc if 'bufferView' in a}
    for img in j.get('images', []):
        if 'bufferView' in img:
            used_bv.add(img['bufferView'])
    bv_map = {}
    new_bv = []
    blob = bytearray()
    for i, v in enumerate(j.get('bufferViews', [])):
        if i not in used_bv:
            continue
        while len(blob) % 4:
            blob.append(0)
        start = v.get('byteOffset', 0)
        chunk = b[start:start + v['byteLength']]
        nv = dict(v)
        nv['byteOffset'] = len(blob)
        blob.extend(chunk)
        bv_map[i] = len(new_bv)
        new_bv.append(nv)
    for a in new_acc:
        if 'bufferView' in a:
            a['bufferView'] = bv_map[a['bufferView']]
    for img in j.get('images', []):
        if 'bufferView' in img:
            img['bufferView'] = bv_map[img['bufferView']]
    for m in j.get('meshes', []):
        for p in m['primitives']:
            p['attributes'] = {k: acc_map[v] for k, v in p['attributes'].items()}
            if 'indices' in p:
                p['indices'] = acc_map[p['indices']]
            if 'targets' in p:
                p['targets'] = [{k: acc_map[v] for k, v in t.items()} for t in p['targets']]
    for s in j.get('skins', []):
        if 'inverseBindMatrices' in s:
            s['inverseBindMatrices'] = acc_map[s['inverseBindMatrices']]
    for an in j.get('animations', []):
        for s in an['samplers']:
            s['input'] = acc_map[s['input']]
            s['output'] = acc_map[s['output']]
    j['accessors'] = new_acc
    j['bufferViews'] = new_bv
    return j, bytes(blob)


def glb_close_loop(path, anim_name, duration):
    """Append a closing key at t=duration (equal to the first key) to every channel of a
    looping clip whose length is not a whole number of frames (e.g. a 0.62 s cycle)."""
    j, b = glb_read(path)
    blob = bytearray(b)
    an = next(a for a in j['animations'] if a['name'] == anim_name)
    for s in an['samplers']:
        if s.get('interpolation', 'LINEAR') not in ('LINEAR', 'STEP'):
            raise ValueError('only LINEAR and STEP samplers are supported')
        t = accessor(j, b, s['input']).astype(np.float64).reshape(-1)
        v = accessor(j, b, s['output']).astype(np.float64)
        v = v.reshape(len(t), -1)
        if t[-1] >= duration - 1e-6:
            continue
        first = v[0].copy()
        if v.shape[1] == 4 and float(np.dot(first, v[-1])) < 0.0:
            first = -first
        t2 = np.concatenate([t, [duration]]).astype(np.float32)
        v2 = np.vstack([v, first[None, :]]).astype(np.float32)
        out_type = {1: 'SCALAR', 3: 'VEC3', 4: 'VEC4'}[v.shape[1]]
        s['input'] = _append_accessor(j, blob, t2, 'SCALAR', True)
        s['output'] = _append_accessor(j, blob, v2 if v.shape[1] > 1 else v2.reshape(-1),
                                       out_type, False)
    j, b2 = glb_prune(j, bytes(blob))
    glb_write(path, j, b2)


def glb_summary(path):
    j, b = glb_read(path)
    tris = 0
    mesh_tris = {}
    for mi, m in enumerate(j.get('meshes', [])):
        n = 0
        for p in m['primitives']:
            if 'indices' in p:
                n += j['accessors'][p['indices']]['count'] // 3
            else:
                n += j['accessors'][p['attributes']['POSITION']]['count'] // 3
        mesh_tris[mi] = n
        tris += n
    nodes = j.get('nodes', [])
    mesh_nodes = {n['name']: mesh_tris[n['mesh']] for n in nodes if 'mesh' in n}
    anims = []
    for a in j.get('animations', []):
        dur = 0.0
        keys = 0
        for s in a['samplers']:
            acc = j['accessors'][s['input']]
            dur = max(dur, acc['max'][0])
            keys = max(keys, acc['count'])
        targets = sorted({nodes[c['target']['node']]['name'] for c in a['channels']})
        anims.append(dict(name=a['name'], duration=round(dur, 4), channels=len(a['channels']),
                          max_keys=keys, targets=targets))
    joints = []
    for s in j.get('skins', []):
        joints = [nodes[i]['name'] for i in s['joints']]
    return dict(triangles=tris, mesh_nodes=mesh_nodes,
                materials=[m['name'] for m in j.get('materials', [])],
                nodes=[n.get('name') for n in nodes], joints=joints, animations=anims,
                bytes=os.path.getsize(path))


# --------------------------------------------------------------------------------------
# glTF evaluator (numpy): plays clips the way three.js does, for verification
# --------------------------------------------------------------------------------------

def _qmat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def _slerp(a, b, s):
    d = float(np.dot(a, b))
    if d < 0.0:
        b = -b
        d = -d
    if d > 0.9995:
        r = a + (b - a) * s
        return r / np.linalg.norm(r)
    th = math.acos(d)
    return (math.sin((1 - s) * th) * a + math.sin(s * th) * b) / math.sin(th)


class GltfPlayer:
    def __init__(self, path):
        self.j, self.b = glb_read(path)
        j = self.j
        self.nodes = j['nodes']
        self.names = [n.get('name', 'node%d' % i) for i, n in enumerate(self.nodes)]
        self.parent = [-1] * len(self.nodes)
        for i, n in enumerate(self.nodes):
            for c in n.get('children', []):
                self.parent[c] = i
        self.rest = []
        for n in self.nodes:
            t = np.array(n.get('translation', [0, 0, 0]), dtype=np.float64)
            r = np.array(n.get('rotation', [0, 0, 0, 1]), dtype=np.float64)
            s = np.array(n.get('scale', [1, 1, 1]), dtype=np.float64)
            self.rest.append((t, r, s))
        self.order = []
        seen = set()

        def visit(i):
            if i in seen:
                return
            if self.parent[i] >= 0:
                visit(self.parent[i])
            seen.add(i)
            self.order.append(i)

        for i in range(len(self.nodes)):
            visit(i)
        self.anims = {}
        for a in j.get('animations', []):
            chans = []
            for c in a['channels']:
                s = a['samplers'][c['sampler']]
                t = accessor(j, self.b, s['input']).astype(np.float64).reshape(-1)
                v = accessor(j, self.b, s['output']).astype(np.float64).reshape(len(t), -1)
                chans.append((c['target']['node'], c['target']['path'], t, v,
                              s.get('interpolation', 'LINEAR')))
            self.anims[a['name']] = chans
        self.mesh_pos = {}
        for i, n in enumerate(self.nodes):
            if 'mesh' in n:
                pts = []
                tris = []
                for p in j['meshes'][n['mesh']]['primitives']:
                    P = accessor(j, self.b, p['attributes']['POSITION']).astype(np.float64)
                    I = accessor(j, self.b, p['indices']).astype(np.int64).reshape(-1, 3)
                    tris.append(I + sum(len(x) for x in pts))
                    pts.append(P)
                self.mesh_pos[i] = (np.vstack(pts), np.vstack(tris))

    def duration(self, name):
        return max(float(c[2][-1]) for c in self.anims[name])

    def local(self, name, t):
        trs = [list(x) for x in self.rest]
        if name is not None:
            for node, path, times, vals, interp in self.anims[name]:
                if t <= times[0]:
                    v = vals[0]
                elif t >= times[-1]:
                    v = vals[-1]
                else:
                    k = int(np.searchsorted(times, t, side='right') - 1)
                    k = max(0, min(k, len(times) - 2))
                    s = (t - times[k]) / max(1e-12, times[k + 1] - times[k])
                    if interp == 'STEP':
                        v = vals[k]
                    elif path == 'rotation':
                        v = _slerp(vals[k], vals[k + 1], s)
                    else:
                        v = vals[k] + (vals[k + 1] - vals[k]) * s
                idx = {'translation': 0, 'rotation': 1, 'scale': 2}[path]
                trs[node][idx] = np.array(v, dtype=np.float64)
        return trs

    def world(self, name, t):
        trs = self.local(name, t)
        Wm = [None] * len(self.nodes)
        for i in self.order:
            tt, r, s = trs[i]
            M = np.eye(4)
            M[:3, :3] = _qmat(r) * s[None, :]
            M[:3, 3] = tt
            p = self.parent[i]
            Wm[i] = M if p < 0 else Wm[p] @ M
        return Wm

    def mesh_points(self, Wm, i):
        P, I = self.mesh_pos[i]
        M = Wm[i]
        return P @ M[:3, :3].T + M[:3, 3], I


def gltf_to_blender(p):
    """glTF (x, y, z) -> Blender (x, -z, y), works on (N, 3) arrays."""
    p = np.asarray(p)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], axis=-1)


def overlap_pairs(player, Wm, nodes, skip_pairs):
    """Triangle-level intersections between mesh nodes (BVH overlap), skipping pairs that
    meet at a joint by design. Returns {(a, b): count}."""
    trees = {}
    for i in nodes:
        P, I = player.mesh_points(Wm, i)
        trees[i] = BVHTree.FromPolygons([tuple(v) for v in P], [tuple(f) for f in I],
                                        all_triangles=True, epsilon=0.0)
    out = {}
    ids = list(nodes)
    for ai in range(len(ids)):
        for bi in range(ai + 1, len(ids)):
            a, b = ids[ai], ids[bi]
            pair = tuple(sorted((player.names[a], player.names[b])))
            if pair in skip_pairs:
                continue
            hits = trees[a].overlap(trees[b])
            if hits:
                out[pair] = len(hits)
    return out


# --------------------------------------------------------------------------------------
# Studio renders (gray sweep, soft key / rim / fill / top, AgX) in the armory style
# --------------------------------------------------------------------------------------

def studio_world(color=(0.006, 0.006, 0.0065), strength=1.0):
    scene = bpy.context.scene
    w = bpy.data.worlds.get('studio_world') or bpy.data.worlds.new('studio_world')
    scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = (color[0], color[1], color[2], 1.0)
    bg.inputs['Strength'].default_value = strength
    return w


def gradient_world(inner=(0.10, 0.10, 0.105), outer=(0.02, 0.02, 0.021), center=(0.72, 0.85),
                   light=(0.006, 0.006, 0.0065)):
    """World that camera rays see as a soft radial gradient (lightest at `center`, in
    window coordinates), like the sweep of the studio renders, while it lights the scene
    with the dim `light` color only. For views without a sweep behind the subject."""
    scene = bpy.context.scene
    w = bpy.data.worlds.get('gradient_world') or bpy.data.worlds.new('gradient_world')
    scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputWorld')
    path = nt.nodes.new('ShaderNodeLightPath')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    dist = nt.nodes.new('ShaderNodeVectorMath')
    dist.operation = 'DISTANCE'
    dist.inputs[1].default_value = (center[0], center[1], 0.0)
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.interpolation = 'EASE'
    ramp.color_ramp.elements[0].color = (inner[0], inner[1], inner[2], 1.0)
    ramp.color_ramp.elements[1].position = 1.0
    ramp.color_ramp.elements[1].color = (outer[0], outer[1], outer[2], 1.0)
    cam = nt.nodes.new('ShaderNodeBackground')
    lit = nt.nodes.new('ShaderNodeBackground')
    lit.inputs['Color'].default_value = (light[0], light[1], light[2], 1.0)
    mix = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(tc.outputs['Window'], dist.inputs[0])
    nt.links.new(dist.outputs['Value'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], cam.inputs['Color'])
    nt.links.new(path.outputs['Is Camera Ray'], mix.inputs['Fac'])
    nt.links.new(lit.outputs['Background'], mix.inputs[1])
    nt.links.new(cam.outputs['Background'], mix.inputs[2])
    nt.links.new(mix.outputs['Shader'], out.inputs['Surface'])
    return w


def studio_material(name, color, rough):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (color[0], color[1], color[2], 1.0)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = 0.0
    return m


def cyclorama(center_xy, facing, width=16.0, depth=8.0, height=7.0, radius=2.0, back=3.0,
              albedo=0.30, floor_z=0.0):
    """Seamless floor-to-wall sweep. facing: horizontal vector from the subject toward the
    camera; the wall stands `back` meters behind the subject."""
    prof = [(-depth, 0.0), (back, 0.0), (back, height), (-depth, height)]
    prof = fillet(prof, [0, radius, 0, 0], n=20)
    prof = [p for p in prof if not (abs(p[0] + depth) < 1e-6 and abs(p[1] - height) < 1e-6)]
    bm = bmesh.new()
    f = Vector((facing[0], facing[1], 0.0)).normalized()
    fwd = -f
    side = Vector((-fwd.y, fwd.x, 0.0))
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
    o = link(bpy.data.objects.new('cyclorama', me))
    me.materials.append(studio_material('studio_backdrop', (albedo, albedo, albedo * 1.02), 0.6))
    o['studio'] = 1
    return o


LIGHTS = dict(key=60.0, rim=80.0, rim2=32.0, fill=18.0, top=22.0)   # W per scale^2


def studio_lights(target, facing, scale=1.0, key=1.0, lights=None):
    """Key (camera left, high), rim (behind, camera right), a weaker second rim (behind,
    camera left), fill (camera right, low) and a soft top light, all area lights with a
    limited spread (armory proportions). Energies grow with scale^2, so the light on the
    subject does not depend on its size."""
    E = dict(LIGHTS)
    E.update(lights or {})
    t = Vector(target)
    h = Vector((facing[0], facing[1], 0.0)).normalized()
    right = Vector((-h.y, h.x, 0.0))
    s = scale
    k = key * s * s
    up = Vector((0.0, 0.0, 1.0))
    W.area_light('key', t + (h * 1.2 - right * 1.15 + up * 1.35) * s, t,
                 1.5 * s, 1.1 * s, E['key'] * k, spread=80.0)
    W.area_light('rim', t + (-h * 1.45 + right * 1.05 + up * 0.85) * s, t,
                 2.2 * s, 0.35 * s, E['rim'] * k, color=(0.90, 0.95, 1.0), spread=60.0)
    W.area_light('rim2', t + (-h * 1.35 - right * 1.25 + up * 0.75) * s, t,
                 1.6 * s, 0.30 * s, E['rim2'] * k, color=(1.0, 0.97, 0.93), spread=60.0)
    W.area_light('fill', t + (h * 1.6 + right * 1.4 + up * 0.20) * s, t,
                 2.0 * s, 1.6 * s, E['fill'] * k, color=(1.0, 0.97, 0.93), spread=90.0)
    W.area_light('top', t + (up * 1.8 + h * 0.2) * s, t,
                 2.2 * s, 0.8 * s, E['top'] * k, spread=50.0)


LOOK = 'AgX - Medium High Contrast'


def setup_render(samples=128, res=(1600, 900), exposure=0.0):
    """Cycles + AgX Medium High Contrast, as the armory renders (weapons/common.py); the
    view settings are set here as well, so changes to the armory defaults do not leak in."""
    kind = W.setup_render(samples=samples, res=res)
    scene = bpy.context.scene
    scene.render.film_transparent = False
    scene.cycles.max_bounces = 8
    vs = scene.view_settings
    try:
        vs.view_transform = 'AgX'
    except TypeError:
        pass
    for want in (LOOK, 'Medium High Contrast'):
        try:
            vs.look = want
            break
        except TypeError:
            continue
    vs.exposure = exposure
    vs.gamma = 1.0
    return kind


def make_camera(name, loc, target, lens=50.0, ortho=None, shift=(0.0, 0.0)):
    cd = bpy.data.cameras.new(name)
    cam = link(bpy.data.objects.new(name, cd))
    cam['studio'] = 1
    cam.location = Vector(loc)
    W.look_at(cam, Vector(target))
    if ortho:
        cd.type = 'ORTHO'
        cd.ortho_scale = ortho
    else:
        cd.lens = lens
        cd.sensor_fit = 'HORIZONTAL'
        cd.sensor_width = 36.0
    cd.shift_x, cd.shift_y = shift
    cd.clip_start = 0.02
    cd.clip_end = 200.0
    bpy.context.scene.camera = cam
    return cam


def fit_camera(cam, pts, target, direction, lens, aspect, margin=0.88, ortho=False):
    """Place cam along direction (from target toward the camera) so the points fill the
    frame within margin, using lens shift to center them."""
    d = Vector(direction).normalized()
    f = -d
    r = f.cross(Vector((0, 0, 1)))
    if r.length < 1e-6:
        r = Vector((1, 0, 0))
    r.normalize()
    u = r.cross(f)
    P = np.array([tuple(p) for p in pts], dtype=np.float64)
    T = np.array(tuple(target))
    rel = P - T
    xr = rel @ np.array(tuple(r))
    yu = rel @ np.array(tuple(u))
    zf = rel @ np.array(tuple(f))
    cd = cam.data
    cd.sensor_fit = 'HORIZONTAL'
    cd.sensor_width = 36.0
    if ortho:
        cd.type = 'ORTHO'
        w = xr.max() - xr.min()
        h = yu.max() - yu.min()
        cd.ortho_scale = max(w, h * aspect) / margin
        cam.location = Vector(target) + d * 30.0
        W.look_at(cam, Vector(target))
        cx = (xr.max() + xr.min()) * 0.5
        cy = (yu.max() + yu.min()) * 0.5
        cd.shift_x = cx / cd.ortho_scale
        cd.shift_y = cy / cd.ortho_scale
        return 30.0
    cd.lens = lens
    tan_h = (cd.sensor_width * 0.5) / lens
    tan_v = tan_h / aspect
    lo_d, hi_d = 0.1, 200.0
    for _ in range(80):
        mid = 0.5 * (lo_d + hi_d)
        z = zf + mid
        if np.any(z <= 0.05):
            lo_d = mid
            continue
        x = xr / z
        y = yu / z
        if (x.max() - x.min()) * 0.5 <= tan_h * margin and (y.max() - y.min()) * 0.5 <= tan_v * margin:
            hi_d = mid
        else:
            lo_d = mid
    dist = hi_d
    z = zf + dist
    x = xr / z
    y = yu / z
    cam.location = Vector(target) + d * dist
    W.look_at(cam, Vector(target))
    cd.shift_x = (x.max() + x.min()) * 0.5 / (2 * tan_h)
    cd.shift_y = (y.max() + y.min()) * 0.5 / (2 * tan_h)
    return dist


def clear_studio():
    W.clear_studio()


def render_to(path):
    scene = bpy.context.scene
    os.makedirs(os.path.dirname(path), exist_ok=True)
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return path


def eval_points(objs):
    """World-space vertices of evaluated mesh objects (after posing)."""
    dg = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in objs:
        if o.type != 'MESH':
            continue
        oe = o.evaluated_get(dg)
        M = oe.matrix_world
        pts.extend([M @ v.co for v in oe.data.vertices])
    return pts


def _load_px(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)          # bottom row first, as Blender stores it


def paste_inset(base_path, inset_path, out_path, pos, border=3, color=(0.80, 0.80, 0.80),
                cross=None):
    """Paste one PNG into another at pos (x, y of its top-left corner, in pixels from the
    top-left of the base), framed by a thin border; cross: (x, y) in the inset (from its
    top-left) where a small aiming cross is drawn."""
    base = _load_px(base_path)
    ins = _load_px(inset_path)
    H, Wd = base.shape[:2]
    h, w = ins.shape[:2]
    if cross is not None:
        cx, cy = cross
        r = h - 1 - cy                  # row in Blender's bottom-up order
        for a, b in ((3, 10), (-10, -3)):
            ins[r - 1:r + 1, max(cx + a, 0):max(cx + b, 0), :3] = 0.92
            ins[max(r + a, 0):max(r + b, 0), cx - 1:cx + 1, :3] = 0.92
    x0, y0 = pos
    b = border
    r0 = H - (y0 + h)                   # bottom row of the inset in Blender's row order
    base[r0 - b:r0 + h + b, x0 - b:x0 + w + b, :3] = color
    base[r0:r0 + h, x0:x0 + w] = ins
    out = bpy.data.images.new('inset', Wd, H, alpha=False)
    out.pixels.foreach_set(base.reshape(-1))
    out.filepath_raw = out_path
    out.file_format = 'PNG'
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    out.save()
    bpy.data.images.remove(out)
    return out_path


def compose_images(paths_grid, out_path, cell, bg=(0.5, 0.5, 0.5)):
    """Paste PNG renders into one image. paths_grid: rows of paths (None = blank)."""
    rows = len(paths_grid)
    cols = max(len(r) for r in paths_grid)
    cw, ch = cell
    canvas = np.ones((rows * ch, cols * cw, 4), dtype=np.float32)
    canvas[..., 0], canvas[..., 1], canvas[..., 2] = bg
    for ri, row in enumerate(paths_grid):
        for ci, p in enumerate(row):
            if not p or not os.path.exists(p):
                continue
            img = bpy.data.images.load(p, check_existing=False)
            w, h = img.size
            px = np.empty(w * h * 4, dtype=np.float32)
            img.pixels.foreach_get(px)
            px = px.reshape(h, w, 4)
            bpy.data.images.remove(img)
            y0 = (rows - 1 - ri) * ch
            x0 = ci * cw
            hh = min(h, ch)
            ww = min(w, cw)
            canvas[y0:y0 + hh, x0:x0 + ww] = px[:hh, :ww]
    out = bpy.data.images.new('compose', cols * cw, rows * ch, alpha=False)
    out.pixels.foreach_set(canvas.reshape(-1))
    out.filepath_raw = out_path
    out.file_format = 'PNG'
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    out.save()
    bpy.data.images.remove(out)
    return out_path
