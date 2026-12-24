from pathlib import Path
import cv2 as c,numpy as np
root=Path('temp/ride')
src=next((Path.home()/'Downloads').glob('*beginner*obsessed*.mp4'))
cuts=[0,300,600,870,1080,1290,1460]
def shot(i):return root/str(max(j for j in cuts if j<=i))/f'{i:05}.jpg'
def frame(i):return c.imread(str(shot(i)))
if __name__=='__main__':
 cap=c.VideoCapture(str(src))
 for j in cuts[:-1]:(root/str(j)).mkdir(exist_ok=True,parents=True)
 for i in range(1460):
    ok,f=cap.read();assert ok
    c.imwrite(str(shot(i)),f,[1,99])
 cap.release()

