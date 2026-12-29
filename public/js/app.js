// ================= MotoKLog — Ponto de entrada =================
import { loadDb, onSync, isoDay } from './store.js';
import { initRotas, showRotas } from './rotas.js';
import { initGestao, renderPainel, openDia, renderRelatorios, renderManut, renderConfig } from './gestao.js';
import { $, $$, openModal, closeModal, toast } from './ui.js';

let currentView = 'painel';

function setBackground(bgKey) {
  $$('.bg-img').forEach(el => el.classList.toggle('on', el.dataset.bg === bgKey));
}

export function go(view, params = {}) {
  const target = $(`#view-${view}`);
  if (!target) return;

  currentView = view;
  $$('.view').forEach(v => v.classList.toggle('active', v === target));
  $$('.nav-item, .bottom-nav a').forEach(a => a.classList.toggle('active', a.dataset.view === view));

  if (target.dataset.bgkey) setBackground(target.dataset.bgkey);

  if (view === 'painel') renderPainel();
  else if (view === 'rotas') showRotas();
  else if (view === 'gestao') openDia(params.data || isoDay());
  else if (view === 'relatorios') renderRelatorios();
  else if (view === 'manutencao') renderManut();
  else if (view === 'config') renderConfig();
}

let deferredPrompt = null;
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

function setupPwa() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => { });
  }
  const updateBtns = () => {
    const hide = isStandalone();
    const b1 = $('#btnInstallApp'), b2 = $('#btnInstallMobile');
    if (b1) b1.hidden = hide;
    if (b2) b2.hidden = hide;
  };
  updateBtns();
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    updateBtns();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    updateBtns();
    toast('MotoKLog instalado!', 'ok');
  });

  const handleInstall = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const res = await deferredPrompt.userChoice;
      if (res.outcome === 'accepted') deferredPrompt = null;
      return;
    }
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    openModal('Instalar MotoKLog no celular', `
      <div class="stack">
        <div class="alert-item ${isIos ? 'warn' : 'ok'}">
          <div class="ai-ico">🍎</div>
          <div><b>iPhone / iPad (Safari)</b><small>1. Abra este endereço no <b>Safari</b>.<br>2. Toque no ícone de <b>Compartilhar</b> (quadrado com seta pra cima).<br>3. Role e toque em <b>"Adicionar à Tela de Início"</b> → <b>Adicionar</b>.</small></div>
        </div>
        <div class="alert-item ok">
          <div class="ai-ico">🤖</div>
          <div><b>Android (Chrome / Edge)</b><small>1. Abra no <b>Chrome</b> (via HTTPS ou localhost).<br>2. Toque no menu <b>⋮</b> no canto superior direito.<br>3. Toque em <b>"Instalar aplicativo"</b> ou <b>"Adicionar à tela inicial"</b>.</small></div>
        </div>
        <p class="muted small">💡 <b>Dica:</b> para instalar direto pela rede no celular, o site precisa estar em <b>HTTPS</b> (ex.: hospedado ou via túnel HTTPS). Em HTTP local da rede Wi-Fi, o iPhone ainda permite adicionar à tela de início pelo Safari.</p>
      </div>`);
  };

  $('#btnInstallApp')?.addEventListener('click', handleInstall);
  $('#btnInstallMobile')?.addEventListener('click', handleInstall);
}

async function boot() {
  await loadDb();
  setupPwa();

  onSync(ok => {
    const el = $('#syncState');
    if (!el) return;
    el.classList.toggle('off', !ok);
    el.innerHTML = ok
      ? '<span class="dot"></span> Salvo localmente'
      : '<span class="dot"></span> Offline (salvo no navegador)';
  });

  initRotas(go);
  initGestao(go);

  // Navegação principal e atalhos
  document.addEventListener('click', e => {
    const nav = e.target.closest('[data-view]');
    if (nav) { e.preventDefault(); go(nav.dataset.view); return; }

    const shortcut = e.target.closest('[data-go]');
    if (shortcut) { e.preventDefault(); go(shortcut.dataset.go); return; }

    if (e.target.closest('[data-close]') || e.target.id === 'modal') {
      closeModal();
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('#modal').hidden) closeModal();
  });

  const startView = new URLSearchParams(location.search).get('view') || 'painel';
  go(startView);
}

boot();
