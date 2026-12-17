"""Baut den kompletten Film als .blend: Szene, Figuren, Requisiten, Kameras und die pro Frame berechnete Animation.
Aufruf: python3 film.py OUT.blend"""
import sys, os, json, math, random
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Vector, Matrix, Euler, Quaternion
from util import *
import characters as C, world as W

FPS = 60; N = 900
T = np.arange(N) / FPS
HERE = os.path.dirname(os.path.abspath(__file__))
AUDIO = json.load(open(os.path.join(HERE, "../audio/lipsync.json")))
LINES = {"P1": 0.15, "P2": 5.75, "F1": 10.65, "P3": 13.25}           # Startzeit der Saetze (s)
SHOTS = [("S1", 0.0), ("S2", 2.30), ("S3", 5.55), ("S4", 7.35), ("S5", 10.40), ("S6", 12.40)]
PI = math.pi

# ============================================================ Kurven-Werkzeuge
def ease(u, kind):
    u = np.clip(u, 0, 1)
    if kind == 'lin': return u
    if kind == 'i': return u ** 3
    if kind == 'o': return 1 - (1 - u) ** 3
    if kind == 'i2': return u ** 2
    if kind == 'o2': return 1 - (1 - u) ** 2
    if kind == 'step': return (u >= 1).astype(float)
    if kind == 'ob':
        c1 = 1.9; c3 = c1 + 1
        return 1 + c3 * (u - 1) ** 3 + c1 * (u - 1) ** 2
    return u * u * u * (u * (u * 6 - 15) + 10)       # 'io' smootherstep

def track(keys, t=T):
    """keys: [(zeit, wert[, ease])] - ease gilt fuer das Segment, das in diesem Key endet."""
    keys = [(k[0], k[1], k[2] if len(k) > 2 else 'io') for k in keys]
    out = np.full_like(t, keys[0][1], dtype=float)
    for (t0, v0, _), (t1, v1, e) in zip(keys[:-1], keys[1:]):
        m = (t >= t0) & (t <= t1)
        if t1 > t0:
            out[m] = v0 + (v1 - v0) * ease((t[m] - t0) / (t1 - t0), e)
    out[t > keys[-1][0]] = keys[-1][1]
    return out

def spring(x, freq=4.0, zeta=0.5, sub=8):
    """Feder-Daempfer 2. Ordnung: erzeugt Follow-Through, Overshoot und Overlapping Action."""
    x = np.asarray(x, float); y = np.empty_like(x)
    w = 2 * PI * freq; dt = 1 / FPS / sub
    p, v = x[0], 0.0
    for i in range(len(x)):
        tgt = x[i]
        for _ in range(sub):
            a = w * w * (tgt - p) - 2 * zeta * w * v
            v += a * dt; p += v * dt
        y[i] = p
    return y

def hop(t0, t1, h, t=T):
    u = (t - t0) / (t1 - t0)
    return np.where((u >= 0) & (u <= 1), 4 * h * u * (1 - u), 0.0)

def pulse(tc, width, t=T):
    return np.exp(-((t - tc) / width) ** 2)

def wob(seed, freq, t=T):
    rng = np.random.default_rng(seed)
    out = np.zeros_like(t)
    for k in range(4):
        f = freq * (1.3 ** k) * rng.uniform(0.8, 1.2)
        out += np.sin(2 * PI * f * t + rng.uniform(0, 2 * PI)) / (1.6 ** k)
    return out / 1.9

def blink(times, dur=0.13, t=T):
    """Lidoeffnung-Multiplikator: schnelles Schliessen, etwas langsameres Oeffnen."""
    m = np.ones_like(t)
    for tb in times:
        u = (t - tb) / dur
        c = np.where(u < 0.35, u / 0.35, 1 - (u - 0.35) / 0.65)
        m = np.minimum(m, np.where((u >= 0) & (u <= 1), 1 - np.clip(c, 0, 1), 1))
    return m

def lipsync(lines, t=T):
    """Visem-Kurven aus der Audioanalyse auf die Zeitachse legen (1 Frame Vorlauf)."""
    op = np.zeros_like(t); wd = np.zeros_like(t); rd = np.zeros_like(t)
    for name in lines:
        v = AUDIO[name]; f0 = int(round(LINES[name] * FPS)) - 1
        for i, s in enumerate(v):
            f = f0 + i
            if 0 <= f < N:
                op[f] = s["open"]; wd[f] = s["wide"]; rd[f] = s["round"]
    return spring(op, 9.0, 0.75), spring(wd, 6, 0.9), spring(rd, 6, 0.9)

# ============================================================ Szene
def build():
    clear_scene()
    sc = bpy.context.scene
    sc.render.fps = FPS; sc.frame_start = 0; sc.frame_end = N - 1
    sun = W.make_sky((36, 28))
    sea, seam = W.make_sea()
    snow, ice, berg = W.ice_materials()
    floe = W.make_floe(snow, ice); W.make_icebergs(berg, ice); W.make_snow_mounds(snow)
    pino = C.build_character(C.PINO); fl = C.build_character(C.FLOCKE)
    props = dict(cone=W.make_cone(), scoop=W.make_scoop(), fishA=W.make_fish(), fishB=W.make_fish())
    props["cone"].scale = (1.3, 1.3, 1.3); props["scoop"].scale = (1.3, 1.3, 1.3)
    for f in ("fishA", "fishB"):
        props[f].scale = (1.15, 1.15, 1.15)
    top = empty("ConeTop", (0, 0, 0.03), props["cone"], 0.02)
    props["conetop"] = top
    return sc, sun, sea, seam, pino, fl, props

# ============================================================ Posen und Kanaele
HOLD_R = dict(fwd=1.25, out=-0.55, tw=0.25)

