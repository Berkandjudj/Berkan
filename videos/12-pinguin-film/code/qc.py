"""Technische QC des fertigen Films: Spezifikation (ffprobe), Frameanzahl, Duplikate, Lautheit/True Peak, A/V-Laenge.
Aufruf: python3 qc.py final/FILM.mp4  -> renders/qc/qc_report.json und Ausgabe als Text
"""
import sys, os, json, subprocess, hashlib, re
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
mp4 = sys.argv[1]
rep = {}

def run(cmd):
    return subprocess.run(cmd, capture_output=True, text=True)

p = run(["ffprobe", "-v", "error", "-count_frames", "-show_format", "-show_streams", "-of", "json", mp4])
info = json.loads(p.stdout)
v = [s for s in info["streams"] if s["codec_type"] == "video"][0]
a = [s for s in info["streams"] if s["codec_type"] == "audio"][0]
rep["container"] = dict(format=info["format"]["format_name"], duration_s=float(info["format"]["duration"]),
                        size_bytes=int(info["format"]["size"]), overall_bitrate_kbps=round(int(info["format"]["bit_rate"]) / 1000))
rep["video"] = dict(codec=v["codec_name"], profile=v.get("profile"), level=v.get("level"), width=v["width"], height=v["height"],
                    pix_fmt=v["pix_fmt"], r_frame_rate=v["r_frame_rate"], avg_frame_rate=v["avg_frame_rate"],
                    frames_counted=int(v["nb_read_frames"]), duration_s=float(v["duration"]),
                    bitrate_kbps=round(int(v["bit_rate"]) / 1000), color=f'{v.get("color_space")}/{v.get("color_primaries")}/{v.get("color_transfer")}')
rep["audio"] = dict(codec=a["codec_name"], profile=a.get("profile"), sample_rate=int(a["sample_rate"]), channels=a["channels"],
                    bitrate_kbps=round(int(a["bit_rate"]) / 1000), duration_s=float(a["duration"]),
                    language=a.get("tags", {}).get("language"))

# Lautheit + True Peak des fertigen MP4-Tons
e = run(["ffmpeg", "-hide_banner", "-nostats", "-i", mp4, "-map", "0:a", "-af", "ebur128=peak=true", "-f", "null", "-"]).stderr
summ = e[e.rfind("Summary:"):]
I = float(re.search(r"I:\s+(-?\d+\.\d)", summ).group(1)); TP = float(re.search(r"Peak:\s+(-?\d+\.\d)", summ).group(1))
LRA = float(re.search(r"LRA:\s+(-?\d+\.\d)", summ).group(1))
rep["loudness"] = dict(integrated_lufs=I, true_peak_dbtp=TP, lra_lu=LRA)
ast = run(["ffmpeg", "-hide_banner", "-nostats", "-i", mp4, "-map", "0:a", "-af", "astats=measure_overall=Peak_level+Number_of_samples:measure_perchannel=none", "-f", "null", "-"]).stderr
pk = re.findall(r"Peak level dB:\s*(-?\d+\.?\d*)", ast)
rep["loudness"]["sample_peak_dbfs"] = float(pk[-1]) if pk else None

# Duplikate in der PNG-Sequenz (pixelgleich) und kleinste Aenderung zwischen Nachbarframes
FD = os.path.join(ROOT, "renders/frames")
fr = sorted(f for f in os.listdir(FD) if f.endswith(".png") and os.path.getsize(os.path.join(FD, f)) > 0)
hashes = {}; dups = []; prev = None; diffs = []
for f in fr:
    im = Image.open(os.path.join(ROOT, "renders/frames", f)).convert("RGB")
    h = hashlib.md5(im.tobytes()).hexdigest()
    if h in hashes:
        dups.append((hashes[h], f))
    hashes[h] = f
    small = np.asarray(im.resize((270, 480), Image.BILINEAR), dtype=np.float32)
    if prev is not None:
        diffs.append(float(np.abs(small - prev).mean()))
    prev = small
d = np.array(diffs)
rep["frames_png"] = dict(count=len(fr), unique=len(hashes), identical_pairs=dups[:10],
                         min_mean_abs_diff=round(float(d.min()), 3), min_at=fr[int(d.argmin()) + 1],
                         median_mean_abs_diff=round(float(np.median(d)), 3))
# Doppelte Frames im MP4 (mpdecimate meldet verworfene = (nahezu) identische Frames)
md = run(["ffmpeg", "-hide_banner", "-nostats", "-i", mp4, "-map", "0:v", "-vf", "mpdecimate=hi=64:lo=32:frac=1,showinfo", "-f", "null", "-"]).stderr
kept = len(re.findall(r"n:\s*\d+ pts:", md))
rep["frames_mp4_mpdecimate"] = dict(kept=kept, dropped_as_duplicate=rep["video"]["frames_counted"] - kept)
rep["av_sync"] = dict(video_s=rep["video"]["duration_s"], audio_s=rep["audio"]["duration_s"],
                      diff_ms=round(1000 * (rep["audio"]["duration_s"] - rep["video"]["duration_s"]), 1))
os.makedirs(os.path.join(ROOT, "renders/qc"), exist_ok=True)
json.dump(rep, open(os.path.join(ROOT, "renders/qc/qc_report.json"), "w"), indent=1, ensure_ascii=False)
print(json.dumps(rep, indent=1, ensure_ascii=False))
