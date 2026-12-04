"""Re-export high-resolution (512/1024) hair textures from source art with
component-guarded morphological hole closing and anisotropic hairline strand feathering.

Produces compact Grayscale+Alpha (PNG color_type=4) textures in ios/assets_src/.
"""

import argparse
import struct
import zlib
from collections import deque
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
SRC_OUT = ROOT / "ios" / "assets_src"
DEFAULT_CANDIDATES = Path(
    r"C:\Users\32749\.gemini\antigravity\brain\e3049a2e-864f-4a3d-bb3c-2db9a7a21cce\scratch\candidates"
)

SPECS = [
    ("short01", "sys_cc0/hair/short01/short01_diffuse.png", 512, False, True),
    ("short02", "sys_cc0/hair/short02/short02_diffuse.png", 512, False, True),
    ("short03", "sys_cc0/hair/short03/short03_diffuse.png", 512, False, False),  # Preserve comma bangs cutout shape
    ("short04", "sys_cc0/hair/short04/short04_diffuse.png", 512, False, True),
    ("mhair02", "hair01_cc0/hair/culturalibre_hair_02/male02_diffuse_black.png", 1024, False, True),
    ("hair05", "hair01_cc0/hair/culturalibre_hair_05/hair_05.png", 256, True, False),
    ("maxwell", "hair02_ccby/hair/elvs_maxwell_hair/maxhairtex6.png", 512, False, True),
    ("curtain", "hair02_ccby/hair/elvs_short_daisy_hair/daisyhair1.png", 1024, False, False),
    ("afro", "sys_cc0/hair/afro01/afro_diffuse.png", 512, False, True),
    ("curly_med", "hair03_ccby/hair/punkduck_alpha7_curly2/curly2.png", 1024, False, True),
    ("shaggy_wolf", "hair03_ccby/hair/punkduck_alpha7_long2/long2_alpha7.png", 1024, False, True),
]


