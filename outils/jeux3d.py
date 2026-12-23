"""Pièces et objets 3D de la salle de jeux Star Barbershop.

blender -b --factory-startup -P outils/jeux3d.py -- pieces   -> image/jeux/pieces.glb
blender -b --factory-startup -P outils/jeux3d.py -- rendus [noms...] -> <sortie>/*.png
Sortie des rendus : variable RENDUS (sinon dossier temporaire de Blender).
"""
import bpy, bmesh, math, os, sys
from mathutils import Vector, Matrix

ICI = os.path.dirname(os.path.abspath(__file__))
RACINE = os.path.dirname(ICI)
SORTIE = os.environ.get("RENDUS") or bpy.app.tempdir
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["pieces"]
SEG = 32 if args[0] == "pieces" else 72

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene

# ---------- matières ----------
COUL = {  # couleur sRGB, métal, rugosité
    "camp": ("#efe3c8", 0, .28), "metal": ("#d9a93a", 1, .22), "acier": ("#cfd3d8", 1, .18),
    "rouge": ("#a81722", 0, .3), "poils": ("#c9ae86", 0, .85), "noir": ("#131316", 0, .25),
    "cuir": ("#5a1a1c", 0, .45), "bleu": ("#1f3f8f", 0, .3), "creme": ("#f0e6d0", 0, .5),
    "vert": ("#2f8f55", 0, .3), "ambre": ("#8a4a12", 0, .12), "eau": ("#4aa3d8", 0, .08),
    "bois": ("#3a2114", 0, .4), "mousse": ("#ffffff", 0, .7),
}
def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c] + [1]
def mat(nom):
    m = bpy.data.materials.get(nom)
    if not m:
        m = bpy.data.materials.new(nom); m.use_nodes = True
        b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        c, me, r = COUL[nom]
        b.inputs["Base Color"].default_value = lin(c)
        b.inputs["Metallic"].default_value = me
        b.inputs["Roughness"].default_value = r
        if not me and r < .5: b.inputs["Coat Weight"].default_value = .5
    return m

# ---------- primitives ----------
def objet(nom, bm, m, lisse=True, angle=40):
    me = bpy.data.meshes.new(nom); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(nom, me); S.collection.objects.link(o)
    for x in ([m] if isinstance(m, str) else m): me.materials.append(mat(x))
    if lisse: me.shade_smooth(); me.set_sharp_from_angle(angle=math.radians(angle))
    return o
def tour(profil, m, seg=None):
    """Solide de révolution : profil [(rayon, z)...]"""
    seg = seg or SEG; bm = bmesh.new(); rs = []
    for r, z in profil:
        rs.append([bm.verts.new((0, 0, z))] if r < 1e-5 else
                  [bm.verts.new((r * math.cos(2 * math.pi * i / seg), r * math.sin(2 * math.pi * i / seg), z)) for i in range(seg)])
    for a, b in zip(rs, rs[1:]):
        for i in range(seg):
            j = (i + 1) % seg
            f = [a[i % len(a)], a[j % len(a)], b[j % len(b)], b[i % len(b)]]
            f = list(dict.fromkeys(f))
            if len(f) > 2: bm.faces.new(f)
    for r in (rs[0], rs[-1]):
        if len(r) > 1: bm.faces.new(r)
    return objet("t", bm, m)
def boite(x, y, z, m, b=.03, pos=(0, 0, 0), rot=(0, 0, 0)):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.scale(bm, vec=(x, y, z), verts=bm.verts)
    if b: bmesh.ops.bevel(bm, geom=bm.edges, offset=b, segments=2 if SEG < 40 else 4, affect="EDGES", profile=.5)
    return place(objet("b", bm, m), pos, rot)
