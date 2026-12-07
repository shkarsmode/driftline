"""
PIKE - light-ammo carbine (DRIFTLINE armory).

Slim angular upper with a long flat-top rail, octagonal handguard with oval vents and
an orange band, short ported muzzle device, short straight magazine raked forward,
skeletal adjustable stock on a stock tube, left-side charging handle, folding rear
aperture and hooded front post.
"""

import math
import os
import sys

sys.dont_write_bytecode = True    # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common import (CTX, arc, box, boolean, chamfer_rect, circle, cyl, fillet,  # noqa: E402
                    finalize, join, loft, picatinny, pin, prism, rect, revolve, ring3, rot,
                    screw, stadium, superellipse, tube, xform)

ID = 'pike'
TITLE = 'PIKE'

BORE_Z = 0.064
REC_TOP = 0.091
SIGHT_Z = 0.1335
REAR_SIGHT_Y = -0.046
FRONT_SIGHT_Y = 0.468
EYE_RELIEF = 0.075
MUZZLE_Y = 0.588
MAG_PIVOT = (0.0, 0.137, -0.034)
MAG_RAKE = 6.0          # degrees, magazine bottom tilted forward
HG_Z = REC_TOP - 0.025  # handguard axis (octagon across flats 0.050)

SHOWCASE = dict(side='left', yaw=28.0, pitch=14.0, lens=70.0)

OFFWHITE = 'paint_offwhite'
METAL = 'gunmetal'


def _octa_r(flat):
    return flat / math.cos(math.pi / 8)


def upper_receiver():
    # lower lip slightly proud of the body, chamfered top edges
    sec = [(-0.0158, 0.0410), (0.0158, 0.0410), (0.0158, 0.0490), (0.0146, 0.0502),
           (0.0146, 0.0790), (0.0110, REC_TOP), (-0.0110, REC_TOP), (-0.0146, 0.0790),
           (-0.0146, 0.0502), (-0.0158, 0.0490)]
    up = prism(sec, 0.250, axis='Y', at=(-0.078 + 0.172) / 2, mat=METAL, bw=0.0022)
    if CTX.fp:
        cuts = [
            # ejection port pocket (right)
            box((0.0170, 0.029, 0.0655), (0.011, 0.058, 0.0215), group=None),
            # charging handle slot (left)
            box((-0.0165, 0.100, 0.0722), (0.007, 0.124, 0.0068), group=None),
            # shallow relief panel along the left side
            prism(fillet(rect(-0.050, 0.0475, 0.020, 0.0565), 0.003), 0.004, axis='X',
                  at=-0.0160, group=None),
        ]
        boolean(up, cuts, pre_bevel=True)
        for sx in (1.0, -1.0):
            for yc, zc in ((0.160, 0.0565), (-0.066, 0.0650)):
                screw((sx * 0.0146, yc, zc), axis='X', sign=sx, r=0.0018)
        # brass deflector bump behind the port (right)
        prism(fillet([(-0.024, 0.0560), (-0.004, 0.0560), (-0.004, 0.0840), (-0.017, 0.0840)],
                     [0.002, 0.002, 0.002, 0.004]), 0.0070, axis='X', at=0.0160, mat=METAL,
              bw=0.0012)
    # end plate between receiver and stock tube
    box((0.0, -0.0805, 0.0600), (0.0300, 0.0050, 0.0420), mat=METAL, bw=0.0012)
    if CTX.fp:
        # sling socket on the end plate (left)
        revolve([(0.0, -0.0040), (0.0055, -0.0040), (0.0055, 0.0040), (0.0030, 0.0040),
                 (0.0030, 0.0010), (0.0, 0.0010)], 16, axis='X', c=(-0.0165, -0.0805, 0.0505),
                sign=-1.0, mat='steel_worn', bw=0.0006)


