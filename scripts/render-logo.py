#!/usr/bin/env python3
"""Rasterize agkit.svg and emit the terminal ASCII-art logo module.

The CLI header art in `src/lib/logo-art.ts` is generated from the brand logo by
this script (chafa-style half-block truecolor rendering of the isometric
"Monolithe Modulaire"). It has no third-party deps beyond Pillow.

Regenerate after changing the logo:

    python3 scripts/render-logo.py                 # -> src/lib/logo-art.ts
    python3 scripts/render-logo.py --cols 28 --out src/lib/logo-art.ts

Preview in a truecolor terminal:

    python3 scripts/render-logo.py --print
"""
import argparse
import os
from PIL import Image, ImageDraw

# ---- brand palette (charte v3.0) --------------------------------------------
INDIGO = (0x63, 0x66, 0xF1)
PURPLE = (0xA8, 0x55, 0xF7)
PINK = (0xEC, 0x48, 0x99)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def grad(t):
    """3-stop gradient indigo -> purple -> pink, t in [0, 1]."""
    t = max(0.0, min(1.0, t))
    return lerp(INDIGO, PURPLE, t / 0.5) if t < 0.5 else lerp(PURPLE, PINK, (t - 0.5) / 0.5)


# ---- SVG geometry (local coords, cube centered at 0,0) -----------------------
# agkit.svg: viewBox 0 0 500 500, group translate(250,250).
FACE_L = [(0, 0), (-100, -58), (-100, 58), (0, 116)]      # left
FACE_R = [(0, 0), (100, -58), (100, 58), (0, 116)]        # right
FACE_T = [(0, 0), (-100, -58), (0, -116), (100, -58)]     # top (lid)
CHEVRON = [(-60, -93), (0, -58), (-60, -23)]              # '>' on the top face
CURSOR = [(30, -23), (70, -46)]                           # '_' on the right face

XMIN, XMAX, YMIN, YMAX = -100, 100, -116, 116             # cube bounds
S = 8                                                     # supersampling
MARGIN = 5
W = (XMAX - XMIN) + 2 * MARGIN
H = (YMAX - YMIN) + 2 * MARGIN


def gpos(x, y):
    # brandGrad axis: bottom-left (indigo) -> top-right (pink).
    tx = (x - XMIN) / (XMAX - XMIN)
    ty = (YMAX - y) / (YMAX - YMIN)
    return (tx + ty) / 2


def to_px(p):
    x, y = p
    return ((x - XMIN + MARGIN) * S, (y - YMIN + MARGIN) * S)


def gradient_image(w, h):
    img = Image.new("RGB", (w, h))
    px = img.load()
    for j in range(h):
        for i in range(w):
            lx = XMIN + (i / (w - 1)) * (XMAX - XMIN)
            ly = YMIN + (j / (h - 1)) * (YMAX - YMIN)
            px[i, j] = grad(gpos(lx, ly))
    return img


def mask_poly(points, closed=True, width=0, fill=False):
    m = Image.new("L", (W * S, H * S), 0)
    d = ImageDraw.Draw(m)
    pts = [to_px(p) for p in points]
    if fill:
        d.polygon(pts, fill=255)
    if width:
        seq = pts + [pts[0]] if closed else pts
        d.line(seq, fill=255, width=width, joint="curve")
        r = width / 2
        for (x, y) in seq:
            d.ellipse([x - r, y - r, x + r, y + r], fill=255)
    return m


def compose():
    Gc = gradient_image(W, H).resize((W * S, H * S), Image.BICUBIC)
    bright = Gc.point(lambda v: min(255, int(v * 1.22)))
    stroke, glow = int(8 * S), int(12 * S)

    def shade(f):
        return Gc.point(lambda v: int(v * f))

    out = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
    out.paste(shade(0.24), (0, 0), mask_poly(FACE_L, fill=True))
    out.paste(shade(0.32), (0, 0), mask_poly(FACE_R, fill=True))
    out.paste(shade(0.42), (0, 0), mask_poly(FACE_T, fill=True))
    for face in (FACE_L, FACE_R, FACE_T):
        out.paste(Gc, (0, 0), mask_poly(face, width=stroke))
    out.paste(bright, (0, 0), mask_poly(CHEVRON, closed=False, width=glow))
    out.paste(bright, (0, 0), mask_poly(CURSOR, closed=False, width=glow))
    return out


def to_ansi(img, cols, thr=55):
    ar = W / H
    rows = max(1, round(cols / ar / 2))
    small = img.resize((cols, rows * 2), Image.LANCZOS)
    px = small.load()
    ESC = "\x1b"
    lines = []
    for ry in range(rows):
        line = ""
        for x in range(cols):
            tr, tg, tb, ta = px[x, ry * 2]
            br, bg, bb, ba = px[x, ry * 2 + 1]
            top, bot = ta >= thr, ba >= thr
            if not top and not bot:
                line += f"{ESC}[0m "
            elif top and bot:
                line += f"{ESC}[38;2;{tr};{tg};{tb};48;2;{br};{bg};{bb}m▀"
            elif top:
                line += f"{ESC}[0m{ESC}[38;2;{tr};{tg};{tb}m▀"
            else:
                line += f"{ESC}[0m{ESC}[38;2;{br};{bg};{bb}m▄"
        lines.append(line + f"{ESC}[0m")
    return lines, cols


def emit_ts(lines, width, path):
    esc = [ln.replace("\\", "\\\\").replace("\x1b", "\\x1b").replace('"', '\\"') for ln in lines]
    body = ",\n".join(f'  "{ln}"' for ln in esc)
    ts = (
        "// AUTO-GENERATED from agkit.svg by scripts/render-logo.py — do not edit by hand.\n"
        "// Regenerate with: python3 scripts/render-logo.py\n"
        "// Truecolor half-block rendering of the brand's isometric monolith.\n\n"
        f"export const LOGO_WIDTH = {width};\n\n"
        "export const LOGO_ART: readonly string[] = [\n"
        f"{body},\n];\n"
    )
    with open(path, "w") as f:
        f.write(ts)


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    default_out = os.path.join(here, "..", "src", "lib", "logo-art.ts")
    ap = argparse.ArgumentParser()
    ap.add_argument("--cols", type=int, default=28)
    ap.add_argument("--out", default=default_out)
    ap.add_argument("--print", dest="show", action="store_true")
    args = ap.parse_args()

    lines, width = to_ansi(compose(), args.cols)
    if args.show:
        print("\n".join(lines))
    emit_ts(lines, width, args.out)
    print(f"wrote {os.path.relpath(args.out)} ({len(lines)} lines, width {width})")


if __name__ == "__main__":
    main()
