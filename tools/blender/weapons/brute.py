"""
BRUTE - heavy-ammo assault rifle (DRIFTLINE armory).

Boxy, thick receiver; a raised, slotted heat shield running over the barrel; a thick
rectangular U-channel handguard with windows; a large three-port box muzzle brake; a deep
curved magazine ahead of the trigger guard; a solid fixed stock with a cheek riser and
sling loops; a chunky red-orange selector lever.
"""

import math
import os
import sys

sys.dont_write_bytecode = True    # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common import (CTX, box, boolean, cyl, fillet, finalize, grip_axis, loft,  # noqa: E402
                    picatinny, pin, pistol_grip, prism, rect, revolve, ring3, rot, rrect, screw,
                    stadium, superellipse, u_loop, xform)

ID = 'brute'
TITLE = 'BRUTE'

BORE_Z = 0.070
REC_TOP = 0.110
RAIL_TOP = REC_TOP + 0.011
SIGHT_Z = 0.1450
REAR_SIGHT_Y = -0.078
FRONT_SIGHT_Y = 0.585
EYE_RELIEF = 0.080
MUZZLE_Y = 0.700
MAG_PIVOT = (0.0, 0.142, -0.012)
MAG_R = 0.34            # radius of the magazine curve
MAG_D = 0.064           # magazine depth front to back
GRIP_TOP = (0.0, 0.0005, 0.0135)
GRIP_RAKE = 20.0
GRIP_LEN = 0.108

SHOWCASE = dict(side='left', yaw=26.0, pitch=13.0, lens=70.0)

OLIVE = 'paint_olive'
METAL = 'gunmetal'
ACCENT = 'paint_redorange'


def receiver():
    sec = [(-0.0210, 0.0540), (0.0210, 0.0540), (0.0210, 0.0980), (0.0160, REC_TOP),
           (-0.0160, REC_TOP), (-0.0210, 0.0980)]
    up = prism(sec, 0.2720, axis='Y', at=(-0.100 + 0.172) / 2, mat=METAL, bw=0.0026)
    if CTX.fp:
        cuts = [
            box((0.0230, 0.0640, 0.0760), (0.0140, 0.0680, 0.0270), group=None),   # port
            box((0.0230, 0.1300, 0.0810), (0.0140, 0.0640, 0.0090), group=None),   # handle slot
            box((-0.0215, 0.0350, 0.0880), (0.0030, 0.2300, 0.0020), group=None),  # grooves
            box((-0.0215, 0.0350, 0.0640), (0.0030, 0.2300, 0.0020), group=None),
            box((-0.0215, -0.0750, 0.0760), (0.0030, 0.0020, 0.0260), group=None),
        ]
        boolean(up, cuts, pre_bevel=True)
        for sx in (1.0, -1.0):
            for yc in (-0.088, 0.160):
                screw((sx * 0.0210, yc, 0.0760), axis='X', sign=sx, r=0.0024)
    # lower receiver / magwell
    prof = [(-0.100, 0.0545), (0.182, 0.0545), (0.182, 0.0030), (0.188, -0.0120),
            (0.102, -0.0120), (0.102, 0.0120), (0.026, 0.0120), (0.004, 0.0060),
            (-0.040, 0.0140), (-0.080, 0.0300), (-0.100, 0.0400)]
    prof = fillet(prof, [0.004, 0.004, 0.0, 0.003, 0.003, 0.003, 0.003, 0.006, 0.012, 0.008,
                         0.004], n=3)
    lower = prism(prof, 0.0400, axis='X', mat=OLIVE, bw=0.0024)
    cuts = [box((0.0, MAG_PIVOT[1], -0.0130), (0.0275, 0.0675, 0.0500), group=None)]
    if CTX.fp:
        panel = fillet([(0.1120, -0.0060), (0.1740, -0.0060), (0.1740, 0.0420), (0.1120, 0.0420)],
                       0.004, n=3)
        cuts += [prism(panel, 0.004, axis='X', at=sx * 0.0210, group=None) for sx in (1.0, -1.0)]
    boolean(lower, cuts, pre_bevel=True)
    # trigger guard, chunky
    outer = fillet([(0.016, 0.0130), (0.016, -0.0160), (0.032, -0.0310), (0.096, -0.0310),
                    (0.104, -0.0220), (0.104, 0.0130)], [0, 0.009, 0.006, 0.004, 0.004, 0], n=3)
    hole = fillet([(0.026, 0.0122), (0.026, -0.0130), (0.035, -0.0225), (0.092, -0.0225),
                   (0.095, -0.0190), (0.095, 0.0122)], [0, 0.006, 0.004, 0.003, 0.002, 0], n=3)
    prism(outer, 0.0140, axis='X', holes=[hole], mat=OLIVE, bw=0.0020)
    if CTX.fp:
        pin((0.0, 0.1700, 0.0420), 0.0412, r=0.0030)
        pin((0.0, -0.0700, 0.0400), 0.0412, r=0.0030)
        cyl(0.0050, 0.0, 0.0030, 16, axis='X', c=(0.0200, 0.0950, 0.0300), mat='steel_worn',
            bw=0.0008)
    # chunky selector (left) with a stub on the right
    hub_c = (-0.0200, -0.0300, 0.0420)
    cyl(0.0080, 0.0, 0.0040, CTX.seg(20, 10), axis='X', c=hub_c, sign=-1.0, mat=ACCENT, bw=0.0010)
    lever = fillet([(-0.0360, 0.0368), (-0.0100, 0.0362), (0.0040, 0.0318), (0.0085, 0.0345),
                    (0.0060, 0.0462), (-0.0100, 0.0482), (-0.0360, 0.0476)],
                   [0.004, 0.006, 0.002, 0.002, 0.004, 0.006, 0.004], n=3)
    prism(lever, 0.0042, axis='X', at=-0.0257, mat=ACCENT, bw=0.0012)
    if CTX.fp:
        prism(fillet(rect(-0.0050, 0.0395, 0.0040, 0.0445), 0.0015), 0.0012, axis='X', at=-0.0283,
              mat=METAL, bw=0.0003)
        cyl(0.0060, 0.0, 0.0020, 14, axis='X', c=(0.0200, -0.0300, 0.0420), mat=METAL, bw=0.0006)


