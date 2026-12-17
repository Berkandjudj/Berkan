#!/usr/bin/env bash
# Encoding (x264 High, 2-Pass, 60 fps CFR, >= 16 Mbit/s, AAC 320 kbit/s 48 kHz) und technische QC.
# Aufruf: bash encode_qc.sh   (aus dem Ordner code/)
set -euo pipefail
cd "$(dirname "$0")/.."
FR=renders/frames
AUD=audio/mix/final_mix.wav
OUT=final/Pino_und_das_Eis_1080x1920_60fps.mp4
mkdir -p final renders/qc
n=$(ls $FR/f*.png | wc -l)
[ "$n" -eq 900 ] || { echo "FEHLER: $n statt 900 Frames"; exit 1; }
[ -z "$(find $FR -name 'f*.png' -size 0)" ] || { echo "FEHLER: leere Platzhalter-Frames"; exit 1; }

VF="unsharp=5:5:0.30:5:5:0.0,scale=out_color_matrix=bt709:out_range=tv:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p"
COMMON=(-framerate 60 -start_number 0 -i "$FR/f%04d.png")
X264=(-c:v libx264 -preset slower -profile:v high -level 4.2 -b:v 20M -maxrate 26M -bufsize 40M
      -g 60 -keyint_min 60 -sc_threshold 0 -bf 3 -tune animation
      -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -fps_mode cfr -r 60)
PASSLOG=renders/qc/x264pass
nice -n 5 ffmpeg -hide_banner -y "${COMMON[@]}" -vf "$VF" "${X264[@]}" -pass 1 -passlogfile $PASSLOG -an -f mp4 /dev/null
nice -n 5 ffmpeg -hide_banner -y "${COMMON[@]}" -i "$AUD" -map 0:v -map 1:a -vf "$VF" "${X264[@]}" -pass 2 -passlogfile $PASSLOG \
  -c:a aac -b:a 320k -ar 48000 -ac 2 -t 15 -movflags +faststart \
  -metadata title="Pino und das Eis" -metadata language=deu -metadata:s:a:0 language=deu "$OUT"
echo "OK $OUT"
