"""Builds every RoavCorp logo file from brand/roavcorp-logo-original.png.

Run from Front-end/roavcorp:  python3 scripts/make-logo-assets.py .
Needs Pillow and numpy (pip install pillow numpy). Re-run if the logo artwork changes.
"""
import sys
from PIL import Image
import numpy as np
root=sys.argv[1]
src=np.asarray(Image.open(f'{root}/brand/roavcorp-logo-original.png').convert('RGB')).astype(float)
T=np.array([[255,255,255],[43,149,223],[112,112,114]],float)
H,W,_=src.shape; p=src.reshape(-1,3)
best_a=np.zeros(len(p)); best_i=np.zeros(len(p),int); best_r=np.full(len(p),1e18)
for i,t in enumerate(T):
    a=np.clip(p@t/(t@t),0,1); r=((p-a[:,None]*t)**2).sum(1)
    m=r<best_r; best_r[m]=r[m]; best_a[m]=a[m]; best_i[m]=i
best_a[best_a<0.03]=0
def build(colors):
    rgb=np.array(colors,float)[best_i]
    out=np.concatenate([rgb,best_a[:,None]*255],1).reshape(H,W,4).astype(np.uint8)
    im=Image.fromarray(out); bb=im.getbbox(); pad=6
    return im.crop((bb[0]-pad,bb[1]-pad,bb[2]+pad,bb[3]+pad))
dark=build(T)                      # for dark backgrounds: original colours
light=build([[10,11,13],T[1],T[2]])# for light backgrounds: white letters -> ink
pub=f'{root}/public'; app=f'{root}/src/app'
# Icons (browser tab, phone home screen, search engines) use the CR monogram artwork,
# brand/roavcorp-icon-original.png (1080x1080, black background, "ROAV CORP" under the mark).
icon_src=Image.open(f'{root}/brand/roavcorp-icon-original.png').convert('RGB')
mark=icon_src.crop((188,190,828,830))          # the CR mark alone, a little breathing room
mark_tight=icon_src.crop((213,215,803,805))      # fills small tab icons
mark.resize((512,512),Image.LANCZOS).save(f'{app}/icon.png',optimize=True)
mark.resize((180,180),Image.LANCZOS).save(f'{app}/apple-icon.png',optimize=True)
icon_src.resize((512,512),Image.LANCZOS).save(f'{pub}/logo.png',optimize=True)  # with the name, for Google
ico=[mark_tight.resize((s,s),Image.LANCZOS) for s in (16,32,48)]
ico[2].save(f'{app}/favicon.ico',sizes=[(16,16),(32,32),(48,48)],append_images=ico[:2])
if len(sys.argv)>2:
    for s,im in zip((16,32),ico): im.save(f'{sys.argv[2]}/fav{s}.png')
# CR mark cut-outs for the header (white bar: the white C turns ink) and the footer (dark).
ia=np.asarray(icon_src.crop((240,200,780,820))).astype(float); ih,iw,_=ia.shape; ip=ia.reshape(-1,3)
ib_a=np.zeros(len(ip)); ib_i=np.zeros(len(ip),int); ib_r=np.full(len(ip),1e18)
for i,t in enumerate(T):
    a_=np.clip(ip@t/(t@t),0,1); r_=((ip-a_[:,None]*t)**2).sum(1)
    m_=r_<ib_r; ib_r[m_]=r_[m_]; ib_a[m_]=a_[m_]; ib_i[m_]=i
ib_a[ib_a<0.03]=0
def mark_cut(colors):
    rgb=np.array(colors,float)[ib_i]
    im=Image.fromarray(np.concatenate([rgb,ib_a[:,None]*255],1).reshape(ih,iw,4).astype(np.uint8))
    bb=im.getbbox(); im=im.crop(bb); h=96; return im.resize((round(im.width*h/im.height),h),Image.LANCZOS)
mark_cut(T).save(f'{pub}/mark-on-dark.png',optimize=True)
mark_cut([[10,11,13],T[1],T[2]]).save(f'{pub}/mark-on-light.png',optimize=True)
print('mark', Image.open(f'{pub}/mark-on-dark.png').size)

# share image: keep the existing card, swap the old wordmark (top-left) for the logo
og=Image.open(f'{root}/brand/og-base.png').convert('RGBA'); a=np.asarray(og).copy()
a=a.astype(float); x0,x1,y0,y1=50,540,50,185   # paint over the old wordmark with the card's own gradient (blend of all four edges)
u=np.linspace(0,1,x1-x0)[None,:,None]; v=np.linspace(0,1,y1-y0)[:,None,None]
L=a[y0:y1,x0:x0+1]; R=a[y0:y1,x1:x1+1]; Tp=a[y0:y0+1,x0:x1]; B=a[y1:y1+1,x0:x1]
c00,c10,c01,c11=a[y0,x0],a[y0,x1],a[y1,x0],a[y1,x1]
a[y0:y1,x0:x1]=(L*(1-u)+R*u)+(Tp*(1-v)+B*v)-(c00*(1-u)*(1-v)+c10*u*(1-v)+c01*(1-u)*v+c11*u*v)
og=Image.fromarray(a.astype(np.uint8)); h=92; w=round(dark.width*h/dark.height)
og.alpha_composite(dark.resize((w,h),Image.LANCZOS),(70,70)); og.convert('RGB').save(f'{pub}/og.png',optimize=True)
