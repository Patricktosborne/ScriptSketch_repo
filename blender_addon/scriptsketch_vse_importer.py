bl_info = {
    "name": "ScriptSketch Storyboard VSE & VisionGP Importer",
    "author": "ScriptSketch",
    "version": (1, 2, 0),
    "blender": (4, 3, 0),
    "location": "Video Sequencer / 3D View > Sidebar > ScriptSketch & File > Import > ScriptSketch Storyboard",
    "description": (
        "Natively imports .sksk project files (and scriptsketch_export.json bundles) into Blender 4.3 VSE "
        "with Courier bottom-centered text strips, and integrates with VisionGP to create spaced "
        "camera shots with transparent image planes attached to each shot's camera."
    ),
    "category": "Import-Export",
}

import json
import math
import os
import textwrap
import addon_utils
import bpy
from bpy.props import BoolProperty, FloatProperty, IntProperty, StringProperty
from bpy_extras.io_utils import ImportHelper


def is_visiongp_loaded():
    """Detect whether the VisionGP Blender addon is installed and enabled."""
    # 1. Check enabled preferences addons by module name
    try:
        for addon_name in bpy.context.preferences.addons.keys():
            if "visiongp" in addon_name.lower() or "vision_gp" in addon_name.lower():
                return True
    except Exception:
        pass

    # 2. Check addon_utils modules by bl_info name or module name
    try:
        for mod in addon_utils.modules():
            mod_name = getattr(mod, "__name__", "").lower()
            info = getattr(mod, "bl_info", {}) or {}
            info_name = str(info.get("name", "")).lower().replace(" ", "")
            if "visiongp" in mod_name or "vision_gp" in mod_name or "visiongp" in info_name:
                is_default, is_loaded = addon_utils.check(mod.__name__)
                if is_loaded:
                    return True
    except Exception:
        pass

    # 3. Fallback: check if VisionGP scene properties or operators are registered
    scene = getattr(bpy.context, "scene", None)
    if scene is not None:
        for attr in ("visiongp", "visiongp_shots", "vgp_shots", "vision_gp"):
            if hasattr(scene, attr):
                return True
    if hasattr(bpy.ops, "visiongp") or hasattr(bpy.ops, "vgp"):
        return True

    return False


def find_courier_font():
    """Locate a system Courier / Courier New font file and load it into Blender."""
    candidate_paths = [
        # Windows
        r"C:\Windows\Fonts\cour.ttf",
        r"C:\Windows\Fonts\courbd.ttf",
        r"C:\Windows\Fonts\lucon.ttf",
        # macOS
        "/System/Library/Fonts/Courier.ttc",
        "/System/Library/Fonts/Supplemental/Courier New.ttf",
        "/Library/Fonts/Courier New.ttf",
        # Linux
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/freefont/FreeMono.ttf",
    ]

    for font_path in candidate_paths:
        if os.path.isfile(font_path):
            for existing in bpy.data.fonts:
                if os.path.normpath(existing.filepath) == os.path.normpath(font_path):
                    return existing
            try:
                return bpy.data.fonts.load(font_path)
            except Exception:
                continue
    return None