def grip():
    st = [(0.00, 0.0165, 0.0250, 0.0), (0.14, 0.0165, 0.0245, 0.0), (0.32, 0.0168, 0.0240, -0.0012),
          (0.52, 0.0172, 0.0245, -0.0004), (0.72, 0.0174, 0.0252, 0.0006), (0.90, 0.0176, 0.0262, 0.0010),
          (0.98, 0.0180, 0.0276, 0.0012), (1.00, 0.0168, 0.0264, 0.0012)]
    pistol_grip(GRIP_TOP, GRIP_RAKE, GRIP_LEN, st, exp=2.8, n=24, mat=OLIVE, bw=0.0020)
    if CTX.fp:
        # raised bands wrapping the lower two thirds of the grip
        r = math.radians(GRIP_RAKE)
        p = (0.0, math.cos(r), -math.sin(r))
        for t in (0.38, 0.52, 0.66, 0.80):
            rings = []
            for dt, s in ((-0.016, 0.97), (-0.006, 1.075), (0.006, 1.075), (0.016, 0.97)):
                c = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, t + dt / GRIP_LEN * 1.0)
                a = 0.0173 * s
                b = 0.0247 * s
                rings.append(ring3(c, (1, 0, 0), p, superellipse(a, b, 2.8, 24)))
            loft(rings, mat=OLIVE, bw=0.0, ba=40.0, wn=1)


def trigger():
    blade = [(0.0470, 0.0130), (0.0580, 0.0130), (0.0600, 0.0040), (0.0620, -0.0040),
             (0.0655, -0.0115), (0.0630, -0.0150), (0.0575, -0.0110), (0.0520, -0.0030),
             (0.0490, 0.0050)]
    blade = fillet(blade, [0, 0, 0.004, 0.006, 0.0018, 0.0018, 0.006, 0.004, 0.002], n=3)
    prism(blade, 0.0080, axis='X', mat=METAL, group='trigger', bw=0.0012)


def _mag_pt(rad, th):
    cy, cz = MAG_PIVOT[1] + MAG_R, MAG_PIVOT[2]
    return (cy - rad * math.cos(th), cz - rad * math.sin(th))


