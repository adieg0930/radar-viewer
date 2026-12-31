#!/usr/bin/env python3
"""Rapid scan in headless Chromium against a fake real-time chunk bucket.
usage: python3 tests/browser_rapid.py <directory of chunk files from one volume> <screenshot dir>
The chunk files are real; the bucket replays them a few at a time under current timestamps."""
import bz2, datetime as dt, json, os, struct, subprocess, sys, time, urllib.parse
from playwright.sync_api import sync_playwright

src, shots = sys.argv[1:3]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
os.makedirs(shots, exist_ok=True)
names = sorted(os.listdir(src), key=lambda n: int(n.split('-')[2]))
CHUNKS = [open(os.path.join(src, n), 'rb').read() for n in names]
SITE = CHUNKS[0][20:24].decode()
N = len(CHUNKS)

def shifted(chunk, ms):
    """The same chunk with every radial collected `ms` later (or earlier)."""
    head, pos = (chunk[:24], 24) if chunk[:4] == b'AR2V' else (b'', 0)
    out = [head]
    while pos + 4 <= len(chunk):
        size = abs(struct.unpack('>i', chunk[pos:pos + 4])[0]); pos += 4
        data = bytearray(bz2.decompress(chunk[pos:pos + size])); pos += size
        at = 0
        while at + 28 <= len(data):
            n, kind = struct.unpack('>H', data[at + 12:at + 14])[0], data[at + 15]
            if kind == 31 and n:
                t, day = struct.unpack('>IH', data[at + 32:at + 38])
                day_new, t_new = divmod(day * 86400000 + t + ms, 86400000)
                struct.pack_into('>IH', data, at + 32, t_new, day_new)
                at += 12 + n * 2
            else:
                at += 2432
        packed = bz2.compress(bytes(data))
        out += [struct.pack('>i', len(packed)), packed]
    return b''.join(out)

def first_radial(chunk):
    size = abs(struct.unpack('>i', chunk[:4])[0])
    data = bz2.decompress(chunk[4:4 + size])
    t, day = struct.unpack('>IH', data[32:38])
    return dt.datetime.fromtimestamp((day - 1) * 86400 + t / 1000, dt.timezone.utc)

now = dt.datetime.now(dt.timezone.utc)
ago = lambda minutes: now - dt.timedelta(minutes=minutes)
ARCHIVE = f"{ago(18):%Y/%m/%d}/{SITE}/{SITE}{ago(18):%Y%m%d_%H%M%S}_V06"
# volume numbers wrap after 999; 2 is being written, 3 starts once 2 is complete
STARTS = {995: ago(50), 996: ago(44), 997: ago(38), 998: ago(31), 999: ago(24), 1: ago(12), 2: ago(6), 3: now}
T0 = first_radial(CHUNKS[1])
at = lambda when, chunks: [shifted(c, int((when - T0).total_seconds() * 1000)) for c in chunks]
# the finished volume on hand, the scan before the current one, the current one and the next
ARCHIVED = at(ago(18), CHUNKS)
SCANS = {1: at(STARTS[1], CHUNKS), 2: at(STARTS[2], CHUNKS), 3: at(STARTS[3], CHUNKS[:20])}
t0 = None

def revealed(vol):
    """How many chunks of a volume exist so far."""
    if vol == 2:
        return min(N, 10 + int((time.time() - t0) * 6))
    if vol == 3:
        done2 = t0 + (N - 10) / 6
        return max(0, min(20, int((time.time() - done2 - 2) * 4)))
    return N

def keys(vol):
    stamp = f'{STARTS[vol]:%Y%m%d-%H%M%S}'
    return [f"{SITE}/{vol}/{stamp}-{i + 1:03d}-{'S' if i == 0 else 'E' if i == N - 1 else 'I'}" for i in range(revealed(vol))]

def reply(route, body):
    route.fulfill(status=200, body=body, headers={'Access-Control-Allow-Origin': '*'})

fetched = []
def s3(route):
    global t0
    u = urllib.parse.urlparse(route.request.url)
    q = urllib.parse.parse_qs(u.query)
    host = u.netloc.split('.')[0]
    listing = 'list-type' in q
    if host == 'unidata-nexrad-level2':
        if listing:
            k = f'<Contents><Key>{ARCHIVE}</Key></Contents>' if ARCHIVE.startswith(q['prefix'][0]) else ''
            return reply(route, f'<R>{k}</R>')
        return reply(route, b''.join(ARCHIVED))
    assert host == 'unidata-nexrad-level2-chunks', host
    if t0 is None:
        t0 = time.time()
    if listing:
        prefix = q['prefix'][0]
        if 'delimiter' in q:
            return reply(route, '<R>' + ''.join(f'<CommonPrefixes><Prefix>{SITE}/{v}/</Prefix></CommonPrefixes>' for v in sorted(STARTS, key=str)) + '</R>')
        vol = int(prefix.split('/')[1])
        ks = keys(vol)[:int(q.get('max-keys', ['1000'])[0])]
        return reply(route, '<R>' + ''.join(f'<Contents><Key>{k}</Key></Contents>' for k in ks) + '</R>')
    path = u.path.lstrip('/')
    fetched.append(path)
    return reply(route, SCANS[int(path.split('/')[1])][int(path.split('-')[-2]) - 1])

