import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, hasChanges } from '../web/app/diff.js';

test('diffLines erkennt geänderte, neue und entfernte Zeilen', () => {
  const d = diffLines('a\nb\nc\n', 'a\nB\nc\nd');
  assert.deepEqual(d.map((x) => x.type + ':' + x.text), ['same:a', 'del:b', 'add:B', 'same:c', 'add:d']);
  assert.equal(hasChanges(diffLines('x\r\ny', 'x\ny  ')), false);
});
