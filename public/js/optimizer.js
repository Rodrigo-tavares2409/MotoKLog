// ================= Motor de roteirização MotoKLog =================
// Matriz real de ruas (OSRM /table em blocos) + Vizinho mais próximo
// + 2-opt assimétrico + Or-opt + Busca Local Iterada (double-bridge).
// Sem limite de paradas: acima de ROAD_MAX usa matriz geodésica corrigida.

const BLOCK = 50;          // origem x destino por requisição (≤100 coords)
const ROAD_MAX = 400;      // acima disso, matriz aproximada (rápida)
const MOTO_FACTOR = 0.88;  // moto costuma ser ~12% mais rápida que carro no urbano

export function haversine(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLon = (b.lon - a.lon) * toR;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function fetchJson(url, tries = 3) {
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url);
      if (r.status === 429) { await sleep(1200 * (t + 1)); continue; }
      const j = await r.json();
      if (j.code && j.code !== 'Ok') throw new Error(j.message || j.code);
      return j;
    } catch (e) { if (t === tries - 1) throw e; await sleep(600 * (t + 1)); }
  }
}

async function pool(tasks, conc, onEach) {
  let i = 0, done = 0;
  const workers = Array.from({ length: Math.min(conc, tasks.length) }, async () => {
    while (i < tasks.length) { const k = i++; await tasks[k](); done++; onEach && onEach(done, tasks.length); }
  });
  await Promise.all(workers);
}

/** Monta matrizes n×n de distância (m) e duração (s). */
export async function buildMatrix(points, onProgress) {
  const n = points.length;
  const dist = new Float64Array(n * n), dur = new Float64Array(n * n);
  // pré-preenche com aproximação (fallback)
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i === j) continue;
    const d = haversine(points[i], points[j]) * 1.38;
    dist[i * n + j] = d; dur[i * n + j] = d / (24 / 3.6); // ~24 km/h média urbana
  }
  if (n > ROAD_MAX) return { dist, dur, n, approx: true };

  const coord = p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
  const blocks = [];
  for (let i = 0; i < n; i += BLOCK) blocks.push([i, Math.min(n, i + BLOCK)]);
  const tasks = [];
  let failed = 0;
  if (n <= 100) {
    tasks.push(async () => {
      const url = `/api/osrm/table/v1/driving/${points.map(coord).join(';')}?annotations=distance,duration`;
      const j = await fetchJson(url);
      for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
        if (j.distances[a][b] != null) dist[a * n + b] = j.distances[a][b];
        if (j.durations[a][b] != null) dur[a * n + b] = j.durations[a][b] * MOTO_FACTOR;
      }
    });
  } else {
    for (const [si, se] of blocks) for (const [di, de] of blocks) {
      tasks.push(async () => {
        const idx = []; const map = new Map();
        for (let k = si; k < se; k++) { map.set(k, idx.length); idx.push(k); }
        for (let k = di; k < de; k++) if (!map.has(k)) { map.set(k, idx.length); idx.push(k); }
        const src = []; for (let k = si; k < se; k++) src.push(map.get(k));
        const dst = []; for (let k = di; k < de; k++) dst.push(map.get(k));
        const url = `/api/osrm/table/v1/driving/${idx.map(k => coord(points[k])).join(';')}?annotations=distance,duration&sources=${src.join(';')}&destinations=${dst.join(';')}`;
        try {
          const j = await fetchJson(url);
          for (let a = 0; a < src.length; a++) for (let b = 0; b < dst.length; b++) {
            const A = si + a, B = di + b;
            if (j.distances[a][b] != null) dist[A * n + B] = j.distances[a][b];
            if (j.durations[a][b] != null) dur[A * n + B] = j.durations[a][b] * MOTO_FACTOR;
          }
        } catch { failed++; }
        await sleep(150);
      });
    }
  }
  try { await pool(tasks, 3, (d, t) => onProgress && onProgress(d, t)); }
  catch { failed++; }
  return { dist, dur, n, approx: failed > 0 };
}

// ---------------- Solver ----------------
function makeCost(M, n) {
  return (a, b) => (a < 0 || b < 0) ? 0 : M[a * n + b];
}

function pathCost(p, c) { let s = 0; for (let i = 0; i < p.length - 1; i++) s += c(p[i], p[i + 1]); return s; }

function nearestNeighbor(start, nodes, c) {
  const left = new Set(nodes), out = [];
  let cur = start;
  while (left.size) {
    let best = null, bd = Infinity;
    for (const x of left) { const d = c(cur, x); if (d < bd) { bd = d; best = x; } }
    out.push(best); left.delete(best); cur = best;
  }
  return out;
}

