// Lapisan keamanan API — dipakai bareng oleh api/index.js (Vercel) dan server.js (standalone).
// 4 lapis: CORS whitelist -> Origin/Referer check -> x-api-key -> rate limit per-IP.
const crypto = require('crypto');

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://titipkopibhg.vercel.app')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

// Fallback hardcoded supaya proteksi tetap aktif walau ENV API_KEY belum sempat di-set di
// Vercel (mis. belum ada akses dashboard). Kalau nanti ENV API_KEY di-set, itu yang menang.
// Ganti default ini kalau suatu saat mau rotate key tanpa bergantung ke Vercel env var.
const API_KEY = process.env.API_KEY || '9385963214f50e8c0fee07e005bf492d4c1f6e35ca13d1b45fd19248b34fb03c';

function corsMiddleware(req, res, next) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key');
  if (req.method === 'OPTIONS') return res.status(200).end();
  next();
}

// Origin/Referer hanya divalidasi kalau ada — browser JS lintas-domain WAJIB mengirim Origin
// saat cross-origin, jadi ini efektif memblokir tepat kasus "situs lain manggil API dari JS-nya".
// Request tanpa header sama sekali (curl/server-to-server) lolos dari cek ini — itu tugas x-api-key.
function refererOriginMiddleware(req, res, next) {
  const origin = req.headers.origin;
  const referer = req.headers.referer;

  if (origin) {
    if (!ALLOWED_ORIGINS.includes(origin)) {
      return res.status(403).json({ error: 'Forbidden: origin tidak diizinkan' });
    }
    return next();
  }

  if (referer) {
    let refOrigin = null;
    try { refOrigin = new URL(referer).origin; } catch (e) { /* referer bukan URL valid */ }
    if (!refOrigin || !ALLOWED_ORIGINS.includes(refOrigin)) {
      return res.status(403).json({ error: 'Forbidden: referer tidak diizinkan' });
    }
  }

  next();
}

function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function apiKeyMiddleware(req, res, next) {
  if (!API_KEY) {
    console.warn('⚠️ API_KEY belum di-set — endpoint ini TIDAK terlindungi x-api-key.');
    return next();
  }
  const key = req.headers['x-api-key'];
  if (!key || !timingSafeStringEqual(key, API_KEY)) {
    return res.status(401).json({ error: 'Unauthorized: x-api-key hilang atau salah' });
  }
  next();
}

function getClientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  if (xf) return xf.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

// Rate limiter per-IP. Pakai Redis (Upstash) kalau ada supaya kena limit yang sama
// walau serverless function-nya cold-start ulang; fallback ke Map in-memory kalau Redis
// tidak tersedia (limit-nya jadi per-instance saja, bukan global).
const memoryStore = new Map();

function createRateLimiter(redis, { windowSec = 60, max = 60, prefix = 'rl' } = {}) {
  return async function rateLimiter(req, res, next) {
    const ip = getClientIp(req);
    const key = `${prefix}:${ip}`;

    if (redis) {
      try {
        const count = await redis.incr(key);
        if (count === 1) await redis.expire(key, windowSec);
        if (count > max) {
          return res.status(429).json({ error: 'Terlalu banyak request. Coba lagi sebentar lagi.' });
        }
        return next();
      } catch (e) {
        console.error('Rate limiter Redis error, fallback ke in-memory:', e.message);
      }
    }

    const now = Date.now();
    const entry = memoryStore.get(key);
    if (!entry || now - entry.start > windowSec * 1000) {
      memoryStore.set(key, { count: 1, start: now });
      return next();
    }
    entry.count++;
    if (entry.count > max) {
      return res.status(429).json({ error: 'Terlalu banyak request. Coba lagi sebentar lagi.' });
    }
    next();
  };
}

module.exports = {
  ALLOWED_ORIGINS,
  corsMiddleware,
  refererOriginMiddleware,
  apiKeyMiddleware,
  createRateLimiter,
};
