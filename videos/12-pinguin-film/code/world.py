"""Schauplatz (Eisscholle im Polarmeer, Himmel, Eisberge) und Requisiten (Waffeleis, Fisch)."""
import bpy, bmesh, math, random
import numpy as np
from mathutils import Vector, Matrix, Euler, noise
from util import *

FLOE_RX, FLOE_RY = 4.6, 3.3
SEA_Z = -0.24

def floe_radius(th):
    k = (1 + 0.07 * math.sin(3 * th + 1.0) + 0.05 * math.sin(5 * th + 2.3) + 0.025 * math.sin(11 * th + 0.4)
         + 0.012 * math.sin(23 * th + 1.7))
    return k / math.sqrt((math.cos(th) / FLOE_RX) ** 2 + (math.sin(th) / FLOE_RY) ** 2)

def ground_z(x, y):
    """Hoehe der Schneeoberflaeche (fuer Kontakt der Figuren). Zentrum flach."""
    return 0.0

# ------------------------------------------------------------------ Himmel und Licht
def make_sky(sun_dir_deg=(32, -140)):
    sc = bpy.context.scene
    w = bpy.data.worlds.new("Sky"); sc.world = w
    nt = w.node_tree; nt.nodes.clear()
    out = node(nt, 'ShaderNodeOutputWorld', (900, 0))
    tc = node(nt, 'ShaderNodeTexCoord', (-1200, 0))
    sep = node(nt, 'ShaderNodeSeparateXYZ', (-1000, 0)); nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    # Verlauf Horizont -> Zenit (Generated = Blickrichtung)
    rmp = node(nt, 'ShaderNodeValToRGB', (-700, 200)); nt.links.new(sep.outputs['Z'], rmp.inputs[0])
    el = rmp.color_ramp.elements
    el[0].position = 0.0; el[0].color = (0.50, 0.70, 0.95, 1)
    el[1].position = 0.6; el[1].color = (0.02, 0.14, 0.62, 1)
    e = el.new(0.04); e.color = (0.72, 0.87, 1.0, 1)
    e = el.new(0.16); e.color = (0.18, 0.45, 0.95, 1)
    # Wolken (nur fuer Kamerastrahlen)
    nz = node(nt, 'ShaderNodeTexNoise', (-700, -200)); nz.inputs['Scale'].default_value = 2.2
    nz.inputs['Detail'].default_value = 8; nz.inputs['Roughness'].default_value = 0.55
    mp = node(nt, 'ShaderNodeMapping', (-900, -200)); mp.inputs['Scale'].default_value = (1.0, 1.0, 3.2)
    nt.links.new(tc.outputs['Generated'], mp.inputs['Vector']); nt.links.new(mp.outputs[0], nz.inputs['Vector'])
    cr = node(nt, 'ShaderNodeMapRange', (-450, -200)); cr.inputs['From Min'].default_value = 0.52
    cr.inputs['From Max'].default_value = 0.72; nt.links.new(nz.outputs['Fac'], cr.inputs['Value'])
    band = node(nt, 'ShaderNodeMapRange', (-450, -450)); band.inputs['From Min'].default_value = 0.45
    band.inputs['From Max'].default_value = 0.08; nt.links.new(sep.outputs['Z'], band.inputs['Value'])
    cl = node(nt, 'ShaderNodeMath', (-250, -300), operation='MULTIPLY')
    nt.links.new(cr.outputs[0], cl.inputs[0]); nt.links.new(band.outputs[0], cl.inputs[1])
    mixc = node(nt, 'ShaderNodeMix', (0, 100), data_type='RGBA')
    nt.links.new(cl.outputs[0], mixc.inputs['Factor']); nt.links.new(rmp.outputs['Color'], mixc.inputs['A'])
    mixc.inputs['B'].default_value = (1.0, 0.98, 0.96, 1)
    bg_cam = node(nt, 'ShaderNodeBackground', (300, 100)); nt.links.new(mixc.outputs['Result'], bg_cam.inputs[0])
    bg_cam.inputs[1].default_value = 1.15
    bg_light = node(nt, 'ShaderNodeBackground', (300, -100)); nt.links.new(rmp.outputs['Color'], bg_light.inputs[0])
    bg_light.inputs[1].default_value = 0.8
    lp = node(nt, 'ShaderNodeLightPath', (300, 350))
    mx = node(nt, 'ShaderNodeMixShader', (600, 0))
    nt.links.new(lp.outputs['Is Camera Ray'], mx.inputs[0])
    nt.links.new(bg_light.outputs[0], mx.inputs[1]); nt.links.new(bg_cam.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], out.inputs['Surface'])
    # Sonne: warm, weiche Schatten
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", 'SUN')); link(sun)
    sun.data.energy = 5.0; sun.data.angle = math.radians(2.5); sun.data.color = (1.0, 0.93, 0.84)
    el_, az = sun_dir_deg
    sun.rotation_euler = Euler((math.radians(90 - el_), 0, math.radians(az)), 'XYZ')
    return sun

