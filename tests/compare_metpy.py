#!/usr/bin/env python3
"""Cross-check the JavaScript decoders against MetPy.
usage: python3 tests/compare_metpy.py <level2 or level3 files...>"""
import json, subprocess, sys, os
import numpy as np
from metpy.io import Level2File, Level3File

here = os.path.dirname(os.path.abspath(__file__))
bad = 0

def stats(a):
    a = a[np.isfinite(a)]
    return (int(a.size), float(a.sum()) if a.size else 0.0)

def close(a, b):
    return a[0] == b[0] and abs(a[1] - b[1]) <= max(1.0, abs(b[1]) * 1e-4)

for f in sys.argv[1:]:
    out = subprocess.run(['node', os.path.join(here, 'decode.mjs'), f], capture_output=True, text=True, check=True).stdout.splitlines()
    name = os.path.basename(f)
    head = open(f, 'rb').read(4)
    if head == b'AR2V' or f.endswith(('.gz', '.ar2v')):
        ref = Level2File(f)
        sweeps = [s for s in ref.sweeps if len(s) > 30]
        mine = [json.loads(l) for l in out if l.startswith('{')]
        n = 0
        for i, (rs, ms) in enumerate(zip(sweeps, mine)):
            for mom, m in ms['o'].items():
                key = mom.encode()
                if mom == 'SW' and not any(key in r[4] for r in rs):
                    key = b'SW '
                vals = [r[4][key][1] for r in rs if key in r[4]]
                width = max(len(v) for v in vals)
                arr = np.full((len(vals), width), np.nan)
                for k, v in enumerate(vals):
                    arr[k, :len(v)] = v
                want = stats(arr)
                n += 1
                if not close((m['n'], m['sum']), want):
                    bad += 1; print('MISMATCH', name, i, mom, (m['n'], m['sum']), want)
        if len(sweeps) != len(mine):
            bad += 1; print('SWEEP COUNT', name, len(mine), len(sweeps))
        print(f'{name}: {len(mine)} sweeps, {n} moment fields checked')
    else:
        parts = out[0].split(' ', 6)
        if parts[1] == 'ERR':
            print(name, 'skipped:', out[0].split(' ', 2)[2]); continue
        code, kind = int(parts[1]), parts[2]
        j = json.loads(out[0][out[0].index('{'):out[0].index('}') + 1])
        ref = Level3File(f)
        pkt = ref.sym_block[0][0]
        raw = [np.frombuffer(bytes(r), np.uint8) if isinstance(r, (bytes, bytearray)) else np.array(r, np.int32) for r in pkt['data']]
        width = min(map(len, raw))
        raw = np.array([r[:width] for r in raw])
        if kind == 'EET':
            vals = ref.map_data(raw)[0]
        else:
            vals = np.asarray(ref.map_data(raw), dtype=float)
        if kind == 'HC':
            vals = vals * 10  # viewer keeps the ICD level codes (10, 20, ...)
        if code in (170, 172, 173, 174, 175):
            vals = vals * 0.01
        want = stats(vals)
        ok = close((j['n'], j['sum']), want)
        bad += not ok
        print(f'{name}: code {code} {kind}', 'ok' if ok else f'MISMATCH mine={(j["n"], j["sum"])} metpy={want}')
print('FAILURES:', bad)
