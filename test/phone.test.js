import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhone, maskPhone } from '../src/phone.js';

test('local numbers get the default country code', () => {
  assert.equal(normalizePhone('012-345 6789', '60'), '60123456789');
});

test('international formats are kept', () => {
  assert.equal(normalizePhone('+60 12 345 6789'), '60123456789');
  assert.equal(normalizePhone('0060123456789'), '60123456789');
  assert.equal(normalizePhone('60123456789'), '60123456789');
});

test('bad input is rejected', () => {
  for (const bad of ['', 'abc', '12345', '+0123456789', '1'.repeat(20), null, undefined, {}, '6012<script>']) {
    assert.equal(normalizePhone(bad), null, String(bad));
  }
});

test('masking shows only the last 4 digits', () => {
  assert.equal(maskPhone('60123456789'), '*******6789');
});
