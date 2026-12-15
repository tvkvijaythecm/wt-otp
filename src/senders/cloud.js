/**
 * Sends through Meta's official WhatsApp Cloud API with an approved "Authentication" template.
 * Template body: "{{1}} is your verification code." with a "Copy code" button.
 */
export function createCloudSender({ phoneNumberId, accessToken, templateName, templateLang, apiVersion, fetchImpl = fetch }) {
  const url = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;

  return {
    name: 'cloud',
    async ready() {},
    async send(phone, code) {
      const body = {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: phone,
        type: 'template',
        template: {
          name: templateName,
          language: { code: templateLang },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: code }] },
            { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
          ],
        },
      };
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const err = new Error(`WhatsApp Cloud API error ${res.status}: ${data?.error?.message ?? 'unknown'}`);
        // 131026 = message undeliverable (e.g. number not on WhatsApp)
        if (data?.error?.code === 131026) err.code = 'NOT_ON_WHATSAPP';
        throw err;
      }
    },
    async close() {},
  };
}
