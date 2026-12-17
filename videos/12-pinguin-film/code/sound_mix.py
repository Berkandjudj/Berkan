"""Sounddesign und Mischung fuer 'Pino und das Eis' (15 s, 48 kHz, Stereo, keine Musik).

Quellen (alle kostenlos):
  * SFX Kit by Wyzowl (CC0 1.0), kuratierte, physikalisch modellierte Effekte  -> audio/sfx_src/wyzowl
  * Wind: felix.blume, freesound #217506 (CC0), ueber die App "Blanket"           -> audio/sfx_src/ambience/wind.wav
  * Wellen: Luftrum, freesound #48412 (CC BY 3.0), ueber "Blanket"                -> audio/sfx_src/ambience/waves.wav
  * Stimmen: eigene TTS-Takes (Piper/VITS ueber sherpa-onnx)                       -> audio/takes/*.wav

Jeder Cue wird mit seinem Sync-Punkt (Kontaktmoment, schnellster Punkt einer Bewegung ...) genau auf den
Animationszeitpunkt gelegt. Ausgabe: audio/mix/final_mix.wav (+ Stems und cues.json).

Aufruf: python3 sound_mix.py
"""
import json, os, math
import numpy as np
import soundfile as sf
import pyloudnorm as pyln
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SR = 48000
DUR = 15.0
N = int(SR * DUR)
WY = os.path.join(ROOT, "audio/sfx_src/wyzowl")
OUT = os.path.join(ROOT, "audio/mix")
os.makedirs(OUT, exist_ok=True)
META = {x["id"]: x for x in json.load(open(os.path.join(WY, "sounds.json")))["sounds"]}
rng = np.random.default_rng(15)

# ------------------------------------------------------------------ Hilfen
def db(x):
    return 10 ** (x / 20)

def load(path):
    x, sr = sf.read(path, always_2d=True)
    if sr != SR:
        x = signal.resample_poly(x, SR, sr, axis=0)
    return x.astype(np.float64)

def mono(x):
    return x.mean(1) if x.ndim > 1 else x

def rate_shift(x, rate):
    """Tonhoehe/Tempo gemeinsam (wie Bandgeschwindigkeit), fuer kleine Variationen."""
    if abs(rate - 1) < 1e-4:
        return x
    n = int(len(x) / rate)
    src = np.arange(n) * rate
    return np.stack([np.interp(src, np.arange(len(x)), x[:, c]) for c in range(x.shape[1])], 1)

def pan_gains(p):
    a = (p + 1) * math.pi / 4          # Equal-Power
    return math.cos(a), math.sin(a)

def place(bus, x, t_sync, sync_at=0.0, gain_db=0.0, pan=0.0):
    """x (n,2) so legen, dass sein Sync-Punkt auf t_sync faellt."""
    start = int(round((t_sync - sync_at) * SR))
    x = x * db(gain_db)
    if x.shape[1] == 1:
        x = np.repeat(x, 2, 1)
    gl, gr = pan_gains(pan)
    m = x.mean(1)
    side = (x[:, 0] - x[:, 1]) / 2
    y = np.stack([m * gl * math.sqrt(2) + side, m * gr * math.sqrt(2) - side], 1)
    a, b = max(start, 0), min(start + len(y), N)
    if b > a:
        bus[a:b] += y[a - start:b - start]

def butter(x, kind, f, order=2):
    sos = signal.butter(order, f, btype=kind, fs=SR, output="sos")
    return signal.sosfiltfilt(sos, x, axis=0)

CUES = []

def sfx(name, t, gain=0.0, pan=0.0, rate=1.0, note="", lp=None, hp=None):
    m = META[name]
    x = load(os.path.join(WY, m["file"].split("/", 1)[1]))
    x = rate_shift(x, rate)
    if lp: x = butter(x, "lowpass", lp)
    if hp: x = butter(x, "highpass", hp)
    place(SFX, x, t, m["sync"]["at"] / rate, gain, pan)
    CUES.append(dict(t=round(t, 3), sound=name, gain_db=gain, pan=pan, rate=rate, note=note,
                     source="SFX Kit by Wyzowl (CC0)"))

# ------------------------------------------------------------------ Busse
SFX = np.zeros((N, 2)); AMB = np.zeros((N, 2)); VOX = np.zeros((N, 2)); FOL = np.zeros((N, 2))