def lower_receiver():
    prof = [(-0.075, 0.0412), (0.171, 0.0412), (0.171, 0.0040), (0.100, 0.0040),
            (0.100, 0.0105), (0.020, 0.0105), (-0.002, 0.0040), (-0.040, 0.0120),
            (-0.064, 0.0240), (-0.075, 0.0320)]
    prof = fillet(prof, [0.004, 0.003, 0.0, 0.0, 0.002, 0.003, 0.006, 0.010, 0.006, 0.004], n=4)
    prism(prof, 0.0310, axis='X', mat=OFFWHITE, bw=0.0022)
    # magwell shroud with forward flare
    mw = [(0.0970, 0.0180), (0.1760, 0.0180), (0.1780, -0.0230), (0.1850, -0.0340),
          (0.0950, -0.0340), (0.0975, -0.0260)]
    mw = fillet(mw, [0.003, 0.004, 0.006, 0.003, 0.003, 0.004], n=4)
    well = prism(mw, 0.0340, axis='X', mat=OFFWHITE, bw=0.0022)
    pocket = box((0.0, MAG_PIVOT[1], MAG_PIVOT[2] + 0.010), (0.0250, 0.0625, 0.040), group=None)
    xform(pocket, rot('X', MAG_RAKE, MAG_PIVOT))
    cuts = [pocket]
    if CTX.fp:
        # shallow grip panels on both sides of the magwell
        panel = fillet([(0.1080, -0.0250), (0.1660, -0.0250), (0.1690, 0.0100), (0.1110, 0.0100)],
                       0.004, n=3)
        cuts += [prism(panel, 0.004, axis='X', at=sx * 0.0180, group=None) for sx in (1.0, -1.0)]
    boolean(well, cuts, pre_bevel=True)
    # trigger guard
    outer = fillet([(0.016, 0.0115), (0.016, -0.0140), (0.030, -0.0290), (0.098, -0.0290),
                    (0.106, -0.0200), (0.106, 0.0115)], [0, 0.008, 0.006, 0.004, 0.004, 0], n=4)
    hole = fillet([(0.025, 0.0106), (0.025, -0.0120), (0.034, -0.0225), (0.095, -0.0225),
                   (0.0985, -0.0185), (0.0985, 0.0106)], [0, 0.006, 0.004, 0.003, 0.002, 0], n=4)
    prism(outer, 0.0110, axis='X', holes=[hole], mat=OFFWHITE, bw=0.0018)
    if CTX.fp:
        pin((0.0, 0.1585, 0.0330), 0.0322)
        pin((0.0, -0.0600, 0.0315), 0.0322)
        # bolt catch paddle (left)
        prism(fillet([(0.0880, 0.0215), (0.0985, 0.0205), (0.1000, 0.0350), (0.0905, 0.0365)],
                     0.0015), 0.0030, axis='X', at=-0.0168, mat=METAL, bw=0.0008)
        # mag release with a fence (right)
        cyl(0.0042, 0.0, 0.0032, 16, axis='X', c=(0.0155, 0.0900, 0.0250), mat='steel_worn',
            bw=0.0008)
        prism(fillet(rect(0.0820, 0.0165, 0.0980, 0.0335), 0.004), 0.0016, axis='X',
              at=0.0160, holes=[circle(0.0900, 0.0250, 0.0055, 16)], mat=OFFWHITE, bw=0.0006)
    # selector lever (left) and its hub
    cyl(0.0058, 0.0, 0.0024, CTX.seg(18, 10), axis='X', c=(-0.0155, -0.0100, 0.0300), sign=-1.0,
        mat=METAL, bw=0.0008)
    lever = fillet([(-0.0110, 0.0275), (0.0070, 0.0282), (0.0105, 0.0300), (0.0070, 0.0320),
                    (-0.0110, 0.0325)], [0.002, 0.0015, 0.0015, 0.0015, 0.002], n=3)
    prism(lever, 0.0024, axis='X', at=-0.0190, mat=METAL, bw=0.0008)
    if CTX.fp:
        prism(fillet(rect(0.0040, 0.0284, 0.0100, 0.0318), 0.0012), 0.0008, axis='X',
              at=-0.0206, mat='paint_orange', bw=0.0003)
        cyl(0.0040, 0.0, 0.0018, 12, axis='X', c=(0.0155, -0.0100, 0.0300), mat=METAL, bw=0.0006)


