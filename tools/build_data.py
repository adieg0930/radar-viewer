#!/usr/bin/env python3
"""Rebuild data/*.json. Needs: pip install arm_pyart; npm i us-atlas topojson-client all-the-cities;
Natural Earth ne_10m_roads.geojson. usage: build_data.py <node_modules> <ne_10m_roads.geojson>"""
import json, os, subprocess, sys
from pyart.io.nexrad_common import NEXRAD_LOCATIONS

out = os.path.join(os.path.dirname(__file__), '..', 'data')
modules, roads_file = os.path.abspath(sys.argv[1]), sys.argv[2]

def dump(name, obj):
    with open(os.path.join(out, name), 'w') as f:
        json.dump(obj, f, separators=(',', ':'))

# WSR-88D sites (CONUS, Alaska, Hawaii, Puerto Rico, Guam); overseas DoD sites are left out
sites = [{'id': k, 'lat': round(v['lat'], 5), 'lon': round(v['lon'], 5), 'elevFt': v['elev']}
         for k, v in sorted(NEXRAD_LOCATIONS.items()) if k[0] in 'KP' or k == 'TJUA']
sites = [s for s in sites if not s['id'].startswith(('KOUN', 'KCRI'))]
dump('sites.json', sites)

# county and state boundaries as polylines
js = f"""
const t=require('{modules}/topojson-client'); const c=require('{modules}/us-atlas/counties-10m.json');
const r=(g)=>g.coordinates.map(l=>l.map(p=>[+p[0].toFixed(4),+p[1].toFixed(4)]));
console.log(JSON.stringify({{counties:r(t.mesh(c,c.objects.counties,(a,b)=>a!==b&&(a.id/1000|0)===(b.id/1000|0))),
states:r(t.mesh(c,c.objects.states))}}));
"""
geo = json.loads(subprocess.run(['node', '-e', js], capture_output=True, text=True, check=True).stdout)
dump('counties.json', geo['counties'])
dump('states.json', geo['states'])

# county polygons with names, for the SCAN table's county column
js = f"""
const t=require('{modules}/topojson-client'); const c=require('{modules}/us-atlas/counties-10m.json');
const ring=(l)=>l.map(p=>[+p[0].toFixed(3),+p[1].toFixed(3)]).filter((p,i,a)=>!i||p[0]!==a[i-1][0]||p[1]!==a[i-1][1]);
console.log(JSON.stringify(t.feature(c,c.objects.counties).features.filter(f=>f.geometry).map(f=>
 [f.properties.name,(f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates).flat().map(ring)])));
"""
dump('county_names.json', json.loads(subprocess.run(['node', '-e', js], capture_output=True, text=True, check=True).stdout))

roads = []
for f in json.load(open(roads_file))['features']:
    p, g = f['properties'], f['geometry']
    if p.get('sov_a3') != 'USA' or not g or p.get('level') not in ('Interstate', 'Federal'):
        continue
    for line in ([g['coordinates']] if g['type'] == 'LineString' else g['coordinates']):
        roads.append({'i': 1 if p['level'] == 'Interstate' else 0, 'p': [[round(x, 4), round(y, 4)] for x, y in line]})
dump('roads.json', roads)

js = f"""
const c=require('{modules}/all-the-cities');
console.log(JSON.stringify(c.filter(x=>x.country==='US'&&x.population>=1000).sort((a,b)=>b.population-a.population)
 .map(x=>[x.name,+x.loc.coordinates[0].toFixed(3),+x.loc.coordinates[1].toFixed(3),x.population])));
"""
dump('cities.json', json.loads(subprocess.run(['node', '-e', js], capture_output=True, text=True, check=True, cwd=modules + '/..').stdout))
print(len(sites), 'sites')
