"""Lippensync-/AV-Sync-Messung: Kieferwinkel jeder Figur (aus der gerenderten Szene, pro Frame ausgewertet)
gegen die Lautstaerke-Huellkurve ihrer Saetze im Dialog-Stem. Kreuzkorrelation ueber +-12 Frames;
positiver Versatz = Mund laeuft dem Ton voraus.
Aufruf: python3 qc_lipsync.py FILM.blend DIALOG_STEM.wav  -> renders/qc/lipsync_report.json
"""
import sys, os, json
import numpy as np
import bpy
import soundfile as sf

FPS, N = 60, 900
LINES = {"P1": (0.15, "Pino"), "P2": (5.75, "Pino"), "P3": (13.25, "Pino"), "F1": (10.65, "Flocke")}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
blend, stem = sys.argv[-2], sys.argv[-1]

bpy.ops.wm.open_mainfile(filepath=blend)
sc = bpy.context.scene
jaw = {n: np.zeros(N) for n in ("Pino", "Flocke")}
for f in range(N):
    sc.frame_set(f)
    for n in jaw:
        jaw[n][f] = bpy.data.objects[n + "_Jaw"].rotation_euler[0]

x, sr = sf.read(stem)
x = x.mean(axis=1) if x.ndim > 1 else x
hop = sr // FPS
env = np.array([np.sqrt(np.mean(x[i * hop:(i + 1) * hop] ** 2) + 1e-12) for i in range(N)])
env_db = 20 * np.log10(env)
take = json.load(open(os.path.join(ROOT, "audio/lipsync.json")))

def xcorr(a, b, maxlag=12):
    a = (a - a.mean()) / (a.std() + 1e-9); b = (b - b.mean()) / (b.std() + 1e-9)
    out = {}
    for L in range(-maxlag, maxlag + 1):       # L > 0: a (Mund) frueher als b (Ton)
        if L >= 0:
            out[L] = float(np.mean(a[:len(a) - L] * b[L:]))
        else:
            out[L] = float(np.mean(a[-L:] * b[:len(b) + L]))
    return out

rep = {}
for name, (t0, who) in LINES.items():
    f0 = int(round(t0 * FPS)); f1 = min(N, f0 + len(take[name]) + 6)
    a = np.abs(jaw[who][f0 - 6:f1]); b = np.clip(env_db[f0 - 6:f1] + 60, 0, None)   # Huellkurve oberhalb -60 dBFS
    c = xcorr(a, b)
    best = max(c, key=c.get)
    rep[name] = dict(figur=who, frames=[f0, f1], peak_corr=round(c[best], 3), lag_frames=best,
                     lag_ms=round(1000 * best / FPS, 1), corr_at_0=round(c[0], 3))
    # Kiefer in Sprechpausen: wie oft ist der Mund offen, obwohl Stille ist?
    quiet = env_db[f0:f1] < -45
    rep[name]["open_in_silence_frames"] = int(np.sum(quiet & (np.abs(jaw[who][f0:f1]) > 0.08)))
os.makedirs(os.path.join(ROOT, "renders/qc"), exist_ok=True)
json.dump(rep, open(os.path.join(ROOT, "renders/qc/lipsync_report.json"), "w"), indent=1, ensure_ascii=False)
print(json.dumps(rep, indent=1, ensure_ascii=False))