# ------------------------------------------------------------------ Meer
def make_sea():
    me = bpy.data.meshes.new("Sea")
    s = 600
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    sea = bpy.data.objects.new("Sea", me); link(sea); sea.location.z = SEA_Z
    m = principled("Water", (0.003, 0.05, 0.16), 0.10, ior=1.33, spec=0.8)
    nt = m.node_tree; b = bsdf(m)
    tc = node(nt, 'ShaderNodeTexCoord', (-1400, -300))
    # Wellen: 4D-Rauschen, W wird animiert
    mp = node(nt, 'ShaderNodeMapping', (-1200, -300)); mp.inputs['Scale'].default_value = (1.0, 1.6, 1.0)
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    n1 = node(nt, 'ShaderNodeTexNoise', (-1000, -300), noise_dimensions='4D'); n1.name = "waves"
    n1.inputs['Scale'].default_value = 2.8; n1.inputs['Detail'].default_value = 6; n1.inputs['Roughness'].default_value = 0.6
    nt.links.new(mp.outputs[0], n1.inputs['Vector'])
    wv = node(nt, 'ShaderNodeTexWave', (-1000, -600), wave_type='BANDS', bands_direction='Y'); wv.name = "swell"
    wv.inputs['Scale'].default_value = 0.35; wv.inputs['Distortion'].default_value = 3.0; wv.inputs['Detail'].default_value = 4
    nt.links.new(mp.outputs[0], wv.inputs['Vector'])
    add = node(nt, 'ShaderNodeMath', (-750, -400), operation='ADD')
    nt.links.new(n1.outputs['Fac'], add.inputs[0]); nt.links.new(wv.outputs['Fac'], add.inputs[1])
    bp = node(nt, 'ShaderNodeBump', (-500, -400)); bp.inputs['Strength'].default_value = 0.55
    bp.inputs['Distance'].default_value = 0.06
    nt.links.new(add.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs[0], b.inputs['Normal'])
    # Farbe: tuerkis nahe der Scholle (Unterwasser-Eis), tiefblau weiter weg
    gx = node(nt, 'ShaderNodeSeparateXYZ', (-1200, 300)); nt.links.new(tc.outputs['Object'], gx.inputs[0])
    sx = node(nt, 'ShaderNodeMath', (-1000, 400), operation='DIVIDE'); sx.inputs[1].default_value = FLOE_RX * 1.25
    nt.links.new(gx.outputs['X'], sx.inputs[0])
    sy = node(nt, 'ShaderNodeMath', (-1000, 250), operation='DIVIDE'); sy.inputs[1].default_value = FLOE_RY * 1.25
    nt.links.new(gx.outputs['Y'], sy.inputs[0])
    cmb = node(nt, 'ShaderNodeCombineXYZ', (-850, 300)); nt.links.new(sx.outputs[0], cmb.inputs[0]); nt.links.new(sy.outputs[0], cmb.inputs[1])
    ln = node(nt, 'ShaderNodeVectorMath', (-700, 300), operation='LENGTH'); nt.links.new(cmb.outputs[0], ln.inputs[0])
    mr = node(nt, 'ShaderNodeMapRange', (-500, 300)); mr.inputs['From Min'].default_value = 0.8; mr.inputs['From Max'].default_value = 1.35
    nt.links.new(ln.outputs['Value'], mr.inputs['Value'])
    mc = node(nt, 'ShaderNodeMix', (-250, 300), data_type='RGBA'); nt.links.new(mr.outputs[0], mc.inputs['Factor'])
    mc.inputs['A'].default_value = (0.01, 0.35, 0.50, 1); mc.inputs['B'].default_value = (0.003, 0.04, 0.16, 1)
    nt.links.new(mc.outputs['Result'], b.inputs['Base Color'])
    sea.data.materials.append(m)
    sea.visible_shadow = False
    return sea, m

