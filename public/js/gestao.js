// ================= MotoKGestão =================
import {
  db, save, brl, num, parseMoney, isoDay, dayLabel, uid, esc, PLATAFORMAS, CATEG_GASTOS,
  calcDia, sumPeriodo, diasNoPeriodo, custoKm, calcOrcamento, kmDia, odometroAtual, statusManut, demoData, DEFAULT_MANUT
} from './store.js';
import { $, $$, toast, openModal, closeModal, seg, speak } from './ui.js';

let go = () => { };
const charts = {};
Chart.defaults.color = '#8b90a3';
Chart.defaults.borderColor = 'rgba(255,255,255,.06)';
Chart.defaults.font.family = 'Inter';
const PALETTE = ['#ff7a00', '#00d4ff', '#ffb000', '#22c55e', '#a855f7', '#ef4444', '#14b8a6', '#f472b6', '#84cc16', '#eab308'];

function chart(id, cfg) {
  if (charts[id]) charts[id].destroy();
  const el = document.getElementById(id); if (!el) return;
  charts[id] = new Chart(el, cfg);
}

// =================== PAINEL ===================
export function renderPainel() {
  const c = db.data.cfg;
  const h = new Date().getHours();
  const saud = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  $('#greeting').innerHTML = `${saud}, ${esc(c.nome || 'piloto')}! <span class="accent">🏍️</span>`;
  $('#todayLabel').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }) + (c.moto ? ` • ${c.moto}` : '');

  const hojeD = db.data.dias.find(d => d.data === isoDay());
  const hoje = hojeD ? calcDia(hojeD) : null;
  const sem = sumPeriodo(diasNoPeriodo('semana'));
  const mes = sumPeriodo(diasNoPeriodo('mes'));
  const ck = custoKm();
  $('#painelKpis').innerHTML = [
    kpi('Lucro hoje', brl(hoje?.lucro || 0), hoje ? `${brl(hoje.ganhos)} bruto • ${brl(hoje.gastos)} gastos` : 'nada lançado ainda', 'hl'),
    kpi('Lucro na semana', brl(sem.lucro), `${sem.dias} dia(s) • ${num(sem.km, 0)} km`, sem.lucro >= 0 ? 'ok' : 'bad'),
    kpi('Lucro no mês', brl(mes.lucro), `média ${brl(mes.mediaDia)}/dia`),
    kpi('Ganho por km (mês)', brl(mes.porKm), `custo real ${brl(ck.total)}/km`),
    kpi('Ganho por hora (mês)', brl(mes.porHora), `${num(mes.horas, 0)} h trabalhadas`)
  ].join('');

  // Meta
  const lucroHoje = hoje?.lucro || 0, meta = c.metaDia || 1;
  const pct = Math.max(0, Math.min(1.5, lucroHoje / meta));
  $('#metaRingFg').style.strokeDashoffset = 326.7 * (1 - Math.min(1, pct));
  $('#metaRingFg').style.stroke = pct >= 1 ? 'var(--ok)' : 'var(--accent)';
  $('#metaPct').textContent = Math.round(pct * 100) + '%';
  $('#metaChip').textContent = 'meta ' + brl(meta);
  $('#metaChip').className = 'chip ' + (pct >= 1 ? 'ok' : '');
  $('#metaInfo').innerHTML = `
    <div class="mi"><span>Já fez (líquido)</span><b>${brl(lucroHoje)}</b></div>
    <div class="mi"><span>Falta pra meta</span><b>${brl(Math.max(0, meta - lucroHoje))}</b></div>
    <div class="mi"><span>≈ entregas faltando</span><b>${hoje && hoje.entregas && lucroHoje > 0 ? Math.ceil(Math.max(0, meta - lucroHoje) / (lucroHoje / hoje.entregas)) : '—'}</b></div>
    <div class="mi"><span>Meta da semana</span><b>${brl(sem.lucro)} / ${brl(meta * 6)}</b></div>`;

  // 7 dias
  const labels = [], vals = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(); dt.setDate(dt.getDate() - i);
    const iso = isoDay(dt); labels.push(dayLabel(iso).split(',')[0]);
    const d = db.data.dias.find(x => x.data === iso); vals.push(d ? +calcDia(d).lucro.toFixed(2) : 0);
  }
  chart('chart7', {
    type: 'bar', data: { labels, datasets: [{ data: vals, backgroundColor: vals.map(v => v >= meta ? '#22c55e' : v >= 0 ? '#ff7a00' : '#ef4444'), borderRadius: 8, maxBarThickness: 34 }] },
    options: { maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: x => brl(x.raw) } } }, scales: { y: { ticks: { callback: v => 'R$' + v } }, x: { grid: { display: false } } } }
  });

  // Alertas manutenção
  const sm = statusManut().slice(0, 4);
  $('#painelAlertas').innerHTML = sm.map(m => `<div class="alert-item ${m.st}"><div class="ai-ico">${m.icon}</div><div class="flex1"><b>${esc(m.nome)}</b><small>${m.falta <= 0 ? `vencido há ${num(-m.falta, 0)} km` : `faltam ${num(m.falta, 0)} km`}</small></div><span class="chip ${m.st}">${Math.round(m.pct * 100)}%</span></div>`).join('')
    || '<p class="muted">Configure sua manutenção.</p>';

  // Fechamento da semana
  $('#painelSemana').innerHTML = fechamentoHtml(sem);
  $('#shareWeek').onclick = () => window.open('https://wa.me/?text=' + encodeURIComponent(fechamentoTxt(sem)), '_blank');
}

