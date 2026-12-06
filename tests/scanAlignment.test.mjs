import assert from 'node:assert/strict';
import test from 'node:test';
import { paperCorners, paperTilt, rotateCrop } from '../src/lib/scanAlignment.ts';

test('a quarter turn keeps the selection around the same part of the card', () => {
  const image = { width: 300, height: 400 };
  const region = { id: 'front', x: 10, y: 40, width: 60, height: 100 };
  const rotated = rotateCrop(region, image, 0, 90, null, null);
  assert.deepEqual(rotated, { id: 'front', x: 260, y: 10, width: 100, height: 60 });
  assert.deepEqual(rotateCrop(rotated, image, 90, 0, null, null), region);
  const locked = rotateCrop(region, image, 0, 90, 60, 100);
  assert.equal(locked.width, 60);
  assert.equal(locked.height, 100);
});

test('paper edges give a signed tilt and a blank scanner bed has no result', () => {
  const width = 400, height = 300;
  const data = new Uint8ClampedArray(width * height * 4);
  assert.equal(paperCorners({ width, height, data }), null);
  assert.equal(paperTilt({ width, height, data }), null);
  for (const degrees of [-3, 2]) {
    data.fill(0);
    const angle = degrees * Math.PI / 180;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const dx = x - width / 2, dy = y - height / 2;
      if (Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) < 140 &&
          Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) < 100) {
        const i = (y * width + x) * 4;
        data.fill(255, i, i + 4);
      }
    }
    const corners = paperCorners({ width, height, data });
    assert.ok(corners);
    for (const [i, [dx, dy]] of [[-140,-100], [140,-100], [140,100], [-140,100]].entries()) {
      const x = width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle);
      const y = height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle);
      assert.ok(Math.abs(corners[i][0] * width / 1000 - x) < 2);
      assert.ok(Math.abs(corners[i][1] * height / 1000 - y) < 2);
    }
    assert.ok(Math.abs(paperTilt({ width, height, data }) - degrees) < 0.12);
  }
});
