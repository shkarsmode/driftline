"""
WASP - compact submachine gun (DRIFTLINE armory).

Short, squat receiver; the magazine rides inside the pistol grip; a perforated round
barrel shroud with a yellow and black hazard band; an integrated vertical foregrip
under the shroud; a folding wire stock locked open; a top charging knob; flip-up iron
sights on a short top rail.
"""

import math
import os
import sys

sys.dont_write_bytecode = True    # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common import (CTX, arc, box, boolean, circle, cyl, fillet, fillet_path,  # noqa: E402
                    finalize, grip_axis, loft, picatinny, pin, pistol_grip, prism, rect,
                    revolve, ring3, rot, rrect, screw, stadium, striped_band, superellipse,
                    sweep, tube, xform)

ID = 'wasp'
TITLE = 'WASP'

BORE_Z = 0.052
REC_Y0, REC_Y1 = -0.066, 0.128
REC_TOP = 0.082
RAIL_Y0, RAIL_Y1 = -0.058, 0.026
SIGHT_Z = 0.1095
REAR_SIGHT_Y = -0.046
FRONT_SIGHT_Y = 0.2850
EYE_RELIEF = 0.075
MUZZLE_Y = 0.3260
SHROUD_R = 0.0205
GRIP_TOP = (0.0, 0.0, 0.0125)
GRIP_RAKE = 9.0
GRIP_LEN = 0.096
MAG_PIVOT = tuple(grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 1.0))
FG_TOP = (0.0, 0.2050, 0.0235)
FG_RAKE = -6.0
FG_LEN = 0.080

SHOWCASE = dict(side='left', yaw=28.0, pitch=14.0, lens=70.0)

METAL = 'gunmetal'
POLY = 'polymer_dark'
ACCENT = 'paint_yellow'


