# Technischer Bericht – „Pino und das Eis“

Stand: siehe Git-Commit. Alle Angaben wurden gemessen (ffprobe, ffmpeg ebur128, eigene Skripte), nicht geschätzt;
wo etwas nicht erreicht wurde, steht es unter „Grenzen“.

## 1. Endprodukt (gemessen)

| Eigenschaft | Vorgabe | Gemessen (ffprobe / ffmpeg ebur128 auf der fertigen MP4) |
|---|---|---|
| Datei | MP4 | `final/Pino_und_das_Eis_1080x1920_60fps.mp4`, 38 311 809 Byte (38,3 MB), faststart |
| Länge | genau 15 s | **15,000 s** (Video 15,000 s, Audio 15,000 s) |
| Frames | 900 | **900** (mit `ffprobe -count_frames` gezählt) |
| Bildrate | konstant 60 fps | **60/1** (r_frame_rate = avg_frame_rate), CFR |
| Auflösung | 1080 × 1920 (9:16) | **1080 × 1920** |
| Video | H.264, ≥ 16 Mbit/s | **H.264 High, Level 4.2**, yuv420p, BT.709 (Matrix/Primaries/Transfer), **20,1 Mbit/s** (2-Pass, x264 preset slower, GOP 60) |
| Audio | AAC, 48 kHz, 320 kbit/s | **AAC-LC, 48 kHz, Stereo, 323 kbit/s**, Sprache `deu` |
| Gesamtbitrate | – | 20,4 Mbit/s |
| Lautheit | −14 LUFS | **−14,0 LUFS** integriert, LRA 5,1 LU |
| True Peak | ≤ −1 dBTP | **−1,6 dBTP** |
| Clipping | keins | keins (Sample-Peak −1,6 dBFS) |
| Sprache / Musik | Deutsch, keine Musik | 4 deutsche Sätze, 2 Stimmen; **keine Musik** |
| A/V-Versatz | 0 | 0 ms (Video- und Audiodauer identisch, Ton ab Sample 0 angelegt) |

## 2. Frames: berechnet und gerendert

| Größe | Wert |
|---|---|
| Gerenderte Frames | **900** (F 0–899), jeder einzeln mit Cycles path-traced |
| Davon doppelt, interpoliert oder kopiert | **0** (Prüfung: kein Frame ist pixelgleich mit seinem Vorgänger, siehe QC) |
| Frames mit mindestens einer Schlüsselpose (Keypose) | 163 |
| Reine Zwischenframes (In-betweens), berechnet | **737**: aus Keyposen per Easing, Feder-Filter 2. Ordnung, Parabeln und Physik pro Frame berechnet, dann als eigener Frame gerendert |
| Keyposen-Werte im Animationscode | 530 Werte in 50 Kurven (164 verschiedene Zeitpunkte), dazu 7 Hopser-Parabeln und 13 Lidschläge |
| Physik pro Frame | Eiskugel: Ablösung durch Trägheit, ballistischer Flug, Aufprall, Abprallen, Rutschen und Rollen mit Reibung (10 Unterschritte pro Frame) |
| Lippen-/Kieferwerte | 344 Frames aus Visem-Analyse der Sprachaufnahmen (P1 111, P2 78, P3 87, F1 68) |
| KI-generierte Bilder | **0** (siehe 4.) |

## 3. Verfahren (Pipeline)

1. **Story und Drehbuch** (`docs/Produktionsskript.md`): 5-Akt-Dramaturgie auf 15 s, Shotliste, Frame-Rechnung.
2. **Stimmen zuerst:** TTS-Takes (siehe 5.) → Prüfung mit Whisper small (offline, sherpa-onnx) → Visem-Analyse
   (`code/lipsync.py`): pro 60-fps-Frame RMS-Pegel, Stimmhaftigkeit über Autokorrelation, Formanten F1/F2 über LPC →
   Klassen geschlossen / Frikativ / A / E / O / M → Kieferöffnung, Mundbreite, Rundung.
