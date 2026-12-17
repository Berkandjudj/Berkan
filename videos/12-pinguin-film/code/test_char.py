import sys, bpy, math, time
sys.path.insert(0, '.')
from util import *
import characters as C
clear_scene()
sc = bpy.context.scene
pino = C.build_character(C.PINO)
fl = C.build_character(C.FLOCKE)
fl["arm"].location = (0.55, 0.1, 0)
bpy.ops.mesh.primitive_plane_add(size=20)
bpy.context.object.data.materials.append(principled("Snow", (0.9, 0.94, 1.0), 0.7))
sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", 'SUN')); link(sun)
sun.data.energy = 4; sun.data.angle = 0.05; sun.rotation_euler = (math.radians(50), 0, math.radians(-35))
w = bpy.data.worlds.new("W"); sc.world = w
w.node_tree.nodes["Background"].inputs[0].default_value = (0.45, 0.65, 1.0, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 1.0
cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam")); link(cam); sc.camera = cam
view = sys.argv[-1]
for R in (pino, fl):
    for e in ("eyeL","eyeR"):
        R[e]["lid_up"].rotation_euler.x = -1.0; R[e]["lid_lo"].rotation_euler.x = 1.3
    R["flipL"]["piv"].rotation_euler.y = -0.35; R["flipR"]["piv"].rotation_euler.y = 0.35
    R["beak"]["jaw"].rotation_euler.x = 0.35
if view == 'front':
    cam.location = (0.28, -2.6, 0.5); cam.data.lens = 55
elif view == 'face':
    cam.location = (0, -1.2, 0.62); cam.data.lens = 70
pino["look"].location = cam.location
fl["look"].location = cam.location
c = cam.constraints.new('TRACK_TO'); t = empty("T", (0.25 if view=='front' else 0, 0, 0.4 if view=='front' else 0.62)); c.target = t
sc.render.engine = 'CYCLES'; sc.cycles.samples = 16; sc.cycles.use_denoising = True
sc.render.resolution_x = 540; sc.render.resolution_y = 960
sc.view_settings.view_transform = 'AgX'
sc.render.filepath = f'/tmp/claude-0/s/463662960300/scratchpad/t/char_{view}.png'
t0 = time.time(); bpy.ops.render.render(write_still=True); print("T", time.time() - t0)
