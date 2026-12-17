"""Uploaded areas of interest (public/stream/shapefile.js) against geopandas / PROJ: the same shape written in the coordinate systems people use.
  <standmap's python> -I test/stream_upload.py      needs node; exit 0 only when every check passes"""
import io, json, os, subprocess, sys, tempfile, zipfile, warnings
import geopandas as gpd, numpy as np
from shapely.geometry import MultiPolygon, Polygon, shape
warnings.filterwarnings('ignore'); HERE = os.path.dirname(os.path.abspath(__file__)); JS = os.path.join(HERE, '..', 'public', 'stream', 'shapefile.js'); bad = 0
NODE = "const fs = require('fs'), { uploadPolygons } = require(process.argv[1]), b = fs.readFileSync(process.argv[2]); uploadPolygons(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), process.argv[2]).then(g => console.log(JSON.stringify(g)), e => console.log(JSON.stringify({ error: e.message })));"


def check(name, ok, detail=''):
    global bad; bad += not ok; print(('PASS  ' if ok else 'FAIL  ') + name + (f'   {detail}' if detail else ''))


def read(path): r = subprocess.run(['node', '-e', NODE, JS, path], capture_output=True, text=True); return json.loads(r.stdout) if r.returncode == 0 else {'error': r.stderr[-300:]}


work = tempfile.mkdtemp(); ring = lambda x, y, r, n=7: [(x + r * np.cos(t), y + r * np.sin(t)) for t in np.linspace(0, 2 * np.pi, n, endpoint=False)]
two = MultiPolygon([Polygon(ring(-82.4, 30.4, 0.05), [ring(-82.4, 30.4, 0.02)]), Polygon(ring(-82.2, 30.3, 0.03))]); far = gpd.GeoDataFrame({'id': [1, 2]}, geometry=[two, Polygon(ring(-84.6, 32.9, 0.04))], crs=4326)


def zipped(frame, name, how=zipfile.ZIP_DEFLATED, drop=()):
    d = tempfile.mkdtemp(dir=work); frame.to_file(f'{d}/{name}.shp'); path = f'{d}/{name}.zip'
    with zipfile.ZipFile(path, 'w', how) as z: [z.write(f'{d}/{f}', 'folder/' + f) for f in sorted(os.listdir(d)) if not f.endswith('.zip') and f[-3:] not in drop]
    return path


for code, name in ((4326, 'WGS 84'), (4269, 'NAD 83'), (5070, 'Conus Albers'), (3086, 'Florida Albers'), (2238, 'Florida North, US feet (Lambert)'), (2236, 'Florida East, US feet (Transverse Mercator)'), (2240, 'Georgia West, US feet'), (26917, 'UTM 17 N'), (32616, 'UTM 16 N, WGS 84'), (3857, 'Web Mercator')):
    f = far.to_crs(code); got = read(zipped(f, 'area')); want = gpd.GeoSeries(f.geometry, crs=code).set_crs(code); geod = far.to_crs(5070)
    if 'error' in got: check(name, False, got['error']); continue
    g = gpd.GeoSeries([shape(got)], crs=4326).to_crs(5070).iloc[0]; w = geod.geometry.union_all(); gap = g.buffer(0).symmetric_difference(w).area / w.area; off = g.hausdorff_distance(w); check(f'{name}: the same polygons, holes among them', len(got['coordinates']) == 3 and sum(len(p) - 1 for p in got['coordinates']) == 1 and off < 1.5 and gap < 1e-3, f'farthest apart {off:.4f} m')
check('a zip without packing', 'coordinates' in read(zipped(far, 'area', zipfile.ZIP_STORED))); check('no .prj, degrees: read as longitude and latitude', 'coordinates' in read(zipped(far, 'area', drop=('prj',))))
check('no .prj, metres: refused in words', 'coordinate system is not known' in read(zipped(far.to_crs(5070), 'area', drop=('prj',))).get('error', '')); r = read(zipped(far.to_crs(26717), 'area')); check('NAD 27: refused in words', 'datum' in r.get('error', ''), r.get('error'))
r = read(zipped(far.to_crs(2163), 'area')); check('a projection not known here: refused in words', 'not read here' in r.get('error', ''), r.get('error')); r = read(zipped(gpd.GeoDataFrame({'a': [1]}, geometry=[two.centroid], crs=4326), 'points')); check('points: refused in words', 'no polygons' in r.get('error', ''), r.get('error'))
p = f'{work}/a.geojson'; far.to_file(p, driver='GeoJSON'); check('a GeoJSON file', len(read(p).get('coordinates', [])) == 3); open(f'{work}/b.zip', 'wb').write(b'no zip at all, and long enough to look for its end'); check('no zip: refused in words', 'not a zip' in read(f'{work}/b.zip').get('error', ''))
print(f'{bad} FAILED' if bad else 'ALL PASS'); sys.exit(1 if bad else 0)
