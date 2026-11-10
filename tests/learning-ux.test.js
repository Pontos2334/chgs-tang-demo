import test from 'node:test';
import assert from 'node:assert/strict';
import { findPlaceNoteForRecord } from '../src/learning.js';

test('city learning cards do not attach to unrelated places sharing a historical name', () => {
  assert.equal(findPlaceNoteForRecord({ name: '长安县', modern_name: '今山西太原市柴村' }), null);
  assert.equal(findPlaceNoteForRecord({ name: '长安县', modern_name: '今陕西西安市西北' })?.key, 'changan');
  assert.equal(findPlaceNoteForRecord({ name: '幽州', modern_name: '今北京市' })?.key, 'beijing');
  assert.equal(findPlaceNoteForRecord({ name: '长安县' }), null);
  assert.equal(findPlaceNoteForRecord({ name: '长安县', modern_name: '西安', _id: 1 }), null);
});