function twoOpt(p, c, deadline) {
  const L = p.length; if (L < 5) return false;
  let improvedAny = false, improved = true;
  const F = new Float64Array(L), B = new Float64Array(L);
  while (improved) {
    improved = false;
    F[0] = 0; B[0] = 0;
    for (let t = 0; t < L - 1; t++) { F[t + 1] = F[t] + c(p[t], p[t + 1]); B[t + 1] = B[t] + c(p[t + 1], p[t]); }
    outer:
    for (let i = 0; i < L - 3; i++) {
      const a = p[i], b = p[i + 1], cab = c(a, b);
      for (let j = i + 2; j < L - 1; j++) {
        const cc = p[j], d = p[j + 1];
        const delta = c(a, cc) + c(b, d) + (B[j] - B[i + 1]) - cab - c(cc, d) - (F[j] - F[i + 1]);
        if (delta < -1e-6) {
          // inverte p[i+1..j]
          for (let x = i + 1, y = j; x < y; x++, y--) { const t = p[x]; p[x] = p[y]; p[y] = t; }
          improved = improvedAny = true;
          break outer;
        }
      }
      if ((i & 31) === 0 && performance.now() > deadline) return improvedAny;
    }
  }
  return improvedAny;
}

function orOpt(p, c, deadline) {
  let improvedAny = false, improved = true;
  while (improved) {
    improved = false;
    for (let k = 1; k <= 3 && !improved; k++) {
      for (let i = 1; i + k - 1 <= p.length - 2 && !improved; i++) {
        const s0 = p[i], sk = p[i + k - 1], prev = p[i - 1], next = p[i + k];
        if (next === undefined) continue;
        const removeGain = c(prev, s0) + c(sk, next) - c(prev, next);
        // custo interno direto x invertido
        let fwdIn = 0, revIn = 0;
        for (let t = i; t < i + k - 1; t++) { fwdIn += c(p[t], p[t + 1]); revIn += c(p[t + 1], p[t]); }
        for (let j = 0; j < p.length - 1; j++) {
          if (j >= i - 1 && j <= i + k - 1) continue;
          const a = p[j], b = p[j + 1];
          const insF = c(a, s0) + c(sk, b) - c(a, b);
          const insR = c(a, sk) + c(s0, b) - c(a, b) + (revIn - fwdIn);
          const best = Math.min(insF, insR);
          if (best - removeGain < -1e-6) {
            const seg = p.splice(i, k);
            if (insR < insF) seg.reverse();
            const pos = j < i ? j + 1 : j + 1 - k;
            p.splice(pos, 0, ...seg);
            improved = improvedAny = true;
            break;
          }
        }
        if (performance.now() > deadline) return improvedAny;
      }
    }
  }
  return improvedAny;
}

function localSearch(p, c, deadline) {
  let go = true;
  while (go && performance.now() < deadline) {
    const a = twoOpt(p, c, deadline);
    const b = orOpt(p, c, deadline);
    go = a || b;
  }
}

function doubleBridge(p) {
  // mantém p[0] e p[L-1] fixos
  const inner = p.slice(1, -1), m = inner.length;
  if (m < 8) { // pequenas: troca aleatória
    const i = Math.floor(Math.random() * m), j = Math.floor(Math.random() * m);
    [inner[i], inner[j]] = [inner[j], inner[i]];
  } else {
    const cuts = [0, 0, 0].map(() => 1 + Math.floor(Math.random() * (m - 1))).sort((a, b) => a - b);
    const [x, y, z] = cuts;
    const r = inner.slice(0, x).concat(inner.slice(y, z), inner.slice(x, y), inner.slice(z));
    inner.splice(0, m, ...r);
  }
  return [p[0], ...inner, p[p.length - 1]];
}

/** Resolve um segmento: start fixo, nodes livres, end (índice, ou -1 = termina onde quiser). */
function solveSegment(start, nodes, end, c, budgetMs) {
  if (nodes.length <= 1) return nodes.slice();
  const t0 = performance.now(), deadline = t0 + budgetMs;
  let best = [start, ...nearestNeighbor(start, nodes, c), end];
  localSearch(best, c, deadline);
  let bestCost = pathCost(best, c);
  // Busca Local Iterada
  let cur = best.slice(), curCost = bestCost, it = 0;
  while (performance.now() < deadline && nodes.length > 3) {
    const cand = doubleBridge(cur);
    localSearch(cand, c, deadline);
    const cc = pathCost(cand, c);
    if (cc < curCost - 1e-6 || Math.random() < 0.02) { cur = cand; curCost = cc; }
    if (cc < bestCost - 1e-6) { best = cand.slice(); bestCost = cc; }
    it++;
  }
  return best.slice(1, -1);
}

/**
 * @param {Float64Array} M matriz de custo
 * @param {number} n
 * @param {{fim:'open'|'return', prio:Set<number>}} opt — índice 0 = saída
 * @returns {number[]} ordem dos índices (sem a saída)
 */
