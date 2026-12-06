import assert from 'node:assert/strict';
import test from 'node:test';
import { nextUncroppedFace } from '../src/components/Wizard/cropOrder.ts';

for (const [format, booklet, backOrder] of [['fold-out', false, [2, 1, 0]], ['booklet', true, [0, 1, 2]]]) {
  test(format + ' advances left to right across both rows', () => {
    const saved = [];
    let face = nextUncroppedFace(3, booklet, saved);
    for (const expected of [
      ...[0, 1, 2].map(panelIndex => ({ panelIndex, side: 'front' })),
      ...backOrder.map(panelIndex => ({ panelIndex, side: 'back' })),
    ]) {
      assert.deepEqual(face, expected);
      saved.push({ ...face, cropRegion: {} });
      face = nextUncroppedFace(3, booklet, saved, face);
    }
    assert.equal(face, null);
  });
}

test('skips completed faces and wraps to a missed panel after the reverse row', () => {
  const saved = [{ panelIndex: 1, side: 'front', cropRegion: {} }];
  assert.deepEqual(nextUncroppedFace(3, false, saved, { panelIndex: 0, side: 'front' }), { panelIndex: 2, side: 'front' });
  assert.deepEqual(nextUncroppedFace(3, false, saved, { panelIndex: 0, side: 'back' }), { panelIndex: 0, side: 'front' });
});
