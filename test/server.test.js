import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { OtpStore } from '../src/otpStore.js';
import { config } from '../src/config.js';

const sent = [];
let failNext = null;
const sender = {
  name: 'fake',
  async send(phone, code) {
    if (failNext) { const e = failNext; failNext = null; throw e; }
    sent.push({ phone, code });
  },
};
const quiet = { info() {}, error() {}, warn() {}, log() {} };
const registered = new Set(['60123456789', '60111111111', '60122222222', '60133333333']);
let server, base, store, app;

before(async () => {
  store = new OtpStore({ ...config.otp, secret: 'y'.repeat(32) });
  app = createApp({ store, sender, isRegistered: async (p) => registered.has(p), logger: quiet });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); store.close(); app.locals.close(); });

const post = (path, body) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('send then verify', async () => {
  let res = await post('/otp/send', { phone: '012-345 6789' });
  assert.equal(res.status, 200);
  const { code, phone } = sent.at(-1);
  assert.equal(phone, '60123456789');

  res = await post('/otp/verify', { phone: '+60123456789', code: code === '000000' ? '111111' : '000000' });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.attemptsLeft, 4);

  res = await post('/otp/verify', { phone: '0123456789', code });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { verified: true, phone: '60123456789' });

  res = await post('/otp/verify', { phone: '0123456789', code });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'NO_ACTIVE_CODE');
});

test('second send within the cooldown is refused', async () => {
  assert.equal((await post('/otp/send', { phone: '0111111111' })).status, 200);
  const res = await post('/otp/send', { phone: '0111111111' });
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) > 0);
  assert.equal((await res.json()).error.code, 'RESEND_COOLDOWN');
});

test('unregistered numbers get the same answer but nothing is sent', async () => {
  const before = sent.length;
  const res = await post('/otp/send', { phone: '0199999999' });
  assert.equal(res.status, 200);
  assert.equal(sent.length, before);
});

test('a failed send returns 502 and can be retried at once', async () => {
  failNext = new Error('network down');
  assert.equal((await post('/otp/send', { phone: '0122222222' })).status, 502);
  assert.equal((await post('/otp/send', { phone: '0122222222' })).status, 200);
});

test('numbers not on WhatsApp get 422', async () => {
  failNext = Object.assign(new Error('nope'), { code: 'NOT_ON_WHATSAPP' });
  const res = await post('/otp/send', { phone: '0133333333' });
  assert.equal(res.status, 422);
});

test('bad input is rejected', async () => {
  assert.equal((await post('/otp/send', { phone: 'hello' })).status, 400);
  assert.equal((await post('/otp/send', '{bad json')).status, 400);
  assert.equal((await post('/otp/verify', { phone: '0123456789', code: '12ab56' })).status, 400);
  assert.equal((await post('/otp/verify', { phone: '0123456789', code: ['123456'] })).status, 400);
});
