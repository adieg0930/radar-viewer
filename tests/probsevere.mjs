import assert from 'node:assert/strict';
import { parseProbSevere, pickKey, MAX_AGE } from '../js/probsevere/feed.js';
import { probColor, drawProbSevere, grow } from '../js/probsevere/layer.js';

const ring = [[-89, 37], [-88.8, 37], [-88.8, 37.2], [-89, 37.2], [-89, 37]];
const [a, b] = parseProbSevere({ features: [
  { geometry: { type: 'Polygon', coordinates: [ring] }, properties: { ID: '7' },
    models: { probsevere: { PROB: '62', LINE02: 'b', LINE01: 'a' }, probhail: { PROB: '10' }, probwind: { PROB: '62' }, probtor: { PROB: '4' } } },
  { geometry: { type: 'Polygon', coordinates: [ring] }, properties: { ID: '8', ProbSevere: '15' } },
  { geometry: null },
] });
assert.deepEqual([a.id, a.severe, a.hail, a.wind, a.tor, a.text], ['7', 62, 10, 62, 4, ['a', 'b']]);
assert.deepEqual([b.severe, b.hail, b.tor], [15, null, null]); // missing stays missing, never 0
assert.deepEqual(a.box, [-89, 37, -88.8, 37.2]);

const key = (hhmmss) => `ProbSevere/20270101/MRMS_PROBSEVERE_20270101_${hhmmss}.json`;
const keys = [key('031000'), key('032800'), key('033000'), key('033400')];
const at = Date.UTC(2027, 0, 1, 3, 30, 30);
assert.equal(pickKey(keys, at), key('033000'));
assert.equal(pickKey(keys, at + MAX_AGE * 3), null);

assert.equal(probColor(0), 'rgb(93,88,98)');
assert.equal(probColor(50), 'rgb(205,235,245)');
assert.equal(probColor(100), 'rgb(254,3,250)');

const strokes = [];
const ctx = new Proxy({}, { get: (t, k) => (k === 'stroke' ? () => strokes.push(t.strokeStyle) : t[k] ?? (() => {})), set: (t, k, v) => { t[k] = v; return true; } });
drawProbSevere(ctx, [a, b], [-180, -90, 180, 90], (x, y) => [x * 100, -y * 100]);
assert.equal(strokes.length, 6); // b: inner only; a: tornado ring and inner, each with its black edge
const square = [[0, 0], [100, 0], [100, 10], [0, 10], [0, 0]];
for (const shape of [square, [...square].reverse()]) {
  const xs = grow(shape, 5).map((p) => p[0]), ys = grow(shape, 5).map((p) => p[1]);
  assert.deepEqual([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map(Math.round), [-5, 105, -5, 15]);
}
console.log('ok');
