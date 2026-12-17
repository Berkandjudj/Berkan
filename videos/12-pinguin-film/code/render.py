"""Finales Rendering: alle Frames in Full HD (1080x1920) als PNG-Sequenz. Fortsetzbar (Platzhalter/kein Ueberschreiben)."""
import sys, os, bpy, time
blend, outdir, a, b = sys.argv[-4:]
bpy.ops.wm.open_mainfile(filepath=blend)
sc = bpy.context.scene
os.makedirs(outdir, exist_ok=True)
sc.render.filepath = os.path.join(outdir, "f####")
sc.frame_start = int(a); sc.frame_end = int(b)
t = time.time()
bpy.ops.render.render(animation=True)
print("DONE", a, b, round(time.time() - t, 1), flush=True)
