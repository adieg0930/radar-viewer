// node tests/ztime.mjs
import assert from 'node:assert/strict';
import { zTime, zFields, zMoment } from '../js/data/ztime.js';

for (const s of ['0337', '337', '03:37', '3:37', '0337Z', ' 0337 z']) assert.equal(zTime(s), '03:37', s);
assert.equal(zTime('2359'), '23:59');
for (const s of ['', '37', '2400', '0360', '3:37 AM', '12345']) assert.equal(zTime(s), null, s);
const mayfield = Date.UTC(2021, 11, 11, 3, 37);
assert.deepEqual(zFields(mayfield), { date: '2021-12-11', time: '03:37' });
assert.equal(zMoment('2021-12-11', '0337'), mayfield);
assert.equal(zMoment('', '1537', mayfield), Date.UTC(2021, 11, 11, 15, 37));
assert.equal(zMoment('2021-12-11', 'noon'), null);
console.log('ztime: ok');
