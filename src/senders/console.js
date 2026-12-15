/** Test mode: prints the code in the terminal instead of sending it. Never use in production. */
export function createConsoleSender({ appName }) {
  return {
    name: 'console',
    async ready() {},
    async send(phone, code, expiresInSeconds) {
      console.log(`[console sender] ${appName} code for +${phone}: ${code} (valid ${Math.round(expiresInSeconds / 60)} min)`);
    },
    async close() {},
  };
}
