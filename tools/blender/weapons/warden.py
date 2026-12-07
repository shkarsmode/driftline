"""
WARDEN - bolt-action marksman rifle with a charged shot (DRIFTLINE armory).

A long fluted heavy barrel; under its front half a capacitor coil housing: three ribbed
cylinders held between two end plates, each cylinder carrying thin cyan glow rings.
Straight-pull bolt with the handle on the right, thumbhole stock with an adjustable
cheek riser, short top rail with folding backup irons (rear on the rail, front on the
coil housing), folded bipod under the forend. Desert tan, black and cyan.
"""

import math
import os
import sys

sys.dont_write_bytecode = True    # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common import (CTX, arc, box, boolean, capsule_y, circle, circles_hull, cyl,  # noqa: E402
                    fillet, finalize, picatinny, pin, prism, rect, revolve, rot, rrect, screw,
                    set_palette, stadium, tube, xform)

ID = 'warden'
TITLE = 'WARDEN'

BORE_Z = 0.072
REC_Y0, REC_Y1 = -0.125, 0.150
REC_BOT, REC_TOP = 0.046, 0.094
REC_HW = 0.0205
BED_HW = 0.0225
STOCK_HW = 0.0180
RAIL_Y0, RAIL_Y1 = -0.100, 0.120
SIGHT_Z = 0.1250
REAR_SIGHT_Y = -0.0880
FRONT_SIGHT_Y = 0.4620
EYE_RELIEF = 0.080
BARREL_R = 0.0128
BARREL_Y1 = 0.800
MUZZLE_Y = 0.858
FORE_Y0, FORE_Y1 = 0.150, 0.415
FORE_HW = 0.0255
PLATES = ((0.455, 0.469), (0.745, 0.759))
COILS = ((0.016, BORE_Z - 0.030), (-0.016, BORE_Z - 0.030), (0.0, BORE_Z - 0.053))
PORT = (0.0215, 0.022, 0.074)
HANDLE_ROOT = (0.0215, -0.052, 0.080)
MAG_Y = 0.104
MAG_PIVOT = (0.0, MAG_Y, 0.012)

SHOWCASE = dict(side='left', yaw=24.0, pitch=13.0, lens=70.0)

TAN = 'paint_tan'
POLY = 'polymer_dark'
METAL = 'gunmetal'
STEEL = 'steel_worn'
GLOW = 'accent_emissive'
CYAN = (0.05, 0.75, 1.0)

# coil cylinder radii and rib layout (m)
R_CORE, R_RIB, R_SM, R_COL = 0.0102, 0.0124, 0.0113, 0.0128
RIB, GAP = 0.0075, 0.0060
PACK = 4 * RIB + 3 * GAP
PACKS = (0.493, 0.583, 0.673)
GLOW_RINGS = (0.562, 0.652)


def _grip_front(z):
    return 0.024 + (z - 0.006) * (0.032 / 0.102)


def _grip_rear(z):
    return -0.020 + (z - 0.024) * (0.024 / 0.086)


GRIP_RAKE = math.degrees(math.atan(0.5 * (0.032 / 0.102 + 0.024 / 0.086)))


def receiver():
    sec = [(-REC_HW, REC_BOT), (REC_HW, REC_BOT), (REC_HW, REC_TOP - 0.010),
           (REC_HW - 0.006, REC_TOP), (-REC_HW + 0.006, REC_TOP), (-REC_HW, REC_TOP - 0.010)]
    rec = prism(sec, REC_Y1 - REC_Y0, axis='Y', at=(REC_Y0 + REC_Y1) / 2, mat=METAL, bw=0.0024)
    if not CTX.fp:
        return
    cuts = [
        box(PORT, (0.037, 0.068, 0.022), group=None),                                # port
        box((0.0215, -0.082, 0.080), (0.012, 0.076, 0.0085), group=None),           # handle slot
        prism(fillet(rect(-0.095, 0.0610, -0.037, 0.0750), 0.003, n=3), 0.006, axis='X',
              at=-REC_HW, group=None),                                                # charge window
    ]
    for sx, y0, y1 in ((-1.0, -0.024, 0.130), (1.0, 0.068, 0.130)):
        for z in (0.0640, 0.0715):
            cuts.append(box((sx * REC_HW, (y0 + y1) / 2, z), (0.003, y1 - y0, 0.0022), group=None))
    boolean(rec, cuts, pre_bevel=True)
    # charge meter: five cyan cells in the left window
    for k in range(5):
        box((-0.0183, -0.088 + k * 0.011, 0.0680), (0.0016, 0.0070, 0.0085), mat=GLOW, bw=0.0)