def receiver():
    sec = [(-0.0205, 0.0400), (0.0205, 0.0400), (0.0205, 0.0760), (0.0150, REC_TOP),
           (-0.0150, REC_TOP), (-0.0205, 0.0760)]
    up = prism(sec, REC_Y1 - REC_Y0, axis='Y', at=(REC_Y0 + REC_Y1) / 2, mat=METAL, bw=0.0024)
    if CTX.fp:
        cuts = [
            box((0.0215, 0.0425, 0.0575), (0.0100, 0.0460, 0.0200), group=None),   # port
            box((0.0, 0.0780, REC_TOP), (0.0056, 0.0800, 0.0120), group=None),     # knob slot
            prism(fillet(rect(-0.0560, 0.0465, 0.0120, 0.0690), 0.003, n=3), 0.0040,
                  axis='X', at=-0.0205, group=None),
            prism(fillet(rect(-0.0560, 0.0465, 0.0080, 0.0690), 0.003, n=3), 0.0040,
                  axis='X', at=0.0205, group=None),
        ]
        for y in (0.0950, 0.1060):
            cuts.append(box((-0.0215, y, 0.0580), (0.0030, 0.0030, 0.0260), group=None))
        boolean(up, cuts, pre_bevel=True)
        for sx in (1.0, -1.0):
            for yc in (-0.0610, 0.1180):
                screw((sx * 0.0205, yc, 0.0580), axis='X', sign=sx, r=0.0019)
    # rear cap carrying the stock hinge
    box((0.0, REC_Y0 - 0.0055, 0.0460), (0.0420, 0.0110, 0.0620), mat=METAL, bw=0.0016)
    for z0, z1 in ((0.0180, 0.0300), (0.0560, 0.0700)):
        cyl(0.0042, z0, z1, CTX.seg(16, 8), axis='Z', c=(-0.0212, REC_Y0 - 0.0075, 0.0),
            mat=METAL, bw=0.0008)
    if CTX.fp:
        cyl(0.0018, 0.0150, 0.0730, 10, axis='Z', c=(-0.0212, REC_Y0 - 0.0075, 0.0),
            mat='steel_worn', bw=0.0)
    # lower receiver
    prof = [(REC_Y0, 0.0410), (REC_Y1, 0.0410), (REC_Y1, 0.0290), (0.1100, 0.0160),
            (0.0880, 0.0120), (-0.0440, 0.0120), (REC_Y0, 0.0260)]
    prof = fillet(prof, [0.003, 0.003, 0.004, 0.008, 0.006, 0.008, 0.003], n=3)
    prism(prof, 0.0430, axis='X', mat=POLY, bw=0.0022)
    # trigger guard
    outer = fillet([(0.0200, 0.0130), (0.0200, -0.0100), (0.0330, -0.0255), (0.0800, -0.0255),
                    (0.0900, -0.0150), (0.0900, 0.0130)], [0, 0.006, 0.006, 0.004, 0.006, 0], n=3)
    hole = fillet([(0.0290, 0.0125), (0.0290, -0.0080), (0.0370, -0.0180), (0.0770, -0.0180),
                   (0.0815, -0.0120), (0.0815, 0.0125)], [0, 0.005, 0.004, 0.003, 0.003, 0], n=3)
    prism(outer, 0.0120, axis='X', holes=[hole], mat=POLY, bw=0.0018)
    if CTX.fp:
        pin((0.0, 0.0700, 0.0300), 0.0442, r=0.0026)
        pin((0.0, -0.0480, 0.0280), 0.0442, r=0.0026)
    # selector (left) with a yellow index dot
    hub = (-0.0215, -0.0300, 0.0290)
    cyl(0.0056, 0.0, 0.0026, CTX.seg(18, 10), axis='X', c=hub, sign=-1.0, mat=METAL, bw=0.0008)
    lever = fillet([(-0.0340, 0.0255), (-0.0120, 0.0262), (-0.0060, 0.0288), (-0.0120, 0.0318),
                    (-0.0340, 0.0325)], [0.002, 0.002, 0.002, 0.002, 0.002], n=3)
    prism(lever, 0.0024, axis='X', at=-0.0251, mat=METAL, bw=0.0008)
    if CTX.fp:
        cyl(0.0015, 0.0, 0.0006, 10, axis='X', c=(-0.0262, -0.0105, 0.0288), sign=-1.0,
            mat=ACCENT, bw=0.0)
        cyl(0.0040, 0.0, 0.0018, 12, axis='X', c=(0.0215, -0.0300, 0.0290), mat=METAL,
            bw=0.0006)


def grip():
    st = [(0.00, 0.0168, 0.0228, 0.0), (0.12, 0.0168, 0.0226, 0.0), (0.35, 0.0170, 0.0224, -0.0006),
          (0.60, 0.0172, 0.0228, 0.0), (0.85, 0.0175, 0.0234, 0.0006), (0.96, 0.0181, 0.0243, 0.0008),
          (1.00, 0.0187, 0.0250, 0.0008)]
    pistol_grip(GRIP_TOP, GRIP_RAKE, GRIP_LEN, st, exp=3.4, n=24, mat=POLY, bw=0.0018)
    if not CTX.fp:
        return
    r = math.radians(GRIP_RAKE)
    p = (0.0, math.cos(r), -math.sin(r))
    for sx in (1.0, -1.0):
        c0 = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.16)
        c1 = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.84)
        hb = 0.0150
        quad = [(c0[1] - p[1] * hb, c0[2] - p[2] * hb), (c0[1] + p[1] * hb, c0[2] + p[2] * hb),
                (c1[1] + p[1] * (hb + 0.001), c1[2] + p[2] * (hb + 0.001)),
                (c1[1] - p[1] * (hb + 0.001), c1[2] - p[2] * (hb + 0.001))]
        panel = prism(fillet(quad, 0.005, n=3), 0.0040, axis='X', at=sx * 0.0168, mat='rubber',
                      bw=0.0010)
        grooves = []
        for k in range(6):
            cc = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.24 + k * 0.105)
            gb = box((sx * 0.0192, cc[1], cc[2]), (0.0030, 0.040, 0.0018), group=None)
            xform(gb, rot('X', -GRIP_RAKE, (0, cc[1], cc[2])))
            grooves.append(gb)
        boolean(panel, grooves, pre_bevel=True)
    # mag release button (left heel)
    c = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.90)
    b = box((-0.0190, c[1] - 0.0120, c[2]), (0.0030, 0.0080, 0.0060), mat=METAL, bw=0.0008)
    xform(b, rot('X', -GRIP_RAKE, (0, c[1], c[2])))


