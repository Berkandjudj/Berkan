"""Thumbnail: ein Frame des Films in hoher Qualitaet (mehr Samples, ohne Bewegungsunschaerfe) neu gerendert,
dann Titel per Pillow gesetzt.
Aufruf:  python3 thumbnail.py render FILM.blend FRAME OUT_RAW.png [SAMPLES]
         python3 thumbnail.py compose RAW.png OUT.png "ZEILE OBEN" "ZEILE UNTEN" [BUBBLE_TEXT BX BY [TAIL_X TAIL_Y]]
"""
import sys, os

def render(blend, frame, out, spp=128):
    import bpy
    bpy.ops.wm.open_mainfile(filepath=blend)
    sc = bpy.context.scene
    sc.frame_set(frame)
    if os.environ.get("THUMB_DIST"):          # eigene Kamera: gleiche Blickrichtung wie der Shot, weiter weg, Gesicht ganz im Bild
        from mathutils import Vector
        dist = float(os.environ["THUMB_DIST"]); dz = float(os.environ.get("THUMB_DZ", "0")); who = os.environ.get("THUMB_WHO", "Pino")
        eyes = (bpy.data.objects[who + "_Eye_L"].matrix_world.translation + bpy.data.objects[who + "_Eye_R"].matrix_world.translation) / 2
        shot = sc.camera
        d = (shot.matrix_world.translation - eyes).normalized()
        cd = shot.data.copy(); cd.animation_data_clear()
        cam = bpy.data.objects.new("ThumbCam", cd); sc.collection.objects.link(cam)
        cam.location = eyes + d * dist
        tgt = eyes + Vector((0, 0, dz))
        cam.rotation_euler = (tgt - cam.location).to_track_quat('-Z', 'Y').to_euler()
        cd.lens = float(os.environ.get("THUMB_LENS", cd.lens))
        cd.dof.use_dof = True; cd.dof.focus_distance = dist - 0.05; cd.dof.aperture_fstop = float(os.environ.get("THUMB_F", "2.8"))
        for m in list(sc.timeline_markers):
            m.camera = None
        sc.camera = cam
    cy = sc.cycles
    cy.samples = spp; cy.use_adaptive_sampling = True; cy.adaptive_threshold = 0.01
    sc.render.use_motion_blur = False          # Standbild: gestochen scharf
    sc.render.use_overwrite = True; sc.render.use_placeholder = False
    sc.render.resolution_percentage = int(os.environ.get("THUMB_PCT", "100"))
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_depth = '16'
    sc.render.filepath = os.path.abspath(out)
    bpy.ops.render.render(write_still=True)
    print("WROTE", out)

def compose(raw, out, line1, line2, bubble=None, bx=0, by=0, tail=None):
    from PIL import Image, ImageDraw, ImageFont, ImageFilter
    im = Image.open(raw).convert("RGB")
    W, H = im.size
    # oben leicht abdunkeln, damit der Titel auf hellem Himmel lesbar bleibt
    grad = Image.new("L", (W, H), 0); gd = ImageDraw.Draw(grad)
    for y in range(int(H * 0.30)):
        gd.line([(0, y), (W, y)], fill=int(105 * (1 - y / (H * 0.30)) ** 1.6))
    im = Image.composite(Image.new("RGB", (W, H), (8, 14, 32)), im, grad)
    F = "/usr/share/fonts/opentype/inter/InterDisplay-Black.otf"
    def fit(text, maxw, size):
        while size > 20:
            f = ImageFont.truetype(F, size)
            if f.getbbox(text)[2] <= maxw:
                return f
            size -= 4
        return ImageFont.truetype(F, size)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    f1 = fit(line1, W - 120, 210); f2 = fit(line2, W - 120, 120)
    y = 90
    for text, f, fill in ((line1, f1, (255, 255, 255)), (line2, f2, (255, 214, 92))):
        w = f.getbbox(text)[2]; x = (W - w) // 2
        d.text((x, y), text, font=f, fill=fill, stroke_width=max(6, f.size // 16), stroke_fill=(12, 22, 54))
        y += f.getbbox(text)[3] + 18
    shadow = layer.split()[3].filter(ImageFilter.GaussianBlur(10))
    sh = Image.new("RGBA", (W, H), (0, 0, 0, 0)); sh.putalpha(shadow.point(lambda a: int(a * 0.55)))
    im = im.convert("RGBA"); im.alpha_composite(sh, (0, 10)); im.alpha_composite(layer)
    if bubble:                                   # Sprechblase in Muetzen-Blau mit Spitze zum Schnabel
        b = Image.new("RGBA", (W, H), (0, 0, 0, 0)); bd = ImageDraw.Draw(b)
        fb = fit(bubble, W - 260, 96); bb = fb.getbbox(bubble)
        pw, ph = bb[2] + 90, bb[3] + 70
        x0, y0 = int(bx - pw / 2), int(by - ph / 2)
        blue, navy = (48, 129, 237, 255), (12, 22, 54, 255)
        if tail:
            tx, ty = tail
            poly = [(bx - 60, y0 + 10), (bx + 40, y0 + 10), (tx, ty)]
            bd.polygon(poly, fill=blue, outline=navy, width=7)
        bd.rounded_rectangle([x0, y0, x0 + pw, y0 + ph], radius=ph // 2, fill=blue, outline=navy, width=7)
        if tail:                                 # Naht zwischen Spitze und Blase uebermalen
            bd.polygon([(bx - 52, y0 + 14), (bx + 32, y0 + 14), (tx + (bx - 10 - tx) * 0.15, ty + (y0 - ty) * 0.15)], fill=blue)
        bd.text((x0 + 45, y0 + 30), bubble, font=fb, fill=(255, 255, 255), stroke_width=3, stroke_fill=navy)
        sb = b.split()[3].filter(ImageFilter.GaussianBlur(12))
        sh2 = Image.new("RGBA", (W, H), (0, 0, 0, 0)); sh2.putalpha(sb.point(lambda a: int(a * 0.45)))
        im.alpha_composite(sh2, (0, 12)); im.alpha_composite(b)
    im.convert("RGB").save(out, optimize=True)
    print("WROTE", out, im.size)

if __name__ == "__main__":
    a = sys.argv
    if a[1] == "render":
        render(a[2], int(a[3]), a[4], int(a[5]) if len(a) > 5 else 128)
    else:
        bub = a[6] if len(a) > 6 else None
        tail = (int(a[9]), int(a[10])) if len(a) > 10 else None
        compose(a[2], a[3], a[4], a[5], bub, int(a[7]) if bub else 0, int(a[8]) if bub else 0, tail)
