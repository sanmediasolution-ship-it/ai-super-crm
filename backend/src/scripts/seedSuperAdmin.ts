import { config } from '../config.js';
import { sys, closePools } from '../db.js';
import { hashPassword } from '../utils/crypto.js';

// Super admins are never created through the public API. Run once from the server shell.
const email = config.SEED_SUPERADMIN_EMAIL; const pw = config.SEED_SUPERADMIN_PASSWORD;
if (!email || !pw) { console.error('Set SEED_SUPERADMIN_EMAIL and SEED_SUPERADMIN_PASSWORD first.'); process.exit(1); }
if (pw.length < 12) { console.error('Super admin password must be at least 12 characters.'); process.exit(1); }
const hash = await hashPassword(pw);
await sys.query(
  `INSERT INTO super_admins (email, password_hash, name) VALUES ($1,$2,$3)
   ON CONFLICT ((lower(email))) DO UPDATE SET password_hash=EXCLUDED.password_hash, is_active=true, failed_login_count=0, locked_until=NULL`,
  [email.toLowerCase(), hash, config.SEED_SUPERADMIN_NAME]);
console.log(`Super admin ready: ${email}`);
await closePools();
