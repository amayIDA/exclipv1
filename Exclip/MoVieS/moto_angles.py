exec(open("moto_check.py").read().split('rows=[]')[0])
def test(name):
 rows=[]
 for i in [0,15,34,47,59]:
    rows.append(np.hstack([c.resize(render(i,v),(360,202),interpolation=c.INTER_AREA) for v in [-26,14,32]]))
 c.imwrite('temp/'+name+'.jpg',np.vstack(rows))
if __name__=='__main__':test('m-angles')
