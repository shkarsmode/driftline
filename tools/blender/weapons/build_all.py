"""
DRIFTLINE armory: build, export, verify and render all six weapons from scratch.

Run from the repository root (Blender 4.5 LTS):

  blender -b --factory-startup -P tools/blender/weapons/build_all.py -- --out public/assets/weapons

Options after "--":
  --out DIR          folder for <id>.glb, <id>_world.glb and manifest.json
                     (default: public/assets/weapons)
  --showcase DIR     folder for the renders (default: docs/showcase/armory)
  --only a,b         build only these ids; manifest entries of the others are kept
  --no-render        skip the per-weapon showcase renders
  --no-lineup        skip the lineup render
  --samples N        Cycles samples for the showcase renders (default 96)
  --save-blend       also save <id>.blend next to the exports (inspection only)
  --debug-views DIR  extra QA renders (sides, top, sight picture, hip view) into DIR

Every weapon script (pike.py ...) can also be run directly with -P; it builds that
weapon only.
"""

import argparse
import importlib
import json
import math
import os
import sys
import time

import bpy
from mathutils import Vector

sys.dont_write_bytecode = True    # no __pycache__ next to the scripts
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import common as C  # noqa: E402

WEAPONS = ['pike', 'brute', 'wasp', 'verdict', 'warden', 'goliath']
REPO = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
EMPTY_NAMES = ['muzzle', 'sight', 'eject', 'grip_r', 'grip_l', 'mag_well', 'optic_mount']


def parse_args(argv):
    ap = argparse.ArgumentParser(prog='build_all.py')
    ap.add_argument('--out', default=os.path.join(REPO, 'public', 'assets', 'weapons'))
    ap.add_argument('--showcase', default=os.path.join(REPO, 'docs', 'showcase', 'armory'))
    ap.add_argument('--only', default='')
    ap.add_argument('--no-render', action='store_true')
    ap.add_argument('--no-lineup', action='store_true')
    ap.add_argument('--samples', type=int, default=96)
    ap.add_argument('--save-blend', action='store_true')
    ap.add_argument('--debug-views', default='')
    return ap.parse_args(argv)


def script_args():
    if '--' in sys.argv:
        return sys.argv[sys.argv.index('--') + 1:]
    return []


def _abs(p):
    return p if os.path.isabs(p) else os.path.abspath(os.path.join(os.getcwd(), p))


# --------------------------------------------------------------------------------------
# QA renders
# --------------------------------------------------------------------------------------

def _debug_cam(name, loc, target=None, ortho=None, lens=50.0, rot_forward=False):
    cd = bpy.data.cameras.new(name)
    co = bpy.data.objects.new(name, cd)
    co['studio'] = 1
    bpy.context.scene.collection.objects.link(co)
    co.location = Vector(loc)
    if ortho:
        cd.type = 'ORTHO'
        cd.ortho_scale = ortho
    else:
        cd.lens = lens
        cd.sensor_width = 36.0
    cd.clip_start = 0.005
    cd.clip_end = 50.0
    if target is not None:
        C.look_at(co, target)
    return co


def render_debug_views(built, mod, folder):
    os.makedirs(folder, exist_ok=True)
    scene = bpy.context.scene
    C.clear_studio()
    C.setup_render(samples=32, res=(1280, 720))
    C._world(color=(0.05, 0.05, 0.055))
    objs = [o for o in built.root.children_recursive if o.type == 'MESH']
    pts = C.world_points(objs)
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    c = (lo + hi) * 0.5
    length = hi.y - lo.y
    C.studio_lights(c, Vector((-1.0, 0.3, 0.0)), scale=max(0.6, length))
    views = [
        ('left', (c.x - 3.0, c.y, c.z), c, length * 1.08),
        ('right', (c.x + 3.0, c.y, c.z), c, length * 1.08),
        ('top', (c.x, c.y, c.z + 3.0), c, length * 1.08),
    ]
    for name, loc, tgt, scale in views:
        cam = _debug_cam('dbg_' + name, loc, tgt, ortho=scale)
        if name == 'top':
            cam.rotation_euler = (0.0, 0.0, math.radians(-90.0))
        scene.camera = cam
        scene.render.filepath = os.path.join(folder, '%s_%s.png' % (built.id, name))
        bpy.ops.render.render(write_still=True)
    # sight picture: camera at the sight empty looking down +Y (three.js -Z)
    s = built.empties['sight']
    cam = _debug_cam('dbg_sight', s, None, lens=60.0)
    cam.rotation_euler = (math.radians(90.0), 0.0, 0.0)
    scene.camera = cam
    scene.render.filepath = os.path.join(folder, '%s_sight.png' % built.id)
    bpy.ops.render.render(write_still=True)
    # hip-fire view, roughly where a viewmodel sits
    cam = _debug_cam('dbg_hip', (-0.15, -0.36, 0.19), None, lens=22.0)
    cam.rotation_euler = (math.radians(90.0 - 4.0), 0.0, math.radians(-3.0))
    scene.camera = cam
    scene.render.filepath = os.path.join(folder, '%s_hip.png' % built.id)
    bpy.ops.render.render(write_still=True)
    C.clear_studio()