# ------------------------------------------------------------------ Eisscholle
def ice_materials():
    snow = principled("Snow", (0.90, 0.94, 1.0), 0.62, sss=0.0, sss_radius=(0.25, 0.5, 1.0), sss_scale=0.06,
                      sheen=0.3, sheen_tint=(0.7, 0.85, 1.0))
    nt = snow.node_tree; b = bsdf(snow)
    tc = node(nt, 'ShaderNodeTexCoord', (-1100, -300))
    n1 = node(nt, 'ShaderNodeTexNoise', (-900, -300)); n1.inputs['Scale'].default_value = 6; n1.inputs['Detail'].default_value = 8
    n2 = node(nt, 'ShaderNodeTexNoise', (-900, -500)); n2.inputs['Scale'].default_value = 90; n2.inputs['Detail'].default_value = 4
    nt.links.new(tc.outputs['Object'], n1.inputs['Vector']); nt.links.new(tc.outputs['Object'], n2.inputs['Vector'])
    ad = node(nt, 'ShaderNodeMath', (-700, -400), operation='MULTIPLY_ADD'); ad.inputs[1].default_value = 0.25
    nt.links.new(n2.outputs['Fac'], ad.inputs[0]); nt.links.new(n1.outputs['Fac'], ad.inputs[2])
    bp = node(nt, 'ShaderNodeBump', (-450, -400)); bp.inputs['Strength'].default_value = 0.35; bp.inputs['Distance'].default_value = 0.02
    nt.links.new(ad.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs[0], b.inputs['Normal'])
    # leichte Blauschattierung in Mulden
    cr = node(nt, 'ShaderNodeValToRGB', (-450, 200)); nt.links.new(n1.outputs['Fac'], cr.inputs[0])
    cr.color_ramp.elements[0].position = 0.3; cr.color_ramp.elements[0].color = (0.80, 0.88, 0.98, 1)
    cr.color_ramp.elements[1].position = 0.7; cr.color_ramp.elements[1].color = (0.96, 0.97, 1.0, 1)
    nt.links.new(cr.outputs['Color'], b.inputs['Base Color'])
    ice = principled("Ice", (0.38, 0.75, 0.92), 0.12, sss=0.0, sss_radius=(0.2, 0.6, 1.0), sss_scale=0.15, coat=0.6, coat_rough=0.05)
    nt = ice.node_tree; b = bsdf(ice)
    tc = node(nt, 'ShaderNodeTexCoord', (-1100, -300))
    wv = node(nt, 'ShaderNodeTexWave', (-900, 200), wave_type='BANDS', bands_direction='Z')
    wv.inputs['Scale'].default_value = 3.0; wv.inputs['Distortion'].default_value = 6
    nt.links.new(tc.outputs['Object'], wv.inputs['Vector'])
    cr = node(nt, 'ShaderNodeValToRGB', (-600, 200)); nt.links.new(wv.outputs['Fac'], cr.inputs[0])
    cr.color_ramp.elements[0].color = (0.25, 0.65, 0.88, 1); cr.color_ramp.elements[1].color = (0.70, 0.90, 0.98, 1)
    nt.links.new(cr.outputs['Color'], b.inputs['Base Color'])
    add_bump(ice, scale=4, strength=0.3, distance=0.05)
    # Mischmaterial nach Normalen (oben Schnee, Seiten Eis) fuer Eisberge
    berg = bpy.data.materials.new("Berg"); berg.use_nodes = True
    nt = berg.node_tree; nt.nodes.clear()
    out = node(nt, 'ShaderNodeOutputMaterial', (600, 0))
    g1 = node(nt, 'ShaderNodeGroup') if False else None
    sb = node(nt, 'ShaderNodeBsdfPrincipled', (0, 200)); sb.inputs['Base Color'].default_value = (0.93, 0.96, 1.0, 1)
    sb.inputs['Roughness'].default_value = 0.6
    ib = node(nt, 'ShaderNodeBsdfPrincipled', (0, -200)); ib.inputs['Base Color'].default_value = (0.35, 0.72, 0.92, 1)
    ib.inputs['Roughness'].default_value = 0.2; ib.inputs['Subsurface Weight'].default_value = 0.3
    geo = node(nt, 'ShaderNodeNewGeometry', (-600, 0)); sp = node(nt, 'ShaderNodeSeparateXYZ', (-400, 0))
    nt.links.new(geo.outputs['Normal'], sp.inputs[0])
    mr = node(nt, 'ShaderNodeMapRange', (-200, 0)); mr.inputs['From Min'].default_value = 0.35; mr.inputs['From Max'].default_value = 0.7
    nt.links.new(sp.outputs['Z'], mr.inputs['Value'])
    ms = node(nt, 'ShaderNodeMixShader', (300, 0))
    nt.links.new(mr.outputs[0], ms.inputs[0]); nt.links.new(ib.outputs[0], ms.inputs[1]); nt.links.new(sb.outputs[0], ms.inputs[2])
    nt.links.new(ms.outputs[0], out.inputs['Surface'])
    return snow, ice, berg

