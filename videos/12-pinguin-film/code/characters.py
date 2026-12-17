"""Prozedurale 3D-Charaktere mit Skelett-Rig: Pino (junger Pinguin mit blauer Muetze) und Flocke (Kaiserpinguin-Kueken).
Koordinaten: Figur steht im Ursprung auf dem Boden, Blickrichtung -Y, Z nach oben, Meter."""
import bpy, bmesh, math, os
import numpy as np
from mathutils import Vector, Matrix, Euler
from util import *

PINO = dict(
    name="Pino", bottom=0.02, top=0.82, body_c=0.34, body_rx=0.285, body_rz=0.32, head_c=0.60, head_r=0.22,
    flat=0.90, bulge=0.035, belly_h=0.30,
    back=(0.010, 0.016, 0.040), white=(0.86, 0.875, 0.90), blush=(0.98, 0.50, 0.55), body_mode="pino",
    eye_h=0.655, eye_a=0.36, eye_r=0.068, eye_yaw=0.55, iris=(0.06, 0.38, 0.95), iris_dark=(0.01, 0.07, 0.30),
    pupil=0.20, iris_size=0.50,
    beak_h=0.565, beak_len=0.085, beak_w=0.105, beak_up=0.034, beak_lo=0.03, beak_col=(1.0, 0.42, 0.06),
    brow_h=0.742, brow_len=0.062,
    shoulder_h=0.47, shoulder_x=0.262, flip_len=0.27, flip_w=0.085, flip_t=0.03,
    foot=(0.095, -0.10), foot_len=0.13, foot_w=0.095, foot_col=(1.0, 0.45, 0.10),
    hat=True, tuft=False, fluff=0.0, sheen=0.18,
)
FLOCKE = dict(
    name="Flocke", bottom=0.012, top=0.405, body_c=0.155, body_rx=0.158, body_rz=0.15, head_c=0.285, head_r=0.122,
    flat=0.93, bulge=0.012, belly_h=0.15,
    back=(0.015, 0.016, 0.02), white=(0.95, 0.95, 0.96), grey=(0.30, 0.31, 0.34), blush=(1.0, 0.55, 0.6),
    body_mode="chick",
    eye_h=0.300, eye_a=0.44, eye_r=0.043, eye_yaw=0.6, iris=(0.42, 0.22, 0.07), iris_dark=(0.10, 0.04, 0.01),
    pupil=0.26, iris_size=0.56,
    beak_h=0.268, beak_len=0.04, beak_w=0.05, beak_up=0.017, beak_lo=0.013, beak_col=(0.06, 0.06, 0.07),
    brow_h=None, brow_len=0.0,
    shoulder_h=0.19, shoulder_x=0.147, flip_len=0.12, flip_w=0.05, flip_t=0.022,
    foot=(0.05, -0.06), foot_len=0.07, foot_w=0.055, foot_col=(0.10, 0.10, 0.11),
    hat=False, tuft=True, fluff=0.0035, sheen=0.6,
)

def profile(P, h):
    rb = P["body_rx"] * math.sqrt(max(0.0, 1 - ((h - P["body_c"]) / P["body_rz"]) ** 2))
    rh = P["head_r"] * math.sqrt(max(0.0, 1 - ((h - P["head_c"]) / P["head_r"]) ** 2))
    p = 5.0
    return (rb ** p + rh ** p) ** (1 / p)

def surface_point(P, h, a):
    r = profile(P, h)
    return Vector((r * math.sin(a), -r * math.cos(a) * P["flat"], h))

# ------------------------------------------------------------------ Farbmasken
# Die Maske wird pro Pixel im Shader berechnet (aus UV = Winkel/Hoehe), nicht mehr als Vertexfarbe:
# Vertexfarben werden linear ueber die Polygone interpoliert -> in Nahaufnahmen verwaschene, treppige
# Kanten. Dieselbe Formel laeuft in NumPy (Pruefung/Referenz) und als Shader-Knoten (Render).
# (Bildtexturen aus Dateien liest der Cycles-Texturcache dieses Builds falsch -> zu hell; daher Knoten.)
MASK_SHARP = {"pino": 0.4, "chick": 1.0}      # Faktor auf die Uebergangsbreiten (1 = urspruengliche Breite)

class _NumpyOps:
    @staticmethod
    def sst(e0, e1, x):
        t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
        return t * t * (3 - 2 * t)
    hypot = staticmethod(np.hypot); absf = staticmethod(np.abs); maxf = staticmethod(np.maximum)

