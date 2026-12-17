import sys, bpy, math, time
sys.path.insert(0, '.')
from util import *
import characters as C, world as W
clear_scene()
sc = bpy.context.scene
sun = W.make_sky()
sea, seam = W.make_sea()
snow, ice, berg = W.ice_materials()
W.make_floe(snow, ice); W.make_icebergs(berg, ice); W.make_snow_mounds(snow)
pino = C.build_character(C.PINO); fl = C.build_character(C.FLOCKE)
pino["arm"].location = (-1.6, 0, 0); pino["arm"].rotation_euler.z = math.radians(90)   # schaut nach +X
fl["arm"].location = (2.05, 0.05, 0); fl["arm"].rotation_euler.z = math.radians(-90)
cone = W.make_cone(); cone.location = (-1.35, -0.12, 0.5)
scoop = W.make_scoop(); scoop.location = (-1.35, -0.12, 0.54)
fish = W.make_fish(); fish.location = (1.0, 0, 0.05)
for R in (pino, fl):
    for e in ("eyeL","eyeR"):
        R[e]["lid_up"].rotation_euler.x = -1.0; R[e]["lid_lo"].rotation_euler.x = 1.3
    R["flipL"]["piv"].rotation_euler.y = -0.4; R["flipR"]["piv"].rotation_euler.y = 0.4
cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam")); link(cam); sc.camera = cam
v = sys.argv[-1]
if v == 'a':
    cam.location = (0.4, -3.6, 0.65); tgt = (0.2, 0, 0.3); cam.data.lens = 24
else:
    cam.location = (-0.3, -1.4, 0.55); tgt = (-1.6, 0, 0.5); cam.data.lens = 45
t = empty("T", tgt); c = cam.constraints.new('TRACK_TO'); c.target = t
pino["look"].location = cam.location; fl["look"].location = cam.location
cam.data.dof.use_dof = True; cam.data.dof.focus_object = pino["arm"]; cam.data.dof.aperture_fstop = 2.8
cam.data.clip_end = 1000
sc.render.engine = 'CYCLES'; sc.cycles.samples = int(sys.argv[-2]); sc.cycles.use_denoising = True
sc.cycles.max_bounces = 6; sc.cycles.diffuse_bounces = 2; sc.cycles.glossy_bounces = 3; sc.cycles.transmission_bounces = 4
sc.cycles.caustics_reflective = False; sc.cycles.caustics_refractive = False
sc.render.resolution_x = 1080; sc.render.resolution_y = 1920; sc.render.resolution_percentage = int(sys.argv[-3])
sc.view_settings.view_transform = 'AgX'
print("LOOKS", [i.identifier for i in sc.view_settings.bl_rna.properties['look'].enum_items])
import os
sc.view_settings.look = os.environ.get('LOOK','AgX - Punchy')
print('CM', sc.view_settings.view_transform, sc.view_settings.look)
print("VT", [i.identifier for i in sc.view_settings.bl_rna.properties['view_transform'].enum_items])
import os
mode = os.environ.get('MODE','')
if 'nosss' in mode:
    for m in bpy.data.materials:
        if m.node_tree and m.name in ('Snow','Ice'):
            for n in m.node_tree.nodes:
                if n.type=='BSDF_PRINCIPLED': n.inputs['Subsurface Weight'].default_value = 0
if 'fastgi' in mode:
    sc.cycles.use_fast_gi = True; sc.world.light_settings.ao_factor = 1.0; sc.world.light_settings.distance = 2.0
if 'b2' in mode:
    sc.cycles.max_bounces = 3; sc.cycles.diffuse_bounces = 1; sc.cycles.glossy_bounces = 2
sc.cycles.adaptive_threshold = 0.05
sc.render.filepath = f'/tmp/claude-0/s/463662960300/scratchpad/t/env_{v}.png'
sc.render.use_persistent_data = True
for k in range(int(os.environ.get('NF','1'))):
    pino['arm'].location.x += 0.01
    t0 = time.time(); bpy.ops.render.render(write_still=True); print("T", time.time() - t0, flush=True)