def pino_channels():
    c = {}
    t = T
    # --- Wurzel / Position
    x = track([(0, -1.75), (7.62, -1.75), (7.70, -1.73, 'io'), (8.04, -1.28, 'lin')])
    # Rutschen: abbremsend, mit drei Fuss-Kicks (kleine Schubspitzen)
    xs = -1.28; xe = 0.98; t0, t1 = 8.04, 10.15
    u = np.clip((t - t0) / (t1 - t0), 0, 1)
    base = 1 - (1 - u) ** 2.2
    kicks = sum(0.035 * (1 / (1 + np.exp(-(t - tk) / 0.04))) for tk in (8.3, 8.75, 9.2)) - 0.105 * u
    slide = xs + (xe - xs) * base + kicks * (u < 1) * (u > 0)
    x = np.where(t >= t0, slide, x)
    x = np.where(t >= t1, xe, x)
    x += track([(0, 0), (13.78, 0), (13.98, 0.40, 'io')])          # Hopser nach vorn zum Fisch
    c["x"] = x
    c["y"] = np.zeros(N)
    c["yaw"] = np.full(N, PI / 2)
    pel = track([(0, 0), (7.70, 0), (7.80, 0.35, 'i2'), (8.03, 1.50, 'o2'), (10.15, 1.50), (10.22, 1.56, 'o'),
                 (10.40, 1.50), (12.45, 1.50), (12.92, 0.0, 'io')])
    c["pelvis"] = pel
    z = hop(-0.16, 0.12, 0.075) + hop(0.36, 0.62, 0.085) + hop(7.72, 8.04, 0.16) + hop(13.80, 13.98, 0.10) \
        + hop(14.52, 14.72, 0.05)
    z += 0.262 * np.sin(np.clip(pel, 0, PI / 2))
    # Wippen beim Tanz (S2)
    z += 0.012 * np.abs(np.sin(2 * PI * 2.5 * (t - 2.3))) * ((t > 2.35) & (t < 3.3))
    c["z"] = z
    # --- Rumpf
    sq = track([(0, 1.07), (0.12, 0.86, 'i'), (0.24, 1.02, 'o'), (0.32, 0.92), (0.38, 1.10, 'o'), (0.60, 1.04),
                (0.64, 0.88, 'i'), (0.80, 1.0, 'o'), (3.30, 1.0), (3.90, 0.95), (4.30, 0.95), (4.48, 1.08), (4.62, 0.96),
                (4.80, 1.0), (5.55, 1.0), (5.68, 1.13, 'o'), (5.95, 0.97), (6.2, 1.0), (7.35, 1.0), (7.66, 0.82, 'io'),
                (7.75, 1.16, 'o'), (8.03, 1.10), (8.07, 0.86, 'i'), (8.25, 1.02, 'o'), (10.12, 1.0), (10.18, 0.92),
                (10.35, 1.0, 'o'), (12.45, 1.0), (12.75, 1.05), (12.95, 0.98), (13.1, 0.94), (13.2, 0.94), (13.32, 1.12, 'o'),
                (13.6, 1.0), (13.76, 0.88), (13.82, 1.1, 'o'), (13.98, 1.04), (14.02, 0.88, 'i'), (14.18, 1.0, 'o'),
                (14.50, 0.94), (14.55, 1.06, 'o'), (14.72, 1.0), (14.76, 0.92, 'i'), (14.9, 1.0, 'o')])
    breath = 1 + 0.012 * np.sin(2 * PI * 0.45 * t)
    c["squash"] = spring(sq, 6.0, 0.45) * breath
    bp = track([(0, 0.05), (0.8, 0.02), (1.3, 0.10), (2.0, 0.05), (2.3, 0.0), (3.3, 0.0), (3.9, -0.20, 'io'), (4.30, -0.20),
                (4.50, 0.42, 'i'), (4.62, 0.36, 'o'), (5.10, 0.12), (5.55, 0.08), (5.70, -0.12, 'o'), (6.3, 0.05), (7.0, 0.12),
                (7.35, 0.12), (7.64, 0.30), (7.75, 0.05), (10.15, 0.0), (12.45, 0.0), (12.95, 0.0), (13.1, 0.12),
                (13.25, 0.12), (13.35, -0.12, 'o'), (13.7, 0.0), (14.1, 0.1), (14.4, -0.05), (15.0, -0.03)])
    c["body_pitch"] = spring(bp, 7.0, 0.5)
    roll = 0.10 * np.sin(2 * PI * 1.25 * (t - 2.3)) * track([(2.3, 0), (2.45, 1), (3.15, 1), (3.35, 0)])
    roll += track([(0, 0), (0.8, 0), (1.3, 0.10), (1.8, -0.06), (2.3, 0.0)])
    roll += 0.05 * np.sin(2 * PI * 8 * t) * track([(5.85, 0), (5.9, 1), (6.5, 1), (6.7, 0)])   # Zittern vor Schreck
    roll += track([(14.15, 0), (14.35, 0.12), (14.7, -0.06), (15.0, 0.04)])
    c["body_roll"] = spring(roll, 5.0, 0.55)
    c["body_yaw"] = spring(track([(0, 0), (2.3, 0), (3.3, 0)]) + 0.08 * np.sin(2 * PI * 1.25 * (t - 2.4)) *
                           ((t > 2.3) & (t < 3.3)), 5, 0.6)
    # --- Kopf
    hp = track([(0, -0.05), (0.8, -0.02), (1.2, 0.22), (2.0, 0.18), (2.3, 0.15), (3.3, 0.1), (3.9, -0.22), (4.3, -0.22),
                (4.50, 0.28, 'i'), (4.9, 0.15), (5.2, 0.28), (5.55, 0.25), (5.65, 0.05, 'o'), (6.2, 0.15), (7.0, 0.22),
                (7.35, 0.2), (7.7, 0.0), (8.0, -0.85), (9.6, -0.85), (10.15, -0.95), (10.3, -1.25, 'o'), (12.45, -1.2),
                (12.9, 0.05), (13.05, 0.32), (13.2, 0.2), (13.3, -0.05, 'o'), (13.9, 0.05), (14.15, 0.25), (14.6, 0.15)])
    c["head_pitch"] = spring(hp, 5.5, 0.5)
    hy = track([(0, 0.0), (0.8, 0.0), (1.2, -0.25), (2.0, -0.20), (2.3, -0.1), (5.55, -0.05), (5.65, 0.0), (7.35, 0.0)])
    c["head_yaw"] = spring(hy, 5, 0.55)
    hr = track([(0, 0.0), (0.8, 0.0), (1.3, -0.18), (2.0, -0.12), (2.3, 0)]) - 0.1 * np.sin(2 * PI * 1.25 * (t - 2.35)) * \
        ((t > 2.3) & (t < 3.3)) + track([(10.15, 0), (10.6, 0.12), (12.4, 0.12), (12.6, 0), (14.1, 0), (14.4, -0.22), (15, -0.18)])
    c["head_roll"] = spring(hr, 5, 0.55)
    # --- Fluegel (Flipper): fwd = nach vorne heben, out = abspreizen, tw = drehen
    rf = track([(0, 1.25), (0.8, 1.25), (1.3, 1.05), (2.0, 1.05), (2.3, 1.25), (3.3, 1.25), (3.7, 1.55), (4.3, 1.55),
                (4.5, 1.25, 'i'), (5.55, 1.25), (5.75, 2.05, 'o'), (6.8, 2.05), (7.1, 1.4), (7.35, 1.4), (7.65, 0.6),
                (7.8, -0.9, 'o'), (9.55, -0.9), (9.85, 2.75, 'io'), (10.15, 2.8), (10.45, 0.45), (12.45, 0.45), (12.95, 1.2),
                (13.1, 0.6), (13.3, 1.1), (15, 1.1)])
    ro = track([(0, -0.55), (0.8, -0.55), (1.3, -0.75), (2.0, -0.7), (2.3, -0.55), (3.7, -0.45), (4.5, -0.55),
                (5.55, -0.55), (5.75, -0.55), (7.35, -0.4), (7.8, 0.25), (9.55, 0.25), (9.85, -0.25), (12.45, -0.25),
                (12.95, -0.3), (13.1, 0.1), (13.3, -0.45), (14.2, -0.45), (14.4, -0.7), (15, -0.7)])
    c["rf_fwd"] = spring(rf, 4.5, 0.45); c["rf_out"] = spring(ro, 4.5, 0.5)
    c["rf_tw"] = spring(track([(0, 0.25), (7.35, 0.25), (7.8, 0.0), (12.95, 0.0), (13.3, 0.25)]), 4, 0.6)
    lf = track([(0, 0.25), (0.8, 0.25), (1.3, 0.55), (2.0, 0.5), (2.3, 0.2), (3.3, 0.2), (3.9, 0.45), (4.3, 0.45),
                (4.5, -0.25, 'i'), (5.0, 0.1), (5.55, 0.1), (5.75, 2.1, 'o'), (6.8, 2.1), (7.1, 0.6), (7.35, 0.6), (7.65, 0.4),
                (7.8, -0.9, 'o'), (9.55, -0.9), (9.85, 2.75, 'io'), (10.15, 2.75), (10.45, 0.45), (12.45, 0.45), (12.95, 0.3), (13.1, 0.05), (13.3, 0.7, 'o'),
                (13.85, 0.6), (14.05, 1.30, 'o'), (14.12, 1.30), (14.4, 1.05), (15, 1.0)])
    lo = track([(0, 0.25), (0.8, 0.25), (1.3, 0.55), (2.0, 0.5), (2.3, 0.35), (3.3, 0.6, 'o'), (3.9, 0.7), (4.5, 0.4),
                (5.55, 0.3), (5.75, -0.45, 'o'), (6.8, -0.45), (7.1, 0.3), (7.8, 0.25), (9.55, 0.25), (9.85, 0.25),
                (12.45, 0.25), (12.95, 0.15), (13.1, 0.05), (13.3, 0.9, 'o'), (13.85, 0.7), (14.05, -0.15),
                (14.12, -0.15), (14.4, -0.62), (15, -0.66)])
    wave = 0.35 * np.sin(2 * PI * 2.5 * (t - 2.3)) * ((t > 2.3) & (t < 3.3))
    flap = 0.25 * np.sin(2 * PI * 6 * t) * track([(7.8, 0), (8.0, 1), (9.4, 1), (9.55, 0)])
    c["lf_fwd"] = spring(lf, 4.5, 0.45); c["lf_out"] = spring(lo + wave + flap, 4.5, 0.45)
    c["rf_out"] = c["rf_out"] + spring(flap, 4.5, 0.45) * -1
    c["lf_tw"] = np.zeros(N)
    # --- Fuesse: Tippeln im Tanz, Kicks beim Rutschen
    step = np.sin(2 * PI * 2.5 * (t - 2.3)) * ((t > 2.35) & (t < 3.25))
    c["footL_lift"] = 0.03 * np.clip(step, 0, 1); c["footR_lift"] = 0.03 * np.clip(-step, 0, 1)
    kick = sum(pulse(tk, 0.07) for tk in (8.28, 8.73, 9.18))
    slide_on = (pel > 0.8).astype(float)
    c["footL_rot"] = -0.9 * kick * slide_on + 0.25 * np.sin(2 * PI * 3 * t) * slide_on * (1 - kick) - 0.35 * slide_on
    c["footR_rot"] = -0.9 * kick * slide_on - 0.25 * np.sin(2 * PI * 3 * t) * slide_on * (1 - kick) - 0.35 * slide_on
    # --- Gesicht
    lid = track([(0, 1.15), (0.8, 1.15), (1.3, 0.85), (2.3, 0.9), (2.4, 1.0), (3.55, 1.0), (3.72, 0.0, 'i'), (5.12, 0.0),
                 (5.24, 0.85, 'o'), (5.45, 0.95), (5.55, 1.28), (6.9, 1.2), (7.1, 0.72), (7.8, 0.85), (8.1, 1.05),
                 (10.1, 1.1), (10.2, 1.3, 'o'), (10.6, 1.12), (12.45, 1.1), (12.95, 0.95), (13.05, 0.55), (13.2, 0.55),
                 (13.3, 1.35, 'o'), (14.05, 1.3), (14.25, 0.0, 'io'), (15, 0.0)])
    c["lid"] = lid * blink([1.02, 2.95, 9.05, 11.25, 12.6, 13.62])
    sqz = track([(0, 0.35), (0.8, 0.3), (1.3, 0.7), (2.0, 0.65), (2.4, 0.2), (3.55, 0.2), (3.72, 0.8), (5.12, 0.8),
                 (5.3, 0.0), (7.0, 0.0), (7.1, 0.35), (7.8, 0.15), (10.1, 0.0), (12.9, 0.0), (13.05, 0.3), (13.25, 0.0),
                 (13.4, 0.45), (14.1, 0.45), (14.25, 0.9), (15, 0.9)])
    c["squint"] = spring(sqz, 6, 0.7)
    c["pupil"] = spring(track([(0, 0.26), (0.8, 0.24), (2.3, 0.21), (5.2, 0.21), (5.45, 0.13, 'o'), (6.8, 0.13), (7.1, 0.18),
                               (10.1, 0.2), (10.25, 0.14, 'o'), (10.8, 0.2), (13.2, 0.18), (13.32, 0.31, 'o'), (14.2, 0.3)]), 5, 0.7)
    c["eye_scale"] = spring(track([(0, 1.08), (0.8, 1.04), (2.3, 1.0), (5.5, 1.0), (5.6, 1.14, 'o'), (6.9, 1.08), (7.1, 1.0),
                                   (10.15, 1.0), (10.25, 1.1, 'o'), (10.8, 1.02), (13.2, 1.0), (13.32, 1.18, 'o'), (14.05, 1.12),
                                   (14.25, 1.0)]), 6, 0.45)
    # Augenbrauen: raise (+ hoch), ang (+ innen hoch = besorgt)
    br = track([(0, 0.010), (0.8, 0.008), (1.3, 0.004), (2.3, 0.004), (3.6, 0.012), (4.5, 0.008), (5.12, 0.004), (5.3, -0.004),
                (5.5, -0.003), (5.6, 0.018, 'o'), (6.9, 0.015), (7.1, -0.008), (7.8, -0.006), (10.1, 0.0), (10.2, 0.015),
                (12.45, 0.008), (13.0, 0.004), (13.2, 0.0), (13.3, 0.02, 'o'), (14.2, 0.012)])
    ang = track([(0, 0.15), (2.3, 0.1), (5.12, 0.1), (5.3, -0.25), (5.5, -0.25), (5.6, 0.35, 'o'), (6.9, 0.35),
                 (7.1, -0.45), (9.8, -0.4), (10.15, 0.2), (12.45, 0.25), (12.95, 0.45), (13.2, 0.45), (13.3, 0.15),
                 (14.2, 0.2)])
    c["brow_raise"] = spring(br, 6, 0.6); c["brow_ang"] = spring(ang, 6, 0.6)
    op, wd, rd = lipsync(["P1", "P2", "P3"])
    jaw = 0.55 * op
    jaw += 0.95 * track([(3.70, 0), (3.98, 1, 'o'), (4.50, 1), (4.535, 0.0, 'i')])          # weit auf ... Schnapp!
    jaw += track([(4.6, 0), (4.68, 0.22), (4.78, 0), (4.88, 0.18), (4.98, 0), (5.08, 0.12), (5.16, 0)])   # ins Leere kauen
    jaw += 0.3 * track([(10.15, 0), (10.25, 1.0, 'o'), (10.6, 0.0)])
    jaw += 0.25 * track([(14.2, 0), (14.32, 1), (14.45, 0)])
    c["jaw"] = jaw; c["beak_wide"] = 1 + 0.12 * wd - 0.08 * rd
    return c

