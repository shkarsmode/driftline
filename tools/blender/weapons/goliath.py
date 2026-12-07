"""
GOLIATH - .60 calibre anti-materiel rifle (DRIFTLINE armory).

About 1.45 m long. Open skeleton chassis: truss-cut forend walls and a stock made of a
top bar, a butt and one diagonal strut, with a folding monopod tucked under the butt.
Heavy tapered barrel ending in a huge two-chamber box brake. A big integrated high-power
scope (angular housing, gold rings and turret caps, dark glass with no tint), vertical
box magazine, bolt handle with an oversized gold knob. Black, gunmetal and gold.
"""

import math
import os
import sys

from mathutils import Matrix, Vector

sys.dont_write_bytecode = True    # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common import (CTX, box, boolean, chamfer_rect, cyl, fillet, fillet_path,  # noqa: E402
                    finalize, grip_axis, loft, offset_poly, picatinny, pin, pistol_grip, prism,
                    rect, revolve, ring3, rot, rrect, screw, stadium, sweep, tube, xform)

ID = 'goliath'
TITLE = 'GOLIATH'

BORE_Z = 0.085
REC_Y0, REC_Y1 = -0.150, 0.245
REC_BOT, REC_TOP = 0.050, 0.118
REC_HW = 0.032
CH_HW = 0.034
STOCK_HW = 0.022
RAIL_Y0, RAIL_Y1 = -0.140, 0.225
# scoped weapon: the sight check casts rays at the two glass discs instead of irons
SIGHT_MODE = 'optic'
SIGHT_Z = 0.168
OCULAR_Y = -0.1256      # rear face of the eyepiece glass
OBJECTIVE_Y = 0.3045    # front face of the objective glass
EYE_RELIEF = 0.090
BARREL_Y1 = 0.905
BRAKE_Y0, BRAKE_Y1 = 0.900, 1.030
MUZZLE_Y = BRAKE_Y1
FORE_Y0, FORE_Y1 = 0.245, 0.640
FORE_HW, FORE_IN = 0.034, 0.0275
GRIP_TOP = (0.0, 0.0, 0.014)
GRIP_RAKE = 16.0
GRIP_LEN = 0.110
MAG_Y = 0.155
MAG_PIVOT = (0.0, MAG_Y, 0.014)
PORT = (0.032, 0.070, 0.087)
TURRET_Y = 0.068

SHOWCASE = dict(side='left', yaw=24.0, pitch=13.0, lens=70.0)

BLACK = 'polymer_dark'
METAL = 'gunmetal'
GOLD = 'anodized_gold'
STEEL = 'steel_worn'
GLASS = 'glass_dark'


def gear(cu, cv, r_out, r_in, teeth):
    """Knurled dial outline: trapezoidal teeth around (cu, cv)."""
    pts = []
    da = 2 * math.pi / teeth
    for k in range(teeth):
        a = k * da
        for f, r in ((0.0, r_in), (0.18, r_out), (0.5, r_out), (0.68, r_in)):
            pts.append((cu + r * math.cos(a + f * da), cv + r * math.sin(a + f * da)))
    return pts


