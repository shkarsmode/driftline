"""
VERDICT - heavy top-break revolver (DRIFTLINE armory).

Angular brushed-steel frame with a thumb latch lever; the barrel, top strap, ventilated
rib and full-length underlug form one assembly that tips forward on a hinge at the
bottom front of the frame. Six-chamber fluted cylinder with a star ejector, chunky spur
hammer, rubber finger-groove grip, fiber-optic front sight and a small glowing orange
chamber indicator on the left side of the frame.

Moving parts (child meshes): barrel (pivot on the hinge pin) -> cylinder (pivot on the
cylinder axis at its rear face) -> ejector; hammer and trigger hang off the root.
"""

import math
import os
import sys

sys.dont_write_bytecode = True    # no __pycache__ next to the scripts
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from common import (CTX, box, boolean, cyl, fillet, finalize, grip_axis, pin,  # noqa: E402
                    pistol_grip, prism, revolve, rot, rrect, screw, stadium, xform)

ID = 'verdict'
TITLE = 'VERDICT'

FRAME_HW = 0.0180
CYL_R = 0.0225
CYL_Y0, CYL_Y1 = 0.0225, 0.0720
CYL_Z = 0.0495
CHAMBER_RC = 0.0150
CHAMBER_R = 0.0055
BORE_Z = CYL_Z + CHAMBER_RC
BARREL_Y0 = 0.0735
MUZZLE_Y = 0.2560
HINGE = (0.0, 0.0805, 0.0165)
STRAP_Z0, STRAP_Z1 = 0.0735, 0.0810
RIB_TOP = 0.0835
SIGHT_Z = 0.0905
REAR_SIGHT_Y = -0.0050
FRONT_SIGHT_Y = 0.2470
EYE_RELIEF = 0.180
GRIP_TOP = (0.0, -0.0180, 0.0180)
GRIP_RAKE = 20.0
GRIP_LEN = 0.100
HAMMER_PIVOT = (0.0, -0.0185, 0.0440)
UNDERLUG_Z = 0.0440

SHOWCASE = dict(side='left', yaw=30.0, pitch=12.0, lens=85.0)

STEEL = 'steel_brushed'
METAL = 'gunmetal'
GLOW = 'accent_emissive'


def _chambers(angle0=90.0):
    out = []
    for k in range(6):
        a = math.radians(angle0 + 60.0 * k)
        out.append((CHAMBER_RC * math.cos(a), CYL_Z + CHAMBER_RC * math.sin(a), a))
    return out