3. **Modellierung** (`code/characters.py`, `code/world.py`): komplett prozedural in Blender 5.3 (bmesh): Körperprofil
   als p-Norm-Mischung aus Rumpf-Ellipsoid und Kopfkugel, Farbmasken (Bauch, Gesicht, Haaransatz, Wangen) pro Pixel im
   Shader aus UV = (Winkel, Höhe) berechnet (saubere, kantenglatte Übergänge auch in Nahaufnahmen), prozeduraler Augen-Shader
   (Iris/Pupille animierbar), Lider, Schnabel mit Kiefergelenk, Mundraum und Zunge, Brauen, Flossen, Füße, Strickmütze mit
   Bommel bzw. Flaum und Schopf; Eisscholle, animiertes Meer (4D-Noise), Eisberge, Himmel, Waffel, Eiskugel mit Streuseln,
   Fisch mit Biege-Deformer.
4. **Rig:** Skelett (Becken, Körper, Kopf) mit weichen Gewichten, Gesichtsteile am Kopfknochen, Achs-Pivots für Flossen,
   Füße, Bommel und Schopf, Augen mit Damped-Track auf ein Blickziel.
5. **Animation** (`code/film.py`): alle Kanäle werden pro Frame in NumPy berechnet (Ease-Kurven, Feder-Filter für
   Follow-through/Overshoot, Hopser-Parabeln, Lidschläge, Sakkaden, Atmung, Zittern, Bommel als Feder auf die
   Kopfbeschleunigung) und als lineare Keys pro Frame geschrieben.
6. **Kamera:** 6 Kameras mit Zeitmarken-Schnitten, berechnete Fahrten und Handkamera-Wackeln, Schärfentiefe; die
   Fokusdistanz wird pro Frame aus dem ausgewerteten Rig auf das kameranahe Auge gesetzt (`code/refocus.py`).
7. **Licht und Rendering:** Cycles (CPU), Sonne + Himmel, Augenlicht nur für Glanzpunkte, AgX „Punchy“, Bewegungsunschärfe
   (Shutter 0,5), 7 Samples mit adaptivem Sampling + OpenImageDenoise (Albedo/Normal), 1080 × 1920, PNG 8 bit.
8. **Ton** (`code/sound_mix.py`): 69 Cues, jeder mit seinem Sync-Punkt auf den Bildmoment gelegt; Atmo aus echten
   Aufnahmen; Dialog-Kompressor, Ducking, kurzer Außenhall, Panorama nach Bildposition, True-Peak-Limiter,
   Lautheitsnormalisierung auf −14 LUFS.
9. **Encoding und QC** (`code/encode_qc.sh`): x264 High, 2-Pass, 60 fps CFR, AAC 320 kbit/s, faststart; ffprobe, Lautheit,
   Duplikat-Prüfung, Whisper-Kontrolle des fertigen Mixes.

## 4. Bilder: KI und Referenzen

- **Anzahl KI-generierter Bilder: 0.** Es stand kein kostenloses Bild-KI-Werkzeug zur Verfügung, und kostenpflichtige
  Dienste waren ausgeschlossen. Stattdessen ist alles prozedural modelliert und path-traced.
- Die **Charakter-Referenzen** (`refs/`) sind ebenfalls aus den 3D-Modellen des Films gerendert: Turnaround vorne, 3/4,
  Seite, hinten (orthografisch), 7 bzw. 5 Ausdrücke mit denselben Steuerwerten wie in der Animation, dazu Farbpalette und
  Maße. Damit sind Referenz und Film garantiert konsistent.

## 5. Stimmen (TTS)

| Figur | Modell | Bearbeitung |
|---|---|---|
| Pino | Piper/VITS `de_DE-thorsten_emotional-medium` (Sprecher amused / angry / surprised je nach Satz), über sherpa-onnx 1.12 | Rubberband-Tonhöhe ×1,22, Formanten erhalten |
| Flocke | Piper/VITS `de_DE-kerstin-low` | Rubberband-Tonhöhe ×1,30 (kindlicher) |

