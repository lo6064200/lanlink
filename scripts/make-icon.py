from PIL import Image, ImageDraw, ImageFilter
import os, math

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets')
os.makedirs(OUT, exist_ok=True)
S = 1024

# Diagonal brand gradient
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
px = img.load()
c1 = (18, 152, 128)
c2 = (5, 91, 77)
for y in range(S):
    for x in range(S):
        t = max(0.0, min(1.0, (x + y) / (2 * S)))
        px[x, y] = (round(c1[0] + (c2[0] - c1[0]) * t), round(c1[1] + (c2[1] - c1[1]) * t), round(c1[2] + (c2[2] - c1[2]) * t), 255)
mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=240, fill=255)
img.putalpha(mask)
overlay = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(overlay).ellipse((520, -240, 1300, 520), fill=(255, 255, 255, 22))
img = Image.alpha_composite(img, overlay)
d = ImageDraw.Draw(img)
# main chat bubble
bubble = (184, 258, 840, 664)
d.rounded_rectangle(bubble, radius=150, fill=(247, 255, 251, 255))
# tail
d.polygon([(320, 620), (268, 836), (502, 650)], fill=(247, 255, 251, 255))
# dots
for cx in (382, 512, 642):
    d.ellipse((cx - 47, 413, cx + 47, 507), fill=(14, 138, 115, 255))
# small accent bubble outline top-right
d.rounded_rectangle((560, 140, 880, 360), radius=110, outline=(166, 243, 219, 255), width=34)

img = img.resize((256, 256), Image.Resampling.LANCZOS)
img.save(os.path.join(OUT, 'icon.png'))
img.save(os.path.join(OUT, 'icon.ico'), format='ICO', sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)])
print('icon written', os.path.join(OUT, 'icon.ico'), os.path.getsize(os.path.join(OUT, 'icon.ico')))