# ------------------------------------------------------------------ Stimmen (vor der Animation aufgenommen)
meter = pyln.Meter(SR)
LINES = [  # name, start, Ziel-Lautheit (Take-intern), pan
    ("P1", 0.15, -23.0, 0.0),    # "Endlich! Mein Eis, nur für mich!"   (S1, Pino Mitte)
    ("P2", 5.75, -21.8, 0.0),    # "Nein! Mein Eis!"                    (S3, Nahaufnahme)
    ("F1", 10.65, -22.6, 0.08),  # "Ist das für Flocke?"                (S5, Flocke Bildmitte)
    ("P3", 13.25, -23.0, -0.18), # "Ein Fisch?! Abgemacht!"             (S6, Pino links im Bild)
]
# Das „m“ in „mein“ (P1) ist im TTS-Take nur ~33 ms kurz (Visem M, Frames 30-31) -> +4 dB, damit es im Mix traegt
CLIP_GAIN = {"P1": [(0.490, 0.535, 4.0)]}
vox_spans = []
for name, t0, target, pan in LINES:
    x = load(os.path.join(ROOT, f"audio/takes/{name}.wav"))
    x = butter(x, "highpass", 85)
    for a_, b_, gdb in CLIP_GAIN.get(name, []):      # Clip-Gain auf einzelne Laute (Dialogschnitt)
        tt = np.arange(len(x)) / SR
        env = np.clip(np.minimum((tt - a_) / 0.008 + 1, (b_ - tt) / 0.008 + 1), 0, 1)
        x = x * (1 + (db(gdb) - 1) * env)[:, None] if x.ndim == 2 else x * (1 + (db(gdb) - 1) * env)
    g = target - meter.integrated_loudness(mono(x))
    place(VOX, x, t0, 0.0, g, pan)
    vox_spans.append((t0, t0 + len(x) / SR))
    CUES.append(dict(t=t0, sound=f"voice {name}", gain_db=round(g, 2), pan=pan, note="Dialog", source="TTS"))

# ------------------------------------------------------------------ Effekte (Zeit = Sync-Moment im Bild)
# S1 0.00-2.30  Nahaufnahme Pino: Hopser, Freude
sfx("impact-light-soft", 0.12, -3, 0.0, 0.96, "Pino landet nach Mini-Hopser (Hook)")
sfx("foley-fabric-touch", 0.10, -10, 0.05, 1.05, "Muetze/Bommel wippt")
sfx("impact-light-soft", 0.62, -9, 0.0, 1.02, "zweiter Hopser landet")
sfx("foley-fabric-slide", 1.02, -13, -0.1, 1.0, "Flipper ans Gesicht, Kopf neigen")
# S2 2.30-5.55  Freudentanz, Ausholen, Schnapp!
for i, tk in enumerate((2.50, 2.70, 2.90, 3.10, 3.25)):
    sfx("impact-light-soft", tk, -6 - (i % 2), -0.1 + 0.06 * (i % 2), (0.97, 1.06, 0.99, 1.08, 1.02)[i],
        "Tippelschritt im Schnee")
    sfx("foley-paper-touch", tk + 0.004, -20, -0.1, 1.3 + 0.05 * i, "Schnee knirscht leise", lp=6000)
sfx("foley-fabric-slide", 2.35, -12, -0.1, 1.08, "Flipper winken (Tanz)")
sfx("foley-fabric-slide", 3.62, -10, -0.05, 0.95, "Ausholen, Waffel hoch")
sfx("reverse-whoosh-short-soft", 4.53, -9, 0.0, 1.0, "Spannung bis zum Schnapp")
sfx("swish-medium", 4.46, -7, 0.1, 1.0, "Vorstoss mit dem Schnabel")
sfx("foley-wood-touch", 4.535, -2, 0.0, 1.12, "Schnabel schnappt ins Leere")
sfx("impact-light-firm", 4.537, -9, 0.0, 1.25, "Schnabel-Klack (Schicht)")
sfx("zip-out-soft", 4.50, -8, 0.25, 1.0, "Eiskugel loest sich, fliegt davon")
sfx("impact-medium-soft", 4.667, -9, 0.45, 1.0, "Kugel klatscht in den Schnee (Frame 280)")
sfx("pop-large-bubble", 4.670, -12, 0.45, 0.9, "cartoonhafter Plopp")
sfx("impact-light-soft", 4.779, -10, 0.5, 1.1, "Kugel springt nach")
sfx("impact-light-soft", 4.813, -17, 0.5, 1.15, "zweiter kleiner Hopser")
for i, tk in enumerate((4.78, 4.98, 5.16)):
    sfx("foley-plastic-touch", tk, -12 - 2 * i, 0.0, 1.15 + 0.05 * i, "Kauen ins Leere")
