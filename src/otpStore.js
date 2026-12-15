import crypto from 'node:crypto';

/**
 * Keeps codes in memory, hashed. Fine for one server process; codes are lost on restart.
 * For several servers or restarts, put the same logic on Redis (SET with EX, INCR for counters).
 */
export class OtpStore {
  constructor({ secret, length = 6, ttlSeconds = 300, maxAttempts = 5, resendCooldownSeconds = 60, maxSendsPerHour = 5, now = () => Date.now() }) {
    if (!secret) throw new Error('OtpStore needs a secret');
    this.secret = secret;
    this.length = length;
    this.ttlMs = ttlSeconds * 1000;
    this.maxAttempts = maxAttempts;
    this.cooldownMs = resendCooldownSeconds * 1000;
    this.maxSendsPerHour = maxSendsPerHour;
    this.now = now;
    this.codes = new Map(); // phone -> { hash, expiresAt, attempts, sentAt }
    this.sends = new Map(); // phone -> [timestamps]
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  hash(phone, code) {
    return crypto.createHmac('sha256', this.secret).update(`${phone}:${code}`).digest();
  }

  generateCode() {
    const max = 10 ** this.length;
    return String(crypto.randomInt(0, max)).padStart(this.length, '0');
  }

  /**
   * Checks the send limits for a number. Returns { ok: true } or
   * { ok: false, reason: 'cooldown' | 'rate_limited', retryAfterSeconds }.
   */
  canSend(phone) {
    const t = this.now();
    const existing = this.codes.get(phone);
    if (existing && t - existing.sentAt < this.cooldownMs) {
      return { ok: false, reason: 'cooldown', retryAfterSeconds: Math.ceil((existing.sentAt + this.cooldownMs - t) / 1000) };
    }
    const recent = (this.sends.get(phone) || []).filter((s) => t - s < 3_600_000);
    if (recent.length >= this.maxSendsPerHour) {
      return { ok: false, reason: 'rate_limited', retryAfterSeconds: Math.ceil((recent[0] + 3_600_000 - t) / 1000) };
    }
    return { ok: true };
  }

  /** Creates a new code for the number (replacing any old one) and returns it in plain text. */
  issue(phone) {
    const t = this.now();
    const code = this.generateCode();
    this.codes.set(phone, { hash: this.hash(phone, code), expiresAt: t + this.ttlMs, attempts: 0, sentAt: t });
    const recent = (this.sends.get(phone) || []).filter((s) => t - s < 3_600_000);
    recent.push(t);
    this.sends.set(phone, recent);
    return { code, expiresInSeconds: Math.round(this.ttlMs / 1000) };
  }

  /** Removes a code that was issued but could not be delivered, so the user can retry at once. */
  revoke(phone) {
    this.codes.delete(phone);
    const recent = this.sends.get(phone);
    if (recent?.length) recent.pop();
  }

  /**
   * Returns { ok: true } once per code, or
   * { ok: false, reason: 'not_found' | 'expired' | 'too_many_attempts' | 'invalid', attemptsLeft? }.
   */
  verify(phone, code) {
    const entry = this.codes.get(phone);
    if (!entry) return { ok: false, reason: 'not_found' };
    if (this.now() > entry.expiresAt) {
      this.codes.delete(phone);
      return { ok: false, reason: 'expired' };
    }
    if (entry.attempts >= this.maxAttempts) {
      this.codes.delete(phone);
      return { ok: false, reason: 'too_many_attempts' };
    }
    entry.attempts += 1;
    const given = this.hash(phone, String(code));
    if (!crypto.timingSafeEqual(given, entry.hash)) {
      const attemptsLeft = this.maxAttempts - entry.attempts;
      if (attemptsLeft <= 0) this.codes.delete(phone);
      return { ok: false, reason: attemptsLeft <= 0 ? 'too_many_attempts' : 'invalid', attemptsLeft };
    }
    this.codes.delete(phone);
    return { ok: true };
  }

  sweep() {
    const t = this.now();
    for (const [phone, entry] of this.codes) if (t > entry.expiresAt) this.codes.delete(phone);
    for (const [phone, list] of this.sends) {
      const recent = list.filter((s) => t - s < 3_600_000);
      if (recent.length) this.sends.set(phone, recent);
      else this.sends.delete(phone);
    }
  }

  close() {
    clearInterval(this.sweeper);
  }
}
