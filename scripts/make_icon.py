#!/usr/bin/env python3
"""
Generates icon.ico for the executable: a wide screen and a phone side by side
on a blue background. No external libraries: PNG and ICO are written by hand.

Usage:
    python scripts/make_icon.py
"""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "icon.ico"
SIZES = [256, 128, 64, 48, 32, 16]
SS = 4                                   # supersampling for smooth edges

BLUE = (47, 109, 246)
DARK_BLUE = (28, 78, 190)
WHITE = (255, 255, 255)


def rounded(x, y, x0, y0, x1, y1, radius):
    """True if the point is inside the rounded rectangle."""
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + radius), x1 - radius)
    cy = min(max(y, y0 + radius), y1 - radius)
    return (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius


def draw(size):
    """Draws at a higher resolution and downsamples, for clean anti-aliased edges."""
    big = size * SS
    buffer = bytearray(big * big * 4)

    def rect(x0, y0, x1, y1, radius, colour):
        px0, py0 = max(0, int(x0 * big)), max(0, int(y0 * big))
        px1, py1 = min(big, int(x1 * big) + 1), min(big, int(y1 * big) + 1)
        r = radius * big
        for py in range(py0, py1):
            base = py * big * 4
            for px in range(px0, px1):
                if rounded(px + .5, py + .5, x0 * big, y0 * big, x1 * big, y1 * big, r):
                    i = base + px * 4
                    buffer[i:i + 4] = bytes(colour) + b"\xff"

    rect(0.00, 0.00, 1.00, 1.00, 0.22, BLUE)          # background
    rect(0.10, 0.26, 0.60, 0.62, 0.05, DARK_BLUE)     # wide screen shadow
    rect(0.09, 0.25, 0.59, 0.61, 0.05, WHITE)         # wide screen (desktop)
    rect(0.36, 0.61, 0.46, 0.70, 0.01, WHITE)         # stand
    rect(0.26, 0.70, 0.56, 0.75, 0.02, WHITE)         # foot
    rect(0.63, 0.21, 0.90, 0.79, 0.07, DARK_BLUE)     # phone shadow
    rect(0.62, 0.20, 0.89, 0.78, 0.07, WHITE)         # phone
    rect(0.655, 0.245, 0.855, 0.735, 0.02, BLUE)      # phone screen

    # box downsampling: average of the subpixels, alpha-weighted
    out = bytearray(size * size * 4)
    area = SS * SS
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0
            for dy in range(SS):
                row = (y * SS + dy) * big * 4
                for dx in range(SS):
                    i = row + (x * SS + dx) * 4
                    alpha = buffer[i + 3]
                    r += buffer[i] * alpha
                    g += buffer[i + 1] * alpha
                    b += buffer[i + 2] * alpha
                    a += alpha
            j = (y * size + x) * 4
            if a:
                out[j] = r // a
                out[j + 1] = g // a
                out[j + 2] = b // a
            out[j + 3] = a // area
    return bytes(out)


def png(pixels, size):
    def chunk(kind, payload):
        body = kind + payload
        return struct.pack(">I", len(payload)) + body + struct.pack(">I", zlib.crc32(body))

    raw = bytearray()
    for y in range(size):
        raw.append(0)                                     # filter type "None"
        raw += pixels[y * size * 4:(y + 1) * size * 4]

    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
            + chunk(b"IEND", b""))


def main():
    images = []
    for size in SIZES:
        images.append((size, png(draw(size), size)))
        print("  drew %dx%d" % (size, size))

    header = struct.pack("<HHH", 0, 1, len(images))
    offset = len(header) + 16 * len(images)
    entries, blobs = b"", b""
    for size, data in images:
        entries += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32,
                               len(data), offset)
        blobs += data
        offset += len(data)

    OUT.write_bytes(header + entries + blobs)
    print("  wrote %s (%d KB)" % (OUT.name, len(header + entries + blobs) // 1024))


if __name__ == "__main__":
    main()
