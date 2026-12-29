// ================= MotoKLog — Rotas ilimitadas =================
import { db, save, brl, num, fmtKm, fmtMin, uid, esc, custoKm, calcOrcamento, isoDay, parseMoney } from './store.js';
import { buildMatrix, solve, orderCost, routeLegs } from './optimizer.js';
import { $, $$, toast, openModal, closeModal, debounce, seg, speak } from './ui.js';

let map, layerRoute, layerMarkers, meMarker, watchId = null;
let mapAddMode = false;
let go = () => { };
const tempoParada = () => (Number(db.data.cfg.tempoParadaMin) || 3) * 60;

const R = () => {
  if (!db.data.rotaAtual) db.data.rotaAtual = { start: null, stops: [], legs: null, summary: null, fim: db.data.cfg.fimRota || 'open', crit: db.data.cfg.crit || 'duration' };
  return db.data.rotaAtual;
};

// ---------------- Inicialização ----------------
export function initRotas(goFn) {
  go = goFn;
  const st = R();
  seg($('#segFim'), st.fim, v => { R().fim = v; invalidate(); save(); });
  seg($('#segCrit'), st.crit, v => { R().crit = v; invalidate(); save(); });

  setupSuggest($('#inStart'), $('#sugStart'), p => { R().start = p; $('#inStart').value = p.label; invalidate(); save(); drawMarkers(true); });
  setupSuggest($('#inStop'), $('#sugStop'), p => { addStop(p); $('#inStop').value = ''; }, async txt => {
    // Enter sem escolher sugestão → geocodifica texto livre
    const p = await geocode(txt, false);
    if (p) { addStop({ ...p, label: txt }); $('#inStop').value = ''; } else toast('Endereço não encontrado: ' + txt, 'bad');
  });

  $('#btnGps').onclick = useGps;
  $('#btnBulk').onclick = bulkModal;
  $('#btnClear').onclick = () => { if (!R().stops.length || confirm('Limpar todas as paradas?')) { R().stops = []; invalidate(); save(); render(); } };
  $('#btnMapAdd').onclick = () => toggleMapAdd(!mapAddMode);
  $('#btnMapAddStop').onclick = () => toggleMapAdd(false);
  $('#btnOtimizar').onclick = () => otimizar(true);
  $('#btnCorrida').onclick = iniciarCorrida;
  $('#corridaClose').onclick = fecharCorrida;
  $('#btnRotaMenu').onclick = rotasSalvasModal;
  if (st.start) $('#inStart').value = st.start.label;
}

export function showRotas() {
  if (!map) initMap();
  setTimeout(() => { map.invalidateSize(); }, 60);
  render();
}

function initMap() {
  map = L.map('map', { zoomControl: true, attributionControl: true }).setView([-23.5505, -46.6333], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap | Rotas: OSRM'
  }).addTo(map);
  layerRoute = L.layerGroup().addTo(map);
  layerMarkers = L.layerGroup().addTo(map);
  map.on('click', async e => {
    if (!mapAddMode) return;
    const { lat, lng } = e.latlng;
    const tmp = { lat, lon: lng, label: 'Buscando endereço…' };
    const s = addStop(tmp, false);
    try {
      const r = await fetch(`/api/reverse?lat=${lat}&lon=${lng}`).then(r => r.json());
      s.label = r.label || `${lat.toFixed(5)}, ${lng.toFixed(5)}`; s.sub = r.sub || '';
    } catch { s.label = `${lat.toFixed(5)}, ${lng.toFixed(5)}`; }
    save(); render();
  });
  const st = R();
  if (st.start) map.setView([st.start.lat, st.start.lon], 13);
  else if (navigator.geolocation) navigator.geolocation.getCurrentPosition(p => { if (!R().stops.length) map.setView([p.coords.latitude, p.coords.longitude], 13); }, () => { }, { timeout: 5000 });
}

function toggleMapAdd(on) {
  mapAddMode = on;
  $('#mapAddHint').hidden = !on;
  $('#btnMapAdd').classList.toggle('primary', on);
  if (map) map.getContainer().style.cursor = on ? 'crosshair' : '';
}

// ---------------- Busca / geocodificação ----------------
function bias() {
  if (map) { const c = map.getCenter(); return `&lat=${c.lat.toFixed(4)}&lon=${c.lng.toFixed(4)}`; }
  return '';
}
function withCity(q) {
  const cid = (db.data.cfg.cidade || '').trim();
  if (!cid) return q;
  const base = cid.split(/[-,]/)[0].trim().toLowerCase();
  return q.toLowerCase().includes(base) ? q : `${q}, ${cid}`;
}
async function geocode(q, fast) {
  try {
    const r = await fetch(`/api/geocode?q=${encodeURIComponent(withCity(q))}${fast ? '&fast=1' : ''}${bias()}`).then(r => r.json());
    return r[0] || null;
  } catch { return null; }
}

