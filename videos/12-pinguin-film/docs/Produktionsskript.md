# Pino und das Eis – Produktionsskript

3D-Cartoon-Kurzfilm, Deutsch, 15,000 s, 60 fps (900 Frames), 1080 × 1920 (9:16), keine Musik.

---

## 1. Idee

**Logline:** Ein kleiner Pinguin will sein Erdbeereis ganz allein essen. Beim gierigen Biss fliegt ihm die Kugel davon und
rutscht übers Eis, direkt vor ein winziges Küken. Statt Streit gibt es einen Tausch: Eis gegen Fisch. Am Ende sind beide
glücklich.

**Thema:** Teilen statt festhalten. Was man verliert, kann man gegen etwas tauschen, das einem selbst mehr bedeutet.

**Ton:** warm, schnell, körperlicher Slapstick, ohne Gemeinheit.

## 2. Figuren

| | Pino | Flocke |
|---|---|---|
| Art | junger Adeliepinguin-Typ | Kaiserpinguin-Küken |
| Größe | 0,82 m (mit Mütze ca. 0,89 m) | 0,405 m, also knapp halb so groß |
| Silhouette | Ei-förmiger Körper, großer Kopf, blaue Strickmütze mit weißem Bommel | rundlich, flauschig, schwarzer Schopf |
| Farben | Rücken dunkles Marineblau, Front weiß mit Herz-Haaransatz, rosa Wangen, blaue Iris, orange Schnabel und Füße | grauer Flaum, schwarze Kappe, weiße Gesichtsmaske, braune Iris, dunkler Schnabel |
| Charakter | verfressen, impulsiv, ehrlich, gutmütig | klein, schlau, freundlich, hat einen Plan |
| Stimme | hell, energisch (Thorsten-emotional, +22 % Tonhöhe, Formanten erhalten) | zart, kindlich (Kerstin, +30 % Tonhöhe) |
| Bogen | Gier → Verlust → Verfolgung → großzügiger Tausch | überrascht → fragt höflich → bietet überraschend einen Fisch an |

Details mit Ansichten, Proportionen, Farbpalette und Ausdrücken: `refs/Pino_Referenz.png`, `refs/Flocke_Referenz.png`,
`refs/Groessenvergleich.png`.

## 3. Dramaturgie

| Zeit | Funktion | Inhalt |
|---|---|---|
| 0–2 s | **Hook** | Großaufnahme: Pino hopst mit riesiger Eiswaffel direkt in die Kamera und schaut uns an: „Endlich! Mein Eis, nur für mich!“ |
| 2–5 s | Aufbau | Freudentanz, dann holt er aus, reißt den Schnabel auf und schnappt zu. Ins Leere: Die Kugel löst sich durch den Schwung von der Waffel, fliegt davon, klatscht auf und rutscht weg. |
| 5–9 s | Konflikt | Pino kaut ins Leere, dann der Schreck: „Nein! Mein Eis!“ Sein Blick wird entschlossen. Hechtsprung und Bauchrutscher hinter der Kugel her, mit drei Fußkicks. |
| 9–12 s | Höhepunkt | Die Kugel bleibt genau vor dem kleinen Flocke liegen; Pino bremst knapp davor. Flocke (Point of View, Kugel im Vordergrund): „Ist das für Flocke?“ |
| 12–15 s | **Twist** und Ende | Pino richtet sich auf, als wolle er widersprechen, doch Flocke zieht hinter dem Rücken einen Fisch hervor. Pino: „Ein Fisch?! Abgemacht!“ Er schnappt sich den Fisch und drückt ihn glücklich an sich, Flocke schleckt zufrieden am Eis. |

## 4. Drehbuch (Dialog)

Die Stimmen wurden **vor** der Gesichtsanimation erzeugt; Lippen und Kiefer folgen der Visem-Analyse dieser Takes.

| Start | Ende | Figur | Text | Regie |
|---|---|---|---|---|
| 0,150 s (F 9) | 2,00 s | Pino | „Endlich! Mein Eis, nur für mich!“ | glücklich, verliebt in die Waffel, direkt in die Kamera |
| 5,750 s (F 345) | 7,04 s | Pino | „Nein! Mein Eis!“ | Schock, verzweifelt, laut |
| 10,650 s (F 639) | 11,77 s | Flocke | „Ist das für Flocke?“ | zart, unschuldig, Kopf schief |
| 13,250 s (F 795) | 14,69 s | Pino | „Ein Fisch?! Abgemacht!“ | erst überrascht, dann begeistert |