def frame():
    prof = [(0.0905, 0.0100), (0.0905, 0.0235), (0.0205, 0.0235), (0.0205, 0.0720),
            (0.0170, 0.0740), (-0.0120, 0.0740), (-0.0200, 0.0700), (-0.0330, 0.0560),
            (-0.0420, 0.0360), (-0.0410, 0.0200), (-0.0120, 0.0090), (0.0000, 0.0090)]
    prof = fillet(prof, [0.002, 0.002, 0.0015, 0.0015, 0.002, 0.003, 0.004, 0.008, 0.010, 0.008,
                         0.004, 0.002], n=3)
    fr = prism(prof, 2 * FRAME_HW, axis='X', mat=STEEL, bw=0.0020)
    cuts = [box((0.0, 0.0800, 0.0170), (0.0180, 0.0300, 0.0300), group=None),    # hinge fork
            box((0.0, -0.0200, 0.0640), (0.0095, 0.0300, 0.0400), group=None)]   # hammer slot
    if CTX.fp:
        cuts.append(cyl(0.0018, 0.0150, 0.0230, 10, axis='Y', c=(0.0, 0.0, BORE_Z), group=None))
        # angular relief flats on both sides of the lower frame
        for sx in (1.0, -1.0):
            cuts.append(prism(fillet([(0.0280, 0.0125), (0.0860, 0.0125), (0.0860, 0.0205),
                                      (0.0320, 0.0205)], 0.0015, n=2), 0.0030, axis='X',
                              at=sx * FRAME_HW, group=None))
        # angular side plate relief behind the cylinder (right)
        cuts.append(prism(fillet([(-0.0280, 0.0340), (0.0160, 0.0340), (0.0160, 0.0660),
                                  (-0.0120, 0.0660)], 0.0020, n=2), 0.0030, axis='X',
                          at=FRAME_HW, group=None))
    boolean(fr, cuts, pre_bevel=True)
    pin((0.0, HINGE[1], HINGE[2]), 2 * FRAME_HW, r=0.0032)
    pin((0.0, HAMMER_PIVOT[1], HAMMER_PIVOT[2]), 2 * FRAME_HW, r=0.0026)
    if CTX.fp:
        for pos in ((0.0100, 0.0300), (-0.0300, 0.0420)):
            screw((FRAME_HW, pos[0], pos[1]), axis='X', sign=1.0, r=0.0019)
        for sx in (1.0, -1.0):
            screw((sx * (FRAME_HW - 0.0015), 0.0620, 0.0165), axis='X', sign=sx, r=0.0019)
    # trigger guard
    outer = fillet([(-0.0020, 0.0100), (-0.0020, -0.0080), (0.0100, -0.0215), (0.0560, -0.0215),
                    (0.0660, -0.0100), (0.0660, 0.0100)], [0, 0.006, 0.008, 0.008, 0.006, 0], n=3)
    hole = fillet([(0.0060, 0.0095), (0.0060, -0.0060), (0.0140, -0.0150), (0.0520, -0.0150),
                   (0.0580, -0.0080), (0.0580, 0.0095)], [0, 0.005, 0.006, 0.006, 0.004, 0], n=3)
    prism(outer, 0.0100, axis='X', holes=[hole], mat=STEEL, bw=0.0016)
    # thumb latch (left)
    lever = [(0.0050, 0.0480), (0.0050, 0.0565), (-0.0080, 0.0612), (-0.0205, 0.0652),
             (-0.0268, 0.0640), (-0.0268, 0.0580), (-0.0160, 0.0540), (-0.0060, 0.0480)]
    lever = fillet(lever, [0.003, 0.003, 0.004, 0.002, 0.002, 0.002, 0.004, 0.003], n=3)
    lv = prism(lever, 0.0036, axis='X', at=-(FRAME_HW + 0.0018), mat=METAL, bw=0.0009)
    if CTX.fp:
        grooves = []
        for k in range(3):
            y = -0.0200 - k * 0.0026
            gb = box((-(FRAME_HW + 0.0036), y, 0.0610), (0.0020, 0.0010, 0.0120), group=None)
            xform(gb, rot('X', -18.0, (0.0, y, 0.0610)))
            grooves.append(gb)
        boolean(lv, grooves, pre_bevel=True)
    cyl(0.0048, 0.0, 0.0026, CTX.seg(18, 8), axis='X', c=(-(FRAME_HW + 0.0036), 0.0000, 0.0525),
        sign=-1.0, mat=METAL, bw=0.0008)
    # chamber indicator (left): gunmetal bezel with a glowing insert
    prism(rrect(0.0060, 0.0380, 0.0140, 0.0066, 0.0030, n=3), 0.0016, axis='X',
          at=-(FRAME_HW + 0.0006), mat=METAL, bw=0.0004)
    prism(rrect(0.0060, 0.0380, 0.0100, 0.0032, 0.0015, n=3), 0.0014, axis='X',
          at=-(FRAME_HW + 0.0012), mat=GLOW, bw=0.0)


