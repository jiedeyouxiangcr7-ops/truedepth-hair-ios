"""Stage symmetric head mirror map and barycentric (.mhclo-style) surface bindings
for buzz shell and all curated hair meshes into ios/assets_src/*.npz.
"""

from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "ios" / "assets_src"
ORIGIN_DM = np.array([0.0, 7.1793, 0.8429], dtype=np.float64)

HAIR_KEYS = [
    "short01",
    "short02",
    "short03",
    "short04",
    "mhair02",
    "hair05",
    "maxwell",
    "curtain",
    "afro",
    "curly_med",
    "shaggy_wolf",
]


def compute_welded_normals(pos: np.ndarray, tris: np.ndarray) -> np.ndarray:
    nrm = np.zeros_like(pos, dtype=np.float64)
    p0 = pos[tris[:, 0]]
    p1 = pos[tris[:, 1]]
    p2 = pos[tris[:, 2]]
    fn = np.cross(p1 - p0, p2 - p0)
    for k in range(3):
        np.add.at(nrm, tris[:, k], fn)

    # Weld coincident vertices (e.g., beveled neck seam) within 0.2 mm
    keys = np.rint(pos * 5000.0).astype(np.int64)
    sums = {}
    for i in range(len(pos)):
        k = (int(keys[i, 0]), int(keys[i, 1]), int(keys[i, 2]))
        if k in sums:
            sums[k] += nrm[i]
        else:
            sums[k] = nrm[i].copy()
    for i in range(len(pos)):
        k = (int(keys[i, 0]), int(keys[i, 1]), int(keys[i, 2]))
        v = sums[k]
        l = np.linalg.norm(v)
        nrm[i] = v / l if l > 1e-12 else np.array([0.0, 0.0, 1.0])
    return nrm


def compute_head_mirror(pos_m: np.ndarray) -> np.ndarray:
    mir = pos_m.copy()
    mir[:, 0] = -mir[:, 0]
    d2 = np.sum((pos_m[None, :, :] - mir[:, None, :]) ** 2, axis=-1)
    idx = np.argmin(d2, axis=1)
    max_err_mm = np.sqrt(d2[np.arange(len(pos_m)), idx].max()) * 1000.0
    assert max_err_mm < 0.05, f"Unexpected head symmetry error: {max_err_mm}mm"
    return idx.astype(np.uint16)


def closest_point_on_triangles_batch(P: np.ndarray, A: np.ndarray, B: np.ndarray, C: np.ndarray):
    """Exact vectorized Ericson closest-point-on-triangle over (Q, K, 3) candidates."""
    # P: (Q, 1, 3), A/B/C: (Q, K, 3)
    ab = B - A
    ac = C - A
    ap = P - A

    d1 = np.sum(ab * ap, axis=-1)
    d2 = np.sum(ac * ap, axis=-1)
    d3 = np.sum(ab * (P - B), axis=-1)
    d4 = np.sum(ac * (P - B), axis=-1)
    d5 = np.sum(ab * (P - C), axis=-1)
    d6 = np.sum(ac * (P - C), axis=-1)

    vc = d1 * d4 - d3 * d2
    vb = d5 * d2 - d1 * d6
    va = d3 * d6 - d5 * d4

    # Default interior barycentric coordinates
    denom = np.maximum(va + vb + vc, 1e-18)
    v_int = vb / denom
    w_int = vc / denom
    u_int = 1.0 - v_int - w_int

    # Edge AB projection
    t_ab = np.clip(d1 / np.maximum(d1 - d3, 1e-18), 0.0, 1.0)
    # Edge AC projection
    t_ac = np.clip(d2 / np.maximum(d2 - d6, 1e-18), 0.0, 1.0)
    # Edge BC projection
    num_bc = d4 - d3
    den_bc = np.maximum((d4 - d3) + (d5 - d6), 1e-18)
    t_bc = np.clip(num_bc / den_bc, 0.0, 1.0)

    u = u_int.copy()
    v = v_int.copy()
    w = w_int.copy()

    # Check regions in Ericson priority order
    m_va = (d1 <= 0.0) & (d2 <= 0.0)
    u[m_va], v[m_va], w[m_va] = 1.0, 0.0, 0.0

    m_vb = (~m_va) & (d3 >= 0.0) & (d4 <= d3)
    u[m_vb], v[m_vb], w[m_vb] = 0.0, 1.0, 0.0

    m_vc = (~m_va) & (~m_vb) & (d6 >= 0.0) & (d5 <= d6)
    u[m_vc], v[m_vc], w[m_vc] = 0.0, 0.0, 1.0

    m_eab = (~m_va) & (~m_vb) & (~m_vc) & (vc <= 0.0) & (d1 >= 0.0) & (d3 <= 0.0)
    u[m_eab] = 1.0 - t_ab[m_eab]
    v[m_eab] = t_ab[m_eab]
    w[m_eab] = 0.0

    m_eac = (~m_va) & (~m_vb) & (~m_vc) & (~m_eab) & (vb <= 0.0) & (d2 >= 0.0) & (d6 <= 0.0)
    u[m_eac] = 1.0 - t_ac[m_eac]
    v[m_eac] = 0.0
    w[m_eac] = t_ac[m_eac]

    m_ebc = (~m_va) & (~m_vb) & (~m_vc) & (~m_eab) & (~m_eac) & (va <= 0.0) & (d4 >= d3) & (d5 >= d6)
    u[m_ebc] = 0.0
    v[m_ebc] = 1.0 - t_bc[m_ebc]
    w[m_ebc] = t_bc[m_ebc]

    closest = u[..., None] * A + v[..., None] * B + w[..., None] * C
    dist2 = np.sum((P - closest) ** 2, axis=-1)
    best_k = np.argmin(dist2, axis=1)
    q_idx = np.arange(len(P))
    return (
        best_k,
        u[q_idx, best_k],
        v[q_idx, best_k],
        w[q_idx, best_k],
        closest[q_idx, best_k],
    )