## 5. Frame-Rechnung

15,000 s × 60 fps = **900 Frames** (0–899). Jedes Bild ist ein eigenständig gerenderter Frame; es gibt keine verdoppelten
oder interpolierten Frames. Schnitte liegen auf ganzen Frames (Zeitmarken mit Kamerabindung in Blender).

| Shot | Zeit | Frames | Anzahl |
|---|---|---|---|
| S1 | 0,000–2,300 s | 0–137 | 138 |
| S2 | 2,300–5,550 s | 138–332 | 195 |
| S3 | 5,550–7,350 s | 333–440 | 108 |
| S4 | 7,350–10,400 s | 441–623 | 183 |
| S5 | 10,400–12,400 s | 624–743 | 120 |
| S6 | 12,400–15,000 s | 744–899 | 156 |
| **Summe** | **15,000 s** | | **900** |

Physik-Schlüsselframes: Kugel löst sich bei F 270 (4,500 s), Aufprall F 280 (4,667 s), Stillstand bei 9,80 s (F 588);
Fisch-Übergabe F 845 (14,083 s).

## 6. Storyboard und Shotliste

Brennweiten beziehen sich auf einen 36-mm-Sensor (vertikal). Alle Kameras haben eine leichte, berechnete Handkamera-Bewegung.
Die Schärfe liegt pro Frame auf dem kameranahen Auge der Hauptfigur (aus dem ausgewerteten Rig berechnet).

### S1 – Hook, Großaufnahme (0,00–2,30 s, F 0–137)
- **Kamera:** 40 mm, f/2,4, langsame Ranfahrt und Schwenk nach links, Augenhöhe.
- **Bild:** Pino füllt das Bild, Waffel in der rechten Flosse, Meer und Eisberge unscharf im Hintergrund.
- **Animation:** Mini-Hopser mit Squash and Stretch (Landung 0,12 s, zweiter Hopser bis 0,62 s), Atmung, Augenkontakt mit
  Sakkaden, Lidschlag 1,02 s, Kopf neigt sich verliebt zur Waffel (Flosse an die Wange), Bommel schwingt nach
  (Feder-Simulation), Lippensynchronität zu Satz 1.
- **Ton:** Landung im Schnee, Mützenrascheln, Dialog P1, Wind und Meer.

### S2 – Halbtotale: Tanz und Schnapp! (2,30–5,55 s, F 138–332)
- **Kamera:** 30 mm, f/4, leichte Fahrt.
- **Animation:** Freudentanz mit Tippelschritten (2,5 Hz), Hüftschwung, Winken. **Antizipation:** Ausholen nach hinten (3,9 s),
  Augen zu, Schnabel weit auf (3,70–3,98 s). **Aktion:** Vorstoß, Schnabel schnappt bei 4,535 s zu. Die Kugel löst sich
  durch Trägheit (F 270), fliegt ballistisch, klatscht mit Squash auf (F 280), springt zweimal nach und rutscht/rollt mit
  Reibung davon. **Follow-through:** Kauen ins Leere (4,6–5,16 s).
- **Ton:** fünf Schritte, Stoff, Spannungs-Whoosh, Schnabel-Klack, Kugel-Zip, Aufprall mit Plopp, zwei Nachhopser,
  Kau-Klacks, Rutschgeräusch der Kugel.

### S3 – Reaktion, Nahaufnahme (5,55–7,35 s, F 333–440)
- **Kamera:** 40 mm, f/2,6, Push-in.
- **Animation:** Schock: Augen weiten sich (Augenskala 1,14, Pupillen klein), Brauen hoch und besorgt, Flossen fliegen hoch,
  Zittern (8 Hz), Lippensynchronität „Nein! Mein Eis!“. Ab 7,1 s Wechsel zu entschlossen: Brauen runter, Lider halb.
- **Ton:** Pop beim Augenaufreißen, Flossen-Swish, Dialog P2.

### S4 – Seitliche Kamerafahrt: Bauchrutscher (7,35–10,40 s, F 441–623)
- **Kamera:** 27 mm, f/4, Fahrt parallel zur Bewegung (folgt 86 % Pino, 14 % Kugel), tief.
- **Animation:** Antizipation (Hocke, Squash 0,82), Absprung, Hechtsprung in Bogenbahn, Bauchlandung mit Squash, abbremsendes
  Rutschen mit drei Fußkicks (8,28 / 8,73 / 9,18 s), Flossenschlag (6 Hz), Flossen nach vorn zum Bremsen, Stopp mit
  Nachfedern (10,15 s). Die Kugel stoppt bei 9,80 s vor Flocke, Flocke zuckt zusammen.
