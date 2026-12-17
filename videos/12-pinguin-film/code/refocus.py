"""Schaerfe exakt auf die Augen legen.

Fuer jede Einstellung mit einer Figur im Fokus wird pro Frame die Entfernung von der Kamera zum
kameranaeheren Auge (Vorderflaeche des Augapfels) aus der ausgewerteten Szene (Rig, Squash, Kopfdrehung)
bestimmt und als Fokusdistanz gesetzt. S4 (Kamerafahrt) und S6 (Zweier-Einstellung) behalten ihre Fokusebene
zwischen den Figuren.

Aufruf standalone: python3 refocus.py FILM.blend   (speichert die Datei)
In film.py: refocus(scene) vor dem Speichern.
"""
import sys
import numpy as np
import bpy

SUBJECT = {"S1": "Pino", "S2": "Pino", "S3": "Pino", "S5": "Flocke"}
FSTOP = {"S5": 2.8}          # Flocke-Nahaufnahme: etwas mehr Tiefenschaerfe, damit beide Augen tragen

def refocus(sc, n_frames=900):
    from util import set_curve
    cams = {s: bpy.data.objects["Cam_" + s] for s in SUBJECT}
    eyes = {c: [bpy.data.objects[f"{c}_Eye_L"], bpy.data.objects[f"{c}_Eye_R"]] for c in set(SUBJECT.values())}
    fd = {s: np.zeros(n_frames) for s in SUBJECT}
    for f in range(n_frames):
        sc.frame_set(f)
        for s, who in SUBJECT.items():
            cam = cams[s].matrix_world.translation
            best = 1e9
            for e in eyes[who]:
                mw = e.matrix_world
                r = mw.to_scale()[0]
                best = min(best, (mw.translation - cam).length - 0.85 * r)
            fd[s][f] = best
    for s, cam in cams.items():
        set_curve(cam.data, "dof.focus_distance", 0, fd[s])
        if s in FSTOP:
            cam.data.dof.aperture_fstop = FSTOP[s]
        print(f"{s}: Fokus {fd[s].min():.3f}-{fd[s].max():.3f} m, f/{cam.data.dof.aperture_fstop}")
    return fd

if __name__ == "__main__":
    import os
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    blend = sys.argv[-1]
    bpy.ops.wm.open_mainfile(filepath=blend)
    sc = bpy.context.scene
    refocus(sc)
    sc.frame_set(0)
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    print("SAVED", blend)
