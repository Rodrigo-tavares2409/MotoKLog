/**
 * MotoKLog — Roteirizador ilimitado + MotoKGestão
 * Servidor local sem dependências (Node 18+)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const PORT = Number(process.env.PORT) || 3016;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'dados');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UA = 'MotoKLog/1.0 (roteirizador local para motoboys)';
const OSRM = process.env.OSRM_URL || 'https://router.project-osrm.org';
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const PHOTON = 'https://photon.komoot.io';

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, JSON.stringify({ updatedAt: 0 }, null, 2));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};

// ---------- cache simples em memória para geocodificação ----------
const cache = new Map();
function cacheGet(k) { const v = cache.get(k); if (v && Date.now() - v.t < 1000 * 60 * 60 * 6) return v.d; return null; }
function cacheSet(k, d) { if (cache.size > 3000) cache.clear(); cache.set(k, { t: Date.now(), d }); }

// Nominatim pede no máx. 1 req/s — fila serial
let nomQueue = Promise.resolve();
function nominatimFetch(url) {
  const p = nomQueue.then(async () => {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR' } });
    await new Promise(res => setTimeout(res, 1050));
    if (!r.ok) throw new Error('Nominatim ' + r.status);
    return r.json();
  });
  nomQueue = p.catch(() => {});
  return p;
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 20e6) req.destroy(); });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const p = url.pathname;

  // ---- Banco local (JSON) ----
  if (p === '/api/db' && req.method === 'GET') {
    return send(res, 200, fs.readFileSync(DB_FILE, 'utf8'));
  }
  if (p === '/api/db' && req.method === 'PUT') {
    const body = await readBody(req);
    JSON.parse(body); // valida
    fs.writeFileSync(DB_FILE + '.tmp', body);
    fs.renameSync(DB_FILE + '.tmp', DB_FILE);
    return send(res, 200, { ok: true });
  }

  // ---- Autocomplete (Photon) ----
  if (p === '/api/suggest') {
    const q = (url.searchParams.get('q') || '').trim();
    const lat = url.searchParams.get('lat'), lon = url.searchParams.get('lon');
    if (q.length < 3) return send(res, 200, []);
    const key = 's|' + q + '|' + lat + '|' + lon;
    const c = cacheGet(key); if (c) return send(res, 200, c);
    let u = `${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=6&lang=default`;
    if (lat && lon) u += `&lat=${lat}&lon=${lon}`;
    const r = await fetch(u, { headers: { 'User-Agent': UA } });
    const j = await r.json();
    const out = (j.features || []).map(f => {
      const pr = f.properties || {};
      const linha1 = [pr.street || pr.name, pr.housenumber].filter(Boolean).join(', ');
      const linha2 = [pr.district || pr.locality, pr.city || pr.county, pr.state].filter(Boolean).join(' - ');
      return { label: linha1 || pr.name || q, sub: linha2, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] };
    });
    cacheSet(key, out);
    return send(res, 200, out);
  }

  // ---- Geocodificação (Nominatim com fallback Photon) ----
  if (p === '/api/geocode') {
    const q = (url.searchParams.get('q') || '').trim();
    const vb = url.searchParams.get('viewbox');
    if (!q) return send(res, 400, { error: 'q obrigatório' });
    const key = 'g|' + q + '|' + vb;
    const c = cacheGet(key); if (c) return send(res, 200, c);
    const fast = url.searchParams.get('fast') === '1';
    const lat = url.searchParams.get('lat'), lon = url.searchParams.get('lon');
    let out = [];
    const viaNominatim = async () => {
      try {
        let u = `${NOMINATIM}/search?format=jsonv2&limit=1&countrycodes=br&addressdetails=0&q=${encodeURIComponent(q)}`;
        if (vb) u += `&viewbox=${vb}`;
        const j = await nominatimFetch(u);
        return j.map(x => ({ label: x.display_name.split(',').slice(0, 3).join(','), lat: +x.lat, lon: +x.lon }));
      } catch (e) { return []; }
    };
    const viaPhoton = async () => {
      try {
        let u = `${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=5`;
        if (lat && lon) u += `&lat=${lat}&lon=${lon}`;
        const r = await fetch(u, { headers: { 'User-Agent': UA } });
        const j = await r.json();
        let feats = (j.features || []).filter(f => (f.properties?.countrycode || 'BR') === 'BR');
        if (!feats.length) feats = j.features || [];
        if (lat && lon && feats.length > 1) {
          const la = +lat, lo = +lon;
          feats.sort((a, b) => {
            const da = Math.hypot(a.geometry.coordinates[1] - la, a.geometry.coordinates[0] - lo);
            const db = Math.hypot(b.geometry.coordinates[1] - la, b.geometry.coordinates[0] - lo);
            return da - db;
          });
        }
        return feats.slice(0, 1).map(f => { const p = f.properties; return { label: [[p.street || p.name, p.housenumber].filter(Boolean).join(', '), p.district || p.city].filter(Boolean).join(' - '), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }; });
      } catch (e) { return []; }
    };
    out = fast ? await viaPhoton() : await viaNominatim();
    if (!out.length) out = fast ? await viaNominatim() : await viaPhoton();
    cacheSet(key, out);
    return send(res, 200, out);
  }

  if (p === '/api/reverse') {
    const lat = url.searchParams.get('lat'), lon = url.searchParams.get('lon');
    const key = 'r|' + lat + '|' + lon;
    const c = cacheGet(key); if (c) return send(res, 200, c);
    try {
      const j = await nominatimFetch(`${NOMINATIM}/reverse?format=jsonv2&lat=${lat}&lon=${lon}&zoom=18`);
      const a = j.address || {};
      const label = [a.road, a.house_number].filter(Boolean).join(', ') || j.name || j.display_name;
      const out = { label, sub: [a.suburb || a.neighbourhood, a.city || a.town].filter(Boolean).join(' - ') };
      cacheSet(key, out);
      return send(res, 200, out);
    } catch (e) { return send(res, 200, { label: `${(+lat).toFixed(5)}, ${(+lon).toFixed(5)}`, sub: '' }); }
  }

  // ---- Proxy OSRM (table / route) ----
  if (p.startsWith('/api/osrm/')) {
    const rest = p.replace('/api/osrm/', '');
    if (!/^(table|route|trip|nearest)\/v1\/driving\//.test(rest)) return send(res, 400, { error: 'rota OSRM inválida' });
    const u = `${OSRM}/${rest}${url.search}`;
    const r = await fetch(u, { headers: { 'User-Agent': UA } });
    const txt = await r.text();
    return send(res, r.status, txt);
  }

  return send(res, 404, { error: 'não encontrado' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    let file = decodeURIComponent(url.pathname);
    if (file === '/' || !path.extname(file)) file = '/index.html';
    const full = path.normalize(path.join(PUBLIC, file));
    if (!full.startsWith(PUBLIC)) return send(res, 403, 'proibido', 'text/plain');
    fs.readFile(full, (err, data) => {
      if (err) return send(res, 404, 'não encontrado', 'text/plain');
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  } catch (e) {
    console.error('[ERRO]', e.message);
    send(res, 502, { error: e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const link = `http://localhost:${PORT}`;
  const os = require('os');
  const nets = Object.values(os.networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal);
  console.log('\n  ███ MotoKLog rodando em ' + link);
  if (nets[0]) console.log('  📱 Na rede Wi-Fi: http://' + nets[0].address + ':' + PORT);
  console.log('  Rotas ilimitadas + MotoKGestão  |  Ctrl+C para encerrar\n');
  if (process.env.OPEN_BROWSER === '1') exec(`start "" "${link}"`);
});
