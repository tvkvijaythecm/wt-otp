/**
 * Sends from your own WhatsApp number through WhatsApp Web (unofficial).
 * First run prints a QR code: WhatsApp > Linked devices > Link a device.
 * Risk: WhatsApp can ban numbers that message people who never messaged them.
 */
import fs from 'node:fs';

export function createBaileysSender({ appName, authDir, logger = console }) {
  let sock = null;
  let isOpen = false;
  let waiters = [];
  let closed = false;
  let reconnectDelay = 2000;

  async function connect() {
    const baileys = await import('baileys');
    const makeWASocket = baileys.default ?? baileys.makeWASocket;
    const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = baileys;
    const { default: pino } = await import('pino');
    const { default: qrcode } = await import('qrcode-terminal');

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch {
      version = undefined; // fall back to the library's built-in version
    }

    sock = makeWASocket({
      auth: state,
      version,
      logger: pino({ level: 'warn' }),
      markOnlineOnConnect: false,
      syncFullHistory: false,
    });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        logger.log('\nScan this QR code with WhatsApp > Linked devices > Link a device:\n');
        qrcode.generate(qr, { small: true });
      }
      if (connection === 'open') {
        isOpen = true;
        reconnectDelay = 2000;
        logger.log('[baileys] connected to WhatsApp');
        waiters.forEach((w) => w.resolve());
        waiters = [];
      }
      if (connection === 'close') {
        isOpen = false;
        const status = lastDisconnect?.error?.output?.statusCode;
        if (status === DisconnectReason.loggedOut) {
          logger.error(`[baileys] logged out. Delete the "${authDir}" folder and restart to scan a new QR code.`);
          fs.rmSync(authDir, { recursive: true, force: true });
          waiters.forEach((w) => w.reject(new Error('WhatsApp session logged out')));
          waiters = [];
          return;
        }
        if (closed) return;
        logger.warn(`[baileys] connection closed (${status ?? 'unknown'}), reconnecting in ${reconnectDelay / 1000}s`);
        setTimeout(() => connect().catch((e) => logger.error('[baileys] reconnect failed', e)), reconnectDelay);
        reconnectDelay = Math.min(reconnectDelay * 2, 60_000);
      }
    });
  }

  function waitOpen(timeoutMs = 15_000) {
    if (isOpen) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const w = { resolve, reject };
      waiters.push(w);
      setTimeout(() => {
        waiters = waiters.filter((x) => x !== w);
        reject(new Error('WhatsApp is not connected'));
      }, timeoutMs).unref();
    });
  }

  return {
    name: 'baileys',
    async ready() {
      await connect();
    },
    async send(phone, code, expiresInSeconds) {
      await waitOpen();
      const jid = `${phone}@s.whatsapp.net`;
      const [result] = (await sock.onWhatsApp(jid)) ?? [];
      if (!result?.exists) {
        const err = new Error('This number is not on WhatsApp');
        err.code = 'NOT_ON_WHATSAPP';
        throw err;
      }
      const minutes = Math.round(expiresInSeconds / 60);
      const text = `*${code}* is your ${appName} verification code. It expires in ${minutes} minutes.\n\nDo not share this code with anyone.`;
      await sock.sendMessage(result.jid || jid, { text });
    },
    async close() {
      closed = true;
      sock?.end?.(undefined);
    },
  };
}