function setupSuggest(input, box, onPick, onEnterFree) {
  let items = [], sel = -1;
  const show = () => {
    box.innerHTML = items.map((it, i) => `<div data-i="${i}" class="${i === sel ? 'sel' : ''}"><b>${esc(it.label)}</b><small>${esc(it.sub || '')}</small></div>`).join('');
    box.classList.toggle('on', items.length > 0);
  };
  const fetchSug = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 3) { items = []; show(); return; }
    try { items = await fetch(`/api/suggest?q=${encodeURIComponent(q)}${bias()}`).then(r => r.json()); } catch { items = []; }
    sel = -1; show();
  }, 280);
  input.addEventListener('input', fetchSug);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); show(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(-1, sel - 1); show(); e.preventDefault(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (sel >= 0 && items[sel]) { onPick(items[sel]); items = []; show(); }
      else if (input.value.trim() && onEnterFree) { onEnterFree(input.value.trim()); items = []; show(); }
      else if (items[0]) { onPick(items[0]); items = []; show(); }
    } else if (e.key === 'Escape') { items = []; show(); }
  });
  box.addEventListener('mousedown', e => { const d = e.target.closest('[data-i]'); if (!d) return; e.preventDefault(); onPick(items[+d.dataset.i]); items = []; show(); });
  input.addEventListener('blur', () => setTimeout(() => { items = []; show(); }, 150));
}

function useGps() {
  if (!navigator.geolocation) return toast('GPS indisponível neste dispositivo', 'bad');
  toast('Pegando sua localização…');
  navigator.geolocation.getCurrentPosition(async p => {
    const lat = p.coords.latitude, lon = p.coords.longitude;
    let label = 'Minha localização';
    try { const r = await fetch(`/api/reverse?lat=${lat}&lon=${lon}`).then(r => r.json()); label = r.label || label; } catch { }
    R().start = { lat, lon, label, gps: true };
    $('#inStart').value = label;
    invalidate(); save(); drawMarkers(true);
  }, () => toast('Não consegui acessar o GPS. Digite o endereço de saída.', 'bad'), { enableHighAccuracy: true, timeout: 10000 });
}

// ---------------- Paradas ----------------
function addStop(p, rerender = true) {
  const s = { id: uid(), label: p.label, sub: p.sub || '', lat: p.lat, lon: p.lon, cliente: p.cliente || '', tel: p.tel || '', valor: p.valor || 0, obs: p.obs || '', prio: false, status: 'pending', geo: p.lat != null ? 'ok' : 'pending' };
  R().stops.push(s);
  invalidate();
  if (rerender) { save(); render(); if (s.lat != null && map && R().stops.length === 1 && !R().start) map.setView([s.lat, s.lon], 14); }
  return s;
}

function invalidate() {
  const st = R();
  st.legs = null; st.summary = null;
  $('#btnCorrida').disabled = true;
  if (layerRoute) layerRoute.clearLayers();
}