def receiver():
    sec = [(-REC_HW, REC_BOT), (REC_HW, REC_BOT), (REC_HW, REC_TOP - 0.012),
           (REC_HW - 0.010, REC_TOP), (-REC_HW + 0.010, REC_TOP), (-REC_HW, REC_TOP - 0.012)]
    rec = prism(sec, REC_Y1 - REC_Y0, axis='Y', at=(REC_Y0 + REC_Y1) / 2, mat=METAL, bw=0.0030)
    if not CTX.fp:
        return
    cuts = [
        box(PORT, (0.044, 0.100, 0.030), group=None),                                 # port
        box((REC_HW, -0.128, BORE_Z), (0.016, 0.020, 0.022), group=None),            # handle notch
        prism(fillet(rect(-0.125, 0.066, 0.050, 0.104), 0.004, n=3), 0.006, axis='X',
              at=-REC_HW, group=None),                                                 # left panel
    ]
    for sx, y0, y1 in ((-1.0, 0.068, 0.232), (1.0, 0.132, 0.232)):
        for z in (0.0780, 0.0920):
            cuts.append(box((sx * REC_HW, (y0 + y1) / 2, z), (0.003, y1 - y0, 0.0026), group=None))
    boolean(rec, cuts, pre_bevel=True)
    for y in (-0.117, 0.042):
        for z in (0.0715, 0.0985):
            screw((-REC_HW + 0.003, y, z), axis='X', sign=-1.0, r=0.0022)
    # gold safety lever on the right, behind the port
    cyl(0.0060, 0.0, 0.0030, 16, axis='X', c=(REC_HW, -0.060, 0.066), mat=METAL, bw=0.0006)
    prism(fillet([(-0.062, 0.0635), (-0.036, 0.0620), (-0.034, 0.0670), (-0.062, 0.0690)],
                 [0.002, 0.002, 0.002, 0.002], n=2), 0.0024, axis='X', at=REC_HW + 0.0036,
          mat=GOLD, bw=0.0006)


def chassis():
    prof = fillet([(-0.178, 0.056), (0.252, 0.056), (0.252, 0.030), (0.245, 0.030), (0.230, 0.014),
                   (-0.178, 0.014)], [0.003, 0, 0, 0.004, 0.006, 0.004], n=3)
    ch = prism(prof, 2 * CH_HW, axis='X', mat=BLACK, bw=0.0024)
    if CTX.fp:
        cuts = [box((0.0, MAG_Y, 0.034), (0.0332, 0.1412, 0.044), group=None)]
        for sx in (1.0, -1.0):
            cuts.append(box((sx * CH_HW, -0.090, 0.035), (0.003, 0.150, 0.0025), group=None))
        boolean(ch, cuts, pre_bevel=True)
        for sx in (1.0, -1.0):
            for y in (-0.165, 0.238):
                screw((sx * CH_HW, y, 0.035), axis='X', sign=sx, r=0.0026)
        pin((0.0, 0.036, 0.030), 2 * CH_HW + 0.0004, r=0.0026)
        pin((0.0, 0.066, 0.030), 2 * CH_HW + 0.0004, r=0.0026)
    # magwell flare and the gold release paddle behind it
    prism(rrect(0.0, MAG_Y, 0.0420, 0.1500, 0.0060, n=CTX.seg(3, 1)), 0.0110, axis='Z', at=0.0095,
          holes=[rrect(0.0, MAG_Y, 0.0332, 0.1412, 0.0030, n=2)], mat=BLACK, bw=0.0014)
    prism(fillet(rect(MAG_Y - 0.0790, -0.0040, MAG_Y - 0.0730, 0.0120), [0.002, 0.002, 0, 0], n=2),
          0.0160, axis='X', mat=GOLD, bw=0.0008)
    # trigger guard
    outer = fillet([(0.022, 0.0145), (0.022, -0.012), (0.034, -0.028), (0.068, -0.028),
                    (0.078, -0.017), (0.078, 0.0145)], [0, 0.006, 0.006, 0.004, 0.006, 0], n=3)
    hole = fillet([(0.030, 0.0140), (0.030, -0.008), (0.038, -0.020), (0.064, -0.020),
                   (0.070, -0.013), (0.070, 0.0140)], [0, 0.005, 0.004, 0.003, 0.003, 0], n=3)
    prism(outer, 0.0140, axis='X', holes=[hole], mat=BLACK, bw=0.0018)


