#!/usr/bin/env python3
"""Run the viewer on your own computer: python3 serve.py  ->  http://localhost:8000
Also relays /proxy/<name>/... to the public data buckets in case the browser
cannot reach them directly."""
import http.server, os, sys, urllib.error, urllib.request

BUCKETS = {'l2': 'https://unidata-nexrad-level2.s3.amazonaws.com/',
           'l3': 'https://unidata-nexrad-level3.s3.amazonaws.com/',
           'chunks': 'https://unidata-nexrad-level2-chunks.s3.amazonaws.com/',
           'mrms': 'https://noaa-mrms-pds.s3.amazonaws.com/',
           **{f'glm{n}': f'https://noaa-goes{n}.s3.amazonaws.com/' for n in (16, 17, 18, 19)}}
ROOT = os.path.dirname(os.path.abspath(__file__))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.js': 'text/javascript'}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def do_GET(self):
        parts = self.path.split('/', 3)
        if len(parts) < 4 or parts[1] != 'proxy' or parts[2] not in BUCKETS:
            return super().do_GET()
        try:
            with urllib.request.urlopen(BUCKETS[parts[2]] + parts[3], timeout=60) as r:
                body, code, ctype = r.read(), r.status, r.headers.get('Content-Type', 'application/octet-stream')
        except urllib.error.HTTPError as e:
            body, code, ctype = e.read(), e.code, 'application/xml'
        except OSError as e:
            body, code, ctype = str(e).encode(), 502, 'text/plain'
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):
        pass


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    print(f'Radar viewer at http://localhost:{port}  (Ctrl+C to stop)')
    http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