def grip():
    top = (0.0, 0.0005, 0.0110)
    rake = math.radians(18.0)
    d = (0.0, -math.sin(rake), -math.cos(rake))
    p = (0.0, math.cos(rake), -math.sin(rake))
    length = 0.104
    stations = [(0.00, 0.0148, 0.0236, 0.0000), (0.12, 0.0148, 0.0232, 0.0000),
                (0.30, 0.0151, 0.0226, -0.0010), (0.50, 0.0155, 0.0228, -0.0006),
                (0.70, 0.0156, 0.0232, 0.0000), (0.88, 0.0157, 0.0242, 0.0006),
                (0.97, 0.0160, 0.0256, 0.0010), (1.00, 0.0150, 0.0246, 0.0010)]
    n = CTX.seg(24, 12)
    rings = []
    for t, a, b, off in stations:
        c = [top[i] + d[i] * length * t + p[i] * off for i in range(3)]
        rings.append(ring3(c, (1, 0, 0), p, superellipse(a, b, 3.0, n)))
    loft(rings, mat=OFFWHITE, bw=0.0020, ba=50.0)
    # rubber side panels with horizontal grooves
    if CTX.fp:
        for sx in (1.0, -1.0):
            c0 = [top[i] + d[i] * length * 0.14 for i in range(3)]
            c1 = [top[i] + d[i] * length * 0.86 for i in range(3)]
            hb = 0.0150
            quad = [(c0[1] - p[1] * hb, c0[2] - p[2] * hb), (c0[1] + p[1] * hb, c0[2] + p[2] * hb),
                    (c1[1] + p[1] * (hb + 0.001), c1[2] + p[2] * (hb + 0.001)),
                    (c1[1] - p[1] * (hb + 0.001), c1[2] - p[2] * (hb + 0.001))]
            quad = fillet(quad, 0.005, n=4)
            panel = prism(quad, 0.0040, axis='X', at=sx * 0.0141, mat='rubber', bw=0.0010)
            grooves = []
            for k in range(7):
                t = 0.20 + k * 0.10
                cc = [top[i] + d[i] * length * t for i in range(3)]
                g = box((sx * 0.0165, cc[1], cc[2]), (0.0030, 0.040, 0.0018), group=None)
                xform(g, rot('X', -18.0, (0, cc[1], cc[2])))
                grooves.append(g)
            boolean(panel, grooves, pre_bevel=True)


def trigger():
    blade = [(0.0460, 0.0125), (0.0560, 0.0125), (0.0580, 0.0040), (0.0600, -0.0040),
             (0.0630, -0.0110), (0.0610, -0.0145), (0.0560, -0.0105), (0.0510, -0.0030),
             (0.0480, 0.0050)]
    blade = fillet(blade, [0, 0, 0.004, 0.006, 0.0015, 0.0015, 0.006, 0.004, 0.002], n=3)
    prism(blade, 0.0065, axis='X', mat=METAL, group='trigger', bw=0.0010)


def magazine():
    g = 'mag'
    py, pz = MAG_PIVOT[1], MAG_PIVOT[2]
    parts = []
    body = prism(chamfer_rect(0.0, py, 0.0225, 0.0580, 0.0030), 0.1700, axis='Z',
                 at=(0.028 - 0.142) / 2, mat='polymer_dark', group=g, bw=0.0020)
    parts.append(body)
    if CTX.fp:
        for sx in (1.0, -1.0):
            parts.append(prism(fillet(rect(py - 0.0215, -0.1300, py + 0.0215, -0.0450), 0.004),
                               0.0016, axis='X', at=sx * 0.0115, mat='polymer_dark', group=g,
                               bw=0.0006))
            for k in range(3):
                zc = -0.118 + k * 0.026
                parts.append(box((sx * 0.0124, py, zc), (0.0012, 0.034, 0.0030),
                                 mat='polymer_dark', group=g, bw=0.0005))
        # spine on the front face
        parts.append(box((0.0, py + 0.0292, -0.075), (0.0080, 0.0024, 0.120),
                         mat='polymer_dark', group=g, bw=0.0008))
        # top round
        parts.append(revolve([(0.0, py - 0.0255), (0.0049, py - 0.0255), (0.0049, py + 0.0090),
                              (0.0042, py + 0.0130), (0.0028, py + 0.0215), (0.0010, py + 0.0265),
                              (0.0, py + 0.0270)], 12, axis='Y', c=(0.0, 0.0, 0.0335),
                             mat='steel_worn', group=g, bw=0.0))
    base = fillet([(py - 0.0335, -0.1405), (py + 0.0345, -0.1405), (py + 0.0385, -0.1445),
                   (py + 0.0355, -0.1515), (py - 0.0305, -0.1515), (py - 0.0350, -0.1470)],
                  [0.002, 0.002, 0.002, 0.003, 0.003, 0.002], n=3)
    parts.append(prism(base, 0.0270, axis='X', mat=OFFWHITE, group=g, bw=0.0015))
    for o in parts:
        if o is not None:
            xform(o, rot('X', MAG_RAKE, MAG_PIVOT))


