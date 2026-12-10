#!/usr/bin/env python3
"""補充建物：從 Overture Maps 下載全台本島「不是 OSM 來源」的建物外框，編成 bld/13/x/y.bin 與 bld/index.json。
用法：pip install pyarrow shapely；python3 tools/buildings.py（需要能連 S3）。資料授權 ODbL，網站 README 有標示來源。
產生的 bld/ 不提交到 main，要推到 bld-data 分支（步驟見 README「補充建物資料」）。"""
import sys, os
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'bld')
# ---- 1. 下載 ----
import pyarrow.fs as pfs, pyarrow.dataset as ds, time, math, gzip, json, collections, shapely
from urllib.parse import urlparse
px = urlparse(os.environ.get('HTTPS_PROXY', ''))
fs = pfs.S3FileSystem(anonymous=True, region='us-west-2', **({'proxy_options': {'scheme':px.scheme,'host':px.hostname,'port':px.port}} if px.hostname else {}))
x0,y0,x1,y1 = 120.0,21.85,122.05,25.35
d = ds.dataset('overturemaps-us-west-2/release/2026-11-18.0/theme=buildings/type=building/', filesystem=fs, format='parquet')
f=(ds.field('bbox','xmin')<x1)&(ds.field('bbox','xmax')>x0)&(ds.field('bbox','ymin')<y1)&(ds.field('bbox','ymax')>y0)
Z=13; n=2**Z
out=collections.defaultdict(list); t=time.time(); tot=osm=0
for b in d.to_batches(filter=f, columns=['geometry','sources','height','num_floors'], batch_size=200000):
    srcs=b.column('sources').to_pylist(); hs=b.column('height').to_pylist(); fl=b.column('num_floors').to_pylist()
    geoms=shapely.from_wkb(b.column('geometry').to_numpy(zero_copy_only=False))
    for g,s,h,nf in zip(geoms,srcs,hs,fl):
        tot+=1
        if s and s[0]['dataset']=='OpenStreetMap': osm+=1; continue
        polys = [g] if g.geom_type=='Polygon' else list(g.geoms) if g.geom_type=='MultiPolygon' else []
        for p in polys:
            c=p.exterior.coords
            cx=sum(q[0] for q in c[:-1])/(len(c)-1); cy=sum(q[1] for q in c[:-1])/(len(c)-1)
            tx=int((cx+180)/360*n); sl=math.sin(math.radians(cy)); ty=int((0.5-math.log((1+sl)/(1-sl))/(4*math.pi))*n)
            hh = h if h else (nf*3.3+0.8 if nf else 0)
            out[(tx,ty)].append((list(c[:-1]), hh))
    print(tot, osm, len(out), round(time.time()-t), flush=True)
# ---- 2. 編碼 ----
OUT13 = os.path.join(OUT, '13'); Q=16384
D = out
def merc(lon,lat):
    sl=math.sin(math.radians(lat)); return (lon+180)/360*n, (0.5-math.log((1+sl)/(1-sl))/(4*math.pi))*n
tiles=collections.defaultdict(list)
for _, L in D.items():
    for ring, h in L:
        if len(ring) < 3: continue
        P=[merc(*p) for p in ring]
        xs=[p[0] for p in P]; ys=[p[1] for p in P]
        for tx in range(int(min(xs)), int(max(xs))+1):
            for ty in range(int(min(ys)), int(max(ys))+1):
                tiles[(tx,ty)].append((P,h))
def uv(v,b):
    while True:
        c=v&127; v>>=7
        if v: b.append(c|128)
        else: b.append(c); return
zz=lambda v: (v<<1) if v>=0 else ((-v)<<1)-1
tot=0; idx=[]
for (tx,ty),L in tiles.items():
    b=bytearray(); uv(len(L),b)
    for P,h in L:
        q=[(round((x-tx)*Q), round((y-ty)*Q)) for x,y in P]
        # 去掉量化後重複的點
        r=[q[0]]
        for p in q[1:]:
            if p!=r[-1]: r.append(p)
        if len(r)>1 and r[-1]==r[0]: r.pop()
        if len(r)<3: r=q[:3]
        uv(len(r),b); uv(int(round((h or 0)*10)),b)
        px=py=0
        for x,y in r: uv(zz(x-px),b); uv(zz(y-py),b); px,py=x,y
    os.makedirs(f'{OUT13}/{tx}',exist_ok=True)
    g=gzip.compress(bytes(b),9,mtime=0); open(f'{OUT13}/{tx}/{ty}.bin','wb').write(g); tot+=len(g); idx.append([tx,ty])
idx.sort()
json.dump({'z':Z,'q':Q,'source':'Overture Maps Foundation buildings 2026-11-18.0 (non-OSM sources), ODbL','tiles':idx}, open(os.path.join(OUT, 'index.json'),'w'), separators=(',',':'))
print(len(idx), 'tiles', tot/1e6, 'MB', sum(len(v) for v in tiles.values()))
