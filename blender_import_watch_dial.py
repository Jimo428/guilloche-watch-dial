import bpy
from pathlib import Path

OBJ_PATH = Path.home() / "Downloads" / "watch_dial_guilloche.obj"


def import_obj(filepath: Path):
    if hasattr(bpy.ops.wm, "obj_import"):
        bpy.ops.wm.obj_import(filepath=str(filepath))
    else:
        bpy.ops.import_scene.obj(filepath=str(filepath))


def setup_scene():
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 0.001


def finalize_selection():
    selected = bpy.context.selected_objects
    for obj in selected:
        if obj.type != "MESH":
            continue
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.shade_smooth()


if OBJ_PATH.exists():
    setup_scene()
    import_obj(OBJ_PATH)
    finalize_selection()
else:
    print(f"OBJ file not found: {OBJ_PATH}")
