"""Visem-Analyse fuer die Lippensynchronisation (60 Bilder/s).
Pro Bild: Lautstaerke (RMS), Stimmhaftigkeit, Formanten F1/F2 per LPC.
F1 korreliert mit der Kieferoeffnung (a = weit offen, i/u = fast zu), F2 mit Breite (e/i) vs. Rundung (o/u).
Frikative (s, sch, f, ch) -> hoher Hochfrequenzanteil -> kleine Oeffnung. Pausen/Plosive -> geschlossen."""
import json, sys, numpy as np, soundfile as sf
from scipy.signal import lfilter, resample_poly
FPS = 60
def lpc(x, order):
    r = np.correlate(x, x, 'full')[len(x)-1:len(x)+order]
    a = np.zeros(order+1); a[0] = 1; e = r[0] + 1e-9
    for i in range(1, order+1):
        k = -(r[i] + np.dot(a[1:i], r[i-1:0:-1])) / e
        a[1:i+1] = a[1:i+1] + k * np.concatenate([a[i-1:0:-1], [1]])
        e *= (1 - k*k)
    return a
def formants(fr, sr):
    a = lpc(fr, 12)
    rts = [r for r in np.roots(a) if np.imag(r) > 0.01]
    ang = np.arctan2(np.imag(rts), np.real(rts)); f = ang * sr / (2*np.pi)
    bw = -0.5 * (sr/(2*np.pi)) * np.log(np.abs(rts))
    f = sorted(ff for ff, b in zip(f, bw) if ff > 200 and b < 500)
    return (f + [0, 0])[:2]
def analyse(path, fscale=1.0):
    x, sr = sf.read(path); x = x if x.ndim == 1 else x.mean(1)
    y = resample_poly(x, 1, 3); sr2 = sr // 3        # 16 kHz
    y = lfilter([1, -0.95], 1, y)
    n = int(np.ceil(len(x) / sr * FPS)); hop = sr2 / FPS; win = int(0.03 * sr2)
    out = []
    for i in range(n):
        c = int(i * hop + hop/2); fr = y[max(0, c-win//2): c+win//2]
        if len(fr) < win: fr = np.pad(fr, (0, win-len(fr)))
        fr = fr * np.hamming(len(fr)); rms = np.sqrt(np.mean(fr**2)) + 1e-9
        spec = np.abs(np.fft.rfft(fr, 1024)); fq = np.fft.rfftfreq(1024, 1/sr2)
        hf = spec[fq > 3500].sum() / (spec.sum() + 1e-9)
        zc = np.mean(np.abs(np.diff(np.sign(fr)))) / 2
        f1, f2 = formants(fr, sr2) if rms > 1e-3 else (0, 0)
        ac = np.correlate(fr, fr, 'full')[len(fr)-1:]; ac = ac / (ac[0] + 1e-12)
        per = float(ac[int(sr2/700):int(sr2/80)].max())     # Periodizitaet = stimmhaft
        out.append(dict(rms=float(rms), hf=float(hf), zc=float(zc), per=per, f1=float(f1)/fscale, f2=float(f2)/fscale))
    db = 20*np.log10(np.array([o['rms'] for o in out])); top = np.percentile(db, 95)
    vis = []
    for o, d in zip(out, db):
        loud = np.clip((d - (top-30)) / 30, 0, 1)
        voiced = o['per'] > 0.36
        if loud < 0.12: op, wd, rd, cls = 0, 0, 0, 'X'          # Pause / Verschluss (m, b, p)
        elif not voiced: op, wd, rd, cls = 0.32*loud+0.06, 0.5, 0.0, 'S'   # Frikativ
        else:
            jaw = np.clip((o['f1'] - 260) / 520, 0, 1)
            op = np.clip(0.25 + 0.75*jaw, 0, 1) * (0.45 + 0.55*loud)
            wd = np.clip((o['f2'] - 1500) / 900, 0, 1); rd = np.clip((1250 - o['f2']) / 500, 0, 1) * (1-jaw*0.5)
            cls = 'A' if jaw > 0.55 else ('E' if wd > 0.5 else ('O' if rd > 0.4 else 'M'))
        vis.append(dict(open=round(float(op),3), wide=round(float(wd),3), round=round(float(rd),3), cls=cls))
    return vis
if __name__ == '__main__':
    res = {}
    for spec in sys.argv[2:]:
        name, path, fs = spec.split(':'); res[name] = analyse(path, float(fs))
        print(name, ''.join(v['cls'] for v in res[name]))
    json.dump(res, open(sys.argv[1], 'w'))
