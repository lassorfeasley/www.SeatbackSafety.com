import assert from 'node:assert/strict';
import test from 'node:test';
import { panelGeometry, guidedSnapRegion } from '../src/lib/panelGeometry.ts';

const upright = [[100, 200], [900, 200], [900, 800], [100, 800]];

test('normalized corners preserve the original scan resolution and crop margins', () => {
  assert.deepEqual(panelGeometry(upright, 4000, 2000), {rotation: 0, x: 400, y: 400, width: 3200, height: 1200});
});

test('reader-ordered corners recover all four orientations on a non-square scan', () => {
  for (let i = 0; i < 4; i++) {
    const corners = [...upright.slice(i), ...upright.slice(0, i)];
    const crop = panelGeometry(corners, 4000, 2000);
    assert.equal((crop.rotation + 360) % 360, (360 - i * 90) % 360);
    assert.deepEqual([crop.width, crop.height], i % 2 ? [1200, 3200] : [3200, 1200]);
  }
});

test('straightens an oblique physical edge and respects the rotated canvas origin', () => {
  const points = [[350, 250], [750, 450], [650, 650], [250, 450]];
  const crop = panelGeometry(points, 2000, 2000);
  assert.ok(Math.abs(crop.rotation + 26.565) < .001);
  assert.ok(Math.abs(crop.width - 894.43) < 2);
  assert.ok(Math.abs(crop.height - 447.21) < 2);
});

test('rejects crossed corners, invalid numbers and coordinates outside the scan', () => {
  for (const bad of [null, [], [upright[0], upright[2], upright[1], upright[3]],
    [[-1, 0], ...upright.slice(1)], [[NaN, 3], ...upright.slice(1)]]) {
    assert.equal(panelGeometry(bad, 4000, 2000), null);
  }
});

test('guided snap maps a crease detail back to the scan and keeps locked dimensions', () => {
  const full = { x: 0, y: 0, width: 1000, height: 600 };
  const detail = { x: 400, y: 50, width: 500, height: 500 };
  const region = { id: 'front', x: 500, y: 100, width: 300, height: 400 };
  const fit = data => guidedSnapRegion(data, region, detail, full, 300, null);
  assert.deepEqual(fit({ bounds: [210, 100, 790, 920], uncertain: false }), { ...region, height: 410 });
  for (const bounds of [[500, 500, 510, 510], [200, 100, 950, 920], [100, -1, 900, 950]]) {
    assert.equal(fit({ bounds, uncertain: false }), null);
  }
  assert.equal(fit({ bounds: [210, 100, 790, 920], uncertain: true }), null);
});
