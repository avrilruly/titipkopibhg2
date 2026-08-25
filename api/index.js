const express = require('express');
const https = require('https');
const { Redis } = require('@upstash/redis');
const { MENU, PLACEHOLDER_URL } = require('./menu-data.js');
const { corsMiddleware, refererOriginMiddleware, apiKeyMiddleware, createRateLimiter } = require('./security.js');
const app = express();

// Redis (Upstash) — dipakai untuk simpan status buka/tutup toko secara persisten,
// dan juga untuk rate limiting per-IP di bawah.
// Vercel otomatis mengisi KV_REST_API_URL & KV_REST_API_TOKEN setelah kamu connect
// Upstash Redis dari tab Storage di dashboard project Vercel kamu.
let redis = null;
if (process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN) {
  redis = new Redis({
    url: process.env.KV_REST_API_URL,
    token: process.env.KV_REST_API_TOKEN,
  });
}
const STORE_STATUS_KEY = 'titipkopibhg:store_status'; // { isOpen: boolean, message: string, updatedAt: string }
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || ''; // ⚠️ WAJIB diisi di Environment Variables Vercel

// ══ Keamanan: CORS whitelist -> Origin/Referer check, berlaku untuk semua route ══
app.use(corsMiddleware);
app.use(refererOriginMiddleware);
app.use(express.json());

const generalLimiter = createRateLimiter(redis, { windowSec: 60, max: 60, prefix: 'rl:general' });
const loginLimiter = createRateLimiter(redis, { windowSec: 60, max: 10, prefix: 'rl:login' });

// ══════════════════════════════════════════════════════════
// STATUS BUKA/TUTUP TOKO (dikontrol dari /admin)
// ══════════════════════════════════════════════════════════
app.get('/api/status', apiKeyMiddleware, generalLimiter, async (req, res) => {
  try {
    if (redis) {
      const stored = await redis.get(STORE_STATUS_KEY);
      if (stored && typeof stored === 'object') {
        return res.json({ isOpen: stored.isOpen !== false, message: stored.message || '', updatedAt: stored.updatedAt || null });
      }
    }
  } catch (e) {
    console.error('Redis read error:', e.message);
  }
  res.json({ isOpen: process.env.STORE_OPEN !== 'false', message: process.env.STORE_MESSAGE || '' });
});

app.post('/api/admin/login', apiKeyMiddleware, loginLimiter, (req, res) => {
  const { password } = req.body || {};
  if (!ADMIN_PASSWORD) {
    return res.status(500).json({ error: 'ADMIN_PASSWORD belum di-set di Environment Variables Vercel' });
  }
  if (password === ADMIN_PASSWORD) {
    return res.json({ ok: true });
  }
  res.status(401).json({ ok: false, error: 'Password salah' });
});

app.post('/api/admin/toggle-store', apiKeyMiddleware, loginLimiter, async (req, res) => {
  const { password, isOpen, message } = req.body || {};
  if (!ADMIN_PASSWORD) {
    return res.status(500).json({ error: 'ADMIN_PASSWORD belum di-set di Environment Variables Vercel' });
  }
  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Password salah' });
  }
  if (!redis) {
    return res.status(500).json({ error: 'Redis belum terhubung. Connect Upstash Redis dulu di tab Storage Vercel.' });
  }
  try {
    const payload = { isOpen: !!isOpen, message: message || '', updatedAt: new Date().toISOString() };
    await redis.set(STORE_STATUS_KEY, payload);
    res.json({ ok: true, ...payload });
  } catch (e) {
    res.status(500).json({ error: 'Gagal menyimpan status: ' + e.message });
  }
});

app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

app.use(['/api/outlets', '/api/menu'], apiKeyMiddleware, generalLimiter);

