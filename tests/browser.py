#!/usr/bin/env python3
"""Drive the viewer in headless Chromium against a fake S3 made from local sample files.
usage: python3 tests/browser.py <MetPy staticdata dir> <screenshot dir>"""
import glob, os, subprocess, sys, time, urllib.parse
from playwright.sync_api import sync_playwright

data, shots = sys.argv[1], sys.argv[2]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
os.makedirs(shots, exist_ok=True)
# every script must be in index.html's recheck list, or an update could run half old
page = open(os.path.join(root, 'index.html')).read()
missing = [f for f in glob.glob('js/**/*.js', root_dir=root, recursive=True) if f"'{f}'" not in page]
assert not missing, f'add to the list in index.html: {missing}'
L2 = open(f'{data}/KTLX20130520_201643_V06.gz', 'rb').read()
l2keys = {f'2013/05/20/KTLX/KTLX20130520_{t}_V06.gz': L2 for t in ('200356', '200819', '201228', '201643')}
l3map = {'N0B': 'N0Q', 'N0G': 'N0U', 'N2U': 'N2U', 'N2B': 'N2Q', 'N0S': 'N0S', 'N0X': 'N0X', 'N0C': 'N0C', 'N0K': 'N0K', 'N0H': 'N0H', 'EET': 'EET', 'DVL': 'DVL', 'DAA': 'DAA', 'NBC': 'NBC'}
l3keys = {}
for code, src in l3map.items():
    found = glob.glob(f'{data}/nids/KOUN_SDUS*_{src}TLX_2013052020*')
    if found:
        l3keys[f'TLX_{code}_2013_05_20_20_16_43'] = open(found[0], 'rb').read()

def s3(route):
    u = urllib.parse.urlparse(route.request.url)
    store = l2keys if 'level2' in u.netloc else l3keys
    q = urllib.parse.parse_qs(u.query)
    if 'list-type' in q:
        keys = ''.join(f'<Contents><Key>{k}</Key></Contents>' for k in sorted(store) if k.startswith(q['prefix'][0]))
        return route.fulfill(status=200, body=f'<ListBucketResult>{keys}</ListBucketResult>', headers={'Access-Control-Allow-Origin': '*'})
    body = store.get(u.path[1:])
    route.fulfill(status=200 if body else 404, body=body or b'', headers={'Access-Control-Allow-Origin': '*'})