- **Ton:** Absprung, Whoosh, Bauchlandung, Rutschgeräusch (Hüllkurve = Geschwindigkeit), Kicks, Brems-Zip, Stopp, Pop für Flocke.

### S5 – Point of View: Flocke, tiefe Kamera (10,40–12,40 s, F 624–743)
- **Kamera:** 40 mm, f/2,8, auf Höhe der Kugel; Kugel unscharf im Vordergrund, Flocke scharf.
- **Animation:** Flocke legt den Kopf schief, große Pupillen, leichtes Wiegen, Lippensynchronität „Ist das für Flocke?“.
- **Ton:** Dialog F1, leises Flaum-Rascheln, ruhigere Atmo (Bodennähe).

### S6 – Zweier-Einstellung: Twist und Ende (12,40–15,00 s, F 744–899)
- **Kamera:** 24 mm, f/3,2, diagonal; Pino links, Flocke rechts.
- **Animation:** Pino richtet sich auf (12,45–12,92 s). **Twist:** Flocke zieht den Fisch blitzschnell hinter dem Rücken
  hervor (12,95–13,16 s), Mini-Hopser, Fisch biegt sich (Flop). Pinos Augen leuchten (Pupillen 0,31, Augen 1,18), Hopser nach
  vorn, Griff und Übergabe (F 845), Pino drückt den Fisch an sich (Augen glücklich zu), Flocke tippelt zur Kugel und schleckt.
- **Ton:** Swish, nasser Fisch-Flopp, Schimmer, Hopser, Griff, Schritte, Schlecken; Dialog P3.

## 7. Animationsprinzipien (Umsetzung)

- **Squash and Stretch:** Körper-Skalierung mit Volumenerhalt (x und z = 1/√y) bei jeder Landung, beim Schnapp, beim Stopp;
  Kugel-Squash beim Aufprall (gedämpfte Schwingung).
- **Antizipation:** Ausholen vor dem Schnapp, Hocke vor dem Sprung, Flossen nach vorn vor dem Bremsen.
- **Follow-through und Overlap:** Feder-Filter zweiter Ordnung auf allen Kanälen (Überschwingen), Bommel, Schopf und Flossen
  schwingen nach.
- **Easing:** Ease-in/out für alle Schlüsselposen; lineare Keys pro Frame (keine Bézier-Überschwinger).
- **Arcs:** parabelförmige Hopser und Sprungbahnen, ballistischer Kugelflug.
- **Secondary Action:** Atmung, Lidschläge, Augen-Sakkaden, Wangen, Zittern, Kauen.
- **Timing und Staging:** Close-up für Emotion (S1, S3, S5), Totale für Action (S2, S4), Zweier für die Auflösung (S6).

## 8. Ton-Cueliste

Zeit = Sync-Moment im Bild (Kontakt, schnellster Punkt einer Bewegung). Quelle der Effekte: SFX Kit by Wyzowl (CC0).
Wind: felix.blume (CC0). Wellen: Luftrum (CC BY 3.0). Keine Musik.

