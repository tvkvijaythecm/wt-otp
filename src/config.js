import 'dotenv/config';

function int(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`${name} must be a positive whole number, got "${raw}"`);
  }
  return n;
}

const secret = process.env.OTP_SECRET ?? '';

export const config = {
  port: int('PORT', 3000),
  sender: (process.env.SENDER || 'console').toLowerCase(),
  appName: process.env.APP_NAME || 'MyApp',
  otp: {
    secret,
    length: int('OTP_LENGTH', 6),
    ttlSeconds: int('OTP_TTL_SECONDS', 300),
    maxAttempts: int('OTP_MAX_ATTEMPTS', 5),
    resendCooldownSeconds: int('OTP_RESEND_COOLDOWN_SECONDS', 60),
    maxSendsPerHour: int('OTP_MAX_SENDS_PER_HOUR', 5),
  },
  ipMaxSendsPerHour: int('IP_MAX_SENDS_PER_HOUR', 20),
  defaultCountryCode: (process.env.DEFAULT_COUNTRY_CODE || '60').replace(/\D/g, ''),
  baileys: {
    authDir: process.env.BAILEYS_AUTH_DIR || 'baileys_auth',
  },
  cloud: {
    phoneNumberId: process.env.WA_PHONE_NUMBER_ID || '',
    accessToken: process.env.WA_ACCESS_TOKEN || '',
    templateName: process.env.WA_TEMPLATE_NAME || 'otp_code',
    templateLang: process.env.WA_TEMPLATE_LANG || 'en',
    apiVersion: process.env.WA_API_VERSION || 'v21.0',
  },
};

export function assertConfig(cfg = config) {
  const weak = !cfg.otp.secret || cfg.otp.secret.length < 32 || cfg.otp.secret.startsWith('change-me');
  if (weak && cfg.sender !== 'console') {
    throw new Error('OTP_SECRET must be set to a random string of at least 32 characters');
  }
  if (!['console', 'baileys', 'cloud'].includes(cfg.sender)) {
    throw new Error(`SENDER must be console, baileys or cloud, got "${cfg.sender}"`);
  }
  if (cfg.sender === 'cloud' && (!cfg.cloud.phoneNumberId || !cfg.cloud.accessToken)) {
    throw new Error('SENDER=cloud needs WA_PHONE_NUMBER_ID and WA_ACCESS_TOKEN');
  }
}