function fechamentoHtml(t) {
  return `<div class="week-list">
    <div class="wl"><span>Quanto fez (bruto)</span><b>${brl(t.ganhos)}</b></div>
    <div class="wl"><span>Gasolina</span><b class="neg">− ${brl(t.comb)}</b></div>
    <div class="wl"><span>Outros gastos</span><b class="neg">− ${brl(t.outros)}</b></div>
    <div class="wl"><span>Lucro (no bolso)</span><b class="pos">${brl(t.lucro)}</b></div>
    <div class="wl"><span>Separar p/ manutenção + fixos</span><b style="color:var(--cyan)">− ${brl(t.reservaManut + t.reservaFixo)}</b></div>
    <div class="wl big"><span>Fica pra você, livre</span><b>${brl(t.livre)}</b></div>
  </div>`;
}
function fechamentoTxt(t) {
  return `🏍️ *Fechamento MotoKGestão*\n📅 ${t.dias} dia(s) • ${num(t.km, 0)} km • ${t.entregas} entregas\n\n💰 Fez: ${brl(t.ganhos)}\n⛽ Gasolina: ${brl(t.comb)}\n🧾 Outros: ${brl(t.outros)}\n✅ Lucro: ${brl(t.lucro)}\n🔧 Reserva manutenção/fixos: ${brl(t.reservaManut + t.reservaFixo)}\n🤑 *Livre pra você: ${brl(t.livre)}*\n\nR$/km: ${brl(t.porKm)} • R$/h: ${brl(t.porHora)}`;
}

const kpi = (lbl, val, sub, cls = '') => `<div class="card kpi ${cls}"><small>${lbl}</small><b>${val}</b><div class="sub">${sub}</div></div>`;

// =================== LANÇAR O DIA ===================
let dia = null;

function blankDia(data) { return { id: uid(), data, ganhos: [], comb: [], gastos: [], gorjeta: 0, entregas: 0, km: 0, odoIni: '', odoFim: '', hIni: '', hFim: '', obs: '' }; }

export function openDia(data = isoDay()) {
  const ex = db.data.dias.find(d => d.data === data);
  dia = ex ? structuredClone(ex) : blankDia(data);
  if (!ex) {
    // sugere odômetro inicial = último final
    const odo = odometroAtual(); if (odo) dia.odoIni = odo;
  }
  $('#diaData').value = data;
  fillDia();
}

function fillDia() {
  $('#diaGorjeta').value = dia.gorjeta ? num(dia.gorjeta, 2) : '';
  $('#diaEntregas').value = dia.entregas || '';
  $('#diaOdoIni').value = dia.odoIni || ''; $('#diaOdoFim').value = dia.odoFim || '';
  $('#diaKm').value = dia.km || ''; $('#diaHIni').value = dia.hIni || ''; $('#diaHFim').value = dia.hFim || '';
  $('#diaObs').value = dia.obs || '';
  $('#btnExcluirDia').hidden = !db.data.dias.some(d => d.id === dia.id);
  renderRows();
}