def flocke_channels():
    c = {}; t = T
    c["x"] = track([(0, 2.12), (14.25, 2.12), (14.45, 2.06)]); c["y"] = np.full(N, 0.04)
    c["yaw"] = np.full(N, -PI / 2) + track([(0, 0.6), (9.4, 0.6), (9.65, 0.0), (12.5, 0.0), (12.95, 0.5), (15, 0.5)]) + 0.04 * wob(3, 0.2)
    c["pelvis"] = np.zeros(N)
    c["z"] = hop(13.02, 13.18, 0.04) + hop(14.12, 14.26, 0.03)
    sq = track([(0, 1.0), (9.85, 1.0), (9.95, 1.1, 'o'), (10.2, 1.0), (12.95, 1.0), (13.0, 0.9), (13.04, 1.1, 'o'),
                (13.18, 1.04), (13.22, 0.9, 'i'), (13.4, 1.0, 'o'), (14.1, 1.0), (14.14, 0.92), (14.28, 1.0, 'o')])
    c["squash"] = spring(sq, 6, 0.45) * (1 + 0.018 * np.sin(2 * PI * 0.6 * t + 1))
    c["body_pitch"] = spring(track([(0, 0.0), (9.75, 0.0), (9.95, 0.22), (10.3, 0.1), (12.9, 0.05), (13.0, -0.12),
                                    (13.18, 0.12, 'o'), (14.2, 0.05), (14.5, 0.48, 'io'), (15, 0.5)]), 6, 0.5)
    sway = 0.07 * np.sin(2 * PI * 0.9 * (t - 10.5)) * track([(10.5, 0), (10.7, 1), (12.3, 1), (12.6, 0)])
    c["body_roll"] = spring(sway + 0.03 * wob(5, 0.25), 5, 0.6)
    c["body_yaw"] = np.zeros(N)
    c["head_pitch"] = spring(track([(0, -0.15), (3.0, -0.25), (5.0, -0.1), (9.6, -0.1), (9.85, 0.55, 'o'), (10.2, 0.45),
                                    (10.4, 0.12), (12.4, 0.1), (12.9, -0.15), (13.2, -0.05), (14.2, -0.05), (14.5, 0.45),
                                    (15, 0.5)]), 5, 0.5)
    c["head_yaw"] = spring(track([(0, 0.3), (2.0, 0.5), (4.5, -0.2), (7.0, 0.35), (9.4, 0.3), (9.7, 0.0)]), 3, 0.7)
    c["head_roll"] = spring(track([(0, 0), (10.6, 0), (10.85, 0.24, 'o'), (11.4, 0.2), (11.7, -0.1), (12.3, -0.12),
                                   (12.6, 0.0), (14.5, 0.0), (14.7, 0.15)]), 5, 0.5)
    # linker Flipper (zur Kamera) haelt den Fisch: hinter dem Ruecken -> Praesentieren
    c["lf_fwd"] = spring(track([(0, -0.95), (12.95, -0.95), (13.0, -1.1), (13.16, 1.65, 'o'), (14.05, 1.6),
                                (14.2, 0.3), (15, 0.25)]), 5, 0.42)
    c["lf_out"] = spring(track([(0, -0.25), (12.95, -0.25), (13.16, 0.05), (14.05, 0.1), (14.2, 0.35), (15, 0.35)]), 5, 0.5)
    c["lf_tw"] = np.zeros(N)
    c["rf_fwd"] = spring(track([(0, 0.15), (9.8, 0.15), (10.3, -0.85), (12.95, -0.85), (13.16, 0.6, 'o'), (14.1, 0.5),
                                (14.5, 0.9), (15, 0.9)]), 5, 0.45)
    c["rf_out"] = spring(track([(0, 0.25), (9.8, 0.25), (10.3, -0.2), (12.95, -0.2), (13.16, 0.9, 'o'), (14.1, 0.7),
                                (14.5, 0.2), (15, 0.2)]), 5, 0.45)
    c["rf_tw"] = np.zeros(N)
    c["lf_tw"] = np.zeros(N)
    c["footL_lift"] = np.zeros(N); c["footR_lift"] = np.zeros(N)
    c["footL_rot"] = np.zeros(N); c["footR_rot"] = np.zeros(N)
    lid = track([(0, 1.0), (9.8, 1.0), (9.9, 1.3, 'o'), (10.4, 1.15), (12.9, 1.1), (13.1, 1.0), (14.35, 1.0), (14.5, 0.0), (15, 0.0)])
    c["lid"] = lid * blink([1.4, 3.1, 5.2, 6.9, 8.7, 11.95, 13.55], dur=0.15)
    c["squint"] = spring(track([(0, 0.15), (9.8, 0.15), (9.9, 0.0), (11.9, 0.0), (12.2, 0.25), (13.0, 0.25), (13.2, 0.55),
                                (14.3, 0.5), (14.5, 0.9), (15, 0.9)]), 6, 0.7)
    c["pupil"] = spring(track([(0, 0.26), (9.85, 0.26), (9.95, 0.2), (10.5, 0.3), (12.9, 0.3), (13.2, 0.27)]), 5, 0.7)
    c["eye_scale"] = spring(track([(0, 1.0), (9.85, 1.0), (9.95, 1.12, 'o'), (10.5, 1.05), (12.9, 1.05), (13.2, 1.0)]), 6, 0.45)
    op, wd, rd = lipsync(["F1"])
    c["jaw"] = 0.6 * op + 0.3 * track([(9.88, 0), (9.95, 1.0, 'o'), (10.25, 0)]) + 0.35 * track([(13.0, 0), (13.12, 1), (13.6, 0.4), (13.9, 0)]) \
        + 0.45 * np.clip(np.sin(2 * PI * 3.0 * (t - 14.55)), 0, 1) * (t > 14.55)
    c["beak_wide"] = 1 + 0.12 * wd - 0.08 * rd
    return c