def fast_decode_png(data: bytes) -> np.ndarray:
    """Decode non-interlaced 8-bit PNG into HxWx4 uint8 RGBA via vectorized scanline unfiltering."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Invalid PNG header")
    pos = 8
    w = h = bit_depth = color_type = 0
    plte = None
    trns = None
    idat = bytearray()
    while pos < len(data):
        length, ctype = struct.unpack_from(">I4s", data, pos)
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            w, h, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
            if bit_depth != 8 or interlace != 0:
                raise ValueError(f"Unsupported PNG format: bit_depth={bit_depth}, interlace={interlace}")
        elif ctype == b"PLTE":
            plte = np.frombuffer(chunk, dtype=np.uint8).reshape(-1, 3)
        elif ctype == b"tRNS":
            trns = np.frombuffer(chunk, dtype=np.uint8)
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break

    raw = zlib.decompress(bytes(idat))
    bpp = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color_type]
    stride = w * bpp
    buf = np.frombuffer(raw, dtype=np.uint8).reshape(h, stride + 1)
    ftypes = buf[:, 0]
    rows = buf[:, 1:].astype(np.int16)
    out = np.empty((h, stride), dtype=np.uint8)
    prev = np.zeros(stride, dtype=np.int16)

    for y in range(h):
        ft = int(ftypes[y])
        row = rows[y]
        if ft == 0:
            cur = row
        elif ft == 1:
            cur = row.copy()
            for x in range(bpp, stride):
                cur[x] = (cur[x] + cur[x - bpp]) & 0xFF
        elif ft == 2:
            cur = (row + prev) & 0xFF
        elif ft == 3:
            cur = row.copy()
            cur[:bpp] = (cur[:bpp] + (prev[:bpp] >> 1)) & 0xFF
            for x in range(bpp, stride):
                cur[x] = (cur[x] + ((cur[x - bpp] + prev[x]) >> 1)) & 0xFF
        elif ft == 4:
            cur = row.copy()
            cur[:bpp] = (cur[:bpp] + prev[:bpp]) & 0xFF
            for x in range(bpp, stride):
                a = int(cur[x - bpp])
                b = int(prev[x])
                c = int(prev[x - bpp])
                p = a + b - c
                pa = abs(p - a)
                pb = abs(p - b)
                pc = abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                cur[x] = (cur[x] + pr) & 0xFF
        else:
            raise ValueError(f"Unsupported PNG filter {ft}")
        out[y] = cur.astype(np.uint8)
        prev = out[y].astype(np.int16)

    arr = out.reshape(h, w, bpp)
    if color_type == 6:
        return arr
    if color_type == 2:
        rgba = np.full((h, w, 4), 255, dtype=np.uint8)
        rgba[..., :3] = arr
        return rgba
    if color_type == 4:
        rgba = np.zeros((h, w, 4), dtype=np.uint8)
        rgba[..., :3] = arr[..., :1]
        rgba[..., 3] = arr[..., 1]
        return rgba
    if color_type == 0:
        rgba = np.full((h, w, 4), 255, dtype=np.uint8)
        rgba[..., :3] = arr[..., :1]
        return rgba
    if color_type == 3 and plte is not None:
        rgba = np.full((h, w, 4), 255, dtype=np.uint8)
        rgba[..., :3] = plte[arr[..., 0]]
        if trns is not None:
            lut = np.full(256, 255, dtype=np.uint8)
            lut[: len(trns)] = trns
            rgba[..., 3] = lut[arr[..., 0]]
        return rgba
    raise ValueError(f"Unsupported PNG color_type={color_type}")


def encode_png_la(lum_u8: np.ndarray, alpha_u8: np.ndarray) -> bytes:
    """Encode 2-channel Grayscale+Alpha PNG (color_type=4) with vectorized Paeth filtering."""
    h, w = lum_u8.shape
    la = np.stack([lum_u8, alpha_u8], axis=-1).reshape(h, w * 2).astype(np.int16)
    prev = np.zeros((h, w * 2), dtype=np.int16)
    prev[1:] = la[:-1]
    left = np.zeros((h, w * 2), dtype=np.int16)
    left[:, 2:] = la[:, :-2]
    upleft = np.zeros((h, w * 2), dtype=np.int16)
    upleft[1:, 2:] = la[:-1, :-2]

    p = left + prev - upleft
    pa = np.abs(p - left)
    pb = np.abs(p - prev)
    pc = np.abs(p - upleft)
    pr = np.where((pa <= pb) & (pa <= pc), left, np.where(pb <= pc, prev, upleft))
    filt = ((la - pr) & 0xFF).astype(np.uint8)
    raw = np.concatenate([np.full((h, 1), 4, dtype=np.uint8), filt], axis=1).tobytes()
    comp = zlib.compress(raw, level=9)

    def chunk(ct: bytes, payload: bytes) -> bytes:
        return struct.pack(">I", len(payload)) + ct + payload + struct.pack(">I", zlib.crc32(ct + payload) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 4, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", comp) + chunk(b"IEND", b"")


def resample_premultiplied(rgba: np.ndarray, target_size: int) -> np.ndarray:
    """Alpha-premultiplied area box downsample or bilinear resample (never nearest-neighbor)."""
    h, w, _ = rgba.shape
    if h == target_size and w == target_size:
        return rgba.copy()

    f = rgba.astype(np.float32)
    if h >= target_size and w >= target_size and h % target_size == 0 and w % target_size == 0:
        fh, fw = h // target_size, w // target_size
        blocks = f.reshape(target_size, fh, target_size, fw, 4)
        alpha = blocks[..., 3:4]
        wsum = alpha.sum(axis=(1, 3))
        rgb_sum = (blocks[..., :3] * alpha).sum(axis=(1, 3))
        out = np.zeros((target_size, target_size, 4), dtype=np.float32)
        mask = wsum[..., 0] > 1e-3
        out[mask, :3] = rgb_sum[mask] / wsum[mask]
        if not mask.all():
            out[~mask, :3] = blocks[..., :3].mean(axis=(1, 3))[~mask]
        out[..., 3] = alpha.mean(axis=(1, 3))[..., 0]
        return np.clip(out, 0, 255).astype(np.uint8)

    # Separable bilinear premultiplied resize fallback
    ys = np.linspace(0.0, h - 1.0, target_size, dtype=np.float32)
    xs = np.linspace(0.0, w - 1.0, target_size, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(y0 + 1, h - 1)
    x1 = np.minimum(x0 + 1, w - 1)
    wy = (ys - y0)[:, None, None]
    wx = (xs - x0)[None, :, None]

    premult = f[..., :3] * (f[..., 3:4] / 255.0)
    rgba_pm = np.concatenate([premult, f[..., 3:4]], axis=-1)
    top = rgba_pm[y0][:, x0] * (1 - wx) + rgba_pm[y0][:, x1] * wx
    bot = rgba_pm[y1][:, x0] * (1 - wx) + rgba_pm[y1][:, x1] * wx
    interp = top * (1 - wy) + bot * wy
    out = np.zeros_like(interp)
    mask = interp[..., 3] > 0.5
    out[mask, :3] = np.clip(interp[mask, :3] / (interp[mask, 3:4] / 255.0), 0, 255)
    out[..., 3] = np.clip(interp[..., 3], 0, 255)
    return out.astype(np.uint8)


def binary_dilate_disk(mask: np.ndarray, radius: int) -> np.ndarray:
    if radius <= 0:
        return mask.copy()
    h, w = mask.shape
    out = np.zeros((h, w), dtype=bool)
    r2 = radius * radius
    for dy in range(-radius, radius + 1):
        y_src0 = max(0, -dy)
        y_src1 = min(h, h - dy)
        y_dst0 = max(0, dy)
        y_dst1 = min(h, h + dy)
        for dx in range(-radius, radius + 1):
            if dx * dx + dy * dy > r2:
                continue
            x_src0 = max(0, -dx)
            x_src1 = min(w, w - dx)
            x_dst0 = max(0, dx)
            x_dst1 = min(w, w + dx)
            out[y_dst0:y_dst1, x_dst0:x_dst1] |= mask[y_src0:y_src1, x_src0:x_src1]
    return out


def label_components_4(mask: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Label 4-connected foreground components via fast row-run span BFS."""
    h, w = mask.shape
    labels = np.zeros((h, w), dtype=np.int32)
    sizes = [0]
    cur_label = 0
    for sy in range(h):
        xs = np.flatnonzero(mask[sy] & (labels[sy] == 0))
        for sx in xs:
            if labels[sy, sx] != 0:
                continue
            cur_label += 1
            q = deque([(int(sy), int(sx))])
            labels[sy, sx] = cur_label
            count = 0
            while q:
                y, x = q.popleft()
                count += 1
                if y > 0 and mask[y - 1, x] and labels[y - 1, x] == 0:
                    labels[y - 1, x] = cur_label
                    q.append((y - 1, x))
                if y + 1 < h and mask[y + 1, x] and labels[y + 1, x] == 0:
                    labels[y + 1, x] = cur_label
                    q.append((y + 1, x))
                if x > 0 and mask[y, x - 1] and labels[y, x - 1] == 0:
                    labels[y, x - 1] = cur_label
                    q.append((y, x - 1))
                if x + 1 < w and mask[y, x + 1] and labels[y, x + 1] == 0:
                    labels[y, x + 1] = cur_label
                    q.append((y, x + 1))
            sizes.append(count)
    return labels, np.array(sizes, dtype=np.int32)