def grip():
    st = []
    n = CTX.seg(26, 10)
    for i in range(n + 1):
        t = i / n
        ridge = 0.0
        if 0.33 <= t <= 0.93:
            w = math.sin(math.pi * (t - 0.33) / 0.60) ** 0.5
            ridge = 0.0015 * math.cos(2 * math.pi * (t - 0.36) / 0.18) * w
        front = 0.0198 + 0.0012 * math.sin(math.pi * t) + ridge
        back = 0.0195 + 0.0030 * t - 0.0010 * t * t
        a = 0.0156 + 0.0014 * math.sin(math.pi * t)
        if t > 0.97:
            k = 1.0 - (t - 0.97) / 0.03 * 0.07
            front, back, a = front * k, back * k, a * k
        st.append((t, a, (front + back) / 2, (front - back) / 2))
    pistol_grip(GRIP_TOP, GRIP_RAKE, GRIP_LEN, st, exp=2.6, n=24, mat='rubber', bw=0.0)
    if CTX.fp:
        # small gunmetal medallions on both grip panels
        c = grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.24)
        for sx in (1.0, -1.0):
            cyl(0.0046, 0.0, 0.0014, 16, axis='X', c=(sx * 0.0161, c[1], c[2]), sign=sx,
                mat=METAL, bw=0.0003)


def trigger():
    blade = [(0.0300, 0.0110), (0.0400, 0.0110), (0.0410, 0.0020), (0.0420, -0.0060),
             (0.0445, -0.0115), (0.0425, -0.0138), (0.0375, -0.0092), (0.0335, -0.0010),
             (0.0310, 0.0060)]
    blade = fillet(blade, [0, 0, 0.004, 0.006, 0.0015, 0.0015, 0.006, 0.004, 0.002], n=3)
    prism(blade, 0.0070, axis='X', mat=METAL, group='trigger', bw=0.0010)


def hammer():
    g = 'hammer'
    body = [(-0.0085, 0.0380), (-0.0085, 0.0680), (-0.0140, 0.0750), (-0.0290, 0.0815),
            (-0.0420, 0.0850), (-0.0490, 0.0820), (-0.0450, 0.0760), (-0.0310, 0.0700),
            (-0.0265, 0.0560), (-0.0270, 0.0380)]
    body = fillet(body, [0.003, 0.002, 0.004, 0.006, 0.003, 0.003, 0.004, 0.006, 0.004, 0.003], n=3)
    prism(body, 0.0088, axis='X', mat=METAL, group=g, bw=0.0012)
    spur = [(-0.0300, 0.0770), (-0.0420, 0.0828), (-0.0478, 0.0810), (-0.0440, 0.0750),
            (-0.0320, 0.0715)]
    sp = prism(fillet(spur, 0.0018, n=2), 0.0140, axis='X', mat=METAL, group=g, bw=0.0010)
    if CTX.fp:
        grooves = []
        for k in range(5):
            y = -0.0330 - k * 0.0026
            zt = 0.0770 + (-0.0300 - y) * (0.0058 / 0.0120)
            gb = box((0.0, y, zt + 0.0040), (0.0200, 0.0010, 0.0100), group=None)
            xform(gb, rot('X', -26.0, (0.0, y, zt)))
            grooves.append(gb)
        boolean(sp, grooves, pre_bevel=True)


