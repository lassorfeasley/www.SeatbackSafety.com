import assert from 'node:assert/strict';
import test from 'node:test';
import { anchorDivisions, inferredSpread, learnedDivisions, orderedSpread } from '../src/lib/spreadLayout.ts';
import { spreadBoundaries } from '../src/lib/panelEdges.ts';

const left = { face: 1, x: 20, y: 20, height: 500, width: 340, rotation: 270 };
const right = { ...left, face: 2, x: 360, width: 460 };
const paper = {x: 20, width: 800};
test('neighboring faces retain physical reading order for fronts, reversed backs, and booklet spreads', () => {
  assert.deepEqual(orderedSpread([2,1], false), [1,2]);
  assert.deepEqual(orderedSpread([-2,-3], false), [-3,-2]);
  assert.deepEqual(orderedSpread([3,-2], true), [-2,3]);
  assert.equal(orderedSpread([1,3], false), null);
  assert.equal(orderedSpread([-1,1], false), null);
});

test('hand-drawn saved crops supply a fold estimate even without a previous proposal', () => {
  const samples = [[right, left], [left, {...right, x:20}], [left], [left,{...right, rotation:90}]];
  assert.deepEqual(learnedDivisions([1,2], 1.6, samples), [0,.425,1]);
  assert.deepEqual(learnedDivisions([1,2], .8, samples), [0,.5,1]);
  assert.deepEqual(inferredSpread(1, false, 1.6, samples), [1,2]);
  assert.equal(inferredSpread(2, false, 1.6, [...samples, [{...left,face:2},{...right,face:3}]]), null);
});

test('a current crease refines the historical split and a confirmed neighboring crop anchors a missing face', () => {
  const width = 400, height = 250;
  const data = new Uint8ClampedArray(width * height * 4).fill(235);
  const hints = [0,.425,1];
  assert.deepEqual(spreadBoundaries({width,height,data}, 2, hints), hints);
  assert.deepEqual(spreadBoundaries({width,height,data}, 2, hints, true), []);
  for (let y = 0; y < height; y++) data.fill(225,(width*y+180)*4,(width*y+180)*4+3);
  const edges = spreadBoundaries({width,height,data}, 2, hints, true);
  assert.deepEqual(edges,[0,.45,1]);
  assert.deepEqual(anchorDivisions(edges,[1,2],[right],paper,-90), hints);
});
