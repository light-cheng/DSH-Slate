# Composes the README screenshots (FR-22) from the fixture shots, one set per language:
#   node scripts/ui-stress-test.mjs --readme-shots=<dir>
#   README_SHOTS_DIR=<dir> node scripts/dock-ui-test.mjs
#   python3 scripts/compose-readme-shots.py <dir>   (needs Pillow)
# then copy <dir>/[0-9][0-9]-*.png to assets/screenshots/.
# Every file name carries -zh- or -en-; the Chinese READMEs use only -zh- shots and the English
# ones only -en- shots (checked by scripts/readme-shots-lang.mjs in npm run verify).
import sys, os
from PIL import Image, ImageChops
R = sys.argv[1]
def stack(paths, out, gap=16, pad=16):
    ims=[Image.open(p).convert('RGB') for p in paths]
    bg=ims[0].getpixel((2,2))
    W=max(i.width for i in ims)+2*pad; H=sum(i.height for i in ims)+gap*(len(ims)-1)+2*pad
    c=Image.new('RGB',(W,H),bg); y=pad
    for i in ims: c.paste(i,(pad,y)); y+=i.height+gap
    c.save(out, optimize=True)
def trim_bottom(src, out, margin=24):
    im=Image.open(src).convert('RGB'); bg=Image.new('RGB',im.size,im.getpixel((im.width-2,im.height-2)))
    box=ImageChops.difference(im,bg).getbbox()
    if box: im=im.crop((0,0,im.width,min(im.height,box[3]+margin)))
    im.save(out, optimize=True)
def copy(src, out): Image.open(src).save(out, optimize=True)
states=['1-ready','2-running','3-error','5-waiting','6-unanswered','7-done','9-unavailable']
for L in ['zh','en']:
    trim_bottom(f'{R}/board-{L}-light.png', f'{R}/01-board-{L}-light.png')
    trim_bottom(f'{R}/board-{L}-dark.png', f'{R}/02-board-{L}-dark.png')
    stack([f'{R}/hint-{L}-{i}' for i in ['1-nofile.png','2-nobox.png','3-nosection.png']], f'{R}/03-checklist-hints-{L}-light.png')
    copy(f'{R}/reminder-log-{L}-light.png', f'{R}/04-reminder-log-{L}-light.png')
    copy(f'{R}/away-summary-{L}-light.png', f'{R}/05-away-summary-{L}-light.png')
    for theme,n in [('light','06'),('dark','07')]:
        stack([f'{R}/dock-{L}-{theme}-{s}.png' for s in states], f'{R}/{n}-dock-states-{L}-{theme}.png', gap=4, pad=8)
    copy(f'{R}/settings-strength-{L}-light.png', f'{R}/08-settings-strength-{L}-light.png')
    copy(f'{R}/settings-strength-{L}-dark.png', f'{R}/09-settings-strength-{L}-dark.png')
    stack([f'{R}/rules-card-{L}-light.png', f'{R}/wrong-box-{L}-light.png'], f'{R}/10-rules-wrong-{L}-light.png')
    copy(f'{R}/settings-learn-{L}-light.png', f'{R}/11-settings-learn-{L}-light.png')
    copy(f'{R}/settings-learn-{L}-dark.png', f'{R}/12-settings-learn-{L}-dark.png')
    if os.path.exists(f'{R}/settings-learn-assist-{L}-light.png'):
        copy(f'{R}/settings-learn-assist-{L}-light.png', f'{R}/13-settings-learn-assist-{L}-light.png')
    if os.path.exists(f'{R}/settings-learn-assist-{L}-dark.png'):
        copy(f'{R}/settings-learn-assist-{L}-dark.png', f'{R}/14-settings-learn-assist-{L}-dark.png')
    if os.path.exists(f'{R}/settings-savebar-{L}-light.png'):
        copy(f'{R}/settings-savebar-{L}-light.png', f'{R}/15-settings-savebar-{L}-light.png')
    if os.path.exists(f'{R}/settings-savebar-{L}-dark.png'):
        copy(f'{R}/settings-savebar-{L}-dark.png', f'{R}/16-settings-savebar-{L}-dark.png')
for f in sorted(os.listdir(R)):
    if f[:2].isdigit(): print(f, Image.open(f'{R}/{f}').size, os.path.getsize(f'{R}/{f}')//1024,'KB')
