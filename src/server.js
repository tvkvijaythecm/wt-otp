import express from 'express';
import { pathToFileURL } from 'node:url';
import { config, assertConfig } from './config.js';
import { normalizePhone, maskPhone } from './phone.js';
import { OtpStore } from './otpStore.js';
import { createSender } from './senders/index.js';
import { createIsRegistered } from './users.js';

function fail(res, status, code, message, extra = {}) {
  return res.status(status).json({ error: { code, message, ...extra } });
}

/** Counts requests per key in a sliding one-hour window. */
function createHourlyLimiter(max) {
  const hits = new Map();
  const timer = setInterval(() => {
    const cutoff = Date.now() - 3_600_000;
    for (const [k, list] of hits) {
      const recent = list.filter((t) => t > cutoff);
      if (recent.length) hits.set(k, recent);
      else hits.delete(k);
    }
  }, 60_000);
  timer.unref();
  return {
    hit(key) {
      const now = Date.now();
      const recent = (hits.get(key) || []).filter((t) => now - t < 3_600_000);
      if (recent.length >= max) {
        return { ok: false, retryAfterSeconds: Math.ceil((recent[0] + 3_600_000 - now) / 1000) };
      }
      recent.push(now);
      hits.set(key, recent);
      return { ok: true };
    },
    close: () => clearInterval(timer),
  };
}

export function createApp({ store, sender, isRegistered, cfg = config, logger = console }) {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', process.env.TRUST_PROXY);
  app.use(express.json({ limit: '10kb' }));

  const ipLimiter = createHourlyLimiter(cfg.ipMaxSendsPerHour);
  app.locals.close = () => ipLimiter.close();

  // Same answer whether or not the number is registered, so the endpoint can't be used to find users.
  const sentMessage = 'If this number is registered, a verification code has been sent on WhatsApp.';

  app.get('/health', (_req, res) => res.json({ ok: true, sender: sender.name }));

  app.post('/otp/send', async (req, res) => {
    const phone = normalizePhone(req.body?.phone, cfg.defaultCountryCode);
    if (!phone) return fail(res, 400, 'INVALID_PHONE', 'Enter a valid phone number, e.g. 0123456789 or +60123456789.');

    const ipCheck = ipLimiter.hit(req.ip);
    if (!ipCheck.ok) {
      res.set('Retry-After', String(ipCheck.retryAfterSeconds));
      return fail(res, 429, 'RATE_LIMITED', 'Too many requests. Try again later.', { retryAfterSeconds: ipCheck.retryAfterSeconds });
    }

    const limit = store.canSend(phone);
    if (!limit.ok) {
      res.set('Retry-After', String(limit.retryAfterSeconds));
      const message = limit.reason === 'cooldown'
        ? `Please wait ${limit.retryAfterSeconds} seconds before asking for a new code.`
        : 'Too many codes requested for this number. Try again later.';
      return fail(res, 429, limit.reason === 'cooldown' ? 'RESEND_COOLDOWN' : 'RATE_LIMITED', message, { retryAfterSeconds: limit.retryAfterSeconds });
    }

    let registered;
    try {
      registered = await isRegistered(phone);
    } catch (err) {
      logger.error('[otp/send] user lookup failed', err);
      return fail(res, 503, 'SERVICE_UNAVAILABLE', 'Something went wrong on our side. Please try again in a moment.');
    }
    const body = { message: sentMessage, expiresInSeconds: cfg.otp.ttlSeconds, resendInSeconds: cfg.otp.resendCooldownSeconds };
    if (!registered) {
      logger.info(`[otp/send] ${maskPhone(phone)} is not registered; nothing sent`);
      return res.json(body);
    }

    const { code, expiresInSeconds } = store.issue(phone);
    try {
      await sender.send(phone, code, expiresInSeconds);
    } catch (err) {
      store.revoke(phone);
      if (err.code === 'NOT_ON_WHATSAPP') {
        return fail(res, 422, 'NOT_ON_WHATSAPP', 'This number does not use WhatsApp. Try another sign-in method.');
      }
      logger.error(`[otp/send] sending to ${maskPhone(phone)} failed:`, err.message);
      return fail(res, 502, 'SEND_FAILED', 'We could not send the code right now. Please try again in a moment.');
    }
    logger.info(`[otp/send] code sent to ${maskPhone(phone)} via ${sender.name}`);
    return res.json(body);
  });

  app.post('/otp/verify', (req, res) => {
    const phone = normalizePhone(req.body?.phone, cfg.defaultCountryCode);
    if (!phone) return fail(res, 400, 'INVALID_PHONE', 'Enter a valid phone number, e.g. 0123456789 or +60123456789.');
    const code = typeof req.body?.code === 'string' || typeof req.body?.code === 'number' ? String(req.body.code).trim() : '';
    if (!new RegExp(`^\\d{${cfg.otp.length}}$`).test(code)) {
      return fail(res, 400, 'INVALID_CODE_FORMAT', `The code is ${cfg.otp.length} digits.`);
    }

    const result = store.verify(phone, code);
    if (result.ok) {
      // TODO: create the user's login session or token here.
      return res.json({ verified: true, phone });
    }
    switch (result.reason) {
      case 'invalid':
        return fail(res, 401, 'INVALID_CODE', `That code is not correct. ${result.attemptsLeft} tries left.`, { attemptsLeft: result.attemptsLeft });
      case 'too_many_attempts':
        return fail(res, 429, 'TOO_MANY_ATTEMPTS', 'Too many wrong tries. Ask for a new code.');
      case 'expired':
        return fail(res, 410, 'CODE_EXPIRED', 'This code has expired. Ask for a new code.');
      default:
        return fail(res, 400, 'NO_ACTIVE_CODE', 'No active code for this number. Ask for a new code.');
    }
  });

  app.use((_req, res) => fail(res, 404, 'NOT_FOUND', 'Not found.'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return fail(res, 400, 'INVALID_JSON', 'The request body must be valid JSON.');
    if (err.type === 'entity.too.large') return fail(res, 413, 'BODY_TOO_LARGE', 'The request body is too large.');
    logger.error('[server] unexpected error', err);
    return fail(res, 500, 'INTERNAL_ERROR', 'Something went wrong on our side.');
  });

  return app;
}

async function main() {
  assertConfig();
  const store = new OtpStore(config.otp.secret ? config.otp : { ...config.otp, secret: 'console-mode-dev-secret' });
  const sender = createSender(config);
  await sender.ready();
  const app = createApp({ store, sender, isRegistered: createIsRegistered() });
  const server = app.listen(config.port, () => {
    console.log(`OTP server on http://localhost:${config.port} (sender: ${sender.name})`);
  });
  const shutdown = async () => {
    server.close();
    store.close();
    app.locals.close();
    await sender.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
