"""fit(src, dst, w, h): center-crop to aspect then resize (LANCZOS)."""
from PIL import Image
def fit(src, dst, w=704, h=1280, anchor_y=0.5):
    im = Image.open(src).convert("RGB")
    sw, sh = im.size
    if sw / sh > w / h:
        nw = round(sh * w / h); x = (sw - nw) // 2; im = im.crop((x, 0, x + nw, sh))
    else:
        nh = round(sw * h / w); y = int((sh - nh) * anchor_y); im = im.crop((0, y, sw, y + nh))
    im.resize((w, h), Image.LANCZOS).save(dst)
    return dst