def grip():
    st = [(0.00, 0.0182, 0.0250, 0.0), (0.12, 0.0182, 0.0248, 0.0), (0.35, 0.0184, 0.0244, -0.0006),
          (0.60, 0.0188, 0.0250, 0.0), (0.85, 0.0192, 0.0258, 0.0006), (0.96, 0.0198, 0.0266, 0.0008),
          (1.00, 0.0204, 0.0272, 0.0008)]
    pistol_grip(GRIP_TOP, GRIP_RAKE, GRIP_LEN, st, exp=3.2, n=24, mat=BLACK, bw=0.0020)
    if not CTX.fp:
        return
    r = math.radians(GRIP_RAKE)
    p = (0.0, math.cos(r), -math.sin(r))
    c0 = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.14)
    c1 = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.84)
    hb = 0.0165
    quad = [(c0[1] - p[1] * hb, c0[2] - p[2] * hb), (c0[1] + p[1] * hb, c0[2] + p[2] * hb),
            (c1[1] + p[1] * (hb + 0.001), c1[2] + p[2] * (hb + 0.001)),
            (c1[1] - p[1] * (hb + 0.001), c1[2] - p[2] * (hb + 0.001))]
    for sx in (1.0, -1.0):
        panel = prism(fillet(quad, 0.006, n=3), 0.0040, axis='X', at=sx * 0.0185, mat='rubber',
                      bw=0.0010)
        grooves = []
        for k in range(7):
            cc = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.22 + k * 0.095)
            gb = box((sx * 0.0210, cc[1], cc[2]), (0.0030, 0.046, 0.0018), group=None)
            xform(gb, rot('X', -GRIP_RAKE, (0, cc[1], cc[2])))
            grooves.append(gb)
        boolean(panel, grooves, pre_bevel=True)


def trigger():
    blade = [(0.046, 0.0145), (0.057, 0.0145), (0.059, 0.0050), (0.061, -0.0040), (0.064, -0.0110),
             (0.062, -0.0150), (0.057, -0.0110), (0.052, -0.0030), (0.048, 0.0060)]
    blade = fillet(blade, [0, 0, 0.004, 0.006, 0.0015, 0.0015, 0.006, 0.004, 0.002], n=3)
    prism(blade, 0.0070, axis='X', mat=GOLD, group='trigger', bw=0.0010)


def magazine():
    g = 'mag'
    top, bot = 0.048, -0.078
    prism(rrect(0.0, MAG_Y, 0.0320, 0.1400, 0.0040, n=2), top - bot, axis='Z', at=(top + bot) / 2,
          mat=BLACK, group=g, bw=0.0020)
    if CTX.fp:
        for sx in (1.0, -1.0):
            for dy in (-0.042, 0.0, 0.042):
                box((sx * 0.0166, MAG_Y + dy, -0.034), (0.0014, 0.0070, 0.066), mat=BLACK, group=g,
                    bw=0.0005)
    base = fillet([(MAG_Y - 0.074, bot - 0.009), (MAG_Y + 0.074, bot - 0.009),
                   (MAG_Y + 0.074, bot + 0.002), (MAG_Y - 0.074, bot + 0.002)],
                  [0.003, 0.003, 0.001, 0.001], n=2)
    prism(base, 0.0360, axis='X', mat=METAL, group=g, bw=0.0016)


def stock():
    n = CTX.seg(4, 2)
    outline = fillet([(-0.175, 0.112), (-0.212, 0.128), (-0.388, 0.128), (-0.400, 0.118),
                      (-0.400, -0.042), (-0.386, -0.052), (-0.180, 0.012), (-0.150, 0.030),
                      (-0.150, 0.045), (-0.175, 0.045)],
                     [0.006, 0.010, 0.006, 0.004, 0.006, 0.008, 0.004, 0, 0, 0], n=n)
    front = fillet([(-0.196, 0.106), (-0.286, 0.106), (-0.204, 0.027)], [0.008, 0.010, 0.008], n=n)
    rear = fillet([(-0.315, 0.106), (-0.382, 0.106), (-0.382, -0.031), (-0.224, 0.018)],
                  [0.010, 0.010, 0.010, 0.008], n=n)
    prism(outline, 2 * STOCK_HW, axis='X', holes=[front, rear], mat=BLACK, bw=0.0030, bs=2)
    # cheek pad and butt pad
    prism(fillet(rect(-0.350, 0.124, -0.232, 0.137), [0.004, 0.004, 0.005, 0.005], n=3), 0.0380,
          axis='X', mat='rubber', bw=0.0020)
    prism(rrect(0.0, 0.038, 0.0480, 0.1780, 0.0100, n=CTX.seg(4, 1)), 0.0200, axis='Y', at=-0.4095,
          mat='rubber', bw=0.0025)
    if CTX.fp:
        for sx in (1.0, -1.0):
            screw((sx * STOCK_HW, -0.1855, 0.075), axis='X', sign=sx, r=0.0024)
            screw((sx * STOCK_HW, -0.391, 0.040), axis='X', sign=sx, r=0.0024)