# S3 5.55-7.35  Schreck
sfx("swish-soft", 5.66, -9, 0.0, 1.0, "Flipper fliegen hoch")
sfx("pop-medium-in", 5.60, -10, 0.0, 1.0, "Augen weiten sich")
# S4 7.35-10.40  Bauchrutscher
sfx("foley-fabric-touch", 7.64, -9, -0.25, 0.95, "in die Hocke (Antizipation)")
sfx("impact-light-soft", 7.72, -9, -0.25, 0.9, "Absprung")
sfx("whoosh-medium-medium", 7.88, -7, -0.2, 1.0, "Hechtsprung")
sfx("impact-heavy-soft", 8.045, -6.5, -0.2, 1.0, "Bauchlandung", hp=45)
sfx("foley-paper-touch", 8.05, -14, -0.2, 0.85, "Schnee staubt", lp=7000)
for i, tk in enumerate((8.30, 8.75, 9.20)):
    sfx("impact-light-soft", tk, -10 - i, -0.25, 1.05 + 0.04 * i, "Fuss-Kick")
    sfx("foley-paper-touch", tk + 0.01, -19 - i, -0.3, 1.2, "Kick-Schnee", lp=6500)
sfx("swish-soft", 9.72, -10, -0.15, 0.95, "Flipper nach vorn zum Bremsen")
sfx("zip-in-medium", 10.15, -11, -0.1, 0.9, "Bremsen bis zum Stillstand")
sfx("impact-medium-soft", 10.15, -7, -0.1, 1.0, "Stopp")
sfx("pop-small-in", 9.93, -8, 0.35, 1.0, "Flocke zuckt zusammen (Kugel stoppt)")
# S5 10.40-12.40  Flocke
sfx("foley-fabric-touch", 10.85, -15, 0.1, 1.2, "Flocke neigt den Kopf (Flaum)")
# S6 12.40-15.00  Fisch, Tausch, Ende
sfx("foley-fabric-slide", 12.50, -10, -0.35, 0.92, "Pino richtet sich auf")
sfx("impact-light-soft", 12.92, -10, -0.35, 1.0, "Pino steht")
sfx("swish-medium", 13.08, -8, 0.3, 1.05, "Flocke zieht den Fisch hervor")
sfx("pop-large-bubble", 13.16, -12, 0.3, 1.05, "nasser Fisch-Flopp")
sfx("shimmer-short-soft", 13.16, -12, 0.3, 1.0, "Enthuellung")
sfx("impact-light-soft", 13.18, -14, 0.3, 1.3, "Flocke hopst (klein)")
sfx("impact-light-soft", 13.98, -11, -0.25, 1.0, "Pino hopst zum Fisch", lp=3000)
sfx("pop-medium-bubble", 14.08, -10, 0.0, 1.0, "Fisch wechselt den Besitzer")
sfx("impact-light-soft", 14.08, -12, 0.0, 1.2, "Griff")
sfx("impact-light-soft", 14.26, -15, 0.3, 1.3, "Flocke hopst")
sfx("impact-light-soft", 14.45, -16, 0.3, 1.35, "Flocke Schritt zur Kugel")
sfx("impact-light-soft", 14.72, -8, -0.3, 1.04, "Pino huepft vor Freude")
sfx("foley-fabric-touch", 14.70, -14, -0.3, 1.1, "Muetze wippt")
sfx("pop-small-bubble", 14.64, -10, 0.3, 1.0, "Flocke schleckt")
sfx("pop-small-bubble", 14.965, -12, 0.3, 1.08, "Flocke schleckt")

# ------------------------------------------------------------------ Rutschgeraeusche aus echter Aufnahme (Wind, gefiltert)
wind = load(os.path.join(ROOT, "audio/sfx_src/ambience/wind.wav"))
def noise_from_recording(seg_start, n, lo, hi):
    seg = wind[int(seg_start * SR):int(seg_start * SR) + n]
    if len(seg) < n:
        seg = np.concatenate([seg, wind[:n - len(seg)]])
    y = butter(seg, "bandpass", [lo, hi], order=3)
    return y / (np.sqrt(np.mean(y ** 2)) + 1e-12)

