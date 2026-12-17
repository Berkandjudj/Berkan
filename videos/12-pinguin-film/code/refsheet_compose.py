"""Setzt die gerenderten Referenzbilder zu Charakter-Referenzblaettern zusammen:
Turnaround mit Proportionslinien, Gesichtsausdruecke, Farbpalette (sRGB-Hex), Masse.

Aufruf: python3 refsheet_compose.py RAWDIR OUTDIR
"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw, ImageFont

RAW, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)

# Parameter wie in characters.py (ohne Blender importierbar halten)
import re, ast
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "characters.py")).read()
def pdict(name):
    m = re.search(name + r" = dict\((.*?)\n\)", src, re.S)
    return eval("dict(" + m.group(1) + ")")
PINO, FLOCKE = pdict("PINO"), pdict("FLOCKE")

def font(sz, bold=False):
    for p in (["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"] if bold else []) + \
             ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"]:
        if os.path.exists(p):
            return ImageFont.truetype(p, sz)
    return ImageFont.load_default()

def srgb(c):
    def f(x):
        x = max(0.0, min(1.0, x))
        return 12.92 * x if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055
    return tuple(int(round(f(v) * 255)) for v in c)

BG = (24, 28, 36); FG = (235, 238, 245); MUTED = (150, 160, 178); ACC = (255, 196, 70)

PAL = {
    "Pino": [("Rücken", PINO["back"]), ("Front", PINO["white"]), ("Wangen", PINO["blush"]), ("Iris", PINO["iris"]),
             ("Iris dunkel", PINO["iris_dark"]), ("Schnabel", PINO["beak_col"]), ("Füße", PINO["foot_col"]),
             ("Mütze", (0.03, 0.22, 0.85)), ("Mützenrand", (0.05, 0.32, 0.95)), ("Bommel", (0.93, 0.95, 1.0))],
    "Flocke": [("Flaum", FLOCKE["grey"]), ("Kappe", FLOCKE["back"]), ("Gesicht", FLOCKE["white"]), ("Wangen", FLOCKE["blush"]),
               ("Iris", FLOCKE["iris"]), ("Iris dunkel", FLOCKE["iris_dark"]), ("Schnabel", FLOCKE["beak_col"]),
               ("Füße", FLOCKE["foot_col"]), ("Schopf", (0.02, 0.02, 0.025))],
}
EXPR = {
    "Pino": [("neutral", "Neutral"), ("vorfreude", "Vorfreude"), ("gierig_schnapp", "Gierig – Schnapp!"),
             ("schock", "Schock"), ("entschlossen", "Entschlossen"), ("verliebt_in_den_fisch", "Verliebt (Fisch)"),
             ("gluecklich", "Glücklich")],
    "Flocke": [("neutral", "Neutral"), ("ueberrascht", "Überrascht"), ("unschuldig_fragend", "Unschuldig fragend"),
               ("schlau_zufrieden", "Schlau, zufrieden"), ("geniessen", "Genießen")],
}
INFO = {
    "Pino": ["Junger Pinguin, verfressen, impulsiv, gutmütig",
             "Höhe 0,82 m (mit Mütze ≈ 0,89 m)",
             "Kopf-Ø 0,44 m · Körper-Ø 0,57 m",
             "Kopf : Gesamthöhe ≈ 1 : 1,9 (Kindchenschema)",
             "Augen-Ø 0,136 m, Augenlinie 0,655 m",
             "Stimme: hell, energisch (Thorsten emotional, +22 %)"],
    "Flocke": ["Kaiserpinguin-Küken, klein, schlau, freundlich",
               "Höhe 0,405 m (≈ halb so groß wie Pino)",
               "Kopf-Ø 0,244 m · Körper-Ø 0,316 m",
               "Kopf : Gesamthöhe ≈ 1 : 1,7 (sehr großer Kopf)",
               "Augen-Ø 0,086 m, Augenlinie 0,300 m",
               "Stimme: zart, kindlich (Kerstin, +30 %)"],
}

def sheet(who):
    P = PINO if who == "Pino" else FLOCKE
    W, H = 2400, 1320
    im = Image.new("RGB", (W, H), BG); d = ImageDraw.Draw(im)
    d.text((40, 26), f"{who.upper()} – Charakter-Referenz", font=font(54, True), fill=FG)
    d.text((40, 92), "„Pino und das Eis“ · gerendert aus dem 3D-Modell und Rig des Films (Cycles, orthografische Ansichten)",
           font=font(24), fill=MUTED)
    # Turnaround
    views = [("vorne", "Vorne"), ("dreiviertel", "3/4"), ("seite", "Seite"), ("hinten", "Hinten")]
    tw, th = 380, 500; x0, y0 = 40, 150
    Ht = P["top"] + (0.07 if P["hat"] else 0.03)
    ppm = 1000 / (Ht * 1.18) * (th / 1000)            # Pixel pro Meter im verkleinerten Bild
    zc = Ht / 2
    def yline(z):                                       # Hoehe -> Bildzeile (orthografisch, 6 Grad erhoeht)
        return y0 + th / 2 - (z - zc) * ppm * math.cos(math.radians(6))
    for i, (k, lab) in enumerate(views):
        p = os.path.join(RAW, f"{who}_turn_{k}.png")
        if os.path.exists(p):
            t = Image.open(p).convert("RGB").resize((tw, th), Image.LANCZOS)
            im.paste(t, (x0 + i * (tw + 12), y0))
        d.text((x0 + i * (tw + 12) + 10, y0 + th + 8), lab, font=font(28, True), fill=FG)
    xr = x0 + 4 * (tw + 12) - 12
    guides = [(0.0, "Boden 0"), (P["eye_h"], f"Augenlinie {P['eye_h']:.3f} m".replace(".", ",")),
              (P["head_c"], f"Kopfmitte {P['head_c']:.2f} m".replace(".", ",")),
              (P["top"], f"Scheitel {P['top']:.3f} m".replace(".", ","))]
    for gi, (z, lab) in enumerate(guides):
        y = yline(z)
        for xx in range(x0, xr, 14):
            d.line([(xx, y), (xx + 7, y)], fill=ACC, width=2)
        d.text((xr + 8, y - 22 if gi != 2 else y + 2), lab, font=font(18), fill=ACC)
    # Info
    ix = 1830; iy = 150
    d.text((ix, iy), "Steckbrief", font=font(32, True), fill=FG)
    for j, line in enumerate(INFO[who]):
        d.text((ix, iy + 48 + j * 34), "• " + line, font=font(19), fill=FG)
    # Palette
    py = iy + 290
    d.text((ix, py), "Farbpalette (sRGB)", font=font(32, True), fill=FG)
    for j, (lab, c) in enumerate(PAL[who]):
        col = srgb(c); cx = ix + (j % 2) * 280; cy = py + 50 + (j // 2) * 62
        d.rounded_rectangle([cx, cy, cx + 52, cy + 52], 8, fill=col, outline=(90, 96, 110))
        d.text((cx + 64, cy + 2), lab, font=font(21, True), fill=FG)
        d.text((cx + 64, cy + 28), "#%02X%02X%02X" % col, font=font(19), fill=MUTED)
    # Ausdruecke
    ey = 840
    d.text((40, ey), "Ausdrücke (Steuerwerte aus der Animation: Lider, Unterlid, Pupille, Augenskala, Brauen, Kiefer, Kopf)",
           font=font(28, True), fill=FG)
    ex = EXPR[who]; n = len(ex)
    es = min(320, (W - 80 - (n - 1) * 12) // n)
    for i, (k, lab) in enumerate(ex):
        p = os.path.join(RAW, f"{who}_expr_{k}.png")
        xx = 40 + i * (es + 12); yy = ey + 50
        if os.path.exists(p):
            im.paste(Image.open(p).convert("RGB").resize((es, es), Image.LANCZOS), (xx, yy))
        d.text((xx + 6, yy + es + 8), lab, font=font(23, True), fill=FG)
    out = os.path.join(OUT, f"{who}_Referenz.png"); im.save(out); print(out)

def compare():
    p = os.path.join(RAW, "Beide_groessenvergleich.png")
    if not os.path.exists(p):
        return
    src_im = Image.open(p).convert("RGB")
    sw, sh = 1260, 900; ortho, cz = 1.55, 0.47          # muss zu refsheet.py (Beide) passen
    W, H = 40 + sw + 300, 160 + sh + 40
    im = Image.new("RGB", (W, H), BG); d = ImageDraw.Draw(im)
    d.text((40, 26), "Größenvergleich", font=font(54, True), fill=FG)
    d.text((40, 92), "Pino 0,82 m (≈ 0,89 m mit Mütze) · Flocke 0,405 m", font=font(26), fill=MUTED)
    im.paste(src_im.resize((sw, sh), Image.LANCZOS), (40, 160))
    ppm = sw / ortho
    for z, lab in ((0.0, "0 m"), (0.405, "0,405 m (Flocke)"), (0.82, "0,82 m (Pino)"), (0.89, "0,89 m (Mütze)")):
        y = 160 + sh / 2 - (z - cz) * ppm
        for xx in range(40, 40 + sw, 14):
            d.line([(xx, y), (xx + 7, y)], fill=ACC, width=2)
        d.text((40 + sw + 14, y - 12), lab, font=font(22), fill=ACC)
    out = os.path.join(OUT, "Groessenvergleich.png"); im.save(out); print(out)

for w in ("Pino", "Flocke"):
    sheet(w)
compare()