class _NX:
    """Shader-Knoten-Ausdruck: Rechenoperatoren erzeugen Math-Knoten."""
    def __init__(self, nt, sock):
        self.nt, self.s = nt, sock
    def _set(self, inp, v):
        if isinstance(v, _NX):
            self.nt.links.new(v.s, inp)
        else:
            inp.default_value = float(v)
    def op(self, operation, *args):
        n = self.nt.nodes.new('ShaderNodeMath'); n.operation = operation
        for i, v in enumerate(args):
            self._set(n.inputs[i], v)
        return _NX(self.nt, n.outputs[0])
    def __add__(self, o): return self.op('ADD', self, o)
    def __radd__(self, o): return self.op('ADD', o, self)
    def __sub__(self, o): return self.op('SUBTRACT', self, o)
    def __rsub__(self, o): return self.op('SUBTRACT', o, self)
    def __mul__(self, o): return self.op('MULTIPLY', self, o)
    def __rmul__(self, o): return self.op('MULTIPLY', o, self)
    def __truediv__(self, o): return self.op('DIVIDE', self, o)
    def __neg__(self): return self.op('MULTIPLY', self, -1.0)

class _NodeOps:
    def __init__(self, nt):
        self.nt = nt
    def _x(self, v):
        return v if isinstance(v, _NX) else None
    def sst(self, e0, e1, x):
        n = self.nt.nodes.new('ShaderNodeMapRange'); n.interpolation_type = 'SMOOTHSTEP'; n.clamp = True
        w = next(v for v in (x, e0, e1) if isinstance(v, _NX))
        for name, v in (('Value', x), ('From Min', e0), ('From Max', e1)):
            w._set(n.inputs[name], v)
        n.inputs['To Min'].default_value = 0.0; n.inputs['To Max'].default_value = 1.0
        return _NX(self.nt, n.outputs['Result'])
    def hypot(self, x, y):
        return x.op('SQRT', x * x + y * y)
    def absf(self, x):
        return x.op('ABSOLUTE', x)
    def maxf(self, x, y):
        w = x if isinstance(x, _NX) else y
        return w.op('MAXIMUM', x, y)

def body_color_gen(P, h, a, sharp, X):
    """a = Winkel ab Vorderseite (0 = vorne), h = Hoehe. X = Rechen-Backend (NumPy oder Shader-Knoten).
    Liefert [R, G, B] (linear)."""
    sst, aa = X.sst, X.absf(a)
    mix = lambda c0, c1, k: [c0[i] * (1 - k) + c1[i] * k for i in range(3)]
    if P["body_mode"] == "pino":
        # weisse Front: Bauch -> schmaler Hals -> Gesicht, Herzform-Stirn
        wb = 1.05 - 0.45 * sst(0.45, 0.55, h) + 0.40 * sst(0.56, 0.64, h)
        top = 0.735 + 0.035 * sst(0.0, 0.42, aa) - 0.03 * sst(0.45, 0.95, aa)   # Haaransatz-Spitze
        ew, eh = 0.09 * sharp, 0.022 * sharp
        m = sst(wb + ew, wb - ew, aa) * sst(top + eh, top - eh, h) * sst(0.03, 0.08, h)
        col = mix(P["back"], P["white"], m)
        for s_ in (-1, 1):                        # Wangen (bewusst weich)
            d = X.hypot((a - s_ * 0.62) / 0.13, (h - 0.585) / 0.035)
            col = mix(col, P["blush"], 0.55 * sst(1.0, 0.0, d))
        return col
    # Kueken: grauer Flaum, schwarze Kappe, weisse Gesichtsmaske
    w = 0.015 * sharp
    cap = sst(0.23 - w, 0.23 + w, h)
    face = None
    for s_ in (-1, 1):
        d = X.hypot((a - s_ * 0.47) / 0.48, (h - 0.29) / 0.062)
        f = sst(0.95 + 0.10 * sharp, 0.95 - 0.10 * sharp, d)
        face = f if face is None else X.maxf(face, f)
    face = X.maxf(face, sst(0.24 + 0.06 * sharp, 0.24 - 0.06 * sharp, aa) * sst(0.24, 0.26, h) * sst(0.33, 0.31, h))
    col = mix(P["grey"], P["back"], cap)
    col = mix(col, P["white"], face)
    belly = sst(1.0, 0.6, aa) * sst(0.21, 0.15, h) * 0.35
    col = mix(col, (0.8, 0.8, 0.8), belly)
    for s_ in (-1, 1):
        d = X.hypot((a - s_ * 0.78) / 0.12, (h - 0.27) / 0.025)
        col = mix(col, P["blush"], 0.45 * sst(1.0, 0.0, d) * face)
    return col

def body_color_np(P, h, a, sharp=1.0):
    return body_color_gen(P, np.asarray(h, float), np.asarray(a, float), sharp, _NumpyOps)

def body_color(P, h, a, sharp=1.0):
    return [float(c) for c in body_color_np(P, h, a, sharp)]

