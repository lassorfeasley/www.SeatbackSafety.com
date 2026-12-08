import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Stub the browser-only OCR worker while exercising the actual cache and queue.
const queueUrl = new URL('../src/lib/scanOrientationQueue.ts', import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === queueUrl && specifier === './autoStraighten') {
      return { url: 'data:text/javascript,export const analyzeScan=(image)=>image.orientation()', shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { cachedOrientation, checkOrientation, fileOrientationId, startUploadOrientation } = await import(queueUrl);
hooks.deregister();

test('archive and upload lookups join the original scan job and discard saved thumbnail orientation', async t => {
  const values = new Map();
  const archive = 'approved-original';
  values.set('scan-orientation-v2-' + archive, JSON.stringify({
    upright: 90, creaseQuarter: 90, tilt: 0, dimensions: { width: 900, height: 1600 },
  }));
  let reads = 0;
  const recognized = { upright: 180, creaseQuarter: 0, tilt: null, directionSource: 'text' };
  class ScanImage {
    naturalWidth = 4280;
    naturalHeight = 6942;
    async decode() {}
    async orientation() { reads++; return recognized; }
  }
  for (const [name, value] of Object.entries({
    Image: ScanImage, HTMLImageElement: ScanImage,
    sessionStorage: { getItem: key => values.get(key), setItem: (key, val) => values.set(key, val) },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  const file = new File(['original'], 'scan.jpg', { type: 'image/jpeg' });
  assert.equal(cachedOrientation(archive), undefined);
  startUploadOrientation(archive, file);
  const [fromArchive, fromFile] = await Promise.all([
    checkOrientation(archive, 'signed-original-url'), checkOrientation(fileOrientationId(file), file),
  ]);
  assert.equal(reads, 1);
  assert.equal(fromArchive, fromFile);
  assert.deepEqual(fromArchive, { ...recognized, dimensions: { width: 4280, height: 6942 } });
  assert.deepEqual(JSON.parse(values.get('scan-orientation-v3-' + archive)), fromArchive);
  assert.equal(await checkOrientation(archive, 'another-signed-url'), fromArchive);
  assert.equal(reads, 1);
});
