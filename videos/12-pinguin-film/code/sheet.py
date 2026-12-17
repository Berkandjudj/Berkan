import sys, os, glob
from PIL import Image, ImageDraw
d, out, cols = sys.argv[1], sys.argv[2], int(sys.argv[3])
fs = sorted(glob.glob(os.path.join(d, "p*.png")))
if len(sys.argv) > 4:
    sel = set(int(x) for x in sys.argv[4].split(','))
    fs = [f for f in fs if int(os.path.basename(f)[1:5]) in sel]
ims = [Image.open(f).convert("RGB") for f in fs]
w, h = ims[0].size
rows = (len(ims) + cols - 1) // cols
sh = Image.new("RGB", (cols * w, rows * h), "black")
dr = ImageDraw.Draw(sh)
for i, (im, f) in enumerate(zip(ims, fs)):
    x, y = (i % cols) * w, (i // cols) * h
    sh.paste(im, (x, y))
    fr = int(os.path.basename(f)[1:5])
    dr.rectangle([x, y, x + 92, y + 16], fill="black"); dr.text((x + 3, y + 3), f"{fr} {fr/60:.2f}s", fill="yellow")
sh.save(out)