Alle Modelle laufen offline und sind kostenlos. Kontrolle mit Whisper small (offline): alle vier Sätze werden in den
Einzelaufnahmen korrekt erkannt. Im fertigen Mix werden P1, P2 und P3 korrekt erkannt (P1 erst nach einer Clip-Gain-Korrektur, siehe 7.3); F1 erkennt
Whisper als „Ist das für Flocker?“ (Atmo unter der zarten Stimme, Signal-Rausch-Abstand ≈ 20 dB; im Dialog-Stem allein korrekt).

## 6. Ton

| Bestandteil | Quelle | Lizenz |
|---|---|---|
| 66 Effekt-Cues (Schritte, Landungen, Klack, Plopp, Whooshes, Stoff, Fisch-Flopp, Schimmer …) | SFX Kit by Wyzowl, über npm `@fastmotion/sfx` | CC0 1.0 |
| Wind (durchgehend; gefiltert auch als Rutsch- und Rollgeräusch) | felix.blume, freesound #217506, über die App „Blanket“ | CC0 1.0 |
| Meer/Wellen | Luftrum, freesound #48412, über „Blanket“ | CC BY 3.0 (Namensnennung: „Luftrum – freesound.org/s/48412“) |
| Dialog | eigene TTS-Takes | – |
| Musik | keine (Vorgabe) | – |

Hinweis: Die Wyzowl-Effekte sind laut Hersteller **physikalisch modellierte, synthetisch erzeugte** Klänge (von Menschen
abgehört und freigegeben), keine Feldaufnahmen. Echte Aufnahmen sind Wind und Meer.

### Mix (gemessen)

| Messung | Wert |
|---|---|
| Integrierte Lautheit Master-WAV (pyloudnorm / ffmpeg ebur128) | −14,01 LUFS / −14,0 LUFS |
| True Peak Master-WAV (4× überabgetastet) | −1,60 dBTP |
| Nach AAC-Encoding (320 kbit/s): Lautheit / True Peak / LRA | −14,0 LUFS / −1,6 dBTP / 5,1 LU |
| Clipping | keins (Sample-Peak −1,6 dBFS) |
| Stems (summieren sich exakt zum Mix) | Dialog −11,8 LUFS · Effekte −19,6 LUFS · Atmo −25,7 LUFS |
| Master-Limiter, maximale Absenkung | 1,8 dB (nur einzelne Transienten) |
| Dialog-Kompressor (3:1, Soft-Knee) / Dialog-Peak-Limiter, max. Absenkung | 6,3 dB / 4,1 dB |
| Clip-Gain | P1: +4 dB auf das kurze „m“ von „mein“ (45 ms), siehe 7.3 |
| Ducking unter Sprache | Effekte −7 dB, Atmo −8 dB |
| Cues | 69 (Liste: `audio/mix/cues.json`, Produktionsskript Kap. 8) |
| Raum | Panorama nach Bildposition (Equal-Power), kurzer Außenhall aus synthetischer Impulsantwort |

## 7. Qualitätskontrolle

### 7.1 Technische Prüfungen (`code/qc.py`, Ergebnis in `renders/qc/qc_report.json`)

| Prüfung | Methode | Ergebnis |
|---|---|---|
| Länge, Frames, fps | ffprobe, `-count_frames` | 15,000 s · 900 Frames · 60/1 – **bestanden** |
| Format | ffprobe | 1080 × 1920, H.264 High L4.2, yuv420p, BT.709 – **bestanden** |
| Bitrate | ffprobe | Video 20,1 Mbit/s (≥ 16) – **bestanden** |
| Audio | ffprobe | AAC-LC 48 kHz, 323 kbit/s – **bestanden** |
| Lautheit / True Peak | ffmpeg ebur128 (True Peak 4×) auf der MP4 | −14,0 LUFS / −1,6 dBTP – **bestanden** |
| Doppelte Frames (Quelle) | PNG-Sequenz: mittlere absolute Differenz zum Vorgängerframe | 900 von 900 Frames verschieden, 0 identische Paare; kleinste Differenz 0,156 (F 745, ruhiger Moment), Median 0,98 – **bestanden** |
| Doppelte Frames (Encode) | ffmpeg `mpdecimate` auf der MP4 | 900 behalten, 0 als Duplikat verworfen – **bestanden** |
| A/V-Synchronität | Stream-Dauern, Startzeiten | Differenz 0 ms – **bestanden** |