function bulkModal() {
  openModal('Colar lista de endereços', `
    <p class="muted small" style="margin-bottom:10px">Um endereço por linha — <b>sem limite</b>. Opcional: <code>endereço ; cliente ; valor ; telefone</code></p>
    <textarea class="input" id="bulkTxt" placeholder="Rua Augusta, 1500 ; Maria ; 12,00 ; 11999990000&#10;Av. Paulista, 900&#10;Rua Vergueiro 3000 - Vila Mariana"></textarea>
    <div class="row gap-s mt"><button class="btn primary flex1" id="bulkGo">Adicionar e localizar</button></div>
    <div class="muted small mt-s" id="bulkProg"></div>`, body => {
    $('#bulkGo', body).onclick = async () => {
      const lines = $('#bulkTxt', body).value.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      if (!lines.length) return;
      $('#bulkGo', body).disabled = true;
      const novos = lines.map(l => {
        const [addr, cliente, valor, tel] = l.split(/\s*[;|\t]\s*/);
        return addStop({ label: addr, cliente: cliente || '', valor: parseMoney(valor), tel: tel || '' }, false);
      });
      render();
      let ok = 0, i = 0;
      const prog = $('#bulkProg', body);
      const worker = async () => {
        while (i < novos.length) {
          const s = novos[i++];
          const g = await geocode(s.label, true);
          if (g) { s.lat = g.lat; s.lon = g.lon; s.sub = g.label; s.geo = 'ok'; ok++; } else s.geo = 'err';
          if (prog) prog.textContent = `Localizando ${ok + novos.filter(x => x.geo === 'err').length}/${novos.length}…`;
          render();
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
      save(); render(); fitAll();
      const err = novos.filter(s => s.geo === 'err').length;
      toast(`${ok} paradas localizadas${err ? ` • ${err} não encontradas (edite em vermelho)` : ''}`, err ? 'bad' : 'ok');
      closeModal();
    };
  });
}

function editStopModal(s) {
  openModal('Editar parada', `
    <div class="field"><label>Endereço</label><input class="input" id="eAddr" value="${esc(s.label)}"></div>
    <div class="row gap-s"><div class="field flex1"><label>Cliente</label><input class="input" id="eCli" value="${esc(s.cliente)}"></div>
    <div class="field flex1"><label>Telefone</label><input class="input" id="eTel" value="${esc(s.tel)}" inputmode="tel"></div></div>
    <div class="row gap-s"><div class="field flex1"><label>Valor da entrega (R$)</label><input class="input" id="eVal" value="${s.valor ? num(s.valor, 2) : ''}" inputmode="decimal"></div>
    <div class="field flex1"><label>Observação</label><input class="input" id="eObs" value="${esc(s.obs)}" placeholder="apto, portaria…"></div></div>
    <label class="check"><input type="checkbox" id="ePrio" ${s.prio ? 'checked' : ''}> ★ Prioridade (entregar antes das outras)</label>
    <div class="row gap-s mt"><button class="btn primary flex1" id="eSave">Salvar</button></div>`, body => {
    $('#eSave', body).onclick = async () => {
      const addr = $('#eAddr', body).value.trim();
      if (addr !== s.label || s.geo !== 'ok') {
        const g = await geocode(addr, false);
        if (g) { s.lat = g.lat; s.lon = g.lon; s.sub = g.label; s.geo = 'ok'; } else { toast('Endereço não localizado — arraste o pin no mapa ou tente outro texto', 'bad'); s.geo = 'err'; }
        s.label = addr; invalidate();
      }
      s.cliente = $('#eCli', body).value.trim(); s.tel = $('#eTel', body).value.trim();
      s.valor = parseMoney($('#eVal', body).value); s.obs = $('#eObs', body).value.trim();
      if (s.prio !== $('#ePrio', body).checked) { s.prio = !s.prio; invalidate(); }
      save(); render(); closeModal();
    };
  });
}

// ---------------- Render ----------------
export function render() {
  const st = R();
  const list = $('#stopsList');
  $('#stopCount').textContent = st.stops.length;
  list.innerHTML = st.stops.map((s, i) => {
    const leg = st.legs && st.legs[i];
    return `<li class="stop ${s.prio ? 'prio' : ''} ${s.status !== 'pending' ? 'done' : ''} ${s.geo === 'pending' ? 'pending-geo' : ''} ${s.geo === 'err' ? 'err' : ''}" draggable="true" data-id="${s.id}">
      <div class="st-num">${s.status === 'done' ? '✓' : s.status === 'fail' ? '✕' : i + 1}</div>
      <div class="st-body">
        <div class="st-addr" title="${esc(s.label)}">${esc(s.label)}</div>
        <div class="st-meta">
          ${s.geo === 'pending' ? '<span>localizando…</span>' : s.geo === 'err' ? '<span style="color:#ff8080">não encontrado — toque em ✎</span>' : ''}
          ${s.cliente ? `<span>👤 ${esc(s.cliente)}</span>` : ''}
          ${s.valor ? `<span class="val">${brl(s.valor)}</span>` : ''}
          ${leg ? `<span class="leg">➤ ${fmtKm(leg.distance)} • ${fmtMin(leg.duration)}</span>` : ''}
        </div>
      </div>
      <div class="st-acts">
        ${leg ? `<button data-a="caminho" title="Melhor caminho até aqui">🧭</button>` : ''}
        <button data-a="prio" class="${s.prio ? 'on' : ''}" title="Prioridade">★</button>
        <button data-a="edit" title="Editar">✎</button>
        <button data-a="del" title="Remover">✕</button>
      </div></li>`;
  }).join('');

  list.onclick = e => {
    const li = e.target.closest('.stop'); if (!li) return;
    const s = st.stops.find(x => x.id === li.dataset.id);
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'del') { st.stops = st.stops.filter(x => x !== s); invalidate(); save(); render(); }
    else if (a === 'edit') editStopModal(s);
    else if (a === 'prio') { s.prio = !s.prio; invalidate(); save(); render(); }
    else if (a === 'caminho') caminhoModal(st.stops.indexOf(s));
    else if (s.lat != null && map) { map.setView([s.lat, s.lon], 16); }
  };
  setupDrag(list);
  drawMarkers();
  renderSummary();
  $('#btnCorrida').disabled = !st.legs;
}

function setupDrag(list) {
  let dragId = null;
  list.ondragstart = e => { const li = e.target.closest('.stop'); dragId = li?.dataset.id; li?.classList.add('dragging'); };
  list.ondragend = e => { e.target.closest('.stop')?.classList.remove('dragging'); };
  list.ondragover = e => { e.preventDefault(); $$('.stop', list).forEach(x => x.classList.remove('over')); e.target.closest('.stop')?.classList.add('over'); };
  list.ondrop = e => {
    e.preventDefault();
    const tgt = e.target.closest('.stop'); if (!tgt || !dragId || tgt.dataset.id === dragId) return;
    const st = R();
    const from = st.stops.findIndex(s => s.id === dragId), to = st.stops.findIndex(s => s.id === tgt.dataset.id);
    const [m] = st.stops.splice(from, 1); st.stops.splice(to, 0, m);
    invalidate(); save(); render();
    toast('Ordem manual. Toque em "Traçar nesta ordem" ou otimize de novo.');
    $('#routeSummary').hidden = false;
    $('#routeSummary').innerHTML = `<button class="btn w100" id="btnTracar">🧭 Traçar nesta ordem</button>`;
    $('#btnTracar').onclick = () => otimizar(false);
  };
}

function pinIcon(txt, cls = '') {
  return L.divIcon({ className: '', html: `<div class="pin ${cls}"><span>${txt}</span></div>`, iconSize: [30, 30], iconAnchor: [15, 30], popupAnchor: [0, -28] });
}

function drawMarkers(center = false) {
  if (!map) return;
  layerMarkers.clearLayers();
  const st = R();
  if (st.start) {
    L.marker([st.start.lat, st.start.lon], { icon: pinIcon('S', 'start'), zIndexOffset: 1000 }).bindPopup(`<b>Saída</b><br>${esc(st.start.label)}`).addTo(layerMarkers);
    if (center) map.setView([st.start.lat, st.start.lon], 14);
  }
  st.stops.forEach((s, i) => {
    if (s.lat == null) return;
    const cls = [s.status !== 'pending' ? 'done' : '', s.prio ? 'prio' : '', corridaIdx === i ? 'cur' : ''].join(' ');
    const m = L.marker([s.lat, s.lon], { icon: pinIcon(s.status === 'done' ? '✓' : i + 1, cls), draggable: true })
      .bindPopup(`<b>${i + 1}. ${esc(s.label)}</b>${s.cliente ? '<br>👤 ' + esc(s.cliente) : ''}${s.valor ? '<br>💰 ' + brl(s.valor) : ''}<br><a href="${wazeUrl(s)}" target="_blank" style="color:#ffb000">Waze</a> • <a href="${gmapsUrl(s)}" target="_blank" style="color:#ffb000">Google Maps</a>`)
      .addTo(layerMarkers);
    m.on('dragend', () => { const ll = m.getLatLng(); s.lat = ll.lat; s.lon = ll.lng; s.geo = 'ok'; invalidate(); save(); render(); });
  });
}

function fitAll() {
  if (!map) return;
  const st = R();
  const pts = [st.start, ...st.stops].filter(p => p && p.lat != null).map(p => [p.lat, p.lon]);
  if (pts.length) map.fitBounds(pts, { padding: [50, 50], maxZoom: 15 });
}

function drawRoute() {
  layerRoute.clearLayers();
  const st = R(); if (!st.legs) return;
  const all = st.legs.flatMap(l => l.coords);
  L.polyline(all, { color: '#ff7a00', weight: 11, opacity: .18 }).addTo(layerRoute);
  st.legs.forEach((lg, i) => {
    const done = st.stops[i] && st.stops[i].status !== 'pending';
    L.polyline(lg.coords, { color: done ? '#555' : (i % 2 ? '#ffb000' : '#ff7a00'), weight: 5, opacity: .95, dashArray: lg.approx ? '6 8' : null }).addTo(layerRoute);
  });
}

function renderSummary() {
  const st = R(), box = $('#routeSummary');
  if (!st.summary) { if (!$('#btnTracar')) box.hidden = true; return; }
  const s = st.summary;
  const orc = calcOrcamento({ km: s.dist / 1000, paradas: s.paradas || 1 });
  const valMostrar = s.receita || orc.total;
  const lucroMostrar = valMostrar - s.custo;
  box.hidden = false;
  box.innerHTML = `
    <div class="rs-grid">
      <div><small>Distância</small><b>${fmtKm(s.dist)}</b></div>
      <div><small>Tempo</small><b>${fmtMin(s.dur)}</b></div>
      <div><small>Custo moto</small><b>${brl(s.custo)}</b></div>
      <div><small>${s.receita ? 'Lucro' : 'Tabela'}</small><b style="color:${lucroMostrar >= 0 ? 'var(--ok)' : 'var(--bad)'}">${s.receita ? brl(lucroMostrar) : brl(orc.total)}</b></div>
    </div>
    ${s.economiaKm > 50 ? `<div class="rs-save">⚡ Economizou <b>${fmtKm(s.economiaKm)}</b> e <b>${fmtMin(s.economiaSeg)}</b> vs. a ordem digitada (≈ ${brl(s.economiaKm / 1000 * custoKm().total)})</div>` : ''}
    ${s.approx ? `<div class="rs-save" style="color:#9fdfff">ℹ Parte das distâncias foi estimada (lista muito grande ou servidor de rotas ocupado).</div>` : ''}
    <div class="rs-links">
      <button class="btn sm" id="rsOrc">💬 Orçamento</button>
      <button class="btn sm" id="rsMaps">Google Maps</button>
      <button class="btn sm" id="rsZap">WhatsApp</button>
      <button class="btn sm" id="rsSave">Salvar</button>
    </div>`;
  $('#rsOrc').onclick = orcamentoModal;
  $('#rsMaps').onclick = mapsModal;
  $('#rsZap').onclick = shareZap;
  $('#rsSave').onclick = salvarRota;
}

function orcamentoModal() {
  const s = R().summary; if (!s) return;
  const km = s.dist / 1000, paradas = s.paradas || 1;
  openModal('Orçamento pela sua tabela', `
    <p class="muted small">Rota de <b>${fmtKm(s.dist)}</b> • <b>${paradas}</b> parada(s) • custo da moto ${brl(s.custo)}</p>
    <div class="row gap-s wrap mt-s">
      <label class="check"><input type="checkbox" id="oChuva"> 🌧️ Chuva (+${db.data.cfg.adicChuva || 0}%)</label>
      <label class="check"><input type="checkbox" id="oNoite"> 🌙 Noturno (+${db.data.cfg.adicNoite || 0}%)</label>
      <div class="field" style="width:110px;margin:0"><label>Espera (min)</label><input class="input" id="oEspera" type="number" value="0"></div>
    </div>
    <div class="result-big" style="padding:14px 0 8px"><small>Valor a cobrar do cliente</small><b id="oTotal">R$ 0,00</b></div>
    <div class="res-grid" id="oDet"></div>
    <div class="row gap-s mt">
      <button class="btn primary flex1" id="oZap">Enviar no WhatsApp</button>
      <button class="btn" id="oCopy">Copiar</button>
    </div>`, b => {
    const calc = () => {
      const chuva = $('#oChuva', b).checked, noite = $('#oNoite', b).checked, esperaMin = parseFloat($('#oEspera', b).value) || 0;
      const o = calcOrcamento({ km, paradas, chuva, noite, esperaMin });
      $('#oTotal', b).textContent = brl(o.total);
      const g = (l, v, cls = '') => `<div class="rg ${cls}"><small>${l}</small><b>${v}</b></div>`;
      $('#oDet', b).innerHTML = [
        g('Saída + km', brl(o.base)), g('Paradas extras', brl(o.extrasParadas)),
        g('Espera', brl(o.esperaCobrada)), g('Seu lucro líquido', brl(o.lucro), o.lucro >= 0 ? 'ok' : 'bad')
      ].join('');
      return { o, chuva, noite, esperaMin };
    };
    const msg = () => {
      const { o, chuva, noite } = calc();
      const adics = [chuva ? 'chuva' : '', noite ? 'noturno' : ''].filter(Boolean).join(' + ');
      return `🏍️ *Orçamento de entrega — ${db.data.cfg.nome || 'MotoKLog'}*\n📍 ${paradas} parada(s) • ${fmtKm(s.dist)}\n💰 *Valor: ${brl(o.total)}*${adics ? ` (inclui adicional ${adics})` : ''}\n⏱ Tempo estimado: ${fmtMin(s.dur)}`;
    };
    ['#oChuva', '#oNoite', '#oEspera'].forEach(sel => $(sel, b).addEventListener('input', calc));
    ['#oChuva', '#oNoite'].forEach(sel => $(sel, b).addEventListener('change', calc));
    $('#oZap', b).onclick = () => window.open('https://wa.me/?text=' + encodeURIComponent(msg()), '_blank');
    $('#oCopy', b).onclick = () => { navigator.clipboard?.writeText(msg()); toast('Orçamento copiado!', 'ok'); };
    calc();
  });
}

// ---------------- Otimização ----------------
async function otimizar(doOptimize = true) {
  const st = R();
  const pend = st.stops.filter(s => s.status === 'pending');
  if (pend.some(s => s.geo === 'pending')) return toast('Aguarde terminar de localizar os endereços…');
  const valid = pend.filter(s => s.geo === 'ok' && s.lat != null);
  const bad = pend.length - valid.length;
  if (!valid.length) return toast('Adicione pelo menos uma parada', 'bad');
  let start = st.start;
  if (!start) {
    // sem saída: tenta GPS rapidamente, senão usa a primeira parada
    start = await new Promise(res => {
      if (!navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(p => res({ lat: p.coords.latitude, lon: p.coords.longitude, label: 'Minha localização', gps: true }), () => res(null), { timeout: 6000 });
    });
    if (start) { st.start = start; $('#inStart').value = start.label; }
  }
  let fixedFirst = false;
  if (!start) { start = valid[0]; fixedFirst = true; toast('Sem saída definida: usando a 1ª parada como início'); }

  const prog = (t) => { $('#mapProgress').hidden = false; $('#mapProgressTxt').textContent = t; };
  $('#btnOtimizar').disabled = true;
  try {
    const nodes = fixedFirst ? valid.slice(1) : valid;
    const points = [start, ...nodes];
    let ordered = nodes, approx = false, baseline = null;
    if (doOptimize && nodes.length > 1) {
      prog(`Medindo ruas entre ${points.length} pontos…`);
      const m = await buildMatrix(points, (d, t) => prog(`Medindo ruas… ${Math.round(d / t * 100)}%`));
      approx = m.approx;
      const M = st.crit === 'distance' ? m.dist : m.dur;
      prog(`Calculando a melhor ordem de ${nodes.length} paradas…`);
      await new Promise(r => setTimeout(r, 30));
      const prio = new Set(); nodes.forEach((s, i) => s.prio && prio.add(i + 1));
      const ident = nodes.map((_, i) => i + 1);
      baseline = { dist: orderCost(m.dist, m.n, ident, st.fim), dur: orderCost(m.dur, m.n, ident, st.fim) };
      const order = solve(M, m.n, { fim: st.fim, prio });
      ordered = order.map(i => nodes[i - 1]);
    }
    // reorganiza: concluídas primeiro (histórico), depois [fixedFirst], ordem otimizada, depois inválidas
    const done = st.stops.filter(s => s.status !== 'pending');
    const invalid = pend.filter(s => !(s.geo === 'ok' && s.lat != null));
    st.stops = [...done, ...(fixedFirst ? [valid[0]] : []), ...ordered, ...invalid];

    prog('Traçando o melhor caminho para cada parada…');
    const seq = [start, ...ordered]; if (st.fim === 'return' && !fixedFirst) seq.push(start);
    if (fixedFirst && st.fim === 'return') seq.push(start);
    const legs = await routeLegs(seq, (d, t) => prog(`Traçando caminhos… ${d}/${t}`));
    // mapeia legs para índice das paradas
    const legsByStop = new Array(st.stops.length).fill(null);
    const offset = done.length + (fixedFirst ? 1 : 0);
    ordered.forEach((_, i) => legsByStop[offset + i] = legs[i]);
    st.legs = legsByStop;
    st.returnLeg = (st.fim === 'return') ? legs[legs.length - 1] : null;
    const dist = legs.reduce((s, l) => s + l.distance, 0);
    const tp = tempoParada();
    const dur = legs.reduce((s, l) => s + l.duration, 0) + ordered.length * tp;
    const receita = st.stops.filter(s => s.status === 'pending').reduce((s, x) => s + (Number(x.valor) || 0), 0);
    st.summary = {
      dist, dur, custo: dist / 1000 * custoKm().total, receita, approx: approx || legs.some(l => l.approx),
      economiaKm: baseline ? Math.max(0, baseline.dist - dist) : 0,
      economiaSeg: baseline ? Math.max(0, baseline.dur + ordered.length * tp - dur) : 0,
      paradas: ordered.length, at: Date.now()
    };
    save(); render(); drawRoute(); fitAll();
    toast(doOptimize ? `Rota otimizada: ${ordered.length} paradas • ${fmtKm(dist)}` : 'Caminho traçado na sua ordem', 'ok');
    if (bad) toast(`${bad} parada(s) sem localização ficaram de fora`, 'bad');
  } catch (e) {
    console.error(e); toast('Falha ao calcular rota: ' + e.message, 'bad');
  } finally { $('#mapProgress').hidden = true; $('#btnOtimizar').disabled = false; }
}

// ---------------- Caminho por parada ----------------
function caminhoModal(i) {
  const st = R(), s = st.stops[i], lg = st.legs[i];
  const prev = i > 0 ? st.stops[i - 1].label : (st.start?.label || 'Saída');
  openModal(`Melhor caminho até a parada ${i + 1}`, `
    <p class="muted small">De: <b>${esc(prev)}</b><br>Para: <b>${esc(s.label)}</b></p>
    <div class="cc-meta mt-s"><span>📏 <b>${fmtKm(lg.distance)}</b></span><span>⏱ <b>${fmtMin(lg.duration)}</b></span><span>💸 <b>${brl(lg.distance / 1000 * custoKm().total)}</b></span></div>
    <div class="steps-list" style="max-height:340px">${lg.steps.map(x => `<div><i>${x.ico}</i><span>${esc(x.txt)}</span><em>${x.dist > 0 ? fmtKm(x.dist) : ''}</em></div>`).join('')}</div>
    <div class="cc-nav mt-s"><a class="btn" href="${wazeUrl(s)}" target="_blank">Waze</a><a class="btn" href="${gmapsUrl(s)}" target="_blank">Maps</a><button class="btn" id="cmZoom">Ver no mapa</button></div>`, b => {
    $('#cmZoom', b).onclick = () => { closeModal(); map.fitBounds(lg.coords, { padding: [60, 60] }); };
  });
}

const wazeUrl = s => `https://waze.com/ul?ll=${s.lat},${s.lon}&navigate=yes`;
const gmapsUrl = s => `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lon}&travelmode=two-wheeler`;

function mapsChunks() {
  const st = R();
  const pts = [st.start, ...st.stops.filter(s => s.status === 'pending' && s.lat != null)];
  if (st.fim === 'return') pts.push(st.start);
  const out = [];
  for (let i = 0; i < pts.length - 1; i += 9) {
    const seg = pts.slice(i, Math.min(pts.length, i + 10));
    const o = seg[0], d = seg[seg.length - 1], w = seg.slice(1, -1);
    out.push({ de: i, ate: i + seg.length - 1, url: `https://www.google.com/maps/dir/?api=1&origin=${o.lat},${o.lon}&destination=${d.lat},${d.lon}${w.length ? '&waypoints=' + w.map(p => `${p.lat},${p.lon}`).join('%7C') : ''}&travelmode=two-wheeler` });
  }
  return out;
}

function mapsModal() {
  const ch = mapsChunks();
  openModal('Abrir no Google Maps', `<p class="muted small" style="margin-bottom:12px">O Google Maps aceita até 10 pontos por vez — dividimos sua rota em trechos na ordem otimizada.</p>
    ${ch.map((c, k) => `<a class="btn w100" style="margin-bottom:8px" target="_blank" href="${c.url}">Trecho ${k + 1}: paradas ${c.de || 'S'} → ${c.ate}</a>`).join('')}`);
}

function shareZap() {
  const st = R();
  const pend = st.stops.filter(s => s.status === 'pending' && s.lat != null);
  const txt = `🏍️ *Rota MotoKLog* — ${pend.length} paradas • ${fmtKm(st.summary.dist)} • ${fmtMin(st.summary.dur)}\n\n` +
    pend.map((s, i) => `${i + 1}. ${s.label}${s.cliente ? ' (' + s.cliente + ')' : ''}\n   ${gmapsUrl(s)}`).join('\n');
  window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank');
}

// ---------------- Rotas salvas ----------------
function salvarRota() {
  const nome = prompt('Nome da rota:', `Rota ${new Date().toLocaleDateString('pt-BR')} (${R().stops.length} paradas)`);
  if (!nome) return;
  db.data.rotas.unshift({ id: uid(), nome, at: Date.now(), start: R().start, stops: R().stops.map(s => ({ ...s, status: 'pending' })), fim: R().fim, crit: R().crit });
  db.data.rotas = db.data.rotas.slice(0, 50);
  save(); toast('Rota salva', 'ok');
}

function rotasSalvasModal() {
  const rs = db.data.rotas;
  openModal('Rotas salvas', rs.length ? rs.map(r => `<div class="saved-route" data-id="${r.id}"><div><b>${esc(r.nome)}</b><br><small class="muted">${r.stops.length} paradas • ${new Date(r.at).toLocaleString('pt-BR')}</small></div><button class="btn sm ghost danger" data-del="${r.id}">✕</button></div>`).join('') : '<p class="muted">Nenhuma rota salva ainda. Otimize uma rota e toque em "Salvar rota".</p>', b => {
    b.onclick = e => {
      const del = e.target.closest('[data-del]');
      if (del) { db.data.rotas = db.data.rotas.filter(r => r.id !== del.dataset.del); save(); rotasSalvasModal(); return; }
      const it = e.target.closest('.saved-route'); if (!it) return;
      const r = db.data.rotas.find(x => x.id === it.dataset.id);
      db.data.rotaAtual = { start: r.start, stops: structuredClone(r.stops), legs: null, summary: null, fim: r.fim, crit: r.crit };
      $('#inStart').value = r.start?.label || '';
      save(); closeModal(); render(); fitAll(); toast('Rota carregada — toque em Otimizar');
    };
  });
}

// ---------------- Modo corrida ----------------
let corridaIdx = -1;
function nextPending() { return R().stops.findIndex(s => s.status === 'pending' && s.lat != null); }

function iniciarCorrida() {
  corridaIdx = nextPending();
  if (corridaIdx < 0) return toast('Nenhuma parada pendente');
  $('#corrida').hidden = false;
  if (navigator.geolocation && watchId == null) {
    watchId = navigator.geolocation.watchPosition(p => {
      const ll = [p.coords.latitude, p.coords.longitude];
      if (!meMarker) meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), zIndexOffset: 2000 }).addTo(map);
      else meMarker.setLatLng(ll);
    }, () => { }, { enableHighAccuracy: true });
  }
  renderCorrida();
}

