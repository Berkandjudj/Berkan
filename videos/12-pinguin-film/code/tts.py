"""Deutsche Sprachaufnahmen mit lokalem neuronalem TTS (Piper/VITS via sherpa-onnx)."""
import sys, os, json
import numpy as np, soundfile as sf, sherpa_onnx
V = os.path.expanduser("~/.cache/film/voices")
def tts(model):
    d = f"{V}/vits-piper-{model}"
    cfg = sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
        vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=f"{d}/{model}.onnx", tokens=f"{d}/tokens.txt",
              data_dir=f"{d}/espeak-ng-data", noise_scale=0.6, noise_scale_w=0.7, length_scale=1.0),
        num_threads=4))
    return sherpa_onnx.OfflineTts(cfg)
out = sys.argv[1]
jobs = json.loads(sys.argv[2])
cache = {}
for j in jobs:
    m = j["model"]
    if m not in cache: cache[m] = tts(m)
    a = cache[m].generate(j["text"], sid=j.get("sid", 0), speed=j.get("speed", 1.0))
    x = np.array(a.samples, dtype=np.float32)
    sf.write(f"{out}/{j['name']}.wav", x, a.sample_rate)
    print(j["name"], a.sample_rate, round(len(x)/a.sample_rate, 2))