def monopod():
    """Folding monopod hinged under the butt, folded forward along the bottom bar."""
    slope = math.atan2(0.064, 0.206)
    hinge = Vector((0.0, -0.362, -0.0575))
    box((0.0, -0.362, -0.050), (0.018, 0.022, 0.016), mat=METAL, bw=0.0012)
    parts = [
        cyl(0.0075, -0.0090, 0.0090, CTX.seg(16, 8), axis='X', c=(0.0, 0.0, 0.0), mat=METAL,
            bw=0.0008),
        cyl(0.0068, 0.004, 0.092, CTX.seg(16, 8), axis='Y', c=(0.0, 0.0, 0.0), mat=METAL, bw=0.0),
        cyl(0.0052, 0.090, 0.138, CTX.seg(12, 6), axis='Y', c=(0.0, 0.0, 0.0), mat=STEEL, bw=0.0),
        revolve([(0.0, 0.134), (0.0060, 0.134), (0.0100, 0.138), (0.0100, 0.148), (0.0080, 0.151),
                 (0.0, 0.151)], CTX.seg(16, 8), axis='Y', c=(0.0, 0.0, 0.0), mat='rubber', bw=0.0),
    ]
    if CTX.fp:
        dial = prism(gear(0.0, 0.0, 0.0098, 0.0090, 18), 0.014, axis='Y', at=0.088, mat=GOLD, bw=0.0)
        parts.append(dial)
        parts.append(cyl(0.0020, -0.0110, 0.0110, 10, axis='X', c=(0.0, 0.0, 0.0), mat=STEEL,
                         bw=0.0))
    else:
        parts.append(cyl(0.0094, 0.081, 0.095, 8, axis='Y', c=(0.0, 0.0, 0.0), mat=GOLD, bw=0.0))
    M = Matrix.Translation(hinge) @ rot('X', math.degrees(slope))
    for o in parts:
        xform(o, M)


def barrel():
    c = (0.0, 0.0, BORE_Z)
    seg = CTX.seg(28, 12)
    revolve([(0.0078, 0.2300), (0.0235, 0.2300), (0.0235, 0.3400), (0.0210, 0.3750),
             (0.0198, BARREL_Y1), (0.0078, BARREL_Y1)], seg, axis='Y', c=c, closed=True, mat=METAL,
            bw=0.0)
    nut = tube(0.0270, 0.0220, 0.2440, 0.2680, seg, axis='Y', c=c, mat=METAL, bw=0.0012)
    if CTX.fp:
        notches = []
        for k in range(6):
            nb = box((0.0, 0.2680, BORE_Z + 0.0270), (0.0060, 0.0090, 0.0080), group=None)
            xform(nb, rot('Y', 30.0 + 60.0 * k, (0.0, 0.0, BORE_Z)))
            notches.append(nb)
        boolean(nut, notches, pre_bevel=True)