def boule(r, m, pos=(0, 0, 0)):
    n = 10 if SEG < 40 else 24
    return place(tour([(r * math.sin(math.pi * i / n), -r * math.cos(math.pi * i / n)) for i in range(n + 1)], m, SEG // 2 if SEG < 40 else SEG), pos)
def tore(R, r, m, pos=(0, 0, 0), rot=(0, 0, 0), sx=1):
    n = 10 if SEG < 40 else 20; bm = bmesh.new(); k = SEG
    v = [[bm.verts.new(((R + r * math.cos(2 * math.pi * j / n)) * math.cos(2 * math.pi * i / k) * sx,
                        (R + r * math.cos(2 * math.pi * j / n)) * math.sin(2 * math.pi * i / k),
                        r * math.sin(2 * math.pi * j / n))) for j in range(n)] for i in range(k)]
    for i in range(k):
        for j in range(n): bm.faces.new((v[i][j], v[(i + 1) % k][j], v[(i + 1) % k][(j + 1) % n], v[i][(j + 1) % n]))
    return place(objet("o", bm, m), pos, rot)
def plaque(pts, ep, m, b=.008, pos=(0, 0, 0), rot=(0, 0, 0)):
    """Contour (x, z) extrudé en y, arêtes adoucies."""
    bm = bmesh.new(); vs = [bm.verts.new((x, -ep / 2, z)) for x, z in pts]; f = bm.faces.new(vs)
    e = bmesh.ops.extrude_face_region(bm, geom=[f])
    bmesh.ops.translate(bm, vec=(0, ep, 0), verts=[g for g in e["geom"] if isinstance(g, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if b:
        bords = [x for x in bm.edges if abs(x.verts[0].co.y - x.verts[1].co.y) < 1e-6]
        bmesh.ops.bevel(bm, geom=bords, offset=b, segments=1 if SEG < 40 else 3, affect="EDGES", profile=.5)
    return place(objet("p", bm, m, angle=35), pos, rot)
def tube(pts, r, m, pos=(0, 0, 0), rot=(0, 0, 0)):
    c = bpy.data.curves.new("c", "CURVE"); c.dimensions = "3D"; c.bevel_depth = r; c.bevel_resolution = 2; c.use_fill_caps = True
    s = c.splines.new("POLY"); s.points.add(len(pts) - 1)
    for p, q in zip(s.points, pts): p.co = (*q, 1)
    t = bpy.data.objects.new("c", c); S.collection.objects.link(t); bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(t.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(t); me.materials.clear(); me.materials.append(mat(m)); me.shade_smooth()
    o = bpy.data.objects.new("u", me); S.collection.objects.link(o)
    return place(o, pos, rot)
def texte(t, taille, m, pos=(0, 0, 0), rot=(math.pi / 2, 0, 0), ep=.03):
    c = bpy.data.curves.new("x", "FONT"); c.body = t; c.size = taille; c.extrude = ep; c.bevel_depth = .006
    c.align_x = "CENTER"; c.align_y = "CENTER"
    f = "C:/Windows/Fonts/timesbd.ttf"
    if os.path.exists(f): c.font = bpy.data.fonts.load(f, check_existing=True)
    c.materials.append(mat(m)); o = bpy.data.objects.new("x", c); S.collection.objects.link(o)
    return place(o, pos, rot)
def place(o, pos=(0, 0, 0), rot=(0, 0, 0), ech=1):
    M = Matrix.Translation(pos) @ (Matrix.Rotation(rot[2], 4, "Z") @ Matrix.Rotation(rot[1], 4, "Y") @ Matrix.Rotation(rot[0], 4, "X")) @ Matrix.Scale(ech, 4)
    if o.type == "MESH": o.data.transform(M)
    else: o.matrix_world = M @ o.matrix_world
    return o
def groupe(obs, pos=(0, 0, 0), rot=(0, 0, 0), ech=1):
    for o in obs: place(o, pos, rot, ech)
    return obs
def etoile(R, r, n=5):
    return [((R if i % 2 == 0 else r) * math.sin(math.pi * i / n), (R if i % 2 == 0 else r) * math.cos(math.pi * i / n)) for i in range(2 * n)]
def lisser(p, ferme=True, n=1):
    """Chaikin : arrondit un contour ou un profil."""
    for _ in range(n if SEG < 40 else n + 1):
        q = [] if ferme else [p[0]]
        for a, b in zip(p, p[1:] + p[:1] if ferme else p[1:]):
            q += [(a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25), (a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75)]
        p = q if ferme else q + [p[-1]]
    return p
def poils(profil, z0):
    """Touffe de blaireau : révolution légèrement cannelée."""
    o = tour(lisser(profil, False), "poils", 48 if SEG < 40 else 144)
    for v in o.data.vertices:
        a = math.atan2(v.co.y, v.co.x); k = min(1, max(0, (v.co.z - z0) / .15))
        f = 1 + .035 * k * math.cos(a * (16 if SEG < 40 else 36)); v.co.x *= f; v.co.y *= f
    return o
def arc(cx, cz, r, a0, a1, n):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cz + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

# ---------- pièces d'échecs (case = 1) ----------
def socle(r):
    return [tour([(0, 0), (r, 0), (r, .05), (r * .97, .07), (r * .86, .1), (r * .8, .1)], "camp"),
            tour([(r * .86, .095), (r * .89, .115), (r * .86, .135), (r * .7, .135)], "metal"),
            tour([(r * .8, .13), (r * .72, .16), (r * .5, .19), (0, .19)], "camp")]
def couronne(R, z, m="metal", n=8):
    o = [tour([(R * .86, z), (R, z), (R * 1.02, z + .05), (R * .88, z + .05), (R * .86, z)], m)]
    for i in range(n):
        a = 2 * math.pi * i / n
        p = tour([(R * .2, 0), (R * .12, R * .55), (0, R * .8)], m, 8)
        o += [place(p, (R * .93 * math.cos(a), R * .93 * math.sin(a), z + .03)), boule(R * .13, m, (R * .97 * math.cos(a), R * .97 * math.sin(a), z + .04 + R * .85))]
    return o
def pion(): return socle(.27) + blaireau()
def blaireau():
    return [tour(lisser([(.13, .17), (.1, .24), (.12, .32), (.155, .39), (.13, .45), (.1, .48)], False), "camp"),
        tour([(.1, .465), (.135, .475), (.135, .52), (.1, .53)], "metal"),
        poils([(.11, .52), (.14, .58), (.19, .68), (.2, .76), (.165, .83), (.09, .87), (0, .88)], .52)]
def spirale(r, z0, z1, mats, pas=1.1, nb=6):
    seg = 36 if SEG < 40 else 96; h = 14 if SEG < 40 else 40; bm = bmesh.new(); vs = []
    for k in range(h + 1):
        t = k / h
        vs.append([bm.verts.new((r * math.cos(2 * math.pi * (i / seg + t * pas)), r * math.sin(2 * math.pi * (i / seg + t * pas)), z0 + (z1 - z0) * t)) for i in range(seg)])
    for k in range(h):
        for i in range(seg):
            f = bm.faces.new((vs[k][i], vs[k][(i + 1) % seg], vs[k + 1][(i + 1) % seg], vs[k + 1][i]))
            f.material_index = (i * nb // seg) % len(mats)
    return objet("s", bm, mats)
def tourp(mats=("camp", "rouge")):  # poteau de barbier
    return socle(.32) + [tour([(.23, .18), (.25, .22), (.25, .27), (.2, .3)], "metal"), spirale(.185, .29, .86, list(mats)),
        tour([(.2, .85), (.25, .88), (.25, .94), (.2, .97), (.15, 1.02), (.06, 1.06), (0, 1.06)], "metal"), boule(.075, "camp", (0, 0, 1.1))]
def rasoir(m="camp"):
    # manche vertical + lame ouverte : la silhouette en L rappelle le déplacement du cavalier
    manche = [(-.02, .0), (.07, .02), (.105, .2), (.1, .42), (.05, .66), (-.01, .84), (-.09, .86), (-.13, .8), (-.09, .6), (-.055, .4), (-.06, .2), (-.06, .05)]
    manche = lisser(manche)
    lame = [(-.16, .87), (-.12, .95), (.05, .93), (.4, .84), (.46, .8), (.47, .73), (.41, .62), (.33, .6), (.06, .69), (-.02, .78), (-.1, .8)]
    lame = lisser(lame)
    return [plaque(manche, .045, m, .012, (0, -.045, 0)), plaque(manche, .045, m, .012, (0, .045, 0)), plaque(lame, .035, "acier", .012),
            place(tour([(0, -.085), (.035, -.085), (.035, .085), (0, .085)], "metal", 16), (-.075, 0, .81), (math.pi / 2, 0, 0)),
            tube([(-.15, 0, .9), (-.26, 0, .97), (-.31, 0, 1.06)], .018, "acier")]
def cavalier():
    return socle(.31) + groupe(rasoir(), (-.04, 0, .17), (0, 0, 0), 1.02)
def ciseaux(m="camp"):
    o = []
    for s in (1, -1):
        lame = [(-.05, .34), (.05, .34), (.055, .5), (.03, .8), (0, 1.0), (-.03, .8)]
        pl = plaque(lame, .04, "acier", .01)
        tg = tube([(0, 0, .36), (-.01, 0, .24), (.045, 0, .16)], .032, "acier")
        an = tore(.1, .032, m, (.12, 0, .07), (math.pi / 2, 0, 0), 1.0)
        for p in (pl, tg, an):
            if s < 0: p.data.transform(Matrix.Scale(-1, 4, (1, 0, 0))); p.data.flip_normals()
            # croisement au niveau du pivot
            p.data.transform(Matrix.Translation((0, .022 * s, .42)) @ Matrix.Rotation(math.radians(9 * -s), 4, "Y") @ Matrix.Translation((0, 0, -.42)))
            o.append(p)
    o.append(place(tour([(0, -.06), (.035, -.06), (.035, .06), (0, .06)], "metal", 16), (0, 0, .42), (math.pi / 2, 0, 0)))
    return o
def fou():
    return socle(.3) + [tour([(.12, .17), (.1, .24), (.05, .27), (0, .27)], "camp")] + groupe(ciseaux(), (0, 0, .24), (0, 0, 0), 1.0)
def flacon(m="camp"):
    return [tour([(.15, .17), (.21, .21), (.235, .3), (.235, .6), (.2, .7), (.11, .78), (.09, .84), (0, .84)], m),
            tour([(.236, .34), (.243, .35), (.243, .56), (.236, .57)], "metal"), tour([(.09, .82), (.13, .83), (.13, .91), (.1, .93), (0, .93)], "metal")]
def reine():
    return socle(.35) + groupe(flacon() + couronne(.17, .92) + [boule(.095, "camp", (0, 0, 1.03))], (0, 0, -.04), ech=1.22)
def fauteuil(m="camp"):
    inc = math.radians(-11)
    return [tour([(.09, .1), (.065, .2), (.065, .42), (.12, .47), (0, .47)], "metal"),
        boite(.46, .46, .12, m, .04, (0, -.01, .54)), boite(.42, .11, .56, m, .045, (0, .23, .85), (inc, 0, 0)),
        boite(.24, .1, .14, m, .04, (0, .31, 1.2), (inc, 0, 0)), boite(.5, .5, .035, "metal", .012, (0, 0, .465)),
        *[boite(.075, .36, .06, m, .025, (s * .275, -.03, .76)) for s in (1, -1)],
        *[boite(.035, .05, .28, "metal", .01, (s * .275, y, .61)) for s in (1, -1) for y in (-.14, .1)],
        tube([(0, -.2, .46), (0, -.3, .32), (0, -.34, .25)], .025, "metal"), boite(.34, .14, .03, "metal", .01, (0, -.33, .24), (math.radians(20), 0, 0))]
def roi():
    return socle(.36) + fauteuil() + [plaque(etoile(.13, .055), .05, "metal", .01, (0, .33, 1.4)), tube([(0, .33, 1.24), (0, .33, 1.34)], .02, "metal")]

# ---------- dames : boîtes de cire ----------
def boite_cire(m="camp", z=0):
    return [tour([(0, z), (.38, z), (.4, z + .02), (.4, z + .15), (.385, z + .17), (.33, z + .175), (.32, z + .16), (0, z + .16)], m),
            tour([(.4, z + .075), (.412, z + .08), (.412, z + .1), (.4, z + .105)], "metal"),
            tour([(.3, z + .155), (.31, z + .175), (.285, z + .175), (.275, z + .155)], "metal"),
            plaque(etoile(.2, .085), .04, "metal", .008, (0, 0, z + .165), (-math.pi / 2, 0, 0))]
def dame():
    return boite_cire() + boite_cire("camp", .17) + couronne(.19, .34, n=7) + [boule(.1, "camp", (0, 0, .4))]

PIECES = {"P": pion, "R": tourp, "N": cavalier, "B": fou, "Q": reine, "K": roi, "m": boite_cire, "d": dame}
def joindre(obs, nom):
    with bpy.context.temp_override(active_object=obs[0], selected_editable_objects=obs, selected_objects=obs, object=obs[0]):
        bpy.ops.object.join()
    o = obs[0]; o.name = nom; o.data.name = nom
    return o

# ---------- objets des autres jeux ----------
def tondeuse():
    c = [(-.17, .0), (-.2, .3), (-.22, .75), (-.17, .95), (.17, .95), (.22, .75), (.2, .3), (.17, 0), (.1, -.07), (-.1, -.07)]
    return [plaque(c, .26, "noir", .05), plaque([(x * .7, z * .72 + .1) for x, z in c], .28, "metal", .02), boite(.42, .2, .1, "acier", .015, (0, 0, .99)),
            *[boite(.022, .16, .09, "acier", .004, (-.19 + i * .0345, 0, 1.075)) for i in range(12)],
            place(tour([(0, 0), (.055, 0), (.055, .03), (0, .03)], "rouge"), (0, -.14, .45), (math.pi / 2, 0, 0)), tube([(0, 0, -.05), (0, 0, -.2), (.06, 0, -.32)], .03, "noir")]
def peigne():
    return [boite(1.2, .07, .16, "ambre", .03, (0, 0, .2)), *[boite(.026 if i > 11 else .04, .05, .34, "ambre", .008, (-.55 + i * .05 if i <= 11 else .03 + (i - 11) * .045, 0, -.03)) for i in range(23)],
            boite(1.22, .075, .035, "metal", .012, (0, 0, .285))]
def spray():
    return [tour([(0, 0), (.22, 0), (.24, .03), (.24, .55), (.17, .68), (.09, .74), (.09, .8), (0, .8)], "eau"), tour([(.241, .16), (.248, .17), (.248, .44), (.241, .45)], "creme"),
            tour([(.1, .77), (.12, .78), (.12, .87), (0, .87)], "metal"), boite(.34, .13, .13, "noir", .035, (-.07, 0, .94)), boite(.07, .09, .09, "metal", .015, (-.26, 0, .95)),
            tube([(-.05, 0, .88), (-.17, 0, .76), (-.18, 0, .66)], .028, "noir")]
def casquette():
    d = [(0, .4)] + [(.42 * math.cos(math.radians(a)), .42 * math.sin(math.radians(a)) * .95) for a in range(80, -1, -8)]
    v = [(.46 * math.cos(math.radians(a)), -.28 + .5 * math.sin(math.radians(a))) for a in range(200, 341, 7)]
    bm = plaque([(x * .95, z) for x, z in v] + [(.4, -.1), (.2, -.2), (0, -.23), (-.2, -.2), (-.4, -.1)], .05, "cuir", .015, (0, -.06, .03), (math.radians(-78), 0, 0))
    return [tour(d, "noir"), tour([(.42, 0), (.432, .01), (.432, .1), (.418, .11)], "cuir"), boule(.045, "metal", (0, 0, .41)), bm, plaque(etoile(.13, .055), .05, "metal", .01, (0, -.4, .2), (math.radians(-22), 0, 0))]
def etoile_or(): return [plaque(etoile(.55, .24), .2, "metal", .05)]
def coeur():
    p = [(16 * math.sin(t) ** 3 / 32, (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)) / 32) for t in [2 * math.pi * i / 60 for i in range(60)]]
    q = [p[0]]
    for a in p[1:]:
        if math.dist(a, q[-1]) > .03: q.append(a)
    return [plaque(q, .26, "rouge", .035)]
def bombe():
    return [boule(.42, "noir"), place(tour([(0, .36), (.15, .36), (.16, .42), (.15, .5), (0, .5)], "metal"), rot=(0, math.radians(28), 0)),
            tube([(.23, 0, .44), (.29, 0, .56), (.4, 0, .6), (.48, 0, .54)], .026, "creme"), boule(.06, "metal", (.49, 0, .54)),
            *[plaque(etoile(.14, .045, 8), .03, "rouge", 0, (.5, -.02, .55)) for _ in (0,)], plaque(etoile(.17, .07), .05, "metal", .01, (0, -.4, 0))]
def serviette():
    o = []
    for i, m in enumerate(("creme", "creme", "creme")):
        o.append(boite(.95 - i * .03, .6, .17, m, .075, (0, 0, .09 + i * .18)))
        o.append(boite(.13, .615, .175, "metal" if i == 1 else "rouge", .075, (.27, 0, .09 + i * .18)))
    return o
def cire():
    return [tour([(0, 0), (.42, 0), (.44, .03), (.44, .22), (.42, .24), (.39, .24), (.38, .2), (0, .22)], "noir"), tour([(.38, .19), (.3, .235), (.12, .25), (0, .27)], "ambre"), tour([(.44, .1), (.452, .11), (.452, .15), (.44, .16)], "metal"),
            *groupe([tour([(0, 0), (.44, 0), (.46, .02), (.46, .1), (.44, .12), (0, .12)], "metal"), plaque(etoile(.24, .1), .05, "noir", .01, (0, 0, .12), (-math.pi / 2, 0, 0))], (.25, .4, .42), (math.radians(68), 0, math.radians(-18)))]
def aplat(l): return [y for x in l for y in (x if isinstance(x, list) else [x])]
def horloge():
    o = [place(tour([(0, -.05), (.5, -.05), (.53, 0), (.5, .06), (.44, .06), (.43, .03), (0, .03)], "metal"), rot=(math.pi / 2, 0, 0)), place(tour([(0, .03), (.43, .03), (.43, .04), (0, .04)], "creme"), rot=(math.pi / 2, 0, 0))]
    for i in range(12):
        a = math.pi * i / 6; o.append(boite(.025 if i % 3 else .04, .02, .07 if i % 3 else .1, "noir", .004, (.36 * math.sin(a), -.045, .36 * math.cos(a)), (0, a, 0)))
    return o + [boite(.035, .02, .26, "noir", .006, (.085, -.06, .06), (0, math.radians(55), 0)), boite(.025, .02, .34, "rouge", .006, (0, -.07, .15)), boule(.035, "metal", (0, -.07, 0))]
def goutte(): return [tour(lisser([(0, -.42), (.16, -.41), (.28, -.29), (.32, -.13), (.27, .06), (.16, .27), (.06, .47), (0, .58)], False), "eau")]
def barrette():
    return [boite(1.0, .1, .14, "metal", .045, (0, 0, .12)), boite(.95, .09, .11, "noir", .04, (.0, 0, -.06), (0, math.radians(7), 0)), place(tour([(0, -.09), (.085, -.09), (.085, .09), (0, .09)], "metal"), (-.46, 0, .03), (math.pi / 2, 0, 0))]
def calendrier():
    o = [boite(.95, .12, .9, "creme", .04), boite(.96, .14, .24, "rouge", .04, (0, 0, .34)), *[tore(.06, .018, "metal", (x, 0, .47), (0, math.pi / 2, 0)) for x in (-.28, 0, .28)]]
    for i in range(12): o.append(boite(.12, .03, .1, "metal" if i == 6 else "noir", .01, (-.3 + (i % 4) * .2, -.06, .09 - (i // 4) * .17)))
    return o
def pole(): return tourp(("creme", "rouge", "creme", "bleu"))
def flacon2(): return groupe(flacon("ambre"), (0, 0, -.17))
def cour(): return couronne(.42, 0, n=8) + [tour([(.36, .01), (.35, .2), (.2, .33), (0, .37)], "rouge")]

OBJETS = {"scissors": lambda: groupe(ciseaux("metal"), rot=(0, math.radians(22), 0)), "razor": lambda: rasoir("noir"), "brush": blaireau, "bottle": flacon2, "pole": pole,
          "chair": lambda: socle(.36) + fauteuil("cuir"), "clipper": lambda: groupe(tondeuse(), rot=(0, math.radians(15), 0)), "comb": lambda: groupe(peigne(), rot=(0, math.radians(-20), 0)),
          "spray": spray, "cap": casquette, "star": etoile_or, "heart": coeur, "bomb": bombe, "towel": serviette, "wax": cire, "crown": cour, "clock": horloge, "drop": goutte, "pin": lambda: groupe(barrette(), rot=(0, math.radians(-15), 0)), "calendar": calendrier}

# ---------- vignettes des jeux ----------
def damier(n, m, cl="creme", fo="bois", z=0):
    return [boite(.985, .985, .1, cl if (i + j) % 2 else fo, .015, (i - (n - 1) / 2, j - (m - 1) / 2, z - .05)) for i in range(n) for j in range(m)] + [boite(n + .3, m + .3, .14, "noir", .04, (0, 0, z - .1)), boite(n + .36, m + .36, .05, "metal", .02, (0, 0, z - .13))]
def camp_noir(obs):
    for o in obs:
        for s in o.material_slots:
            if s.material.name == "camp": s.material = mat("noir")
    return obs
def v_echecs(): return damier(4, 3) + groupe(roi(), (-.5, 0, 0), (0, 0, .25), 1.25) + groupe(cavalier(), (.65, -.55, 0), (0, 0, -.3), 1.15) + groupe(camp_noir(reine()), (.8, .85, 0), ech=1.2) + groupe(pion(), (-1.4, -.8, 0), ech=1.15) + groupe(camp_noir(tourp()), (-1.5, .9, 0), ech=1.2)
def v_dames(): return damier(4, 3) + groupe(boite_cire(), (-1.5, -1, 0)) + groupe(boite_cire(), (.5, -1, 0)) + groupe(dame(), (-.5, 0, 0), ech=1.1) + groupe(camp_noir(boite_cire()), (1.5, 0, 0)) + groupe(camp_noir(dame()), (.5, 1, 0), ech=1.1) + groupe(camp_noir(boite_cire()), (-1.5, 1, 0))
def v_catch(): return groupe(ciseaux("metal"), (-.9, 0, .1), (0, .5, .2), 1.6) + groupe(peigne(), (.75, .1, 1.25), (0, -.5, 0), 1.0) + groupe(etoile_or(), (.35, -.4, .35), (.2, .3, .2), .75) + groupe(spray(), (1.35, .1, -.25), (0, .35, 0), 1.0) + groupe(coeur(), (-.25, .2, 1.65), (0, -.3, 0), .55)
def v_2048():
    o = []
    for t, x, z, m, k in (("2", -.95, 0, "noir", "metal"), ("4", 0, 0, "bois", "metal"), ("8", .95, 0, "rouge", "creme"), ("16", -.47, .95, "creme", "noir"), ("2048", .55, .98, "metal", "noir")):
        o += [boite(.9, .9, .9, m, .1, (x, 0, z)), texte(t, .5 if len(t) < 3 else .32, k, (x, -.46, z))]
    return o
def drapeau(p): return groupe([tube([(0, 0, 0), (0, 0, .75)], .025, "metal"), plaque([(0, .74), (.42, .6), (0, .42)], .03, "rouge", .006)], p)
def v_mine():
    o = [boite(.93, .93, .3, "bois" if (i, j) in ((1, 1),) else "noir", .06, (i - 1, j - 1, -.15 - (.12 if (i, j) == (1, 1) else 0))) for i in range(3) for j in range(3)]
    return o + groupe(bombe(), (0, 0, .32), (0, 0, .3), 1.05) + drapeau((1, .9, 0)) + drapeau((-1, -.9, 0)) + [texte("2", .5, "metal", (1, -1, .02), (0, 0, 0)), texte("1", .5, "metal", (-1, 1, .02), (0, 0, 0))]
def carte(face): return [boite(1.0, .05, 1.4, "creme" if face else "noir", .02), boite(.86, .06, 1.26, "creme" if face else "bois", .01)] + ([] if face else [plaque(etoile(.28, .12), .1, "metal", .01)])
def v_memory(): return groupe(carte(0), (-.95, .1, .1), (0, -.25, 0)) + groupe(carte(1) + groupe(ciseaux("metal"), (0, -.1, -.45), ech=.95), (0, -.12, .2)) + groupe(carte(1) + groupe(ciseaux("metal"), (0, -.1, -.45), ech=.95), (1.0, .1, .1), (0, .25, 0))
def v_c4():
    o = [boite(.22, .5, 3.1, "metal", .05, (x, 0, .9)) for x in (-1.75, 1.75)]; g = ["..r.", ".gr.", "rggr"]
    for r, l in enumerate(g):
        for c, k in enumerate(l):
            p = (c * .82 - 1.23, 0, 1.75 - r * .82)
            o.append(tore(.36, .06, "metal", p, (math.pi / 2, 0, 0)))
            if k != ".": o += groupe([tour([(0, -.07), (.33, -.07), (.35, 0), (.33, .07), (.24, .07), (.23, .05), (0, .05)], "metal" if k == "g" else "rouge"), plaque(etoile(.15, .065), .03, "creme" if k == "r" else "noir", .004, (0, 0, .06), (-math.pi / 2, 0, 0))], p, (math.pi / 2, 0, 0))
    return o + [boite(3.4, .25, .1, "bois", .03, (0, .22, z)) for z in (-.4, 2.25)]
def v_simon():
    o = [tour([(0, -.2), (1.4, -.2), (1.45, -.1), (1.4, .06), (0, .06)], "noir")]
    for k, m in enumerate(("metal", "bleu", "vert", "rouge")):
        p = arc(0, 0, 1.28, 5 + 90 * k, 85 + 90 * k, 16) + arc(0, 0, .5, 80 + 90 * k, 10 + 90 * k, 10); o.append(plaque(p, .2, m, .05, (0, 0, .12), (-math.pi / 2, 0, 0)))
    return groupe(o + [tour([(0, .05), (.36, .05), (.36, .2), (.32, .24), (0, .24)], "metal"), plaque(etoile(.22, .09), .05, "noir", .01, (0, 0, .25), (-math.pi / 2, 0, 0))], rot=(math.radians(35), 0, 0))
def v_pendu():
    o = []
    for i, l in enumerate("BAR_E"):
        o += groupe([boite(.72, .3, .86, "creme" if l != "_" else "noir", .07)] + ([texte(l, .6, "rouge" if l == "A" else "noir", (0, -.16, 0))] if l != "_" else [boite(.4, .05, .05, "metal", .01, (0, -.16, -.25))]), ((i - 2) * .8, .1 * abs(i - 2), .03 * (i % 2)), (0, [.05, -.04, .03, 0, -.05][i], 0))
    return o + groupe(ciseaux("metal"), (.7, .1, 1.05), (0, 1.35, 0), .95)
def v_quiz(): return [texte("?", 2.1, "metal", (0, 0, .7), ep=.14)] + groupe(peigne(), (-1.1, .3, .9), (0, 1.1, 0), .9) + groupe(blaireau(), (1.05, .1, -.35), (0, .2, 0), 1.7)
def piece_puzzle():
    p = [(-.5, -.5), (-.14, -.5)] + arc(0, -.6, .17, 145, 395, 14)[0:] + [(.14, -.5), (.5, -.5), (.5, -.14)] + arc(.6, 0, .17, 235, 485, 14) + [(.5, .14), (.5, .5), (-.5, .5)]
    return p
def v_puzzle(): return [plaque(piece_puzzle(), .22, "metal", .04, (-.75, 0, .95), (0, -.12, 0)), plaque(piece_puzzle(), .22, "rouge", .04, (.65, 0, 1.0), (0, .25, 0)), plaque(piece_puzzle(), .22, "creme", .04, (-.6, 0, -.4), (0, .1, 0)), plaque(piece_puzzle(), .22, "noir", .04, (.75, -.1, -.35), (0, -.2, 0))]
VIGNETTES = {"v-chess": v_echecs, "v-dames": v_dames, "v-catch": v_catch, "v-2048": v_2048, "v-mine": v_mine, "v-memory": v_memory, "v-connect4": v_c4, "v-simon": v_simon, "v-hangman": v_pendu, "v-quiz": v_quiz, "v-puzzle": v_puzzle}

# ---------- rendu ----------
def studio():
    S.render.engine = "CYCLES"; S.cycles.samples = 64; S.cycles.use_denoising = True
    pr = bpy.context.preferences.addons["cycles"].preferences
    for t in ("OPTIX", "CUDA"):
        try:
            pr.compute_device_type = t; pr.get_devices()
            for d in pr.devices: d.use = d.type == t
            S.cycles.device = "GPU"; break
        except TypeError: pass
    S.render.film_transparent = True; S.view_settings.view_transform = "AgX"; S.view_settings.look = "AgX - Punchy"
    S.render.image_settings.file_format = "PNG"; S.render.image_settings.color_mode = "RGBA"
    w = bpy.data.worlds.new("w"); S.world = w; w.use_nodes = True
    next(n for n in w.node_tree.nodes if n.type == "BACKGROUND").inputs[0].default_value = (.26, .235, .2, 1)
def lampe(nom, loc, taille, e, c=(1, 1, 1)):
    l = bpy.data.lights.new(nom, "AREA"); l.size = taille; l.energy = e; l.color = c
    o = bpy.data.objects.new(nom, l); S.collection.objects.link(o); o.location = loc; o.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
def rendre(nom, obs, l, h, dir):
    obs = aplat(obs)
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ Vector(c) for o in obs for c in o.bound_box]
    mi = Vector([min(p[i] for p in pts) for i in range(3)]); ma = Vector([max(p[i] for p in pts) for i in range(3)])
    c = (mi + ma) / 2; e = 2 / (ma - mi).length

    for o in obs: o.matrix_world = Matrix.Scale(e, 4) @ Matrix.Translation(-c) @ o.matrix_world
    cam = bpy.data.cameras.new("c"); cam.lens = 85; k = bpy.data.objects.new("c", cam); S.collection.objects.link(k); S.camera = k
    k.rotation_euler = (-Vector(dir)).to_track_quat("-Z", "Y").to_euler(); S.render.resolution_x = l; S.render.resolution_y = h
    bpy.context.view_layer.update()
    co = [x for o in obs for v in o.bound_box for x in (o.matrix_world @ Vector(v))]
    loc, _ = k.camera_fit_coords(bpy.context.evaluated_depsgraph_get(), co); k.location = loc + (loc.normalized() * .25)
    lampe("cle", (-2.5, -3, 3.5), 2, 260, (1, .93, .82)); lampe("contre", (2.5, 2.5, 2), 1.5, 260, (1, .72, .35)); lampe("face", (2.5, -3, .5), 3, 70); lampe("haut", (0, 0, 4), 3, 90)
    S.render.filepath = os.path.join(SORTIE, nom + ".png"); bpy.ops.render.render(write_still=True)
    print("RENDU", nom, flush=True)
def vider():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)

if args[0] == "pieces":
    for n, f in PIECES.items(): joindre(f(), n)
    for o in S.objects: print("PIECE", o.name, "tris", sum(len(p.vertices) - 2 for p in o.data.polygons), "h %.2f" % max(v.co.z for v in o.data.vertices))
    bpy.ops.export_scene.gltf(filepath=os.path.join(RACINE, "image/jeux/pieces.glb"), export_format="GLB", export_texcoords=False, export_yup=True, export_animations=False)
else:
    studio(); voulu = args[1:]
    tout = {**{k: (f, 320, 320, (-.35, -2.6, .75)) for k, f in OBJETS.items()}, **{"p-" + n: (f, 240, 320, (-.4, -2.6, .7)) for n, f in PIECES.items()}, **{k: (f, 640, 480, (-.5, -2.4, 1.1 if k in ("v-chess", "v-dames", "v-mine") else .45)) for k, f in VIGNETTES.items()}}
    for n, (f, l, h, d) in tout.items():
        if voulu and n not in voulu: continue
        rendre(n, f(), l, h, d); vider()