def body_mask_nodes(mat, P):
    """Maske als Knotennetz: UV (u = (a+pi)/2pi, v = (h-bottom)/(top-bottom)) -> Base Color."""
    nt = mat.node_tree
    uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = "UVMap"; uvn.location = (-1600, 300)
    sep = nt.nodes.new('ShaderNodeSeparateXYZ'); sep.location = (-1400, 300)
    nt.links.new(uvn.outputs['UV'], sep.inputs[0])
    u = _NX(nt, sep.outputs['X']); v = _NX(nt, sep.outputs['Y'])
    a = u * (2 * math.pi) - math.pi
    h = v * (P["top"] - P["bottom"]) + P["bottom"]
    col = body_color_gen(P, h, a, MASK_SHARP[P["body_mode"]], _NodeOps(nt))
    cc = nt.nodes.new('ShaderNodeCombineColor'); cc.location = (-200, 300)
    for i in range(3):
        if isinstance(col[i], _NX):
            nt.links.new(col[i].s, cc.inputs[i])
        else:
            cc.inputs[i].default_value = float(col[i])
    nt.links.new(cc.outputs['Color'], bsdf(mat).inputs['Base Color'])
    return cc

def body_uvs(ob, P):
    """UV = (Winkel ab Vorderseite, Hoehe) je Ecke; Naht hinten (a = +-pi), Pole gemittelt."""
    me = ob.data; top, bot = P["top"], P["bottom"]
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    u = (np.arctan2(co[:, 0], -co[:, 1]) + np.pi) / (2 * np.pi)
    v = (co[:, 2] - bot) / (top - bot)
    pole = co[:, 0] ** 2 + co[:, 1] ** 2 < 1e-12
    lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get("vertex_index", lv)
    lu = u[lv].copy(); lvv = v[lv].copy(); lp = pole[lv]
    for p in me.polygons:
        s0, n = p.loop_start, p.loop_total
        seg = lu[s0:s0 + n]; pm = lp[s0:s0 + n]
        if (~pm).any() and seg[~pm].max() - seg[~pm].min() > 0.5:
            seg[(~pm) & (seg < 0.5)] += 1.0
        if pm.any() and (~pm).any():
            seg[pm] = seg[~pm].mean()
    uvl = me.uv_layers.new(name="UVMap")
    uvl.data.foreach_set("uv", np.stack([lu, lvv], 1).ravel().astype(np.float32))
    return uvl