### 7.2 Lippensynchronität (`code/qc_lipsync.py`, Ergebnis in `renders/qc/lipsync_report.json`)

Gemessen wird die tatsächlich in der Blend-Datei animierte Kieferöffnung pro Frame gegen die Lautstärke-Hüllkurve des
Dialog-Stems (Kreuzkorrelation über ±12 Frames = ±200 ms).

| Satz | Versatz Bild ↔ Ton | Korrelation | Mund offen in Sprechpausen |
|---|---|---|---|
| P1 „Endlich mein Eis, nur für mich.“ | **0 Frames** | 0,80 | 0 Frames |
| P2 „Nein, mein Eis!“ | **0 Frames** | 0,70 | 0 Frames |
| F1 „Ist das für Flocke?“ | **0 Frames** | 0,88 | 0 Frames |
| P3 „Ein Fisch?! Abgemacht!“ | **0 Frames** | 0,69 | 0 Frames |

### 7.3 Sprachverständlichkeit (Whisper small, offline, auf Ausschnitten der fertigen MP4)

| Satz | Erkannt | Bewertung |
|---|---|---|
| P1 | „Endlich mein Eis, nur für mich.“ | korrekt |
| P2 | „Nein, mein Eis!“ | korrekt |
| F1 | „Ist das für Flocker?“ | Name leicht verfehlt (im Dialog-Stem und im Einzeltake korrekt „Flocke“) |
| P3 | „Ein Fisch abgemacht.“ | korrekt |

Korrektur in dieser Runde: Bei P1 hörte Whisper im Mix zunächst meist „Endlich **ein** Eis“. Ursache: Das „m“ von „mein“
ist im TTS-Take nur ≈ 45 ms lang und geht unter Kompressor und Hall unter. Lösung wie im Dialogschnitt üblich: Clip-Gain
+4 dB nur auf diese 45 ms (`CLIP_GAIN` in `code/sound_mix.py`), danach Mix und Encode neu. Ergebnis: in 6 von 6
unterschiedlich geschnittenen Mix-Ausschnitten „mein“; Lautheit und True Peak unverändert.

### 7.4 Bildkontrolle und Rendering

- Jede Einstellung wurde nach dem Rendern als Kontaktbogen durchgesehen (Schärfe, Fokus auf dem kameranahen Auge,
  Überschneidungen, Schnitte, Lichtsprünge); Übersicht über den ganzen Film: `renders/qc/Kontaktbogen.png` (jeder 30. Frame).
- **Neu gerendert:** Der erste Durchlauf wurde nach 29 Frames abgebrochen, weil die Farbmasken (Bauch/Gesicht) als
  Vertex-Farben in Nahaufnahmen treppig und unscharf waren. Die Masken werden seitdem pro Pixel im Shader berechnet; alle
  900 Frames wurden danach komplett neu gerendert. Ein Test mit Bild-Texturen schied aus: Der Cycles-Texturcache dieser
  Blender-Version (5.3.1 als Python-Modul) las Bilddateien zu hell ein (linear 0,01 wurde ≈ 0,1).
- **Renderzeit** des Enddurchlaufs (Cycles CPU, 4 Kerne, 7 Samples + OIDN): 16 102 s ≈ 4 h 28 min, im Mittel 17,9 s pro
  Frame (13,0–42,5 s).