T = np.arange(N) / SR
# Pinos Bauchrutscher 8.04 -> 10.15: Geschwindigkeit nimmt ab (Kurve wie in der Animation), Kicks geben kurz Schub
u = np.clip((T - 8.04) / (10.15 - 8.04), 0, 1)
speed = 2.2 * (1 - u) ** 1.2 * ((T >= 8.04) & (T < 10.15))
for tk in (8.30, 8.75, 9.20):
    speed += 0.35 * np.exp(-((T - tk - 0.06) / 0.08) ** 2)
env = np.clip(speed / 2.2, 0, 1) ** 0.8
env = np.convolve(env, np.hanning(int(0.03 * SR)) / np.hanning(int(0.03 * SR)).sum(), "same")
slide = noise_from_recording(2.0, N, 900, 7000) * env[:, None]
slide = butter(slide, "lowpass", 5200)
place(FOL, slide, 0.0, 0.0, -30.0, -0.2)
CUES.append(dict(t=8.04, sound="Bauchrutschen (Windaufnahme, gefiltert, Huellkurve = Tempo)", gain_db=-30, pan=-0.2,
                 note="Rutschen 8.04-10.15 s", source="felix.blume (CC0)"))
# Eiskugel rutscht/rollt 4.81 -> 9.80 (gleichmaessig abbremsend)
u2 = np.clip((T - 4.81) / (9.80 - 4.81), 0, 1)
env2 = (1 - u2) * ((T >= 4.81) & (T < 9.80))
env2 *= 1 + 0.25 * np.sin(2 * np.pi * 7.5 * (1 - u2) * (T - 4.81))     # Rollen = leichtes Pulsieren
roll = noise_from_recording(6.0, N, 1500, 6000) * np.clip(env2, 0, None)[:, None] ** 1.3
pan_roll = np.where(T < 5.55, 0.55, 0.45)
rl = roll * db(-38)
gl = np.array([pan_gains(p) for p in pan_roll[::480]])
gL = np.interp(np.arange(N), np.arange(0, N, 480), gl[:, 0]); gR = np.interp(np.arange(N), np.arange(0, N, 480), gl[:, 1])
FOL[:, 0] += rl.mean(1) * gL * math.sqrt(2); FOL[:, 1] += rl.mean(1) * gR * math.sqrt(2)
CUES.append(dict(t=4.81, sound="Kugel rutscht/rollt (Windaufnahme, gefiltert)", gain_db=-38, pan=0.5,
                 note="4.81-9.80 s, abbremsend", source="felix.blume (CC0)"))

# ------------------------------------------------------------------ Atmosphaere: Wind + Meer (echte Aufnahmen)
def loop_to(x, n, xfade):
    out = np.zeros((n, x.shape[1])); pos = 0; k = int(xfade * SR)
    fade = np.sin(np.linspace(0, np.pi / 2, k)) ** 2
    while pos < n:
        seg = x.copy()
        if pos > 0:
            seg[:k] *= fade[:, None]
        seg[-k:] *= fade[::-1, None]
        b = min(n, pos + len(seg))
        out[pos:b] += seg[:b - pos]
        pos += len(seg) - k
    return out

