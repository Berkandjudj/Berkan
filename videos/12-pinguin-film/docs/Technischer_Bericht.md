# Technischer Bericht – „Pino und das Eis“

Stand: siehe Git-Commit. Alle Angaben wurden gemessen (ffprobe, ffmpeg ebur128, eigene Skripte), nicht geschätzt;
wo etwas nicht erreicht wurde, steht es unter „Grenzen“.

## 1. Endprodukt (gemessen)

FINAL_SPECS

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
Einzelaufnahmen korrekt erkannt. Im fertigen Mix werden P1, P2 und P3 korrekt erkannt; F1 erkennt Whisper als „Ist das für
Flocker?“ (Atmo unter der zarten Stimme, Signal-Rausch-Abstand ≈ 20 dB; im Dialog-Stem allein korrekt).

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
| Master-Limiter, maximale Absenkung | 1,9 dB (nur einzelne Transienten) |
| Dialog-Kompressor (3:1, Soft-Knee) / Dialog-Peak-Limiter, max. Absenkung | 6,4 dB / 4,2 dB |
| Ducking unter Sprache | Effekte −7 dB, Atmo −8 dB |
| Cues | 69 (Liste: `audio/mix/cues.json`, Produktionsskript Kap. 8) |
| Raum | Panorama nach Bildposition (Equal-Power), kurzer Außenhall aus synthetischer Impulsantwort |

## 7. Qualitätskontrolle

QC_RESULTS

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
- Kleine bekannte Bildpunkte: Die Lidränder wirken in manchen Close-ups leicht wie Brillenränder; in S6 ist Flocke
  überwiegend von der Seite zu sehen.
