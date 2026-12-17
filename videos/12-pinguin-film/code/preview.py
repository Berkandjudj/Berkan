"""Vorschau: ausgewaehlte Frames in niedriger Aufloesung rendern (Kontrolle von Animation/Kamera)."""
import sys, os, bpy, time
blend, outdir, pct, spp, frames = sys.argv[-5:]
bpy.ops.wm.open_mainfile(filepath=blend)
sc = bpy.context.scene
sc.render.resolution_percentage = int(pct); sc.cycles.samples = int(spp)
sc.render.use_overwrite = True; sc.render.use_placeholder = False
if os.environ.get("NOMB"): sc.render.use_motion_blur = False
os.makedirs(outdir, exist_ok=True)
fl = []
for part in frames.split(','):
    if ':' in part:
        a, b, s = map(int, part.split(':')); fl += list(range(a, b, s))
    else:
        fl.append(int(part))
for f in fl:
    sc.frame_set(f)
    sc.render.filepath = os.path.join(outdir, f"p{f:04d}.png")
    t = time.time(); bpy.ops.render.render(write_still=True)
    print("F", f, round(time.time() - t, 1), flush=True)
