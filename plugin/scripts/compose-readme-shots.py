# Composes the README screenshots (FR-22) from the fixture shots:
#   node scripts/ui-stress-test.mjs --readme-shots=<dir>
#   README_SHOTS_DIR=<dir> M4_SHOTS_DIR=<m4> node scripts/dock-ui-test.mjs
#   python3 scripts/compose-readme-shots.py <dir> <m4>/m10   (needs Pillow)
# then copy <dir>/0*.png and <dir>/1*.png to assets/screenshots/.
import sys, os
from PIL import Image, ImageChops
R, M = sys.argv[1], sys.argv[2]   # readme dir, m10 dir
def stack(paths, out, gap=16, pad=16):
    ims=[Image.open(p).convert('RGB') for p in paths]
    bg=ims[0].getpixel((2,2))
    W=max(i.width for i in ims)+2*pad; H=sum(i.height for i in ims)+gap*(len(ims)-1)+2*pad
    c=Image.new('RGB',(W,H),bg); y=pad
    for i in ims: c.paste(i,(pad,y)); y+=i.height+gap
    c.save(out, optimize=True)
def trim_bottom(p, margin=24):
    im=Image.open(p).convert('RGB'); bg=Image.new('RGB',im.size,im.getpixel((im.width-2,im.height-2)))
    box=ImageChops.difference(im,bg).getbbox()
    if box: im.crop((0,0,im.width,min(im.height,box[3]+margin))).save(p, optimize=True)
stack([f'{R}/hint-{i}' for i in ['1-nofile.png','2-nobox.png','3-nosection.png']], f'{R}/05-checklist-hints-zh-light.png')
states=['1-ready','2-running','3-error','5-waiting','6-unanswered','7-done','9-unavailable']
for theme,n in [('light','08'),('dark','09')]:
    stack([f'{M}/{theme}-{s}.png' for s in states], f'{R}/{n}-dock-states-{theme}.png', gap=4, pad=8)
for f in ['01-board-zh-light.png','02-board-zh-dark.png','03-board-en-light.png','04-board-en-dark.png']: trim_bottom(f'{R}/{f}')
for f in sorted(os.listdir(R)): print(f, Image.open(f'{R}/{f}').size, os.path.getsize(f'{R}/{f}')//1024,'KB')
