# wt-otp

A small Node.js server that sends one-time passwords (OTP) to registered phone numbers over WhatsApp.

You can send codes in two ways:

| `SENDER` | How it sends | Good for | Risk |
|---|---|---|---|
| `baileys` | From **your own WhatsApp number**, linked by scanning a QR code (like WhatsApp Web) | Testing, small internal apps | Unofficial. WhatsApp may **ban the number**, especially for messages to people who never messaged it. Use a spare number. |
| `cloud` | Through **Meta's official WhatsApp Cloud API** | Real users | Needs a Meta business account and a number that is not on the normal WhatsApp app. Meta charges per authentication message. |
| `console` | Prints the code in the terminal | Local development | Don't use in production. |

## Quick start

```bash
npm install
cp .env.example .env
npm start            # SENDER=console by default: codes print in the terminal
```

Then:

```bash
curl -X POST localhost:3000/otp/send   -H 'Content-Type: application/json' -d '{"phone":"0123456789"}'
curl -X POST localhost:3000/otp/verify -H 'Content-Type: application/json' -d '{"phone":"0123456789","code":"123456"}'
```

## Send from your own WhatsApp number (`baileys`)

1. In `.env` set `SENDER=baileys` and a long random `OTP_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. `npm start`
3. A QR code shows in the terminal. On the phone: **WhatsApp → Linked devices → Link a device**, and scan it.
4. The login is saved in `baileys_auth/`, so you only scan once. Keep that folder private: anyone with it can send as your number. To log out, unlink the device in WhatsApp and delete the folder.

## Send through Meta's Cloud API (`cloud`)

1. Create an app at [developers.facebook.com](https://developers.facebook.com/) and add the **WhatsApp** product.
2. Add and verify a phone number. Copy its **Phone number ID**.
3. Create a **System User** access token with `whatsapp_business_messaging` permission (the temporary token expires in 24 hours).
4. In WhatsApp Manager, create a message template with category **Authentication** and a **Copy code** button. Wait for approval.
5. In `.env`:
   ```
   SENDER=cloud
   OTP_SECRET=<long random string>
   WA_PHONE_NUMBER_ID=<phone number id>
   WA_ACCESS_TOKEN=<token>
   WA_TEMPLATE_NAME=<template name>
   WA_TEMPLATE_LANG=en
   ```

## API

All errors look like `{ "error": { "code": "...", "message": "..." } }`.

### `POST /otp/send`

Body: `{ "phone": "0123456789" }`. Accepts local (`0…`, gets `DEFAULT_COUNTRY_CODE`), `+60…`, `0060…` or `60…`.

| Status | `error.code` | When |
|---|---|---|
| 200 | — | Sent, or the number isn't registered (same answer, so nobody can check who has an account) |
| 400 | `INVALID_PHONE`, `INVALID_JSON` | Bad input |
| 422 | `NOT_ON_WHATSAPP` | Registered, but the number has no WhatsApp |
| 429 | `RESEND_COOLDOWN`, `RATE_LIMITED` | Too soon or too many. `Retry-After` header says how long to wait |
| 502 | `SEND_FAILED` | WhatsApp didn't accept the message. Safe to retry at once |
| 503 | `SERVICE_UNAVAILABLE` | User lookup failed |

### `POST /otp/verify`

Body: `{ "phone": "0123456789", "code": "123456" }`

| Status | `error.code` | When |
|---|---|---|
| 200 | — | `{ "verified": true, "phone": "60123456789" }` |
| 400 | `INVALID_CODE_FORMAT`, `NO_ACTIVE_CODE` | Not 6 digits, or no code was sent / it was already used |
| 401 | `INVALID_CODE` | Wrong code; `attemptsLeft` says how many tries remain |
| 410 | `CODE_EXPIRED` | Older than 5 minutes |
| 429 | `TOO_MANY_ATTEMPTS` | 5 wrong tries; ask for a new code |

### `GET /health`

`{ "ok": true, "sender": "baileys" }`

## Rules (change in `.env`)

- 6-digit codes, valid 5 minutes, usable once
- Codes are stored as HMAC-SHA256 hashes, never in plain text
- Wait 60 seconds between codes for one number; at most 5 per number per hour; at most 20 send requests per IP per hour
- 5 wrong tries and the code is cancelled
- Behind a reverse proxy, set `TRUST_PROXY=1` so the per-IP limit sees real client addresses

## Before going live

- **Connect `src/users.js` to your users table.** For now, only numbers in `REGISTERED_NUMBERS` count as registered, or every number if it is empty.
- **Create a login session** where `/otp/verify` succeeds (see the `TODO` in `src/server.js`).
- **Codes live in memory**: a restart loses them and they aren't shared between servers. Move `src/otpStore.js` to Redis for production.
- Run behind HTTPS.

## Tests

```bash
npm test
```