def chassis():
    prof = [(REC_Y0, 0.058), (0.162, 0.058), (0.162, 0.028), (0.150, 0.028), (0.136, 0.012),
            (0.004, 0.012), (-0.012, 0.030), (REC_Y0, 0.030)]
    prof = fillet(prof, [0.003, 0, 0, 0.004, 0.004, 0, 0, 0.004], n=3)
    bed = prism(prof, 2 * BED_HW, axis='X', mat=TAN, bw=0.0022)
    if CTX.fp:
        boolean(bed, [box((0.0, MAG_Y, 0.030), (0.0272, 0.0562, 0.040), group=None)],
                pre_bevel=True)
        for sx in (1.0, -1.0):
            for y in (-0.110, 0.140):
                screw((sx * BED_HW, y, 0.044), axis='X', sign=sx, r=0.0024)
        pin((0.0, 0.034, 0.024), 2 * BED_HW + 0.0004, r=0.0024)
        pin((0.0, 0.064, 0.024), 2 * BED_HW + 0.0004, r=0.0024)
    # magwell flare
    prism(rrect(0.0, MAG_Y, 0.0340, 0.0640, 0.0050, n=CTX.seg(3, 1)), 0.0100, axis='Z', at=0.0085,
          holes=[rrect(0.0, MAG_Y, 0.0272, 0.0562, 0.0030, n=2)], mat=TAN, bw=0.0012)
    # trigger guard
    outer = fillet([(0.022, 0.0130), (0.022, -0.012), (0.034, -0.026), (0.064, -0.026),
                    (0.072, -0.016), (0.072, 0.0130)], [0, 0.006, 0.006, 0.004, 0.006, 0], n=3)
    hole = fillet([(0.030, 0.0125), (0.030, -0.008), (0.038, -0.019), (0.060, -0.019),
                   (0.065, -0.013), (0.065, 0.0125)], [0, 0.005, 0.004, 0.003, 0.003, 0], n=3)
    prism(outer, 0.0120, axis='X', holes=[hole], mat=POLY, bw=0.0018)


def trigger():
    blade = [(0.044, 0.0130), (0.054, 0.0130), (0.056, 0.0040), (0.058, -0.0040), (0.061, -0.0105),
             (0.059, -0.0140), (0.054, -0.0100), (0.049, -0.0030), (0.046, 0.0050)]
    blade = fillet(blade, [0, 0, 0.004, 0.006, 0.0015, 0.0015, 0.006, 0.004, 0.002], n=3)
    prism(blade, 0.0065, axis='X', mat=METAL, group='trigger', bw=0.0010)


def magazine():
    g = 'mag'
    top, bot = 0.042, -0.060
    prism(rrect(0.0, MAG_Y, 0.0260, 0.0540, 0.0030, n=2), top - bot, axis='Z', at=(top + bot) / 2,
          mat=POLY, group=g, bw=0.0016)
    if CTX.fp:
        for sx in (1.0, -1.0):
            for k in range(3):
                box((sx * 0.0134, MAG_Y, bot + 0.016 + k * 0.014), (0.0012, 0.040, 0.0030),
                    mat=POLY, group=g, bw=0.0005)
    base = fillet([(MAG_Y - 0.031, bot - 0.008), (MAG_Y + 0.031, bot - 0.008),
                   (MAG_Y + 0.031, bot + 0.002), (MAG_Y - 0.031, bot + 0.002)],
                  [0.003, 0.003, 0.001, 0.001], n=2)
    prism(base, 0.0300, axis='X', mat=TAN, group=g, bw=0.0014)


