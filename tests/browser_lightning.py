#!/usr/bin/env python3
"""Lightning layers and cursor readout in headless Chromium, with faked data services.
usage: python3 tests/browser_lightning.py <MetPy staticdata dir> <GLM L2 .nc> <screenshot dir>
The flashes, CG grid and model profile are made up; only the radar data is real."""
import gzip, io, json, os, shutil, struct, subprocess, sys, time, urllib.parse, zlib
import h5py, numpy as np
from playwright.sync_api import sync_playwright

data, glm_src, shots = sys.argv[1:4]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
os.makedirs(shots, exist_ok=True)
L2 = open(f'{data}/KTLX20130520_201643_V06.gz', 'rb').read()
RKEY = '2013/05/20/KTLX/KTLX20130520_201643_V06.gz'

glm_path = os.path.join(shots, 'glm.nc')
shutil.copy(glm_src, glm_path)
with h5py.File(glm_path, 'r+') as f:
    n = len(f['flash_lat']); rng = np.random.default_rng(0)
    f['flash_lat'][:] = rng.normal(35.35, 0.12, n); f['flash_lon'][:] = rng.normal(-97.3, 0.15, n)
GLM = open(glm_path, 'rb').read()

def png16(a):
    raw = b''.join(b'\0' + row.astype('>u2').tobytes() for row in a)
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', a.shape[1], a.shape[0], 16, 0, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 1)) + chunk(b'IEND', b''))

def grib(a, lat1, lon1):
    """Minimal GRIB2 message: template 3.0 grid, PNG packing (5.41), values in tenths."""
    sec = lambda num, body: struct.pack('>IB', len(body) + 5, num) + body
    g = bytearray(72 - 5)
    at = lambda octet: octet - 6  # octet number (1 based) -> offset in body
    for octet, v in [(31, a.shape[1]), (35, a.shape[0]), (47, int(lat1 * 1e6)), (51, int(lon1 * 1e6)), (64, 10000), (68, 10000)]:
        struct.pack_into('>I', g, at(octet), v)
    s5 = struct.pack('>IHfHHBB', a.size, 41, 0.0, 0, 1, 16, 0)
    body = sec(3, bytes(g)) + sec(5, s5) + sec(6, b'\xff') + sec(7, png16(a)) + b'7777'
    return b'GRIB\0\0\0\x02' + struct.pack('>Q', 16 + len(body)) + body

cg = np.zeros((300, 400), dtype='u2')
for j, i in np.random.default_rng(2).normal((150, 200), 18, (250, 2)).astype(int):
    cg[j, i] += 1
CG = gzip.compress(grib(cg, 36.8, 360 - 99.3))

def listing(route, keys):
    q = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)
    body = ''.join(f'<Contents><Key>{k}</Key></Contents>' for k in sorted(keys) if k.startswith(q['prefix'][0]))
    route.fulfill(status=200, body=f'<ListBucketResult>{body}</ListBucketResult>', headers={'Access-Control-Allow-Origin': '*'})

def send(route, body):
    route.fulfill(status=200, body=body, headers={'Access-Control-Allow-Origin': '*'})

glm_keys = [f'GLM-L2-LCFA/2013/140/20/OR_GLM-L2-LCFA_G16_s2013140{h:02d}{m:02d}{s:02d}0_e0_c0.nc'
            for h, m in [(20, x) for x in range(0, 25)] for s in (0, 20, 40)]
seen = []

def s3(route):
    u = urllib.parse.urlparse(route.request.url)
    host = u.netloc.split('.')[0]
    seen.append(host)
    is_list = 'list-type' in u.query
    if host.startswith('noaa-goes'):
        return listing(route, glm_keys) if is_list else send(route, GLM)
    if host == 'noaa-mrms-pds':
        if is_list:
            q = urllib.parse.parse_qs(u.query)['prefix'][0]
            name = q.split('/')[1]
            return listing(route, [f'CONUS/{name}/20130520/MRMS_{name}_20130520-2014{s}.grib2.gz' for s in ('00', '30')])
        return send(route, CG)
    return listing(route, [RKEY]) if is_list else send(route, L2)

