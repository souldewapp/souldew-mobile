#!/usr/bin/env python3
# Side by side: the approved design (left) and the app (right), same height, with labels.
#   compare.py <design.png> <app.png> <out.png> <title>
import sys
from PIL import Image, ImageDraw, ImageFont
d, a, out, title = sys.argv[1:5]
H = 1400
def load(p):
    im = Image.open(p).convert('RGB')
    return im.resize((round(im.width * H / im.height), H), Image.LANCZOS)
L, R = load(d), load(a)
pad, top = 40, 90
W = L.width + R.width + pad * 3
o = Image.new('RGB', (W, H + top + pad), (14, 13, 17))
g = ImageDraw.Draw(o)
try:
    f = ImageFont.truetype('/System/Library/Fonts/Helvetica.ttc', 34)
except Exception:
    f = ImageFont.load_default()
g.text((pad, 26), f'Entwurf · {title}', fill=(169, 165, 155), font=f)
g.text((pad * 2 + L.width, 26), 'App', fill=(169, 165, 155), font=f)
o.paste(L, (pad, top)); o.paste(R, (pad * 2 + L.width, top))
o.save(out)
