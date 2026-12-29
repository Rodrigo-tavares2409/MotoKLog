// ================= Estado, persistência e cálculos =================
const LS_KEY = 'motoklog_db_v1';

export const PLATAFORMAS = ['iFood', '99Food', 'Keeta', 'Rappi', 'Lalamove', 'Loggi', 'Uber Moto', '99 Moto', 'Particular', 'Fixo/Loja'];
export const CATEG_GASTOS = ['Alimentação', 'Manutenção', 'Óleo', 'Lavagem', 'Estacionamento', 'Celular/Internet', 'Multa', 'Pedágio', 'Outro'];

export const DEFAULT_MANUT = [
  { id: 'oleo', nome: 'Troca de óleo', icon: '🛢️', intervalo: 1000, ultimoKm: 0, custo: 45 },
  { id: 'relacao', nome: 'Kit relação', icon: '⛓️', intervalo: 15000, ultimoKm: 0, custo: 180 },
  { id: 'pneuT', nome: 'Pneu traseiro', icon: '🛞', intervalo: 12000, ultimoKm: 0, custo: 220 },
  { id: 'pneuD', nome: 'Pneu dianteiro', icon: '🛞', intervalo: 20000, ultimoKm: 0, custo: 180 },
  { id: 'freio', nome: 'Pastilha / lona de freio', icon: '🛑', intervalo: 8000, ultimoKm: 0, custo: 60 },
  { id: 'filtro', nome: 'Filtro de ar', icon: '🌬️', intervalo: 6000, ultimoKm: 0, custo: 35 },
  { id: 'vela', nome: 'Vela de ignição', icon: '⚡', intervalo: 8000, ultimoKm: 0, custo: 25 },
  { id: 'revisao', nome: 'Revisão geral', icon: '🔧', intervalo: 6000, ultimoKm: 0, custo: 150 }
];

function defaults() {
  return {
    updatedAt: Date.now(),
    cfg: {
      nome: '', moto: 'CG 160', consumo: 38, gas: 6.19, cidade: '', odometro: 0,
      metaDia: 200, diasMes: 24, minKm: 1.5, minHora: 20,
      taxaSaida: 8, kmIncluso: 3, cobrarKm: 2.2, valorMinimo: 12,
      taxaParada: 4, adicChuva: 25, adicNoite: 20,
      taxaEspera: 0.5, toleranciaEspera: 10, tempoParadaMin: 3,
      fixos: [
        { nome: 'Seguro / proteção', valor: 120 },
        { nome: 'IPVA + licenciamento (÷12)', valor: 25 },
        { nome: 'Plano de celular', valor: 50 }
      ],
      fimRota: 'open', crit: 'duration'
    },
    dias: [],          // lançamentos diários
    manut: structuredClone(DEFAULT_MANUT),
    manutHist: [],
    rotas: [],         // rotas salvas
    rotaAtual: null
  };
}

export const db = { data: defaults() };
let saveTimer = null;
const listeners = new Set();
export const onSync = fn => listeners.add(fn);

export async function loadDb() {
  let local = null, remote = null;
  try { local = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { }
  try { const r = await fetch('/api/db'); if (r.ok) remote = await r.json(); } catch { }
  const pick = [local, remote].filter(x => x && x.cfg).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
  const base = defaults();
  if (pick) {
    db.data = { ...base, ...pick, cfg: { ...base.cfg, ...pick.cfg } };
    if (!Array.isArray(db.data.manut) || !db.data.manut.length) db.data.manut = base.manut;
  }
  return db.data;
}

export function save() {
  db.data.updatedAt = Date.now();
  localStorage.setItem(LS_KEY, JSON.stringify(db.data));
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      const r = await fetch('/api/db', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(db.data) });
      listeners.forEach(f => f(r.ok));
    } catch { listeners.forEach(f => f(false)); }
  }, 600);
}