# ============================================================ Anwenden auf das Rig
def apply_channels(R, c, scoop_fn=None):
    P = R["P"]; arm = R["arm"]
    set_curve(arm, "location", 0, c["x"]); set_curve(arm, "location", 1, c["y"]); set_curve(arm, "location", 2, c["z"])
    set_curve(arm, "rotation_euler", 2, c["yaw"])
    pb = lambda n: f'pose.bones["{n}"]'
    set_curve(arm, pb("pelvis") + ".rotation_euler", 0, c["pelvis"])
    s = c["squash"]
    set_curve(arm, pb("body") + ".scale", 1, s)
    set_curve(arm, pb("body") + ".scale", 0, 1 / np.sqrt(s)); set_curve(arm, pb("body") + ".scale", 2, 1 / np.sqrt(s))
    set_curve(arm, pb("body") + ".rotation_euler", 0, c["body_pitch"])
    set_curve(arm, pb("body") + ".rotation_euler", 1, c["body_yaw"])
    set_curve(arm, pb("body") + ".rotation_euler", 2, c["body_roll"])
    set_curve(arm, pb("head") + ".rotation_euler", 0, c["head_pitch"])
    set_curve(arm, pb("head") + ".rotation_euler", 1, c["head_yaw"])
    set_curve(arm, pb("head") + ".rotation_euler", 2, c["head_roll"])
    for side, key in ((1, "l"), (-1, "r")):
        rot = R["flipL" if side > 0 else "flipR"]["piv"]
        set_curve(rot, "rotation_euler", 0, -c[key + "f_fwd"])
        set_curve(rot, "rotation_euler", 1, -side * c[key + "f_out"])
        set_curve(rot, "rotation_euler", 2, side * c[key + "f_tw"])
        ft = R["footL" if side > 0 else "footR"]
        set_curve(ft, "location", 2, c["footL_lift" if side > 0 else "footR_lift"])
        set_curve(ft, "rotation_euler", 0, c["footL_rot" if side > 0 else "footR_rot"])
    # Augen und Lider
    lid = c["lid"]; sq = c["squint"]
    up = 0.95 + (-1.25 - 0.95) * lid
    lo = 1.45 + (0.25 - 1.45) * sq
    lo = np.minimum(lo, 0.85 + 1.5 * lid)
    for e in ("eyeL", "eyeR"):
        E = R[e]
        set_curve(E["lid_up"], "rotation_euler", 0, up); set_curve(E["lid_lo"], "rotation_euler", 0, lo)
        for i in range(3):
            set_curve(E["sock"], "scale", i, c["eye_scale"])
    nt = R["mats"]["eye"].node_tree
    set_curve(nt, 'nodes["pupil"].outputs[0].default_value', 0, c["pupil"])
    set_curve(R["beak"]["jaw"], "rotation_euler", 0, c["jaw"])
    set_curve(R["beak"]["piv"], "scale", 0, c["beak_wide"])
    if "browL" in R:
        for side, k in ((1, "browL"), (-1, "browR")):
            set_curve(R[k], "location", 2, c["brow_raise"])
            set_curve(R[k], "rotation_euler", 1, -side * c["brow_ang"])