def make_floe(snow, ice):
    rings, seg = 46, 220
    verts, faces = [], []
    rng = random.Random(3)
    # Oberseite: polares Gitter
    for i in range(rings + 1):
        s = i / rings
        for j in range(seg):
            th = 2 * math.pi * j / seg
            R = floe_radius(th) * s
            x, y = R * math.cos(th), R * math.sin(th)
            edge = smoothstep(0.80, 1.0, s)
            z = 0.012 * noise.noise(Vector((x * 0.9, y * 0.9, 0.3))) * smoothstep(0.35, 0.8, s) \
                + 0.05 * edge * (0.5 + 0.5 * noise.noise(Vector((x * 0.7, y * 0.7, 2.0)))) \
                - 0.035 * edge ** 3
            verts.append((x, y, z if i > 0 else 0.0))
    top_n = len(verts)
    # Kante: abgerundet nach unten, unregelmaessig
    prof = [(1.012, -0.035), (1.03, -0.09), (1.035, -0.18), (1.02, -0.32), (0.99, -0.50), (0.94, -0.62)]
    for k, (rs, z0) in enumerate(prof):
        for j in range(seg):
            th = 2 * math.pi * j / seg
            R = floe_radius(th) * rs
            x, y = R * math.cos(th), R * math.sin(th)
            jag = 0.03 * noise.noise(Vector((x * 1.7, y * 1.7, k * 0.7))) if k > 1 else 0.0
            verts.append((x + jag * math.cos(th), y + jag * math.sin(th), z0 + 0.04 * noise.noise(Vector((x, y, 5.0 + k))) * (k > 0)))
    for i in range(rings):
        for j in range(seg):
            a = i * seg + j; b = i * seg + (j + 1) % seg
            faces.append((a, b, b + seg, a + seg))
    last = rings * seg
    rows = [last] + [top_n + k * seg for k in range(len(prof))]
    for r0, r1 in zip(rows[:-1], rows[1:]):
        for j in range(seg):
            faces.append((r0 + j, r0 + (j + 1) % seg, r1 + (j + 1) % seg, r1 + j))
    bot = rows[-1]
    faces.append(tuple(bot + j for j in reversed(range(seg))))
    me = bpy.data.meshes.new("Floe"); me.from_pydata(verts, [], faces)
    for p in me.polygons:
        p.use_smooth = True
        p.material_index = 0 if p.center.z > -0.06 else 1
    me.materials.append(snow); me.materials.append(ice)
    ob = bpy.data.objects.new("Floe", me); link(ob)
    return ob

