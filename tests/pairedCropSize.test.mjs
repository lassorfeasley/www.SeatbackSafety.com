import test from 'node:test';
import assert from 'node:assert/strict';
import { canAutoMatch, enforcePanelSizes, panelSizeError, matchCropSize, mismatchedPairs } from '../src/lib/pairedCropSize.ts';

const crop = { id: 'a', x: 80, y: 20, width: 202, height: 300 };
const image = { width: 500, height: 600 };
const target = { width: 200, height: 302 };

test('paired crop sizes use physical panel number on mirrored backs', () => {
  const slot = (panelIndex, side, cropRegion) => ({ panelIndex, side, cropRegion });
  const slots = [slot(0, 'front', crop), slot(1, 'front', target), slot(1, 'back', target), slot(0, 'back', target)];
  assert.deepEqual(mismatchedPairs(slots), [{ front: slots[0], back: slots[3] }]);
  assert.deepEqual(mismatchedPairs([slots[0], slot(0, 'back', null)]), []);
});

test('close detections can match size around their center or against an existing fold', () => {
  assert.equal(canAutoMatch(crop, target), true);
  assert.deepEqual(matchCropSize(crop, target, image, 0), { ...crop, x: 81, y: 19, ...target });
  const left = { ...crop, x: 0, width: 80 }, right = { ...crop, x: 282 };
  assert.equal(matchCropSize(crop, target, image, 0, [right]).x, 82);
  assert.equal(matchCropSize(crop, target, image, 0, [left]).x, 80);
  assert.equal(matchCropSize(crop, target, image, 0, [left, right]), null);
});

test('large disagreements and adjustments beyond the rotated source require review', () => {
  assert.equal(canAutoMatch(crop, { ...target, width: 150 }), false);
  assert.equal(matchCropSize({ ...crop, x: 0 }, { ...crop, width: 210 }, image, 0), null);
  assert.equal(matchCropSize({ ...crop, x: 0, y: 0 }, target, image, 45), null);
});

test('one pixel of disagreement is never admitted as a second crop, in either arrival order', () => {
  const front = { panelIndex: 2, side: 'front', cropRegion: crop, thumbnailUrl: 'front' };
  const back = { panelIndex: 2, side: 'back', cropRegion: { ...crop, height: crop.height + 1 }, thumbnailUrl: 'back' };
  for (const [first, second] of [[front, back], [back, front]]) {
    const pair = enforcePanelSizes([first, second], [first]);
    assert.equal(pair[0], first);
    assert.equal(pair[1].cropRegion, null);
    assert.equal(pair[1].thumbnailUrl, null);
    assert.equal(pair[1].sizeCandidate, second.cropRegion);
    assert.deepEqual(mismatchedPairs(pair), []);
    assert.ok(panelSizeError(pair));
    assert.ok(panelSizeError([first, second]));
    const corrected = { ...second, cropRegion: { ...second.cropRegion, height: first.cropRegion.height } };
    assert.equal(panelSizeError(enforcePanelSizes([first, corrected])), null);
  }
});

test('opening an old draft keeps the confirmed face and withholds the incompatible proposal', () => {
  const slots = [{ panelIndex: 0, side: 'front', cropRegion: crop, suggestion: 'draft' },
    { panelIndex: 0, side: 'back', cropRegion: target }];
  const result = enforcePanelSizes(slots);
  assert.equal(result[0].cropRegion, null);
  assert.equal(result[1], slots[1]);
});