def look_targets(name, pc, scoop, cams):
    pino_x = pc["x"]; sp = np.sin(np.clip(pc["pelvis"], 0, PI / 2))
    """Blickziele (Weltkoordinaten) pro Frame mit Sakkaden (kurze Spruenge)."""
    t = T
    out = np.zeros((N, 3))
    for i, ti in enumerate(t):
        if name == "Pino":
            px = pino_x[i]
            if ti < 0.8: p = cams[i]
            elif ti < 3.6: p = scoop[i] + np.array([0, 0, 0.02])
            elif ti < 5.15: p = scoop[i]
            elif ti < 5.55: p = np.array([px + 0.25, -0.05, 0.45])       # leere Tuete
            elif ti < 10.15: p = scoop[i]
            elif ti < 12.45: p = np.array([2.12, 0.04, 0.30])           # Flockes Gesicht
            elif ti < 13.05: p = scoop[i]
            elif ti < 13.25: p = np.array([2.12, 0.04, 0.30])
            else: p = np.array([1.86, 0.0, 0.30])                        # Fisch
        else:
            if ti < 9.6:
                ang = 2.4 + 0.5 * math.sin(ti * 0.7) + (0.4 if (ti % 3.0) > 1.6 else -0.2)
                p = np.array([2.12 + 3 * math.cos(ang), 3 * math.sin(ang), 0.6 + 0.3 * math.sin(ti)])
            elif ti < 10.25: p = scoop[i]
            elif ti < 14.3: p = np.array([pino_x[i] + 0.72 * sp[i], 0.0, 0.30 + 0.36 * (1 - sp[i])])
            else: p = scoop[i]
        out[i] = p
    return out