def magazine():
    g = 'mag'
    th0, th1 = -0.135, 0.600
    n = CTX.seg(14, 6)
    rf, rb = MAG_R - MAG_D / 2, MAG_R + MAG_D / 2
    front = [_mag_pt(rf, th0 + (th1 - th0) * k / n) for k in range(n + 1)]
    back = [_mag_pt(rb, th1 - (th1 - th0) * k / n) for k in range(n + 1)]
    radii = [0.0] * (2 * n + 2)
    radii[n] = radii[n + 1] = 0.004
    prism(fillet(front + back, radii, n=3), 0.0260, axis='X', mat='polymer_dark', group=g,
          bw=0.0022)
    if CTX.fp:
        m = 10
        for r0, r1 in ((rf + 0.006, rf + 0.012), (rb - 0.012, rb - 0.006)):
            ta, tb = 0.05, th1 - 0.05
            band = [_mag_pt(r0, ta + (tb - ta) * k / m) for k in range(m + 1)]
            band += [_mag_pt(r1, tb - (tb - ta) * k / m) for k in range(m + 1)]
            for sx in (1.0, -1.0):
                prism(band, 0.0016, axis='X', at=sx * 0.0137, mat='polymer_dark', group=g,
                      bw=0.0006)
        # witness ridge across the middle
        for sx in (1.0, -1.0):
            mid = [_mag_pt(rf + 0.012, 0.30), _mag_pt(rb - 0.012, 0.30), _mag_pt(rb - 0.012, 0.318),
                   _mag_pt(rf + 0.012, 0.318)]
            prism(mid, 0.0016, axis='X', at=sx * 0.0137, mat='polymer_dark', group=g, bw=0.0006)
        # top round
        revolve([(0.0, -0.030), (0.0062, -0.030), (0.0062, 0.010), (0.0052, 0.016), (0.0034, 0.026),
                 (0.0012, 0.032), (0.0, 0.033)], 12, axis='Y',
                c=(0.0, MAG_PIVOT[1] - 0.004, 0.036), mat='steel_worn', group=g, bw=0.0)
    # red-orange base plate wrapping the bottom
    base = [_mag_pt(rf - 0.0035, th1 - 0.040), _mag_pt(rb + 0.0035, th1 - 0.040),
            _mag_pt(rb + 0.0035, th1 + 0.012), _mag_pt(rf - 0.0035, th1 + 0.012)]
    prism(fillet(base, [0.002, 0.002, 0.004, 0.004], n=3), 0.0300, axis='X', mat=ACCENT, group=g,
          bw=0.0018)


def handguard():
    sec = [(-0.0270, 0.0820), (-0.0270, 0.0370), (-0.0200, 0.0290), (0.0200, 0.0290),
           (0.0270, 0.0370), (0.0270, 0.0820), (0.0190, 0.0820), (0.0190, 0.0450),
           (0.0150, 0.0410), (-0.0150, 0.0410), (-0.0190, 0.0450), (-0.0190, 0.0820)]
    hg = prism(sec, 0.2780, axis='Y', at=(0.174 + 0.452) / 2, mat=OLIVE, bw=0.0024)
    cuts = []
    if CTX.fp:
        for y in (0.226, 0.296, 0.366):
            cuts.append(prism(fillet(rect(y - 0.0245, 0.0490, y + 0.0245, 0.0710), 0.005, n=3), 0.08,
                              axis='X', group=None))
        for k in range(5):
            cuts.append(box((0.0, 0.205 + k * 0.040, 0.0290), (0.060, 0.0050, 0.0030), group=None))
    nose = box((0.0, 0.4520, 0.0260), (0.080, 0.030, 0.030), group=None)
    xform(nose, rot('X', -35.0, (0.0, 0.4520, 0.0290)))
    cuts.append(nose)
    boolean(hg, cuts, pre_bevel=True)
    # hand stop
    prism(fillet([(0.4180, 0.0310), (0.4360, 0.0310), (0.4320, 0.0150), (0.4240, 0.0120),
                  (0.4180, 0.0170)], [0, 0, 0.003, 0.003, 0.003], n=3), 0.0380, axis='X',
          mat=OLIVE, bw=0.0016)
    if CTX.fp:
        u_loop((0.0, 0.3780, 0.0320), (0.0, 0.4000, 0.0320), (0.0, 0.0, -0.0140))
        for sx in (1.0, -1.0):
            for yc in (0.190, 0.436):
                screw((sx * 0.0270, yc, 0.0560), axis='X', sign=sx, r=0.0022)