# ------------------------------------------------------------------ Materialien
def eye_material(P):
    """Augapfel mit prozeduraler Iris/Pupille in Objektkoordinaten (Blickrichtung -Y).
    Pupillengroesse ist ein animierbarer Value-Node ("pupil")."""
    m = principled(P["name"] + "_Eye", (1, 1, 1), 0.06, coat=1.0, coat_rough=0.02, sss=0.15,
                   sss_radius=(1.0, 0.4, 0.3), sss_scale=0.01)
    nt = m.node_tree; b = bsdf(m)
    tc = node(nt, 'ShaderNodeTexCoord', (-1400, 0))
    sep = node(nt, 'ShaderNodeSeparateXYZ', (-1200, 0)); nt.links.new(tc.outputs['Object'], sep.inputs[0])
    neg = node(nt, 'ShaderNodeMath', (-1000, 0), operation='MULTIPLY'); neg.inputs[1].default_value = -1
    nt.links.new(sep.outputs['Y'], neg.inputs[0])                       # c = cos(Winkel zur Blickachse)
    ang = node(nt, 'ShaderNodeMath', (-850, 0), operation='ARCCOSINE'); nt.links.new(neg.outputs[0], ang.inputs[0])
    pv = node(nt, 'ShaderNodeValue', (-1000, -300)); pv.name = "pupil"; pv.label = "pupil"
    pv.outputs[0].default_value = P["pupil"]
    iv = node(nt, 'ShaderNodeValue', (-1000, -450)); iv.name = "iris"; iv.outputs[0].default_value = P["iris_size"]
    def mr(src, lo, hi, loc):
        r = node(nt, 'ShaderNodeMapRange', loc, interpolation_type='SMOOTHSTEP')
        nt.links.new(ang.outputs[0], r.inputs['Value'])
        if isinstance(lo, float):
            r.inputs['From Min'].default_value = lo
        else:
            nt.links.new(lo, r.inputs['From Min'])
        if isinstance(hi, float):
            r.inputs['From Max'].default_value = hi
        else:
            nt.links.new(hi, r.inputs['From Max'])
        r.inputs['To Min'].default_value = 1; r.inputs['To Max'].default_value = 0
        return r
    def add(a, c, loc):
        n = node(nt, 'ShaderNodeMath', loc, operation='ADD'); n.inputs[1].default_value = c
        nt.links.new(a, n.inputs[0]); return n.outputs[0]
    pup = mr(ang, add(pv.outputs[0], -0.015, (-800, -300)), add(pv.outputs[0], 0.015, (-800, -350)), (-600, -200))
    iri = mr(ang, add(iv.outputs[0], -0.02, (-800, -450)), add(iv.outputs[0], 0.02, (-800, -500)), (-600, -450))
    # Iris-Verlauf: innen hell, aussen dunkler Rand, radiale Struktur
    grad = node(nt, 'ShaderNodeMapRange', (-600, 150)); nt.links.new(ang.outputs[0], grad.inputs['Value'])
    nt.links.new(pv.outputs[0], grad.inputs['From Min']); nt.links.new(iv.outputs[0], grad.inputs['From Max'])
    ramp = node(nt, 'ShaderNodeValToRGB', (-400, 150)); nt.links.new(grad.outputs[0], ramp.inputs[0])
    ir = P["iris"]; dk = P["iris_dark"]
    ramp.color_ramp.elements[0].color = (min(ir[0] * 1.6 + .05, 1), min(ir[1] * 1.6 + .05, 1), min(ir[2] * 1.3, 1), 1)
    ramp.color_ramp.elements[1].position = 1.0; ramp.color_ramp.elements[1].color = (*dk, 1)
    e = ramp.color_ramp.elements.new(0.55); e.color = (*ir, 1)
    nz = node(nt, 'ShaderNodeTexNoise', (-600, 400)); nz.inputs['Scale'].default_value = 25
    nz.inputs['Detail'].default_value = 3
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    mixn = node(nt, 'ShaderNodeMix', (-200, 300), data_type='RGBA', blend_type='MULTIPLY')
    mixn.inputs['Factor'].default_value = 0.35
    nt.links.new(ramp.outputs['Color'], mixn.inputs['A']); nt.links.new(nz.outputs['Color'], mixn.inputs['B'])
    sclera = (0.97, 0.97, 0.99, 1)
    m1 = node(nt, 'ShaderNodeMix', (0, 200), data_type='RGBA')
    nt.links.new(iri.outputs[0], m1.inputs['Factor']); m1.inputs['A'].default_value = sclera
    nt.links.new(mixn.outputs['Result'], m1.inputs['B'])
    m2 = node(nt, 'ShaderNodeMix', (150, 200), data_type='RGBA')
    nt.links.new(pup.outputs[0], m2.inputs['Factor']); nt.links.new(m1.outputs['Result'], m2.inputs['A'])
    m2.inputs['B'].default_value = (0.004, 0.004, 0.006, 1)
    nt.links.new(m2.outputs['Result'], b.inputs['Base Color'])
    # Iris ohne SSS (sonst milchig)
    inv = node(nt, 'ShaderNodeMath', (0, -200), operation='SUBTRACT'); inv.inputs[0].default_value = 0.15
    nt.links.new(iri.outputs[0], inv.inputs[1])
    mx = node(nt, 'ShaderNodeMath', (150, -200), operation='MAXIMUM'); mx.inputs[1].default_value = 0.0
    nt.links.new(inv.outputs[0], mx.inputs[0]); nt.links.new(mx.outputs[0], b.inputs['Subsurface Weight'])
    return m

def body_material(P):
    m = principled(P["name"] + "_Body", rough=0.55, sheen=P["sheen"], sheen_rough=0.4, sheen_tint=(0.35, 0.45, 0.75),
                   sss=0.04, sss_radius=(1.0, 0.6, 0.5), sss_scale=0.02)
    add_bump(m, scale=140 if P["name"] == "Pino" else 90, strength=0.12 if P["name"] == "Pino" else 0.35,
             detail=6, distance=0.004)
    return m

# ------------------------------------------------------------------ Bauteile
def make_body(P, mat):
    bm = uv_sphere_bm(128, 96, 1.0)
    top, bot = P["top"], P["bottom"]
    def f(v):
        th = math.acos(max(-1, min(1, v.z)))
        h = top - (top - bot) * th / math.pi
        r = profile(P, h)
        ph = math.atan2(v.y, v.x)
        x = r * math.cos(ph); y = r * math.sin(ph) * P["flat"]
        if y < 0:
            fy = -math.sin(ph)
            y -= P["bulge"] * fy * fy * math.exp(-((h - P["belly_h"]) / (0.16 * P["top"] / 0.8)) ** 2)
        return (x, y, h)
    deform(bm, f)
    ob = mesh_from_bm(P["name"] + "_Body", bm, mat)
    me = ob.data
    body_uvs(ob, P)
    body_mask_nodes(mat, P)
    return ob

def half_sphere_bm(r, upper=True, u=40, v=24):
    bm = uv_sphere_bm(u, v, r)
    kill = [vt for vt in bm.verts if (vt.co.z < -1e-5 if upper else vt.co.z > 1e-5)]
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    return bm