function renderRows() {
  $('#ganhosRows').innerHTML = dia.ganhos.map((g, i) => `<div class="line-row" data-i="${i}">
    <select class="input" data-k="plataforma" style="max-width:150px">${[...new Set([...PLATAFORMAS, 'Rota MotoKLog', g.plataforma])].filter(Boolean).map(p => `<option ${p === g.plataforma ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
    <input class="input money" data-k="valor" inputmode="decimal" placeholder="R$ 0,00" value="${g.valor ? num(g.valor, 2) : ''}">
    <button class="rm" title="remover">✕</button></div>`).join('') || '<p class="muted small">Toque numa plataforma acima para lançar o ganho.</p>';
  $('#combRows').innerHTML = dia.comb.map((g, i) => `<div class="line-row" data-i="${i}">
    <input class="input money" data-k="valor" inputmode="decimal" placeholder="Valor R$" value="${g.valor ? num(g.valor, 2) : ''}">
    <input class="input" data-k="litros" type="number" step="0.01" placeholder="Litros (opcional)" value="${g.litros || ''}">
    <button class="rm">✕</button></div>`).join('') || '<p class="muted small">Ex.: colocou R$ 30 de gasolina → adicione aqui.</p>';
  $('#gastosRows').innerHTML = dia.gastos.map((g, i) => `<div class="line-row" data-i="${i}">
    <select class="input" data-k="categoria" style="max-width:150px">${CATEG_GASTOS.map(p => `<option ${p === g.categoria ? 'selected' : ''}>${p}</option>`).join('')}</select>
    <input class="input money" data-k="valor" inputmode="decimal" placeholder="R$ 0,00" value="${g.valor ? num(g.valor, 2) : ''}">
    <input class="input" data-k="desc" placeholder="descrição" value="${esc(g.desc || '')}">
    <button class="rm">✕</button></div>`).join('') || '<p class="muted small">Lanche, lavagem, peça… toque numa categoria.</p>';
  calcRes();
}

function bindRows(boxSel, arrKey) {
  const box = $(boxSel);
  box.addEventListener('input', e => {
    const row = e.target.closest('.line-row'); if (!row) return;
    const it = dia[arrKey][+row.dataset.i], k = e.target.dataset.k;
    it[k] = k === 'valor' ? parseMoney(e.target.value) : k === 'litros' ? parseFloat(e.target.value) || 0 : e.target.value;
    // litros automáticos a partir do preço
    if (arrKey === 'comb' && k === 'valor' && db.data.cfg.gas > 0) {
      const lit = row.querySelector('[data-k=litros]');
      if (lit && (!lit.value || lit.dataset.auto)) { it.litros = +(it.valor / db.data.cfg.gas).toFixed(2); lit.value = it.litros; lit.dataset.auto = '1'; }
    }
    if (k === 'litros') delete e.target.dataset.auto;
    calcRes();
  });
  box.addEventListener('change', e => { if (e.target.tagName === 'SELECT') e.target.dispatchEvent(new Event('input', { bubbles: true })); });
  box.addEventListener('click', e => {
    if (!e.target.classList.contains('rm')) return;
    dia[arrKey].splice(+e.target.closest('.line-row').dataset.i, 1); renderRows();
  });
}

function readHeader() {
  dia.gorjeta = parseMoney($('#diaGorjeta').value);
  dia.entregas = parseInt($('#diaEntregas').value) || 0;
  dia.odoIni = parseFloat($('#diaOdoIni').value) || ''; dia.odoFim = parseFloat($('#diaOdoFim').value) || '';
  dia.km = parseFloat($('#diaKm').value) || 0;
  dia.hIni = $('#diaHIni').value; dia.hFim = $('#diaHFim').value; dia.obs = $('#diaObs').value;
}

function calcRes() {
  readHeader();
  const r = calcDia(dia), c = db.data.cfg;
  if (dia.odoIni && dia.odoFim && dia.odoFim > dia.odoIni) $('#diaKm').placeholder = num(dia.odoFim - dia.odoIni, 0) + ' (auto)';
  $('#sumGanhos').textContent = brl(r.ganhos); $('#sumComb').textContent = brl(r.comb); $('#sumGastos').textContent = brl(r.outros);
  const el = $('#resLucro'); el.textContent = brl(r.lucro); el.classList.toggle('neg', r.lucro < 0);
  const st = $('#diaStatus');
  const pm = r.lucro / (c.metaDia || 1);
  st.textContent = r.ganhos === 0 ? '—' : pm >= 1 ? '🔥 Meta batida' : pm >= .7 ? 'Quase lá' : r.lucro < 0 ? 'Prejuízo' : 'Dia fraco';
  st.className = 'chip ' + (pm >= 1 ? 'ok' : pm >= .7 ? 'warn' : r.ganhos ? 'bad' : '');
  const g = (l, v, cls = '') => `<div class="rg ${cls}"><small>${l}</small><b>${v}</b></div>`;
  $('#resGrid').innerHTML = [
    g('Bruto', brl(r.ganhos), 'ok'), g('Gastos', brl(r.gastos), 'bad'),
    g('Km rodados', num(r.km, 0) + ' km'), g('Ganho por km', brl(r.porKm), r.km ? (r.porKm >= c.minKm ? 'ok' : 'warn') : ''),
    g('Lucro por hora', r.horas ? brl(r.porHora) : '—', r.horas ? (r.porHora >= c.minHora ? 'ok' : 'warn') : ''), g('Por entrega', r.entregas ? brl(r.porEntrega) : '—'),
    g('Consumo real', r.consumo ? num(r.consumo, 1) + ' km/l' : '—'), g('Horas', r.horas ? num(r.horas, 1) + ' h' : '—')
  ].join('');
  $('#resReserva').innerHTML = r.ganhos ? `🔧 Separe <b>${brl(r.reservaManut + r.reservaFixo)}</b> (desgaste ${brl(r.reservaManut)} + fixos ${brl(r.reservaFixo)}).<br>🤑 Fica livre pra você: <b>${brl(r.livre)}</b>` : 'Lance os ganhos para ver quanto fica livre depois da reserva da moto.';
}

function initDia() {
  $('#platChips').innerHTML = PLATAFORMAS.map(p => `<button data-p="${esc(p)}">+ ${esc(p)}</button>`).join('');
  $('#platChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; dia.ganhos.push({ plataforma: b.dataset.p, valor: 0 }); renderRows(); $$('#ganhosRows .line-row').pop()?.querySelector('[data-k=valor]').focus(); };
  $('#gastoChips').innerHTML = CATEG_GASTOS.map(p => `<button data-p="${p}">+ ${p}</button>`).join('');
  $('#gastoChips').onclick = e => { const b = e.target.closest('button'); if (!b) return; dia.gastos.push({ categoria: b.dataset.p, valor: 0, desc: '' }); renderRows(); $$('#gastosRows .line-row').pop()?.querySelector('[data-k=valor]').focus(); };
  $('#addComb').onclick = () => { dia.comb.push({ valor: 0, litros: 0 }); renderRows(); $$('#combRows .line-row').pop()?.querySelector('[data-k=valor]').focus(); };
  bindRows('#ganhosRows', 'ganhos'); bindRows('#combRows', 'comb'); bindRows('#gastosRows', 'gastos');
  ['#diaGorjeta', '#diaEntregas', '#diaOdoIni', '#diaOdoFim', '#diaKm', '#diaHIni', '#diaHFim', '#diaObs'].forEach(s => $(s).addEventListener('input', calcRes));
  $('#diaData').onchange = e => openDia(e.target.value);
  $('#btnSalvarDia').onclick = () => {
    readHeader();
    dia.ganhos = dia.ganhos.filter(g => g.valor > 0); dia.comb = dia.comb.filter(g => g.valor > 0); dia.gastos = dia.gastos.filter(g => g.valor > 0);
    const r = calcDia(dia);
    if (!r.ganhos && !r.gastos && !r.km) return toast('Lance pelo menos um ganho, gasto ou km', 'bad');
    const i = db.data.dias.findIndex(d => d.id === dia.id || d.data === dia.data);
    if (i >= 0) db.data.dias[i] = dia; else db.data.dias.push(dia);
    if (dia.odoFim && dia.odoFim > (db.data.cfg.odometro || 0)) db.data.cfg.odometro = dia.odoFim;
    save();
    toast(`Dia salvo! Lucro ${brl(r.lucro)}`, 'ok');
    if (r.lucro >= db.data.cfg.metaDia) speak('Meta batida! Mandou bem, piloto.');
    openDia(dia.data);
  };
  $('#btnExcluirDia').onclick = () => {
    if (!confirm('Excluir o lançamento de ' + dayLabel(dia.data) + '?')) return;
    db.data.dias = db.data.dias.filter(d => d.id !== dia.id); save(); toast('Dia excluído'); openDia(dia.data);
  };
}

// =================== RELATÓRIOS ===================
let periodo = 'semana';
export function renderRelatorios() {
  const dias = diasNoPeriodo(periodo);
  const t = sumPeriodo(dias), ck = custoKm(), c = db.data.cfg;
  $('#relKpis').innerHTML = [
    kpi('Quanto fez', brl(t.ganhos), `${t.dias} dia(s) • ${t.entregas} entregas`, 'ok'),
    kpi('Quanto gastou', brl(t.gastos), `gasolina ${brl(t.comb)}`, 'bad'),
    kpi('Lucro', brl(t.lucro), `média ${brl(t.mediaDia)}/dia`, 'hl'),
    kpi('Livre pra você', brl(t.livre), `após reserva de ${brl(t.reservaManut + t.reservaFixo)}`),
    kpi('Km rodados', num(t.km, 0) + ' km', `${brl(t.porKm)} por km`),
    kpi('Lucro por hora', brl(t.porHora), `${num(t.horas, 0)} h no corre`)
  ].join('');

  chart('chartDias', {
    type: 'bar',
    data: {
      labels: dias.map(d => dayLabel(d.data)), datasets: [
        { label: 'Ganhos', data: dias.map(d => calcDia(d).ganhos), backgroundColor: '#22c55e', borderRadius: 6, maxBarThickness: 26 },
        { label: 'Gastos', data: dias.map(d => calcDia(d).gastos), backgroundColor: '#ef4444', borderRadius: 6, maxBarThickness: 26 },
        { label: 'Lucro', data: dias.map(d => calcDia(d).lucro), type: 'line', borderColor: '#ffb000', backgroundColor: '#ffb000', tension: .35, pointRadius: 3 }
      ]
    },
    options: { maintainAspectRatio: false, plugins: { tooltip: { callbacks: { label: x => `${x.dataset.label}: ${brl(x.raw)}` } } }, scales: { x: { grid: { display: false } } } }
  });
  const pl = Object.entries(t.plat).sort((a, b) => b[1] - a[1]);
  chart('chartPlat', { type: 'doughnut', data: { labels: pl.map(x => x[0]), datasets: [{ data: pl.map(x => x[1]), backgroundColor: PALETTE, borderWidth: 0 }] }, options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: x => `${x.label}: ${brl(x.raw)}` } } } } });
  const ct = Object.entries(t.cat).sort((a, b) => b[1] - a[1]);
  chart('chartGastos', { type: 'doughnut', data: { labels: ct.map(x => x[0]), datasets: [{ data: ct.map(x => x[1]), backgroundColor: PALETTE.slice().reverse(), borderWidth: 0 }] }, options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: x => `${x.label}: ${brl(x.raw)}` } } } } });

  // Insights
  const ins = [];
  if (dias.length) {
    const calc = dias.map(d => ({ d, r: calcDia(d) }));
    const best = calc.reduce((a, b) => b.r.lucro > a.r.lucro ? b : a);
    ins.push(['🏆', `Melhor dia: <b>${dayLabel(best.d.data)}</b> com ${brl(best.r.lucro)} de lucro.`]);
    const wd = {}; calc.forEach(({ d, r }) => { const k = new Date(d.data + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long' }); (wd[k] = wd[k] || []).push(r.lucro); });
    const wdBest = Object.entries(wd).map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]).sort((a, b) => b[1] - a[1])[0];
    if (wdBest && Object.keys(wd).length > 2) ins.push(['📅', `Em média, <b>${wdBest[0]}</b> é seu dia mais lucrativo (${brl(wdBest[1])}).`]);
    if (pl.length > 1) ins.push(['📱', `<b>${pl[0][0]}</b> trouxe ${Math.round(pl[0][1] / t.ganhos * 100)}% do seu faturamento.`]);
    if (t.ganhos) ins.push(['⛽', `A gasolina come <b>${Math.round(t.comb / t.ganhos * 100)}%</b> do que você fatura.`]);
    if (t.km) ins.push([t.porKm >= c.minKm ? '✅' : '⚠️', `Você ganhou ${brl(t.porKm)} por km; seu custo real é ${brl(ck.total)}/km → sobra <b>${brl(t.porKm - ck.total)}</b> por km.`]);
    const proj = t.mediaDia * (c.diasMes || 24);
    ins.push(['📈', `Nesse ritmo, o mês fecha em <b>${brl(proj)}</b> de lucro (${c.diasMes} dias de trampo).`]);
  } else ins.push(['ℹ️', 'Sem lançamentos no período. Lance seus dias em "Lançar o dia".']);
  $('#insights').innerHTML = ins.map(([i, t]) => `<div class="insight"><i>${i}</i><div>${t}</div></div>`).join('');

  // Histórico
  const rows = dias.slice().reverse();
  $('#histTable').innerHTML = `<thead><tr><th>Dia</th><th>Bruto</th><th>Gasolina</th><th>Outros</th><th>Lucro</th><th>Km</th><th>R$/km</th><th>Entregas</th><th>Obs</th></tr></thead><tbody>${rows.map(d => {
    const r = calcDia(d);
    return `<tr data-d="${d.data}"><td><b>${dayLabel(d.data)}</b></td><td>${brl(r.ganhos)}</td><td>${brl(r.comb)}</td><td>${brl(r.outros)}</td><td class="${r.lucro >= 0 ? 'pos' : 'neg'}">${brl(r.lucro)}</td><td>${num(r.km, 0)}</td><td>${r.km ? brl(r.porKm) : '—'}</td><td>${r.entregas || '—'}</td><td class="muted">${esc(d.obs || '')}</td></tr>`;
  }).join('')}</tbody>`;
  $('#histTable').onclick = e => { const tr = e.target.closest('tr[data-d]'); if (tr) go('gestao', { data: tr.dataset.d }); };
}

function exportCsv() {
  const dias = diasNoPeriodo(periodo);
  const head = ['data', 'bruto', 'gorjeta', 'gasolina', 'litros', 'outros_gastos', 'lucro', 'km', 'horas', 'entregas', 'r$_km', 'r$_hora', 'obs'];
  const lines = dias.map(d => { const r = calcDia(d); return [d.data, r.ganhos, d.gorjeta || 0, r.comb, r.litros, r.outros, r.lucro, r.km, r.horas.toFixed(2), r.entregas, r.porKm.toFixed(2), r.porHora.toFixed(2), `"${(d.obs || '').replace(/"/g, "'")}"`].join(';'); });
  download(`motokgestao-${periodo}-${isoDay()}.csv`, '\ufeff' + [head.join(';'), ...lines].join('\n').replace(/(\d)\.(\d)/g, '$1,$2'), 'text/csv');
}
function download(name, content, type) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; a.click();
}