def stock():
    # comb with a sloped nose, thumbhole behind the grip, skeleton cut through the butt
    outline = [(-0.180, 0.090), (-0.296, 0.090), (-0.312, 0.084), (-0.312, -0.056), (-0.298, -0.066),
               (-0.080, -0.088), (-0.008, -0.096), (0.024, 0.006), (0.024, 0.040), (REC_Y0, 0.040),
               (-0.140, 0.050)]
    n = CTX.seg(4, 2)
    outline = fillet(outline, [0.008, 0.010, 0.004, 0.004, 0.010, 0.024, 0.010, 0.006, 0, 0, 0.006],
                     n=n)
    thumb = fillet([(-0.020, 0.024), (-0.044, -0.062), (-0.160, -0.054), (-0.150, 0.030)],
                   [0.008, 0.012, 0.014, 0.014], n=n)
    skel = fillet([(-0.178, 0.064), (-0.284, 0.066), (-0.284, -0.040), (-0.186, -0.048)],
                  [0.010, 0.012, 0.012, 0.010], n=n)
    st = prism(outline, 2 * STOCK_HW, axis='X', holes=[thumb, skel], mat=TAN, bw=0.0035, bs=2)
    if CTX.fp:
        # bolt raceway: the bolt can travel back into the comb nose
        boolean(st, [cyl(0.0118, -0.218, -0.130, 16, axis='Y', c=(0.0, 0.0, BORE_Z), group=None)],
                pre_bevel=True)
    # rubber grip panels
    zt, zb, inset = -0.004, -0.074, 0.0065
    quad = [(_grip_rear(zb) + inset, zb), (_grip_front(zb) - inset, zb),
            (_grip_front(zt) - inset, zt), (_grip_rear(zt) + inset, zt)]
    for sx in (1.0, -1.0):
        panel = prism(fillet(quad, 0.006, n=3), 0.0030, axis='X', at=sx * (STOCK_HW + 0.0010),
                      mat='rubber', bw=0.0010)
        if CTX.fp:
            grooves = []
            for k in range(5):
                zc = zt + (zb - zt) * (0.16 + 0.17 * k)
                yc = 0.5 * (_grip_front(zc) + _grip_rear(zc))
                gb = box((sx * (STOCK_HW + 0.0025), yc, zc), (0.0030, 0.050, 0.0018), group=None)
                xform(gb, rot('X', -GRIP_RAKE, (0.0, yc, zc)))
                grooves.append(gb)
            boolean(panel, grooves, pre_bevel=True)
    # spacer and butt pad
    prism(rrect(0.0, 0.014, 0.0390, 0.1460, 0.0095, n=CTX.seg(4, 1)), 0.0040, axis='Y', at=-0.3135,
          mat=POLY, bw=0.0008)
    prism(rrect(0.0, 0.014, 0.0400, 0.1500, 0.0100, n=CTX.seg(4, 1)), 0.0165, axis='Y',
          at=-0.32325, mat='rubber', bw=0.0022)
    # adjustable cheek riser on two posts, lock knob on the left
    riser = fillet([(-0.284, 0.097), (-0.178, 0.097), (-0.170, 0.104), (-0.173, 0.113),
                    (-0.284, 0.114)], [0.004, 0.004, 0.004, 0.005, 0.005], n=3)
    prism(riser, 0.0320, axis='X', mat=POLY, bw=0.0025)
    for y in (-0.198, -0.258):
        cyl(0.0030, 0.086, 0.100, CTX.seg(12, 6), axis='Z', c=(0.0, y, 0.0), mat=STEEL, bw=0.0)
        if CTX.fp:
            cyl(0.0050, 0.0890, 0.0915, 14, axis='Z', c=(0.0, y, 0.0), mat=METAL, bw=0.0005)
    revolve([(0.0, 0.0), (0.0070, 0.0), (0.0070, 0.0060), (0.0058, 0.0076), (0.0, 0.0076)],
            CTX.seg(16, 8), axis='X', c=(-STOCK_HW + 0.0005, -0.228, 0.074), sign=-1.0, mat=METAL,
            bw=0.0006)