def handguard():
    r_out = _octa_r(0.025)
    r_in = _octa_r(0.0225)
    ph = math.pi / 8
    c = (0.0, 0.0, HG_Z)
    main = tube(r_out, r_in, 0.1735, 0.4410, 8, axis='Y', c=c, phase=ph, mat=OFFWHITE, bw=0.0018)
    if CTX.fp:
        cutters = []

        def vent(theta, yc, length, width):
            cc = prism(stadium(yc, HG_Z, length, width, n=6), 0.012, axis='X', at=0.025, group=None)
            xform(cc, rot('Y', -theta, (0.0, 0.0, HG_Z)))
            cutters.append(cc)

        for theta in (0.0, 180.0):
            for yc in (0.212, 0.256, 0.300, 0.344, 0.388):
                vent(theta, yc, 0.031, 0.0100)
        for theta in (45.0, 135.0):
            for yc in (0.234, 0.278, 0.322, 0.366):
                vent(theta, yc, 0.026, 0.0078)
        boolean(main, cutters, pre_bevel=True)
        for sx in (1.0, -1.0):
            for yc in (0.186, 0.428):
                screw((sx * 0.0250, yc, HG_Z), axis='X', sign=sx)
    # orange band and the front collar
    tube(_octa_r(0.0238), r_in, 0.4420, 0.4535, 8, axis='Y', c=c, phase=ph, mat='paint_orange',
         bw=0.0008)
    tube(r_out, r_in, 0.4545, 0.5000, 8, axis='Y', c=c, phase=ph, mat=OFFWHITE, bw=0.0018)
    if CTX.fp:
        tube(_octa_r(0.0236), _octa_r(0.0210), 0.4990, 0.5025, 8, axis='Y', c=c, phase=ph,
             mat=METAL, bw=0.0008)


def barrel_and_muzzle():
    seg = CTX.seg(20, 12)
    revolve([(0.0, 0.150), (0.0092, 0.150), (0.0092, 0.505), (0.0080, 0.5075), (0.0080, 0.5260),
             (0.0, 0.5260)], seg, axis='Y', c=(0, 0, BORE_Z), mat='steel_worn', bw=0.0008)
    if CTX.fp:
        box((0.0, 0.401, BORE_Z + 0.002), (0.022, 0.022, 0.025), mat='steel_worn', bw=0.0015)
    # hex lock nut
    revolve([(0.0080, 0.5190), (0.0138, 0.5190), (0.0138, 0.5285), (0.0080, 0.5285)], 6, axis='Y',
            c=(0, 0, BORE_Z), phase=math.pi / 6, closed=True, mat=METAL, bw=0.0010)
    dev = revolve([(0.0036, 0.5280), (0.0120, 0.5280), (0.0122, 0.5300), (0.0122, 0.5800),
                   (0.0112, 0.5880), (0.0036, 0.5880)], CTX.seg(24, 12), axis='Y',
                  c=(0, 0, BORE_Z), closed=True, mat=METAL, bw=0.0012)
    if CTX.fp:
        cuts = [prism(stadium(y, BORE_Z, 0.0150, 0.0048, n=8), 0.040, axis='X', group=None)
                for y in (0.5450, 0.5650)]
        cuts += [cyl(0.0021, 0.0, 0.020, 12, axis='Z', c=(0.0, y, BORE_Z), group=None)
                 for y in (0.5400, 0.5530, 0.5660)]
        # crown notches
        for k in range(4):
            nb = box((0.0, 0.5880, BORE_Z + 0.0115), (0.0030, 0.0050, 0.0080), group=None)
            xform(nb, rot('Y', 45.0 + 90.0 * k, (0.0, 0.0, BORE_Z)))
            cuts.append(nb)
        boolean(dev, cuts, pre_bevel=True)


