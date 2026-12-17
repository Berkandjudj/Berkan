"""Gegenprobe: Whisper small (offline, sherpa-onnx) transkribiert jede Aufnahme."""
import sys, os, subprocess, numpy as np, sherpa_onnx
M = os.path.expanduser("~/.cache/film/asr/sherpa-onnx-whisper-small")
rec = sherpa_onnx.OfflineRecognizer.from_whisper(encoder=f"{M}/small-encoder.int8.onnx", decoder=f"{M}/small-decoder.int8.onnx",
        tokens=f"{M}/small-tokens.txt", language="de", task="transcribe", num_threads=4)
for p in sys.argv[1:]:
    raw = subprocess.run(["ffmpeg","-v","error","-i",p,"-ac","1","-ar","16000","-f","f32le","-"],capture_output=True).stdout
    a = np.frombuffer(raw, dtype=np.float32)
    a = np.concatenate([np.zeros(4000,np.float32), a, np.zeros(8000,np.float32)])
    s = rec.create_stream(); s.accept_waveform(16000, a); rec.decode_stream(s)
    print(f"{os.path.basename(p):24s} {len(a)/16000-0.75:5.2f}s  -> {s.result.text.strip()}")
