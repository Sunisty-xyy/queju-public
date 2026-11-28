from PIL import Image, ImageFilter
from pathlib import Path
import numpy as np
from scipy import ndimage
src = Image.open('aigc/hand-frames/v3-250.jpg').convert('RGB').crop((295, 105, 570, 480))
arr = np.asarray(src).copy()
r,g,b = [arr[:,:,i].astype(np.int16) for i in range(3)]
magenta = (r > 90) & (b > 72) & (r > g * 1.30) & (b > g * 1.10)
tile_white = (np.indices(r.shape)[1] < 150) & (r > 178) & (g > 168) & (b > 150) & ((arr.max(2)-arr.min(2)) < 48)
mask = (~(magenta | tile_white)).astype(np.uint8)
mask = ndimage.binary_opening(mask, iterations=1)
labels, count = ndimage.label(mask)
if count:
    sizes = np.bincount(labels.ravel()); sizes[0] = 0
    mask = labels == sizes.argmax()
# Remove the magenta reflected edge without changing the hand's actual skin tone.
edge = magenta & ndimage.binary_dilation(mask, iterations=3)
bright = edge & ((r+g+b) > 210)
arr[bright,2] = np.minimum(arr[bright,2], arr[bright,1] + 8)
dark = edge & ((r+g+b) <= 210)
dark_value = np.minimum(arr[dark,1].astype(np.int16) + 18, 42).astype(np.uint8)
arr[dark,0] = dark_value; arr[dark,1] = dark_value; arr[dark,2] = dark_value
alpha = Image.fromarray((mask*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.55))
cut = Image.fromarray(arr).convert('RGBA'); cut.putalpha(alpha)
cut = cut.crop(cut.getbbox())
wanted_w = 600
cut = cut.resize((wanted_w, round(cut.height*wanted_w/cut.width)), Image.Resampling.LANCZOS)
for out_name in ('assets/art/ui/discard_hand.png','public/assets/art/ui/discard_hand.png'):
    out=Path(out_name); out.parent.mkdir(parents=True,exist_ok=True); cut.save(out,optimize=True)
print(cut.size, Path('assets/art/ui/discard_hand.png').stat().st_size)