// ══════════════════════════════════════════════════════════
// OUTLET & MENU — ambil data outlet + foto produk dari API
// resmi Kopi Kenangan. Nama & harga menu TETAP pakai data
// manual (menu-data.js) — API hanya dipakai untuk lokasi outlet,
// status buka/tutup outlet, dan foto produk asli.
// ══════════════════════════════════════════════════════════
const KK_TOKEN = process.env.KK_TOKEN || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjE4NjY0MTIzNzEsImlzcyI6ImtrLWlzc3VlciIsImRldmljZUlkIjoiODkyYjRmZDAwMGY1YWJiYyIsImN1c3RvbWVySWQiOjE4NTg2NzAwLCJtYXJrZXRwbGFjZUlkIjo5MDAwMSwib3V0bGV0Q29kZSI6IiJ9.94651QMdfcWtMaPp4FYHQ9sEbGgZtFnqEhQcYyaA6K0";
const KK_WTOKEN = process.env.KK_WTOKEN || "";
const KK_BASE = "https://apps.kopikenangan.com/kk-api-kopikenangan";
const KK_HEADERS = {"accept":"application/json","accept-language":"zh-cn","appid":"kopikenangan","appsflyer_id":"1780012133446-8188113383293993583","authorization":KK_TOKEN,"content-type":"application/json","deviceid":"892b4fd000f5abbc","devicetype":"Android","gopay_v2":"true","gopay_v3":"true","islogin":"true","language":"id","sign_version":"256","supportsharebuy":"true","timezone":"25200","user-agent":"Dart/3.10 (dart:io)","version":"126.05.21","versioncode":"365","wtoken":KK_WTOKEN};