# --------------------------------------------------------------------------------------
# Lineup
# --------------------------------------------------------------------------------------

def render_lineup(out_dir, path, samples):
    C.reset_scene()
    roots = []
    for wid in WEAPONS:
        f = os.path.join(out_dir, wid + '.glb')
        if not os.path.exists(f):
            C.log('lineup: missing', f)
            continue
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=f)
        new = [o for o in bpy.data.objects if o not in before]
        root = [o for o in new if o.parent is None][0]
        roots.append(root)
    bpy.context.view_layer.update()

    def bounds(root):
        objs = [o for o in [root] + list(root.children_recursive) if o.type == 'MESH']
        pts = C.world_points(objs)
        lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
        hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
        return lo, hi

    # stand every weapon muzzle-up, left side toward the camera (camera on -X)
    sizes = []
    for r in roots:
        # the glTF importer leaves quaternion rotation mode on its nodes
        r.rotation_mode = 'XYZ'
        r.rotation_euler = (math.radians(90.0), 0.0, math.radians(-12.0))
        bpy.context.view_layer.update()
        lo, hi = bounds(r)
        sizes.append((hi.z - lo.z, r))
    sizes.sort(key=lambda t: -t[0])
    gap = 0.07
    cursor = 0.0
    placed = []
    for _, r in sizes:
        bpy.context.view_layer.update()
        lo, hi = bounds(r)
        width = hi.y - lo.y
        # image right is world -Y for a camera on -X looking +X
        r.location.y += (-cursor - hi.y)
        r.location.z += -lo.z
        r.location.x += -(lo.x + hi.x) * 0.5
        cursor += width + gap
        placed.append(r)
    bpy.context.view_layer.update()
    allpts = []
    for r in placed:
        objs = [o for o in [r] + list(r.children_recursive) if o.type == 'MESH']
        allpts += C.world_points(objs)
    lo = Vector((min(p.x for p in allpts), min(p.y for p in allpts), min(p.z for p in allpts)))
    hi = Vector((max(p.x for p in allpts), max(p.y for p in allpts), max(p.z for p in allpts)))
    center = (lo + hi) * 0.5
    scene = bpy.context.scene
    C.setup_render(samples=samples)
    C._world()
    facing = Vector((-1.0, 0.0, 0.0))
    C._cyclorama((center.x, center.y), 0.0, facing, width=14.0, depth=9.0, back=0.55,
                 radius=0.6, height=6.0)
    C.studio_lights(center, Vector((-1.0, -0.25, 0.0)).normalized(), scale=2.0, key=0.9)
    cd = bpy.data.cameras.new('lineup_cam')
    cam = bpy.data.objects.new('lineup_cam', cd)
    cam['studio'] = 1
    scene.collection.objects.link(cam)
    cd.type = 'ORTHO'
    aspect = scene.render.resolution_x / scene.render.resolution_y
    w = hi.y - lo.y
    h = hi.z - lo.z
    cd.ortho_scale = max(w, h * aspect) / 0.88
    cam.location = Vector((center.x - 6.0, center.y, center.z + 0.35))
    C.look_at(cam, center)
    cd.clip_start = 0.1
    cd.clip_end = 50.0
    scene.camera = cam
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    C.clear_studio()


# --------------------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------------------