function fecharCorrida() {
  $('#corrida').hidden = true; corridaIdx = -1;
  if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  render(); drawRoute();
}

function renderCorrida() {
  const st = R();
  const total = st.stops.filter(s => s.lat != null).length;
  const feitas = st.stops.filter(s => s.status !== 'pending').length;
  $('#corridaBar').style.width = (feitas / Math.max(1, total) * 100) + '%';
  $('#corridaCount').textContent = `${feitas}/${total}`;
  const card = $('#corridaCard');
  if (corridaIdx < 0) {
    const ent = st.stops.filter(s => s.status === 'done');
    const valor = ent.reduce((a, s) => a + (Number(s.valor) || 0), 0);
    speak('Rota finalizada. Boa, piloto!');
    card.innerHTML = `<div class="cc-label">Rota finalizada 🏁</div>
      <div class="cc-addr">${ent.length} entregas concluídas</div>
      <div class="cc-meta"><span>📏 <b>${fmtKm(st.summary?.dist || 0)}</b></span>${valor ? `<span>💰 <b>${brl(valor)}</b></span>` : ''}</div>
      <button class="btn primary big w100" id="ccReg">Registrar no MotoKGestão</button>
      <button class="btn w100 mt-s" id="ccFim">Fechar</button>`;
    $('#ccReg').onclick = () => registrarNoDia(ent.length, (st.summary?.dist || 0) / 1000, valor);
    $('#ccFim').onclick = fecharCorrida;
    return;
  }
  const s = st.stops[corridaIdx], lg = st.legs?.[corridaIdx];
  drawMarkers();
  map.setView([s.lat, s.lon], 15);
  card.innerHTML = `
    <div class="cc-label">Próxima parada • ${corridaIdx + 1}${s.prio ? ' • ★ prioridade' : ''}</div>
    <div class="cc-addr">${esc(s.label)}</div>
    <div class="cc-meta">${lg ? `<span>📏 <b>${fmtKm(lg.distance)}</b></span><span>⏱ <b>${fmtMin(lg.duration)}</b></span>` : ''}${s.cliente ? `<span>👤 <b>${esc(s.cliente)}</b></span>` : ''}${s.valor ? `<span>💰 <b>${brl(s.valor)}</b></span>` : ''}</div>
    ${s.obs ? `<p class="muted small" style="margin-bottom:10px">📝 ${esc(s.obs)}</p>` : ''}
    <div class="cc-nav">
      <a class="btn" href="${wazeUrl(s)}" target="_blank">Waze</a>
      <a class="btn" href="${gmapsUrl(s)}" target="_blank">Maps</a>
      ${s.tel ? `<a class="btn" href="https://wa.me/55${s.tel.replace(/\D/g, '').replace(/^55/, '')}?text=${encodeURIComponent('Olá! Sou o entregador, estou a caminho 🏍️')}" target="_blank">Zap</a>` : `<button class="btn" id="ccReot">Reotimizar</button>`}
    </div>
    ${lg ? `<details><summary class="muted small" style="cursor:pointer">🧭 Melhor caminho (${lg.steps.length} instruções)</summary><div class="steps-list">${lg.steps.map(x => `<div><i>${x.ico}</i><span>${esc(x.txt)}</span><em>${x.dist > 0 ? fmtKm(x.dist) : ''}</em></div>`).join('')}</div></details>` : ''}
    <div class="cc-done mt-s">
      <button class="btn ok big" id="ccOk">✓ Entregue</button>
      <button class="btn big danger" id="ccFail">✕ Falhou</button>
    </div>`;
  speak(`Próxima parada: ${s.label}. ${lg ? fmtKm(lg.distance).replace('km', 'quilômetros') : ''}`);
  $('#ccOk').onclick = () => marcar('done');
  $('#ccFail').onclick = () => marcar('fail');
  const re = $('#ccReot'); if (re) re.onclick = reotimizarDaqui;
}

