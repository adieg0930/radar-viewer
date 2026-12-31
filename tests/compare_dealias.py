#!/usr/bin/env python3
"""Compare viewer dealiasing with Py-ART's region based algorithm.
usage: python3 tests/compare_dealias.py <level2 file>"""
import json, os, subprocess, sys, tempfile, warnings
import numpy as np
warnings.filterwarnings('ignore')
os.environ['PYART_QUIET'] = '1'
import pyart

here = os.path.dirname(os.path.abspath(__file__))
tmp = tempfile.mkdtemp()
subprocess.run(['node', os.path.join(here, 'dealias.mjs'), sys.argv[1], tmp], check=True)
for m in json.load(open(f'{tmp}/meta.json'))[:6]:
    shape = (m['nrays'], m['ngates'])
    raw = np.fromfile(f"{tmp}/raw{m['i']}.bin", np.float32).reshape(shape)
    mine = np.fromfile(f"{tmp}/dea{m['i']}.bin", np.float32).reshape(shape)
    radar = pyart.testing.make_empty_ppi_radar(shape[1], shape[0], 1)
    radar.fields = {'velocity': {'data': np.ma.masked_less(raw, -8000).copy()}}
    radar.instrument_parameters = {'nyquist_velocity': {'data': np.full(shape[0], m['nyq'])}}
    ref = pyart.correct.dealias_region_based(radar, gatefilter=False, centered=True)['data']
    ok = (raw > -8000) & ~np.ma.getmaskarray(ref)
    agree = np.mean(np.abs(mine[ok] - np.asarray(ref)[ok]) < 1)
    folded = np.mean(np.abs(mine[ok] - raw[ok]) > 1)
    print(f"sweep {m['i']:2d} el {m['el']:5.2f} nyq {m['nyq']:5.1f}: agreement {agree*100:6.2f}%  "
          f"(unfolded {folded*100:4.1f}% of gates, {m['ms']} ms)")