def brake():
    c = (0.0, 0.0, BORE_Z)
    sec = chamfer_rect(0.0, BORE_Z, 0.072, 0.052, 0.009)
    br = prism(sec, BRAKE_Y1 - BRAKE_Y0, axis='Y', at=(BRAKE_Y0 + BRAKE_Y1) / 2, mat=METAL,
               bw=0.0025)
    cuts = [cyl(0.0105, BRAKE_Y0 - 0.010, BRAKE_Y1 + 0.010, CTX.seg(24, 12), axis='Y', c=c,
                group=None)]
    for y0, y1 in ((0.914, 0.956), (0.970, 1.014)):
        cuts.append(prism(fillet(rect(y0, BORE_Z - 0.016, y1, BORE_Z + 0.016), 0.004,
                                 n=CTX.seg(3, 1)), 0.100, axis='X', group=None))
    if CTX.fp:
        for yc in (0.925, 0.945, 0.981, 1.003):
            cuts.append(prism(stadium(0.0, yc, 0.040, 0.0045, n=4), 0.030, axis='Z',
                              at=BORE_Z + 0.026, group=None))
    boolean(br, cuts, pre_bevel=True)
    nut = tube(0.0265, 0.0195, 0.8840, 0.9010, CTX.seg(28, 12), axis='Y', c=c, mat=GOLD,
               bw=0.0010)
    if CTX.fp:
        notches = []
        for k in range(4):
            nb = box((0.0, 0.8925, BORE_Z + 0.0265), (0.0070, 0.0070, 0.0060), group=None)
            xform(nb, rot('Y', 45.0 + 90.0 * k, (0.0, 0.0, BORE_Z)))
            notches.append(nb)
        boolean(nut, notches, pre_bevel=True)


def forend():
    pts = [(-FORE_HW, 0.100), (-FORE_HW, 0.038), (-0.026, 0.030), (0.026, 0.030), (FORE_HW, 0.038),
           (FORE_HW, 0.100), (FORE_IN, 0.100), (FORE_IN, 0.040), (-FORE_IN, 0.040),
           (-FORE_IN, 0.100)]
    fe = prism(pts, FORE_Y1 - FORE_Y0, axis='Y', at=(FORE_Y0 + FORE_Y1) / 2, mat=BLACK, bw=0.0024)
    yn = FORE_Y1
    cuts = [prism([(yn - 0.0422, 0.020), (yn + 0.010, 0.020), (yn + 0.010, 0.0435)], 0.100,
                  axis='X', group=None)]
    # open truss: alternating triangles through both walls
    L, y0, zl, zh = 0.070, 0.270, 0.042, 0.092
    tris = []
    for k in range(5):
        tris.append([(y0 + k * L, zl), (y0 + (k + 1) * L, zl), (y0 + (k + 0.5) * L, zh)])
        if k < 4:
            tris.append([(y0 + (k + 0.5) * L, zh), (y0 + (k + 1) * L, zl),
                         (y0 + (k + 1.5) * L, zh)])
    for t in tris:
        cuts.append(prism(fillet(offset_poly(t, -0.0048), 0.003, n=CTX.seg(2, 1)), 0.100, axis='X',
                          group=None))
    boolean(fe, cuts, pre_bevel=True)
    if CTX.fp:
        pin((0.0, 0.629, 0.094), 2 * FORE_HW + 0.0004, r=0.0028)
        for sx in (1.0, -1.0):
            screw((sx * FORE_HW, 0.256, 0.070), axis='X', sign=sx, r=0.0024)