# ============================================================ Physik der Eiskugel
def scoop_physics(conetop_pos, release_f, stop_x):
    g = 9.81
    pos = np.zeros((N, 3)); rot = np.zeros((N, 3)); sqz = np.ones(N)
    r = 0.065
    pos[:release_f + 1] = conetop_pos[:release_f + 1]
    v = (conetop_pos[release_f] - conetop_pos[release_f - 2]) / (2 / FPS)
    v[2] += 0.4                                     # loest sich leicht nach oben ab
    p = conetop_pos[release_f].copy()
    landed = False; vx_slide = None; t_land = None
    dt = 1 / FPS / 10
    ang = np.zeros(3); w = np.array([0.0, 6.0, 0.0])
    for f in range(release_f + 1, N):
        for _ in range(10):
            if not landed:
                v[2] -= g * dt; p += v * dt; ang += w * dt
                if p[2] <= r * 0.92:
                    p[2] = r * 0.92; landed = True; t_land = f
                    # Aufprall: Bremsen auf berechnete Rutschgeschwindigkeit
                    d = stop_x - p[0]; Tslide = 9.80 - f / FPS
                    vx_slide = 2 * d / Tslide; mu_g = vx_slide / Tslide
                    v = np.array([vx_slide, 0.0, 0.0]); bounce_v = 0.55
            else:
                if bounce_v > 0.05 or p[2] > r * 0.92 + 1e-4:
                    bounce_v -= g * dt; p[2] += bounce_v * dt
                    if p[2] <= r * 0.92:
                        p[2] = r * 0.92; bounce_v = -bounce_v * 0.3 if abs(bounce_v) > 0.3 else 0.0
                v[0] = max(0.0, v[0] - mu_g * dt); p[0] += v[0] * dt; p[1] *= (1 - 0.6 * dt)
                ang[1] += v[0] / r * 0.55 * dt          # teils rollen, teils rutschen
        pos[f] = p; rot[f] = ang
        if t_land is not None:
            k = (f - t_land) / FPS
            sqz[f] = 1 - 0.28 * math.exp(-k * 14) * math.cos(k * 40)
    return pos, rot, sqz, t_land

# ============================================================ Kameras
def look_rot(cam, tgt, roll=0.0):
    d = Vector(tgt) - Vector(cam)
    q = d.to_track_quat('-Z', 'Y')
    if roll:
        q = q @ Quaternion((0, 0, 1), roll)
    return q