def heat_shield_and_barrel():
    outer = [(-0.0240, 0.0835), (-0.0240, 0.0915), (-0.0180, 0.0985), (0.0180, 0.0985),
             (0.0240, 0.0915), (0.0240, 0.0835)]
    inner = [(0.0205, 0.0835), (0.0205, 0.0905), (0.0160, 0.0950), (-0.0160, 0.0950),
             (-0.0205, 0.0905), (-0.0205, 0.0835)]
    sh = prism(outer + inner, 0.4320, axis='Y', at=(0.170 + 0.602) / 2, mat=METAL, bw=0.0014)
    if CTX.fp:
        slots = [prism(stadium(0.0, 0.200 + k * 0.0275, 0.0270, 0.0068, n=6), 0.02, axis='Z',
                       at=0.0970, group=None) for k in range(13)]
        boolean(sh, slots, pre_bevel=True)
    seg = CTX.seg(20, 10)
    revolve([(0.0, 0.170), (0.0105, 0.170), (0.0105, 0.600), (0.0095, 0.604), (0.0095, 0.620),
             (0.0, 0.620)], seg, axis='Y', c=(0, 0, BORE_Z), mat='steel_worn', bw=0.0008)
    box((0.0, 0.4875, 0.0715), (0.0260, 0.0250, 0.0300), mat='steel_worn', bw=0.0016)
    box((0.0, FRONT_SIGHT_Y, 0.0830), (0.0240, 0.0260, 0.0240), mat=METAL, bw=0.0016)
    if CTX.fp:
        for yc in (0.480, 0.495):
            pin((0.0, yc, 0.0640), 0.0272, r=0.0022)


def muzzle_brake():
    cyl(0.0140, 0.6040, 0.6200, CTX.seg(20, 10), axis='Y', c=(0, 0, BORE_Z), mat=METAL, bw=0.0012)
    brake = prism(rrect(0.0, BORE_Z, 0.0440, 0.0360, 0.0090, n=3), 0.0820, axis='Y', at=0.6590,
                  mat=METAL, bw=0.0022)
    cuts = [cyl(0.0068, 0.600, 0.710, CTX.seg(16, 8), axis='Y', c=(0, 0, BORE_Z), group=None)]
    if CTX.fp:
        for y in (0.6345, 0.6575, 0.6805):
            cuts.append(prism(fillet(rect(y - 0.0080, BORE_Z - 0.0110, y + 0.0080, BORE_Z + 0.0110),
                                     0.0025, n=2), 0.06, axis='X', group=None))
        for y in (0.6460, 0.6690):
            cuts.append(prism(stadium(0.0, y, 0.0150, 0.0040, n=4), 0.03, axis='Z', at=BORE_Z + 0.015,
                              group=None))
    boolean(brake, cuts, pre_bevel=True)


def stock():
    st = [(-0.0980, 0.0200, 0.1060, 0.0195), (-0.1300, 0.0120, 0.1050, 0.0205),
          (-0.1700, -0.0080, 0.1035, 0.0212), (-0.2100, -0.0280, 0.1020, 0.0218),
          (-0.2500, -0.0470, 0.1005, 0.0222), (-0.2720, -0.0560, 0.1000, 0.0222)]
    rings = [ring3((0.0, y, (zb + zt) / 2), (1, 0, 0), (0, 0, 1),
                   rrect(0.0, 0.0, 2 * hw, zt - zb, 0.0085, n=CTX.seg(3, 1)))
             for y, zb, zt, hw in st]
    body = loft(rings, mat=OLIVE, bw=0.0024, ba=40.0)
    if CTX.fp:
        pocket = fillet([(-0.1200, 0.0860), (-0.2480, 0.0860), (-0.2480, -0.0200), (-0.1520, 0.0280),
                         (-0.1200, 0.0430)], 0.008, n=3)
        cuts = [prism(pocket, 0.010, axis='X', at=sx * 0.0238, group=None) for sx in (1.0, -1.0)]
        boolean(body, cuts, pre_bevel=True)
    riser = fillet([(-0.1480, 0.1000), (-0.2640, 0.0990), (-0.2640, 0.1160), (-0.2500, 0.1205),
                    (-0.1650, 0.1205), (-0.1480, 0.1140)], [0, 0, 0.003, 0.010, 0.010, 0.004], n=3)
    prism(riser, 0.0300, axis='X', mat=OLIVE, bw=0.0024)
    if CTX.fp:
        for yc in (-0.175, -0.240):
            screw((-0.0150, yc, 0.1100), axis='X', sign=-1.0, r=0.0020)
    pad_rings = []
    for y, grow in ((-0.2700, 0.0), (-0.2900, 0.0012)):
        pad_rings.append(ring3((0.0, y, 0.0225), (1, 0, 0), (0, 0, 1),
                               rrect(0.0, 0.0, 0.0464 + grow, 0.1620 + grow, 0.0100,
                                     n=CTX.seg(3, 1))))
    pad = loft(pad_rings, mat='rubber', bw=0.0020, ba=40.0)
    if CTX.fp:
        grooves = [box((0.0, -0.2905, z), (0.060, 0.0040, 0.0026), group=None)
                   for z in (-0.034, -0.012, 0.010, 0.032, 0.054, 0.076)]
        boolean(pad, grooves, pre_bevel=True)
        u_loop((0.0, -0.2140, -0.0240), (0.0, -0.2400, -0.0360), (0.0, 0.0, -0.0200))