def build_one(wid, args, out_dir, showcase_dir):
    mod = importlib.import_module(wid)
    t0 = time.time()
    entry = dict(id=wid, name=getattr(mod, 'TITLE', wid.upper()))

    # first-person version
    C.reset_scene()
    C.CTX.lod = C.FP
    built = mod.build()
    report = C.mesh_report(built)
    fp_tris = built.tris()
    if getattr(mod, 'SIGHT_MODE', 'irons') == 'optic':
        sight = C.check_optic(built, built.empties['sight'], mod.OCULAR_Y, mod.OBJECTIVE_Y)
    else:
        sight = C.check_sightline(built, built.empties['sight'], mod.REAR_SIGHT_Y,
                                  mod.FRONT_SIGHT_Y)
    C.log(wid, 'fp tris', fp_tris, 'groups', report)
    C.log(wid, 'sight check', sight)
    fp_path = os.path.join(out_dir, wid + '.glb')
    C.export_glb(built, fp_path)
    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out_dir, wid + '.blend'), copy=True)
    if not args.no_render:
        C.render_showcase(built, os.path.join(showcase_dir, wid + '.png'), samples=args.samples,
                          **getattr(mod, 'SHOWCASE', {}))
    if args.debug_views:
        render_debug_views(built, mod, _abs(args.debug_views))
    parts = []
    for g, o in built.groups.items():
        if g == 'body':
            continue
        parent = o.parent.name if o.parent else wid
        parts.append(dict(name=g, parent=parent, pivot=C.b2g(o.matrix_world.translation)))

    # world (pickup) version
    C.reset_scene()
    C.CTX.lod = C.WORLD
    wbuilt = mod.build()
    w_tris = wbuilt.tris()
    w_path = os.path.join(out_dir, wid + '_world.glb')
    C.export_glb(wbuilt, w_path)
    C.CTX.lod = C.FP
    C.log(wid, 'world tris', w_tris)

    # verify both files by re-importing them
    info = C.inspect_glb(fp_path)
    winfo = C.inspect_glb(w_path)
    g_tris, g_nodes, _ = C.glb_counts(fp_path)
    gw_tris, gw_nodes, _ = C.glb_counts(w_path)
    C.log(wid, 'reimport fp: tris', info['tris'], 'json tris', g_tris, 'empties',
          sorted(info['empties']), 'materials', info['materials'])
    C.log(wid, 'reimport world: tris', winfo['tris'], 'json tris', gw_tris)
    missing = [n for n in EMPTY_NAMES if n not in info['empties']]
    if missing:
        C.log(wid, 'WARNING missing empties', missing)
    entry.update(
        file=os.path.basename(fp_path),
        worldFile=os.path.basename(w_path),
        triangles=dict(fp=info['tris'], world=winfo['tris']),
        boundingBox=dict(size=info['bbox_size'], min=info['bbox_min'], max=info['bbox_max']),
        worldBoundingBox=dict(size=winfo['bbox_size']),
        empties={k: info['empties'][k] for k in sorted(info['empties'])},
        parts=parts,
        meshes=info['meshes'],
        materials=info['materials'],
        worldMaterials=winfo['materials'],
        sightCheck='ok' if sight['ok'] else 'check',
    )
    C.log(wid, 'done in %.1fs' % (time.time() - t0))
    return entry


def main(only=None, argv=None):
    args = parse_args(script_args() if argv is None else argv)
    out_dir = _abs(args.out)
    showcase_dir = _abs(args.showcase)
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(showcase_dir, exist_ok=True)
    ids = list(only) if only else ([s.strip() for s in args.only.split(',') if s.strip()] or WEAPONS)
    manifest_path = os.path.join(out_dir, 'manifest.json')
    old = {}
    if os.path.exists(manifest_path):
        try:
            with open(manifest_path, 'r', encoding='utf-8') as f:
                for w in json.load(f).get('weapons', []):
                    old[w['id']] = w
        except (ValueError, KeyError):
            old = {}
    t0 = time.time()
    for wid in ids:
        old[wid] = build_one(wid, args, out_dir, showcase_dir)
    manifest = dict(
        generator='tools/blender/weapons/build_all.py (Blender %s)' % bpy.app.version_string,
        units='meters',
        axes='glTF / three.js: +X right, +Y up, -Z forward (muzzle direction)',
        origin='root node at the center of the right-hand grip, at trigger height',
        positions='empty positions and part pivots are relative to the root node',
        boundingBox='axis-aligned size [x, y, z] of the meshes in the same axes',
        weapons=[old[w] for w in WEAPONS if w in old],
    )
    with open(manifest_path, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(manifest, f, indent=2)
        f.write('\n')
    C.log('manifest written', manifest_path)
    if not args.no_lineup and not only:
        if all(os.path.exists(os.path.join(out_dir, w + '.glb')) for w in WEAPONS):
            render_lineup(out_dir, os.path.join(showcase_dir, 'lineup.png'), args.samples)
            C.log('lineup rendered')
    C.log('total %.1fs' % (time.time() - t0))


if __name__ == '__main__':
    main()
