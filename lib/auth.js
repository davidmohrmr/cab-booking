const crypto = require('crypto');
const COOKIE = 'cab_driver';
const MAX_AGE = 12 * 3600; // seconds

function sign(secret, payload) { return crypto.createHmac('sha256', secret).update(payload).digest('hex'); }
function makeToken(secret) { const exp = Math.floor(Date.now() / 1000) + MAX_AGE; return `${exp}.${sign(secret, String(exp))}`; }
function validToken(secret, tok) {
  if (!tok) return false;
  const [exp, sig] = tok.split('.');
  if (!exp || !sig || +exp < Date.now() / 1000) return false;
  const a = Buffer.from(sig), b = Buffer.from(sign(secret, exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function parseCookies(h) {
  const o = {};
  (h || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return o;
}
function passwordOk(given, expected) {
  const a = crypto.createHash('sha256').update(String(given)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}
// Tiny in-memory rate limiter: `max` hits per `windowMs` per key.
function rateLimiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    arr.push(now); hits.set(key, arr);
    if (hits.size > 5000) hits.clear();
    return arr.length <= max;
  };
}
module.exports = { COOKIE, MAX_AGE, makeToken, validToken, parseCookies, passwordOk, rateLimiter };
