import assert from 'node:assert/strict';
import test from 'node:test';
import { needsPlacementCheck, placementMessage, readPlacementReview } from '../src/lib/placementVerdict.ts';

test('the review identifies the affected face and boundary', () => {
  const reviews = [{ face: 1, verdict: 'printed-line', edge: 'right' },
    { face: -1, verdict: 'clipped-border', edge: 'left' }, { face: 2, verdict: 'ok' }];
  assert.match(placementMessage(readPlacementReview(reviews, 1)), /printed line.*right edge/);
  assert.match(placementMessage(readPlacementReview(reviews, -1)), /printed card border.*left edge/);
  const draft = { cropRegion: {}, suggestion: 'draft' };
  assert.equal(needsPlacementCheck({ ...draft, placementReview: readPlacementReview(reviews, -1) }), true);
  assert.equal(needsPlacementCheck({ ...draft, placementReview: readPlacementReview(reviews, 2) }), false);
  assert.equal(needsPlacementCheck({ ...draft, suggestion: 'uncertain', placementReview: { verdict: 'ok' } }), true);
});

test('missing, duplicate, or invalid verdicts and older automatic drafts need inspection', () => {
  for (const response of [undefined, {}, [], [{ face: 1, verdict: true }],
    [{ face: 1, verdict: 'ok' }, { face: 1, verdict: 'unclear' }]]) {
    assert.deepEqual(readPlacementReview(response, 1), { verdict: 'unavailable' });
  }
  assert.equal(needsPlacementCheck({ cropRegion: {}, suggestion: 'draft' }), true);
  assert.equal(needsPlacementCheck({ cropRegion: {} }), false);
});
