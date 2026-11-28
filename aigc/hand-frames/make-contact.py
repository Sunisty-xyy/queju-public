from PIL import Image, ImageDraw
from pathlib import Path
files=sorted(Path('aigc/hand-frames').glob('seq-*.jpg'))
thumbs=[]
for i,f in enumerate(files):
    im=Image.open(f).convert('RGB')
    d=ImageDraw.Draw(im); d.rectangle((0,0,70,24),fill=(0,0,0)); d.text((6,5),f'{i/2:.1f}s',fill=(255,255,255))
    thumbs.append(im)
cols=4; w,h=424,240
out=Image.new('RGB',(cols*w,((len(thumbs)+cols-1)//cols)*h),(20,20,20))
for i,im in enumerate(thumbs): out.paste(im,((i%cols)*w,(i//cols)*h))
out.save('aigc/hand-frames/contact.jpg',quality=92)