def trigger():
    blade = [(0.0420, 0.0130), (0.0520, 0.0130), (0.0540, 0.0040), (0.0560, -0.0040),
             (0.0590, -0.0105), (0.0570, -0.0140), (0.0520, -0.0100), (0.0470, -0.0030),
             (0.0440, 0.0050)]
    blade = fillet(blade, [0, 0, 0.004, 0.006, 0.0015, 0.0015, 0.006, 0.004, 0.002], n=3)
    prism(blade, 0.0065, axis='X', mat=METAL, group='trigger', bw=0.0010)


def magazine():
    g = 'mag'
    px, py, pz = MAG_PIVOT
    top, bot = pz + 0.0950, pz - 0.0700
    parts = [prism(rrect(0.0, py, 0.0200, 0.0290, 0.0025, n=2), top - bot, axis='Z',
                   at=(top + bot) / 2, mat=POLY, group=g, bw=0.0016)]
    # magwell lip where the magazine enters the grip
    lip = prism(rrect(0.0, py + 0.0008, 0.0390, 0.0520, 0.0070, n=CTX.seg(3, 1)), 0.0050,
                axis='Z', at=pz - 0.0010, holes=[rrect(0.0, py, 0.0214, 0.0304, 0.0030, n=2)],
                mat=POLY, bw=0.0012)
    if CTX.fp:
        for sx in (1.0, -1.0):
            for k in range(3):
                parts.append(box((sx * 0.0104, py, bot + 0.0180 + k * 0.0140),
                                 (0.0012, 0.0200, 0.0030), mat=POLY, group=g, bw=0.0005))
        parts.append(box((0.0, py + 0.0150, (bot + pz) / 2), (0.0070, 0.0020, pz - bot - 0.012),
                         mat=POLY, group=g, bw=0.0007))
    base = fillet([(py - 0.0180, bot - 0.0090), (py + 0.0190, bot - 0.0090), (py + 0.0200, bot - 0.0040),
                   (py + 0.0170, bot + 0.0020), (py - 0.0160, bot + 0.0020), (py - 0.0190, bot - 0.0030)],
                  [0.002, 0.002, 0.002, 0.001, 0.001, 0.002], n=3)
    parts.append(prism(base, 0.0250, axis='X', mat=POLY, group=g, bw=0.0014))
    # yellow pull tab at the back of the base plate
    parts.append(prism(fillet([(py - 0.0260, bot - 0.0080), (py - 0.0170, bot - 0.0080),
                               (py - 0.0170, bot - 0.0010), (py - 0.0240, bot - 0.0010)],
                              [0.002, 0, 0, 0.002], n=2), 0.0120, axis='X', mat=ACCENT, group=g,
                       bw=0.0010))
    for o in parts + [lip]:
        if o is not None:
            xform(o, rot('X', -GRIP_RAKE, MAG_PIVOT))


