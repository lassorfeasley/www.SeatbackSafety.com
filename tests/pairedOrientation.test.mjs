import assert from 'node:assert/strict';
import test from 'node:test';
import { oppositeScans, pairedRotation, sideReading } from '../src/lib/pairedOrientation.ts';

const side = (angle, aspect, source, edited = false) => sideReading({
  upright: source ? angle : null, directionSource: source, tilt: 0, creaseQuarter: null
}, angle, aspect, edited);

test('a text-free back matches a readable sideways front before splitting the spread', () => {
  const front = side(270, .73, 'text');
  assert.ok(Math.abs(pairedRotation(side(.3, .74), front, true) - 270.3) < .001);
  assert.equal(pairedRotation(front, side(.3,.74), false), null);
  assert.equal(pairedRotation(side(0, .73, 'vision'), front, true), 270);
});

test('retains independent directions and skips near-square, unlike, or edited sheets', () => {
  const front = side(0, 1.5, 'text');
  assert.equal(pairedRotation(side(180,1.49,'vision'), front, true), null);
  assert.equal(pairedRotation(side(0,1.01), side(90,1.01,'text'), true), null);
  assert.equal(pairedRotation(side(0,3), front,true), null);
  assert.equal(pairedRotation(side(90,1.5,'vision',true),front,true), null);
});

test('pairs opposite views of the same panels, excluding partial or duplicated views', () => {
  const front = {id:'f',label:'scan-0001 [Front 1-3].jpg'};
  const back = {id:'b',label:'scan-0002 [Back 1-3].jpg'};
  assert.deepEqual([...oppositeScans([back,front],[])], [['b','f'],['f','b']]);
  assert.equal(oppositeScans([front,{...back,label:'scan-0002 [Back 2-3].jpg'}],[]).size,0);
  assert.equal(oppositeScans([front,back,{...front,id:'other'}],[]).size,0);
});