def barrel():
    c = (0.0, 0.0, BORE_Z)
    seg = CTX.seg(24, 12)
    b = revolve([(0.0042, 0.1450), (BARREL_R, 0.1450), (BARREL_R, BARREL_Y1), (0.0042, BARREL_Y1)],
                seg, axis='Y', c=c, closed=True, mat=METAL, bw=0.0)
    if CTX.fp:
        cuts = []
        rr = BARREL_R + 0.0018
        for y0, y1 in ((0.186, 0.398), (0.486, 0.728)):
            for k in range(6):
                th = math.radians(30.0 + 60.0 * k)
                cuts.append(capsule_y((rr * math.cos(th), 0.0, BORE_Z + rr * math.sin(th)), 0.0042,
                                      y0, y1, segs=10, steps=2, group=None))
        boolean(b, cuts)
    nut = tube(0.0176, 0.0110, 0.1480, 0.1720, seg, axis='Y', c=c, mat=METAL, bw=0.0010)
    if CTX.fp:
        notches = []
        for k in range(6):
            nb = box((0.0, 0.1720, BORE_Z + 0.0176), (0.0045, 0.0080, 0.0060), group=None)
            xform(nb, rot('Y', 30.0 + 60.0 * k, (0.0, 0.0, BORE_Z)))
            notches.append(nb)
        boolean(nut, notches, pre_bevel=True)
    md = revolve([(0.0060, 0.7930), (0.0150, 0.7930), (0.0162, 0.7970), (0.0162, 0.8530),
                  (0.0148, MUZZLE_Y), (0.0060, MUZZLE_Y)], CTX.seg(28, 14), axis='Y', c=c,
                 closed=True, mat=METAL, bw=0.0010)
    if CTX.fp:
        cuts = [prism(stadium(y, BORE_Z, 0.0200, 0.0055, n=4, angle=math.pi / 2), 0.040, axis='X',
                      group=None) for y in (0.8085, 0.8225, 0.8365)]
        boolean(md, cuts, pre_bevel=True)


def forend():
    pts = [(-FORE_HW, BORE_Z), (-FORE_HW, 0.036), (-0.0175, 0.028), (0.0175, 0.028), (FORE_HW, 0.036),
           (FORE_HW, BORE_Z), (0.0185, BORE_Z), (0.0185, 0.040), (-0.0185, 0.040), (-0.0185, BORE_Z)]
    fe = prism(pts, FORE_Y1 - FORE_Y0, axis='Y', at=(FORE_Y0 + FORE_Y1) / 2, mat=TAN, bw=0.0022)
    yn = FORE_Y1
    cuts = [prism([(yn - 0.0252, 0.020), (yn + 0.010, 0.020), (yn + 0.010, 0.0451)], 0.080,
                  axis='X', group=None)]
    if CTX.fp:
        for y in (0.200, 0.244, 0.288, 0.332):
            cuts.append(prism(stadium(y, 0.0555, 0.032, 0.0080, n=4), 0.070, axis='X', group=None))
    boolean(fe, cuts, pre_bevel=True)
    if CTX.fp:
        for sx in (1.0, -1.0):
            screw((sx * FORE_HW, 0.166, 0.046), axis='X', sign=sx, r=0.0022)


def bipod():
    y0, y1 = 0.356, 0.394
    prism(fillet([(y0, 0.030), (y1, 0.030), (y1, 0.022), (y1 - 0.008, 0.013), (y0 + 0.006, 0.013),
                  (y0, 0.020)], [0, 0, 0.003, 0.003, 0.003, 0.003], n=3), 0.0150, axis='X',
          mat=METAL, bw=0.0010)
    ky, kz = 0.384, 0.0190
    cyl(0.0022, -0.0200, 0.0200, CTX.seg(10, 6), axis='X', c=(0.0, ky, kz), mat=STEEL, bw=0.0)
    for sx in (1.0, -1.0):
        x = sx * 0.0125
        cyl(0.0065, -0.0045, 0.0045, CTX.seg(16, 8), axis='X', c=(x, ky, kz), mat=METAL, bw=0.0008)
        # folded leg: outer tube, lock collar, inner tube, rubber foot
        cyl(0.0042, 0.262, ky, CTX.seg(12, 6), axis='Y', c=(x, 0.0, kz), mat=METAL, bw=0.0)
        if CTX.fp:
            cyl(0.0050, 0.262, 0.270, 12, axis='Y', c=(x, 0.0, kz), mat=STEEL, bw=0.0004)
        cyl(0.0034, 0.222, 0.263, CTX.seg(10, 6), axis='Y', c=(x, 0.0, kz), mat=STEEL, bw=0.0)
        revolve([(0.0, 0.2080), (0.0040, 0.2080), (0.0056, 0.2120), (0.0056, 0.2225), (0.0, 0.2225)],
                CTX.seg(12, 6), axis='Y', c=(x, 0.0, kz), mat='rubber', bw=0.0)


