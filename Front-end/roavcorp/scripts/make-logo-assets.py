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
def save_h(im,name,h):
    w=round(im.width*h/im.height); im.resize((w,h),Image.LANCZOS).save(f'{pub}/{name}',optimize=True); return w
print('dark@2x',save_h(dark,'logo-on-dark.png',96), 'light@2x',save_h(light,'logo-on-light.png',96), dark.size)
# square app icons: logo on black, like the original artwork
def square(size,scale=0.86):
    c=Image.new('RGBA',(size,size),(0,0,0,255)); w=round(size*scale); h=round(dark.height*w/dark.width)
    l=dark.resize((w,h),Image.LANCZOS); c.alpha_composite(l,((size-w)//2,(size-h)//2)); return c.convert('RGB')
square(512).save(f'{app}/icon.png',optimize=True)
square(180).save(f'{app}/apple-icon.png',optimize=True)
square(512).save(f'{pub}/logo.png',optimize=True)
# 16/32: wordmark fills the tile (swoosh cropped by the tile edges) so it stays legible
# 16/32/48: the full wordmark is unreadable that small, so use the logo's "R" (with its blue swoosh) on black
src_rgba=Image.fromarray(np.concatenate([np.array(T)[best_i],best_a[:,None]*255],1).reshape(H,W,4).astype(np.uint8))
r=src_rgba.crop((118,452,318,652))
def tiny(size):
    c=Image.new('RGBA',(size,size),(0,0,0,255)); c.alpha_composite(r.resize((size,size),Image.LANCZOS)); return c.convert('RGB')
ico=[tiny(s) for s in (16,32,48)]
ico[2].save(f'{app}/favicon.ico',sizes=[(16,16),(32,32),(48,48)],append_images=ico[:2])
if len(sys.argv)>2:
    for s,im in zip((16,32),ico): im.save(f'{sys.argv[2]}/fav{s}.png')
# share image: keep the existing card, swap the old wordmark (top-left) for the logo
og=Image.open(f'{root}/brand/og-base.png').convert('RGBA'); a=np.asarray(og).copy()
a=a.astype(float); x0,x1,y0,y1=50,540,50,185   # paint over the old wordmark with the card's own gradient (blend of all four edges)
u=np.linspace(0,1,x1-x0)[None,:,None]; v=np.linspace(0,1,y1-y0)[:,None,None]
L=a[y0:y1,x0:x0+1]; R=a[y0:y1,x1:x1+1]; Tp=a[y0:y0+1,x0:x1]; B=a[y1:y1+1,x0:x1]
c00,c10,c01,c11=a[y0,x0],a[y0,x1],a[y1,x0],a[y1,x1]
a[y0:y1,x0:x1]=(L*(1-u)+R*u)+(Tp*(1-v)+B*v)-(c00*(1-u)*(1-v)+c10*u*(1-v)+c01*(1-u)*v+c11*u*v)
og=Image.fromarray(a.astype(np.uint8)); h=92; w=round(dark.width*h/dark.height)
og.alpha_composite(dark.resize((w,h),Image.LANCZOS),(70,70)); og.convert('RGB').save(f'{pub}/og.png',optimize=True)
