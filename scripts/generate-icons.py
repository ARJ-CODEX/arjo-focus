#!/usr/bin/env python3
"""Generate ARJO Focus icons: glossy red timer ring and gold hand on
glossy black. No white anywhere (checked at the end)."""
import math
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024  # supersample, downscale for smooth edges


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw(size):
    img = Image.new("RGB", (S, S), (10, 4, 3))
    px = img.load()
    cx = cy = S / 2
    max_r = S * 0.72
    for y in range(S):
        for x in range(S):
            r = math.hypot(x - cx, y - cy) / max_r
            t = min(1.0, r)
            # glossy black centre -> deep red edge, warm highlight top-left
            base = lerp((38, 12, 9), (8, 3, 3), t)
            hl = max(0.0, 1.0 - math.hypot(x - S * 0.30, y - S * 0.22) / (S * 0.55))
            px[x, y] = tuple(min(235, int(base[i] + hl * hl * (90 if i == 0 else 34 if i == 1 else 18)))
                             for i in range(3))
    d = ImageDraw.Draw(img, "RGBA")
    # timer ring: thick red arc with a gold completed segment
    box = [S * 0.17, S * 0.17, S * 0.83, S * 0.83]
    d.ellipse(box, outline=(70, 18, 14), width=int(S * 0.085))
    d.arc(box, start=-90, end=205, fill=(229, 27, 35), width=int(S * 0.085))
    d.arc(box, start=-90, end=28, fill=(245, 185, 33), width=int(S * 0.085))
    # tick marks
    for i in range(12):
        a = math.radians(i * 30 - 90)
        r1, r2 = S * 0.245, S * 0.285
        d.line([cx + r1 * math.cos(a), cy + r1 * math.sin(a),
                cx + r2 * math.cos(a), cy + r2 * math.sin(a)],
               fill=(255, 190, 90), width=int(S * 0.012))
    # hands: gold minute hand up-right, red hour hand left-down
    for angle, length, color, width in [(-38, 0.225, (245, 185, 33), 0.030),
                                        (155, 0.165, (255, 70, 60), 0.038)]:
        a = math.radians(angle)
        d.line([cx, cy, cx + S * length * math.cos(a), cy + S * length * math.sin(a)],
               fill=color, width=int(S * width))
    # centre hub
    r = S * 0.045
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(245, 185, 33),
              outline=(120, 70, 5), width=int(S * 0.008))
    # crown button on top
    d.rounded_rectangle([S * 0.455, S * 0.055, S * 0.545, S * 0.115],
                        radius=int(S * 0.02), fill=(245, 185, 33))
    return img.resize((size, size), Image.LANCZOS)


def main():
    for size in (512, 192):
        icon = draw(size)
        path = os.path.join(ROOT, f"icon-{size}.png")
        icon.save(path)
        # No-white law: no near-white pixel may exist.
        worst = max(min(p) for p in icon.getdata())
        assert worst < 200, f"{path} has a near-white pixel (min channel {worst})"
        print(path, icon.size, "brightest min-channel:", worst)


if __name__ == "__main__":
    main()