def box_blur(img: np.ndarray, radius: int, passes: int = 2) -> np.ndarray:
    """Fast separable 2D box blur (O(H*W) regardless of radius)."""
    cur = img.astype(np.float32)
    for _ in range(passes):
        pad_x = np.pad(cur, ((0, 0), (radius, radius)), mode="edge")
        csum_x = np.cumsum(np.pad(pad_x, ((0, 0), (1, 0))), axis=1)
        cur = (csum_x[:, 2 * radius + 1 :] - csum_x[:, : -2 * radius - 1]) / (2 * radius + 1)
        pad_y = np.pad(cur, ((radius, radius), (0, 0)), mode="edge")
        csum_y = np.cumsum(np.pad(pad_y, ((1, 0), (0, 0))), axis=0)
        cur = (csum_y[2 * radius + 1 :, :] - csum_y[: -2 * radius - 1, :]) / (2 * radius + 1)
    return cur


def process_hair_texture(rgba: np.ndarray, target_size: int, opaque_boost: bool, do_close: bool) -> np.ndarray:
    """Normalize luminance and repair + feather alpha masks into compact uint8 (L, A) channels."""
    small = resample_premultiplied(rgba, target_size).astype(np.float32)
    lum = 0.299 * small[..., 0] + 0.587 * small[..., 1] + 0.114 * small[..., 2]
    alpha = small[..., 3]

    if opaque_boost or (alpha > 245).mean() > 0.97:
        valid = lum > 1.0
        vals = lum[valid] if valid.any() else lum.ravel()
        mean = float(np.mean(vals))
        std = float(np.std(vals))
        norm = 190.0 + (lum - mean) * min(2.0, 34.0 / max(std, 4.0))
        norm = np.clip(norm, 105.0, 248.0)
        if std < 6.0:
            xs = np.arange(target_size, dtype=np.float32)[None, :]
            ys = np.arange(target_size, dtype=np.float32)[:, None]
            grain = 18.0 * np.sin(xs * 0.95 + np.sin(ys * 0.12) * 2.5) + 9.0 * np.sin(xs * 2.1)
            norm = np.clip(192.0 + grain, 120.0, 245.0)
        l_u8 = ((np.clip(norm, 0, 255).astype(np.uint8) // 4) * 4)
        a_u8 = np.full((target_size, target_size), 254, dtype=np.uint8)
        return np.stack([l_u8, a_u8], axis=-1)

    # 1) Guarded morphological closing on large scalp/cap islands (never bridges separate cards)
    alpha_work = alpha / 255.0
    if do_close:
        fg_bin = alpha_work > 0.14
        labels, sizes = label_components_4(fg_bin)
        big_ids = np.flatnonzero(sizes > int(0.06 * target_size * target_size))
        r_close = 6 if target_size <= 512 else 9
        for cid in big_ids:
            if cid == 0:
                continue
            comp = labels == cid
            others = (labels > 0) & (~comp)
            dilated = binary_dilate_disk(comp, r_close)
            others_guard = binary_dilate_disk(others, max(2, r_close // 2))
            dilated_safe = dilated & (~others_guard)
            closed = ~binary_dilate_disk(~dilated_safe, r_close)
            fill_mask = closed & (~comp) & (~others_guard)
            alpha_work[fill_mask] = np.maximum(alpha_work[fill_mask], 0.92)

    # 2) Anisotropic hairline strand-tip feathering along edges (6:1 elongation along local tangent)
    smooth_a = box_blur(alpha_work, radius=3, passes=2)
    gy, gx = np.gradient(smooth_a)
    gnorm = np.hypot(gx, gy)
    edge_band = (smooth_a > 0.06) & (smooth_a < 0.94) & (gnorm > 0.015)

    # Keep 4px outer texture seam untouched so UV edge tiling stays clean
    edge_band[:4, :] = False
    edge_band[-4:, :] = False
    edge_band[:, :4] = False
    edge_band[:, -4:] = False

    if edge_band.any():
        inv_g = 1.0 / np.maximum(gnorm, 1e-5)
        nx = gx * inv_g
        ny = gy * inv_g
        tx = -ny
        ty = nx
        yy, xx = np.mgrid[0:target_size, 0:target_size].astype(np.float32)
        u_tan = xx * tx + yy * ty
        v_nrm = xx * nx + yy * ny
        freq_scale = target_size / 512.0
        strand_wave = (
            0.55 * np.sin(u_tan * (1.55 / freq_scale) + np.sin(v_nrm * (0.22 / freq_scale)) * 2.2)
            + 0.30 * np.sin(u_tan * (3.10 / freq_scale) + v_nrm * (0.14 / freq_scale))
            + 0.15 * np.sin(u_tan * (5.20 / freq_scale))
        )
        soft_feather = np.clip(alpha_work + 0.16 * strand_wave, 0.0, 1.0)
        blend_w = np.clip(1.0 - np.abs(smooth_a - 0.50) * 2.2, 0.0, 1.0) * 0.65
        alpha_work[edge_band] = (
            (1.0 - blend_w[edge_band]) * alpha_work[edge_band]
            + blend_w[edge_band] * soft_feather[edge_band]
        )

    out_alpha = np.where(alpha_work > 0.02, np.clip(np.power(alpha_work, 0.88) * 255.0, 0, 255), 0.0)

    # 3) Normalize foreground strand luminance & dilate 12 passes into transparent margin
    fg = out_alpha > 24.0
    if fg.any():
        vals = lum[fg]
        mean = float(np.mean(vals))
        std = float(np.std(vals))
        scale = min(2.2, 34.0 / max(std, 6.0))
        norm_lum = np.clip(186.0 + (lum - mean) * scale, 96.0, 250.0)
    else:
        norm_lum = np.full_like(lum, 186.0)

    filled = norm_lum.copy()
    mask = out_alpha > 28.0
    for _ in range(12):
        if mask.all():
            break
        acc = np.zeros_like(filled)
        cnt = np.zeros_like(filled)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            s_val = np.roll(np.roll(filled, dy, axis=0), dx, axis=1)
            s_msk = np.roll(np.roll(mask, dy, axis=0), dx, axis=1)
            acc += s_val * s_msk
            cnt += s_msk
        upd = (~mask) & (cnt > 0)
        filled[upd] = acc[upd] / cnt[upd]
        mask = mask | upd

    # Light lossless-friendly quantization keeps 512/1024 PNGs compact for iOS bundle
    l_u8 = (np.clip(filled, 0, 255).astype(np.uint8) // 4) * 4
    a_u8 = (np.clip(out_alpha, 0, 255).astype(np.uint8) // 2) * 2
    return np.stack([l_u8, a_u8], axis=-1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--candidates", type=Path, default=DEFAULT_CANDIDATES)
    args = parser.parse_args()

    # Buzz grain texture at 256x256
    xs = np.arange(256, dtype=np.float32)[None, :]
    ys = np.arange(256, dtype=np.float32)[:, None]
    buzz_grain = 188.0 + 18.0 * np.sin(xs * 0.95 + np.sin(ys * 0.16) * 2.0) + 8.0 * np.sin(ys * 0.55 + xs * 0.28)
    buzz_l = ((np.clip(buzz_grain, 125, 240).astype(np.uint8) // 4) * 4)
    buzz_a = np.full((256, 256), 254, dtype=np.uint8)
    buzz_bytes = encode_png_la(buzz_l, buzz_a)
    (SRC_OUT / "tex_buzz.png").write_bytes(buzz_bytes)
    total_bytes = len(buzz_bytes)
    print(f"  tex_buzz.png     256x256  {len(buzz_bytes) // 1024:4d} KB")

    for key, rel_path, tsize, is_opaque, do_close in SPECS:
        src_path = args.candidates / rel_path
        if not src_path.exists():
            src_path = SRC_OUT / f"tex_{key}.png"
        rgba = fast_decode_png(src_path.read_bytes())
        la = process_hair_texture(rgba, target_size=tsize, opaque_boost=is_opaque, do_close=do_close)
        png_bytes = encode_png_la(la[..., 0], la[..., 1])
        out_path = SRC_OUT / f"tex_{key}.png"
        out_path.write_bytes(png_bytes)
        total_bytes += len(png_bytes)
        has_alpha = not is_opaque and bool((la[..., 1] < 245).any())
        print(f"  tex_{key}.png".ljust(18) + f"{tsize:4d}x{tsize:<4d} {len(png_bytes) // 1024:4d} KB  alpha={has_alpha} close={do_close}")

    print(f"Total 12 textures: {total_bytes / 1024:.1f} KB")


if __name__ == "__main__":
    main()