server = subprocess.Popen([sys.executable, os.path.join(root, 'serve.py'), '8765'], stdout=subprocess.DEVNULL)
time.sleep(1)
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        pg = b.new_page(viewport={'width': 1400, 'height': 900})
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: errors.append(m.text) if m.type in ('error', 'warning') and 'GPU stall' not in m.text else None)
        pg.route('https://*.s3.amazonaws.com/**', s3)
        pg.route('https://*.open-meteo.com/**', lambda r: r.fulfill(status=200, body='{}', headers={'Access-Control-Allow-Origin': '*'}))
        base = 'http://localhost:8765/#site=KTLX&time=2013-05-20T20:17Z'
        def ready(extra=1500):
            pg.wait_for_function("() => { const s = window.radarViewer?.state; return s && s.panels.slice(0, s.nPanels).every(p => p.field || p.note) }", timeout=60000)
            pg.wait_for_timeout(extra)
        def shot(name):
            pg.screenshot(path=f'{shots}/{name}.png')
        t0 = time.time()
        pg.goto(base + '&product=Z&zoom=8.3'); ready()
        print('first paint of Level 2 Z: %.1fs' % (time.time() - t0))
        shot('01_z')
        pg.goto('about:blank'); pg.goto(base + '&product=Z&panels=4&zoom=10.2&lat=35.33&lon=-97.55'); ready()
        pg.mouse.move(268, 260); pg.wait_for_timeout(300); shot('02_quad')
        for i, prods in enumerate([['SRV', 'ROT', 'NROT', 'DIV'], ['TDS', 'KDP', 'SW', 'PHI']]):
            for panel, prod in enumerate(prods):
                x, y = 350 + 700 * (panel % 2), 270 + 400 * (panel // 2)
                pg.mouse.click(x, y); pg.click(f'#products button[data-id="{prod}"]')
            ready(2500); shot(f'0{3 + i}_derived{i}')
        # tilt stepping
        pg.keyboard.press('ArrowUp'); pg.keyboard.press('ArrowUp'); ready()
        print('tilt after two steps up:', pg.eval_on_selector('#tilt', 'e => e.selectedOptions[0].text'),
              '| all tilts:', pg.eval_on_selector('#tilt', 'e => [...e.options].map(o => o.text).join(" ")'))
        # loop
        pg.select_option('#count', '5'); ready(); pg.click('#play'); pg.wait_for_timeout(5000)
        print('loop frames:', pg.evaluate('window.radarViewer.state.frames.length'), '| playing:', pg.evaluate('window.radarViewer.state.playing'))
        pg.click('#play')
        # Level 3
        pg.select_option('#panels', '1'); pg.select_option('#source', 'l3'); pg.mouse.click(700, 500)
        pg.click('#products button[data-id="Z"]'); pg.keyboard.press('ArrowDown'); pg.keyboard.press('ArrowDown'); ready(); shot('05_l3_z')
        for prod in ['V', 'CC', 'HC', 'EET', 'VIL', 'DAA', 'SRM', 'ZDR', 'KDP']:
            pg.click(f'#products button[data-id="{prod}"]'); ready(600)
            f = pg.evaluate('(() => { const f = window.radarViewer.state.panels[0].field; return f ? f.nrays + "x" + f.ngates : window.radarViewer.state.panels[0].note })()')
            print('L3', prod, f)
            if prod == 'HC': shot('06_l3_hc')
        # colour table upload
        pg.click('#products button[data-id="Z"]'); ready(500)
        pal = os.path.join(shots, 'test.pal')
        open(pal, 'w').write('Units: DBZ\nStep: 10\nColor: 5 0 40 80\nColor: 30 0 255 255\nSolidColor: 50 255 255 255\nColor: 75 255 0 255\n')
        pg.click('#btnColors'); pg.set_input_files('#ctFile', pal); pg.click('#ctClose'); pg.wait_for_timeout(600); shot('07_custom_pal')
        cmap = os.path.join(shots, 'test.cmap')
        open(cmap, 'w').write('<colorMap>' + ''.join(f'<color r="{i/15}" g="0.2" b="{1-i/15}" a="1"/>' for i in range(16)) + '</colorMap>')
        pg.click('#btnColors'); pg.set_input_files('#ctFile', cmap)
        print('cmap error text:', repr(pg.text_content('#ctError'))); pg.click('#ctReset'); pg.click('#ctClose')
        # click another radar site (zoom out first)
        pg.select_option('#source', 'l2'); pg.wait_for_timeout(500)
        for _ in range(6): pg.mouse.move(700, 500); pg.mouse.wheel(0, 400)
        pg.wait_for_timeout(800)
        xy = pg.evaluate("""() => { const v = window.radarViewer.state.view, r = document.getElementById('overlay').getBoundingClientRect();
          const lon=-98.12755, lat=36.74083, px=256*2**v.zoom, mx=(lon+180)/360, my=0.5-Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI);
          return [r.left+r.width/2+(mx-v.cx)*px, r.top+r.height/2+(my-v.cy)*px]; }""")
        pg.mouse.click(*xy); pg.wait_for_timeout(1500); shot('08_switched_site')
        print('site after clicking KVNX marker:', pg.evaluate('window.radarViewer.state.site'))
        # open a local file, and fall back to the local proxy when the buckets are blocked
        pg.set_input_files('#file', glob.glob(f'{data}/nids/Level3_FTG_N0B*')[0]); pg.wait_for_timeout(1500)
        print('opened local file:', pg.evaluate('window.radarViewer.state.panels[0].field?.site'))
        fb = b.new_page(viewport={'width': 900, 'height': 700})
        fb.on('pageerror', lambda e: errors.append(str(e)))
        fb.route('https://*.s3.amazonaws.com/**', lambda r: r.abort())
        def proxy(route):
            u = urllib.parse.urlparse(route.request.url)
            bucket, rest = u.path.split('/proxy/')[1].split('/', 1)
            class Fake:
                request = type('R', (), {'url': f'https://unidata-nexrad-level{bucket[1]}.s3.amazonaws.com/{rest}?{u.query}'})
                fulfill = staticmethod(route.fulfill)
            s3(Fake)
        fb.route('http://localhost:8765/proxy/**', proxy)
        fb.goto(base + '&product=Z'); fb.wait_for_function('() => window.radarViewer?.state.panels[0].field', timeout=60000)
        print('proxy fallback: ok')
        # phone sized
        ph = b.new_page(viewport={'width': 390, 'height': 800}, device_scale_factor=2, has_touch=True, is_mobile=True)
        ph.on('pageerror', lambda e: errors.append(str(e)))
        ph.route('https://*.s3.amazonaws.com/**', s3)
        ph.goto(base + '&product=V&panels=1&zoom=9&lat=35.33&lon=-97.5')
        ph.wait_for_function("() => window.radarViewer?.state.panels[0].field", timeout=60000); ph.wait_for_timeout(1500)
        ph.screenshot(path=f'{shots}/09_phone.png')
        b.close()
finally:
    server.terminate()
print('browser errors:', errors or 'none')