model_urls = []
def model(route):
    u = urllib.parse.urlparse(route.request.url)
    model_urls.append(route.request.url)
    q = urllib.parse.parse_qs(u.query)
    t = 1369080000  # 2013-05-20 20:00Z
    hourly = {'time': [t]}
    for v in q['hourly'][0].split(','):
        if v == 'surface_pressure': val = 965.0
        elif v == 'temperature_2m': val = 28.0
        elif v == 'dew_point_2m': val = 21.0
        else:
            p = int(v.rsplit('_', 1)[1][:-3])
            z = 44330 * (1 - (p / 1013.25) ** 0.1903)
            temp = 29.5 - 7.0 * z / 1000
            val = z if v.startswith('geo') else temp if v.startswith('temp') else temp - 5 - z / 800
        hourly[v] = [val]
    send(route, json.dumps({'elevation': 360, 'hourly': hourly}))

def early_model(route):
    body = open(os.path.join(root, 'js/env/profile.js')).read().replace('Date.UTC(2021, 2, 23)', '0')
    route.fulfill(status=200, body=body, content_type='text/javascript')

server = subprocess.Popen([sys.executable, os.path.join(root, 'serve.py'), '8766'], stdout=subprocess.DEVNULL)
time.sleep(1)
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        url = 'http://localhost:8766/#site=KTLX&time=2013-05-20T20:17Z&product=Z&zoom=9.3&lat=35.33&lon=-97.45'
        for name, kw in [('desk', dict(viewport={'width': 1300, 'height': 850})),
                         ('phone', dict(viewport={'width': 390, 'height': 760}, device_scale_factor=2, has_touch=True, is_mobile=True))]:
            pg = b.new_page(**kw)
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.on('console', lambda m: errors.append(m.text) if m.type in ('error', 'warning') and 'GPU stall' not in m.text else None)
            pg.route('https://*.s3.amazonaws.com/**', s3)
            pg.route('https://*.open-meteo.com/**', model)
            pg.route('**/js/env/profile.js', early_model)
            pg.goto(url)
            pg.wait_for_function('() => window.radarViewer?.state.panels[0].field', timeout=60000)
            pg.click('#btnLightning')
            for layer in ('glm', 'cg5'):
                pg.check(f'#ltgList input[value="{layer}"]')
            pg.wait_for_timeout(3000)
            pg.screenshot(path=f'{shots}/{name}_1_menu.png')
            pg.click('#btnLightning')
            print(name, 'legend:', pg.eval_on_selector_all('#legend button', 'b => b.map(x => x.textContent)'))
            box = pg.locator('#overlay').bounding_box()
            x, y = box['x'] + box['width'] * 0.34, box['y'] + box['height'] * 0.46
            if name == 'phone':
                pg.touchscreen.tap(x, y)
            else:
                pg.mouse.move(x, y)
            pg.wait_for_timeout(2500)
            pg.screenshot(path=f'{shots}/{name}_2_readout.png')
            pg.locator('#legend button').first.click(); pg.wait_for_timeout(500)
            print(name, 'after toggle:', pg.eval_on_selector_all('#legend button', 'b => b.map(x => x.textContent)'))
            pg.screenshot(path=f'{shots}/{name}_3_off.png')
            if name == 'desk':
                pg.click('#btnOptions'); pg.check('[data-opt="fahrenheit"]'); pg.click('#btnOptions')
                pg.mouse.move(x + 3, y); pg.wait_for_timeout(600); pg.screenshot(path=f'{shots}/desk_4_fahrenheit.png')
                pg.unroute('**/js/env/profile.js')
                pg.reload(); pg.wait_for_function('() => window.radarViewer?.state.panels[0].field', timeout=60000); pg.wait_for_timeout(2000)
                print('after reload:', pg.eval_on_selector_all('#legend button', 'b => b.map(x => x.textContent)'))
                pg.click('#btnLightning'); pg.uncheck('#ltgList input[value="glm"]'); pg.uncheck('#ltgList input[value="cg5"]')
                print('after unchecking:', pg.eval_on_selector_all('#legend button', 'b => b.length'))
            pg.close()
        b.close()
finally:
    server.terminate()
os.remove(glm_path)
print('buckets hit:', sorted(set(seen)))
print('model requests:', len(model_urls), '| url length', len(model_urls[0]) if model_urls else 0, '|', model_urls[0].split('?')[0] if model_urls else '')
print('browser errors:', errors or 'none')
