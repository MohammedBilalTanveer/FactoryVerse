"""
FactoryVerse 3D - environment asset generator (Blender 5.x, headless).

Generates low-poly vegetation / rock GLBs for the outdoor surroundings:
  trees : tree_broadleaf_a, tree_broadleaf_b, tree_conifer
  shrubs: shrub_a, shrub_b
  rocks : rock_a, rock_b
  grass : grass_tuft

Run (from the repo root):
  .local/blender-5.3.0-windows-x64/blender.exe -b --factory-startup -P blender/scripts/build_env_assets.py -- \
      [--out frontend/public/assets/models/env] [--bark frontend/public/assets/textures/bark_brown_02/bark_brown_02_diff_1k.jpg]

Conventions: metres, origin at ground contact, Z-up in Blender -> Y-up in glTF. Deterministic (fixed seeds).
Foliage / rocks / grass use vertex colours (no textures); bark uses a 256 px downscale of the Poly Haven
bark_brown_02 (CC0) diffuse map embedded as JPEG. Modifiers are applied on export. Each GLB stays well under 300 KB.
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = {
        "out": os.path.join(ROOT, "frontend", "public", "assets", "models", "env"),
        "bark": os.path.join(ROOT, "frontend", "public", "assets", "textures", "bark_brown_02", "bark_brown_02_diff_1k.jpg"),
    }
    i = 0
    while i < len(argv):
        if argv[i] in ("--out", "--bark") and i + 1 < len(argv):
            opts[argv[i][2:]] = os.path.abspath(argv[i + 1])
            i += 2
        else:
            i += 1
    return opts


OPTS = parse_args()
os.makedirs(OPTS["out"], exist_ok=True)


# --------------------------------------------------------------------------- materials
def make_material(name, color=(1, 1, 1, 1), roughness=0.85, vcol=False, image=None, double_sided=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Base Color"].default_value = color
    if vcol:
        node = nt.nodes.new("ShaderNodeVertexColor")
        node.layer_name = "Col"
        nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    mat.use_backface_culling = not double_sided
    return mat


def load_bark_image():
    path = OPTS["bark"]
    if not os.path.exists(path):
        return None
    img = bpy.data.images.load(path)
    img.scale(256, 256)
    img.name = "bark_256"
    img.pack()  # in-memory (resampled); exported as JPEG
    return img


# --------------------------------------------------------------------------- geometry helpers
class Part:
    """One bmesh with uv + vertex-colour layers that becomes one mesh object."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.verify()
        self.col = self.bm.loops.layers.float_color.new("Col")

    def paint(self, faces, fn):
        for f in faces:
            for loop in f.loops:
                c = fn(loop.vert.co)
                loop[self.col] = (c[0], c[1], c[2], 1.0)

    def to_object(self, material):
        mesh = bpy.data.meshes.new(self.name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        mesh.materials.append(material)
        # Make the painted layer the active + render colour attribute so the glTF exporter writes it as COLOR_0.
        ca = mesh.color_attributes.get("Col")
        if ca is not None:
            for other in [a for a in mesh.color_attributes if a.name != "Col"]:
                mesh.color_attributes.remove(other)
            mesh.color_attributes.active_color = mesh.color_attributes["Col"]
            mesh.color_attributes.render_color_index = mesh.color_attributes.find("Col")
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def faces_of(verts):
    out = set()
    for v in verts:
        out.update(v.link_faces)
    return list(out)


def lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def blob(part, rng, centre, radii, subdiv, jitter, colour_fn, smooth=True):
    res = bmesh.ops.create_icosphere(part.bm, subdivisions=subdiv, radius=1.0)
    verts = res["verts"]
    for v in verts:
        n = Vector(v.co).normalized()
        k = 1.0 + (rng.random() - 0.5) * jitter
        v.co = Vector((centre[0] + n.x * radii[0] * k, centre[1] + n.y * radii[1] * k, centre[2] + n.z * radii[2] * k))
    faces = faces_of(verts)
    for f in faces:
        f.smooth = smooth
    part.paint(faces, colour_fn)
    return faces


def trunk(part, rng, base, height, r0, r1, tilt=(0.0, 0.0), segs=8):
    """Tapered cylinder from `base`, tilted by (rx, ry) radians."""
    mat = Matrix.Translation(base) @ Matrix.Rotation(tilt[0], 4, "X") @ Matrix.Rotation(tilt[1], 4, "Y") @ Matrix.Translation((0, 0, height / 2))
    res = bmesh.ops.create_cone(part.bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=height, matrix=mat, calc_uvs=True)
    faces = faces_of(res["verts"])
    for f in faces:
        f.smooth = True
    part.paint(faces, lambda c: (1, 1, 1))
    return faces


# --------------------------------------------------------------------------- assets
def _noise(p, ph):
    return (
        math.sin(p.x * 1.7 + ph[0]) * math.sin(p.y * 1.9 + ph[1]) * math.sin(p.z * 1.6 + ph[2]) * 0.55
        + math.sin(p.x * 4.3 + ph[1]) * math.sin(p.y * 4.1 + ph[2]) * math.sin(p.z * 3.9 + ph[0]) * 0.3
        + math.sin(p.x * 9.0 + ph[2]) * math.sin(p.y * 8.3 + ph[0]) * 0.15
    )


def lobe(part, rng, centre, radii, crown_c, crown_r, dark, light, amp=0.45, subdiv=2):
    """Noisy, displaced foliage clump with baked fake AO (dark inside / below) and lit tops."""
    res = bmesh.ops.create_icosphere(part.bm, subdivisions=subdiv, radius=1.0)
    verts = res["verts"]
    ph = (rng.random() * 6.3, rng.random() * 6.3, rng.random() * 6.3)
    c = Vector(centre)
    for v in verts:
        n = Vector(v.co).normalized()
        k = 1.0 + _noise(n * 2.0 + c * 0.3, ph) * amp
        v.co = Vector((c.x + n.x * radii[0] * k, c.y + n.y * radii[1] * k, c.z + n.z * radii[2] * k * (0.9 if n.z < 0 else 1.0)))
    part.bm.normal_update()
    hue = (rng.random() - 0.5) * 0.25
    faces = faces_of(verts)
    for f in faces:
        f.smooth = True
        for loop in f.loops:
            p = loop.vert.co
            nz = loop.vert.normal.z
            ao = max(0.0, min(1.0, (p - Vector(crown_c)).length / crown_r))
            sun = max(0.0, min(1.0, nz * 0.5 + 0.55))
            t = 0.12 + 0.55 * ao * ao + 0.45 * sun * (0.4 + 0.6 * ao)
            t = max(0.0, min(1.0, t))
            col = lerp(dark, light, t)
            m = 0.88 + rng.random() * 0.24
            loop[part.col] = (col[0] * m * (1 + hue), col[1] * m, col[2] * m * (1 - hue), 1.0)
    return faces


def tree_broadleaf(seed, crown, height, lobes, hue):
    rng = random.Random(seed)
    wood = Part("wood")
    leaf = Part("leaf")
    th = height * 0.42
    trunk(wood, rng, (0, 0, 0), th * 1.15, 0.2 * crown / 3.0 + 0.1, 0.09, segs=9)
    cz = th + (height - th) * 0.5
    ch = (height - th) * 0.5 + crown * 0.15
    for i in range(5):  # visible limbs into the crown
        a = i * 1.25 + rng.random() * 0.6
        trunk(wood, rng, (0, 0, th * (0.7 + 0.1 * i)), th * 0.75, 0.09, 0.025, tilt=(0.6 * math.cos(a), 0.6 * math.sin(a)), segs=5)
    dark = tuple(x * 0.35 for x in hue)
    light = tuple(x * 1.0 for x in hue)
    cc = (0, 0, cz)
    cr = max(crown * 0.55, ch)
    for i in range(lobes):
        a = rng.random() * math.tau
        u = rng.random() ** 0.6  # bias to the shell
        rr = crown * 0.55 * u
        z = cz + (rng.random() - 0.35) * ch * (1.0 + 0.4 * u)
        r = crown * (0.3 + rng.random() * 0.22) * (1.1 - 0.35 * u)
        lobe(leaf, rng, (rr * math.cos(a), rr * math.sin(a), z), (r, r, r * 0.8), cc, cr, dark, light)
    return [(wood, "bark"), (leaf, "leaf")]


def tree_conifer(seed, height, radius):
    rng = random.Random(seed)
    wood = Part("wood")
    leaf = Part("leaf")
    trunk(wood, rng, (0, 0, 0), height * 0.3, 0.17, 0.07, segs=7)
    tiers = 7
    dark = (0.012, 0.04, 0.03)
    light = (0.045, 0.115, 0.07)
    for i in range(tiers):
        t = i / (tiers - 1)
        r = radius * (1.05 - t * 0.8)
        h = height * (0.24 - 0.05 * t)
        z0 = height * 0.12 + t * height * 0.74
        mat = Matrix.Translation((0, 0, z0 + h / 2)) @ Matrix.Rotation(rng.random() * 3.0, 4, "Z")
        res = bmesh.ops.create_cone(leaf.bm, cap_ends=True, cap_tris=False, segments=12, radius1=r, radius2=0.03, depth=h, matrix=mat)
        bottom = [v for v in res["verts"] if v.co.z < z0 + h * 0.1]
        for k, v in enumerate(sorted(bottom, key=lambda v: math.atan2(v.co.y, v.co.x))):
            j = 0.7 + rng.random() * 0.6 if k % 2 else 1.0 + rng.random() * 0.2
            v.co.x *= j
            v.co.y *= j
            v.co.z -= h * (0.1 + 0.18 * rng.random())  # drooping skirt
        leaf.bm.normal_update()
        faces = faces_of(res["verts"])
        for f in faces:
            f.smooth = False

        def col(c, z0=z0, h=h, t=t):
            s = max(0.0, min(1.0, (c.z - (z0 - h * 0.2)) / (h * 1.2)))
            base = lerp(dark, light, 0.15 + 0.85 * s * s)
            m = (0.85 + 0.3 * rng.random()) * (0.75 + 0.25 * t)
            return (base[0] * m, base[1] * m, base[2] * m)

        leaf.paint(faces, col)
    return [(wood, "bark"), (leaf, "leaf")]


def shrub(seed, spread, count, hue, tint=None):
    rng = random.Random(seed)
    leaf = Part("leaf")
    dark = tuple(x * 0.35 for x in hue)
    cr = spread * 0.9
    for i in range(count):
        a = rng.random() * math.tau
        d = spread * 0.6 * rng.random() ** 0.7
        r = spread * (0.22 + 0.2 * rng.random())
        z = r * (0.55 + 0.9 * rng.random() * (1 - d / spread))
        lh = hue if not (tint and rng.random() < 0.12) else tint
        lobe(leaf, rng, (d * math.cos(a), d * math.sin(a), z), (r, r, r * 0.85), (0, 0, spread * 0.5), cr, dark, lh, amp=0.5)
    return [(leaf, "leaf")]


def rock(seed, size, subdiv, jitter, base_col):
    rng = random.Random(seed)
    part = Part("rock")
    res = bmesh.ops.create_icosphere(part.bm, subdivisions=subdiv, radius=1.0)
    verts = res["verts"]
    sx, sy, sz = size
    for v in verts:
        n = Vector(v.co).normalized()
        k = 1.0 + (rng.random() - 0.5) * jitter
        v.co = Vector((n.x * sx * k, n.y * sy * k, max(n.z, -0.25) * sz * k))
    faces = faces_of(verts)
    for f in faces:
        f.smooth = False
    part.paint(faces, lambda c: tuple(x * (0.82 + 0.3 * rng.random()) * (0.9 + 0.2 * max(0.0, c.z / sz)) for x in base_col))
    for v in part.bm.verts:  # sink slightly so it sits in the ground
        v.co.z += sz * 0.2
    return [(part, "rock")]


def grass_tuft(seed):
    rng = random.Random(seed)
    part = Part("grass")
    bm = part.bm
    for _ in range(16):
        a = rng.random() * math.tau
        d = 0.05 + rng.random() * 0.12
        h = 0.28 + rng.random() * 0.3
        w = 0.03 + rng.random() * 0.02
        lean = 0.12 + rng.random() * 0.2
        dx, dy = math.cos(a), math.sin(a)
        px, py = -dy, dx
        bx, by = dx * d, dy * d
        pts = [
            (bx - px * w, by - py * w, 0.0),
            (bx + px * w, by + py * w, 0.0),
            (bx + dx * lean * 0.4 - px * w * 0.6, by + dy * lean * 0.4 - py * w * 0.6, h * 0.55),
            (bx + dx * lean * 0.4 + px * w * 0.6, by + dy * lean * 0.4 + py * w * 0.6, h * 0.55),
            (bx + dx * lean, by + dy * lean, h),
        ]
        v = [bm.verts.new(p) for p in pts]
        fs = [bm.faces.new((v[0], v[1], v[3], v[2])), bm.faces.new((v[2], v[3], v[4]))]
        for f in fs:
            for loop in f.loops:
                t = loop.vert.co.z / h
                c = lerp((0.06, 0.16, 0.05), (0.38, 0.5, 0.17), t)
                loop[part.col] = (c[0], c[1], c[2], 1.0)
    return [(part, "grass")]


# --------------------------------------------------------------------------- export
def clear_scene():
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)


