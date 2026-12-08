import assert from 'node:assert/strict';
import test from 'node:test';
import { findStraddledFold, fitPanelAxis, spreadBoundaries, spreadFaceBoundaries } from '../src/lib/panelEdges.ts';

test('a visible fold translates both edges of a locked panel after a lateral offset', () => {
  const width = 400, height = 150;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) data.fill(0, (y * width + 250) * 4, (y + 1) * width * 4);
  for (const offset of [-22, 22]) {
    const fit = fitPanelAxis({ width, height, data }, false, 5, 145, 150 + offset, 250 + offset, 100, 36);
    assert.ok(Math.abs(fit.low - 150) <= 2);
    assert.equal(fit.high - fit.low, 100);
  }
  data.fill(255);
  assert.equal(fitPanelAxis({ width, height, data }, false, 5, 145, 172, 272, 100, 36).found, 0);
});

test('a fold through the middle offers either side only when both locked crops fit', () => {
  const width = 400, height = 100;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) data.fill(0, (y * width + 200) * 4, (y + 1) * width * 4);
  const pixels = { width, height, data };
  assert.ok(Math.abs(findStraddledFold(pixels, 0, 99, 150, 250, 100) - 200) <= 2);
  assert.equal(findStraddledFold(pixels, 0, 99, 100, 200, 100), null);
  assert.equal(findStraddledFold(pixels, 0, 99, 95, 305, 210), null);
});

test('a faint crease in white paper wins over a nearer colored illustration border', () => {
  const width = 400, height = 240;
  const data = new Uint8ClampedArray(width * height * 4).fill(240);
  for (let y = 0; y < height; y++) {
    const fold = 125 + Math.round(2 * y / height);
    for (let x = fold; x <= fold + 1; x++) data.fill(234, (y * width + x) * 4, (y * width + x) * 4 + 3);
    for (let x = 139; x < 290; x++) data.set([230, 150, 145], (y * width + x) * 4);
  }
  for (const span of [null, 180]) {
    const box = fitPanelAxis({width, height, data}, false, 5, 235, 139, 319, span, 28);
    assert.ok(Math.abs(box.low - 126) <= 2);
    if (span) assert.equal(box.high - box.low, span);
  }
});

test('a highlighted horizontal fold on tinted stock beats a nearby printed step', () => {
  const width = 240, height = 160, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const color = y === 55 ? [170, 195, 125] : y >= 65 ? [100, 140, 100] : [165, 190, 120];
      data.set(color, (y * width + x) * 4);
    }
  }
  const fit = fitPanelAxis({ width, height, data }, true, 2, 238, 65, 145, null, 16);
  assert.equal(fit.low, 55);
});

test('batch crop boundaries follow a faint off-center fold and ignore a black printed frame', () => {
  const width = 300, height = 200;
  const data = new Uint8ClampedArray(width * height * 4).fill(230);
  const line = (x, color) => {
    for (let y = 0; y < height; y++) data.fill(color, (y * width + x) * 4, (y * width + x) * 4 + 3);
  };
  line(143, 0);
  assert.deepEqual(spreadBoundaries({ width, height, data }, 2), [0, .5, 1]);
  line(162, 222);
  assert.deepEqual(spreadBoundaries({ width, height, data }, 2), [0, 162 / width, 1]);
});

test('a clipped spread anchors the assigned run at the visible edge and ignores a printed gutter', () => {
  const width = 400, height = 180, data = new Uint8ClampedArray(width * height * 4).fill(225);
  const line = (x, level) => {
    for (let y = 0; y < height; y++) data.fill(level, 4*(y*width+x), 4*(y*width+x)+3);
  };
  // The leftmost 100 pixels belong to a partially visible fourth face.
  // The third physical face is narrower than the other two.
  for (const x of [101, 205, 305]) line(x, 218);
  for (const x of [92, 195, 297]) line(x, 245);
  const pixels = { width, height, data };
  const expected = [104, 101, 95];
  assert.deepEqual(spreadFaceBoundaries(pixels, expected, 'left').map(v => Math.round(v*width)), [101,205,305,400]);
  assert.deepEqual(spreadFaceBoundaries(pixels, [205,210], 'right'), []);
});

test('a single face folded over another face uses its exposed paper edge', () => {
  const width = 400, height = 160, data = new Uint8ClampedArray(width * height * 4).fill(235);
  for (let y=0; y<height; y++) {
    data.fill(200, y*width*4, (y*width+155)*4);
    // Thin cream illustration border further onto the neighboring panel.
    data.fill(241, (y*width+130)*4, (y*width+132)*4);
  }
  const [start, end] = spreadFaceBoundaries({width,height,data}, [260], 'left');
  assert.ok(Math.abs(start*width-155) <= 2);
  assert.equal(end, 1);
});

test('shared widths locate a cut at the clipped right edge and scale complete sheets to their actual paper', () => {
  const width=400, height=160, data=new Uint8ClampedArray(width*height*4).fill(235);
  assert.deepEqual(spreadFaceBoundaries({width,height,data},[270],'right'), [0,.675]);
  assert.deepEqual(spreadFaceBoundaries({width,height,data},[110,220,110],null), [0,.25,.75,1]);
  assert.deepEqual(spreadFaceBoundaries({width,height,data},[NaN,1],null), []);
});

test('complete unequal panels still follow their folds outside a peer-width search window', () => {
  const width = 400, height = 200;
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(230) };
  for (const fold of [83, 185, 298]) for (let y=0; y<height; y++) {
    const offset = (y*width+fold)*4;
    pixels.data.fill(220, offset, offset+3);
  }
  assert.deepEqual(spreadFaceBoundaries(pixels,[100,100,100,100],null).map(v => Math.round(v*width)), [0,83,185,298,400]);
});

test('a deskewed tucked panel can lean against the edge of a partial scan with printed halftone noise', () => {
  const width = 800, height = 1400, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const edge = 270 + Math.round(14 * (y / (height - 1) - .5));
    for (let x = 0; x < width; x++) {
      const shade = (x < edge ? 196 : 237) + ((x+y) % 2 ? -12 : 12);
      const offset = (y * width + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = shade;
    }
  }
  const edges = spreadFaceBoundaries({width,height,data}, [570], 'left');
  assert.ok(Math.abs(edges[0]*width - 270) <= 4);
  assert.equal(edges[1], 1);
});