// =================== MANUTENÇÃO ===================
export function renderManut() {
  $('#odoAtual').value = odometroAtual() || '';
  $('#manutList').innerHTML = statusManut().map(m => {
    const color = m.st === 'bad' ? 'var(--bad)' : m.st === 'warn' ? 'var(--warn)' : 'var(--ok)';
    return `<div class="card mcard" data-id="${m.id}">
      <h4><span>${m.icon} ${esc(m.nome)}</span><span class="chip ${m.st}">${m.falta <= 0 ? 'VENCIDO' : Math.round(m.pct * 100) + '%'}</span></h4>
      <div class="mbar"><div style="width:${Math.min(100, m.pct * 100)}%;background:${color}"></div></div>
      <div class="mrow"><span>Rodou ${num(m.rodado, 0)} / ${num(m.intervalo, 0)} km</span><span>${m.falta > 0 ? 'faltam ' + num(m.falta, 0) + ' km' : 'passou ' + num(-m.falta, 0) + ' km'}</span></div>
      <div class="mrow mt-s"><span>Última: ${num(m.ultimoKm, 0)} km</span><span>~${brl(m.custo)} • ${brl(m.custo / m.intervalo * 100)}/100km</span></div>
      <div class="macts"><button class="btn sm primary flex1" data-a="fiz">✔ Fiz a troca</button><button class="btn sm ghost" data-a="edit">✎</button></div>
    </div>`;
  }).join('');
  const h = db.data.manutHist.slice().reverse();
  $('#manutHist').innerHTML = h.length ? `<thead><tr><th>Data</th><th>Serviço</th><th>Km</th><th>Valor</th></tr></thead><tbody>${h.map(x => `<tr><td>${new Date(x.at).toLocaleDateString('pt-BR')}</td><td>${esc(x.nome)}</td><td>${num(x.km, 0)}</td><td>${brl(x.valor)}</td></tr>`).join('')}</tbody>` : '<tbody><tr><td class="muted">Nenhum serviço registrado ainda.</td></tr></tbody>';
}