def model(route):
    q = urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)
    hourly = {'time': [int(dt.datetime.strptime(q['start_date'][0] + '+0000', '%Y-%m-%d%z').timestamp())]}
    for v in q['hourly'][0].split(','):
        if v == 'surface_pressure': val = 990.0
        elif v == 'temperature_2m': val = 26.0
        elif v == 'dew_point_2m': val = 19.0
        else:
            p = int(v.rsplit('_', 1)[1][:-3]); z = 44330 * (1 - (p / 1013.25) ** 0.1903); temp = 27 - 6.5 * z / 1000
            val = z if v.startswith('geo') else temp if v.startswith('temp') else temp - 6
        hourly[v] = [val]
    reply(route, json.dumps({'elevation': 200, 'hourly': hourly}))

server = subprocess.Popen([sys.executable, os.path.join(root, 'serve.py'), '8769'], stdout=subprocess.DEVNULL)
time.sleep(1)
errors = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        pg = b.new_page(viewport={'width': 390, 'height': 760}, device_scale_factor=2, has_touch=True, is_mobile=True)
        pg.on('pageerror', lambda e: errors.append(str(e)))
        pg.on('console', lambda m: errors.append(m.text) if m.type in ('error', 'warning') and 'GPU stall' not in m.text else None)
        pg.route('https://*.s3.amazonaws.com/**', s3)
        pg.route('https://*.open-meteo.com/**', model)
        pg.goto(f'http://localhost:8769/#site={SITE}&zoom=8.5')
        pg.wait_for_function('() => window.radarViewer?.state.panels[0].field', timeout=60000)
        probe = """() => { const s = window.radarViewer.state, f = s.panels[0].field;
            return { frames: s.frames.map(x => x.key.startsWith('rapid:') ? x.key : 'archive'), elev: f && +f.elev.toFixed(2), time: f && new Date(f.time).toISOString().slice(11, 19),
                     tilts: document.querySelectorAll('#tilt option').length, status: document.getElementById('status').textContent }; }"""
        last = None
        start = time.time()
        while time.time() - start < 30:
            state = pg.evaluate(probe)
            if state != last:
                print(f'{time.time() - start:5.1f}s', state)
                if last and state['time'] and last['time']:
                    assert state['time'] >= last['time'] or state['frames'][-1] != last['frames'][-1], 'the picture went back in time'
                last = state
            pg.wait_for_timeout(500)
        assert last['frames'] == [f'rapid:{SITE}'], 'rapid scan never took over'
        print('scan 2 chunks fetched:', len([k for k in fetched if f'/2/' in k]), 'of', N, '| scan 3:', len([k for k in fetched if f'{SITE}/3/' in k]),
              '| previous scan:', len([k for k in fetched if f'{SITE}/1/' in k]), '| repeats:', len(fetched) - len(set(fetched)))
        box = pg.locator('#overlay').bounding_box()
        def tap(fx, fy, name):
            pg.touchscreen.tap(box['x'] + box['width'] * fx, box['y'] + box['height'] * fy)
            pg.wait_for_timeout(1800)
            pg.screenshot(path=f'{shots}/{name}.png')
        tap(0.12, 0.3, 'quiet')
        pg.select_option('#count', '5'); pg.wait_for_timeout(2500)
        print('5 frames:', pg.evaluate(probe)['frames'])
        pg.click('#btnRapid'); pg.wait_for_timeout(2500)
        n = len(fetched); pg.wait_for_timeout(5000)
        print('rapid off:', pg.evaluate(probe)['frames'], '| chunk downloads since:', len(fetched) - n)
        pg.click('#btnRapid'); pg.wait_for_timeout(8000)
        print('rapid on again:', pg.evaluate(probe)['frames'])
        assert pg.evaluate(probe)['frames'][-1] == f'rapid:{SITE}'
        pg.click('#play'); pg.wait_for_timeout(4000); pg.click('#play')
        b.close()
finally:
    server.terminate()
print('browser errors:', errors or 'none')
