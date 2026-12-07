import json
from pathlib import Path
import mne
import numpy as np

fs_dir = mne.datasets.fetch_fsaverage(verbose=False)
subjects_dir = Path(fs_dir).parent

# Use MNE's built-in ico5 subsampling on the real pial surface (no VTK needed)
src = mne.setup_source_space(
    "fsaverage", spacing="ico5", surface="pial", subjects_dir=subjects_dir, add_dist=False, verbose=False
)

lh, rh = src[0], src[1]
lh_verts = lh["rr"][lh["vertno"]].astype(np.float32)
rh_verts = rh["rr"][rh["vertno"]].astype(np.float32)

# Remap original pial triangle indices to the ico5 vertex subset
lh_map = np.full(len(lh["rr"]), -1, dtype=np.int32)
lh_map[lh["vertno"]] = np.arange(len(lh["vertno"]), dtype=np.int32)
lh_faces = lh_map[lh["use_tris"]]

rh_map = np.full(len(rh["rr"]), -1, dtype=np.int32)
rh_map[rh["vertno"]] = np.arange(len(rh["vertno"]), dtype=np.int32)
rh_faces = rh_map[rh["use_tris"]] + len(lh_verts)

verts = np.vstack([lh_verts, rh_verts])
faces = np.vstack([lh_faces, rh_faces])

# Convert FreeSurfer RAS (X=Right, Y=Anterior, Z=Superior) -> Three.js (X=Right, Y=Up, Z=Forward)
verts_three = np.column_stack([verts[:, 0], verts[:, 2], verts[:, 1]])
verts_three -= verts_three.mean(axis=0)
verts_three /= np.max(np.linalg.norm(verts_three, axis=1))

out_path = Path(__file__).resolve().parent.parent / "frontend" / "public" / "brain_mesh.json"
out_path.parent.mkdir(parents=True, exist_ok=True)

with open(out_path, "w") as f:
    json.dump({
        "positions": np.round(verts_three, 5).flatten().tolist(),
        "indices": faces.flatten().tolist(),
    }, f)

print(f"Saved real MRI brain mesh: {len(verts_three)} vertices, {len(faces)} triangles -> {out_path}")