| Zeit | Frame | Sound | Bild | Quelle |
|---|---|---|---|---|
| 0.000 s | 0 | Wind (Aufnahme) | durchgehend | felix.blume, freesound #217506 (CC0) |
| 0.000 s | 0 | Meer/Wellen (Aufnahme, Ausschnitt ab 58.0 s) | durchgehend | Luftrum, freesound #48412 (CC BY 3.0) |
| 0.100 s | 6 | foley-fabric-touch | Muetze/Bommel wippt | SFX Kit by Wyzowl (CC0) |
| 0.120 s | 7 | impact-light-soft | Pino landet nach Mini-Hopser (Hook) | SFX Kit by Wyzowl (CC0) |
| 0.150 s | 9 | voice P1 | Dialog | TTS |
| 0.620 s | 37 | impact-light-soft | zweiter Hopser landet | SFX Kit by Wyzowl (CC0) |
| 1.020 s | 61 | foley-fabric-slide | Flipper ans Gesicht, Kopf neigen | SFX Kit by Wyzowl (CC0) |
| 2.350 s | 141 | foley-fabric-slide | Flipper winken (Tanz) | SFX Kit by Wyzowl (CC0) |
| 2.500 s | 150 | impact-light-soft | Tippelschritt im Schnee | SFX Kit by Wyzowl (CC0) |
| 2.504 s | 150 | foley-paper-touch | Schnee knirscht leise | SFX Kit by Wyzowl (CC0) |
| 2.700 s | 162 | impact-light-soft | Tippelschritt im Schnee | SFX Kit by Wyzowl (CC0) |
| 2.704 s | 162 | foley-paper-touch | Schnee knirscht leise | SFX Kit by Wyzowl (CC0) |
| 2.900 s | 174 | impact-light-soft | Tippelschritt im Schnee | SFX Kit by Wyzowl (CC0) |
| 2.904 s | 174 | foley-paper-touch | Schnee knirscht leise | SFX Kit by Wyzowl (CC0) |
| 3.100 s | 186 | impact-light-soft | Tippelschritt im Schnee | SFX Kit by Wyzowl (CC0) |
| 3.104 s | 186 | foley-paper-touch | Schnee knirscht leise | SFX Kit by Wyzowl (CC0) |
| 3.250 s | 195 | impact-light-soft | Tippelschritt im Schnee | SFX Kit by Wyzowl (CC0) |
| 3.254 s | 195 | foley-paper-touch | Schnee knirscht leise | SFX Kit by Wyzowl (CC0) |
| 3.620 s | 217 | foley-fabric-slide | Ausholen, Waffel hoch | SFX Kit by Wyzowl (CC0) |
| 4.460 s | 268 | swish-medium | Vorstoss mit dem Schnabel | SFX Kit by Wyzowl (CC0) |
| 4.500 s | 270 | zip-out-soft | Eiskugel loest sich, fliegt davon | SFX Kit by Wyzowl (CC0) |
| 4.530 s | 272 | reverse-whoosh-short-soft | Spannung bis zum Schnapp | SFX Kit by Wyzowl (CC0) |
| 4.535 s | 272 | foley-wood-touch | Schnabel schnappt ins Leere | SFX Kit by Wyzowl (CC0) |
| 4.537 s | 272 | impact-light-firm | Schnabel-Klack (Schicht) | SFX Kit by Wyzowl (CC0) |
| 4.667 s | 280 | impact-medium-soft | Kugel klatscht in den Schnee (Frame 280) | SFX Kit by Wyzowl (CC0) |
| 4.670 s | 280 | pop-large-bubble | cartoonhafter Plopp | SFX Kit by Wyzowl (CC0) |
| 4.779 s | 287 | impact-light-soft | Kugel springt nach | SFX Kit by Wyzowl (CC0) |
| 4.780 s | 287 | foley-plastic-touch | Kauen ins Leere | SFX Kit by Wyzowl (CC0) |
| 4.810 s | 289 | Kugel rutscht/rollt (Windaufnahme, gefiltert) | 4.81-9.80 s, abbremsend | felix.blume (CC0) |
| 4.813 s | 289 | impact-light-soft | zweiter kleiner Hopser | SFX Kit by Wyzowl (CC0) |
| 4.980 s | 299 | foley-plastic-touch | Kauen ins Leere | SFX Kit by Wyzowl (CC0) |
| 5.160 s | 310 | foley-plastic-touch | Kauen ins Leere | SFX Kit by Wyzowl (CC0) |
| 5.600 s | 336 | pop-medium-in | Augen weiten sich | SFX Kit by Wyzowl (CC0) |
| 5.660 s | 340 | swish-soft | Flipper fliegen hoch | SFX Kit by Wyzowl (CC0) |
| 5.750 s | 345 | voice P2 | Dialog | TTS |
| 7.640 s | 458 | foley-fabric-touch | in die Hocke (Antizipation) | SFX Kit by Wyzowl (CC0) |
| 7.720 s | 463 | impact-light-soft | Absprung | SFX Kit by Wyzowl (CC0) |
| 7.880 s | 473 | whoosh-medium-medium | Hechtsprung | SFX Kit by Wyzowl (CC0) |
| 8.040 s | 482 | Bauchrutschen (Windaufnahme, gefiltert, Huellkurve = Tempo) | Rutschen 8.04-10.15 s | felix.blume (CC0) |
| 8.045 s | 483 | impact-heavy-soft | Bauchlandung | SFX Kit by Wyzowl (CC0) |
| 8.050 s | 483 | foley-paper-touch | Schnee staubt | SFX Kit by Wyzowl (CC0) |
| 8.300 s | 498 | impact-light-soft | Fuss-Kick | SFX Kit by Wyzowl (CC0) |
| 8.310 s | 499 | foley-paper-touch | Kick-Schnee | SFX Kit by Wyzowl (CC0) |
| 8.750 s | 525 | impact-light-soft | Fuss-Kick | SFX Kit by Wyzowl (CC0) |
| 8.760 s | 526 | foley-paper-touch | Kick-Schnee | SFX Kit by Wyzowl (CC0) |
| 9.200 s | 552 | impact-light-soft | Fuss-Kick | SFX Kit by Wyzowl (CC0) |
| 9.210 s | 553 | foley-paper-touch | Kick-Schnee | SFX Kit by Wyzowl (CC0) |
| 9.720 s | 583 | swish-soft | Flipper nach vorn zum Bremsen | SFX Kit by Wyzowl (CC0) |
| 9.930 s | 596 | pop-small-in | Flocke zuckt zusammen (Kugel stoppt) | SFX Kit by Wyzowl (CC0) |
| 10.150 s | 609 | zip-in-medium | Bremsen bis zum Stillstand | SFX Kit by Wyzowl (CC0) |
| 10.150 s | 609 | impact-medium-soft | Stopp | SFX Kit by Wyzowl (CC0) |
| 10.650 s | 639 | voice F1 | Dialog | TTS |
| 10.850 s | 651 | foley-fabric-touch | Flocke neigt den Kopf (Flaum) | SFX Kit by Wyzowl (CC0) |
| 12.500 s | 750 | foley-fabric-slide | Pino richtet sich auf | SFX Kit by Wyzowl (CC0) |
| 12.920 s | 775 | impact-light-soft | Pino steht | SFX Kit by Wyzowl (CC0) |
| 13.080 s | 785 | swish-medium | Flocke zieht den Fisch hervor | SFX Kit by Wyzowl (CC0) |
| 13.160 s | 790 | pop-large-bubble | nasser Fisch-Flopp | SFX Kit by Wyzowl (CC0) |
| 13.160 s | 790 | shimmer-short-soft | Enthuellung | SFX Kit by Wyzowl (CC0) |
| 13.180 s | 791 | impact-light-soft | Flocke hopst (klein) | SFX Kit by Wyzowl (CC0) |
| 13.250 s | 795 | voice P3 | Dialog | TTS |
| 13.980 s | 839 | impact-light-soft | Pino hopst zum Fisch | SFX Kit by Wyzowl (CC0) |
| 14.080 s | 845 | pop-medium-bubble | Fisch wechselt den Besitzer | SFX Kit by Wyzowl (CC0) |
| 14.080 s | 845 | impact-light-soft | Griff | SFX Kit by Wyzowl (CC0) |
| 14.260 s | 856 | impact-light-soft | Flocke hopst | SFX Kit by Wyzowl (CC0) |
| 14.450 s | 867 | impact-light-soft | Flocke Schritt zur Kugel | SFX Kit by Wyzowl (CC0) |
| 14.640 s | 878 | pop-small-bubble | Flocke schleckt | SFX Kit by Wyzowl (CC0) |
| 14.700 s | 882 | foley-fabric-touch | Muetze wippt | SFX Kit by Wyzowl (CC0) |
| 14.720 s | 883 | impact-light-soft | Pino huepft vor Freude | SFX Kit by Wyzowl (CC0) |
| 14.965 s | 898 | pop-small-bubble | Flocke schleckt | SFX Kit by Wyzowl (CC0) |