function marcar(status) {
  const st = R();
  st.stops[corridaIdx].status = status;
  st.stops[corridaIdx].at = Date.now();
  save();
  corridaIdx = nextPending();
  render(); drawRoute(); renderCorrida();
}

async function reotimizarDaqui() {
  const pos = await new Promise(res => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => res(p), () => res(null), { timeout: 8000, enableHighAccuracy: true }) : res(null));
  if (!pos) return toast('Sem GPS — não dá pra reotimizar a partir daqui', 'bad');
  R().start = { lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'Posição atual', gps: true };
  $('#inStart').value = 'Posição atual';
  await otimizar(true);
  corridaIdx = nextPending(); renderCorrida();
}

function registrarNoDia(entregas, km, valor) {
  const hoje = isoDay();
  let d = db.data.dias.find(x => x.data === hoje);
  if (!d) { d = { id: uid(), data: hoje, ganhos: [], comb: [], gastos: [], gorjeta: 0, entregas: 0, km: 0 }; db.data.dias.push(d); }
  d.entregas = (Number(d.entregas) || 0) + entregas;
  if (!(d.odoIni && d.odoFim)) d.km = +((Number(d.km) || 0) + km).toFixed(1);
  if (valor) d.ganhos.push({ plataforma: 'Rota MotoKLog', valor });
  save();
  toast(`Lançado no dia: ${entregas} entregas • ${num(km)} km${valor ? ' • ' + brl(valor) : ''}`, 'ok');
  fecharCorrida();
  go('gestao', { data: hoje });
}