def stock():
    seg = CTX.seg(24, 12)
    tz = 0.0620
    revolve([(0.0, -0.0830), (0.0145, -0.0830), (0.0145, -0.2520), (0.0132, -0.2560),
             (0.0, -0.2560)], seg, axis='Y', c=(0, 0, tz), mat=METAL, bw=0.0010)
    nut = tube(0.0178, 0.0140, -0.0905, -0.0830, CTX.seg(24, 12), axis='Y', c=(0, 0, tz),
               mat=METAL, bw=0.0010)
    if CTX.fp:
        notches = []
        for k in range(6):
            nb = box((0.0, -0.0905, tz + 0.0175), (0.0040, 0.0060, 0.0060), group=None)
            xform(nb, rot('Y', 30.0 + 60.0 * k, (0.0, 0.0, tz)))
            notches.append(nb)
        boolean(nut, notches, pre_bevel=True)
    outer = [(-0.1480, 0.0835), (-0.2620, 0.0925), (-0.2710, 0.0960), (-0.2710, -0.0460),
             (-0.2570, -0.0480), (-0.1700, 0.0395), (-0.1480, 0.0395)]
    outer = fillet(outer, [0.004, 0.008, 0.003, 0.003, 0.006, 0.010, 0.004], n=4)
    hole = [(-0.1830, 0.0435), (-0.1830, 0.0715), (-0.2570, 0.0795), (-0.2580, -0.0320)]
    hole = fillet(hole, [0.005, 0.006, 0.006, 0.006], n=4)
    holes = [hole]
    prism(outer, 0.0280, axis='X', holes=holes, mat=OFFWHITE, bw=0.0024)
    # cheek pad strip on the top strut
    if CTX.fp:
        prism(fillet([(-0.1900, 0.0860), (-0.2550, 0.0920), (-0.2550, 0.0985), (-0.1900, 0.0925)],
                     0.002), 0.0200, axis='X', mat='rubber', bw=0.0012)
        # adjustment latch under the collar
        prism(fillet([(-0.1500, 0.0400), (-0.1780, 0.0400), (-0.1800, 0.0340), (-0.1560, 0.0330)],
                     0.0015), 0.0090, axis='X', mat=METAL, bw=0.0008)
    # rubber butt pad with a slightly domed back
    zs = [-0.0500 + k * (0.1490 / 8) for k in range(9)]
    back = [(-0.2865 - 0.0030 * (1 - ((z - 0.0245) / 0.0745) ** 2), z) for z in zs]
    pad = [(-0.2700, -0.0500)] + back + [(-0.2700, 0.0990)]
    pad = fillet(pad, [0.002] + [0.006] + [0] * 7 + [0.006] + [0.002], n=3)
    p = prism(pad, 0.0330, axis='X', mat='rubber', bw=0.0020)
    if CTX.fp:
        grooves = [box((0.0, -0.2895, z), (0.040, 0.0040, 0.0024), group=None)
                   for z in (-0.026, -0.006, 0.014, 0.034, 0.054, 0.074)]
        boolean(p, grooves, pre_bevel=True)


