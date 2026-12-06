import assert from 'node:assert/strict';
import test from 'node:test';
import { confidentReading, readingLineScore, visualOrientation } from '../src/lib/scanOrientation.ts';
import { outerPanelSide } from '../src/components/Wizard/cropOrder.ts';

test('numbered steps provide directional evidence even with no Latin words', () => {
  const score = t => readingLineScore([{ text: t, confidence: 98 }]);
  const numbers = ['(2)', '3.', '4'].map(score);
  assert.equal(confidentReading([{ degrees: 90, lines: 3, score: numbers.reduce((a,b) => a+b) },
    { degrees: 0, lines: 1, score: score('EXIT') }]), 90);
  assert.equal(score('808'), 0);
  assert.equal(confidentReading([{degrees: 0, lines: 1, score: 8}, {degrees: 90, lines: 0, score: 0}]), null);
});

test('vision requires consistent reader-oriented corners and ignores uncertain panels', () => {
  const corners = [[0, 1000], [0, 0], [1000, 0], [1000, 1000]];
  const panel = {scan: 1, uncertain: false, corners};
  const other = {...panel, corners: [...corners.slice(1), corners[0]]};
  assert.equal(visualOrientation([panel, {...other, uncertain: true}], 600, 400), 90);
  assert.equal(visualOrientation([panel, other], 600, 400), null);
  assert.equal(visualOrientation([{...panel, uncertain: true}], 600, 400), null);
});

test('outer edges follow the displayed face and booklet spread', () => {
  const sides = (book, side) => [0,1,2].map(panelIndex => outerPanelSide(3, book, {panelIndex, side}));
  assert.deepEqual(sides(false, 'front'), ['left', null, 'right']);
  assert.deepEqual(sides(false, 'back'), ['right', null, 'left']);
  assert.deepEqual(sides(true, 'front'), [null, 'right', 'right']);
  assert.deepEqual(sides(true, 'back'), ['left', 'left', null]);
});