def coil(x, z):
    c = (x, 0.0, z)
    ya, yb = PLATES[0][1] - 0.001, PLATES[1][0] + 0.001
    prof = [(0.0, ya), (R_COL, ya), (R_COL, 0.4770), (R_SM, 0.4790)]
    for i, p0 in enumerate(PACKS):
        prof.append((R_SM, p0))
        if CTX.fp:
            for k in range(4):
                a = p0 + k * (RIB + GAP)
                if k:
                    prof += [(R_CORE, a - GAP), (R_CORE, a)]
                prof += [(R_RIB, a), (R_RIB, a + RIB)]
        else:
            prof += [(R_RIB, p0), (R_RIB, p0 + PACK)]
        prof.append((R_SM, p0 + PACK))
        if i < len(GLOW_RINGS) and CTX.fp:
            yc = GLOW_RINGS[i]
            prof += [(R_SM, yc - 0.0032), (R_CORE, yc - 0.0032), (R_CORE, yc + 0.0032),
                     (R_SM, yc + 0.0032)]
    prof += [(R_SM, 0.7350), (R_COL, 0.7370), (R_COL, yb), (0.0, yb)]
    seg = CTX.seg(14, 8)
    revolve(prof, seg, axis='Y', c=c, mat=METAL, bw=0.0)
    for yc in GLOW_RINGS:
        tube(0.0117, R_CORE - 0.0002, yc - 0.0020, yc + 0.0020, seg, axis='Y', c=c, mat=GLOW,
             bw=0.0)


def coil_housing():
    outline = circles_hull([(0.0, BORE_Z, 0.0185)] + [(x, z, 0.0160) for x, z in COILS],
                           n=CTX.seg(24, 10))
    for y0, y1 in PLATES:
        prism(outline, y1 - y0, axis='Y', at=(y0 + y1) / 2, mat=TAN, bw=0.0020)
    for x, z in COILS:
        coil(x, z)
    if CTX.fp:
        for x, z in COILS:
            screw((x, PLATES[1][1], z), axis='Y', sign=1.0, r=0.0030)
            screw((x, PLATES[0][0], z), axis='Y', sign=-1.0, r=0.0030)


def rear_sight(rail_top):
    y = REAR_SIGHT_Y
    base = fillet([(y - 0.012, rail_top - 0.0005), (y + 0.012, rail_top - 0.0005),
                   (y + 0.012, rail_top + 0.0050), (y + 0.008, rail_top + 0.0070),
                   (y - 0.0085, rail_top + 0.0070), (y - 0.012, rail_top + 0.0050)],
                  [0, 0, 0.0015, 0.002, 0.002, 0.0015], n=3)
    prism(base, 0.0236, axis='X', mat=METAL, bw=0.0008, bs=1)
    for sx in (1.0, -1.0):
        prism(fillet(rect(y - 0.0105, REC_TOP + 0.0060, y + 0.0105, rail_top + 0.0045), 0.0015),
              0.0024, axis='X', at=sx * 0.0119, mat=METAL, bw=0.0006)
    zb = rail_top + 0.0060
    leaf = [(-0.0105, zb), (0.0105, zb), (0.0105, SIGHT_Z + 0.0095), (0.0084, SIGHT_Z + 0.0115),
            (0.0068, SIGHT_Z + 0.0095), (0.0068, SIGHT_Z + 0.0035)]
    a0 = math.acos(0.0068 / 0.0076)
    leaf += arc(0.0, SIGHT_Z, 0.0076, a0, math.pi - a0, 10)[1:-1]
    leaf += [(-0.0068, SIGHT_Z + 0.0035), (-0.0068, SIGHT_Z + 0.0095), (-0.0084, SIGHT_Z + 0.0115),
             (-0.0105, SIGHT_Z + 0.0095)]
    ap = circle(0.0, SIGHT_Z, 0.0026, CTX.seg(20, 12))
    prism(leaf, 0.0040, axis='Y', at=y, holes=[ap], mat=METAL, bw=0.0006, bs=1)
    cyl(0.0026, -0.0092, 0.0092, CTX.seg(14, 8), axis='X', c=(0.0, y + 0.0008, zb + 0.0010),
        mat=STEEL, bw=0.0004)