export function solve(M, n, opt = {}) {
  const c = makeCost(M, n);
  const prio = [...(opt.prio || [])].filter(i => i > 0 && i < n);
  const rest = []; for (let i = 1; i < n; i++) if (!prio.includes(i)) rest.push(i);
  const budget = Math.min(4000, 400 + n * 12);
  const endIdx = opt.fim === 'return' ? 0 : -1;
  if (!prio.length) return solveSegment(0, rest, endIdx, c, budget);
  const a = solveSegment(0, prio, rest.length ? -1 : endIdx, c, budget * 0.35);
  const last = a.length ? a[a.length - 1] : 0;
  const b = solveSegment(last, rest, endIdx, c, budget * 0.65);
  return a.concat(b);
}

export function orderCost(M, n, order, fim) {
  const c = makeCost(M, n);
  const p = [0, ...order]; if (fim === 'return') p.push(0);
  return pathCost(p, c);
}

// ---------------- Geometria + instruções (melhor caminho por parada) ----------------
export async function routeLegs(points, onProgress) {
  // points já na ordem final (inclui saída e, se for o caso, volta)
  const CH = 25, chunks = [];
  for (let i = 0; i < points.length - 1; i += CH - 1) chunks.push(points.slice(i, Math.min(points.length, i + CH)));
  const results = new Array(chunks.length);
  const coord = p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`;
  await pool(chunks.map((ch, k) => async () => {
    const url = `/api/osrm/route/v1/driving/${ch.map(coord).join(';')}?overview=full&geometries=geojson&steps=true`;
    try {
      const j = await fetchJson(url);
      const r = j.routes[0];
      results[k] = r.legs.map((lg, li) => ({
        distance: lg.distance, duration: lg.duration * MOTO_FACTOR,
        coords: lg.steps.flatMap(s => s.geometry.coordinates.map(([x, y]) => [y, x])),
        steps: lg.steps.map(s => ({ txt: instrucao(s), dist: s.distance, ico: icone(s) })).filter(s => s.txt)
      }));
    } catch {
      results[k] = ch.slice(0, -1).map((p, i) => {
        const d = haversine(p, ch[i + 1]) * 1.38;
        return { distance: d, duration: d / (24 / 3.6), coords: [[p.lat, p.lon], [ch[i + 1].lat, ch[i + 1].lon]], steps: [{ txt: 'Siga até o destino (rota aproximada)', dist: d, ico: '↑' }], approx: true };
      });
    }
    await sleep(120);
  }), 2, onProgress);
  return results.flat();
}

const MOD = { left: 'à esquerda', right: 'à direita', 'slight left': 'levemente à esquerda', 'slight right': 'levemente à direita', 'sharp left': 'acentuadamente à esquerda', 'sharp right': 'acentuadamente à direita', straight: 'em frente', uturn: 'retorno' };
function icone(s) {
  const m = s.maneuver.modifier || '', t = s.maneuver.type;
  if (t === 'arrive') return '⚑'; if (t === 'depart') return '●';
  if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn') return '⟳';
  if (m.includes('uturn')) return '↶';
  if (m.includes('left')) return m.includes('slight') ? '↖' : '←';
  if (m.includes('right')) return m.includes('slight') ? '↗' : '→';
  return '↑';
}
function instrucao(s) {
  const t = s.maneuver.type, m = MOD[s.maneuver.modifier] || '', rua = s.name ? ` na ${s.name}` : '';
  const ruaPara = s.name ? ` para ${s.name}` : '';
  switch (t) {
    case 'depart': return `Saia${rua ? ' pela ' + s.name : ''}`;
    case 'arrive': return 'Chegou na parada';
    case 'turn': return m === 'retorno' ? `Faça o retorno${rua}` : `Vire ${m}${rua}`;
    case 'new name': return s.name ? `Continue na ${s.name}` : '';
    case 'continue': return `Continue ${m}${rua}`;
    case 'merge': return `Entre ${m}${ruaPara}`;
    case 'on ramp': return `Pegue o acesso ${m}${ruaPara}`;
    case 'off ramp': return `Pegue a saída ${m}${ruaPara}`;
    case 'fork': return `Na bifurcação, mantenha-se ${m}${ruaPara}`;
    case 'end of road': return `No fim da rua, vire ${m}${rua}`;
    case 'roundabout': case 'rotary': return `Na rotatória, pegue a ${s.maneuver.exit || 1}ª saída${ruaPara}`;
    case 'roundabout turn': return `Na rotatória, vire ${m}${rua}`;
    case 'exit roundabout': case 'exit rotary': return `Saia da rotatória${ruaPara}`;
    case 'notification': return '';
    default: return m ? `Siga ${m}${rua}` : (s.name ? `Siga pela ${s.name}` : '');
  }
}
