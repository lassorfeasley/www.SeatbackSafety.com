import assert from 'node:assert/strict';
import test from 'node:test';
import { confidentReading, orientationQuarter, readingLineScore, visualOrientation } from '../src/lib/scanOrientation.ts';
import { scanCrease } from '../src/lib/panelEdges.ts';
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

function foldedScan(horizontal, vertical) {
  const width = 360, height = 250;
  const data = new Uint8ClampedArray(width * height * 4).fill(235);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // A dark printed frame crosses most of the sheet in both directions.
      let shade = (x === 90 || y === 63) ? 45 : 235;
      if (horizontal && y === 105 + Math.round(x / 55)) shade -= 7;
      if (vertical && x === 200 + Math.round(y / 55)) shade -= 7;
      data.fill(shade, 4 * (y * width + x), 4 * (y * width + x) + 3);
    }
  }
  return { width, height, data };
}

test('sideways print cannot turn a physical fold horizontal', () => {
  for (const quarter of [0, 90]) {
    const crease = scanCrease(foldedScan(quarter === 90, quarter === 0));
    assert.equal(crease?.quarter, quarter);
    const expectedTilt = Math.atan(1 / 55) * 180 / Math.PI * (quarter === 90 ? 1 : -1);
    assert.ok(Math.abs(crease.tilt - expectedTilt) < .4);
    const readings = [0, 90, 180, 270].map(degrees => ({ degrees, lines: 4,
      score: (degrees === (quarter + 90) % 360) ? 100 : degrees === quarter + 180 ? 15 : 3 }));
    assert.equal(confidentReading(readings), (quarter + 90) % 360);
    assert.equal(confidentReading(readings, crease.quarter), quarter + 180);
    const axisOnly = { upright: null, tilt: crease.tilt, creaseQuarter: crease.quarter };
    assert.equal(orientationQuarter(axisOnly, quarter + 180), quarter + 180);
    assert.equal(orientationQuarter(axisOnly, quarter - 90), quarter);
  }
});

test('printed rules alone and competing perpendicular creases leave the axis undecided', () => {
  assert.equal(scanCrease(foldedScan(false, false)), null);
  assert.equal(scanCrease(foldedScan(true, true)), null);
  assert.equal(orientationQuarter({ upright: null, tilt: null, creaseQuarter: null }, -89), -90);
});
