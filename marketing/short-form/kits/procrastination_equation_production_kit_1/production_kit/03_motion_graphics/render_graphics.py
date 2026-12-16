from PIL import Image, ImageDraw, ImageFont
from pathlib import Path
import subprocess, math, os
P=Path(__file__).resolve().parent
W,H=1080,1920
FONT=os.environ.get('GRAPHIC_FONT','/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')
def frame(vals=None,reveal=4,end=False,meter=None,label=''):
 im=Image.new('RGB',(W,H),'#101010');d=ImageDraw.Draw(im)
 def t(x,y,s,z,c='#F5F5F5'):d.text((x,y),s,font=ImageFont.truetype(FONT,z),fill=c,anchor='mm')
 t(540,290,'THE PROCRASTINATION EQUATION',34,'#AAAAAA')
 if end:
  t(540,800,'CHANGE THE',83);t(540,910,'EQUATION.',100,'#86EFAC');t(540,1080,'Piers Steel • Temporal Motivation Theory',30,'#AAAAAA');return im
 t(540,520,'MOTIVATION',84);t(540,635,'=',78)
 d.line((130,910,950,910),fill='#F5F5F5',width=5)
 t(540,780,'×',74);t(200,1050,'1 +',60);t(610,1050,'×',65)
 for j,(x,y,s,n,c) in enumerate([(310,780,'E','Expectancy','#86EFAC'),(770,780,'V','Value','#86EFAC'),(420,1050,'I','Impulsiveness','#FCA5A5'),(800,1050,'D','Delay','#FCA5A5')]):
  if reveal>j:t(x,y,str(vals[j]) if vals else s,105,c);t(x,y+82,n,32,c)
 if meter is not None:
  t(540,1265,'ILLUSTRATIVE MOTIVATION',33,'#AAAAAA');d.rounded_rectangle((140,1320,940,1360),radius=20,fill='#303030');d.rounded_rectangle((140,1320,140+max(20,int(800*meter)),1360),radius=20,fill='#86EFAC');t(540,1430,label,40)
 return im
stages=[(3,3,8,8),(8,3,8,8),(8,8,8,8),(8,8,2,8),(8,8,2,2)]
labels=['Start','Make it smaller','Make it enjoyable','Remove temptations','Reward yourself sooner']
def score(v):return math.log1p(v[0]*v[1]/(1+v[2]*v[3]))/math.log(13.8)
def video(name,segments):
 cmd=['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','30','-i','-','-an','-c:v','libx264','-preset','ultrafast','-crf','19','-pix_fmt','yuv420p','-movflags','+faststart',str(P/name)]
 proc=subprocess.Popen(cmd,stdin=subprocess.PIPE)
 for img,n in segments:
  raw=img.tobytes()
  for i in range(n):proc.stdin.write(raw)
 proc.stdin.close();assert proc.wait()==0
if __name__=='__main__':
 frame().save(P/'equation_still.png');frame(end=True).save(P/'end_card.png')
 video('equation_reveal.mp4',[(frame(reveal=i),15 if i<4 else 60) for i in range(5)])
 def solution():
  for j in range(4):
   for k in range(10):
    q=k/9;q=q*q*(3-2*q);m=score(stages[j])+(score(stages[j+1])-score(stages[j]))*q
    yield frame(stages[j+1],meter=m,label=labels[j+1]),2 if k<9 else 57
 video('solution_graphic.mp4',solution())
