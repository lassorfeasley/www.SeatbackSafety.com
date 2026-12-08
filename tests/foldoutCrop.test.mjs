import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Supply measured paper boundaries and synthetic paper pixels. Face ordering,
// partial-strip segmentation, manual anchors and the joint solver all run here.
const foldout = new URL('../src/lib/foldoutCrop.ts', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL !== foldout || !specifier.startsWith('./')) return next(specifier, context);
    const stubs = {
      './scanAlignment': 'export const scanPaperTilt=()=>0, scanPaperStrip=image=>image.paper;',
      './autoStraighten': 'export const readAlongPaperAxis=()=>null;',
    };
    const url = stubs[specifier] ? 'data:text/javascript,' + encodeURIComponent(stubs[specifier])
      : new URL(specifier + '.ts', foldout).href;
    return { url, shortCircuit: true };
  },
});
const { cropFoldout, foldoutSources } = await import(foldout);
hooks.deregister();

test('a partial four-panel capture honors a confirmed fold and withholds every affected proposal if manual anchors conflict', async t => {
  const captures = [
    { id: 'front-spread', tag: 'Front 2-4', faces: [2,3,4], x: 20, width: 606, clipped: null },
    { id: 'front-single', tag: 'Front 1', faces: [1], x: 0, width: 300, clipped: 'left' },
    { id: 'back-spread', tag: 'Back 1-3', faces: [-3,-2,-1], x: 0, width: 650, clipped: 'left' },
    { id: 'back-single', tag: 'Back 4', faces: [-4], x: 17, width: 295, clipped: 'right' },
  ];
  class Scan {
    width = 800;
    height = 600;
    async decode() {}
    get paper() {
      const { x, width, clipped } = captures.find(s => s.id === this.src);
      return { x, y: 30, width, height: 500, clipped };
    }
  }
  class Canvas {
    getContext() {
      return {
        scale() {}, translate() {}, rotate() {}, drawImage() {},
        getImageData: () => ({ width: this.width, height: this.height, data: new Uint8ClampedArray(this.width * this.height * 4).fill(240) }),
      };
    }
    toDataURL() { return 'data:image/jpeg;base64,c3ludGhldGlj'; }
  }
  for (const [name, value] of Object.entries({ Image: Scan, document: { createElement: () => new Canvas() } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  const sources = foldoutSources(captures.map(s => ({
    id: s.id, label: `scan [${s.tag}].jpg`, imageUrl: s.id, rotation: 0, rotationSource: 'edited',
  })), captures.flatMap(s => s.faces.map(face => ({ face, imageId: s.id }))), false);
  const run = existing => cropFoldout(sources, new Map(), existing, [], new AbortController().signal);
  const front3 = { panelIndex: 2, side: 'front', imageId: 'front-spread', rotation: 0,
    cropRegion: Object.freeze({ id: 'confirmed', x: 226, y: 30, width: 195, height: 500 }) };
  const output = await run([front3]);
  assert.equal(output.length, 7);
  assert.ok(output.every(s => s.cropRegion && s.thumbnailUrl && s.foldoutLayout && s.suggestion));
  const placed = [front3, ...output];
  for (let i = 0; i < 4; i++) {
    const front = placed.find(s => s.side === 'front' && s.panelIndex === i).cropRegion;
    const back = placed.find(s => s.side === 'back' && s.panelIndex === i).cropRegion;
    assert.deepEqual([front.width, front.height], [back.width, back.height]);
  }
  const rect = (id, panel) => placed.find(s => s.imageId === id && s.panelIndex === panel-1).cropRegion;
  assert.equal(rect('front-spread',2).x + rect('front-spread',2).width, front3.cropRegion.x);
  assert.equal(rect('front-spread',4).x, front3.cropRegion.x + front3.cropRegion.width);
  assert.equal(rect('front-single',1).x + rect('front-single',1).width, 300);
  assert.ok(rect('front-single',1).x > 0);
  assert.equal(rect('back-single',4).x, 17);
  assert.ok(rect('back-spread',3).x < rect('back-spread',2).x);

  const back3 = { ...front3, side: 'back', imageId: 'back-spread',
    cropRegion: { ...rect('back-spread',3), width: front3.cropRegion.width + 2 } };
  const rejected = await run([front3, back3]);
  assert.equal(rejected.length, 6);
  assert.ok(rejected.every(s => s.panelIndex !== 2 && s.cropRegion === null && s.thumbnailUrl === null && s.foldoutLayout));
});