def rock_bm(seed, size, flat_top=True, sub=4):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
    off = Vector((seed * 3.1, seed * 1.7, seed * 0.9))
    for v in bm.verts:
        p = v.co.copy()
        d = 1 + 0.35 * noise.noise(p * 1.2 + off) + 0.12 * noise.noise(p * 3.5 + off) + 0.05 * noise.noise(p * 8 + off)
        q = p * d
        q.x *= size[0]; q.y *= size[1]; q.z *= size[2]
        if flat_top and q.z > size[2] * 0.55:
            q.z = size[2] * 0.55 + (q.z - size[2] * 0.55) * 0.25
        v.co = q
    return bm

def make_icebergs(berg, ice):
    specs = [  # (x, y, Groesse, Seed, flach)  weit entfernt, deutlich getrennte Silhouetten
        ((-150, 120), (30, 18, 26), 1, False), ((60, 170), (42, 20, 20), 4, True), ((190, 45), (34, 20, 30), 5, False),
        ((-210, -60), (40, 20, 24), 2, True), ((45, -200), (30, 15, 22), 11, False), ((-55, 240), (26, 18, 34), 7, False),
        ((150, -120), (28, 16, 16), 9, True),
    ]
    objs = []
    for (x, y), sz, sd, flat in specs:
        o = mesh_from_bm(f"Berg{sd}", rock_bm(sd, sz, flat), berg)
        o.location = (x, y, SEA_Z - sz[2] * 0.35)
        o.rotation_euler.z = sd * 0.7
        objs.append(o)
    # kleine treibende Eisbrocken nahe der Scholle
    chunks = [((-11.5, 4.5), 0.5), ((9.6, 9.4), 0.45), ((-4.0, 13.5), 0.6), ((14.0, -3.5), 0.4), ((-13.0, -6.0), 0.55),
              ((4.5, -12.5), 0.4)]
    for k, ((x, y), s) in enumerate(chunks):
        o = mesh_from_bm(f"Chunk{k}", rock_bm(20 + k, (s, s * 0.8, s * 0.45), True, 3), berg)
        o.location = (x, y, SEA_Z - s * 0.1)
        objs.append(o)
    return objs

def make_snow_mounds(snow):
    out = []
    for k, (x, y, s) in enumerate([(-3.2, 1.6, 0.35), (-2.7, 2.1, 0.22), (2.9, 1.9, 0.3), (3.4, 1.2, 0.18),
                                   (-3.6, -1.2, 0.25), (0.4, 2.5, 0.28), (-1.0, 2.3, 0.16), (3.6, -1.5, 0.22)]):
        bm = rock_bm(40 + k, (s * 1.6, s * 1.2, s * 0.55), False, 3)
        o = mesh_from_bm(f"Mound{k}", bm, snow)
        o.location = (x, y, -s * 0.22)
        out.append(o)
    return out