def make_cameras(sc, pino_c, scoop_pos):
    t = T
    cams = {}
    def cam_obj(name, lens, fstop):
        cd = bpy.data.cameras.new(name); cd.lens = lens; cd.clip_start = 0.02; cd.clip_end = 1500
        cd.dof.use_dof = True; cd.dof.aperture_fstop = fstop; cd.sensor_fit = 'VERTICAL'; cd.sensor_height = 36
        o = bpy.data.objects.new(name, cd); link(o); return o
    px = pino_c["x"]
    shake = lambda s, a: np.stack([wob(s, 0.6) * a, wob(s + 1, 0.5) * a, wob(s + 2, 0.4) * a * 0.5], 1)
    spec = {}
    # S1: Nahaufnahme, langsames Heranfahren
    u = ease((t - 0.0) / 2.3, 'io')[:, None]
    spec["S1"] = (np.array([-0.50, -0.64, 0.64]) * (1 - u) + np.array([-0.70, -0.54, 0.61]) * u,
                  np.tile([-1.70, -0.10, 0.52], (N, 1)), 40, 2.4, 0.004)
    u = ease((t - 2.3) / 3.25, 'io')[:, None]
    spec["S2"] = (np.array([-0.62, -1.55, 0.60]) * (1 - u) + np.array([-0.74, -1.40, 0.57]) * u,
                  np.tile([-1.58, 0.0, 0.40], (N, 1)), 30, 4.0, 0.003)
    u = ease((t - 5.55) / 1.8, 'o')[:, None]
    spec["S3"] = (np.array([-0.84, -0.40, 0.60]) * (1 - u) + np.array([-0.94, -0.35, 0.60]) * u,
                  np.tile([-1.60, -0.03, 0.55], (N, 1)), 40, 2.6, 0.005)
    # S4: seitliche Kamerafahrt, folgt Pino und Kugel
    head_x = px + 0.55 * np.sin(np.clip(pino_c["pelvis"], 0, PI / 2))
    fx = np.clip(0.86 * head_x + 0.14 * scoop_pos[:, 0], -1.80, 1.48)
    fx = spring(fx, 1.2, 0.9)
    cpos = np.stack([fx, np.full(N, -1.75), np.full(N, 0.37)], 1)
    ctgt = np.stack([fx, np.zeros(N), np.full(N, 0.24)], 1)
    spec["S4"] = (cpos, ctgt, 27, 4.0, 0.003)
    u = ease((t - 10.4) / 2.0, 'io')[:, None]
    spec["S5"] = (np.array([1.40, -0.64, 0.15]) * (1 - u) + np.array([1.50, -0.58, 0.15]) * u,
                  np.tile([2.12, 0.03, 0.28], (N, 1)), 40, 2.0, 0.004)
    u = ease((t - 12.4) / 2.0, 'io')[:, None]
    spec["S6"] = (np.array([2.62, -1.25, 0.52]) * (1 - u) + np.array([2.52, -1.12, 0.50]) * u,
                  np.tile([1.58, 0.1, 0.36], (N, 1)), 24, 3.2, 0.003)
    focus = {"S1": lambda i: np.array([-1.72, -0.05, 0.58]), "S2": lambda i: np.array([-1.65, 0, 0.45]),
             "S3": lambda i: np.array([-1.70, -0.05, 0.60]),
             "S4": lambda i: np.array([head_x[i] * 0.5 + scoop_pos[i, 0] * 0.5, 0, 0.25]),
             "S5": lambda i: np.array([2.10, 0.03, 0.30]), "S6": lambda i: np.array([1.55, 0.0, 0.36])}
    for k, (name, ts) in enumerate(SHOTS):
        pos, tgt, lens, fst, shk = spec[name]
        o = cam_obj("Cam_" + name, lens, fst)
        pos = pos + shake(10 + k, shk)
        rots = np.zeros((N, 3)); prev = None; fd = np.zeros(N)
        for i in range(N):
            e = look_rot(pos[i], tgt[i]).to_euler('XYZ', prev) if prev is not None else look_rot(pos[i], tgt[i]).to_euler('XYZ')
            prev = e; rots[i] = e
            fd[i] = np.linalg.norm(focus[name](i) - pos[i])
        set_vec(o, "location", pos); set_vec(o, "rotation_euler", rots)
        set_curve(o.data, "dof.focus_distance", 0, fd)
        m = sc.timeline_markers.new(name, frame=int(round(ts * FPS))); m.camera = o
        cams[name] = o
    sc.camera = cams["S1"]
    return cams


