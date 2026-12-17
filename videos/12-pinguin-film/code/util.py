"""Hilfsfunktionen: Meshes, Materialien, Parenting, schnelles Keyframing (Blender 5.x, bpy)."""
import bpy, bmesh, math
import numpy as np
from mathutils import Vector, Matrix, Euler
from bpy_extras import anim_utils

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)

def link(obj, coll=None):
    (coll or bpy.context.scene.collection).objects.link(obj)
    return obj

def empty(name, loc=(0, 0, 0), parent=None, size=0.05):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = size
    link(e)
    e.location = loc
    if parent is not None:
        e.parent = parent
    return e

def mesh_from_bm(name, bm, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    link(ob)
    if mat is not None:
        me.materials.append(mat)
    return ob

def uv_sphere_bm(u=48, v=32, r=1.0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=r)
    return bm

def deform(bm, fn):
    for vtx in bm.verts:
        vtx.co = Vector(fn(Vector(vtx.co)))
    bm.normal_update()
    return bm

def subsurf(ob, levels=1, render=2):
    m = ob.modifiers.new("Subsurf", 'SUBSURF')
    m.levels = levels; m.render_levels = render
    m.show_viewport = False
    return m

def smoothstep(e0, e1, x):
    t = min(max((x - e0) / (e1 - e0), 0.0), 1.0)
    return t * t * (3 - 2 * t)

# ---------------------------------------------------------------- Materialien
def principled(name, color=(0.8, 0.8, 0.8), rough=0.5, **kw):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    names = {"sss": "Subsurface Weight", "sss_radius": "Subsurface Radius", "sss_scale": "Subsurface Scale",
             "coat": "Coat Weight", "coat_rough": "Coat Roughness", "sheen": "Sheen Weight",
             "sheen_rough": "Sheen Roughness", "sheen_tint": "Sheen Tint", "metal": "Metallic",
             "spec": "Specular IOR Level", "ior": "IOR", "emit": "Emission Color", "emit_str": "Emission Strength",
             "trans": "Transmission Weight", "aniso": "Anisotropic"}
    for k, v in kw.items():
        inp = b.inputs[names[k]]
        if isinstance(v, (tuple, list)) and len(v) == 3 and inp.type == 'RGBA':
            v = (*v, 1)
        inp.default_value = v
    return m

def node(nt, typ, loc=(0, 0), **props):
    n = nt.nodes.new(typ)
    n.location = loc
    for k, v in props.items():
        setattr(n, k, v)
    return n

def bsdf(m):
    return m.node_tree.nodes.get("Principled BSDF")

def add_bump(m, scale=60.0, strength=0.1, detail=4.0, coord='Object', distance=0.02, kind='noise'):
    nt = m.node_tree; b = bsdf(m)
    tc = node(nt, 'ShaderNodeTexCoord', (-900, -400))
    if kind == 'noise':
        tx = node(nt, 'ShaderNodeTexNoise', (-700, -400))
        tx.inputs['Scale'].default_value = scale; tx.inputs['Detail'].default_value = detail
        out = tx.outputs['Fac']
    else:
        tx = node(nt, 'ShaderNodeTexVoronoi', (-700, -400))
        tx.inputs['Scale'].default_value = scale
        out = tx.outputs['Distance']
    nt.links.new(tc.outputs[coord], tx.inputs['Vector'])
    bp = node(nt, 'ShaderNodeBump', (-400, -400))
    bp.inputs['Strength'].default_value = strength; bp.inputs['Distance'].default_value = distance
    nt.links.new(out, bp.inputs['Height'])
    nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    return bp

def attr_color(m, attr="col"):
    nt = m.node_tree
    a = node(nt, 'ShaderNodeAttribute', (-400, 200), attribute_name=attr)
    nt.links.new(a.outputs['Color'], bsdf(m).inputs['Base Color'])
    return a

# ---------------------------------------------------------------- Parenting
def parent_keep(child, parent, bone=None):
    bpy.context.view_layer.update()
    mw = child.matrix_world.copy()
    child.parent = parent
    if bone:
        child.parent_type = 'BONE'; child.parent_bone = bone
    child.matrix_parent_inverse = Matrix.Identity(4)
    bpy.context.view_layer.update()
    child.matrix_world = mw
    bpy.context.view_layer.update()

# ---------------------------------------------------------------- Keyframes (schnell, pro Frame)
_INTERP = {'CONSTANT': 0, 'LINEAR': 1, 'BEZIER': 2}

def set_curve(idb, path, index, values, interp='LINEAR', start=0):
    """Schreibt fuer jeden Frame einen Key (berechnete Animation), ohne Bezier-Ueberschwinger."""
    try:
        idb.keyframe_insert(path, index=index, frame=start)
    except TypeError:
        idb.keyframe_insert(path, frame=start)
    ad = idb.animation_data
    cb = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
    fc = cb.fcurves.find(path, index=index if index >= 0 else 0)
    kp = fc.keyframe_points
    n = len(values)
    if len(kp) < n:
        kp.add(n - len(kp))
    co = np.empty(2 * n, dtype=np.float32)
    co[0::2] = np.arange(start, start + n); co[1::2] = values
    kp.foreach_set('co', co)
    kp.foreach_set('interpolation', [_INTERP[interp]] * n)
    fc.update()
    return fc

def set_vec(idb, path, arr, interp='LINEAR'):
    arr = np.asarray(arr)
    for i in range(arr.shape[1]):
        set_curve(idb, path, i, arr[:, i], interp)
