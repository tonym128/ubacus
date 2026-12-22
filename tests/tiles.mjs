// Which cached tiles go first when there are too many. Needs no browser: node tests/tiles.mjs
import assert from 'node:assert/strict';
import { stale } from '../web/js/tiles.js';
const urls = ['home', 'b', 'c', 'd'];
assert.deepEqual(stale(urls, new Map([['home', 9], ['b', 2], ['c', 3], ['d', 4]]), 2), ['b', 'c'], 'stored first but used last stays');
assert.deepEqual(stale(urls, new Map([['home', 9], ['c', 3]]), 2), ['b', 'd'], 'tiles never recorded go first');
assert.deepEqual(stale(urls, new Map(), 3), ['home'], 'with no record, the order given decides');
assert.deepEqual(stale(urls, new Map(), 4), []);
assert.deepEqual(urls, ['home', 'b', 'c', 'd']);
console.log('ok  tile eviction');