function initManut() {
  $('#odoAtual').onchange = e => { db.data.cfg.odometro = parseFloat(e.target.value) || 0; save(); renderManut(); };
  $('#addManut').onclick = () => manutModal(null);
  $('#manutList').onclick = e => {
    const card = e.target.closest('.mcard'); const a = e.target.closest('button')?.dataset.a; if (!card || !a) return;
    const m = db.data.manut.find(x => x.id === card.dataset.id);
    if (a === 'edit') return manutModal(m);
    openModal(`Registrar: ${m.nome}`, `
      <div class="row gap-s"><div class="field flex1"><label>Km da troca</label><input class="input" id="fKm" type="number" value="${odometroAtual()}"></div>
      <div class="field flex1"><label>Valor pago (R$)</label><input class="input" id="fVal" inputmode="decimal" value="${num(m.custo, 2)}"></div></div>
      <label class="check"><input type="checkbox" id="fGasto" checked> Lançar como gasto de hoje no MotoKGestão</label>
      <button class="btn primary w100 mt" id="fOk">Registrar</button>`, b => {
      $('#fOk', b).onclick = () => {
        const km = parseFloat($('#fKm', b).value) || odometroAtual(), val = parseMoney($('#fVal', b).value);
        m.ultimoKm = km; if (val) m.custo = val;
        db.data.manutHist.push({ id: m.id, nome: m.nome, km, valor: val, at: Date.now() });
        if (km > (db.data.cfg.odometro || 0)) db.data.cfg.odometro = km;
        if ($('#fGasto', b).checked && val) {
          const hoje = isoDay(); let d = db.data.dias.find(x => x.data === hoje);
          if (!d) { d = { id: uid(), data: hoje, ganhos: [], comb: [], gastos: [], gorjeta: 0, entregas: 0, km: 0 }; db.data.dias.push(d); }
          d.gastos.push({ categoria: 'Manutenção', valor: val, desc: m.nome });
        }
        save(); closeModal(); renderManut(); toast(`${m.nome} registrado em ${num(km, 0)} km`, 'ok');
      };
    });
  };
}

