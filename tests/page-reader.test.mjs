import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeFrameFields } from '../src/features/page-reader/index.js';

const field = (n, extra = {}) => ({
  title: `Field ${n}`,
  selector: `#f${n}`,
  name: `f${n}`,
  id: `f${n}`,
  type: 'text',
  ...extra,
});

test('merges frames and stamps frameId', () => {
  const merged = mergeFrameFields([
    { frameId: 0, frameUrl: 'https://a', fields: [field(1)] },
    { frameId: 3, frameUrl: 'https://b', fields: [field(2)] },
  ]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged.map((f) => f.frameId), [0, 3]);
});

test('drops duplicate fields within a frame', () => {
  const merged = mergeFrameFields([
    { frameId: 0, frameUrl: 'https://a', fields: [field(1), field(1)] },
  ]);
  assert.equal(merged.length, 1);
});

test('caps fields so a giant form cannot flood the backend', () => {
  const fields = Array.from({ length: 250 }, (_v, i) => field(i));
  const merged = mergeFrameFields([{ frameId: 0, frameUrl: 'https://a', fields }]);
  assert.equal(merged.length, 200);
});

test('keeps the same field from different frames (frameUrl differs)', () => {
  const merged = mergeFrameFields([
    { frameId: 0, frameUrl: 'https://a', fields: [field(1)] },
    { frameId: 1, frameUrl: 'https://b', fields: [field(1)] },
  ]);
  assert.equal(merged.length, 2);
});