// ---------- Formatação ----------
export const brl = v => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const num = (v, d = 1) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
export const parseMoney = s => { if (typeof s === 'number') return s; s = String(s || '').replace(/[^\d,.-]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); return parseFloat(s) || 0; };
export const fmtKm = m => m >= 1000 ? num(m / 1000, 1) + ' km' : Math.round(m) + ' m';
export const fmtMin = s => { const m = Math.round(s / 60); if (m < 60) return m + ' min'; return Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0'); };
export const isoDay = (d = new Date()) => { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 10); };
export const dayLabel = iso => { const [y, m, d] = iso.split('-'); const dt = new Date(+y, m - 1, +d); return dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }); };
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Custo real por km ----------
export function custoKm() {
  const c = db.data.cfg;
  const comb = c.consumo > 0 ? c.gas / c.consumo : 0;
  const desgaste = db.data.manut.reduce((s, m) => s + (m.intervalo > 0 ? (m.custo || 0) / m.intervalo : 0), 0);
  const fixoMes = (c.fixos || []).reduce((s, f) => s + (Number(f.valor) || 0), 0);
  // km médio por dia (histórico) para ratear custo fixo
  const comKm = db.data.dias.filter(d => kmDia(d) > 0);
  const kmMedio = comKm.length ? comKm.reduce((s, d) => s + kmDia(d), 0) / comKm.length : 120;
  const fixoKm = c.diasMes > 0 ? (fixoMes / c.diasMes) / kmMedio : 0;
  return { comb, desgaste, fixoKm, fixoMes, kmMedio, total: comb + desgaste + fixoKm };
}

// ---------- Orçamento pela tabela do piloto ----------
export function calcOrcamento({ km = 0, paradas = 1, chuva = false, noite = false, esperaMin = 0 } = {}) {
  const c = db.data.cfg;
  const kmExc = Math.max(0, km - (Number(c.kmIncluso) || 0));
  const base = (Number(c.taxaSaida) || 0) + kmExc * (Number(c.cobrarKm) || 0);
  const extrasParadas = Math.max(0, paradas - 1) * (Number(c.taxaParada) || 0);
  const esperaCobrada = Math.max(0, esperaMin - (Number(c.toleranciaEspera) || 0)) * (Number(c.taxaEspera) || 0);
  const subtotal = Math.max(Number(c.valorMinimo) || 0, base + extrasParadas) + esperaCobrada;
  const pctAdic = (chuva ? (Number(c.adicChuva) || 0) : 0) + (noite ? (Number(c.adicNoite) || 0) : 0);
  const total = subtotal * (1 + pctAdic / 100);
  const custo = km * custoKm().total;
  return { base, kmExc, extrasParadas, esperaCobrada, pctAdic, total, custo, lucro: total - custo };
}

// ---------- Cálculos do dia ----------
export function kmDia(d) {
  if (d.odoIni && d.odoFim && d.odoFim > d.odoIni) return d.odoFim - d.odoIni;
  return Number(d.km) || 0;
}
export function horasDia(d) {
  if (!d.hIni || !d.hFim) return 0;
  const [a, b] = d.hIni.split(':').map(Number), [c, e] = d.hFim.split(':').map(Number);
  let min = (c * 60 + e) - (a * 60 + b); if (min < 0) min += 1440;
  return min / 60;
}
export function calcDia(d) {
  const ganhos = (d.ganhos || []).reduce((s, g) => s + (Number(g.valor) || 0), 0) + (Number(d.gorjeta) || 0);
  const comb = (d.comb || []).reduce((s, g) => s + (Number(g.valor) || 0), 0);
  const litros = (d.comb || []).reduce((s, g) => s + (Number(g.litros) || 0), 0);
  const outros = (d.gastos || []).reduce((s, g) => s + (Number(g.valor) || 0), 0);
  const gastos = comb + outros;
  const km = kmDia(d), horas = horasDia(d);
  const lucro = ganhos - gastos;
  const ck = custoKm();
  const reservaManut = km * ck.desgaste;
  const reservaFixo = db.data.cfg.diasMes > 0 ? ck.fixoMes / db.data.cfg.diasMes : 0;
  const livre = lucro - reservaManut - reservaFixo;
  return {
    ganhos, comb, outros, gastos, km, horas, lucro, litros, reservaManut, reservaFixo, livre,
    porKm: km > 0 ? ganhos / km : 0, lucroKm: km > 0 ? lucro / km : 0,
    porHora: horas > 0 ? lucro / horas : 0, consumo: litros > 0 && km > 0 ? km / litros : 0,
    entregas: Number(d.entregas) || 0, porEntrega: d.entregas > 0 ? ganhos / d.entregas : 0
  };
}