def scope(rail_top):
    """Integrated high-power scope: angular housing on a full-length mount spine."""
    c = (0.0, 0.0, SIGHT_Z)
    small = chamfer_rect(0.0, SIGHT_Z, 0.050, 0.050, 0.013)
    big = chamfer_rect(0.0, SIGHT_Z, 0.078, 0.078, 0.020)
    rings = [ring3((0.0, y, 0.0), (1, 0, 0), (0, 0, 1), s)
             for y, s in ((-0.070, small), (0.198, small), (0.228, big), (0.315, big))]
    body = loft(rings, mat=BLACK, bw=0.0030, ba=30.0)
    cuts = [cyl(0.0320, 0.3030, 0.3250, CTX.seg(32, 16), axis='Y', c=c, group=None)]
    if CTX.fp:
        # panel grooves along the housing flanks
        for sx in (1.0, -1.0):
            for z in (SIGHT_Z - 0.0060, SIGHT_Z + 0.0060):
                cuts.append(box((sx * 0.025, 0.150, z), (0.003, 0.070, 0.0018), group=None))
    boolean(body, cuts, pre_bevel=True)
    cyl(0.0322, 0.3025, OBJECTIVE_Y, CTX.seg(32, 16), axis='Y', c=c, mat=GLASS, bw=0.0)
    if CTX.fp:
        tube(0.0321, 0.0296, 0.3035, 0.3065, 32, axis='Y', c=c, mat=METAL, bw=0.0)
    # eyepiece, rubber eyecup, ocular glass
    seg = CTX.seg(28, 14)
    revolve([(0.0, -0.1240), (0.0190, -0.1240), (0.0215, -0.1200), (0.0215, -0.0940),
             (0.0200, -0.0860), (0.0200, -0.0680), (0.0, -0.0680)], seg, axis='Y', c=c, mat=BLACK,
            bw=0.0)
    tube(0.0228, 0.0186, -0.1360, -0.1200, seg, axis='Y', c=c, mat='rubber', bw=0.0)
    cyl(0.0188, OCULAR_Y, -0.1242, seg, axis='Y', c=c, mat=GLASS, bw=0.0)
    if CTX.fp:
        for y in (-0.0900, -0.0840):
            tube(0.0208, 0.0192, y - 0.0012, y + 0.0012, 28, axis='Y', c=c, mat=METAL, bw=0.0)
    # mount spine clamping the rail along the whole housing
    spine = prism(fillet([(-0.0165, rail_top - 0.0085), (0.0165, rail_top - 0.0085),
                          (0.0140, SIGHT_Z - 0.0200), (-0.0140, SIGHT_Z - 0.0200)],
                         [0.0015, 0.0015, 0, 0], n=2), 0.240, axis='Y', at=0.065, mat=BLACK,
                  bw=0.0020)
    if CTX.fp:
        boolean(spine, [prism(stadium(y, rail_top + 0.0075, 0.034, 0.0070, n=4), 0.050, axis='X',
                              group=None) for y in (-0.010, 0.120)], pre_bevel=True)
        for y in (-0.048, 0.035, 0.178):
            screw((-0.0165, y, rail_top - 0.0040), axis='X', sign=-1.0, r=0.0026)
    # turret saddle with elevation (top), windage (right) and parallax (left) dials
    box((0.0, TURRET_Y, SIGHT_Z), (0.060, 0.046, 0.058), mat=BLACK, bw=0.0040)
    dials = (('Z', 1.0, 0.0165, 0.0155), ('X', 1.0, 0.0155, 0.0145), ('X', -1.0, 0.0130, 0.0122))
    for axis, sgn, r_out, r_in in dials:
        a0, a1, a2, a3 = 0.028, 0.034, 0.050, 0.054
        if axis == 'X' and sgn < 0:
            a2, a3 = 0.045, 0.049
        cc = (0.0, TURRET_Y, 0.0) if axis == 'Z' else (0.0, TURRET_Y, SIGHT_Z)
        off = SIGHT_Z if axis == 'Z' else 0.0
        cyl(r_out + 0.0008, sgn * a0 + off, sgn * a1 + off, CTX.seg(28, 12), axis=axis, c=cc,
            mat=METAL, bw=0.0008)
        if CTX.fp:
            if axis == 'Z':
                prof = gear(0.0, TURRET_Y, r_out, r_in, 28)
                at = off + 0.5 * (a1 + a2)
            else:
                prof = gear(TURRET_Y, SIGHT_Z, r_out, r_in, 24)
                at = sgn * 0.5 * (a1 + a2)
            prism(prof, a2 - a1, axis=axis, at=at, mat=METAL, bw=0.0)
        else:
            cyl(r_out, sgn * a1 + off, sgn * a2 + off, 12, axis=axis, c=cc, mat=METAL, bw=0.0)
        cyl(r_in - 0.0012, sgn * a2 + off, sgn * a3 + off, CTX.seg(28, 12), axis=axis, c=cc,
            mat=GOLD, bw=0.0010)
    # gold clamp bands around housing and spine
    for y in (-0.030, 0.160):
        band = prism(chamfer_rect(0.0, SIGHT_Z - 0.0035, 0.058, 0.065, 0.016), 0.014, axis='Y', at=y,
                     mat=GOLD, bw=0.0012)
        if CTX.fp:
            boolean(band, [box((sx * 0.029, y, SIGHT_Z), (0.004, 0.020, 0.0016), group=None)
                           for sx in (1.0, -1.0)], pre_bevel=True)
            for sx in (1.0, -1.0):
                screw((sx * 0.029, y, SIGHT_Z - 0.0080), axis='X', sign=sx, r=0.0026)

