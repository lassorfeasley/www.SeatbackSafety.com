import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { associatedScanFaces, facesInScanName, nameWithFaces, scanNeedsFaces, taggedScanForFace } from '../src/lib/scanFaces.ts';
import { sendScanFiles } from '../ops/scanner/localScanner.ts';

test('only an accepted scan batch returns files, with page order and bytes intact', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'seatback-scanner-test-'));
  const server = createServer((_, res) => sendScanFiles(dir, res).catch(() => res.writeHead(500).end()));
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const url = 'http://127.0.0.1:' + server.address().port;
    await writeFile(path.join(dir, 'scan-0002.png'), 'second');
    await writeFile(path.join(dir, 'scan-0001.jpg'), 'first');
    assert.equal((await fetch(url)).status, 204);
    await writeFile(path.join(dir, 'complete'), '');
    const pages = (await (await fetch(url)).formData()).getAll('scan');
    assert.deepEqual(pages.map(p => [p.name, p.type]), [['scan-0001.jpg', 'image/jpeg'], ['scan-0002.png', 'image/png']]);
    assert.deepEqual(await Promise.all(pages.map(p => p.text())), ['first', 'second']);
    await writeFile(path.join(dir, 'faces.json'), JSON.stringify({'scan-0001.jpg':[3,2,1,-2,-1], 'scan-0002.png':[]}));
    const tagged = (await (await fetch(url)).formData()).getAll('scan');
    assert.equal(facesInScanName(tagged[0].name), 'Front 1-3; Back 1-2');
    assert.equal(tagged[1].name, 'scan-0002.png');
    assert.equal(await tagged[0].text(), 'first');
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('face diagram combines tagged scans and saved crops, including mirrored back faces', () => {
  assert.deepEqual(associatedScanFaces(['scan-0001.jpg', 'scan-0002 [Front 1,3-4; Back 1-2].png', null],
    [{ side: 'front', panel_index: 0 }, { side: 'back', panel_index: 2 }]), [1, -3, 3, 4, -1, -2]);
});

test('crop canvas uses side-specific tags and leaves unmatched faces empty', () => {
  const images = ['unmarked.png', 'scan-0001 [Back 2].png', 'scan-0002 [Front 1-3; Back 1].jpg']
    .map((label, i) => ({ label, id: String(i), imageUrl: 'blob:scan-' + i }));
  for (const panelIndex of [0,1,2]) assert.equal(taggedScanForFace(images, { panelIndex, side: 'front' }), '2');
  assert.equal(taggedScanForFace(images, { panelIndex: 1, side: 'back' }), '1');
  assert.equal(taggedScanForFace(images, { panelIndex: 2, side: 'back' }), null);
});

test('batch cropping starts for available faces and honors the chosen source', async () => {
  const { assignedFaceScans } = await import('../src/lib/scanFaces.ts');
  const images = ['scan-0001 [Front 1-2].jpg', 'scan-0002 [Back 1].jpg', 'separate.jpg']
    .map((label, i) => ({ label, id: String(i), imageUrl: 'blob:' + i }));
  const slots = [1, 2, -1, -2].map(n => ({ panelIndex: Math.abs(n) - 1, side: n > 0 ? 'front' : 'back', imageId: null }));
  assert.deepEqual(assignedFaceScans(images, slots).map(a => a.face), [1, 2, -1]);
  slots[3].imageId = '2';
  assert.deepEqual(assignedFaceScans(images, slots), [
    { face: 1, imageId: '0' }, { face: 2, imageId: '0' }, { face: -1, imageId: '1' }, { face: -2, imageId: '2' },
  ]);
  slots[1].imageId = '2';
  assert.equal(assignedFaceScans(images, slots)[1].imageId, '2');
  images[2].imageUrl = '';
  assert.deepEqual(assignedFaceScans(images, slots).map(a => a.face), [1, -1]);
});

test('a later tagged scan fills its slots and preserves manual choices and cleared crops', async () => {
  const { placeTaggedScans } = await import('../src/lib/scanFaces.ts');
  const image = { id: 'scan', label: 'scan-0002 [Back 1-3].jpg', imageUrl: 'blob:scan' };
  const slots = [0, 1, 2].map(panelIndex => ({ panelIndex, side: 'back', imageId: null }));
  slots[1].imageId = 'manual';
  slots[2].dirty = true;
  const placed = placeTaggedScans([image], slots);
  assert.deepEqual(placed.map(s => s.imageId), ['scan', 'manual', null]);
  assert.equal(placed[1], slots[1]);
  assert.equal(placed[2], slots[2]);
});

test('each source needs its own face assignment and saved manual crops count', () => {
  const name = nameWithFaces('USAir.1985.jpeg', [1, 2, -3]);
  assert.equal(name, 'USAir.1985 [Front 1-2; Back 3].jpeg');
  assert.equal(scanNeedsFaces({ original_filename: name }, 3), false);
  assert.equal(scanNeedsFaces({ original_filename: 'untagged.png' }, 3), true);
  assert.equal(scanNeedsFaces({ original_filename: null, hasSavedCrop: true }, 3), false);
  assert.equal(scanNeedsFaces({ original_filename: 'source [Back 8].png' }, 3), true);
  assert.equal(nameWithFaces('source [Back 8].png', [-1]), 'source [Back 1].png');
  assert.throws(() => nameWithFaces('source.png', []));
});