def lid_material(P):
    col = P["white"] if P["name"] == "Pino" else P["white"]
    m = principled(P["name"] + "_Lid", col, 0.5, sheen=0.3)
    nt = m.node_tree; b = bsdf(m)
    tc = node(nt, 'ShaderNodeTexCoord', (-900, 0))
    sep = node(nt, 'ShaderNodeSeparateXYZ', (-700, 0)); nt.links.new(tc.outputs['Object'], sep.inputs[0])
    ab = node(nt, 'ShaderNodeMath', (-500, 0), operation='ABSOLUTE'); nt.links.new(sep.outputs['Z'], ab.inputs[0])
    mr = node(nt, 'ShaderNodeMapRange', (-300, 0), interpolation_type='SMOOTHSTEP')
    nt.links.new(ab.outputs[0], mr.inputs['Value'])
    mr.inputs['From Min'].default_value = 0.0; mr.inputs['From Max'].default_value = 0.012
    mx = node(nt, 'ShaderNodeMix', (-100, 100), data_type='RGBA')
    nt.links.new(mr.outputs[0], mx.inputs['Factor'])
    mx.inputs['A'].default_value = (0.01, 0.012, 0.02, 1); mx.inputs['B'].default_value = (*col, 1)
    nt.links.new(mx.outputs['Result'], b.inputs['Base Color'])
    return m

def make_eye(P, side, head_bone_parent, arm, mats):
    """side=+1 links (+X), -1 rechts. Liefert Socket, Augapfel, Lider."""
    a = side * P["eye_a"]; h = P["eye_h"]; r = P["eye_r"]
    sp = surface_point(P, h, a)
    n = Vector((math.sin(a), -math.cos(a) * P["flat"], 0.12)).normalized()
    c = sp - n * r * 0.42
    sock = empty(f"{P['name']}_EyeSock_{'L' if side > 0 else 'R'}", c, size=0.02)
    sock.rotation_euler = Euler((-0.08, 0, a * P["eye_yaw"]), 'XYZ')
    ball = mesh_from_bm(f"{P['name']}_Eye_{'L' if side > 0 else 'R'}", uv_sphere_bm(48, 32, 1.0), mats["eye"])
    ball.scale = (r, r, r)
    subsurf(ball, 1, 1)
    ball.parent = sock
    lids = {}
    for nm, upper in (("up", True), ("lo", False)):
        bm = half_sphere_bm(r * 1.085, upper)
        lid = mesh_from_bm(f"{P['name']}_Lid{nm}_{'L' if side > 0 else 'R'}", bm, mats["lid"])
        sol = lid.modifiers.new("Solid", 'SOLIDIFY'); sol.thickness = r * 0.06; sol.offset = 1
        subsurf(lid, 1, 2)
        piv = empty(lid.name + "_piv", (0, 0, 0), sock, 0.01)
        lid.parent = piv
        lids[nm] = piv
    parent_keep(sock, arm, "head")
    return dict(sock=sock, ball=ball, lid_up=lids["up"], lid_lo=lids["lo"])

def make_beak(P, arm, mats):
    h = P["beak_h"]; sp = surface_point(P, h, 0.0)
    root = sp + Vector((0, P["beak_len"] * 0.25, 0))
    piv = empty(P["name"] + "_BeakPiv", root, size=0.02)
    L, W = P["beak_len"], P["beak_w"]
    def part(up):
        bm = half_sphere_bm(1.0, upper=True, u=40, v=20)
        hh = P["beak_up"] if up else P["beak_lo"]
        def f(v):
            # Halbkugel -> nach vorne (-Y) gestreckter, spitz zulaufender Schnabel
            t = min(max((-v.y + 1) / 2, 0.0), 1.0)   # 0 hinten .. 1 vorne
            taper = (1 - t ** 1.6) ** 0.6 + 0.04
            x = v.x * W * 0.5 * taper
            y = v.y * L * 0.75 - L * 0.25
            z = v.z * hh * (0.55 + 0.45 * (1 - t)) * (1 if up else -1)
            if up:   # leichte Hakenspitze
                z -= 0.25 * hh * t ** 4
            return (x, y, z)
        deform(bm, f)
        if not up:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
        o = mesh_from_bm(f"{P['name']}_Beak{'Up' if up else 'Lo'}", bm, mats["beak"])
        subsurf(o, 1, 2)
        return o
    up = part(True); up.parent = piv
    hinge = empty(P["name"] + "_Jaw", (0, 0.0, 0), piv, 0.01)
    lo = part(False); lo.parent = hinge
    # Mundhoehle
    cav = mesh_from_bm(P["name"] + "_Mouth", uv_sphere_bm(24, 16, 1.0), mats["mouth"])
    cav.scale = (W * 0.42, L * 0.45, P["beak_up"] * 1.1); cav.location = (0, L * 0.15, -P["beak_lo"] * 0.15)
    cav.parent = piv
    tng = mesh_from_bm(P["name"] + "_Tongue", uv_sphere_bm(20, 12, 1.0), mats["tongue"])
    tng.scale = (W * 0.25, L * 0.32, P["beak_lo"] * 0.35); tng.location = (0, -L * 0.05, -P["beak_lo"] * 0.45)
    tng.parent = hinge
    parent_keep(piv, arm, "head")
    return dict(piv=piv, jaw=hinge, up=up, lo=lo)