# ------------------------------------------------------------------ Requisiten
def make_cone():
    """Waffeltuete. Ursprung = Oberkante (Mitte der Oeffnung), Spitze zeigt nach -Z."""
    waf = principled("Waffle", (0.78, 0.48, 0.20), 0.55, sss=0.1, sss_scale=0.01)
    nt = waf.node_tree; b = bsdf(waf)
    tc = node(nt, 'ShaderNodeTexCoord', (-1100, 0))
    mp = node(nt, 'ShaderNodeMapping', (-900, 0)); mp.inputs['Rotation'].default_value = (0, 0, math.radians(45))
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    ck = node(nt, 'ShaderNodeTexWave', (-700, 0), wave_type='BANDS', bands_direction='X'); ck.inputs['Scale'].default_value = 28
    ck2 = node(nt, 'ShaderNodeTexWave', (-700, -250), wave_type='BANDS', bands_direction='Y'); ck2.inputs['Scale'].default_value = 28
    nt.links.new(mp.outputs[0], ck.inputs['Vector']); nt.links.new(mp.outputs[0], ck2.inputs['Vector'])
    mn = node(nt, 'ShaderNodeMath', (-500, -100), operation='MINIMUM')
    nt.links.new(ck.outputs['Fac'], mn.inputs[0]); nt.links.new(ck2.outputs['Fac'], mn.inputs[1])
    bp = node(nt, 'ShaderNodeBump', (-300, -200)); bp.inputs['Strength'].default_value = 0.6; bp.inputs['Distance'].default_value = 0.003
    nt.links.new(mn.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs[0], b.inputs['Normal'])
    cr = node(nt, 'ShaderNodeValToRGB', (-300, 150)); nt.links.new(mn.outputs[0], cr.inputs[0])
    cr.color_ramp.elements[0].color = (0.55, 0.28, 0.08, 1); cr.color_ramp.elements[1].color = (0.85, 0.56, 0.25, 1)
    nt.links.new(cr.outputs['Color'], b.inputs['Base Color'])
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=False, segments=40, radius1=0.004, radius2=0.042, depth=0.15)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(0, 0, -0.075))
    cone = mesh_from_bm("Cone", bm, waf)
    sol = cone.modifiers.new("Solid", 'SOLIDIFY'); sol.thickness = 0.004
    # Rand-Wulst
    rim = bpy.data.meshes.new("ConeRim")
    bmr = bmesh.new(); bmesh.ops.create_cone(bmr, cap_ends=False, segments=40, radius1=0.043, radius2=0.045, depth=0.012)
    bmr.to_mesh(rim); bmr.free()
    ro = bpy.data.objects.new("ConeRim", rim); link(ro); rim.materials.append(waf)
    for p in rim.polygons: p.use_smooth = True
    sol = ro.modifiers.new("Solid", 'SOLIDIFY'); sol.thickness = 0.006
    ro.location = (0, 0, -0.004); ro.parent = cone
    subsurf(cone, 1, 1)
    return cone

def make_scoop():
    """Erdbeer-Kugel mit Streuseln. Ursprung = Kugelmittelpunkt, Radius 0.05."""
    m = principled("Strawberry", (1.0, 0.36, 0.55), 0.38, sss=0.6, sss_radius=(1.0, 0.4, 0.4), sss_scale=0.02, coat=0.25, coat_rough=0.2)
    add_bump(m, scale=35, strength=0.25, distance=0.004)
    r = 0.05
    bm = uv_sphere_bm(48, 32, r)
    for v in bm.verts:
        p = v.co.normalized()
        lump = 0.10 * noise.noise(p * 2.5 + Vector((3, 1, 2))) + 0.04 * noise.noise(p * 6)
        sk = smoothstep(-0.1, -0.45, p.z)
        rim = 0.12 * sk * (0.5 + 0.5 * math.sin(math.atan2(p.y, p.x) * 9 + 0.5))   # Laufkante
        v.co = p * r * (1 + lump + rim)
        if p.z < -0.45:
            v.co.z = -r * 0.62 + (v.co.z + r * 0.62) * 0.3
    sc = mesh_from_bm("Scoop", bm, m)
    subsurf(sc, 1, 2)
    # Streusel
    sm = bpy.data.materials.new("Sprinkles"); sm.use_nodes = True
    attr_color(sm); bsdf(sm).inputs['Roughness'].default_value = 0.3
    sb = bmesh.new()
    cols = [(1.0, 0.85, 0.1), (0.1, 0.55, 1.0), (0.2, 0.85, 0.35), (1.0, 1.0, 1.0), (0.55, 0.2, 0.9), (1.0, 0.45, 0.05)]
    rng = random.Random(7)
    col_layer = sb.verts.layers.float_color.new("col")
    for k in range(34):
        z = rng.uniform(0.05, 1.0); th = rng.uniform(0, 2 * math.pi)
        d = Vector((math.sqrt(1 - z * z) * math.cos(th), math.sqrt(1 - z * z) * math.sin(th), z))
        tmp = bmesh.new(); bmesh.ops.create_cone(tmp, cap_ends=True, segments=6, radius1=0.0022, radius2=0.0022, depth=0.011)
        q = d.to_track_quat('Z', 'Y') @ Euler((math.pi / 2, 0, rng.uniform(0, 3.14)), 'XYZ').to_quaternion()
        M = Matrix.Translation(d * r * 1.02) @ q.to_matrix().to_4x4()
        c = cols[k % len(cols)]
        mp = {}
        for v in tmp.verts:
            nv = sb.verts.new(M @ v.co); nv[col_layer] = (*c, 1); mp[v] = nv
        for f in tmp.faces:
            sb.faces.new([mp[v] for v in f.verts])
        tmp.free()
    sp = mesh_from_bm("Sprinkles", sb, sm)
    sp.parent = sc
    return sc