def compute_surface_bindings(
    hair_pos_dm: np.ndarray, head_pos_m: np.ndarray, head_nrm: np.ndarray, head_tris: np.ndarray
):
    pts_m = (hair_pos_dm.astype(np.float64) - ORIGIN_DM) * 0.1
    A_all = head_pos_m[head_tris[:, 0]]
    B_all = head_pos_m[head_tris[:, 1]]
    C_all = head_pos_m[head_tris[:, 2]]
    centroids = (A_all + B_all + C_all) / 3.0

    n_verts = len(pts_m)
    K = min(160, len(head_tris))
    bind_idx = np.zeros((n_verts, 3), dtype=np.uint16)
    bind_w = np.zeros((n_verts, 2), dtype=np.float32)
    bind_off = np.zeros((n_verts, 3), dtype=np.float32)

    batch_size = 256
    max_recon_err_mm = 0.0

    for start in range(0, n_verts, batch_size):
        end = min(n_verts, start + batch_size)
        batch = pts_m[start:end]
        cd2 = np.sum((batch[:, None, :] - centroids[None, :, :]) ** 2, axis=-1)
        cand = np.argpartition(cd2, K - 1, axis=1)[:, :K]

        best_k, u, v, w, closest = closest_point_on_triangles_batch(
            batch[:, None, :],
            A_all[cand],
            B_all[cand],
            C_all[cand],
        )
        tri_ids = cand[np.arange(len(batch)), best_k]
        tris_sel = head_tris[tri_ids]
        bind_idx[start:end] = tris_sel
        bind_w[start:end, 0] = u.astype(np.float32)
        bind_w[start:end, 1] = v.astype(np.float32)

        N = (
            u[:, None] * head_nrm[tris_sel[:, 0]]
            + v[:, None] * head_nrm[tris_sel[:, 1]]
            + w[:, None] * head_nrm[tris_sel[:, 2]]
        )
        N_len = np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
        N = N / N_len

        use_x = np.abs(N[:, 1]) >= 0.92
        ref = np.tile(np.array([0.0, 1.0, 0.0]), (len(batch), 1))
        ref[use_x] = [1.0, 0.0, 0.0]
        T = np.cross(ref, N)
        T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-12)
        B = np.cross(N, T)

        delta = batch - closest
        dt = np.sum(delta * T, axis=1)
        db = np.sum(delta * B, axis=1)
        dn = np.sum(delta * N, axis=1)
        off = np.stack([dt, db, dn], axis=1).astype(np.float32)
        bind_off[start:end] = off

        recon = (
            closest
            + off[:, 0:1].astype(np.float64) * T
            + off[:, 1:2].astype(np.float64) * B
            + off[:, 2:3].astype(np.float64) * N
        )
        err_mm = float(np.max(np.linalg.norm(recon - batch, axis=1)) * 1000.0)
        if err_mm > max_recon_err_mm:
            max_recon_err_mm = err_mm

    assert max_recon_err_mm < 0.05, f"Binding reconstruction error too high: {max_recon_err_mm}mm"
    return bind_idx, bind_w, bind_off, max_recon_err_mm


def main():
    hb_path = SRC / "head_and_buzz.npz"
    hb = dict(np.load(hb_path))
    head_pos_dm = hb["head_pos"].astype(np.float64)
    head_tris = hb["head_tris"].astype(np.int32)
    head_pos_m = (head_pos_dm - ORIGIN_DM) * 0.1
    head_nrm = compute_welded_normals(head_pos_m, head_tris)
    head_mirror = compute_head_mirror(head_pos_m)

    b_idx, b_w, b_off, b_err = compute_surface_bindings(hb["buzz_pos"], head_pos_m, head_nrm, head_tris)
    hb["head_mirror"] = head_mirror
    hb["head_nrm"] = head_nrm.astype(np.float32)
    hb["buzz_bind_idx"] = b_idx
    hb["buzz_bind_w"] = b_w
    hb["buzz_bind_off"] = b_off
    np.savez_compressed(hb_path, **hb)
    print(f"  staged {'buzz':12s}: v={len(b_idx):4d} err={b_err:.4f}mm")

    for key in HAIR_KEYS:
        p = SRC / f"hair_{key}.npz"
        d = dict(np.load(p))
        idx, w, off, err = compute_surface_bindings(d["pos"], head_pos_m, head_nrm, head_tris)
        d["bind_idx"] = idx
        d["bind_w"] = w
        d["bind_off"] = off
        np.savez_compressed(p, **d)
        print(f"  staged {key:12s}: v={len(idx):4d} err={err:.4f}mm")


if __name__ == "__main__":
    main()