def shroud_and_barrel():
    c = (0.0, 0.0, BORE_Z)
    seg = CTX.seg(28, 14)
    sh = tube(SHROUD_R, 0.0186, 0.1240, 0.2980, seg, axis='Y', c=c, mat=METAL, bw=0.0010)
    if CTX.fp:
        cuts = []
        rows = ((90.0, (0.150, 0.172, 0.194, 0.216, 0.238)),
                (50.0, (0.161, 0.183, 0.205, 0.227)),
                (130.0, (0.161, 0.183, 0.205, 0.227)),
                (10.0, (0.150, 0.172, 0.194, 0.216, 0.238)),
                (170.0, (0.150, 0.172, 0.194, 0.216, 0.238)))
        for theta, ys in rows:
            for yc in ys:
                h = prism(circle(yc, BORE_Z, 0.0042, 12), 0.0120, axis='X', at=SHROUD_R,
                          group=None)
                xform(h, rot('Y', -theta, (0.0, 0.0, BORE_Z)))
                cuts.append(h)
        boolean(sh, cuts, pre_bevel=True)
    revolve([(0.0, 0.1000), (0.0080, 0.1000), (0.0080, 0.3000), (0.0070, 0.3020), (0.0070, 0.3080),
             (0.0, 0.3080)], CTX.seg(20, 10), axis='Y', c=c, mat='steel_worn', bw=0.0006)
    # barrel nut collar at the receiver face
    nut = tube(0.0232, 0.0170, 0.1240, 0.1380, seg, axis='Y', c=c, mat=METAL, bw=0.0012)
    if CTX.fp:
        notches = []
        for k in range(6):
            nb = box((0.0, 0.1380, BORE_Z + 0.0232), (0.0040, 0.0080, 0.0060), group=None)
            xform(nb, rot('Y', 30.0 + 60.0 * k, (0.0, 0.0, BORE_Z)))
            notches.append(nb)
        boolean(nut, notches, pre_bevel=True)
    # hazard band
    striped_band(c, 0.0200, 0.0213, 0.2465, 0.2705, pairs=8, twist=1.0, sub=CTX.seg(3, 1),
                 rows=3 if CTX.fp else 2, mats=(ACCENT, POLY))
    # front cap and the compensator
    tube(SHROUD_R + 0.0006, 0.0082, 0.2930, 0.3020, seg, axis='Y', c=c, mat=METAL, bw=0.0010)
    comp = revolve([(0.0040, 0.3010), (0.0110, 0.3010), (0.0112, 0.3030), (0.0112, 0.3220),
                    (0.0100, 0.3260), (0.0040, 0.3260)], CTX.seg(24, 12), axis='Y', c=c,
                   closed=True, mat=METAL, bw=0.0010)
    if CTX.fp:
        cuts = [prism(stadium(0.0, y, 0.0120, 0.0034, n=4), 0.0200, axis='Z', at=BORE_Z + 0.0110,
                      group=None) for y in (0.3090, 0.3170)]
        boolean(comp, cuts, pre_bevel=True)


def foregrip():
    r_in = SHROUD_R + 0.0003
    zt = 0.0460
    a_r = math.asin((zt - BORE_Z) / r_in)
    n = CTX.seg(14, 6)
    # the cradle hugs the underside of the shroud: inner arc from right to left
    inner = arc(0.0, BORE_Z, r_in, a_r, -math.pi - a_r, n)
    pts = [(-0.0225, zt), (-0.0225, 0.0280), (-0.0160, 0.0205), (0.0160, 0.0205), (0.0225, 0.0280),
           (0.0225, zt)] + inner
    cradle = prism(pts, 0.1150, axis='Y', at=(0.1280 + 0.2430) / 2, mat=POLY, bw=0.0018)
    cuts = []
    nose = box((0.0, 0.2430, 0.0180), (0.080, 0.030, 0.030), group=None)
    xform(nose, rot('X', -40.0, (0.0, 0.2430, 0.0300)))
    cuts.append(nose)
    if CTX.fp:
        for z in (0.0300, 0.0380):
            cuts.append(box((0.0, 0.1820, z), (0.0480, 0.0700, 0.0022), group=None))
    boolean(cradle, cuts, pre_bevel=True)
    st = [(0.00, 0.0135, 0.0170, 0.0), (0.10, 0.0135, 0.0168, 0.0), (0.35, 0.0132, 0.0160, -0.0004),
          (0.60, 0.0134, 0.0162, 0.0), (0.85, 0.0140, 0.0170, 0.0006), (0.95, 0.0152, 0.0184, 0.0008),
          (1.00, 0.0145, 0.0177, 0.0008)]
    pistol_grip(FG_TOP, FG_RAKE, FG_LEN, st, exp=2.6, n=20, mat=POLY, bw=0.0016)
    if CTX.fp:
        r = math.radians(FG_RAKE)
        p = (0.0, math.cos(r), -math.sin(r))
        for t in (0.34, 0.54, 0.74):
            rings = []
            for dt, s in ((-0.014, 0.97), (-0.005, 1.07), (0.005, 1.07), (0.014, 0.97)):
                cc = grip_axis(FG_TOP, FG_RAKE, FG_LEN, t + dt / FG_LEN)
                rings.append(ring3(cc, (1, 0, 0), p, superellipse(0.0133 * s, 0.0161 * s, 2.6, 20)))
            loft(rings, mat=POLY, bw=0.0, ba=40.0)


