#!/usr/bin/env python3
"""R58 — regenerate apple-icon.png + favicon.ico from the R58 brand mark.

The mark is the header badge (chrome.tsx TournamentHeader): solid --primary
rounded square + upright lucide Dice5. Geometry mirrors src/app/icon.svg
(64 viewBox): badge rx 14, die rect path (14,14,36x36, rx4) stroke 4,
pips r2 at (24,24),(40,24),(32,32),(24,40),(40,40).

Colors are the oklch theme tokens converted to sRGB:
  light --primary            #ae5300   (oklch 0.545 0.145 55)
  light --primary-foreground #fefaf3   (oklch 0.985 0.01 80)

Static files (PNG/ICO cannot do prefers-color-scheme) ship the LIGHT brand —
the same logic as before: dark-mode tab adaptation lives in icon.svg.

Usage: python3 qa/gen-icons.py   (writes src/app/apple-icon.png + src/app/favicon.ico)
"""

from PIL import Image, ImageDraw

PRIMARY = (0xAE, 0x53, 0x00, 0xFF)  # light --primary
FG = (0xFE, 0xFA, 0xF3, 0xFF)       # light --primary-foreground

# icon.svg 64-space geometry
BADGE_RX = 14.0
DIE = (14.0, 14.0, 36.0, 36.0)  # x, y, w, h (stroke path center)
DIE_RX = 4.0
STROKE = 4.0
PIPS = [(24, 24), (40, 24), (32, 32), (24, 40), (40, 40)]
PIP_R = 2.0


def render(size: int, ss: int = 16) -> Image.Image:
    """Render the mark at `size` px, supersampled `ss`x then LANCZOS-down."""
    big = size * ss
    f = big / 64.0
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # badge (corner radius 22% like the header's rounded-lg on a size-9 box)
    d.rounded_rectangle(
        [0, 0, big - 1, big - 1],
        radius=round(BADGE_RX * f),
        fill=PRIMARY,
    )
    # die outline — SVG stroke straddles the path, PIL outlines grow inward,
    # so expand the bbox by stroke/2 and widen the radius to match.
    x, y, w, h = DIE
    half = STROKE / 2.0
    d.rounded_rectangle(
        [round((x - half) * f), round((y - half) * f),
         round((x + w + half) * f), round((y + h + half) * f)],
        radius=round((DIE_RX + half) * f),
        outline=FG,
        width=max(1, round(STROKE * f)),
    )
    # pips (lucide dice-5: corners + center; dot diameter == stroke width)
    for cx, cy in PIPS:
        r = PIP_R * f
        d.ellipse([cx * f - r, cy * f - r, cx * f + r, cy * f + r], fill=FG)
    return img.resize((size, size), Image.LANCZOS)


def main() -> None:
    # apple-touch-icon — iOS home screen (180x180 is the convention Next serves)
    render(180).save("src/app/apple-icon.png", optimize=True)
    # favicon.ico — Safari + legacy engines + direct /favicon.ico requests
    masters = [render(s) for s in (48, 32, 16)]  # largest first = ico base
    masters[0].save(
        "src/app/favicon.ico",
        format="ICO",
        append_images=masters[1:],
        sizes=[(48, 48), (32, 32), (16, 16)],
    )
    print("wrote src/app/apple-icon.png (180x180) and src/app/favicon.ico (48/32/16)")


if __name__ == "__main__":
    main()