# ============================================================ Hauptprogramm
def main(out):
    sc, sun, sea, seam, pino, fl, props = build()
    pc = pino_channels(); fc = flocke_channels()
    apply_channels(pino, pc); apply_channels(fl, fc)
    # Pompon / Federn (Sekundaerbewegung) folgen spaeter aus Kopfbeschleunigung
    cone, scoop = props["cone"], props["scoop"]
    # Tuete in Pinos rechter "Hand": Referenzpose bei Frame 0 aufrecht ausrichten
    sc.frame_set(0)
    hand = pino["flipR"]["hand"]
    bpy.context.view_layer.update()
    hp = hand.matrix_world.translation.copy()
    fwd = Vector((1, 0, 0))
    cone.matrix_world = Matrix.Translation(hp + Vector((0.035, -0.012, 0.075))) @ Euler((0.0, 0.12, 0.0)).to_matrix().to_4x4() \
        @ Matrix.Diagonal((1.3, 1.3, 1.3, 1))
    parent_keep(cone, hand)
    # Fisch A bei Flocke (rechte Hand, hinter dem Ruecken), Fisch B bei Pino (linke Hand) - Uebergabe bei 14.08 s
    fA, fB = props["fishA"], props["fishB"]
    TX = int(round(14.08 * FPS))
    sc.frame_set(int(13.4 * FPS)); bpy.context.view_layer.update()
    fh = fl["flipL"]["hand"].matrix_world.translation.copy()
    fA.matrix_world = Matrix.Translation(fh + Vector((-0.10, 0, 0.03))) @ Euler((0, 0, PI)).to_matrix().to_4x4() \
        @ Matrix.Diagonal((1.15, 1.15, 1.15, 1))
    parent_keep(fA, fl["flipL"]["hand"])
    sc.frame_set(TX); bpy.context.view_layer.update()
    mwA = fA.matrix_world.copy()
    fB.matrix_world = mwA
    parent_keep(fB, pino["flipL"]["hand"])
    vis = np.zeros(N); vis[:int(12.45 * FPS)] = 1; vis[TX:] = 1
    set_curve(fA, "hide_render", 0, vis, 'CONSTANT')
    set_curve(fB, "hide_render", 0, 1 - (np.arange(N) >= TX), 'CONSTANT')
    flop = 0.9 * np.sin(2 * PI * 5.5 * T) * track([(13.1, 0), (13.25, 1), (14.0, 0.6), (14.3, 0.2), (14.6, 0.5), (15, 0.3)])
    for f in (fA, fB):
        set_curve(f, 'modifiers["Flop"].angle', 0, flop)
    # Auswertung pro Frame: Waffel-Oberkante, Pompon-Anker, Haende
    nodes = dict(top=props["conetop"], pom=pino["pom"].parent, tuft=fl["tuft"].parent)
    rec = {k: np.zeros((N, 3)) for k in nodes}
    for f in range(N):
        sc.frame_set(f)
        for k, o in nodes.items():
            rec[k][f] = o.matrix_world.translation
    REL = int(round(4.50 * FPS))
    spos, srot, ssq, t_land = scoop_physics(rec["top"], REL, 1.86)
    # leichtes Wackeln der Kugel kurz vor dem Abrutschen (schmilzt)
    jig = track([(3.9, 0), (4.3, 1), (4.5, 1)])
    spos[:REL, 0] += 0.006 * jig[:REL] * np.sin(2 * PI * 9 * T[:REL])
    set_vec(scoop, "location", spos); set_vec(scoop, "rotation_euler", srot)
    s = np.stack([1 / np.sqrt(ssq), 1 / np.sqrt(ssq), ssq], 1) * 1.3
    set_vec(scoop, "scale", s)
    # Federn fuer Pompon und Flaum-Locke: Reaktion auf Beschleunigung des Ankers
    for k, o, gain, fr, z in (("pom", pino["pom"], 0.9, 2.6, 0.18), ("tuft", fl["tuft"], 1.4, 3.4, 0.15)):
        p = rec[k]; acc = np.gradient(np.gradient(p, axis=0), axis=0) * FPS * FPS
        acc = np.clip(acc, -40, 40)
        ax = spring(-acc[:, 0] * gain * 0.012, fr, z); ay = spring(-acc[:, 1] * gain * 0.012, fr, z)
        # Weltbeschleunigung grob in Figurenachsen (Gieren) drehen
        yaw = (pc if k == "pom" else fc)["yaw"]
        lx = np.cos(-yaw) * ax - np.sin(-yaw) * ay; ly = np.sin(-yaw) * ax + np.cos(-yaw) * ay
        set_curve(o, "rotation_euler", 0, np.clip(-ly, -0.6, 0.6))
        set_curve(o, "rotation_euler", 1, np.clip(lx, -0.6, 0.6))
    # Kameras
    cams = make_cameras(sc, pc, spos)
    # Blickziele
    for R, c in ((pino, pc), (fl, fc)):
        cp = np.zeros((N, 3))
        sc.frame_set(0)
        cp[:] = np.array(cams["S1"].matrix_world.translation)
        lt = look_targets(R["name"], pc, spos, cp)
        # zu nahe Ziele weiter weg schieben (verhindert starkes Schielen)
        hx = (pc if R is pino else fc)["x"]; hz = np.where(R is pino, 0.62, 0.30)
        head = np.stack([hx, np.zeros(N), np.full(N, float(hz))], 1)
        dv = lt - head; dist = np.linalg.norm(dv, axis=1, keepdims=True)
        lt = head + dv / np.maximum(dist, 1e-6) * np.maximum(dist, 0.9)
        # Sakkaden: kurze, schnelle Uebergaenge statt weichem Gleiten
        lt = np.stack([spring(lt[:, j], 7.0, 0.9) for j in range(3)], 1)
        lt += np.stack([wob(30 + j, 1.7) * 0.01 for j in range(3)], 1)
        set_vec(R["look"], "location", lt)
    # Augenlicht (nur Glanz): erzeugt die Glanzpunkte in den Augen
    el = bpy.data.objects.new("EyeLight", bpy.data.lights.new("EyeLight", 'AREA')); link(el)
    el.data.energy = 6; el.data.size = 0.25; el.data.color = (1.0, 0.97, 0.94)
    el.visible_diffuse = False; el.visible_transmission = False; el.visible_volume_scatter = False
    el.visible_camera = False
    lpos = np.zeros((N, 3)); lrot = np.zeros((N, 3))
    for i in range(N):
        sc.frame_set(i)
        name = [n for n, ts in SHOTS if ts * FPS <= i + 1e-6][-1]
        cm = cams[name].matrix_world
        lpos[i] = cm @ Vector((0.0, 0.25, 0.15)); lrot[i] = cm.to_euler()
    set_vec(el, "location", lpos); set_vec(el, "rotation_euler", lrot)
    # Wellen animieren
    nt = seam.node_tree
    set_curve(nt, 'nodes["waves"].inputs[4].default_value', 0, 0.35 * T + 1.0)
    set_curve(nt, 'nodes["swell"].inputs[6].default_value', 0, -0.9 * T)
    from refocus import refocus
    refocus(sc)                      # Schaerfe pro Frame exakt aufs kameranahe Auge
    render_settings(sc)
    json.dump(dict(t_land=int(t_land), release=REL, transfer=TX), open(os.path.join(HERE, "../renders/meta.json"), "w"))
    bpy.ops.wm.save_as_mainfile(filepath=out)
    print("SAVED", out)

def render_settings(sc):
    sc.render.engine = 'CYCLES'; cy = sc.cycles
    cy.device = 'CPU'; cy.samples = 7; cy.use_adaptive_sampling = True; cy.adaptive_threshold = 0.05
    cy.use_denoising = True; cy.denoiser = 'OPENIMAGEDENOISE'; cy.denoising_input_passes = 'RGB_ALBEDO_NORMAL'
    cy.denoising_prefilter = 'ACCURATE'
    cy.max_bounces = 4; cy.diffuse_bounces = 2; cy.glossy_bounces = 2; cy.transmission_bounces = 2
    cy.transparent_max_bounces = 6; cy.caustics_reflective = False; cy.caustics_refractive = False
    cy.seed = 7; cy.use_animated_seed = False
    sc.render.use_motion_blur = True; sc.render.motion_blur_shutter = 0.5
    sc.render.resolution_x = 1080; sc.render.resolution_y = 1920; sc.render.resolution_percentage = 100
    sc.render.film_transparent = False; sc.render.use_persistent_data = True
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Punchy'
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_depth = '8'
    sc.render.image_settings.compression = 30
    sc.render.use_overwrite = False; sc.render.use_placeholder = True

if __name__ == "__main__":
    main(sys.argv[-1])