def barrel_assembly():
    g = 'barrel'
    zt = BORE_Z + 0.0095
    sec = [(-0.0105, UNDERLUG_Z + 0.0030), (-0.0075, UNDERLUG_Z), (0.0075, UNDERLUG_Z),
           (0.0105, UNDERLUG_Z + 0.0030), (0.0105, zt - 0.0045), (0.0072, zt), (-0.0072, zt),
           (-0.0105, zt - 0.0045)]
    body = prism(sec, MUZZLE_Y - BARREL_Y0, axis='Y', at=(BARREL_Y0 + MUZZLE_Y) / 2, mat=STEEL,
                 group=g, bw=0.0020)
    cuts = [cyl(0.0056, MUZZLE_Y - 0.0300, MUZZLE_Y + 0.0100, CTX.seg(20, 10), axis='Y',
                c=(0.0, 0.0, BORE_Z), group=None)]
    if CTX.fp:
        cuts.append(cyl(0.0080, MUZZLE_Y - 0.0015, MUZZLE_Y + 0.0100, 24, axis='Y',
                        c=(0.0, 0.0, BORE_Z), group=None))
        for sx in (1.0, -1.0):
            cuts.append(prism(stadium(0.1660, UNDERLUG_Z + 0.0070, 0.1300, 0.0050, n=6), 0.0040,
                              axis='X', at=sx * 0.0105, group=None))
    boolean(body, cuts, pre_bevel=True)
    # hinge lug and knuckle
    lug = [(0.0735, UNDERLUG_Z + 0.0015), (0.1000, UNDERLUG_Z + 0.0015), (0.0960, 0.0300),
           (0.0890, 0.0120), (0.0805, 0.0085), (0.0735, 0.0120)]
    prism(fillet(lug, [0, 0.003, 0.006, 0.004, 0.003, 0.002], n=3), 0.0170, axis='X', mat=STEEL,
          group=g, bw=0.0014)
    cyl(0.0078, -0.0085, 0.0085, CTX.seg(24, 10), axis='X', c=HINGE, mat=STEEL, group=g,
        bw=0.0010)
    # top strap over the cylinder
    strap = [(-0.0130, STRAP_Z0), (0.0130, STRAP_Z0), (0.0130, STRAP_Z1 - 0.0030),
             (0.0100, STRAP_Z1), (-0.0100, STRAP_Z1), (-0.0130, STRAP_Z1 - 0.0030)]
    prism(strap, 0.0870, axis='Y', at=(-0.0110 + 0.0760) / 2, mat=STEEL, group=g, bw=0.0016)
    # ventilated rib
    zb = zt - 0.0005
    rib_end = MUZZLE_Y - 0.0020
    rib = [(0.0120, STRAP_Z1 - 0.0005), (BARREL_Y0, STRAP_Z1 - 0.0005), (BARREL_Y0, zb),
           (rib_end, zb), (rib_end, RIB_TOP - 0.0015), (rib_end - 0.0015, RIB_TOP),
           (0.0135, RIB_TOP), (0.0120, RIB_TOP - 0.0015)]
    holes = []
    nwin = 9 if CTX.fp else 0
    for k in range(nwin):
        y0 = 0.0840 + k * 0.0160
        holes.append(fillet([(y0, zb + 0.0020), (y0 + 0.0100, zb + 0.0020),
                             (y0 + 0.0100, RIB_TOP - 0.0022), (y0, RIB_TOP - 0.0022)], 0.0010, n=2))
    prism(rib, 0.0090, axis='X', holes=holes, mat=STEEL, group=g, bw=0.0008)
    # front sight: ramp blade with a fiber-optic rod
    fy = FRONT_SIGHT_Y
    blade = [(fy - 0.0030, RIB_TOP - 0.0010), (fy + 0.0060, RIB_TOP - 0.0010),
             (fy + 0.0060, RIB_TOP + 0.0010), (fy + 0.0030, SIGHT_Z), (fy - 0.0030, SIGHT_Z)]
    prism(blade, 0.0030, axis='X', mat=METAL, group=g, bw=0.0003)
    cyl(0.0011, fy - 0.0035, fy + 0.0035, CTX.seg(10, 6), axis='Y', c=(0.0, 0.0, SIGHT_Z - 0.0016),
        mat=GLOW, group=g, bw=0.0)
    # rear sight: body on the strap and a notched blade
    rbody = [(-0.0090, STRAP_Z1 - 0.0010), (0.0090, STRAP_Z1 - 0.0010), (0.0090, STRAP_Z1 + 0.0025),
             (0.0030, SIGHT_Z - 0.0052), (-0.0090, SIGHT_Z - 0.0052)]
    prism(fillet(rbody, [0, 0, 0.002, 0.002, 0.0015], n=2), 0.0150, axis='X', mat=METAL, group=g,
          bw=0.0008)
    notch = [(-0.0100, SIGHT_Z - 0.0056), (0.0100, SIGHT_Z - 0.0056), (0.0100, SIGHT_Z),
             (0.0016, SIGHT_Z), (0.0016, SIGHT_Z - 0.0035), (-0.0016, SIGHT_Z - 0.0035),
             (-0.0016, SIGHT_Z), (-0.0100, SIGHT_Z)]
    prism(notch, 0.0030, axis='Y', at=REAR_SIGHT_Y, mat=METAL, group=g, bw=0.0003)
    if CTX.fp:
        cyl(0.0016, 0.0, 0.0012, 10, axis='X', c=(0.0075, 0.0010, SIGHT_Z - 0.0075), mat='steel_worn',
            group=g, bw=0.0)