def sights():
    # rear: folding aperture (deployed)
    base = fillet([(-0.0640, 0.0985), (-0.0280, 0.0985), (-0.0280, 0.1060), (-0.0340, 0.1095),
                   (-0.0600, 0.1095), (-0.0640, 0.1060)], [0, 0, 0.0015, 0.002, 0.002, 0.0015], n=3)
    prism(base, 0.0236, axis='X', mat=METAL, bw=0.0010)
    for sx in (1.0, -1.0):
        prism(fillet(rect(-0.0620, 0.0930, -0.0300, 0.1060), 0.0015), 0.0024, axis='X',
              at=sx * 0.0119, mat=METAL, bw=0.0007)
    if CTX.fp:
        cyl(0.0040, 0.0, 0.0030, 14, axis='X', c=(0.0131, -0.0460, 0.0995), mat='steel_worn',
            bw=0.0006)
    leaf = [(-0.0105, 0.1075), (0.0105, 0.1075), (0.0105, 0.1430), (0.0084, 0.1450),
            (0.0068, 0.1430), (0.0068, 0.1370)]
    a0 = math.acos(0.0068 / 0.0076)
    leaf += arc(0.0, SIGHT_Z, 0.0076, a0, math.pi - a0, 10)[1:-1]
    leaf += [(-0.0068, 0.1370), (-0.0068, 0.1430), (-0.0084, 0.1450), (-0.0105, 0.1430)]
    ap = circle(0.0, SIGHT_Z, 0.0027, CTX.seg(20, 12))
    prism(leaf, 0.0045, axis='Y', at=REAR_SIGHT_Y, holes=[ap], mat=METAL, bw=0.0007)
    cyl(0.0028, -0.0095, 0.0095, CTX.seg(14, 8), axis='X', c=(0.0, REAR_SIGHT_Y + 0.0010, 0.1090),
        mat='steel_worn', bw=0.0005)
    # front: hooded post
    fbase = fillet([(0.4520, 0.0985), (0.4860, 0.0985), (0.4860, 0.1065), (0.4800, 0.1100),
                    (0.4580, 0.1100), (0.4520, 0.1065)], [0, 0, 0.0015, 0.002, 0.002, 0.0015], n=3)
    prism(fbase, 0.0236, axis='X', mat=METAL, bw=0.0010)
    for sx in (1.0, -1.0):
        prism(fillet(rect(0.4540, 0.0930, 0.4840, 0.1060), 0.0015), 0.0024, axis='X',
              at=sx * 0.0119, mat=METAL, bw=0.0007)
    hood_z = SIGHT_Z - 0.0006
    prism([(-0.0062, 0.1080), (0.0062, 0.1080), (0.0046, hood_z - 0.0085),
           (-0.0046, hood_z - 0.0085)], 0.0100, axis='Y', at=FRONT_SIGHT_Y, mat=METAL, bw=0.0010)
    tube(0.0098, 0.0076, FRONT_SIGHT_Y - 0.0070, FRONT_SIGHT_Y + 0.0070, CTX.seg(28, 14), axis='Y',
         c=(0.0, 0.0, hood_z), mat=METAL, bw=0.0008)
    prism([(-0.0016, hood_z - 0.0090), (0.0016, hood_z - 0.0090), (0.0011, SIGHT_Z),
           (-0.0011, SIGHT_Z)], 0.0024, axis='Y', at=FRONT_SIGHT_Y, mat='steel_worn', bw=0.0003)


def bolt_group():
    g = 'bolt'
    ch = [(-0.0130, 0.1220), (-0.0130, 0.1600), (-0.0215, 0.1600), (-0.0330, 0.1500),
          (-0.0368, 0.1430), (-0.0348, 0.1365), (-0.0225, 0.1280)]
    ch = fillet(ch, [0, 0, 0.002, 0.003, 0.002, 0.002, 0.003], n=3)
    prism(ch, 0.0105, axis='Z', at=0.0722, mat=METAL, group=g, bw=0.0012)
    if CTX.fp:
        for k in range(3):
            box((-0.0352 + k * 0.0010, 0.1398 - k * 0.0035, 0.0722), (0.0016, 0.0016, 0.0118),
                mat=METAL, group=g, bw=0.0004)
        # bolt carrier seen through the ejection port
        box((0.0105, 0.0290, 0.0655), (0.0035, 0.0560, 0.0190), mat='steel_worn', group=g,
            bw=0.0010)
        cyl(0.0060, 0.0, 0.0012, 16, axis='X', c=(0.0122, 0.0470, 0.0655), mat='steel_worn',
            group=g, bw=0.0003)


def build():
    upper_receiver()
    picatinny(-0.0720, 0.4960, 0.0905)
    lower_receiver()
    grip()
    trigger()
    magazine()
    handguard()
    barrel_and_muzzle()
    stock()
    sights()
    bolt_group()
    rail_top = 0.0905 + 0.0070 + 0.0040
    empties = {
        'muzzle': (0.0, MUZZLE_Y, BORE_Z),
        'sight': (0.0, REAR_SIGHT_Y - EYE_RELIEF, SIGHT_Z),
        'eject': (0.0160, 0.0290, 0.0655),
        'grip_r': (0.0, -0.0155, -0.0375),
        'grip_l': (0.0, 0.3000, HG_Z - 0.025),
        'mag_well': MAG_PIVOT,
        'optic_mount': (0.0, 0.0550, rail_top),
    }
    pivots = {
        'mag': MAG_PIVOT,
        'bolt': (0.0, 0.0290, 0.0655),
        'trigger': (0.0, 0.0520, 0.0240),
    }
    return finalize(ID, pivots=pivots, empties=empties)


if __name__ == '__main__':
    import build_all
    build_all.main(only=[ID])