Mischung: Dialog-Kompressor (3:1) und Spitzenbegrenzer; Effekte und Atmo werden unter Sprache automatisch abgesenkt
(Effekte −7 dB, Atmo −8 dB). Kurzer Außenraum-Hall, Stereo-Panorama nach Bildposition, True-Peak-Limiter.
Ergebnis: −14,0 LUFS integriert, −1,6 dBTP.

## 9. Abgabe und Kontrolle

- Film: `final/Pino_und_das_Eis_1080x1920_60fps.mp4` (15,000 s, 900 Frames, 60 fps, 1080 × 1920, H.264 20,1 Mbit/s,
  AAC 48 kHz 320 kbit/s, −14,0 LUFS, −1,6 dBTP).
- Thumbnail: `final/Thumbnail_1080x1920.png` (Frame 359 aus S3, eigene Kamera, `code/thumbnail.py`).
- Charakter-Referenzen: `refs/` (aus den Filmmodellen gerendert, `code/refsheet.py`, `code/refsheet_compose.py`).
- Kontrolle: `code/qc.py` (Technik), `code/qc_lipsync.py` (Kiefer ↔ Ton), Kontaktbogen `renders/qc/Kontaktbogen.png`;
  Ergebnisse im technischen Bericht, Kapitel 7.
