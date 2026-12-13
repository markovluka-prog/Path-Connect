// Тест слоя переводов (i18n.js) на заглушках DOM / canvas / диалогов. Запуск: node tests/i18n.test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const createI18n = require(path.join(ROOT, 'i18n.js'));
const CYR = /[А-Яа-яЁё]/;
const LANGS = ['en', 'zh', 'es', 'de', 'fr'];

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok   ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message || e).split('\n').join('\n       ')); }
}

// ───────────── словарь ─────────────
const box = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'dict.js'), 'utf8'), box);
const DICT = box.window.I18N_DICT;

// ───────────── заглушки DOM ─────────────
class FNode {
  constructor(t) { this.nodeType = t; this.parentNode = null; this.childNodes = []; }
  appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.childNodes.push(c); return c; }
  removeChild(c) { const i = this.childNodes.indexOf(c); if (i >= 0) this.childNodes.splice(i, 1); c.parentNode = null; }
}
class FText extends FNode {
  constructor(d) { super(3); this.data = d; }
  get textContent() { return this.data; }
}
const VOID = new Set(['BR', 'HR', 'IMG', 'INPUT']);
const escT = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
class FEl extends FNode {
  constructor(tag, attrs) { super(1); this.tagName = tag.toUpperCase(); this._a = new Map(Object.entries(attrs || {})); this.style = {}; }
  get children() { return this.childNodes.filter(c => c.nodeType === 1); }
  hasAttribute(n) { return this._a.has(n); }
  getAttribute(n) { return this._a.has(n) ? this._a.get(n) : null; }
  setAttribute(n, v) { this._a.set(n, String(v)); }
  get textContent() { return this.childNodes.map(c => c.textContent).join(''); }
  set textContent(v) { this.childNodes = []; this.appendChild(new FText(v)); }
  get innerHTML() {
    return this.childNodes.map(c => {
      if (c.nodeType === 3) return escT(c.data);
      const a = [...c._a].map(([k, v]) => ` ${k}="${v}"`).join('');
      const t = c.tagName.toLowerCase();
      return VOID.has(c.tagName) ? `<${t}${a}>` : `<${t}${a}>${c.innerHTML}</${t}>`;
    }).join('');
  }
  set innerHTML(h) {
    this.childNodes = [];
    const stack = [this], re = /<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi;
    for (let m; (m = re.exec(h));) {
      const top = stack[stack.length - 1];
      if (m[4] !== undefined) top.appendChild(new FText(m[4].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')));
      else if (m[1]) stack.pop();
      else {
        const attrs = {};
        m[3].replace(/([\w-]+)="([^"]*)"/g, (x, k, v) => { attrs[k] = v; });
        const el = new FEl(m[2], attrs);
        top.appendChild(el);
        if (!VOID.has(el.tagName)) stack.push(el);
      }
    }
  }
}
const h = (tag, attrs, ...kids) => {
  const el = new FEl(tag, attrs);
  kids.forEach(k => el.appendChild(typeof k === 'string' ? new FText(k) : k));
  return el;
};

function makeEnv(dict, savedLang) {
  const root = h('html', {});
  const body = h('body', {});
  root.appendChild(body);
  const log = { canvas: [], alert: [], confirm: [], prompt: [], share: [], store: {} };
  const store = { getItem: k => (k in log.store ? log.store[k] : null), setItem: (k, v) => { log.store[k] = v; } };
  if (savedLang) log.store.tw_lang = savedLang;
  class Ctx { fillText(t, x, y) { log.canvas.push(['fill', t, x, y]); } strokeText(t) { log.canvas.push(['stroke', t]); } measureText(t) { log.canvas.push(['measure', t]); return { width: String(t).length }; } }
  class MO { constructor(cb) { this.cb = cb; } observe() {} takeRecords() { return []; } }
  const win = {
    CanvasRenderingContext2D: Ctx, MutationObserver: MO,
    alert: m => log.alert.push(m), confirm: m => { log.confirm.push(m); return true; }, prompt: (m, d) => { log.prompt.push([m, d]); return d; },
    navigator: { share: d => { log.share.push(d); return Promise.resolve(); } },
    getComputedStyle: () => ({ fontSize: '14px' }),
  };
  const fitTargets = [];
  const doc = { documentElement: root, body, head: null, querySelectorAll: () => fitTargets };
  const api = createI18n({ window: win, document: doc, dict, localStorage: store, raf: fn => fn() });
  return { api, win, doc, body, root, log, fitTargets, Ctx };
}

// ═══════════════════════ 1. Словарь ═══════════════════════
console.log('\n1. Словарь (' + Object.keys(DICT).length + ' строк)');

test('в переводах нет кириллицы (кроме русского)', () => {
  const bad = [];
  for (const [ru, tr] of Object.entries(DICT)) for (const l of LANGS) if (CYR.test(tr[l] || '')) bad.push(l + ': ' + tr[l]);
  assert.deepStrictEqual(bad, []);
});
test('заполнены все 5 языков в каждой записи', () => {
  const bad = [];
  for (const [ru, tr] of Object.entries(DICT)) for (const l of LANGS) if (!tr[l] || !tr[l].trim()) bad.push(l + ' ← ' + ru);
  assert.deepStrictEqual(bad, []);
});
test('подстановки {n} и HTML-теги совпадают с оригиналом', () => {
  const ph = s => (s.match(/\{\d+\}/g) || []).sort().join();
  const tg = s => (s.match(/<\/?[a-z]+[^>]*>/g) || []).sort().join();
  const bad = [];
  for (const [ru, tr] of Object.entries(DICT)) for (const l of LANGS) {
    if (ph(tr[l]) !== ph(ru)) bad.push('{} ' + l + ' ← ' + ru);
    if (tg(tr[l]) !== tg(ru)) bad.push('<> ' + l + ' ← ' + ru);
  }
  assert.deepStrictEqual(bad, []);
});
test('в словаре нет ключей с краевыми/двойными пробелами', () => {
  const bad = Object.keys(DICT).filter(k => k !== k.trim() || /\s{2,}/.test(k));
  assert.deepStrictEqual(bad, []);
});

// ═══════════════════════ 2. t() ═══════════════════════
console.log('\n2. Функция t()');
{
  const E = makeEnv(DICT);
  const { api } = E;
  test('русский (по умолчанию) возвращается без изменений', () => {
    assert.strictEqual(api.t('Ваш ход'), 'Ваш ход');
    assert.strictEqual(api.getLang(), 'ru');
  });
  test('точное совпадение, все языки', () => {
    for (const l of LANGS) {
      api.setLang(l, { noSave: true });
      for (const [ru, tr] of Object.entries(DICT)) {
        if (/\{\d+\}/.test(ru) || /^\s|\s$/.test(ru)) continue;
        assert.strictEqual(api.t(ru), tr[l], l + ' ← ' + ru);
      }
    }
  });
  test('пробелы по краям сохраняются', () => {
    api.setLang('en', { noSave: true });
    assert.strictEqual(api.t('  Ваш ход\n'), '  Your move\n');
  });
  test('шаблон с подстановкой: «Победил Красный! 🎉»', () => {
    api.setLang('en', { noSave: true });
    assert.strictEqual(api.t('Победил Красный! 🎉'), 'Red wins! 🎉');
    api.setLang('de', { noSave: true });
    assert.strictEqual(api.t('Победил Синий! 🔒'), 'Blau gewinnt! 🔒');
    api.setLang('zh', { noSave: true });
    assert.strictEqual(api.t('Победил Красный! 🎉'), '红方获胜！🎉');
  });
  test('шаблон с двумя подстановками и вложенным переводом', () => {
    api.setLang('en', { noSave: true });
    assert.strictEqual(api.t('Красный запер Синего — запирать нельзя, это поражение.'),
      'Red trapped Blue — sealing a path off completely is a loss.');
    api.setLang('fr', { noSave: true });
    assert.strictEqual(api.t('Синий запер сам себя — запирать нельзя, это поражение.'),
      'Bleu a bloqué son propre chemin — verrouiller est interdit, c’est une défaite.');
  });
  test('шаблон: код комнаты подставляется как есть', () => {
    api.setLang('es', { noSave: true });
    assert.strictEqual(api.t('Отправьте другу код AB12 или ссылку.'), 'Envía a tu amigo el código AB12 o el enlace.');
  });
  test('известная фраза внутри строки (с хвостом)', () => {
    api.setLang('en', { noSave: true });
    assert.strictEqual(api.t('Сыграем в Path Connect? Код комнаты: AB12'), 'Shall we play Path Connect? Room code: AB12');
  });
  test('неизвестное остаётся как есть; имена не трогаем', () => {
    api.setLang('en', { noSave: true });
    assert.strictEqual(api.t('Привет, Вася'), 'Привет, Вася');
    assert.strictEqual(api.t('Player_42'), 'Player_42');
    assert.strictEqual(api.t(''), '');
  });
  test('не-строки: null, число, объект → строка через t()', () => {
    api.setLang('en', { noSave: true });
    assert.strictEqual(api.t(null), null);
    assert.strictEqual(api.t(15), '15');
    assert.strictEqual(api.t({ toString() { return 'Ваш ход'; } }), 'Your move');
  });
  test('слово внутри другого слова не заменяется', () => {
    api.setLang('en', { noSave: true });
    assert.ok(!/Red|Blue|You/.test(api.t('Красноватый Вычисление')), api.t('Красноватый Вычисление'));
  });
}

// ═══════════════════════ 3. DOM ═══════════════════════
console.log('\n3. Обход DOM, запоминание исходника, MutationObserver');
{
  const E = makeEnv(DICT, 'ru');
  const { api, body } = E;
  const status = h('div', { id: 'status' }, h('span', { class: 'dot' }), ' Красный (Вы)');
  const modeBtn = h('button', { class: 'mode-btn' }, '🧠 Против ИИ');
  const rulesBtn = h('button', { title: 'Правила игры' }, '?');
  const input = h('input', { placeholder: 'КОД' });
  const vbtn = h('input', { type: 'button', value: 'Войти →' });
  const nick = h('span', { 'data-no-i18n': '' }, 'Вы');                    // «ник»: не переводится
  const unit = h('li', {}, h('span', { class: 'legend-icon' }, '🧱'), ' ', h('b', {}, 'Стена'), ' — 1 за партию, занимает 3 клетки в ряд. Блокирует соперника. Клавиша ', h('b', {}, 'R'), ' — повернуть стену. Свой путь стеной перекрывать нельзя.');
  const tool = h('button', { class: 'tool' }, '🟢 Фигура ', h('span', {}, 'Безлимитно'));
  const sub = h('span', { id: 'star-count' }, '1 доступна');
  [status, modeBtn, rulesBtn, input, vbtn, nick, unit, tool, sub].forEach(e => body.appendChild(e));
  const before = E.root.innerHTML;
  api.start();

  test('русский: ничего не меняется', () => assert.strictEqual(E.root.innerHTML, before));

  test('en: тексты, атрибуты, value кнопок, смешанный элемент', () => {
    api.setLang('en', { noSave: true });
    assert.strictEqual(status.textContent, ' Red (You)');
    assert.strictEqual(modeBtn.textContent, '🧠 vs AI');
    assert.strictEqual(rulesBtn.getAttribute('title'), 'Game rules');
    assert.strictEqual(input.getAttribute('placeholder'), 'CODE');
    assert.strictEqual(vbtn.getAttribute('value'), 'Join →');
    assert.ok(unit.innerHTML.includes('<b>Wall</b>') && unit.innerHTML.includes('<b>R</b>'), unit.innerHTML);
    assert.strictEqual(tool.textContent, '🟢 Piece Unlimited');
    assert.strictEqual(E.root.getAttribute('lang'), 'en');
  });
  test('data-no-i18n (ники/имена) не переводится', () => assert.strictEqual(nick.textContent, 'Вы'));
  test('<span id> с динамическим текстом не пересоздаётся', () => {
    const same = sub;
    api.setLang('de', { noSave: true });
    assert.strictEqual(body.childNodes.includes(same), true);
    assert.strictEqual(sub.textContent, '1 übrig');
  });
  test('переключение между языками и возврат на ru — без потерь', () => {
    for (const l of ['zh', 'fr', 'es', 'en', 'de']) api.setLang(l, { noSave: true });
    api.setLang('ru', { noSave: true });
    assert.strictEqual(E.root.innerHTML.replace(/ lang="[^"]*"/, ''), before.replace(/ lang="[^"]*"/, ''));
  });
  test('MutationObserver: игра пишет новый русский текст → переводится и запоминается', () => {
    api.setLang('en', { noSave: true });
    const txt = status.childNodes[1];
    txt.data = ' Синий';                                           // игра заменила текст
    api._onMutations([{ type: 'characterData', target: txt }]);
    assert.strictEqual(txt.data, ' Blue');
    api.setLang('fr', { noSave: true });
    assert.strictEqual(txt.data, ' Bleu');                        // новый исходник запомнен
    api.setLang('ru', { noSave: true });
    assert.strictEqual(txt.data, ' Синий');
  });
  test('MutationObserver: новые элементы (childList) переводятся сами', () => {
    api.setLang('de', { noSave: true });
    const toast = h('div', { class: 'pc-toast' }, '📋 Ссылка скопирована');
    body.appendChild(toast);
    api._onMutations([{ type: 'childList', target: body, addedNodes: [toast] }]);
    assert.strictEqual(toast.textContent, '📋 Link kopiert');
  });
  test('MutationObserver: статус с подстановкой (innerHTML)', () => {
    api.setLang('en', { noSave: true });
    status.innerHTML = '<span class="dot"></span> Победил Синий! 🎉';
    api._onMutations([{ type: 'childList', target: status, addedNodes: [...status.childNodes] }]);
    assert.strictEqual(status.textContent, ' Blue wins! 🎉');
  });
  test('MutationObserver: атрибут title, изменённый игрой', () => {
    rulesBtn.setAttribute('title', 'Правила игры');
    api._onMutations([{ type: 'attributes', target: rulesBtn, attributeName: 'title' }]);
    assert.strictEqual(rulesBtn.getAttribute('title'), 'Game rules');
  });
  test('MutationObserver: смешанный элемент, перезаписанный игрой', () => {
    unit.innerHTML = '<span class="legend-icon">⭐</span> <b>Звезда</b> — 1 за партию. Даёт диагональные связи — путь может идти «наискосок».';
    api._onMutations([{ type: 'childList', target: unit, addedNodes: [...unit.childNodes] }]);
    assert.ok(unit.innerHTML.includes('<b>Star</b>') && !CYR.test(unit.innerHTML), unit.innerHTML);
  });
  test('выбранный язык сохраняется в localStorage (tw_lang)', () => {
    api.setLang('zh');
    assert.strictEqual(E.log.store.tw_lang, 'zh');
  });
  test('сохранённый язык применяется при старте', () => {
    const E2 = makeEnv(DICT, 'fr');
    const t = h('p', {}, 'Ваш ход'); E2.body.appendChild(t);
    E2.api.start();
    assert.strictEqual(E2.api.getLang(), 'fr');
    assert.strictEqual(t.textContent, 'À vous');
  });
  test('нет сохранённого языка или мусор в localStorage → английский по умолчанию', () => {
    const E3 = makeEnv(DICT, 'xx'); E3.api.start();
    assert.strictEqual(E3.api.getLang(), 'en');
    const E4 = makeEnv(DICT); E4.api.start();
    assert.strictEqual(E4.api.getLang(), 'en');
  });
  test('русский выбирается и сохраняется явно', () => {
    const E5 = makeEnv(DICT, 'ru'); E5.api.start();
    assert.strictEqual(E5.api.getLang(), 'ru');
  });
}

// ═══════════════════════ 4. canvas, диалоги, share ═══════════════════════
console.log('\n4. Перехват canvas / alert / confirm / prompt / share');
{
  const E = makeEnv(DICT);
  E.api.start();
  E.api.setLang('en', { noSave: true });
  const ctx = new E.Ctx();
  test('fillText / strokeText / measureText переводят текст, остальные аргументы целы', () => {
    ctx.fillText('Ваш ход', 10, 20);
    ctx.strokeText('Ничья! Доска заполнена.', 1, 2);
    const m = ctx.measureText('Ваш ход');
    assert.deepStrictEqual(E.log.canvas[0], ['fill', 'Your move', 10, 20]);
    assert.deepStrictEqual(E.log.canvas[1], ['stroke', 'Draw! The board is full.']);
    assert.deepStrictEqual(E.log.canvas[2], ['measure', 'Your move']);
    assert.strictEqual(m.width, 'Your move'.length);
  });
  test('canvas: число и латиница проходят как есть', () => {
    ctx.fillText('42', 0, 0); ctx.fillText('Score', 0, 0);
    assert.strictEqual(E.log.canvas[3][1], '42');
    assert.strictEqual(E.log.canvas[4][1], 'Score');
  });
  test('alert / confirm / prompt', () => {
    E.win.alert('Вы вышли из игры');
    assert.strictEqual(E.win.confirm('Выйти из партии?'), true);
    E.win.prompt('Ссылка на комнату:', 'https://x/?room=AB12');
    assert.deepStrictEqual(E.log.alert, ['You left the game']);
    assert.deepStrictEqual(E.log.confirm, ['Leave the game?']);
    assert.deepStrictEqual(E.log.prompt, [['Room link:', 'https://x/?room=AB12']]);   // значение по умолчанию не трогаем
  });
  test('navigator.share: text переводится, url остаётся', () => {
    E.win.navigator.share({ text: 'Сыграем в Path Connect? Код комнаты: AB12', url: 'https://x/?room=AB12' });
    assert.deepStrictEqual(E.log.share[0], { text: 'Shall we play Path Connect? Room code: AB12', url: 'https://x/?room=AB12' });
  });
  test('русский язык: диалоги и canvas не меняются', () => {
    E.api.setLang('ru', { noSave: true });
    E.win.alert('Вы вышли из игры'); ctx.fillText('Ваш ход', 1, 1);
    assert.strictEqual(E.log.alert[1], 'Вы вышли из игры');
    assert.strictEqual(E.log.canvas.pop()[1], 'Ваш ход');
  });
}

// ═══════════════════════ 5. Подгонка по ширине ═══════════════════════
console.log('\n5. Сжатие длинных надписей');
{
  const E = makeEnv(DICT);
  E.api.start();
  const wide = h('button', {}, 'Очень длинная надпись');
  Object.defineProperty(wide, 'scrollWidth', { get() { return (parseFloat(wide.style.fontSize) || 14) * 9; }, configurable: true });   // 126px при 14px
  Object.defineProperty(wide, 'clientWidth', { get() { return 100; } });
  const fine = h('button', {}, 'Ок');
  Object.defineProperty(fine, 'scrollWidth', { get() { return 50; } });
  Object.defineProperty(fine, 'clientWidth', { get() { return 100; } });
  test('не влезающая надпись уменьшается (но не меньше 70%)', () => {
    E.api.fitEl(wide);
    const fs = parseFloat(wide.style.fontSize);
    assert.ok(fs < 14 && fs >= 14 * 0.7 - 0.01, 'fontSize=' + wide.style.fontSize);
    assert.ok(wide.scrollWidth <= 100 + 1, 'scrollWidth=' + wide.scrollWidth);
  });
  test('влезающая надпись не трогается', () => {
    E.api.fitEl(fine);
    assert.strictEqual(fine.style.fontSize, '');
  });
  test('после смены на короткий текст размер возвращается', () => {
    Object.defineProperty(wide, 'scrollWidth', { get() { return 40; }, configurable: true });
    E.api.fitEl(wide);
    assert.strictEqual(wide.style.fontSize, '');
  });
}

// ═══════════════════════ 6. Длина надписей на кнопках ═══════════════════════
console.log('\n6. Длинные надписи на кнопках (оценка по символам; точная проверка — tests/check_layout.py)');
{
  // «Визуальная» длина: CJK и эмодзи занимают ~2 символа.
  const vlen = s => Array.from(s).reduce((n, ch) => n + (/[⺀-鿿＀-￯]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1), 0);
  const GROUPS = {
    'кнопки режимов (в ряд)':  { max: 16, keys: ['👥 1 на 1', '🧠 Против ИИ', '🌐 Онлайн'] },
    'названия фигур':          { max: 14, keys: ['🟢 Фигура', '⭐ Звезда', '🧱 Стена'] },
    'подписи под фигурами':    { max: 24, keys: ['Безлимитно', 'Использовано', '1 доступна', '1 доступна (3кл)'] },
    'прочие кнопки':           { max: 32, keys: ['Перезапустить матч', '↻ Повернуть стену', 'Понятно, играем!', '🔁 Реванш (цвета меняются)', '🚪 Выйти из игры', '🚪 Отменить поиск', '📋 Ссылка', 'Войти →', 'Создать комнату', 'Случайный соперник', '🎲 Случайный матч'] },
  };
  for (const [group, { max, keys }] of Object.entries(GROUPS)) {
    test(group + ': ≤ ' + max + ' знаков во всех языках', () => {
      const rows = [], bad = [];
      for (const k of keys) {
        assert.ok(DICT[k], 'нет в словаре: ' + k);
        for (const l of LANGS) if (vlen(DICT[k][l]) > max) bad.push(l + ' (' + vlen(DICT[k][l]) + '): ' + DICT[k][l]);
      }
      assert.deepStrictEqual(bad, []);
    });
  }
  const worst = {};
  for (const l of LANGS) {
    let w = ['', 0];
    for (const k of GROUPS['кнопки режимов (в ряд)'].keys.concat(GROUPS['названия фигур'].keys)) if (vlen(DICT[k][l]) > w[1]) w = [DICT[k][l], vlen(DICT[k][l])];
    worst[l] = w[0] + ' (' + w[1] + ')';
  }
  console.log('       самые длинные мини-кнопки:', JSON.stringify(worst));
}

console.log('\n' + (failed ? 'ПРОВАЛЕНО' : 'ВСЕ ТЕСТЫ ПРОШЛИ') + ': ' + passed + ' ok, ' + failed + ' fail');
process.exit(failed ? 1 : 0);