def make_brow(P, side, arm, mats):
    a = side * (P["eye_a"] + 0.02); h = P["brow_h"]
    sp = surface_point(P, h, a)
    n = Vector((math.sin(a), -math.cos(a) * P["flat"], 0.25)).normalized()
    piv = empty(f"{P['name']}_BrowPiv_{'L' if side > 0 else 'R'}", sp + n * 0.004, size=0.01)
    piv.rotation_euler = Euler((-0.25, 0, a), 'XYZ')
    bm = uv_sphere_bm(24, 12, 1.0)
    Lb = P["brow_len"]
    def f(v):
        x = v.x * Lb * 0.5; y = v.y * 0.009; z = v.z * 0.011 * (1 - 0.6 * abs(v.x) ** 2)
        y -= 0.0 ; z += 0.012 * (1 - v.x ** 2)    # gebogen
        return (x, y, z)
    deform(bm, f)
    br = mesh_from_bm(piv.name.replace("Piv", ""), bm, mats["brow"])
    br.parent = piv
    parent_keep(piv, arm, "head")
    return br

def make_flipper(P, side, arm, mats):
    x = side * P["shoulder_x"]; h = P["shoulder_h"]
    piv = empty(f"{P['name']}_Shoulder_{'L' if side > 0 else 'R'}", (x, 0.02, h), size=0.03)
    bm = uv_sphere_bm(32, 24, 1.0)
    L, W, T = P["flip_len"], P["flip_w"], P["flip_t"]
    def f(v):
        t = (1 - v.z) / 2                       # 0 Schulter .. 1 Spitze
        w = W * (0.55 + 0.75 * math.sin(math.pi * min(1, t * 1.15)) ** 0.8) * 0.5
        z = -t * L
        y = v.y * w + 0.25 * W * t * t          # Spitze leicht nach hinten
        xx = v.x * T * 0.5 * (1 - 0.5 * t) + side * 0.03 * L * t * t
        return (xx, y, z)
    deform(bm, f)
    fl = mesh_from_bm(f"{P['name']}_Flipper_{'L' if side > 0 else 'R'}", bm, mats["flip"])
    me = fl.data; ca = me.color_attributes.new("col", 'FLOAT_COLOR', 'POINT')
    for i, vt in enumerate(me.vertices):
        inner = smoothstep(0.004, -0.004, vt.co.x * side)       # Innenseite heller
        base = P["back"] if P["body_mode"] == "pino" else P["grey"]
        wc = P["white"] if P["body_mode"] == "pino" else (0.7, 0.72, 0.76)
        k = inner * 0.85
        ca.data[i].color = (*[base[j] * (1 - k) + wc[j] * k for j in range(3)], 1)
    subsurf(fl, 1, 2)
    rot = empty(piv.name + "_rot", (0, 0, 0), piv, 0.02)
    fl.parent = rot
    hand = empty(f"{P['name']}_Hand_{'L' if side > 0 else 'R'}", (side * 0.01, 0.0, -L * 0.82), rot, 0.02)
    parent_keep(piv, arm, "body")
    return dict(piv=rot, base=piv, mesh=fl, hand=hand)

def make_foot(P, side, arm, mats):
    fx, fy = P["foot"]
    piv = empty(f"{P['name']}_Foot_{'L' if side > 0 else 'R'}", (side * fx, fy * 0.3, 0.0), size=0.03)
    piv.rotation_euler = (0, 0, -side * 0.22)
    L, W = P["foot_len"], P["foot_w"]
    bm = uv_sphere_bm(40, 20, 1.0)
    def f(v):
        ang = math.atan2(v.x, -v.y)
        toes = 1 + 0.18 * max(0, math.cos(3 * ang)) * smoothstep(0.0, -0.6, v.y)
        x = v.x * W * 0.5 * toes; y = (v.y * L * 0.5 - L * 0.32) * (toes if v.y < 0 else 1)
        z = (v.z + 1) * 0.5 * L * 0.26 * (1 - 0.4 * smoothstep(0, -1, v.y))
        return (x, y, z)
    deform(bm, f)
    ft = mesh_from_bm(f"{P['name']}_FootMesh_{'L' if side > 0 else 'R'}", bm, mats["foot"])
    subsurf(ft, 1, 2)
    rot = empty(piv.name + "_rot", (0, 0, 0), piv, 0.02)
    ft.parent = rot
    parent_keep(piv, arm, "pelvis")
    return rot