def front_sight():
    y = FRONT_SIGHT_Y
    tower = fillet([(y - 0.0068, 0.0840), (y + 0.0068, 0.0840), (y + 0.0062, 0.0990),
                    (y - 0.0062, 0.0990)], [0, 0, 0.0015, 0.0015], n=2)
    prism(tower, 0.0150, axis='X', mat=METAL, bw=0.0010)
    ears = [(-0.0105, 0.0975), (0.0105, 0.0975), (0.0105, SIGHT_Z + 0.0030),
            (0.0085, SIGHT_Z + 0.0055), (0.0062, SIGHT_Z + 0.0055), (0.0062, 0.1045),
            (-0.0062, 0.1045), (-0.0062, SIGHT_Z + 0.0055), (-0.0085, SIGHT_Z + 0.0055),
            (-0.0105, SIGHT_Z + 0.0030)]
    prism(ears, 0.0080, axis='Y', at=y, mat=METAL, bw=0.0007, bs=1)
    prism([(-0.0015, 0.1040), (0.0015, 0.1040), (0.0011, SIGHT_Z), (-0.0011, SIGHT_Z)], 0.0028,
          axis='Y', at=y, mat=STEEL, bw=0.0003)
    cyl(0.0028, -0.0080, 0.0080, CTX.seg(14, 8), axis='X', c=(0.0, y, 0.0990), mat=STEEL,
        bw=0.0004)


def bolt():
    g = 'bolt'
    c = (0.0, 0.0, BORE_Z)
    if CTX.fp:
        revolve([(0.0, -0.1200), (0.0092, -0.1200), (0.0092, 0.0400), (0.0100, 0.0410),
                 (0.0100, 0.0520), (0.0090, 0.0540), (0.0, 0.0540)], 20, axis='Y', c=c, mat=STEEL,
                group=g, bw=0.0)
        box((0.0094, 0.0460, BORE_Z + 0.0035), (0.0030, 0.0120, 0.0040), mat=STEEL, group=g,
            bw=0.0004)
    revolve([(0.0, -0.1385), (0.0085, -0.1385), (0.0105, -0.1365), (0.0112, -0.1330),
             (0.0112, -0.1240), (0.0, -0.1240)], CTX.seg(24, 10), axis='Y', c=c, mat=METAL,
            group=g, bw=0.0008)
    if CTX.fp:
        tube(0.0068, 0.0046, -0.1392, -0.1380, 20, axis='Y', c=c, mat=GLOW, group=g, bw=0.0)
    # straight-pull handle: root block riding in the slot, rod, oversized knob
    h = 'bolt_handle'
    rx, ry, rz = HANDLE_ROOT
    box((0.0225, ry, rz), (0.0110, 0.0120, 0.0078), mat=METAL, group=h, bw=0.0010)
    rod = cyl(0.0034, 0.0, 0.0240, CTX.seg(14, 8), axis='X', c=(0.0260, ry, rz), mat=METAL,
              group=h, bw=0.0)
    knob = revolve([(0.0, 0.0), (0.0058, 0.0), (0.0084, 0.0028), (0.0092, 0.0080), (0.0086, 0.0136),
                    (0.0062, 0.0168), (0.0, 0.0168)], CTX.seg(20, 10), axis='X',
                   c=(0.0480, ry, rz), mat=POLY, group=h, bw=0.0)
    M = rot('Y', 14.0, HANDLE_ROOT) @ rot('Z', -8.0, HANDLE_ROOT)
    for o in (rod, knob):
        xform(o, M)


def build():
    set_palette(accent_emissive=dict(color=CYAN, metallic=0.0, roughness=0.30, emission=CYAN,
                                     strength=5.0))
    receiver()
    chassis()
    trigger()
    magazine()
    stock()
    barrel()
    forend()
    bipod()
    coil_housing()
    rail_top = picatinny(RAIL_Y0, RAIL_Y1, REC_TOP)
    rear_sight(rail_top)
    front_sight()
    bolt()
    zg = -0.035
    empties = {
        'muzzle': (0.0, MUZZLE_Y, BORE_Z),
        'sight': (0.0, REAR_SIGHT_Y - EYE_RELIEF, SIGHT_Z),
        'eject': (REC_HW, PORT[1], PORT[2]),
        'grip_r': (0.0, 0.5 * (_grip_front(zg) + _grip_rear(zg)), zg),
        'grip_l': (0.0, 0.300, 0.028),
        'mag_well': MAG_PIVOT,
        'optic_mount': (0.0, 0.5 * (RAIL_Y0 + RAIL_Y1), rail_top),
    }
    pivots = {
        'mag': MAG_PIVOT,
        'bolt': (0.0, 0.054, BORE_Z),
        'bolt_handle': HANDLE_ROOT,
        'trigger': (0.0, 0.050, 0.012),
    }
    parents = {'bolt_handle': 'bolt'}
    return finalize(ID, pivots=pivots, parents=parents, empties=empties)


if __name__ == '__main__':
    import build_all
    build_all.main(only=[ID])
