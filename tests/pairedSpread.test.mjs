import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileSpreadGeometry } from '../src/lib/pairedSpread.ts';

function strip(imageId, side, panelIndices, widths, height, left = 25, y = 30, rotation = 0) {
  let x = left;
  return panelIndices.map((panelIndex, i) => {
    const rect = { id: imageId+i, x, y, width: widths[i], height };
    x += rect.width;
    return { imageId, side, panelIndex, cropRegion: rect, thumbnailUrl: null, rotation, suggestion: 'uncertain' };
  });
}
function dimensions(slots) {
  return new Map(slots.map(s => [s.imageId, { width: 1500, height: 1000 }]));
}
function checkPairs(slots, updates) {
  const placed = slots.map(s => ({...s, cropRegion: updates.get(s) ?? s.cropRegion}));
  for (const front of placed.filter(s => s.side === 'front')) {
    const back = placed.find(s => s.side === 'back' && s.panelIndex === front.panelIndex);
    assert.ok(front.cropRegion && back?.cropRegion);
    assert.equal(front.cropRegion.width, back.cropRegion.width);
    assert.equal(front.cropRegion.height, back.cropRegion.height);
  }
  for (const id of new Set(placed.map(s => s.imageId))) {
    const regions = placed.filter(s => s.imageId === id).map(s => s.cropRegion).sort((a,b) => a.x-b.x);
    for(let i=1; i<regions.length; i++) {
      assert.equal(regions[i-1].x+regions[i-1].width, regions[i].x);
      assert.equal(regions[i].y, regions[i-1].y);
    }
  }
}

test('mirrored four-panel folds share integer dimensions even when the enclosed panels need to move', () => {
  const front = strip('f', 'front', [0,1,2,3], [200,210,204,197], 501);
  const back = strip('b', 'back', [3,2,1,0], [193,211,202,208], 499);
  // The prior independent lock hid these already-detected middle faces.
  back[1].sizeCandidate = back[1].cropRegion;
  back[1].cropRegion = null;
  const slots = [...front, ...back];
  const updates = reconcileSpreadGeometry(slots, dimensions(slots));
  checkPairs(slots, updates);
  assert.ok(updates.has(back[1]));
});

test('partial scans on opposite sides retain real unequal widths and their visible outer edge', () => {
  const reference = strip('f234','front',[1,2,3],[204,207,200],500);
  const slots = [...reference, ...strip('f1','front',[0],[192],500),
    ...strip('b321','back',[2,1,0],[200,216,190],504,20),
    ...strip('b4','back',[3],[204],499,18)];
  const rightEdge = slots[6].cropRegion.x + slots[6].cropRegion.width;
  const updates = reconcileSpreadGeometry(slots, dimensions(slots), new Set(['f234']), new Map([['b321','right']]));
  for (const fixed of reference) assert.equal(updates.has(fixed), false);
  assert.equal(updates.get(slots[6]).x + updates.get(slots[6]).width, rightEdge);
  checkPairs(slots, updates);
});

test('confirmed geometry anchors both faces without moving any confirmed crop', () => {
  const front = strip('front','front',[0,1,2],[196,203,215],488);
  const back = strip('back','back',[2,1,0],[211,204,199],491);
  front[1].suggestion = undefined;
  const slots = [...front, ...back];
  const updates = reconcileSpreadGeometry(slots, dimensions(slots));
  assert.equal(updates.has(front[1]), false);
  checkPairs(slots, updates);
});

test('refuses incompatible scales, gaps, impossible source bounds and contradictory manual anchors', () => {
  const front = strip('f','front',[0,1],[200,240],500);
  const back = strip('b','back',[1,0],[248,196],505);
  const slots = [...front, ...back], sizes = dimensions(slots);
  const updates = () => {
    const rejected = new Set();
    const result = reconcileSpreadGeometry(slots, sizes, undefined, undefined, rejected);
    assert.deepEqual(rejected, new Set(slots));
    return result;
  };
  sizes.set('b',{width:420,height:700});
  assert.equal(updates().size, 0);
  sizes.set('b',{width:1000,height:700});
  back[1].cropRegion.x += 100;
  assert.equal(updates().size, 0);
  back[1].cropRegion.x -= 100;
  front[0].suggestion = undefined;
  back[0].suggestion = undefined;
  assert.equal(updates().size, 0);
  back[0].suggestion = 'draft';
  back.forEach(s => s.cropRegion.height*=2);
  assert.equal(updates().size, 0);
});

test('mixed front and back booklet pages retain physical leaf identity', () => {
  const left = strip('a','back',[0,1],[195,211],470);
  left[1].side = 'front';
  const outer = strip('b','back',[1,0],[214,191],469);
  outer[1].side = 'front';
  const slots = [...left, ...outer];
  checkPairs(slots, reconcileSpreadGeometry(slots, dimensions(slots)));
});

test('reports only failed connected spreads and preserves independently solved and inapplicable groups', () => {
  const good = [...strip('a','front',[0,1],[200,210],500), ...strip('b','back',[1,0],[210,200],500)];
  const bad = [...strip('c','front',[2,3],[200,210],500), ...strip('d','back',[3,2],[210,200],900)];
  const unpaired = strip('e','front',[4,5],[190,192],490);
  const singles = [...strip('f','front',[6],[192],490), ...strip('g','back',[6],[160],520)];
  const slots = [...good, ...bad, ...unpaired, ...singles];
  const rejected = new Set();
  const changes = reconcileSpreadGeometry(slots, dimensions(slots), undefined, undefined, rejected);
  assert.equal(changes.size, 0);
  assert.deepEqual(rejected, new Set(bad));
});