def stock():
    rr = 0.0030
    for sx in (1.0, -1.0):
        x = sx * 0.0172
        path = [(x, REC_Y0 - 0.0100, 0.0600), (x, -0.2800, 0.0640), (x, -0.2880, -0.0330),
                (x, REC_Y0 - 0.0140, 0.0210)]
        sweep(fillet_path(path, 0.012, n=CTX.seg(5, 2)), rr, CTX.seg(12, 6), mat=METAL, bw=0.0)
    for y, z in ((-0.2812, 0.0500), (-0.2869, -0.0200)):
        cyl(rr, -0.0172, 0.0172, CTX.seg(12, 6), axis='X', c=(0.0, y, z), mat=METAL, bw=0.0)
    pad = prism(rrect(0.0, 0.0150, 0.0440, 0.1080, 0.0100, n=CTX.seg(4, 1)), 0.0120, axis='Y',
                at=-0.2925, mat='rubber', bw=0.0018)
    if CTX.fp:
        grooves = [box((0.0, -0.2985, z), (0.060, 0.0040, 0.0024), group=None)
                   for z in (-0.0240, -0.0060, 0.0120, 0.0300, 0.0480)]
        boolean(pad, grooves, pre_bevel=True)
    xform(pad, rot('X', -4.7, (0.0, -0.2925, 0.0150)))
    if CTX.fp:
        # rod ferrules where the frame meets the hinge cap
        for sx in (1.0, -1.0):
            for z in (0.0600, 0.0210):
                cyl(0.0042, -0.0005, 0.0060, 12, axis='Y', c=(sx * 0.0172, REC_Y0 - 0.0160, z),
                    sign=-1.0, mat='steel_worn', bw=0.0005)


