#!/usr/bin/env python3
"""Проверка в настоящем браузере (Playwright + Chromium): 6 языков × несколько ширин экрана.

  pip install playwright && python3 -m playwright install chromium
  python3 tests/check_layout.py            — отчёт
  python3 tests/check_layout.py --shots    — ещё и скриншоты в /tmp/pc-shots

Ищет: (1) оставшуюся кириллицу в DOM при нерусском языке;
      (2) надписи, которые не влезают (scrollWidth > clientWidth) или вылезают
          за свой контейнер / за экран; (3) горизонтальную прокрутку страницы.
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
URL = (ROOT / 'index.html').as_uri()
LANGS = ['ru', 'en', 'zh', 'es', 'de', 'fr']
VIEWPORTS = [(320, 640), (360, 740), (390, 844), (768, 1024), (1280, 800),
             (1280, 720), (960, 540), (640, 360)]      # три последних — iframe 16:9 (CrazyGames)
SHOTS = '--shots' in sys.argv

JS_CYR = """() => {
  const out = [], re = /[А-Яа-яЁё]/;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    if (!re.test(n.data) || n.parentElement.closest('[data-no-i18n],script,style')) continue;
    out.push(n.data.trim().slice(0, 70));
  }
  for (const el of document.querySelectorAll('[placeholder],[title],[aria-label],[alt]'))
    for (const a of ['placeholder','title','aria-label','alt'])
      if (el.hasAttribute(a) && re.test(el.getAttribute(a)) && !el.closest('[data-no-i18n]')) out.push(a + '=' + el.getAttribute(a));
  return out;
}"""

JS_OVERFLOW = """() => {
  const res = [], vw = document.documentElement.clientWidth, vh = innerHeight;
  // широкое окно / iframe 16:9: игра обязана помещаться без прокрутки страницы
  if (vw / vh >= 1.3 && vw >= 600 && document.documentElement.scrollHeight > vh + 1) res.push('PAGE vscroll ' + document.documentElement.scrollHeight + ' > ' + vh);
  if (document.documentElement.scrollWidth > vw + 1) res.push('PAGE scrollW ' + document.documentElement.scrollWidth + ' > ' + vw);
  const vis = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden'; };
  for (const el of document.querySelectorAll('button, .tool, .hint, #status, .modal h2, .modal h3, .modal p, .modal li, .pc-toast.show, .online-err, .pl, .lobby-card b, .lobby-card small, .menu-panel, .tools')) {
    if (!vis(el) || el.closest('.overlay:not(.open)')) continue;
    const r = el.getBoundingClientRect();
    const why = [];
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible' ) why.push('clip ' + el.scrollWidth + '>' + el.clientWidth);
    if (el.scrollWidth > el.clientWidth + 1) why.push('scrollW ' + el.scrollWidth + '>' + el.clientWidth);
    if (r.right > vw + 1 || r.left < -1) why.push('offscreen [' + Math.round(r.left) + ',' + Math.round(r.right) + '] vw=' + vw);
    let p = el.parentElement;
    while (p && getComputedStyle(p).display === 'contents') p = p.parentElement;   // обёртка .side в портрете
    if (p && !el.matches('.pc-toast')) { const pr = p.getBoundingClientRect(); if (r.right > pr.right + 1.5 || r.left < pr.left - 1.5) why.push('outside parent'); }
    if (why.length) res.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + el.className) + ' «' + el.textContent.trim().slice(0, 40) + '» ' + why.join('; '));
  }
  return [...new Set(res)];
}"""

STATES = {
  'pvp+wall': "setMode('pvp'); document.querySelector('[data-tool=wall]').click();",
  'ai': "setMode('ai');",
  'online-lobby': "setMode('online');",
}


def roundtrip(b):
    """Переключение через кнопку-глобус прямо в игре: ru → язык → ru даёт тот же текст."""
    bad = 0
    page = b.new_page(viewport={'width': 390, 'height': 844})
    page.goto(URL)
    page.evaluate("localStorage.setItem('tw_lang', 'ru')")      # исходник русский: база для сравнения
    page.reload()
    page.wait_for_timeout(3100)
    page.evaluate("setMode('ai'); document.querySelector('[data-tool=wall]').click();")
    snap = lambda: page.evaluate("() => { document.getElementById('rulesOverlay').classList.add('open'); const s = document.body.innerText + '|' + document.body.innerHTML.replace(/ style=\"[^\"]*\"/g, '').length; document.getElementById('rulesOverlay').classList.remove('open'); return s; }")
    base = snap()
    for lang in LANGS[1:]:
        page.click('.lang-btn')
        page.click('.lang-list [data-lang=%s]' % lang)
        page.wait_for_timeout(150)
        mid = snap()
        saved = page.evaluate("localStorage.getItem('tw_lang')")
        htmllang = page.evaluate("document.documentElement.lang")
        page.click('.lang-btn')
        page.click('.lang-list [data-lang=ru]')
        page.wait_for_timeout(150)
        back = snap()
        ok = (mid != base) and (back == base) and saved == lang
        print('   переключение ru→%s→ru: %s (tw_lang=%s, html lang=%s)' % (lang, 'OK' if ok else 'СБОЙ', saved, htmllang))
        bad += 0 if ok else 1
    page.close()
    return bad


def main():
    problems = 0
    with sync_playwright() as p:
        b = p.chromium.launch()
        print('Переключение языка на лету:')
        problems += roundtrip(b)
        for lang in LANGS:
            ctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=False)
            page = ctx.new_page()
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.goto(URL)
            page.evaluate("l => localStorage.setItem('tw_lang', l)", lang)
            page.reload()
            page.wait_for_timeout(3100)         # заставка с логотипом
            page.on('dialog', lambda d: d.dismiss())
            seen_cyr, seen_over = set(), {}
            for state, code in STATES.items():
                page.evaluate(code)
                if state == 'online-lobby':
                    page.evaluate("document.querySelector('[data-a=join]') && (document.getElementById('roomInput').value='AB', document.querySelector('[data-a=join]').click())")
                    page.evaluate("toast('⏱ Время вышло — ваш ход пропущен')")
                page.wait_for_timeout(250)
                for (w, h) in VIEWPORTS:
                    page.set_viewport_size({'width': w, 'height': h})
                    page.wait_for_timeout(120)
                    seen_cyr.update(page.evaluate(JS_CYR) if lang != 'ru' else [])
                    for o in page.evaluate(JS_OVERFLOW):
                        seen_over.setdefault('%s @%d' % (o, w), state)
                    if SHOTS:
                        Path('/tmp/pc-shots').mkdir(exist_ok=True)
                        page.screenshot(path='/tmp/pc-shots/%s-%s-%d.png' % (lang, state, w))
            # окно правил
            page.evaluate("setMode('pvp'); document.getElementById('rulesOverlay').classList.add('open')")
            for (w, h) in VIEWPORTS:
                page.set_viewport_size({'width': w, 'height': h})
                page.wait_for_timeout(100)
                seen_cyr.update(page.evaluate(JS_CYR) if lang != 'ru' else [])
                for o in page.evaluate(JS_OVERFLOW):
                    seen_over.setdefault('%s @%d' % (o, w), 'rules')
                if SHOTS:
                    page.screenshot(path='/tmp/pc-shots/%s-rules-%d.png' % (lang, w))
            print('== %s: кириллица в DOM: %d · переполнений: %d · js-ошибок: %d' % (lang, len(seen_cyr), len(seen_over), len(errors)))
            for c in sorted(seen_cyr): print('   RU  ', c)
            for o, st in seen_over.items(): print('   OVER', o, '[%s]' % st)
            for e in errors: print('   ERR ', e)
            problems += len(seen_cyr) + len(seen_over) + len(errors)
            ctx.close()
        b.close()
    print('\nИТОГО проблем:', problems)
    return 1 if problems else 0


if __name__ == '__main__':
    sys.exit(main())