export function sumPeriodo(dias) {
  const t = { ganhos: 0, comb: 0, outros: 0, gastos: 0, km: 0, horas: 0, lucro: 0, entregas: 0, reservaManut: 0, reservaFixo: 0, livre: 0, plat: {}, cat: {} };
  for (const d of dias) {
    const c = calcDia(d);
    for (const k of ['ganhos', 'comb', 'outros', 'gastos', 'km', 'horas', 'lucro', 'entregas', 'reservaManut', 'reservaFixo', 'livre']) t[k] += c[k];
    (d.ganhos || []).forEach(g => t.plat[g.plataforma || 'Outro'] = (t.plat[g.plataforma || 'Outro'] || 0) + (Number(g.valor) || 0));
    if (d.gorjeta) t.plat['Gorjetas'] = (t.plat['Gorjetas'] || 0) + Number(d.gorjeta);
    if (c.comb) t.cat['Combustível'] = (t.cat['Combustível'] || 0) + c.comb;
    (d.gastos || []).forEach(g => t.cat[g.categoria || 'Outro'] = (t.cat[g.categoria || 'Outro'] || 0) + (Number(g.valor) || 0));
  }
  t.dias = dias.length;
  t.porKm = t.km ? t.ganhos / t.km : 0;
  t.porHora = t.horas ? t.lucro / t.horas : 0;
  t.mediaDia = t.dias ? t.lucro / t.dias : 0;
  return t;
}

export function diasNoPeriodo(p) {
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  let ini = null;
  if (p === 'semana') { ini = new Date(hoje); const wd = (hoje.getDay() + 6) % 7; ini.setDate(hoje.getDate() - wd); }
  else if (p === 'mes') ini = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  else if (p === '30') { ini = new Date(hoje); ini.setDate(hoje.getDate() - 29); }
  else if (p === '7') { ini = new Date(hoje); ini.setDate(hoje.getDate() - 6); }
  const iniIso = ini ? isoDay(ini) : '0000';
  return db.data.dias.filter(d => d.data >= iniIso).sort((a, b) => a.data.localeCompare(b.data));
}

export function odometroAtual() {
  const max = db.data.dias.reduce((m, d) => Math.max(m, Number(d.odoFim) || 0), 0);
  return Math.max(Number(db.data.cfg.odometro) || 0, max);
}

export function statusManut() {
  const odo = odometroAtual();
  return db.data.manut.map(m => {
    const rodado = Math.max(0, odo - (m.ultimoKm || 0));
    const pct = m.intervalo ? rodado / m.intervalo : 0;
    const falta = m.intervalo - rodado;
    const st = pct >= 1 ? 'bad' : pct >= .8 ? 'warn' : 'ok';
    return { ...m, rodado, pct, falta, st };
  }).sort((a, b) => b.pct - a.pct);
}

// ---------- Dados de exemplo ----------
export function demoData() {
  const d = db.data; d.dias = [];
  let odo = 25000;
  for (let i = 20; i >= 0; i--) {
    const dt = new Date(); dt.setDate(dt.getDate() - i);
    if (dt.getDay() === 1 && i > 0) continue; // folga segunda
    const km = 90 + Math.round(Math.random() * 80);
    const ifd = 120 + Math.round(Math.random() * 120), n9 = Math.round(Math.random() * 90), part = Math.random() > .6 ? 40 + Math.round(Math.random() * 40) : 0;
    const ganhos = [{ plataforma: 'iFood', valor: ifd }, { plataforma: '99Food', valor: n9 }];
    if (part) ganhos.push({ plataforma: 'Particular', valor: part });
    const gasV = Math.round(km / 37 * 6.19);
    d.dias.push({
      id: uid(), data: isoDay(dt), ganhos, gorjeta: Math.random() > .5 ? Math.round(Math.random() * 15) : 0,
      entregas: Math.round(km / 7), odoIni: odo, odoFim: odo + km, km: km, hIni: '10:30', hFim: Math.random() > .5 ? '22:00' : '20:30',
      comb: [{ valor: gasV, litros: +(gasV / 6.19).toFixed(2) }],
      gastos: [{ categoria: 'Alimentação', valor: 18 + Math.round(Math.random() * 12) }].concat(Math.random() > .85 ? [{ categoria: 'Manutenção', valor: 45, desc: 'óleo' }] : []),
      obs: ''
    });
    odo += km;
  }
  d.cfg.odometro = odo;
  d.manut.forEach((m, i) => m.ultimoKm = odo - Math.round(m.intervalo * [0.95, .4, .7, .3, .85, .5, .2, .6][i % 8]));
  if (!d.cfg.nome) d.cfg.nome = 'Piloto';
  save();
}