def rail_and_sights():
    rail_top = picatinny(RAIL_Y0, RAIL_Y1, REC_TOP)
    # rear: flip-up aperture, deployed
    base = fillet([(-0.0580, rail_top - 0.0005), (-0.0340, rail_top - 0.0005), (-0.0340, rail_top + 0.0050),
                   (-0.0380, rail_top + 0.0070), (-0.0545, rail_top + 0.0070), (-0.0580, rail_top + 0.0050)],
                  [0, 0, 0.0015, 0.002, 0.002, 0.0015], n=3)
    prism(base, 0.0236, axis='X', mat=METAL, bw=0.0008)
    for sx in (1.0, -1.0):
        prism(fillet(rect(-0.0565, REC_TOP + 0.0060, -0.0355, rail_top + 0.0045), 0.0015), 0.0024,
              axis='X', at=sx * 0.0119, mat=METAL, bw=0.0006)
    zb = rail_top + 0.0060
    leaf = [(-0.0105, zb), (0.0105, zb), (0.0105, SIGHT_Z + 0.0095), (0.0084, SIGHT_Z + 0.0115),
            (0.0068, SIGHT_Z + 0.0095), (0.0068, SIGHT_Z + 0.0035)]
    a0 = math.acos(0.0068 / 0.0076)
    leaf += arc(0.0, SIGHT_Z, 0.0076, a0, math.pi - a0, 10)[1:-1]
    leaf += [(-0.0068, SIGHT_Z + 0.0035), (-0.0068, SIGHT_Z + 0.0095), (-0.0084, SIGHT_Z + 0.0115),
             (-0.0105, SIGHT_Z + 0.0095)]
    ap = circle(0.0, SIGHT_Z, 0.0026, CTX.seg(20, 12))
    prism(leaf, 0.0040, axis='Y', at=REAR_SIGHT_Y, holes=[ap], mat=METAL, bw=0.0006)
    cyl(0.0026, -0.0092, 0.0092, CTX.seg(14, 8), axis='X', c=(0.0, REAR_SIGHT_Y + 0.0008, zb + 0.0010),
        mat='steel_worn', bw=0.0004)
    # front: clamp ring on the shroud, hinged post between two ears, deployed
    c = (0.0, 0.0, BORE_Z)
    tube(0.0236, SHROUD_R - 0.0004, 0.2760, 0.2940, CTX.seg(28, 14), axis='Y', c=c, mat=METAL,
         bw=0.0010)
    prism(fillet([(0.2775, 0.0700), (0.2925, 0.0700), (0.2910, 0.0880), (0.2790, 0.0880)],
                 [0, 0, 0.002, 0.002], n=2), 0.0140, axis='X', mat=METAL, bw=0.0012)
    cyl(0.0030, -0.0085, 0.0085, CTX.seg(14, 8), axis='X', c=(0.0, FRONT_SIGHT_Y, 0.0865),
        mat='steel_worn', bw=0.0004)
    ears = [(-0.0110, 0.0855), (0.0110, 0.0855), (0.0110, SIGHT_Z + 0.0030),
            (0.0088, SIGHT_Z + 0.0055), (0.0064, SIGHT_Z + 0.0055), (0.0064, 0.0935),
            (-0.0064, 0.0935), (-0.0064, SIGHT_Z + 0.0055), (-0.0088, SIGHT_Z + 0.0055),
            (-0.0110, SIGHT_Z + 0.0030)]
    prism(ears, 0.0080, axis='Y', at=FRONT_SIGHT_Y, mat=METAL, bw=0.0007)
    prism([(-0.0015, 0.0930), (0.0015, 0.0930), (0.0011, SIGHT_Z), (-0.0011, SIGHT_Z)], 0.0028,
          axis='Y', at=FRONT_SIGHT_Y, mat='steel_worn', bw=0.0003)
    return rail_top


def bolt_group():
    g = 'bolt'
    ky = 0.1060
    cyl(0.0030, 0.0700, 0.0900, CTX.seg(12, 8), axis='Z', c=(0.0, ky, 0.0), mat='steel_worn',
        group=g, bw=0.0)
    revolve([(0.0, 0.0880), (0.0070, 0.0880), (0.0078, 0.0900), (0.0078, 0.0950), (0.0064, 0.0985),
             (0.0, 0.0985)], CTX.seg(20, 10), axis='Z', c=(0.0, ky, 0.0), mat=METAL, group=g,
            bw=0.0008)
    if CTX.fp:
        box((0.0150, 0.0425, 0.0575), (0.0030, 0.0440, 0.0180), mat='steel_worn', group=g,
            bw=0.0010)
        cyl(0.0055, 0.0, 0.0012, 16, axis='X', c=(0.0166, 0.0580, 0.0575), mat='steel_worn',
            group=g, bw=0.0003)


def build():
    receiver()
    grip()
    trigger()
    magazine()
    shroud_and_barrel()
    foregrip()
    stock()
    rail_top = rail_and_sights()
    bolt_group()
    empties = {
        'muzzle': (0.0, MUZZLE_Y, BORE_Z),
        'sight': (0.0, REAR_SIGHT_Y - EYE_RELIEF, SIGHT_Z),
        'eject': (0.0205, 0.0425, 0.0575),
        'grip_r': tuple(grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.42)),
        'grip_l': tuple(grip_axis(FG_TOP, FG_RAKE, FG_LEN, 0.45)),
        'mag_well': MAG_PIVOT,
        'optic_mount': (0.0, -0.0040, rail_top),
    }
    pivots = {
        'mag': MAG_PIVOT,
        'bolt': (0.0, 0.0425, 0.0575),
        'trigger': (0.0, 0.0480, 0.0120),
    }
    return finalize(ID, pivots=pivots, empties=empties)


if __name__ == '__main__':
    import build_all
    build_all.main(only=[ID])