def export(name, parts, mats):
    clear_scene()
    objs = [part.to_object(mats[key]) for part, key in parts]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    path = os.path.join(OPTS["out"], name + ".glb")
    kwargs = dict(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_image_format="JPEG",
        export_image_quality=80,
        export_materials="EXPORT",
        export_normals=True,
        export_texcoords=True,
        export_cameras=False,
        export_lights=False,
    )
    try:
        bpy.ops.export_scene.gltf(export_vertex_color="ACTIVE", **kwargs)
    except TypeError:
        bpy.ops.export_scene.gltf(**kwargs)
    polys = sum(len(o.data.polygons) for o in objs)
    print("exported %-18s %6.1f KB  (%d polys)" % (name, os.path.getsize(path) / 1024.0, polys))


def main():
    bark_img = load_bark_image()
    mats = {
        "bark": make_material("bark", (0.55, 0.45, 0.38, 1), 0.95, image=bark_img),
        "leaf": make_material("leaf", (1, 1, 1, 1), 0.85, vcol=True),
        "rock": make_material("rock", (1, 1, 1, 1), 0.95, vcol=True),
        "grass": make_material("grass", (1, 1, 1, 1), 0.9, vcol=True, double_sided=True),
    }
    jobs = [
        ("tree_broadleaf_a", lambda: tree_broadleaf(11, 5.2, 8.5, 16, (0.085, 0.16, 0.05))),
        ("tree_broadleaf_b", lambda: tree_broadleaf(23, 7.0, 12.0, 16, (0.07, 0.15, 0.045))),
        ("tree_conifer", lambda: tree_conifer(31, 10.0, 2.3)),
        ("shrub_a", lambda: shrub(41, 1.6, 9, (0.075, 0.15, 0.045))),
        ("shrub_b", lambda: shrub(53, 1.3, 9, (0.09, 0.14, 0.04), tint=(0.35, 0.25, 0.04))),
        ("rock_a", lambda: rock(61, (0.9, 0.7, 0.55), 2, 0.4, (0.36, 0.35, 0.33))),
        ("rock_b", lambda: rock(73, (1.1, 0.6, 0.7), 2, 0.6, (0.32, 0.29, 0.25))),
        ("grass_tuft", lambda: grass_tuft(83)),
    ]
    for name, build in jobs:
        export(name, build(), mats)


main()
