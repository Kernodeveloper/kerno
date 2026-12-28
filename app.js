'use strict';
const $ = id => document.getElementById(id);

/* вкладки */
const TABS = ['about', 'updates'];
function openTab() {
  const tab = location.hash === '#updates' ? 'updates' : 'about';
  TABS.forEach(t => { $(t).hidden = t !== tab; });
  document.querySelectorAll('[data-tab]').forEach(a => {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.title = tab === 'updates' ? 'KERNO: обновления' : 'KERNO: карманная ИИ-камера';
  scrollTo(0, 0);
}
addEventListener('hashchange', openTab);

/* версии */
function list(items, ul) {
  items.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.append(li); });
  return ul;
}
const last = VERSIONS[0];
$('ver').textContent = last.v;
list(last.news, $('news'));
$('file').href = 'firmware.bin';
$('file').textContent = 'Скачать ' + last.v;
VERSIONS.forEach(x => {
  const a = document.createElement('article'), h = document.createElement('h3');
  h.textContent = x.v;
  a.append(h, list(x.news, document.createElement('ul')));
  $('log').append(a);
});

/* установка по USB */
if ('serial' in navigator && isSecureContext && location.protocol !== 'file:') {
  import('./usb/install-button.js').then(() => { $('usb').hidden = false; $('nousb').hidden = true; }).catch(() => {});
}

/* экран: память настоящего OLED, 1 бит на точку */
const K = window.KERNO;
const raw = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function paint(canvas, bytes, on) {
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(128, 64), d = img.data;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
    const lit = on && bytes[(y >> 3) * 128 + x] >> (y & 7) & 1, i = (y * 128 + x) * 4;
    d[i] = lit ? 226 : 0; d[i + 1] = lit ? 244 : 0; d[i + 2] = lit ? 255 : 0; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
document.querySelectorAll('[data-still]').forEach(c => paint(c, raw(K.stills[c.dataset.still]), true));

/* что видит камера: лист на столе, рука немного дрожит */
const scene = new Image();
scene.src = K.scene;
const view = document.createElement('canvas');
view.width = 160; view.height = 120;
const lens = view.getContext('2d', { willReadFrequently: true });
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
function cameraFrame() {
  const t = still ? 0 : performance.now() / 1000;
  const zoom = .9 + .025 * Math.sin(t * .7), w = 800 * zoom, h = 600 * zoom;
  const x = (800 - w) / 2 + 16 * Math.sin(t * 1.3) + 5 * Math.sin(t * 5.1);
  const y = (600 - h) / 2 + 12 * Math.sin(t * 1.7 + 1) + 4 * Math.sin(t * 6.3);
  lens.drawImage(scene, x, y, w, h, 0, 0, 160, 120);
  const d = lens.getImageData(0, 0, 160, 120).data;
  for (let i = 0; i < d.length; i += 4) d[i + 1] += (Math.random() - .5) * 22;   // шум матрицы
  return d;
}

/* сама KERNO: её программа работает прямо на странице */
const PINS = { ok: 3, back: 13, next: 2 };      // те же ножки, что на плате
const TIP = $('tip').textContent;
let kerno = null, run = 0, asleep = false;
const code = WebAssembly.compile(raw(K.wasm));

async function boot(woken) {
  const id = ++run, t0 = performance.now();
  asleep = false;
  $('tip').textContent = TIP;
  let ex, stack;
  const mem = () => new Uint8Array(ex.memory.buffer);
  const env = {
    now: () => performance.now() - t0,
    random: Math.random,
    paint: (p, on) => paint($('screen'), mem().subarray(p, p + 1024), on),
    frame: p => mem().set(cameraFrame(), p),
    power(what) {
      if (what === 1) setTimeout(boot, 300, 0);                    // перезагрузка
      if (what === 2) { run++; asleep = true; $('tip').textContent = 'KERNO уснула, чтобы беречь батарею. Разбудит кнопка «Назад».'; }
      if (what === 3) $('tip').textContent = 'Экран погас, как у настоящей KERNO. Нажми любую кнопку.';
      if (what === 4) $('tip').textContent = TIP;
    },
    sleep(ms) {
      if (ex.asyncify_get_state() === 2) { ex.asyncify_stop_rewind(); return; }
      ex.asyncify_start_unwind(stack);
      setTimeout(() => { if (id === run) { ex.asyncify_start_rewind(stack); go(); } }, ms);
    }
  };
  const go = () => { ex.start(woken); ex.asyncify_stop_unwind(); };
  const nothing = new Proxy({}, { get: () => () => 0 });
  ex = (await WebAssembly.instantiate(await code, { env, wasi_snapshot_preview1: nothing })).exports;
  if (id !== run) return;
  ex._initialize();
  stack = ex.stack();
  kerno = ex;
  go();
}

const held = {};
function down(key) {
  if (held[key]) return;
  held[key] = performance.now();
  document.querySelector(`[data-key=${key}]`).classList.add('down');
  if (asleep) { if (key === 'back') boot(1); return; }
  if (kerno) kerno.key(PINS[key], 1);
}
function up(key) {
  if (!held[key]) return;
  const rest = Math.max(0, 70 - (performance.now() - held[key]));  // очень быстрый тап плата бы не заметила
  setTimeout(() => {
    held[key] = 0;
    document.querySelector(`[data-key=${key}]`).classList.remove('down');
    if (kerno) kerno.key(PINS[key], 0);
  }, rest);
}
document.querySelectorAll('[data-key]').forEach(b => {
  const key = b.dataset.key;
  b.onpointerdown = e => { if (e.button) return; b.setPointerCapture(e.pointerId); down(key); };
  b.onpointerup = b.onpointercancel = () => up(key);
  b.oncontextmenu = e => e.preventDefault();
});
const keyOf = e => e.target.dataset && e.target.dataset.key && (e.key === 'Enter' || e.key === ' ') ? e.target.dataset.key
  : e.key === 'Enter' && e.target.closest && e.target.closest('a,button') ? null
  : { ArrowLeft: 'back', ArrowRight: 'next', Enter: 'ok' }[e.key];
addEventListener('keydown', e => {
  const key = keyOf(e);
  if (!key || $('about').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
  e.preventDefault();
  down(key);
});
addEventListener('keyup', e => { const key = keyOf(e); if (key) up(key); });
addEventListener('blur', () => Object.keys(PINS).forEach(up));

openTab();
boot(0);
