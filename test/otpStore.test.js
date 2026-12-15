import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OtpStore } from '../src/otpStore.js';

function makeStore(opts = {}) {
  let t = 1_000_000;
  const store = new OtpStore({ secret: 'x'.repeat(32), now: () => t, ...opts });
  return { store, advance: (ms) => { t += ms; } };
}

test('a code verifies once and only once', (t) => {
  const { store } = makeStore();
  t.after(() => store.close());
  const { code } = store.issue('60123456789');
  assert.match(code, /^\d{6}$/);
  assert.deepEqual(store.verify('60123456789', code), { ok: true });
  assert.equal(store.verify('60123456789', code).reason, 'not_found');
});

test('codes are stored hashed, not in plain text', (t) => {
  const { store } = makeStore();
  t.after(() => store.close());
  const { code } = store.issue('60123456789');
  assert.ok(!JSON.stringify([...store.codes.values()]).includes(code));
});

test('expired codes fail', (t) => {
  const { store, advance } = makeStore({ ttlSeconds: 300 });
  t.after(() => store.close());
  const { code } = store.issue('60123456789');
  advance(300_001);
  assert.equal(store.verify('60123456789', code).reason, 'expired');
});

test('wrong tries are limited and then the code is gone', (t) => {
  const { store } = makeStore({ maxAttempts: 3 });
  t.after(() => store.close());
  const { code } = store.issue('60123456789');
  const wrong = code === '000000' ? '111111' : '000000';
  assert.deepEqual(store.verify('60123456789', wrong), { ok: false, reason: 'invalid', attemptsLeft: 2 });
  assert.deepEqual(store.verify('60123456789', wrong), { ok: false, reason: 'invalid', attemptsLeft: 1 });
  assert.equal(store.verify('60123456789', wrong).reason, 'too_many_attempts');
  assert.equal(store.verify('60123456789', code).reason, 'not_found');
});

test('resend cooldown and hourly limit', (t) => {
  const { store, advance } = makeStore({ resendCooldownSeconds: 60, maxSendsPerHour: 2 });
  t.after(() => store.close());
  store.issue('60123456789');
  assert.equal(store.canSend('60123456789').reason, 'cooldown');
  advance(60_000);
  assert.ok(store.canSend('60123456789').ok);
  store.issue('60123456789');
  advance(60_000);
  assert.equal(store.canSend('60123456789').reason, 'rate_limited');
  advance(3_600_000);
  assert.ok(store.canSend('60123456789').ok);
});

test('revoke undoes a send that failed', (t) => {
  const { store } = makeStore({ maxSendsPerHour: 1 });
  t.after(() => store.close());
  store.issue('60123456789');
  store.revoke('60123456789');
  assert.ok(store.canSend('60123456789').ok);
});