function manutModal(m) {
  const novo = !m; m = m || { id: uid(), nome: '', icon: '🔧', intervalo: 5000, ultimoKm: odometroAtual(), custo: 0 };
  openModal(novo ? 'Novo item de manutenção' : 'Editar item', `
    <div class="row gap-s"><div class="field" style="width:80px"><label>Ícone</label><input class="input" id="mIco" value="${m.icon}"></div><div class="field flex1"><label>Nome</label><input class="input" id="mNome" value="${esc(m.nome)}"></div></div>
    <div class="row gap-s"><div class="field flex1"><label>Trocar a cada (km)</label><input class="input" id="mInt" type="number" value="${m.intervalo}"></div><div class="field flex1"><label>Última troca (km)</label><input class="input" id="mUlt" type="number" value="${m.ultimoKm}"></div></div>
    <div class="field"><label>Custo estimado (R$)</label><input class="input" id="mCus" inputmode="decimal" value="${num(m.custo, 2)}"></div>
    <div class="row gap-s mt"><button class="btn primary flex1" id="mOk">Salvar</button>${novo ? '' : '<button class="btn danger ghost" id="mDel">Excluir</button>'}</div>`, b => {
    $('#mOk', b).onclick = () => {
      Object.assign(m, { icon: $('#mIco', b).value || '🔧', nome: $('#mNome', b).value || 'Item', intervalo: parseFloat($('#mInt', b).value) || 1000, ultimoKm: parseFloat($('#mUlt', b).value) || 0, custo: parseMoney($('#mCus', b).value) });
      if (novo) db.data.manut.push(m); save(); closeModal(); renderManut();
    };
    const del = $('#mDel', b); if (del) del.onclick = () => { db.data.manut = db.data.manut.filter(x => x.id !== m.id); save(); closeModal(); renderManut(); };
  });
}

