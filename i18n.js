// ═══════════════════════════════════════════════════════════════════════
//  i18n.js — рантайм-слой переводов Path Connect (ru · en · zh · es · de · fr)
//
//  Игровые файлы остаются на русском. Слой переводит текст «на лету»:
//    • t(строка)  — точное совпадение → шаблон с подстановками
//                   («Победил {0}!») → известные фразы внутри строки;
//    • обход DOM  — текстовые узлы, placeholder / title / aria-label / alt,
//                   value у кнопок; «смешанные» элементы (текст + <b>) —
//                   целиком, по innerHTML; MutationObserver подхватывает
//                   новые и изменённые элементы;
//    • исходный текст каждого узла запоминается → язык переключается туда
//      и обратно без потерь;
//    • перехват canvas (fillText / strokeText / measureText), alert /
//      confirm / prompt, navigator.share;
//    • кнопка с глобусом в верхней панели, язык в localStorage (tw_lang).
//
//  Словарь — dict.js (собирается из i18n/dict.tsv скриптом build_dict.py).
//  Не переводится всё, что помечено data-no-i18n (имена, ники, названия языков).
//  Подробности — раздел «Языки» в README.
// ═══════════════════════════════════════════════════════════════════════
(function () {
  'use strict';

  const STORE_KEY = 'tw_lang';
  const DEFAULT_LANG = 'en';           // язык по умолчанию, пока игрок не выбрал свой (исходные тексты — русские)
  const LANGS = [
    { code: 'ru', name: 'Русский',  short: 'RU', html: 'ru' },
    { code: 'en', name: 'English',  short: 'EN', html: 'en' },
    { code: 'zh', name: '中文',      short: '中', html: 'zh-Hans' },
    { code: 'es', name: 'Español',  short: 'ES', html: 'es' },
    { code: 'de', name: 'Deutsch',  short: 'DE', html: 'de' },
    { code: 'fr', name: 'Français', short: 'FR', html: 'fr' },
  ];
  const LANG_LABEL = { ru: 'Язык', en: 'Language', zh: '语言', es: 'Idioma', de: 'Sprache', fr: 'Langue' };
  const CYR = /[А-Яа-яЁё]/;
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];
  const MAX_DEPTH = 3;

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE', 'SVG', 'svg']);
  const NO_UNIT = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'SELECT', 'OPTION', 'TITLE']);
  const INLINE = new Set(['B', 'I', 'EM', 'STRONG', 'U', 'CODE', 'KBD', 'BR', 'SUB', 'SUP', 'MARK']);

  const norm = s => s.replace(/\s+/g, ' ').trim();
  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  function createI18n(env) {
    const win = env.window;
    const doc = env.document;
    const DICT = env.dict || {};
    const store = env.localStorage || null;

    let lang = 'ru';

    // ───────────── словарь: точные ключи, шаблоны, фразы ─────────────
    const exact = new Map();
    const patterns = [];
    const phrases = [];
    for (const key of Object.keys(DICT)) {
      const entry = DICT[key];
      if (/\{\d+\}/.test(key)) {
        const order = [];
        const src = key.split(/\{(\d+)\}/).map((part, i) => {
          if (i % 2) { order.push(+part); return '([\\s\\S]+?)'; }
          return escRe(part);
        }).join('');
        patterns.push({ re: new RegExp('^' + src + '$'), order, entry, weight: key.replace(/\{\d+\}/g, '').length });
      } else {
        exact.set(key, entry);
        if (!/<[a-z]/i.test(key)) {
          // без lookbehind (Safari < 16.4): границу слова захватываем префиксом
          phrases.push({ re: new RegExp('(^|[^А-Яа-яЁё])' + escRe(key) + '(?![А-Яа-яЁё])', 'g'), entry, len: key.length });
        }
      }
    }
    patterns.sort((a, b) => b.weight - a.weight);
    phrases.sort((a, b) => b.len - a.len);

    const cache = new Map();

    function lookup(core, depth) {
      const e = exact.get(core);
      if (e && e[lang]) return e[lang];
      if (depth < MAX_DEPTH) {
        for (const p of patterns) {
          const m = p.re.exec(core);
          if (!m || !p.entry[lang]) continue;
          const caps = {};
          p.order.forEach((n, i) => { caps[n] = m[i + 1]; });
          // подставленные куски («Красный», «Красного», числа, коды) переводим сами
          return p.entry[lang].replace(/\{(\d+)\}/g, (x, n) => (caps[n] == null ? x : tr(caps[n], depth + 1)));
        }
      }
      let out = core, hit = false;
      for (const ph of phrases) {
        if (!ph.entry[lang]) continue;
        out = out.replace(ph.re, (m, pre) => { hit = true; return pre + ph.entry[lang]; });
      }
      return hit ? out : null;
    }

    // Перевод строки (с сохранением пробелов по краям). Нерусское — без изменений.
    function tr(s, depth) {
      if (typeof s !== 'string' || lang === 'ru' || !CYR.test(s)) return s;
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
      const core = norm(m[2]);
      if (!core) return s;
      const ck = lang + '\u0001' + core;
      let out;
      if (!depth && cache.has(ck)) out = cache.get(ck);
      else { out = lookup(core, depth || 0); if (!depth) cache.set(ck, out); }
      return out == null ? s : m[1] + out + m[3];
    }

    // Публичная t(): принимает и не-строки (объекты → String()).
    function t(v) {
      if (v == null) return v;
      return tr(typeof v === 'string' ? v : String(v));
    }

    // ───────────── DOM: состояния и обработчики ─────────────
    const textState = new WeakMap();   // текстовый узел → {orig, out}
    const attrState = new WeakMap();   // элемент → { имя: {orig, out} }
    const unitState = new WeakMap();   // «смешанный» элемент → {orig, out}

    const isEl = n => n && n.nodeType === 1;
    const tag = el => String(el.tagName || '').toUpperCase();

    function noI18n(node) {
      for (let p = node; p; p = p.parentNode) {
        if (isEl(p) && p.hasAttribute && p.hasAttribute('data-no-i18n')) return true;
      }
      return false;
    }

    function handleText(n) {
      let st = textState.get(n);
      const cur = n.data;
      if (!st && !CYR.test(cur)) return;
      let src;
      if (st && cur === st.out) src = st.orig;
      else { src = cur; st = { orig: cur, out: cur }; }
      const out = tr(src);
      if (out !== cur) n.data = out;
      st.out = n.data;
      if (CYR.test(st.orig)) textState.set(n, st); else textState.delete(n);
    }

    function handleAttr(el, name) {
      const cur = el.getAttribute(name);
      if (cur == null) return;
      let map = attrState.get(el);
      let st = map && map[name];
      if (!st && !CYR.test(cur)) return;
      let src;
      if (st && cur === st.out) src = st.orig;
      else { src = cur; st = { orig: cur, out: cur }; }
      const out = tr(src);
      if (out !== cur) el.setAttribute(name, out);
      st.out = el.getAttribute(name);
      if (!map) { map = {}; attrState.set(el, map); }
      map[name] = st;
    }

    function handleAttrs(el) {
      for (const a of ATTRS) if (el.hasAttribute(a) || (attrState.get(el) || {})[a]) handleAttr(el, a);
      const tg = tag(el);
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tg === 'BUTTON' || (tg === 'INPUT' && (type === 'button' || type === 'submit' || type === 'reset'))) {
        if (el.hasAttribute('value')) handleAttr(el, 'value');
      }
    }

    // «Смешанный» элемент: текст + хотя бы один <b>/<i>/<br>…, остальные
    // потомки — только такие же теги или <span> без русского текста и без id.
    // Правила те же, что в extract.py (is_unit).
    function isUnit(el) {
      if (NO_UNIT.has(tag(el))) return false;
      let inline = false, ok = true;
      (function scan(node) {
        for (const k of node.children || []) {
          if (!ok) return;
          if (k.hasAttribute && k.hasAttribute('id')) { ok = false; return; }
          const tg = tag(k);
          if (INLINE.has(tg)) inline = true;
          else if (tg === 'SPAN' && !CYR.test(k.textContent || '')) { /* значок */ }
          else { ok = false; return; }
          scan(k);
        }
      })(el);
      return ok && inline && CYR.test(el.textContent || '');
    }

    function handleUnit(el) {
      const cur = norm(el.innerHTML);
      let st = unitState.get(el);
      let src;
      if (st && cur === st.out) src = st.orig;
      else { src = cur; st = { orig: cur, out: cur }; }
      const out = tr(src);
      if (out !== cur) el.innerHTML = out;
      st.out = norm(el.innerHTML);
      unitState.set(el, st);
    }

    function processElement(el) {
      if (SKIP_TAGS.has(tag(el)) || (el.hasAttribute('data-no-i18n'))) return;
      handleAttrs(el);
      const st = unitState.get(el);
      if (st && norm(el.innerHTML) !== st.out) unitState.delete(el);   // игра заменила содержимое
      if (unitState.has(el) || isUnit(el)) { handleUnit(el); return; }
      for (const k of Array.from(el.childNodes)) walk(k);
    }

    function walk(node) {
      if (node.nodeType === 3) handleText(node);
      else if (isEl(node)) processElement(node);
    }

    // Владелец узла среди «смешанных» элементов (через <b>, <span>…).
    function unitOwner(node) {
      let p = node.parentNode;
      for (let i = 0; i < 6 && isEl(p); i++) {
        if (unitState.has(p) || isUnit(p)) return p;
        if (INLINE.has(tag(p)) || tag(p) === 'SPAN') p = p.parentNode; else break;
      }
      return null;
    }

    function handleNode(n) {
      if (!n || noI18n(n)) return;
      if (n.nodeType === 3) {
        const owner = unitOwner(n);
        if (owner) processElement(owner); else handleText(n);
      } else if (isEl(n)) {
        const owner = unitOwner(n);
        if (owner && owner !== n) processElement(owner); else processElement(n);
      }
    }

    let observer = null;
    function onMutations(records) {
      const todo = new Set();
      for (const r of records) {
        if (r.type === 'childList') {
          Array.from(r.addedNodes).forEach(n => todo.add(n));
          if (unitState.has(r.target)) todo.add(r.target);
        } else if (r.type === 'characterData') todo.add(r.target);
        else if (r.type === 'attributes' && isEl(r.target) && !noI18n(r.target)) {
          if (r.attributeName === 'value' || ATTRS.includes(r.attributeName)) handleAttrs(r.target);
        }
      }
      todo.forEach(handleNode);
      if (observer && observer.takeRecords) observer.takeRecords();   // собственные правки не обрабатываем
      scheduleFit();
    }

    function apply(root) {
      const r = root || doc.documentElement;
      if (!noI18n(r)) walk(r);
      if (observer && observer.takeRecords) observer.takeRecords();
      scheduleFit();
    }

    // ───────────── подгонка длинных надписей по ширине ─────────────
    const FIT_SELECTOR = env.fitSelector || '.mode-btn, .tool, .reset, .rotate-btn, .btn, .lobby-card, .lang-btn, .modal .close, #status, .hint';
    let fitQueued = false;
    function scheduleFit() {
      if (fitQueued || !env.raf || !doc.querySelectorAll) return;
      fitQueued = true;
      env.raf(() => { fitQueued = false; fitAll(); });
    }
    function fitAll() {
      let nodes;
      try { nodes = doc.querySelectorAll(FIT_SELECTOR); } catch (e) { return; }
      nodes.forEach(fitEl);
    }
    function fitEl(el) {
      if (!el.style || el.hidden || !win.getComputedStyle) return;
      el.style.fontSize = '';
      el.querySelectorAll && el.querySelectorAll('span, small, b').forEach(s => { if (s.style) s.style.fontSize = ''; });
      if (el.scrollWidth <= el.clientWidth + 1) return;
      const base = parseFloat(win.getComputedStyle(el).fontSize) || 14;
      let size = base;
      while (size > base * 0.7 && el.scrollWidth > el.clientWidth + 1) {
        size -= 0.5;
        el.style.fontSize = size + 'px';
        el.querySelectorAll && el.querySelectorAll('span, small').forEach(s => { s.style.fontSize = (size * 0.8) + 'px'; });
      }
    }

    // ───────────── перехваты браузерных API ─────────────
    function patchCanvas() {
      for (const name of ['CanvasRenderingContext2D', 'OffscreenCanvasRenderingContext2D']) {
        const proto = win[name] && win[name].prototype;
        if (!proto) continue;
        for (const fn of ['fillText', 'strokeText', 'measureText']) {
          const orig = proto[fn];
          if (typeof orig !== 'function' || orig.__i18n) continue;
          const wrapped = function (text) {
            const a = Array.prototype.slice.call(arguments);
            if (a.length) a[0] = typeof a[0] === 'string' ? tr(a[0]) : a[0];
            return orig.apply(this, a);
          };
          wrapped.__i18n = true;
          proto[fn] = wrapped;
        }
      }
    }

    function patchDialogs() {
      for (const name of ['alert', 'confirm', 'prompt']) {
        const orig = win[name];
        if (typeof orig !== 'function' || orig.__i18n) continue;
        const wrapped = function (msg) {
          const a = Array.prototype.slice.call(arguments);
          if (a.length && typeof a[0] === 'string') a[0] = tr(a[0]);
          return orig.apply(win, a);
        };
        wrapped.__i18n = true;
        win[name] = wrapped;
      }
      const nav = win.navigator;
      if (nav && typeof nav.share === 'function' && !nav.share.__i18n) {
        const orig = nav.share.bind(nav);
        const wrapped = function (data) {
          const d = Object.assign({}, data);
          if (typeof d.text === 'string') d.text = tr(d.text);
          if (typeof d.title === 'string') d.title = tr(d.title);
          return orig(d);
        };
        wrapped.__i18n = true;
        try { nav.share = wrapped; } catch (e) { /* только чтение */ }
      }
    }

    // ───────────── язык ─────────────
    const listeners = [];
    function getLang() { return lang; }
    function isLang(c) { return LANGS.some(l => l.code === c); }

    function setLang(code, opts) {
      if (!isLang(code)) code = DEFAULT_LANG;
      lang = code;
      cache.clear();
      if (!(opts && opts.noSave) && store) { try { store.setItem(STORE_KEY, code); } catch (e) { /* приватный режим */ } }
      const meta = LANGS.find(l => l.code === code);
      if (doc.documentElement) doc.documentElement.setAttribute('lang', meta.html);
      apply(doc.documentElement);
      listeners.forEach(fn => { try { fn(code); } catch (e) { /* слушатель не должен ломать смену языка */ } });
      if (win.dispatchEvent && win.CustomEvent) win.dispatchEvent(new win.CustomEvent('i18n:change', { detail: { lang: code } }));
    }

    function readSaved() {
      try { const v = store && store.getItem(STORE_KEY); return isLang(v) ? v : DEFAULT_LANG; } catch (e) { return DEFAULT_LANG; }
    }

    // ───────────── интерфейс: глобус и список языков ─────────────
    const CSS = `
  .lang-wrap { position: relative; display: inline-flex; }
  .lang-btn { background: transparent; border: none; color: var(--text-muted, #7f849c); padding: 6px 10px; font: inherit; font-size: 13px; font-weight: 600; border-radius: 6px; cursor: pointer; display: inline-flex; align-items: center; gap: 5px; transition: all .2s; white-space: nowrap; }
  .lang-btn svg { width: 16px; height: 16px; flex: none; }
  .lang-btn[aria-expanded="true"] { background: var(--border, #313244); color: var(--text, #cdd6f4); }
  @media (hover: hover) { .lang-btn:hover { color: var(--text, #cdd6f4); } }
  .lang-list { position: absolute; top: calc(100% + 6px); right: 0; z-index: 150; min-width: 150px; background: var(--surface, #1e1e2f); border: 1px solid var(--border, #313244); border-radius: 10px; padding: 4px; box-shadow: 0 10px 30px rgba(0,0,0,.5); display: none; flex-direction: column; }
  .lang-wrap.open .lang-list { display: flex; }
  .lang-list button { background: transparent; border: none; color: var(--text, #cdd6f4); font: inherit; font-size: 14px; text-align: left; padding: 8px 12px; border-radius: 7px; cursor: pointer; display: flex; justify-content: space-between; gap: 14px; }
  .lang-list button[aria-checked="true"] { background: var(--border, #313244); font-weight: 700; }
  .lang-list button[aria-checked="true"]::after { content: '✓'; color: var(--accent, #a6e3a1); }
  @media (hover: hover) { .lang-list button:hover { background: var(--surface-hover, #2b2b40); } }
  .lang-float { position: fixed; top: max(8px, env(safe-area-inset-top)); right: max(8px, env(safe-area-inset-right)); z-index: 120; }
  @media (pointer: coarse) { .lang-btn { min-height: 44px; padding: 8px 14px; font-size: 14px; } .lang-list button { min-height: 44px; } }
  /* китайский: шрифтовой фолбэк (кнопки и поля не наследуют font-family сами) */
  html[lang^="zh"] body, html[lang^="zh"] button, html[lang^="zh"] input {
    font-family: -apple-system, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', 'Noto Sans SC', 'Source Han Sans SC', 'Segoe UI', sans-serif;
  }
`;
    const GLOBE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19"/><path d="M12 2.5c2.6 2.6 4 5.8 4 9.5s-1.4 6.9-4 9.5c-2.6-2.6-4-5.8-4-9.5s1.4-6.9 4-9.5z"/></svg>';

    function mountUI() {
      const style = doc.createElement('style');
      style.textContent = CSS;
      doc.head.appendChild(style);

      const wrap = doc.createElement('div');
      wrap.className = 'lang-wrap';
      wrap.setAttribute('data-no-i18n', '');
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'lang-btn';
      btn.setAttribute('aria-haspopup', 'true');
      btn.setAttribute('aria-expanded', 'false');
      const list = doc.createElement('div');
      list.className = 'lang-list';
      list.setAttribute('role', 'menu');
      for (const l of LANGS) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.setAttribute('role', 'menuitemradio');
        b.dataset.lang = l.code;
        b.textContent = l.name;
        b.lang = l.html;
        list.appendChild(b);
      }
      wrap.appendChild(btn);
      wrap.appendChild(list);

      const panel = doc.querySelector('.menu-panel');
      if (panel) panel.appendChild(wrap);
      else { wrap.classList.add('lang-float'); doc.body.appendChild(wrap); }

      function close() { wrap.classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); }
      function refresh() {
        const meta = LANGS.find(l => l.code === lang);
        btn.innerHTML = GLOBE + '<span>' + meta.short + '</span>';
        btn.setAttribute('aria-label', LANG_LABEL[lang]);
        btn.title = LANG_LABEL[lang];
        list.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.lang === lang)));
      }
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const open = !wrap.classList.contains('open');
        wrap.classList.toggle('open', open);
        btn.setAttribute('aria-expanded', String(open));
      });
      list.addEventListener('click', e => {
        const b = e.target.closest && e.target.closest('button[data-lang]');
        if (!b) return;
        e.stopPropagation();
        close();
        setLang(b.dataset.lang);
      });
      doc.addEventListener('click', close);
      doc.addEventListener('keydown', e => { if (e.key === 'Escape') close(); }, true);
      listeners.push(refresh);
      refresh();
    }

    function start() {
      if (win.MutationObserver) {
        observer = new win.MutationObserver(onMutations);
        observer.observe(doc.documentElement, {
          subtree: true, childList: true, characterData: true,
          attributes: true, attributeFilter: ATTRS.concat('value'),
        });
      }
      patchCanvas();
      patchDialogs();
      if (doc.head && doc.createElement && doc.querySelector) mountUI();
      setLang(readSaved(), { noSave: true });
      if (win.addEventListener) {
        win.addEventListener('storage', e => { if (e.key === STORE_KEY && isLang(e.newValue) && e.newValue !== lang) setLang(e.newValue, { noSave: true }); });
      }
    }

    return {
      t, tr, setLang, getLang, apply, start, fitAll, fitEl, langs: LANGS, STORE_KEY,
      patchCanvas, patchDialogs,
      onChange: fn => listeners.push(fn),
      _observer: () => observer,
      _onMutations: onMutations,
    };
  }

  // ───────────── запуск ─────────────
  if (typeof module === 'object' && module.exports) {
    module.exports = createI18n;                    // для node-теста (с заглушками DOM)
  } else if (typeof window !== 'undefined') {
    const api = createI18n({
      window, document,
      dict: window.I18N_DICT || {},
      localStorage: (function () { try { return window.localStorage; } catch (e) { return null; } })(),
      raf: window.requestAnimationFrame ? fn => window.requestAnimationFrame(fn) : null,
    });
    window.I18N = api;
    if (typeof window.t === 'undefined') window.t = api.t;     // t(строка) доступна и играм
    api.start();
  }
})();