w = butter(wind, "highpass", 70)
w = loop_to(w, N + SR, 1.2)[:N]
waves = load(os.path.join(ROOT, "audio/sfx_src/ambience/waves.wav"))
# ruhigsten 15-s-Ausschnitt waehlen (keine grosse Brandung waehrend der Dialoge)
best, best_s = None, 1e9
wm = mono(waves)
for s in np.arange(0, len(wm) / SR - DUR - 1, 0.5):
    seg = wm[int(s * SR):int(s * SR) + N]
    lv = 20 * np.log10(np.sqrt(np.mean(seg.reshape(-1, SR // 4) ** 2, 1)) + 1e-9)
    score = np.std(lv) + 0.15 * max(0, np.max(lv) - np.median(lv) - 8)
    if score < best_s:
        best_s, best = score, s
wv = waves[int(best * SR):int(best * SR) + N]
wv = butter(wv, "highpass", 120)
wv = butter(wv, "lowpass", 9000)
# Pegel je Einstellung (Kamera naeher am Wasser/Boden -> etwas mehr)
shot_lvl = [(0, 0.0), (2.3, 1.0), (5.55, -1.5), (7.35, 1.5), (10.4, -2.0), (12.4, 0.0), (15, 0)]
lv_t = np.array([s[0] for s in shot_lvl]); lv_v = np.array([s[1] for s in shot_lvl])
shot = np.interp(T, lv_t, lv_v)
shot = np.convolve(shot, np.ones(int(0.25 * SR)) / int(0.25 * SR), "same")   # weiche Uebergaenge an Schnitten
amb = w * db(-6) + wv * db(-9.0)
amb *= db(shot)[:, None]
AMB += amb
CUES.append(dict(t=0.0, sound="Wind (Aufnahme)", gain_db=-6, note="durchgehend", source="felix.blume, freesound #217506 (CC0)"))
CUES.append(dict(t=0.0, sound=f"Meer/Wellen (Aufnahme, Ausschnitt ab {best:.1f} s)", gain_db=-9, note="durchgehend",
                 source="Luftrum, freesound #48412 (CC BY 3.0)"))

# ------------------------------------------------------------------ Raum: kurze, helle Aussenreflexion (Schnee/Eis)
def small_space(x, rt=0.28, wet_db=-20):
    n = int(rt * SR * 1.5)
    tt = np.arange(n) / SR
    ir = rng.standard_normal((n, 2)) * np.exp(-6.9 * tt / rt)[:, None]
    ir[:int(0.012 * SR)] = 0
    ir = butter(ir, "bandpass", [300, 6000])
    ir /= np.sqrt(np.sum(ir ** 2, 0, keepdims=True))
    wet = np.stack([signal.fftconvolve(x[:, c], ir[:, c])[:len(x)] for c in range(2)], 1)
    return x + wet * db(wet_db)

def limiter(x, ceil_db=-1.5, look_ms=5, release_ms=80):
    """Lookahead-Limiter auf 4x ueberabgetasteter Spitzenkurve (True Peak), Steuerrate 1 ms."""
    from scipy.ndimage import minimum_filter1d
    os_ = 4
    up = np.abs(signal.resample_poly(x, os_, 1, axis=0)).max(1)
    pk = up[:len(x) * os_].reshape(-1, os_).max(1)
    g_needed = np.minimum(1.0, db(ceil_db) / (pk + 1e-12))
    B = SR // 1000
    nb = int(math.ceil(len(x) / B))
    gb = np.ones(nb); gb[:len(x) // B] = g_needed[:len(x) // B * B].reshape(-1, B).min(1)
    if len(x) % B: gb[-1] = g_needed[len(x) // B * B:].min()
    gb = minimum_filter1d(gb, size=2 * look_ms + 1)
    rc = math.exp(-1 / release_ms); s_ = 1.0; gs = np.empty_like(gb)
    for i, v in enumerate(gb):
        s_ = v if v < s_ else rc * s_ + (1 - rc) * v
        gs[i] = s_
    gs = minimum_filter1d(gs, size=3)
    g = np.interp(np.arange(len(x)), np.arange(nb) * B + B / 2, gs)
    g = np.minimum(g, np.repeat(gb, B)[:len(x)])     # Sicherheitsnetz: nie ueber die benoetigte Absenkung
    return x * g[:, None], g

def compressor(x, thr_db, ratio=3.0, knee=6.0, att_ms=6, rel_ms=120, rms_ms=8):
    """Feed-forward-RMS-Kompressor (weiches Knie), Steuerrate 1 ms."""
    B = SR // 1000
    p = np.mean(x ** 2, 1)
    nb = len(p) // B
    pb = p[:nb * B].reshape(-1, B).mean(1)
    w = np.ones(rms_ms) / rms_ms
    lv = 10 * np.log10(np.convolve(pb, w, "same") + 1e-12)
    over = lv - thr_db
    gr = np.where(over <= -knee / 2, 0.0,
                  np.where(over >= knee / 2, (1 - 1 / ratio) * over,
                           (1 - 1 / ratio) * (over + knee / 2) ** 2 / (2 * knee)))
    a_c = math.exp(-1 / att_ms); r_c = math.exp(-1 / rel_ms); s_ = 0.0; gs = np.empty_like(gr)
    for i, v in enumerate(gr):
        s_ = a_c * s_ + (1 - a_c) * v if v > s_ else r_c * s_ + (1 - r_c) * v
        gs[i] = s_
    g = db(-np.interp(np.arange(len(x)), np.arange(nb) * B + B / 2, gs))
    return x * g[:, None], gs.max()

# Dialog-Bus: Kompressor (ca. 4-6 dB Absenkung auf Spitzen) + Spitzenbegrenzung -> geringer Crest-Faktor
_vl = meter.integrated_loudness(VOX)
VOX, _grmax = compressor(VOX, _vl - 3.0, ratio=3.0)
print(f"Dialog-Kompressor: max {_grmax:.1f} dB")
VOX = small_space(VOX, 0.22, -24)
SFX = small_space(SFX, 0.30, -18)
_vl = meter.integrated_loudness(VOX)
VOX, _gv = limiter(VOX, _vl + 10.0, look_ms=3, release_ms=60)
print(f"Dialog-Spitzenbegrenzer: max {20*np.log10(_gv.min()):.1f} dB")

# ------------------------------------------------------------------ Ducking: Effekte/Atmo unter Dialog etwas leiser
vlev = np.sqrt(np.convolve(mono(VOX) ** 2, np.ones(int(0.05 * SR)) / int(0.05 * SR), "same"))
key = np.clip((20 * np.log10(vlev + 1e-9) + 45) / 15, 0, 1)            # 0 ... 1 je nach Sprachpegel
# Attack/Release-Folger auf 1-ms-Steuerrate (schnell), dann auf Abtastrate interpoliert
B = SR // 1000
kb = key[:len(key) // B * B].reshape(-1, B).max(1)
a_c = math.exp(-1 / 30.0); r_c = math.exp(-1 / 250.0); s_ = 0.0; kk = np.zeros_like(kb)
for i, v in enumerate(kb):
    s_ = a_c * s_ + (1 - a_c) * v if v > s_ else r_c * s_ + (1 - r_c) * v
    kk[i] = s_
k = np.interp(np.arange(N), np.arange(len(kk)) * B + B / 2, kk)
duck_sfx = db(-7.0 * k)[:, None]; duck_amb = db(-8.0 * k)[:, None]

# ------------------------------------------------------------------ Summe, Lautheit, True-Peak-Limiter
mix = VOX + (SFX + FOL) * duck_sfx * db(-1.0) + AMB * duck_amb * db(-4.0)

# Anfang/Ende: Atmo 20 ms ein-, 150 ms ausblenden (kein harter Schnitt, Effekte bleiben)
fi = np.ones(N); fi[:int(0.02 * SR)] = np.linspace(0, 1, int(0.02 * SR))
fo = np.ones(N); fo[-int(0.15 * SR):] = np.linspace(1, 0.35, int(0.15 * SR))
mix *= (fi * fo)[:, None]

def true_peak(x, os_=4):
    y = signal.resample_poly(x, os_, 1, axis=0)
    return 20 * np.log10(np.abs(y).max() + 1e-12)

target = -14.0
pre = mix.copy()
G = 1.0
for it in range(8):
    mix, g = limiter(pre * G, -1.6)
    lufs = meter.integrated_loudness(mix)
    if abs(lufs - target) < 0.01:
        break
    G *= db(target - lufs)
lufs = meter.integrated_loudness(mix)
tp = true_peak(mix)
red = 20 * np.log10(g)
idx = np.argsort(red)[:1]
for tsec in np.unique(np.round(np.where(red < -1.0)[0] / SR, 1)):
    print(f"  Limiter > 1 dB bei {tsec:.1f} s: {red[int(tsec*SR):int(tsec*SR)+SR//10].min():.1f} dB")
print(f"Mix: {lufs:.2f} LUFS integriert, True Peak {tp:.2f} dBTP, max. Limiter-Absenkung {20*np.log10(g.min()):.2f} dB, Gesamtgain {20*np.log10(G):.1f} dB")

sf.write(os.path.join(OUT, "final_mix.wav"), mix, SR, subtype="PCM_24")
gg = (G * g * fi * fo)[:, None]
stems = {"stem_dialog": VOX, "stem_sfx": (SFX + FOL) * duck_sfx * db(-1.0), "stem_atmo": AMB * duck_amb * db(-4.0)}
for name, bus in stems.items():
    sf.write(os.path.join(OUT, name + ".wav"), bus * gg, SR, subtype="PCM_24")
    print(f"  {name}: {meter.integrated_loudness(bus * gg):.1f} LUFS")
json.dump(dict(lufs=round(lufs, 2), true_peak_dbtp=round(tp, 2), cues=CUES), open(os.path.join(OUT, "cues.json"), "w"),
          indent=1, ensure_ascii=False)
print("Cues:", len(CUES), "->", OUT)
