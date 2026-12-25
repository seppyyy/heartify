#!/usr/bin/env python3
"""Generate crisp anti-aliased PNG heart icons using only the Python stdlib."""

import math
import pathlib
import struct
import zlib

ASSETS_DIR = pathlib.Path(__file__).resolve().parent.parent / "assets"


def heart_value(nx: float, ny: float) -> float:
    """Implicit classic heart equation: negative inside, positive outside."""
    x = nx * 1.18
    y = -ny * 1.18 + 0.14
    a = x * x + y * y - 0.56
    return a * a * a - x * x * y * y * y


def write_png(path: pathlib.Path, size: int, rgba_bytes: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw_rows = bytearray()
    stride = size * 4
    for row in range(size):
        raw_rows.append(0)  # Filter type 0 (None)
        raw_rows.extend(rgba_bytes[row * stride : (row + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), level=9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    path.write_bytes(png)


def render_heart_png(size: int, samples: int = 4) -> bytes:
    out = bytearray(size * size * 4)
    c1 = (255, 66, 132)   # Vibrant rose pink
    c2 = (224, 54, 158)   # Berry magenta
    c3 = (138, 66, 228)   # Rich violet

    inv_s = 1.0 / samples
    for py in range(size):
        for px in range(size):
            hit_sum = 0.0
            r_sum = 0.0
            g_sum = 0.0
            b_sum = 0.0
            for sy in range(samples):
                for sx in range(samples):
                    u = (px + (sx + 0.5) * inv_s) / size
                    v = (py + (sy + 0.5) * inv_s) / size
                    nx = u * 2.0 - 1.0
                    ny = v * 2.0 - 1.0
                    val = heart_value(nx, ny)
                    if val <= 0.0:
                        t = max(0.0, min(1.0, (u * 0.6 + v * 0.45)))
                        if t < 0.5:
                            k = t * 2.0
                            rr = c1[0] + (c2[0] - c1[0]) * k
                            gg = c1[1] + (c2[1] - c1[1]) * k
                            bb = c1[2] + (c2[2] - c1[2]) * k
                        else:
                            k = (t - 0.5) * 2.0
                            rr = c2[0] + (c3[0] - c2[0]) * k
                            gg = c2[1] + (c3[1] - c2[1]) * k
                            bb = c2[2] + (c3[2] - c2[2]) * k
                        # Subtle top highlight
                        dist = math.sqrt((u - 0.35) ** 2 + (v - 0.30) ** 2)
                        gloss = max(0.0, 1.0 - dist * 2.9) * 0.30
                        rr = min(255.0, rr + (255.0 - rr) * gloss)
                        gg = min(255.0, gg + (255.0 - gg) * gloss)
                        bb = min(255.0, bb + (255.0 - bb) * gloss)
                        hit_sum += 1.0
                        r_sum += rr
                        g_sum += gg
                        b_sum += bb

            total = samples * samples
            alpha = hit_sum / total
            idx = (py * size + px) * 4
            if hit_sum > 0:
                out[idx] = round(r_sum / hit_sum)
                out[idx + 1] = round(g_sum / hit_sum)
                out[idx + 2] = round(b_sum / hit_sum)
                out[idx + 3] = round(alpha * 255.0)
            else:
                out[idx : idx + 4] = b"\x00\x00\x00\x00"

    return bytes(out)


def main() -> None:
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    write_png(ASSETS_DIR / "icon.png", 256, render_heart_png(256, samples=2))
    write_png(ASSETS_DIR / "tray-heart.png", 32, render_heart_png(32, samples=4))
    print("Generated assets/icon.png and assets/tray-heart.png")


if __name__ == "__main__":
    main()
