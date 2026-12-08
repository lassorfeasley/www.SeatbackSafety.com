import test from 'node:test';
import assert from 'node:assert/strict';
import { overlapHalfTurn } from '../src/lib/spreadOrientation.ts';

function ink(x, y) {
  let n = Math.imul(Math.floor(x / 5) + 5, 828277) ^ Math.imul(Math.floor(y / 5) + 9, 1656667);
  n = Math.imul(n ^ (n >>> 11), 2654435761);
  return [32 + ((n >>> 16) & 191), 32 + ((n >>> 8) & 191), 32 + (n & 191)];
}

// Two windows on the same unfolded side at different scanner resolutions.
function strip(x0, columns, pattern, scale = 1, flipped = false, intensity = 1, yOffset = 0) {
  const width = columns * scale, height = 96 * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x0 + Math.floor((flipped ? width - x - 1 : x) / scale);
    const v = yOffset + Math.floor((flipped ? height - y - 1 : y) / scale);
    const rgb = pattern(u,v), i = 4 * (y * width + x);
    for (let c=0; c<3; c++) data[i+c] = rgb[c] * intensity;
    data[i+3] = 255;
  }
  return {width,height,data};
}

test('recognizes a narrow same-side overlap in either half-turn with a brightness and resolution change', () => {
  const peer = strip(35, 140, ink);
  for (const flipped of [false, true]) {
    const target = strip(0, 69, ink, 2, flipped, .88, 1);
    assert.equal(overlapHalfTurn(target, peer), flipped ? 180 : 0);
  }
});

test('requires a unique shared area of detailed printing across the height of the paper', () => {
  const uniform = () => [187, 143, 101];
  const barcode = x => ink(x, 20);
  const sparse = (x,y) => y >= 32 && y < 64 && x >= 40 && x < 60 ? ink(x,y) : uniform();
  const repeat = (x,y) => ink(x % 20, y);
  for (const pattern of [uniform, sparse, repeat, barcode]) {
    assert.equal(overlapHalfTurn(strip(0, 82, pattern), strip(35, 144, pattern)), null, pattern.name);
  }
  assert.equal(overlapHalfTurn(strip(0, 80, ink), strip(120, 100, ink)), null);
});

test('an identical rotationally symmetric picture cannot establish up', () => {
  const symmetric = (x,y) => {
    const i = (y * 96 + x);
    return i < 96 * 48 ? ink(x,y) : ink(95-x,95-y);
  };
  const sample = strip(0,96,symmetric);
  assert.equal(overlapHalfTurn(sample,sample), null);
});
