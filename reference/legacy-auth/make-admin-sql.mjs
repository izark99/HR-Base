// Usage: node scripts/make-admin-sql.mjs <username> <password>
// Prints SQL to create the first admin. Run it with:
//   npx wrangler d1 execute hr-dashboard-db --remote --command "<printed SQL>"
import { webcrypto as crypto } from 'node:crypto';
const [user, pw] = process.argv.slice(2);
if (!user || !pw || pw.length < 10) { console.error('Usage: node scripts/make-admin-sql.mjs <username> <password(>=10 chars)>'); process.exit(1); }
if (!/^[A-Za-z0-9._-]{3,40}$/.test(user)) { console.error('Invalid username'); process.exit(1); }
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
console.log(`INSERT INTO users (username, pw_hash, pw_salt, role, must_change, created_at) VALUES ('${user}', '${hex(bits)}', '${hex(salt)}', 'admin', 1, ${Date.now()});`);
