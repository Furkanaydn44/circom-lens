#!/usr/bin/env python3
"""Draws docs/social-preview.png (1280x640), the image GitHub shows when the repository
link is shared. Upload it under Settings -> General -> Social preview.

The numbers are the mixer example's real diff (examples/mixer, O0); see docs/demo.md.
Needs Pillow and the DejaVu Sans Mono and Noto Sans fonts.
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
FONTS = Path("/usr/share/fonts/truetype")
SANS_BOLD = ImageFont.truetype(str(FONTS / "noto/NotoSans-Bold.ttf"), 88)
SANS = ImageFont.truetype(str(FONTS / "noto/NotoSans-Regular.ttf"), 36)
SANS_SMALL = ImageFont.truetype(str(FONTS / "noto/NotoSans-Regular.ttf"), 27)
MONO = ImageFont.truetype(str(FONTS / "dejavu/DejaVuSansMono.ttf"), 25)
MONO_BOLD = ImageFont.truetype(str(FONTS / "dejavu/DejaVuSansMono-Bold.ttf"), 25)

BG, CARD, BORDER = "#0d1117", "#161b22", "#30363d"
WHITE, TEXT, MUTED = "#f0f6fc", "#c9d1d9", "#8b949e"
GREEN, ORANGE = "#3fb950", "#d29922"
# Fewer constraints is better: decreases are green, increases orange.

img = Image.new("RGB", (1280, 640), BG)
d = ImageDraw.Draw(img)
x = 80

d.text((x, 52), "circom-lens", font=SANS_BOLD, fill=WHITE)
d.text((x, 168), "See where a Circom circuit's constraints come from.", font=SANS, fill=TEXT)
d.text((x, 222), "Per-template breakdowns and diffs  ·  CLI  ·  MCP server for AI agents  ·  GitHub Action",
       font=SANS_SMALL, fill=MUTED)

top, bottom = 300, 584
d.rounded_rectangle((x, top, 1280 - x, bottom), radius=14, fill=CARD, outline=BORDER, width=2)

# Each line is a list of (text, colour, bold) segments.
lines = [
    [("$ ", GREEN, True), ("npx circom-lens diff withdraw-mimc.circom withdraw-poseidon.circom", TEXT, False)],
    [("TEMPLATE      NL BEFORE   NL AFTER      Δ NL   STATUS", MUTED, False)],
    [("MiMCSponge        28380          -   ", TEXT, False), ("−28380", GREEN, False), ("   removed", MUTED, False)],
    [("Withdraw          28421       5360   ", TEXT, False), ("−23061", GREEN, False)],
    [("Poseidon              -       5319    ", TEXT, False), ("+5319", ORANGE, False), ("   added", MUTED, False)],
    [],
    [("non-linear 28421 → 5360 ", TEXT, False), ("(−81.1%)", GREEN, True)],
]
y = top + 26
for line in lines:
    cx = x + 30
    for text, colour, bold in line:
        font = MONO_BOLD if bold else MONO
        d.text((cx, y), text, font=font, fill=colour)
        cx += d.textlength(text, font=font)
    y += 36

out = ROOT / "docs" / "social-preview.png"
img.save(out, optimize=True)
print(f"{out.relative_to(ROOT)}: {out.stat().st_size} bytes")