function callKK(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const url = new URL(KK_BASE + path);
    const req = https.request({
      hostname: url.hostname, path: url.pathname, method: 'POST',
      headers: { ...KK_HEADERS, 'content-length': Buffer.byteLength(data) },
      timeout: 10000,
    }, (res) => {
      const c = [];
      res.on('data', ch => c.push(ch));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(c).toString()) }); }
        catch (e) { resolve({ status: res.statusCode, data: Buffer.concat(c).toString() }); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Request ke API outlet timeout')));
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

const cache = new Map();
function getCache(k) { const i = cache.get(k); if (!i || Date.now() - i.time > 3600000) { cache.delete(k); return null; } return i.data; }
function setCache(k, d) { cache.set(k, { data: d, time: Date.now() }); }
function isPremium(s) { return ['mall', 'airport', 'kenangan signature'].includes((s.category || '').toLowerCase()); }
function normalizeStore(o) {
  return {
    code: o.code, name: o.name, address: o.address || '', city: o.city || '',
    category: o.category || '', lat: parseFloat(o.latitude) || 0, lng: parseFloat(o.longitude) || 0,
    img: o.image_url || '', isOpen: o.is_open === true, openTime: o.open || '', closeTime: o.close || '',
    openStatus: o.open_status || '', phone: o.phone || '', isPremium: isPremium(o),
  };
}

// Index nama menu manual (lowercase, trimmed) -> data menu manual, untuk matching cepat
const MENU_BY_NAME = new Map(MENU.map(m => [m.name.toLowerCase().trim(), m]));

// ── MATCHING NAMA PRODUK: API Kopi Kenangan vs data manual ──
// Nama dari API kadang beda format kecil dari data manual (ejaan, "&" vs "and" vs "n",
// tanda baca, spasi ganda). normalizeName() menyamakan variasi-variasi umum ini supaya
// matching lebih akurat tanpa perlu nama persis 100% sama.
function normalizeName(name) {
  return (name || '')
    .toLowerCase()
    .trim()
    .replace(/\s*&\s*/g, ' and ')      // "Beef & Cheese" -> "beef and cheese"
    .replace(/\bn\b/g, 'and')           // "Beef n Cheese" -> "beef and cheese"
    .replace(/canele/g, 'cenele')       // satukan ejaan "Canele"/"Cenele" ke satu bentuk
    .replace(/[.,!]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Alias manual untuk pasangan nama yang sudah diketahui beda format tapi merujuk produk yang sama.
// Key = nama di data manual (menu-data.js, lowercase), Value = nama asli yang dipakai API Kopi Kenangan.
// Tambahkan baris baru di sini kalau ketemu menu yang seharusnya match tapi ternyata tidak ketemu.
const NAME_ALIASES = {
  'duo shot og aren': 'dua shot og aren',
  'bluberry americano': 'blueberry americano',
  'raspberry hibicus': 'raspberry hibiscus',
  'salt bread beef n cheese': 'salt bread beef and cheese',
  'donat tiramisu': 'donut tiramisu',
};

app.get('/api/outlets', async (req, res) => {
  try {
    const keyword = req.query.keyword || '', page = parseInt(req.query.page) || 1;
    const ck = 'outlets_' + keyword + '_' + page;
    const c = getCache(ck);
    if (c) return res.json(c);
    const r = await callKK('/api/store/query_pageable_store', {
      fuzzy_name: keyword, lat: -6.2147217, lng: 106.8450017, deliverable: 0, order_type: [],
      page: { page_index: page, page_size: 20 }, brand_codes: [], disable_delivery_distance_limit: true,
    });
    const s = r.data?.data?.store || [];
    const t = r.data?.data?.total || 0;
    const resp = { outlets: s.map(normalizeStore).filter(o => !o.name.toLowerCase().includes('chigo')), total: t, page, hasMore: page * 20 < t };
    setCache(ck, resp);
    res.json(resp);
  } catch (err) {
    res.status(502).json({ error: 'Gagal menghubungi server outlet. Coba lagi sebentar lagi.', detail: err.message });
  }
});

// Ambil menu dari outlet API, lalu cocokkan ke data manual (menu-data.js).
// HANYA produk yang namanya ketemu (cocok) di outlet ini yang dikirim ke frontend —
// menu yang tidak dijual outlet tersebut disembunyikan total, bukan ditampilkan dengan placeholder.
// Nama, kategori, dan harga SELALU dari data manual — API cuma menyumbang foto asli + status sold-out real-time.
app.get('/api/menu', async (req, res) => {
  try {
    const sc = req.query.outletCode || req.query.storeCode || '';
    if (!sc) return res.status(400).json({ error: 'outletCode required' });
    const c = getCache('menu_' + sc);
    if (c) return res.json(c);

    const r = await callKK('/api/product/query_product_menu', {
      store_code: sc, voucher_code: null, product_without_promo: true, display_combo_v2: true,
      for_shipping: false, display_merchandise_product: false, display_mix_match_optional: true,
      support_discount_percentage: true,
    });
    if (r.status !== 200 || r.data?.error_code !== 0) {
      return res.status(502).json({ error: r.data?.msg || 'Gagal memuat menu outlet ini. Coba lagi sebentar lagi.' });
    }

    const groups = r.data?.data?.menu_groups || [];
    const apiProducts = [];
    for (const g of groups) {
      for (const p of (g.menu_products || [])) {
        if (p.is_combo_v2) continue;
        apiProducts.push(p);
      }
    }
    // Index produk API by nama yang sudah dinormalisasi, buat lookup foto & status sold-out
    const apiByName = new Map();
    for (const p of apiProducts) {
      const key = normalizeName(p.name);
      if (key && !apiByName.has(key)) apiByName.set(key, p);
    }

    function findApiMatch(menuItem) {
      const directKey = normalizeName(menuItem.name);
      if (apiByName.has(directKey)) return apiByName.get(directKey);
      const aliasTarget = NAME_ALIASES[menuItem.name.toLowerCase().trim()];
      if (aliasTarget) {
        const aliasKey = normalizeName(aliasTarget);
        if (apiByName.has(aliasKey)) return apiByName.get(aliasKey);
      }
      return null;
    }

    // Hanya menu yang ketemu match di outlet ini yang ikut dikirim — yang tidak dijual outlet
    // tersebut disembunyikan total (bukan ditampilkan dengan placeholder).
    const menu = MENU
      .map(m => ({ m, match: findApiMatch(m) }))
      .filter(({ match }) => match !== null)
      .map(({ m, match }) => ({
        id: m.id,
        cat: m.cat,
        name: m.name,
        img: match?.image || m.img || PLACEHOLDER_URL,
        origPrice: m.origPrice,
        salePrice: m.salePrice,
        origPriceL: m.origPriceL || null,
        salePriceL: m.salePriceL || null,
        noLarge: !!m.noLarge,
        noBeans: !!m.noBeans,
        noHot: !!m.noHot,
        isFood: !!m.isFood,
        isSoldOut: match.is_sold_out === true,
      }));

    const resp = { menu, total: menu.length, storeCode: sc, matchedFromApi: apiByName.size, totalProductsInOutlet: apiProducts.length };
    setCache('menu_' + sc, resp);
    res.json(resp);
  } catch (err) {
    res.status(502).json({ error: 'Gagal menghubungi server menu. Coba lagi sebentar lagi.', detail: err.message });
  }
});

module.exports = app;
