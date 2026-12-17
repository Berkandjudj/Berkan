"""Charakter-Referenzen: Turnaround (vorne, 3/4, Seite, hinten, orthografisch) und Gesichtsausdruecke,
gerendert direkt aus den 3D-Modellen und Rigs des Films (gleiche Materialien, gleiche Steuerwerte wie in der Animation).

Aufruf: python3 refsheet.py OUTDIR [Pino|Flocke|Beide]
"""
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
from mathutils import Vector
from util import *
import characters as C

OUT = sys.argv[-2]; WHO = sys.argv[-1]
os.makedirs(OUT, exist_ok=True)

def studio(sc):
    w = bpy.data.worlds.new("Studio"); sc.world = w
    bg = w.node_tree.nodes["Background"]; bg.inputs[0].default_value = (0.42, 0.52, 0.66, 1); bg.inputs[1].default_value = 0.30
    for name, loc, en, size, col in (("Key", (-2.2, -3.0, 3.2), 230, 2.2, (1.0, 0.95, 0.88)),
                                     ("Fill", (3.0, -2.2, 1.4), 55, 2.5, (0.85, 0.92, 1.0)),
                                     ("Rim", (1.6, 3.2, 2.6), 220, 1.5, (0.9, 0.95, 1.0))):
        L = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA')); link(L)
        L.data.energy = en; L.data.size = size; L.data.color = col; L.location = loc
        d = Vector((0, 0, 0.35)) - Vector(loc); L.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.mesh.primitive_plane_add(size=30)
    fl = bpy.context.object; fl.name = "Floor"
    fl.data.materials.append(principled("FloorMat", (0.78, 0.82, 0.88), 0.85))
    sc.render.engine = 'CYCLES'; cy = sc.cycles
    cy.device = 'CPU'; cy.samples = 20; cy.use_denoising = True; cy.denoiser = 'OPENIMAGEDENOISE'
    cy.max_bounces = 4; cy.diffuse_bounces = 2; cy.glossy_bounces = 2
    sc.render.threads_mode = 'FIXED'; sc.render.threads = 2
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Punchy'
    sc.render.film_transparent = False

def pose(R, lid=1.0, squint=0.2, pupil=None, eye_scale=1.0, jaw=0.0, wide=1.0, brow_raise=0.008, brow_ang=0.1,
         head=(0, 0, 0), body=(0, 0, 0), squash=1.0, flips=((0.15, 0.35, 0), (0.15, 0.35, 0))):
    """Gleiche Abbildung der Steuerwerte wie film.apply_channels (ein einzelner Frame)."""
    up = 0.95 + (-1.25 - 0.95) * lid
    lo = min(1.45 + (0.25 - 1.45) * squint, 0.85 + 1.5 * lid)
    for e in ("eyeL", "eyeR"):
        E = R[e]; E["lid_up"].rotation_euler.x = up; E["lid_lo"].rotation_euler.x = lo
        E["sock"].scale = (eye_scale,) * 3
    R["mats"]["eye"].node_tree.nodes["pupil"].outputs[0].default_value = pupil if pupil is not None else R["P"]["pupil"]
    R["beak"]["jaw"].rotation_euler.x = jaw; R["beak"]["piv"].scale.x = wide
    if "browL" in R:
        for side, k in ((1, "browL"), (-1, "browR")):
            R[k].location.z = brow_raise; R[k].rotation_euler.y = -side * brow_ang
    pb = R["arm"].pose.bones
    pb["head"].rotation_euler = head; pb["body"].rotation_euler = body
    pb["body"].scale = (1 / math.sqrt(squash), squash, 1 / math.sqrt(squash))
    for side, key, (fwd, out, tw) in ((1, "flipL", flips[0]), (-1, "flipR", flips[1])):
        R[key]["piv"].rotation_euler = (-fwd, -side * out, side * tw)