// =================== CALCULADORA ===================
function initCalc() {
  const run = () => {
    const v = parseMoney($('#cValor').value);
    const km = (parseFloat($('#cKmColeta').value) || 0) + (parseFloat($('#cKmEntrega').value) || 0) + (parseFloat($('#cKmVolta').value) || 0);
    const min = parseFloat($('#cMin').value) || 0;
    const esperaMin = parseFloat($('#cEspera').value) || 0;
    const chuva = $('#cChuva').checked, noite = $('#cNoite').checked;
    if (!v || !km) { $('#semVerdict').textContent = 'Preencha valor e km'; return; }
    const ck = custoKm(), c = db.data.cfg;
    const orc = calcOrcamento({ km, paradas: 1, chuva, noite, esperaMin });
    const custo = km * ck.total, lucro = v - custo, rkm = v / km, rh = min ? lucro / (min / 60) : 0;
    let nivel = 'g';
    if (lucro <= 0 || rkm < ck.total * 1.3) nivel = 'r';
    else if (rkm < c.minKm || (min && rh < c.minHora)) nivel = 'y';
    $$('#semaforo .luz').forEach(l => l.classList.toggle('on', l.classList.contains(nivel)));
    const txt = { g: '✅ Vale a pena!', y: '⚠️ Mais ou menos', r: '⛔ Não compensa' }[nivel];
    $('#semVerdict').textContent = txt;
    $('#semVerdict').style.color = { g: 'var(--ok)', y: 'var(--warn)', r: 'var(--bad)' }[nivel];
    const g = (l, val, cls = '') => `<div class="rg ${cls}"><small>${l}</small><b>${val}</b></div>`;
    $('#calcGrid').innerHTML = [
      g('Km total', num(km, 1) + ' km'), g('Custo da moto', brl(custo), 'bad'),
      g('Lucro real', brl(lucro), lucro > 0 ? 'ok' : 'bad'), g('R$ por km', brl(rkm), rkm >= c.minKm ? 'ok' : 'warn'),
      g('Lucro por hora', min ? brl(rh) : '—', min ? (rh >= c.minHora ? 'ok' : 'warn') : ''),
      g('Sua tabela cobraria', brl(orc.total), v >= orc.total ? 'ok' : 'warn')
    ].join('');
    if ($('#cVoz').checked) speak(`${txt.replace(/[^\p{L}\s!]/gu, '')}. Lucro real de ${num(lucro, 2)} reais.`);
  };
  $('#cCalcular').onclick = run;
  ['#cValor', '#cKmColeta', '#cKmEntrega', '#cKmVolta', '#cMin', '#cEspera'].forEach(s => $(s).addEventListener('keydown', e => e.key === 'Enter' && run()));
  ['#cChuva', '#cNoite'].forEach(s => $(s).addEventListener('change', () => { if ($('#cValor').value && ($('#cKmColeta').value || $('#cKmEntrega').value)) run(); }));
}

