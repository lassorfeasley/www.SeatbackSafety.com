import assert from 'node:assert/strict';
import test from 'node:test';
import { levelOuterCrop, paperCorners, paperTilt, rotateCrop, scanPaperStrip } from '../src/lib/scanAlignment.ts';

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

test('an outer panel follows its own leaning paper edge and preserves locked dimensions', t => {
  const width = 800, height = 640;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 20; y < height - 20; y++) {
    const left = Math.round(30 + y / 140);
    data.fill(255, 4 * (y * width + left), 4 * (y * width + width - 30));
  }
  globalThis.document = { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ data, width, height }),
  }) }) };
  t.after(() => { delete globalThis.document; });
  const image = { width, height };
  const region = { id: 'outer', x: 30, y: 20, width: 360, height: 600 };
  const left = levelOuterCrop(image, region, 0, 360, 600);
  assert.ok(Math.abs(left.rotation - Math.atan(1 / 140) * 180 / Math.PI) < .025);
  assert.equal(left.region.width, 360);
  assert.equal(left.region.height, 600);
  const inner = { ...region, x: 200 };
  assert.deepEqual(levelOuterCrop(image, inner, 0, null, null), { region: inner, rotation: 0 });
});

test('deskewed strips keep their exposed paper boundaries when the opposite end runs off the bed', t => {
  const width = 420, height = 340;
  let pixels;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => pixels,
  }) }) };
  t.after(() => { delete globalThis.document; });
  const cases = [
    { angle: 268.8, left: -40, right: 301, clipped: 'left', color: [230, 230, 215] },
    { angle: 91.3, left: 32, right: 400, clipped: 'right', color: [230, 230, 215] },
    // Navy cover against black glass: even the largest channel step is under 48.
    { angle: 0, left: 20, right: 398, clipped: null, color: [21, 27, 46] },
  ];
  for (const { angle, left, right, clipped, color } of cases) {
    const radians = angle * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
    const frameW = Math.abs(cos) * width + Math.abs(sin) * height;
    const frameH = Math.abs(cos) * height + Math.abs(sin) * width;
    const top = 25, bottom = Math.round(frameH) - 30;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const dx = x + .5 - width / 2, dy = y + .5 - height / 2;
      const u = dx * cos - dy * sin + frameW / 2, v = dx * sin + dy * cos + frameH / 2;
      const paper = u >= left && u < right && v >= top && v < bottom;
      const offset = (y * width + x) * 4;
      data.set(paper ? color : [10, 9, 10], offset);
      data[offset + 3] = 255;
    }
    pixels = { width, height, data };
    const strip = scanPaperStrip({ width, height }, angle);
    assert.ok(strip, `missing strip at ${angle}°`);
    assert.equal(strip.clipped, clipped);
    assert.ok(Math.abs(strip.y - top) <= 1 && Math.abs(strip.y + strip.height - bottom) <= 1);
    if (clipped !== 'left') assert.ok(Math.abs(strip.x - left) <= 1);
    if (clipped !== 'right') assert.ok(Math.abs(strip.x + strip.width - right) <= 1);
    if (clipped === 'left') assert.ok(strip.x >= 0 && strip.x < 6);
    if (clipped === 'right') assert.ok(frameW - strip.x - strip.width < 6);
  }
});
