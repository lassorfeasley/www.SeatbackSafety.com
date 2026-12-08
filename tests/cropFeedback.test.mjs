import assert from 'node:assert/strict';
import test from 'node:test';
import { rememberCrop, savedCropExamples, suggestCrop, suggestScanRotation } from '../src/lib/cropFeedback.ts';

const image = { width: 1200, height: 800 };
const box = { id: 'panel', x: 40, y: 40, width: 530, height: 700 };
const face = { side: 'front', panelIndex: 0 };

function storage(t) {
  const entries = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value),
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return entries;
}
const propose = (scan, region = box) => suggestCrop('layout', scan, face, 2, false, image, region, 0);

test('saved refinements carry forward at the new resolution and obey crop locks', t => {
  const entries = storage(t);
  const original = propose('first');
  assert.equal(entries.size, 0);
  const approved = { ...box, x: 52, width: 518 };
  rememberCrop(original.example, approved, .25, image);
  assert.deepEqual(propose('first').region, approved);
  assert.equal(propose('first').rotation, .25);
  const next = propose('second');
  assert.ok(next.region.x > box.x && next.region.x < approved.x);
  assert.ok(next.rotation > 0 && next.rotation < .25);
  const large = suggestCrop('layout', 'third', face, 2, false, {width:2400,height:1600},
    {...box, x:80,y:80,width:1060,height:1400}, 0, 1060, 1400);
  assert.equal(large.region.width, 1060);
  assert.equal(large.region.height, 1400);
  assert.equal(large.rotation, next.rotation);
  rememberCrop(next.example, next.region, next.rotation, image);
  assert.deepEqual(propose('third').region, next.region);
  assert.equal(propose('third').rotation, next.rotation);
  assert.deepEqual(propose('fourth', {...box, x:600}).region, {...box, x:600});
  assert.deepEqual(suggestCrop('snap', 'first', face, 2, false, image, box, 0).region, box);
});

test('reopening an accepted proposal can teach or reverse a correction', t => {
  storage(t);
  const initial = propose('scan');
  rememberCrop(initial.example, box, 0, image);
  let [prior] = savedCropExamples('scan', face, 2, false, box, 0, image);
  const changed = {...box, x:box.x + 12};
  rememberCrop(prior, changed, 0, image);
  assert.deepEqual(propose('scan').region, changed);
  [prior] = savedCropExamples('scan', face, 2, false, changed, 0, image);
  rememberCrop(prior, box, 0, image);
  assert.deepEqual(propose('scan').region, box);
  assert.deepEqual(propose('other').region, box);
});

test('large orientation corrections stay with the original scan', t => {
  storage(t);
  const rotation = id => suggestCrop('straighten', id, face, 2, false, image, null, 270);
  rememberCrop(rotation('first').example, box, 90, image);
  assert.equal(rotation('first').rotation, 90);
  assert.equal(rotation('another').rotation, 270);
});

test('whole-scan angle corrections transfer independently of panel-specific adjustments', t => {
  storage(t);
  const initial = suggestScanRotation('first', image, -1);
  rememberCrop(initial.example, null, -.5, image);
  assert.equal(suggestScanRotation('next', image, -1).rotation, -.75);
  assert.equal(suggestScanRotation('next', {width:400,height:1200}, -1).rotation, -1);
  assert.equal(propose('next').rotation, 0);
});