def camera(sc, loc, tgt, ortho=None, lens=85):
    cd = bpy.data.cameras.get("RefCam") or bpy.data.cameras.new("RefCam")
    cam = bpy.data.objects.get("RefCam")
    if cam is None:
        cam = bpy.data.objects.new("RefCam", cd); link(cam)
    if ortho:
        cd.type = 'ORTHO'; cd.ortho_scale = ortho
    else:
        cd.type = 'PERSP'; cd.lens = lens
    cd.sensor_fit = 'AUTO'; cd.clip_start = 0.01; cd.clip_end = 100
    cam.location = loc
    cam.rotation_euler = (Vector(tgt) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = cam
    return cam

def render(sc, path, w, h):
    sc.render.resolution_x = w; sc.render.resolution_y = h; sc.render.resolution_percentage = 100
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("WROTE", path, flush=True)

EXPR = {
    "Pino": [
        ("neutral", dict()),
        ("vorfreude", dict(lid=0.9, squint=0.65, brow_ang=0.12, brow_raise=0.006, jaw=0.18, head=(0.1, 0, -0.15), pupil=0.25)),
        ("gierig_schnapp", dict(lid=0.0, squint=0.8, jaw=0.95, brow_raise=0.012, brow_ang=0.0, head=(0.22, 0, 0))),
        ("schock", dict(lid=1.28, squint=0.0, pupil=0.13, eye_scale=1.14, brow_raise=0.018, brow_ang=0.35, jaw=0.45)),
        ("entschlossen", dict(lid=0.72, squint=0.35, brow_raise=-0.008, brow_ang=-0.45, jaw=0.0, head=(-0.08, 0, 0))),
        ("verliebt_in_den_fisch", dict(lid=1.35, squint=0.45, pupil=0.31, eye_scale=1.18, brow_raise=0.02, brow_ang=0.15, jaw=0.3)),
        ("gluecklich", dict(lid=0.0, squint=0.9, jaw=0.25, head=(0.05, 0, -0.2), brow_ang=0.2)),
    ],
    "Flocke": [
        ("neutral", dict(squint=0.15)),
        ("ueberrascht", dict(lid=1.3, squint=0.0, eye_scale=1.12, pupil=0.2, jaw=0.3)),
        ("unschuldig_fragend", dict(lid=1.15, squint=0.0, pupil=0.3, eye_scale=1.05, jaw=0.2, head=(0.1, 0, 0.24))),
        ("schlau_zufrieden", dict(lid=1.0, squint=0.55, jaw=0.35, head=(0.05, 0, -0.1))),
        ("geniessen", dict(lid=0.0, squint=0.9, jaw=0.45, head=(0.3, 0, 0.1))),
    ],
}

def turnaround(sc, R, tag):
    P = R["P"]; H = P["top"] + (0.07 if P["hat"] else 0.03)
    tgt = (0, 0, H / 2); dist = 4.0
    for view, az in (("vorne", 0), ("dreiviertel", 40), ("seite", 90), ("hinten", 180)):
        a = math.radians(az)
        el = math.radians(6)                     # leicht erhoeht: Boden + Kontaktschatten sichtbar, Proportionen ~unveraendert
        loc = (dist * math.cos(el) * math.sin(a), -dist * math.cos(el) * math.cos(a), H / 2 + dist * math.sin(el))
        camera(sc, loc, tgt, ortho=H * 1.18)
        R["look"].location = loc if az < 60 else (0, -3, P["eye_h"])
        pose(R)
        render(sc, os.path.join(OUT, f"{tag}_turn_{view}.png"), 760, 1000)

def expressions(sc, R, tag):
    P = R["P"]; k = P["top"] / 0.82; hz = P["head_c"] + 0.06 * k
    d = 1.30 * k + 0.32; az = math.radians(32)         # 3/4-Blick: Schnabelprofil und offener Kiefer lesbar
    loc = (math.sin(az) * d, -math.cos(az) * d, hz + 0.04 * k)
    for name, kw in EXPR[tag]:
        camera(sc, loc, (0, 0, hz), lens=85 if tag == "Pino" else 95)
        R["look"].location = loc
        pose(R, **kw)
        render(sc, os.path.join(OUT, f"{tag}_expr_{name}.png"), 640, 640)

clear_scene()
sc = bpy.context.scene
studio(sc)
if WHO == "Test":
    R = C.build_character(C.PINO)
    loc = (0.55, -1.2, 0.68); R["look"].location = loc; pose(R, **dict(EXPR["Pino"])["gierig_schnapp"])
    camera(sc, loc, (0, 0, 0.64), lens=85); render(sc, os.path.join(OUT, "test.png"), 400, 400)
elif WHO.split(":")[0] in ("Pino", "Flocke"):
    who = WHO.split(":")[0]
    R = C.build_character(C.PINO if who == "Pino" else C.FLOCKE)
    if not WHO.endswith(":expr"):
        turnaround(sc, R, who)
    expressions(sc, R, who)
else:   # Groessenvergleich
    pino = C.build_character(C.PINO); fl = C.build_character(C.FLOCKE)
    pino["arm"].location = (-0.36, 0, 0); fl["arm"].location = (0.36, 0, 0)
    pose(pino, squint=0.3); pose(fl, squint=0.2)
    loc = (0, -5, 0.47)
    camera(sc, loc, (0, 0, 0.47), ortho=1.55)
    pino["look"].location = loc; fl["look"].location = loc
    render(sc, os.path.join(OUT, "Beide_groessenvergleich.png"), 1400, 1000)