def cylinder():
    g = 'cylinder'
    c = (0.0, 0.0, CYL_Z)
    seg = CTX.seg(48, 18)
    body = revolve([(0.0, CYL_Y0), (CYL_R - 0.0012, CYL_Y0), (CYL_R, CYL_Y0 + 0.0012),
                    (CYL_R, CYL_Y1 - 0.0025), (CYL_R - 0.0025, CYL_Y1), (0.0, CYL_Y1)], seg,
                   axis='Y', c=c, mat=METAL, group=g, bw=0.0)
    cuts = []
    for xc, zc, a in _chambers():
        cuts.append(cyl(CHAMBER_R, CYL_Y0 - 0.0100, CYL_Y1 + 0.0100, CTX.seg(20, 8), axis='Y',
                        c=(xc, 0.0, zc), group=None))
    if CTX.fp:
        rf = 0.0058
        y0 = CYL_Y0 + 0.0150
        for k in range(6):
            a = math.radians(120.0 + 60.0 * k)
            fc = (math.cos(a) * (CYL_R + 0.0028), 0.0, CYL_Z + math.sin(a) * (CYL_R + 0.0028))
            prof = [(0.0, y0 - rf)]
            for j in range(1, 4):
                ang = math.radians(90.0 * j / 4.0)
                prof.append((rf * math.sin(ang), y0 - rf * math.cos(ang)))
            prof += [(rf, y0), (rf, CYL_Y1 + 0.0100), (0.0, CYL_Y1 + 0.0100)]
            cuts.append(revolve(prof, 16, axis='Y', c=fc, group=None))
        for xc, zc, a in _chambers():
            nb = box((0.0, CYL_Y0 + 0.0060, CYL_Z + CYL_R), (0.0030, 0.0050, 0.0024), group=None)
            xform(nb, rot('Y', 90.0 - math.degrees(a), (0.0, 0.0, CYL_Z)))
            cuts.append(nb)
    boolean(body, cuts)
    # star ejector on the rear face
    star = cyl(0.0125, CYL_Y0 - 0.0015, CYL_Y0 + 0.0005, CTX.seg(36, 12), axis='Y', c=c,
               mat='steel_worn', group='ejector', bw=0.0)
    boolean(star, [cyl(CHAMBER_R + 0.0004, CYL_Y0 - 0.0100, CYL_Y0 + 0.0100, CTX.seg(20, 8),
                       axis='Y', c=(xc, 0.0, zc), group=None) for xc, zc, a in _chambers()])


def build():
    frame()
    grip()
    trigger()
    hammer()
    barrel_assembly()
    cylinder()
    empties = {
        'muzzle': (0.0, MUZZLE_Y, BORE_Z),
        'sight': (0.0, REAR_SIGHT_Y - EYE_RELIEF, SIGHT_Z),
        'eject': (0.0, CYL_Y0, BORE_Z),
        'grip_r': tuple(grip_axis(GRIP_TOP, GRIP_RAKE, GRIP_LEN, 0.45)),
        'grip_l': (-0.0140, 0.0120, -0.0400),
        'mag_well': (0.0, CYL_Y0, CYL_Z),
        'optic_mount': (0.0, 0.1200, RIB_TOP),
    }
    pivots = {
        'barrel': HINGE,
        'cylinder': (0.0, CYL_Y0, CYL_Z),
        'ejector': (0.0, CYL_Y0, CYL_Z),
        'hammer': HAMMER_PIVOT,
        'trigger': (0.0, 0.0350, 0.0110),
    }
    parents = {'cylinder': 'barrel', 'ejector': 'cylinder'}
    return finalize(ID, pivots=pivots, parents=parents, empties=empties)


if __name__ == '__main__':
    import build_all
    build_all.main(only=[ID])
