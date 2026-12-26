"""Save flybody's fruit fly as small JSON: its bodies, hinges and thinned meshes.

Usage: export_body.py <fruitfly.xml> <body.json>. Lengths are in centimetres, as in flybody.
"""

import base64
import json
import sys
from pathlib import Path

import fast_simplification
import mujoco
import numpy as np

# Triangles kept per mesh: this share, within these limits.
KEPT_SHARE = 0.16
FEWEST, MOST = 120, 3600
MESH = mujoco.mjtGeom.mjGEOM_MESH
HINGE = mujoco.mjtJoint.mjJNT_HINGE


def pack(values: np.ndarray) -> str:
    return base64.b64encode(values.tobytes()).decode()


def rounded(values: np.ndarray) -> list[float]:
    return np.round(values, 6).tolist()


def thin_mesh(model: mujoco.MjModel, mesh: int) -> dict[str, str]:
    """The mesh's points as uint16 within its box, and its triangles."""
    points = model.mesh_vert[model.mesh_vertadr[mesh] :][: model.mesh_vertnum[mesh]]
    faces = model.mesh_face[model.mesh_faceadr[mesh] :][: model.mesh_facenum[mesh]]
    points, joined = np.unique(points, axis=0, return_inverse=True)
    faces = joined.reshape(-1)[faces]
    keep = int(np.clip(len(faces) * KEPT_SHARE, FEWEST, MOST))
    if keep < len(faces):
        points, faces = fast_simplification.simplify(
            points.astype(np.float32), faces.astype(np.int32), target_count=keep
        )
    low, high = points.min(0), points.max(0)
    size = np.maximum(high - low, 1e-9)
    return {
        "low": rounded(low),
        "size": rounded(size),
        "points": pack(np.round((points - low) / size * 65535).astype("<u2")),
        "faces": pack(faces.astype("<u2")),
        "count": len(faces),
    }


def main() -> None:
    model = mujoco.MjModel.from_xml_path(sys.argv[1])
    bodies = []
    for number in range(1, model.nbody):
        joints = [
            {
                "name": model.joint(joint).name,
                "axis": rounded(model.jnt_axis[joint]),
                "at": rounded(model.jnt_pos[joint]),
                "rest": round(float(model.qpos_spring[model.jnt_qposadr[joint]]), 4),
            }
            for joint in range(model.njnt)
            if model.jnt_bodyid[joint] == number and model.jnt_type[joint] == HINGE
        ]
        meshes = [
            {
                "mesh": int(model.geom_dataid[geom]),
                "at": rounded(model.geom_pos[geom]),
                "turn": rounded(model.geom_quat[geom]),
                "color": rounded(model.mat_rgba[model.geom_matid[geom]]),
                "material": model.mat(model.geom_matid[geom]).name,
            }
            for geom in range(model.ngeom)
            if model.geom_bodyid[geom] == number and model.geom_type[geom] == MESH
        ]
        bodies.append(
            {
                "name": model.body(number).name,
                "parent": int(model.body_parentid[number]) - 1,
                "at": rounded(model.body_pos[number]),
                "turn": rounded(model.body_quat[number]),
                "joints": joints,
                "meshes": meshes,
            }
        )
    meshes = [thin_mesh(model, mesh) for mesh in range(model.nmesh)]
    target = Path(sys.argv[2])
    target.write_text(json.dumps({"bodies": bodies, "meshes": meshes}, separators=(",", ":")))
    print(f"{sum(mesh['count'] for mesh in meshes)} triangles, {len(bodies)} bodies")
    print(f"{target} {target.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