// =================== CONFIG ===================
export function renderConfig() {
  const c = db.data.cfg;
  $('#cfgNome').value = c.nome || ''; $('#cfgMoto').value = c.moto || ''; $('#cfgConsumo').value = c.consumo || '';
  $('#cfgGas').value = num(c.gas, 2); $('#cfgCidade').value = c.cidade || ''; $('#cfgOdo').value = odometroAtual() || '';
  $('#cfgTempoParada').value = c.tempoParadaMin ?? 3;
  $('#cfgTaxaSaida').value = num(c.taxaSaida ?? 8, 2);
  $('#cfgKmIncluso').value = c.kmIncluso ?? 3;
  $('#cfgCobrarKm').value = num(c.cobrarKm ?? 2.2, 2);
  $('#cfgValorMinimo').value = num(c.valorMinimo ?? 12, 2);
  $('#cfgTaxaParada').value = num(c.taxaParada ?? 4, 2);
  $('#cfgAdicChuva').value = c.adicChuva ?? 25;
  $('#cfgAdicNoite').value = c.adicNoite ?? 20;
  $('#cfgTaxaEspera').value = num(c.taxaEspera ?? 0.5, 2);
  $('#cfgToleranciaEspera').value = c.toleranciaEspera ?? 10;
  $('#cfgMetaDia').value = num(c.metaDia, 2); $('#cfgDiasMes').value = c.diasMes || '';
  $('#cfgMinKm').value = num(c.minKm, 2); $('#cfgMinHora').value = num(c.minHora, 2);
  renderFixos(); renderCustoKm(); renderTabelaSim();
}
function readCfgInputs() {
  const c = db.data.cfg;
  Object.assign(c, {
    nome: $('#cfgNome').value.trim(), moto: $('#cfgMoto').value.trim(), consumo: parseFloat($('#cfgConsumo').value) || 35,
    gas: parseMoney($('#cfgGas').value) || 6, cidade: $('#cfgCidade').value.trim(), odometro: parseFloat($('#cfgOdo').value) || 0,
    tempoParadaMin: parseFloat($('#cfgTempoParada').value) || 3,
    taxaSaida: parseMoney($('#cfgTaxaSaida').value), kmIncluso: parseFloat($('#cfgKmIncluso').value) || 0,
    cobrarKm: parseMoney($('#cfgCobrarKm').value), valorMinimo: parseMoney($('#cfgValorMinimo').value),
    taxaParada: parseMoney($('#cfgTaxaParada').value), adicChuva: parseFloat($('#cfgAdicChuva').value) || 0,
    adicNoite: parseFloat($('#cfgAdicNoite').value) || 0, taxaEspera: parseMoney($('#cfgTaxaEspera').value),
    toleranciaEspera: parseFloat($('#cfgToleranciaEspera').value) || 0,
    metaDia: parseMoney($('#cfgMetaDia').value) || 0, diasMes: parseInt($('#cfgDiasMes').value) || 24,
    minKm: parseMoney($('#cfgMinKm').value), minHora: parseMoney($('#cfgMinHora').value)
  });
}
function renderTabelaSim() {
  const ex = calcOrcamento({ km: 10, paradas: 2 });
  const chuva = calcOrcamento({ km: 10, paradas: 2, chuva: true });
  $('#cfgTabelaSim').textContent = `10 km • 2 paradas = ${brl(ex.total)}`;
  $('#cfgTabelaResumo').innerHTML = `Simulação (10 km, 2 paradas): cobrar <b>${brl(ex.total)}</b> (lucro líquido <b>${brl(ex.lucro)}</b>) • com chuva: <b>${brl(chuva.total)}</b>.`;
}
function renderFixos() {
  const f = db.data.cfg.fixos;
  $('#fixosRows').innerHTML = f.map((x, i) => `<div class="line-row" data-i="${i}"><input class="input" data-k="nome" value="${esc(x.nome)}"><input class="input money" data-k="valor" style="max-width:130px" inputmode="decimal" value="${num(x.valor, 2)}"><button class="rm">✕</button></div>`).join('');
  $('#cfgFixoTotal').textContent = brl(f.reduce((s, x) => s + (Number(x.valor) || 0), 0)) + '/mês';
}
function renderCustoKm() {
  const ck = custoKm();
  $('#cfgCustoKm').innerHTML = `
    <div class="ck"><span>⛽ Combustível</span><b>${brl(ck.comb)}/km</b></div>
    <div class="ck"><span>🔧 Desgaste (óleo, pneus, relação…)</span><b>${brl(ck.desgaste)}/km</b></div>
    <div class="ck"><span>📄 Custos fixos rateados (${num(ck.kmMedio, 0)} km/dia)</span><b>${brl(ck.fixoKm)}/km</b></div>
    <div class="ck total"><span>Custo real</span><b>${brl(ck.total)}/km</b></div>
    <p class="muted small mt-s">Toda corrida que paga menos que isso por km é prejuízo disfarçado. Esse número alimenta a calculadora "Vale a pena?" e o custo das rotas.</p>`;
}
function initConfig() {
  $('#fixosRows').addEventListener('input', e => { const r = e.target.closest('.line-row'); const it = db.data.cfg.fixos[+r.dataset.i]; it[e.target.dataset.k] = e.target.dataset.k === 'valor' ? parseMoney(e.target.value) : e.target.value; $('#cfgFixoTotal').textContent = brl(db.data.cfg.fixos.reduce((s, x) => s + (Number(x.valor) || 0), 0)) + '/mês'; });
  $('#fixosRows').addEventListener('click', e => { if (!e.target.classList.contains('rm')) return; db.data.cfg.fixos.splice(+e.target.closest('.line-row').dataset.i, 1); renderFixos(); });
  $('#addFixo').onclick = () => { db.data.cfg.fixos.push({ nome: 'Novo custo', valor: 0 }); renderFixos(); };
  ['#cfgConsumo', '#cfgGas', '#cfgTaxaSaida', '#cfgKmIncluso', '#cfgCobrarKm', '#cfgValorMinimo', '#cfgTaxaParada', '#cfgAdicChuva', '#cfgAdicNoite', '#cfgTaxaEspera', '#cfgToleranciaEspera'].forEach(s => {
    $(s).addEventListener('input', () => { readCfgInputs(); renderCustoKm(); renderTabelaSim(); });
  });
  $('#btnSalvarCfg').onclick = () => {
    readCfgInputs();
    save(); renderCustoKm(); renderTabelaSim(); toast('Configurações salvas', 'ok');
  };
  $('#btnExport').onclick = () => download(`motoklog-backup-${isoDay()}.json`, JSON.stringify(db.data, null, 2), 'application/json');
  $('#fileImport').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const j = JSON.parse(await f.text()); if (!j.cfg) throw 0; db.data = j; save(); toast('Backup importado', 'ok'); location.reload(); }
    catch { toast('Arquivo inválido', 'bad'); }
  };
  $('#btnDemo').onclick = () => { if (db.data.dias.length && !confirm('Isso substitui seus lançamentos por dados de exemplo. Continuar?')) return; demoData(); toast('Dados de exemplo carregados', 'ok'); go('painel'); };
}

// =================== INIT ===================
export function initGestao(goFn) {
  go = goFn;
  initDia(); initManut(); initCalc(); initConfig();
  seg($('#segPeriodo'), periodo, v => { periodo = v; renderRelatorios(); });
  $('#btnCsv').onclick = exportCsv;
}