def make_hat(P, arm, mats):
    c = Vector((0, 0.01, P["head_c"])); R = P["head_r"] * 1.05
    n = Vector((0, 0.55, 1)).normalized(); d = R * 0.60
    bm = uv_sphere_bm(56, 40, R)
    kill = [v for v in bm.verts if v.co.dot(n) < d - 0.0005]
    bmesh.ops.delete(bm, geom=kill, context='VERTS')
    hat = mesh_from_bm("Pino_Hat", bm, mats["hat"])
    sol = hat.modifiers.new("Solid", 'SOLIDIFY'); sol.thickness = 0.012; sol.offset = 1
    subsurf(hat, 1, 2)
    hat.location = c
    # Krempe (Torus entlang Schnittkreis)
    rr = math.sqrt(R * R - d * d)
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, segments=8, radius=0.02)
    brim_bm = bmesh.new()
    seg, ring = 64, 12
    verts = []
    for i in range(seg):
        th = 2 * math.pi * i / seg
        for j in range(ring):
            ph = 2 * math.pi * j / ring
            rad = rr + 0.002 + 0.014 * math.cos(ph)
            p = Vector((rad * math.cos(th), rad * math.sin(th), 0.014 * math.sin(ph) * 1.1 + 0.004))
            verts.append(brim_bm.verts.new(p))
    for i in range(seg):
        for j in range(ring):
            a = verts[i * ring + j]; b = verts[((i + 1) % seg) * ring + j]
            cc = verts[((i + 1) % seg) * ring + (j + 1) % ring]; dd = verts[i * ring + (j + 1) % ring]
            brim_bm.faces.new((a, b, cc, dd))
    bm.free()
    brim = mesh_from_bm("Pino_HatBrim", brim_bm, mats["hat2"])
    subsurf(brim, 1, 1)
    rot = Vector((0, 0, 1)).rotation_difference(n)
    brim.matrix_world = Matrix.Translation(c + n * d) @ rot.to_matrix().to_4x4()
    # Bommel an Feder (sekundaere Bewegung)
    pp = c + n * (R + 0.035)
    pom_base = empty("Pino_PomBase", c + n * (R - 0.005), size=0.02)
    pom_piv = empty("Pino_PomPiv", (0, 0, 0), pom_base, 0.02)
    pom = mesh_from_bm("Pino_Pompom", uv_sphere_bm(40, 30, 0.052), mats["pom"])
    disp = pom.modifiers.new("Fluff", 'DISPLACE')
    tex = bpy.data.textures.new("PomNoise", 'CLOUDS'); tex.noise_scale = 0.008
    disp.texture = tex; disp.strength = 0.012; disp.mid_level = 0.5
    subsurf(pom, 1, 2)
    pom.location = pp
    for o in (hat, brim, pom_base):
        parent_keep(o, arm, "head")
    parent_keep(pom, pom_piv)
    return dict(hat=hat, pom=pom_piv)

def make_tuft(P, arm, mats):
    """Flaum-Locke auf Flockes Kopf (3 gebogene Straehnen an Federgelenk)."""
    base = Vector((0, 0.0, P["top"] - 0.006))
    tb = empty("Flocke_TuftBase", base, size=0.01)
    piv = empty("Flocke_TuftPiv", (0, 0, 0), tb, 0.01)
    for k, (ang, ln) in enumerate(((-0.45, 0.05), (0.0, 0.065), (0.5, 0.045))):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.011, radius2=0.0015, depth=ln)
        def f(v, ln=ln, ang=ang):
            t = (v.z + ln / 2) / ln
            return (v.x + math.sin(ang) * t * ln * 0.6, v.y + 0.35 * ln * t * t, v.z + ln / 2 - 0.003)
        deform(bm, f)
        o = mesh_from_bm(f"Flocke_Tuft{k}", bm, mats["tuft"])
        subsurf(o, 1, 2)
        o.rotation_euler = (0.25, ang * 0.8, 0)
        o.parent = piv
    parent_keep(tb, arm, "head")
    return piv