def compute_next_shot_start(prev_shot_end_frame):
    """
    Start each subsequent shot at the next 100-frame mark PLUS 200 frames
    after the previous shot ended.
    Example: prev ended at 148 -> next 100-mark is 200 -> +200 = 400.
    """
    next_100_mark = ((int(prev_shot_end_frame) // 100) + 1) * 100
    return next_100_mark + 200


def create_transparent_board_material(name, image_path):
    """Create a shadeless transparent material using the storyboard PNG's alpha channel."""
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()

    out_node = nodes.new(type="ShaderNodeOutputMaterial")
    out_node.location = (420, 0)

    mix_node = nodes.new(type="ShaderNodeMixShader")
    mix_node.location = (200, 0)

    transp_node = nodes.new(type="ShaderNodeBsdfTransparent")
    transp_node.location = (-20, 100)

    emit_node = nodes.new(type="ShaderNodeEmission")
    emit_node.location = (-20, -60)
    emit_node.inputs["Strength"].default_value = 1.0

    tex_node = nodes.new(type="ShaderNodeTexImage")
    tex_node.location = (-340, 0)
    tex_node.extension = "CLIP"
    if os.path.isfile(image_path):
        img = bpy.data.images.load(image_path, check_existing=True)
        img.alpha_mode = "STRAIGHT"
        tex_node.image = img

    links.new(tex_node.outputs["Alpha"], mix_node.inputs["Fac"])
    links.new(transp_node.outputs["BSDF"], mix_node.inputs[1])
    links.new(emit_node.outputs["Emission"], mix_node.inputs[2])
    links.new(tex_node.outputs["Color"], emit_node.inputs["Color"])
    links.new(mix_node.outputs["Shader"], out_node.inputs["Surface"])

    # Ensure transparent viewport/EEVEE display in Blender 4.3
    if hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"

    return mat


def create_camera_image_plane(
    collection,
    cam_obj,
    name,
    image_path,
    aspect_ratio,
    distance=5.0,
    visible_start=None,
    visible_end=None,
):
    """
    Create a transparent image plane parented to `cam_obj`, sized to fill the
    camera's exact field of view at `distance` units in front of the lens.
    """
    cam_data = cam_obj.data
    focal_mm = max(1.0, float(cam_data.lens))
    sensor_w = float(cam_data.sensor_width)

    # Full horizontal width of camera frustum at `distance`
    plane_w = 2.0 * distance * (sensor_w / (2.0 * focal_mm))
    plane_h = plane_w / max(0.1, float(aspect_ratio))
    hw = plane_w * 0.5
    hh = plane_h * 0.5

    mesh = bpy.data.meshes.new(name + "_Mesh")
    verts = [(-hw, -hh, 0.0), (hw, -hh, 0.0), (hw, hh, 0.0), (-hw, hh, 0.0)]
    faces = [(0, 1, 2, 3)]
    mesh.from_pydata(verts, [], faces)
    mesh.update()

    # Create standard UVs (0..1)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    uv_coords = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop_idx, uv in enumerate(uv_coords):
        uv_layer.data[loop_idx].uv = uv

    plane_obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(plane_obj)

    # Parent directly in front of camera lens (camera looks along -Z in local space)
    plane_obj.parent = cam_obj
    plane_obj.location = (0.0, 0.0, -distance)
    plane_obj.rotation_euler = (0.0, 0.0, 0.0)

    mat = create_transparent_board_material(name + "_Mat", image_path)
    plane_obj.data.materials.append(mat)

    # Keyframe visibility for multi-panel shots so each panel appears on its exact beat
    if visible_start is not None and visible_end is not None:
        plane_obj.hide_viewport = True
        plane_obj.hide_render = True
        plane_obj.keyframe_insert(data_path="hide_viewport", frame=max(1, visible_start - 1))
        plane_obj.keyframe_insert(data_path="hide_render", frame=max(1, visible_start - 1))

        plane_obj.hide_viewport = False
        plane_obj.hide_render = False
        plane_obj.keyframe_insert(data_path="hide_viewport", frame=visible_start)
        plane_obj.keyframe_insert(data_path="hide_render", frame=visible_start)

        plane_obj.hide_viewport = True
        plane_obj.hide_render = True
        plane_obj.keyframe_insert(data_path="hide_viewport", frame=visible_end + 1)
        plane_obj.keyframe_insert(data_path="hide_render", frame=visible_end + 1)

    return plane_obj


def register_shot_in_visiongp(scene, shot_name, start_frame, end_frame, cam_obj):
    """
    Register the shot inside VisionGP's shot collection/API if present,
    supporting common VisionGP property/operator conventions cleanly.
    """
    # Check common VisionGP shot collection properties on scene
    for prop_name in ("visiongp_shots", "vgp_shots", "shots"):
        coll = getattr(scene, prop_name, None)
        if coll is not None and hasattr(coll, "add"):
            try:
                item = coll.add()
                if hasattr(item, "name"):
                    item.name = shot_name
                for start_attr in ("frame_start", "start_frame", "start"):
                    if hasattr(item, start_attr):
                        setattr(item, start_attr, int(start_frame))
                        break
                for end_attr in ("frame_end", "end_frame", "end"):
                    if hasattr(item, end_attr):
                        setattr(item, end_attr, int(end_frame))
                        break
                for cam_attr in ("camera", "cam", "camera_object"):
                    if hasattr(item, cam_attr):
                        setattr(item, cam_attr, cam_obj)
                        break
                return True
            except Exception:
                pass

    # Check nested scene.visiongp.shots
    vgp_root = getattr(scene, "visiongp", None) or getattr(scene, "vision_gp", None)
    if vgp_root is not None:
        coll = getattr(vgp_root, "shots", None)
        if coll is not None and hasattr(coll, "add"):
            try:
                item = coll.add()
                if hasattr(item, "name"):
                    item.name = shot_name
                for start_attr in ("frame_start", "start_frame", "start"):
                    if hasattr(item, start_attr):
                        setattr(item, start_attr, int(start_frame))
                        break
                for end_attr in ("frame_end", "end_frame", "end"):
                    if hasattr(item, end_attr):
                        setattr(item, end_attr, int(end_frame))
                        break
                for cam_attr in ("camera", "cam", "camera_object"):
                    if hasattr(item, cam_attr):
                        setattr(item, cam_attr, cam_obj)
                        break
                return True
            except Exception:
                pass

    return False


def build_visiongp_shots(context, data, base_dir, plane_distance=5.0):
    """
    Create VisionGP shots spaced at (next 100-frame mark + 200 frames after previous shot end),
    with a dedicated camera per shot and a transparent storyboard image plane attached to each camera.
    """
    scene = context.scene
    fps = int(data.get("fps", 24))
    res_x = int(data.get("resolutionX", 1920))
    res_y = int(data.get("resolutionY", 1080))
    aspect_ratio = float(data.get("aspectRatio", res_x / max(1, res_y)))

    # Use baked `shots` array if present (v2 manifest), otherwise treat each panel as a shot
    shots = data.get("shots")
    if not shots:
        shots = []
        for idx, p in enumerate(data.get("panels", []), start=1):
            dur = max(1, int(p.get("durationFrames", fps * 2)))
            shots.append({
                "shotNumber": idx,
                "shotName": f"SH{idx:03d}",
                "durationFrames": dur,
                "panels": [{
                    "index": idx,
                    "imageFile": p.get("imageFile", ""),
                    "transparentImageFile": p.get("transparentImageFile") or p.get("imageFile", ""),
                    "offsetFrames": 0,
                    "durationFrames": dur,
                }],
            })

    # Create or reuse a dedicated collection for ScriptSketch VisionGP cameras & planes
    coll_name = "ScriptSketch_Shots"
    shot_coll = bpy.data.collections.get(coll_name)
    if shot_coll is None:
        shot_coll = bpy.data.collections.new(coll_name)
        scene.collection.children.link(shot_coll)

    created_shots = 0
    prev_end_frame = None
    last_frame = 1

    for shot in shots:
        shot_num = int(shot.get("shotNumber", created_shots + 1))
        shot_name = shot.get("shotName") or f"SH{shot_num:03d}"
        dur_frames = max(1, int(shot.get("durationFrames", fps * 2)))

        if prev_end_frame is None:
            start_frame = 100
        else:
            start_frame = compute_next_shot_start(prev_end_frame)
        end_frame = start_frame + dur_frames - 1

        # Create shot camera
        cam_data = bpy.data.cameras.new(name=f"{shot_name}_Cam")
        cam_data.lens = 35.0
        cam_obj = bpy.data.objects.new(name=f"{shot_name}_Cam", object_data=cam_data)
        shot_coll.objects.link(cam_obj)
        # Space cameras slightly along X so they're easy to inspect in 3D view
        cam_obj.location = ((shot_num - 1) * 12.0, -8.0, 2.0)
        cam_obj.rotation_euler = (math.radians(90.0), 0.0, 0.0)

        # Bind camera to timeline marker at shot start_frame
        marker = scene.timeline_markers.new(name=shot_name, frame=start_frame)
        marker.camera = cam_obj

        # Attach transparent image plane(s) to this shot's camera
        shot_panels = shot.get("panels", [])
        multi_panel = len(shot_panels) > 1
        for p_idx, sp in enumerate(shot_panels):
            rel_alpha = sp.get("transparentImageFile") or sp.get("imageFile", "")
            img_path = os.path.normpath(os.path.join(base_dir, rel_alpha))
            p_offset = int(sp.get("offsetFrames", 0))
            p_dur = max(1, int(sp.get("durationFrames", dur_frames)))
            p_start = start_frame + p_offset
            p_end = p_start + p_dur - 1

            plane_name = f"{shot_name}_Board_{p_idx + 1:02d}" if multi_panel else f"{shot_name}_Board"
            create_camera_image_plane(
                collection=shot_coll,
                cam_obj=cam_obj,
                name=plane_name,
                image_path=img_path,
                aspect_ratio=aspect_ratio,
                distance=plane_distance,
                visible_start=p_start if multi_panel else None,
                visible_end=p_end if multi_panel else None,
            )

        # Register the shot in VisionGP's data model if available
        register_shot_in_visiongp(scene, shot_name, start_frame, end_frame, cam_obj)

        prev_end_frame = end_frame
        last_frame = max(last_frame, end_frame)
        created_shots += 1

    if created_shots > 0 and last_frame > scene.frame_end:
        scene.frame_end = last_frame

    return created_shots


_ASPECT_RATIOS = {
    "hd_16_9": 16.0 / 9.0,
    "flat_185": 1.85,
    "univisium_200": 2.0,
    "scope_239": 2.39,
    "academy_137": 1.375,
    "imax_143": 1.43,
}


def _hex_to_rgba(hex_str, alpha=1.0):
    s = str(hex_str or "#111111").lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return (0.07, 0.07, 0.07, float(alpha))
    r = int(s[0:2], 16) / 255.0
    g = int(s[2:4], 16) / 255.0
    b = int(s[4:6], 16) / 255.0
    return (r, g, b, float(alpha))


def _rasterize_sksk_panel_png(elements, aspect_ratio, out_path, width=960, transparent=False):
    """Rasterize a ScriptSketch vector panel natively inside Blender 4.3 using built-in NumPy."""
    import numpy as np

    height = max(64, int(round(width / max(0.5, aspect_ratio))))
    buf = np.zeros((height, width, 4), dtype=np.float32)
    if not transparent:
        buf[:, :, 0] = 0x77 / 255.0
        buf[:, :, 1] = 0x77 / 255.0
        buf[:, :, 2] = 0x77 / 255.0
        buf[:, :, 3] = 1.0

    # Match ScriptSketch world coordinates (FRAME_HEIGHT = 1000, centered at 0,0)
    frame_h = 1000.0
    frame_w = frame_h * aspect_ratio
    left = -frame_w / 2.0
    top = -frame_h / 2.0
    scale_x = width / frame_w
    scale_y = height / frame_h

    def to_px(wx, wy):
        px = (wx - left) * scale_x
        # Blender image pixels are bottom-up (y=0 at bottom)
        py = height - 1.0 - (wy - top) * scale_y
        return px, py

    def blend_disk(cx, cy, radius, rgba):
        r = max(1, int(math.ceil(radius)))
        x0 = max(0, int(math.floor(cx - r)))
        x1 = min(width - 1, int(math.ceil(cx + r)))
        y0 = max(0, int(math.floor(cy - r)))
        y1 = min(height - 1, int(math.ceil(cy + r)))
        if x1 < x0 or y1 < y0:
            return
        yy, xx = np.ogrid[y0 : y1 + 1, x0 : x1 + 1]
        mask = (xx - cx) ** 2 + (yy - cy) ** 2 <= radius * radius
        if not np.any(mask):
            return
        a = rgba[3]
        patch = buf[y0 : y1 + 1, x0 : x1 + 1]
        dst_a = patch[mask, 3:4]
        out_a = a + dst_a * (1.0 - a)
        safe_a = np.where(out_a > 1e-6, out_a, 1.0)
        src_rgb = np.array(rgba[:3], dtype=np.float32)
        patch[mask, :3] = (src_rgb * a + patch[mask, :3] * dst_a * (1.0 - a)) / safe_a
        patch[mask, 3:4] = out_a

    # Pass 1: Fills behind strokes (scanline polygon rasterization)
    for el in elements or []:
        if el.get("kind") != "fill":
            continue
        polys = el.get("polygons") or ([el.get("points")] if el.get("points") else [])
        rgba = _hex_to_rgba(el.get("color", "#666666"), el.get("opacity", 1.0))
        a = rgba[3]
        src_rgb = np.array(rgba[:3], dtype=np.float32)
        for poly in polys:
            if not poly or len(poly) < 3:
                continue
            pts = [to_px(p["x"], p["y"]) for p in poly]
            ys = [p[1] for p in pts]
            min_y = max(0, int(math.floor(min(ys))))
            max_y = min(height - 1, int(math.ceil(max(ys))))
            n = len(pts)
            for y in range(min_y, max_y + 1):
                xs = []
                for i in range(n):
                    x1, y1 = pts[i]
                    x2, y2 = pts[(i + 1) % n]
                    if (y1 <= y < y2) or (y2 <= y < y1):
                        t = (y - y1) / (y2 - y1)
                        xs.append(x1 + t * (x2 - x1))
                xs.sort()
                for k in range(0, len(xs) - 1, 2):
                    sx = max(0, int(math.floor(xs[k])))
                    ex = min(width - 1, int(math.ceil(xs[k + 1])))
                    if ex >= sx:
                        row = buf[y, sx : ex + 1]
                        dst_a = row[:, 3:4]
                        out_a = a + dst_a * (1.0 - a)
                        safe_a = np.where(out_a > 1e-6, out_a, 1.0)
                        row[:, :3] = (src_rgb * a + row[:, :3] * dst_a * (1.0 - a)) / safe_a
                        row[:, 3:4] = out_a

    # Pass 2: Strokes on top
    for el in elements or []:
        if el.get("kind") != "stroke":
            continue
        pts = el.get("points") or []
        if not pts:
            continue
        rgba = _hex_to_rgba(el.get("color", "#111111"), 1.0)
        base_size = float(el.get("size", 6.0)) * scale_x
        pressure_on = bool(el.get("pressureEnabled", True))
        if len(pts) == 1:
            px, py = to_px(pts[0]["x"], pts[0]["y"])
            pr = float(pts[0].get("pressure", 0.6)) if pressure_on else 0.75
            blend_disk(px, py, max(0.8, base_size * 0.5 * max(0.2, pr)), rgba)
            continue
        for i in range(len(pts) - 1):
            x1, y1 = to_px(pts[i]["x"], pts[i]["y"])
            x2, y2 = to_px(pts[i + 1]["x"], pts[i + 1]["y"])
            p1 = float(pts[i].get("pressure", 0.6)) if pressure_on else 0.75
            p2 = float(pts[i + 1].get("pressure", 0.6)) if pressure_on else 0.75
            dist = math.hypot(x2 - x1, y2 - y1)
            steps = max(1, int(math.ceil(dist / max(1.0, base_size * 0.25))))
            for s in range(steps + 1):
                t = s / steps
                cx = x1 + (x2 - x1) * t
                cy = y1 + (y2 - y1) * t
                pr = p1 + (p2 - p1) * t
                blend_disk(cx, cy, max(0.8, base_size * 0.5 * max(0.2, pr)), rgba)

    img = bpy.data.images.new(name="__sksk_tmp__", width=width, height=height, alpha=True)
    img.pixels.foreach_set(buf.ravel())
    img.filepath_raw = out_path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)


def convert_native_sksk_to_manifest(sksk_data, sksk_path):
    """
    Convert a native .sksk project file directly into a Blender manifest + cached PNGs
    so artists can open .sksk files directly in Blender without a separate export step!
    """
    fps = int(sksk_data.get("fps", 24))
    aspect_id = sksk_data.get("aspectRatioId", "scope_239")
    aspect_ratio = _ASPECT_RATIOS.get(aspect_id, 16.0 / 9.0)
    res_x = 1920
    res_y = max(128, int(round(res_x / aspect_ratio)))

    base_dir = os.path.dirname(sksk_path)
    stem = os.path.splitext(os.path.basename(sksk_path))[0]
    cache_dir = os.path.join(base_dir, f"{stem}_blender_frames")
    os.makedirs(cache_dir, exist_ok=True)

    raw_panels = sksk_data.get("panels", [])
    manifest_panels = []
    shots = []
    current_shot = None
    shot_counter = 0

    for i, p in enumerate(raw_panels):
        idx = i + 1
        dur_sec = float(p.get("durationSeconds", 2.0))
        dur_frames = max(1, int(round(dur_sec * fps)))
        elements = (p.get("backgroundElements") or []) + (p.get("elements") or [])

        opaque_rel = os.path.join(f"{stem}_blender_frames", f"panel_{idx:04d}.png")
        alpha_rel = os.path.join(f"{stem}_blender_frames", f"panel_{idx:04d}_alpha.png")
        _rasterize_sksk_panel_png(elements, aspect_ratio, os.path.join(base_dir, opaque_rel), width=960, transparent=False)
        _rasterize_sksk_panel_png(elements, aspect_ratio, os.path.join(base_dir, alpha_rel), width=960, transparent=True)

        p_entry = {
            "index": idx,
            "imageFile": opaque_rel,
            "transparentImageFile": alpha_rel,
            "durationSeconds": dur_sec,
            "durationFrames": dur_frames,
            "scriptType": p.get("scriptType", "action"),
            "character": p.get("character"),
            "text": p.get("text", ""),
            "sequenceCode": p.get("sequenceCode"),
        }
        manifest_panels.append(p_entry)

        shot_id = p.get("shotId")
        if current_shot is None or not shot_id or current_shot.get("_shotId") != shot_id:
            shot_counter += 1
            current_shot = {
                "_shotId": shot_id,
                "shotNumber": shot_counter,
                "durationFrames": dur_frames,
                "panels": [{**p_entry, "offsetFrames": 0}],
            }
            shots.append(current_shot)
        else:
            offset = current_shot["durationFrames"]
            current_shot["durationFrames"] += dur_frames
            current_shot["panels"].append({**p_entry, "offsetFrames": offset})

    return {
        "fps": fps,
        "resolutionX": res_x,
        "resolutionY": res_y,
        "aspectRatio": aspect_ratio,
        "panels": manifest_panels,
        "shots": shots,
    }


def import_scriptsketch_manifest(
    context,
    manifest_path,
    clear_existing=False,
    image_channel=1,
    text_channel=2,
    font_size=34,
    text_y_position=0.07,
    wrap_chars=58,
    create_visiongp_shots=True,
    plane_distance=5.0,
):
    if not os.path.isfile(manifest_path):
        return False, f"File not found: {manifest_path}"

    with open(manifest_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    # Native .sksk project file detection: rasterize vectors directly inside Blender!
    if manifest_path.lower().endswith(".sksk") or ("schemaVersion" in data and "aspectRatioId" in data):
        data = convert_native_sksk_to_manifest(data, manifest_path)

    panels = data.get("panels", [])
    if not panels:
        return False, "No panels found in ScriptSketch manifest."

    base_dir = os.path.dirname(manifest_path)
    scene = context.scene

    # Ensure Video Sequence Editor exists
    if not scene.sequence_editor:
        scene.sequence_editor_create()
    seq_editor = scene.sequence_editor

    # Configure render resolution & FPS to match the ScriptSketch show aspect ratio
    fps = int(data.get("fps", 24))
    res_x = int(data.get("resolutionX", 1920))
    res_y = int(data.get("resolutionY", 1080))
    scene.render.fps = fps
    scene.render.fps_base = 1.0
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100

    sequences = seq_editor.sequences

    if clear_existing:
        for s in list(sequences):
            sequences.remove(s)

    courier_font = find_courier_font()

    cursor_frame = 1
    imported_count = 0

    for entry in panels:
        idx = entry.get("index", imported_count + 1)
        rel_img = entry.get("imageFile", "")
        img_path = os.path.normpath(os.path.join(base_dir, rel_img))
        dur_frames = max(1, int(entry.get("durationFrames", fps * 2)))
        start_frame = int(entry.get("startFrame", cursor_frame))
        end_frame = start_frame + dur_frames

        # 1. Image strip on image_channel
        if os.path.isfile(img_path):
            img_strip = sequences.new_image(
                name=f"Panel_{idx:04d}",
                filepath=img_path,
                channel=image_channel,
                frame_start=start_frame,
                fit_method="FIT",
            )
            img_strip.frame_final_duration = dur_frames
        else:
            color_strip = sequences.new_effect(
                name=f"Panel_{idx:04d}_Missing",
                type="COLOR",
                channel=image_channel,
                frame_start=start_frame,
                frame_end=end_frame,
            )
            color_strip.color = (0.15, 0.15, 0.18)

        # 2. Text layer on top of the shot (Courier, center-justified, near bottom of frame)
        raw_text = entry.get("displayText") or entry.get("text") or ""
        wrapped_lines = []
        for raw_line in raw_text.splitlines():
            wrapped_lines.extend(textwrap.wrap(raw_line, width=wrap_chars) or [""])
        formatted_text = "\n".join(wrapped_lines)

        text_strip = sequences.new_effect(
            name=f"Text_{idx:04d}",
            type="TEXT",
            channel=text_channel,
            frame_start=start_frame,
            frame_end=end_frame,
        )
        text_strip.text = formatted_text
        text_strip.font_size = font_size
        text_strip.color = (1.0, 1.0, 1.0, 1.0)
        text_strip.blend_type = "ALPHA_OVER"

        text_strip.align_x = "CENTER"
        text_strip.align_y = "BOTTOM"
        text_strip.location = (0.5, text_y_position)

        text_strip.use_shadow = True
        text_strip.shadow_color = (0.0, 0.0, 0.0, 0.85)
        if hasattr(text_strip, "use_box"):
            text_strip.use_box = True
            text_strip.box_color = (0.0, 0.0, 0.0, 0.65)
            text_strip.box_margin = 0.015

        if courier_font is not None:
            text_strip.font = courier_font

        cursor_frame = end_frame
        imported_count += 1

    scene.frame_start = 1
    scene.frame_end = max(1, cursor_frame - 1)
    scene.frame_current = 1

    # 3. VisionGP integration: if VisionGP is loaded, create spaced shots + camera transparent planes!
    vgp_msg = ""
    if create_visiongp_shots and is_visiongp_loaded():
        shot_count = build_visiongp_shots(context, data, base_dir, plane_distance=plane_distance)
        vgp_msg = f" + created {shot_count} VisionGP camera shots with transparent image planes."

    return True, f"Imported {imported_count} timed panels ({cursor_frame - 1} VSE frames @ {fps} fps){vgp_msg}"


class SCRIPTSKETCH_OT_import_vse(bpy.types.Operator, ImportHelper):
    """Import timed ScriptSketch storyboard panels into Blender 4.3 VSE and VisionGP"""
    bl_idname = "scriptsketch.import_vse"
    bl_label = "Import ScriptSketch Storyboard"
    bl_options = {"REGISTER", "UNDO"}

    filename_ext = ".sksk"
    filter_glob: StringProperty(
        default="*.sksk;*.json",
        options={"HIDDEN"},
        maxlen=255,
    )

    clear_existing: BoolProperty(
        name="Clear Existing VSE Strips",
        description="Remove existing VSE strips before importing",
        default=False,
    )
    image_channel: IntProperty(
        name="Image Channel",
        description="VSE channel for storyboard panel images",
        default=1,
        min=1,
        max=64,
    )
    text_channel: IntProperty(
        name="Text Channel",
        description="VSE channel for Courier script text strips",
        default=2,
        min=1,
        max=64,
    )
    font_size: IntProperty(
        name="Font Size",
        description="Courier font size for script text overlay",
        default=34,
        min=10,
        max=120,
    )
    text_y_position: FloatProperty(
        name="Bottom Offset (Y)",
        description="Vertical anchor near bottom of frame (0.0 = bottom edge, 1.0 = top)",
        default=0.07,
        min=0.01,
        max=0.45,
    )
    create_visiongp_shots: BoolProperty(
        name="Create VisionGP Shots (if loaded)",
        description=(
            "When VisionGP is enabled, create shots spaced at next 100-frame mark + 200 frames "
            "with a transparent storyboard image plane attached to each shot's camera"
        ),
        default=True,
    )
    plane_distance: FloatProperty(
        name="Camera Plane Distance",
        description="Distance in front of each shot camera to attach the transparent storyboard plane",
        default=5.0,
        min=0.5,
        max=50.0,
    )

    def execute(self, context):
        ok, msg = import_scriptsketch_manifest(
            context=context,
            manifest_path=self.filepath,
            clear_existing=self.clear_existing,
            image_channel=self.image_channel,
            text_channel=self.text_channel,
            font_size=self.font_size,
            text_y_position=self.text_y_position,
            create_visiongp_shots=self.create_visiongp_shots,
            plane_distance=self.plane_distance,
        )
        if not ok:
            self.report({"ERROR"}, msg)
            return {"CANCELLED"}
        self.report({"INFO"}, msg)
        return {"FINISHED"}


class SCRIPTSKETCH_PT_vse_panel(bpy.types.Panel):
    """ScriptSketch panel in the Blender 4.3 Video Sequence Editor sidebar"""
    bl_label = "ScriptSketch"
    bl_idname = "SCRIPTSKETCH_PT_vse_panel"
    bl_space_type = "SEQUENCE_EDITOR"
    bl_region_type = "UI"
    bl_category = "ScriptSketch"

    def draw(self, context):
        layout = self.layout
        layout.label(text="Timed Storyboard Importer")
        vgp_loaded = is_visiongp_loaded()
        layout.label(
            text="VisionGP: Detected" if vgp_loaded else "VisionGP: Not Loaded",
            icon="CHECKMARK" if vgp_loaded else "INFO",
        )
        layout.operator(
            SCRIPTSKETCH_OT_import_vse.bl_idname,
            text="Import ScriptSketch (.json)",
            icon="SEQUENCE",
        )


class SCRIPTSKETCH_PT_view3d_panel(bpy.types.Panel):
    """ScriptSketch panel in the 3D Viewport sidebar for VisionGP shot workflows"""
    bl_label = "ScriptSketch"
    bl_idname = "SCRIPTSKETCH_PT_view3d_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "ScriptSketch"

    def draw(self, context):
        layout = self.layout
        layout.label(text="Storyboard & VisionGP Shots")
        vgp_loaded = is_visiongp_loaded()
        layout.label(
            text="VisionGP: Detected" if vgp_loaded else "VisionGP: Not Loaded",
            icon="CHECKMARK" if vgp_loaded else "INFO",
        )
        layout.operator(
            SCRIPTSKETCH_OT_import_vse.bl_idname,
            text="Import ScriptSketch (.json)",
            icon="CAMERA_DATA",
        )


def menu_func_import(self, context):
    self.layout.operator(
        SCRIPTSKETCH_OT_import_vse.bl_idname,
        text="ScriptSketch Storyboard (.json)",
    )


classes = (
    SCRIPTSKETCH_OT_import_vse,
    SCRIPTSKETCH_PT_vse_panel,
    SCRIPTSKETCH_PT_view3d_panel,
)


def register():
    for cls in classes:
        bpy.utils.register_class(cls)
    bpy.types.TOPBAR_MT_file_import.append(menu_func_import)


def unregister():
    bpy.types.TOPBAR_MT_file_import.remove(menu_func_import)
    for cls in reversed(classes):
        bpy.utils.unregister_class(cls)


if __name__ == "__main__":
    register()
