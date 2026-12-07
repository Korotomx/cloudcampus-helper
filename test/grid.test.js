import test from 'node:test';
import assert from 'node:assert/strict';
import { findWordInGrid } from '../src/grid.js';

const grid = [
  ['a', 'b', 'c'],
  ['d', 'e', 'f'],
  ['g', 'h', 'i'],
];

test('findWordInGrid finds horizontal, diagonal, and reversed words', () => {
  assert.deepEqual(findWordInGrid(grid, 'abc'), { start: [0, 0], end: [0, 2] });
  assert.deepEqual(findWordInGrid(grid, 'aei'), { start: [0, 0], end: [2, 2] });
  assert.deepEqual(findWordInGrid(grid, 'cba'), { start: [0, 2], end: [0, 0] });
  assert.equal(findWordInGrid(grid, 'xyz'), null);
});