def build_character(P):
    import util
    nm = P["name"]
    mats = dict(
        eye=eye_material(P), lid=lid_material(P), body=body_material(P),
        beak=principled(nm + "_Beak", P["beak_col"], 0.32, sss=0.25, sss_radius=(1, 0.35, 0.1), sss_scale=0.01, coat=0.3),
        mouth=principled(nm + "_Mouth", (0.25, 0.02, 0.04), 0.6),
        tongue=principled(nm + "_Tongue", (0.9, 0.35, 0.42), 0.35, sss=0.3, sss_scale=0.01),
        brow=principled(nm + "_Brow", (0.012, 0.014, 0.025), 0.6),
        flip=principled(nm + "_Flip", rough=0.55, sheen=P["sheen"] * 0.8, sheen_rough=0.4),
        foot=principled(nm + "_Foot", P["foot_col"], 0.45, sss=0.2, sss_scale=0.01),
    )
    attr_color(mats["flip"])
    if P["hat"]:
        mats["hat"] = principled("Pino_HatKnit", (0.03, 0.22, 0.85), 0.75, sheen=0.8, sheen_rough=0.5)
        add_bump(mats["hat"], scale=1.0, strength=0.6, distance=0.01, kind='noise')
        nt = mats["hat"].node_tree
        wave = node(nt, 'ShaderNodeTexWave', (-700, -700), wave_type='BANDS', bands_direction='X')
        wave.inputs['Scale'].default_value = 90; wave.inputs['Distortion'].default_value = 2
        tc = nt.nodes['Texture Coordinate']
        nt.links.new(tc.outputs['Object'], wave.inputs['Vector'])
        nt.links.new(wave.outputs['Fac'], nt.nodes['Bump'].inputs['Height'])
        mats["hat2"] = principled("Pino_HatRib", (0.05, 0.32, 0.95), 0.7, sheen=0.8)
        add_bump(mats["hat2"], scale=300, strength=0.4, distance=0.004)
        mats["pom"] = principled("Pino_Pom", (0.93, 0.95, 1.0), 0.8, sheen=1.0, sheen_rough=0.3, sss=0.3, sss_scale=0.02)
        add_bump(mats["pom"], scale=600, strength=0.6, distance=0.004)
    if P["tuft"]:
        mats["tuft"] = principled("Flocke_Tuft", (0.02, 0.02, 0.025), 0.7, sheen=0.9)
    # Skelett
    ad = bpy.data.armatures.new(nm + "_Rig")
    arm = bpy.data.objects.new(nm + "_Rig", ad); link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = ad.edit_bones
    s = P["top"]
    pel = eb.new("pelvis"); pel.head = (0, 0, 0); pel.tail = (0, 0, 0.12 * s)
    bod = eb.new("body"); bod.head = (0, 0, 0.06 * s); bod.tail = (0, 0, (P["head_c"] - 0.08 * s)); bod.parent = pel
    hd = eb.new("head"); hd.head = bod.tail.copy(); hd.tail = (0, 0, s); hd.parent = bod
    bpy.ops.object.mode_set(mode='OBJECT')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'XYZ'
    body = make_body(P, mats["body"])
    # Gewichte: Kopf ab Halsansatz weich ueberblendet
    vg_b = body.vertex_groups.new(name="body"); vg_h = body.vertex_groups.new(name="head")
    h0 = P["head_c"] - 0.55 * P["head_r"]; h1 = P["head_c"] - 0.05 * P["head_r"]
    for v in body.data.vertices:
        w = smoothstep(h0, h1, v.co.z)
        vg_b.add([v.index], 1 - w, 'REPLACE'); vg_h.add([v.index], w, 'REPLACE')
    am = body.modifiers.new("Armature", 'ARMATURE'); am.object = arm
    body.modifiers.move(len(body.modifiers) - 1, 0)
    subsurf(body, 1, 2)
    if P["fluff"] > 0:
        d = body.modifiers.new("Fluff", 'DISPLACE')
        tex = bpy.data.textures.new(nm + "Fluff", 'CLOUDS'); tex.noise_scale = 0.008
        d.texture = tex; d.strength = P["fluff"]; d.texture_coords = 'LOCAL'
    body.parent = arm
    R = dict(name=nm, P=P, arm=arm, body=body, mats=mats)
    R["eyeL"] = make_eye(P, 1, None, arm, mats); R["eyeR"] = make_eye(P, -1, None, arm, mats)
    R["beak"] = make_beak(P, arm, mats)
    if P["brow_h"]:
        R["browL"] = make_brow(P, 1, arm, mats); R["browR"] = make_brow(P, -1, arm, mats)
    R["flipL"] = make_flipper(P, 1, arm, mats); R["flipR"] = make_flipper(P, -1, arm, mats)
    R["footL"] = make_foot(P, 1, arm, mats); R["footR"] = make_foot(P, -1, arm, mats)
    if P["hat"]:
        R.update(make_hat(P, arm, mats))
    if P["tuft"]:
        R["tuft"] = make_tuft(P, arm, mats)
    # Blickziel fuer beide Augen (Damped Track)
    look = empty(nm + "_LookAt", (0, -3, P["eye_h"]), size=0.05)
    R["look"] = look
    for e in (R["eyeL"], R["eyeR"]):
        c = e["ball"].constraints.new('DAMPED_TRACK'); c.target = look; c.track_axis = 'TRACK_NEGATIVE_Y'
    # Ruhewerte merken (fuer Offsets in der Animation)
    R["rest"] = {o.name: (o.location.copy(), o.rotation_euler.copy())
                 for o in bpy.data.objects if o.name.startswith(nm)}
    return R