def bolt():
    g = 'bolt'
    c = (0.0, 0.0, BORE_Z)
    if CTX.fp:
        revolve([(0.0, -0.1480), (0.0145, -0.1480), (0.0145, 0.1000), (0.0160, 0.1020),
                 (0.0160, 0.1160), (0.0148, 0.1200), (0.0, 0.1200)], 24, axis='Y', c=c, mat=STEEL,
                group=g, bw=0.0)
        box((0.0142, 0.1080, BORE_Z + 0.0060), (0.0040, 0.0160, 0.0050), mat=STEEL, group=g,
            bw=0.0005)
    revolve([(0.0, -0.1700), (0.0120, -0.1700), (0.0160, -0.1660), (0.0170, -0.1600),
             (0.0170, -0.1480), (0.0, -0.1480)], CTX.seg(28, 12), axis='Y', c=c, mat=METAL,
            group=g, bw=0.0010)
    if CTX.fp:
        cyl(0.0040, -0.1730, -0.1690, 16, axis='Y', c=c, mat=GOLD, group=g, bw=0.0)
    # handle: root through the notch, swept arm, oversized gold knob
    h = 'bolt_handle'
    ry, rz = -0.128, BORE_Z
    cyl(0.0080, 0.010, 0.040, CTX.seg(16, 8), axis='X', c=(0.0, ry, rz), mat=METAL, group=h,
        bw=0.0008)
    p0 = Vector((0.036, ry, rz))
    p1 = Vector((0.050, ry - 0.004, rz - 0.006))
    p2 = Vector((0.060, ry - 0.012, rz - 0.024))
    sweep(fillet_path([p0, p1, p2], 0.010, n=CTX.seg(4, 2)), 0.0058, CTX.seg(14, 8), mat=METAL,
          group=h, bw=0.0)
    d = (p2 - p1).normalized()
    knob = revolve([(0.0, -0.0145), (0.0080, -0.0140), (0.0118, -0.0105), (0.0132, -0.0040),
                    (0.0132, 0.0060), (0.0118, 0.0115), (0.0080, 0.0145), (0.0, 0.0150)],
                   CTX.seg(24, 12), axis='Z', c=(0.0, 0.0, 0.0), mat=GOLD, group=h, bw=0.0)
    R = Vector((0.0, 0.0, 1.0)).rotation_difference(d).to_matrix().to_4x4()
    xform(knob, Matrix.Translation(p2 + d * 0.012) @ R)


def build():
    receiver()
    chassis()
    grip()
    trigger()
    magazine()
    stock()
    monopod()
    barrel()
    brake()
    forend()
    rail_top = picatinny(RAIL_Y0, RAIL_Y1, REC_TOP)
    scope(rail_top)
    bolt()
    empties = {
        'muzzle': (0.0, MUZZLE_Y, BORE_Z),
        'sight': (0.0, OCULAR_Y - EYE_RELIEF, SIGHT_Z),
        'eject': (REC_HW, PORT[1], PORT[2]),
        'grip_r': tuple(grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.45)),
        'grip_l': (0.0, 0.420, 0.030),
        'mag_well': MAG_PIVOT,
        'optic_mount': (0.0, 0.055, rail_top),
    }
    pivots = {
        'mag': MAG_PIVOT,
        'bolt': (0.0, 0.120, BORE_Z),
        'bolt_handle': (0.0, -0.128, BORE_Z),
        'trigger': (0.0, 0.052, 0.014),
    }
    parents = {'bolt_handle': 'bolt'}
    return finalize(ID, pivots=pivots, parents=parents, empties=empties)


if __name__ == '__main__':
    import build_all
    build_all.main(only=[ID])