def make_fish():
    """Silberblauer Fisch entlang X (Kopf +X). Ursprung Mitte. Biegung per SimpleDeform (Schwanzschlag)."""
    m = principled("FishSkin", (0.55, 0.65, 0.75), 0.22, metal=0.55, coat=0.6, coat_rough=0.05)
    nt = m.node_tree; b = bsdf(m)
    tc = node(nt, 'ShaderNodeTexCoord', (-900, 0)); sp = node(nt, 'ShaderNodeSeparateXYZ', (-700, 0))
    nt.links.new(tc.outputs['Object'], sp.inputs[0])
    mr = node(nt, 'ShaderNodeMapRange', (-500, 0)); mr.inputs['From Min'].default_value = -0.015; mr.inputs['From Max'].default_value = 0.03
    nt.links.new(sp.outputs['Z'], mr.inputs['Value'])
    cr = node(nt, 'ShaderNodeValToRGB', (-300, 0)); nt.links.new(mr.outputs[0], cr.inputs[0])
    cr.color_ramp.elements[0].color = (0.85, 0.88, 0.92, 1); cr.color_ramp.elements[1].color = (0.05, 0.25, 0.55, 1)
    nt.links.new(cr.outputs['Color'], b.inputs['Base Color'])
    add_bump(m, scale=140, strength=0.25, distance=0.002, kind='voronoi')
    L = 0.2
    fin = principled("FishFin", (0.35, 0.55, 0.85), 0.3, sss=0.4, sss_scale=0.01)
    eyem = principled("FishEye", (0.01, 0.01, 0.01), 0.05, coat=1.0)
    out = bmesh.new()
    def append(src, mi):
        mp = {}
        for v in src.verts:
            mp[v] = out.verts.new(v.co)
        for fc in src.faces:
            nf = out.faces.new([mp[v] for v in fc.verts]); nf.material_index = mi; nf.smooth = True
        src.free()
    bm = uv_sphere_bm(48, 24, 1.0)
    def f(v):
        t = (v.x + 1) / 2   # 0 Schwanz .. 1 Kopf
        prof = math.sin(math.pi * min(1, 0.12 + t * 0.92)) ** 0.7
        return (v.x * L * 0.5, v.y * 0.018 * prof, v.z * 0.04 * prof + 0.004 * v.x)
    append(deform(bm, f), 0)
    tb = uv_sphere_bm(24, 16, 1.0)
    def ft(v):     # gegabelte Schwanzflosse
        t = (v.x + 1) / 2
        fork = 1 - 0.55 * math.exp(-(v.z / 0.35) ** 2) * t
        return (-L * 0.43 - t * L * 0.17 * fork, v.y * 0.0035, v.z * (0.012 + 0.04 * t))
    append(deform(tb, ft), 1)
    db = uv_sphere_bm(20, 12, 1.0)
    def fd(v):
        t = (v.x + 1) / 2
        return (v.x * L * 0.16 - 0.01, v.y * 0.003, 0.028 + (v.z + 1) * 0.5 * 0.03 * max(0.0, math.sin(math.pi * t)) ** 0.8)
    append(deform(db, fd), 1)
    for sgn in (1, -1):
        eb = uv_sphere_bm(16, 10, 0.009)
        bmesh.ops.translate(eb, verts=eb.verts, vec=(L * 0.36, sgn * 0.012, 0.012))
        append(eb, 2)
    body = mesh_from_bm("Fish", out, m)
    body.data.materials.append(fin); body.data.materials.append(eyem)
    subsurf(body, 1, 2)
    bend = body.modifiers.new("Flop", 'SIMPLE_DEFORM'); bend.deform_method = 'BEND'; bend.deform_axis = 'Z'
    bend.angle = 0.0
    return body