| Einstellung | Frames | Ø Sekunden pro Frame |
|---|---|---|
| S1 Hook, Großaufnahme | 138 | 22,8 |
| S2 Halbtotale | 195 | 14,4 |
| S3 Nahaufnahme | 108 | 24,7 |
| S4 Kamerafahrt | 183 | 15,6 |
| S5 POV, tiefe Kamera | 120 | 19,0 |
| S6 Zweier-Einstellung | 156 | 15,1 |

## 7a. Abgaben

| Abgabe | Pfad |
|---|---|
| Film | `final/Pino_und_das_Eis_1080x1920_60fps.mp4` |
| Thumbnail (1080 × 1920) | `final/Thumbnail_1080x1920.png`: Frame 359 (S3, Pinos Schreck) mit eigener Kamera näher am Gesicht neu gerendert (128 Samples, ohne Bewegungsunschärfe, 16 bit), Titel und Sprechblase mit Pillow gesetzt (`code/thumbnail.py`) |
| Produktionsskript | `docs/Produktionsskript.md` |
| Charakter-Referenzen | `refs/Pino_Referenz.png`, `refs/Flocke_Referenz.png`, `refs/Groessenvergleich.png` |
| PNG-Sequenz | `renders/Pino_und_das_Eis_PNG_1080x1920_60fps.zip`: 900 PNG (`frames/f0000.png`–`f0899.png`), 1,95 GB, `unzip -t` fehlerfrei. **Nicht im Git-Repository** (GitHub erlaubt höchstens 100 MB pro Datei); liegt nur im Arbeitsverzeichnis und lässt sich mit `code/` neu erzeugen (Rendern ≈ 4,5 h) |
| Technischer Bericht | dieses Dokument |
| Ton-Stems | `audio/mix/` (Mix, Dialog, Effekte, Atmo, Cue-Liste) |

## 8. Grenzen und ehrliche Einschränkungen

- **Render-Samples:** 7 Samples pro Pixel + KI-Denoiser (OIDN), damit 900 Full-HD-Frames auf 4 CPU-Kernen ohne GPU in
  einigen Stunden fertig werden. Feine Strukturen (Strick, Flaum) wirken dadurch weicher als bei 128+ Samples; in
  dunklen, unscharfen Bereichen sind leichte Denoiser-Flecken möglich.
- **Keine KI-Bilder** (siehe 4.) und kein Fell-/Haarsystem: Flaum = Verschiebung + Sheen-Shader.
- **Pinguine haben keine Finger:** Waffel und Fisch sind an den Flossen „angeheftet“ (Parenting), die Übergabe ist ein
  Wechsel zwischen zwei Fisch-Kopien bei F 845.
- **Stimmen:** Flockes Stimme basiert auf einem „low“-Modell (22 kHz, etwas dumpfer). Emotionen kommen aus den
  emotionalen Thorsten-Sprechern und der Tonhöhe; eine Schauspielerleistung ersetzen sie nicht.
- **Lippensynchronität** ist visem-basiert aus der Signalanalyse (keine Phonem-Erkennung mit Zeitstempeln); Kiefer und
  Mundform folgen dem Ton frame-genau, einzelne Konsonanten sind vereinfacht.
- **Effekte** sind modellierte Klänge (siehe 6.), keine eigenen Foley-Aufnahmen.
- Kleine bekannte Bildpunkte: Die Lidränder wirken in manchen Close-ups leicht wie Brillenränder; geschlossene Augen
  wirken als helle Lidkugeln; in S6 ist Flocke überwiegend von der Seite zu sehen; am Anfang von S5 (etwa F 624–690)
  ragt oben links ein weißer, stark unscharfer Fleck ins Bild (Pinos Bommel vor der tiefen Kamera).
- **PNG-ZIP** (1,95 GB) ist wegen der GitHub-Dateigrenze nicht im Repository, siehe 7a.
- **Prüfung durch Hören:** Alle Ton-Prüfungen sind Messungen (Lautheit, Korrelation, Spracherkennung). Ein Abhören
  durch einen Menschen auf Kopfhörer und Handylautsprecher ersetzt das nicht.