def rail_and_sights():
    picatinny(-0.0920, 0.1600, REC_TOP)
    # rear: fixed notch block on the rail
    box((0.0, REAR_SIGHT_Y, 0.1195), (0.0240, 0.0280, 0.0060), mat=METAL, bw=0.0010)
    notch = [(-0.0135, 0.1180), (0.0135, 0.1180), (0.0135, SIGHT_Z - 0.0030), (0.0105, SIGHT_Z),
             (0.0028, SIGHT_Z), (0.0028, SIGHT_Z - 0.0042), (-0.0028, SIGHT_Z - 0.0042),
             (-0.0028, SIGHT_Z), (-0.0105, SIGHT_Z), (-0.0135, SIGHT_Z - 0.0030)]
    prism(notch, 0.0160, axis='Y', at=REAR_SIGHT_Y, mat=METAL, bw=0.0007)
    for sx in (1.0, -1.0):
        prism(fillet(rect(REAR_SIGHT_Y - 0.0130, 0.1120, REAR_SIGHT_Y + 0.0130, 0.1225), 0.0015),
              0.0024, axis='X', at=sx * 0.0119, mat=METAL, bw=0.0007)
    if CTX.fp:
        cyl(0.0042, 0.0, 0.0030, 14, axis='X', c=(0.0131, REAR_SIGHT_Y, 0.1175), mat='steel_worn',
            bw=0.0006)
    # front: tower on the heat shield, post between two ears
    prism(fillet([(0.5740, 0.0960), (0.5960, 0.0960), (0.5915, 0.1320), (0.5785, 0.1320)],
                 [0.002, 0.002, 0.002, 0.002], n=2), 0.0140, axis='X', mat=METAL, bw=0.0015)
    ears = [(-0.0120, 0.1280), (0.0120, 0.1280), (0.0120, SIGHT_Z + 0.0035),
            (0.0095, SIGHT_Z + 0.0060), (0.0068, SIGHT_Z + 0.0060), (0.0068, 0.1360),
            (-0.0068, 0.1360), (-0.0068, SIGHT_Z + 0.0060), (-0.0095, SIGHT_Z + 0.0060),
            (-0.0120, SIGHT_Z + 0.0035)]
    prism(ears, 0.0100, axis='Y', at=FRONT_SIGHT_Y, mat=METAL, bw=0.0008)
    prism([(-0.0016, 0.1350), (0.0016, 0.1350), (0.0012, SIGHT_Z), (-0.0012, SIGHT_Z)], 0.0032,
          axis='Y', at=FRONT_SIGHT_Y, mat='steel_worn', bw=0.0003)


def bolt_group():
    g = 'bolt'
    revolve([(0.0, 0.0160), (0.0042, 0.0160), (0.0042, 0.0340), (0.0070, 0.0350), (0.0080, 0.0380),
             (0.0080, 0.0450), (0.0066, 0.0470), (0.0, 0.0470)], CTX.seg(16, 8), axis='X',
            c=(0.0, 0.1400, 0.0810), mat='steel_worn', group=g, bw=0.0006)
    if CTX.fp:
        box((0.0149, 0.0640, 0.0760), (0.0040, 0.0660, 0.0250), mat='steel_worn', group=g,
            bw=0.0012)
        cyl(0.0075, 0.0, 0.0012, 16, axis='X', c=(0.0170, 0.0860, 0.0760), mat='steel_worn',
            group=g, bw=0.0003)


def build():
    receiver()
    grip()
    trigger()
    magazine()
    handguard()
    heat_shield_and_barrel()
    muzzle_brake()
    stock()
    rail_and_sights()
    bolt_group()
    empties = {
        'muzzle': (0.0, MUZZLE_Y, BORE_Z),
        'sight': (0.0, REAR_SIGHT_Y - EYE_RELIEF, SIGHT_Z),
        'eject': (0.0210, 0.0640, 0.0760),
        'grip_r': tuple(grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.42)),
        'grip_l': (0.0, 0.3300, 0.0290),
        'mag_well': MAG_PIVOT,
        'optic_mount': (0.0, 0.0480, RAIL_TOP),
    }
    pivots = {
        'mag': MAG_PIVOT,
        'bolt': (0.0, 0.0640, 0.0760),
        'trigger': (0.0, 0.0540, 0.0260),
    }
    return finalize(ID, pivots=pivots, empties=empties)


if __name__ == '__main__':
    import build_all
    build_all.main(only=[ID])
