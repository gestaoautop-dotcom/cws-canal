# Monta capas 1280x720 a partir de uma foto: modo "right" (foto à direita com borda esfumada) ou "full" (foto cheia),
# escurece a esquerda e a base para o texto do app e escreve o crédito da foto no canto.
import sys
from PIL import Image, ImageDraw, ImageFont, ImageEnhance
W,H=1280,720
def ramp(w,h,horizontal,start,end,maxa):
    m=Image.new("L",(w,h));d=ImageDraw.Draw(m)
    n=w if horizontal else h
    for i in range(n):
        a=0 if i<start else (1 if i>=end else (i-start)/(end-start))
        v=int(maxa*a)
        d.line([(i,0),(i,h)] if horizontal else [(0,i),(w,i)],fill=v)
    return m
def capa(src,out,credit,mode="right",fy=0.3,fx=0.5,sat=0.8,bright=0.9):
    im=Image.open(src).convert("RGB")
    dark=(11,13,12)
    if mode=="right":
        s=H*1.2/im.height; im=im.resize((int(im.width*s),int(im.height*s)),Image.LANCZOS)
        t=int((im.height-H)*fy); im=im.crop((0,t,im.width,t+H))
        im=ImageEnhance.Brightness(ImageEnhance.Color(im).enhance(sat)).enhance(bright)
        bg=Image.new("RGB",(W,H),dark); x=W-im.width+int(im.width*0.06)
        bg.paste(im,(x,0),ramp(im.width,H,True,0,int(im.width*0.45),255)); im=bg
    else:
        s=max(W/im.width,H/im.height); im=im.resize((int(im.width*s)+1,int(im.height*s)+1),Image.LANCZOS)
        l=int((im.width-W)*fx); t=int((im.height-H)*fy); im=im.crop((l,t,l+W,t+H))
        im=ImageEnhance.Brightness(ImageEnhance.Color(im).enhance(sat)).enhance(bright)
        im=Image.composite(im,Image.new("RGB",(W,H),dark),ramp(W,H,True,0,int(W*0.7),255).point(lambda v:60+int(v*0.76)))
    im=Image.composite(Image.new("RGB",(W,H),dark),im,ramp(W,H,False,int(H*0.5),H,200))
    d=ImageDraw.Draw(im); f=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",15)
    tw=d.textlength(credit,font=f); d.text((W-tw-14,H-26),credit,fill=(215,215,215),font=f)
    im.save(out,"JPEG",quality=80,progressive=True)
if __name__=="__main__":
    a=sys.argv; capa(a[1],a[2],a[3],a[4],float(a[5]),float(a[6]) if len(a)>6 else 0.5)
