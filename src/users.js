/**
 * Decides whether a phone number belongs to a registered user.
 *
 * REPLACE THIS with a lookup in your users table, for example:
 *   const row = await db.query('SELECT 1 FROM users WHERE phone = $1 LIMIT 1', [phone]);
 *   return row.rowCount > 0;
 *
 * Until then: if REGISTERED_NUMBERS is set (comma-separated, e.g. 60123456789,60198765432)
 * only those numbers count as registered; if it's empty, every number does.
 */
export function createIsRegistered(env = process.env) {
  const list = (env.REGISTERED_NUMBERS || '')
    .split(',')
    .map((s) => s.replace(/\D/g, ''))
    .filter(Boolean);
  if (list.length === 0) {
    console.warn('[users] REGISTERED_NUMBERS is empty: every number is treated as registered. Connect src/users.js to your users table.');
    return async () => true;
  }
  const set = new Set(list);
  return async (phone) => set.has(phone);
}
