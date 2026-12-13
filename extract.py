#!/usr/bin/env python3
"""Экстрактор русских строк для рантайм-слоя переводов (i18n.js).

Собирает ВСЕ русские строки из исходников игры (html, js):
  • текстовые узлы HTML и атрибуты title / placeholder / aria-label / alt / value;
  • строковые литералы и шаблонные строки в <script> и .js-файлах
    (комментарии пропускаются). `${выражение}` превращается в `{0}`, `{1}`, …;
  • строки с HTML-разметкой в JS (innerHTML) разбираются как HTML — так же,
    как их увидит рантайм-слой;
  • «смешанные» элементы (текст + <b>…</b>) переводятся целиком — ключом
    служит их innerHTML (правила те же, что в i18n.js: isUnit).

Использование:
  python3 extract.py             — вывести список найденных строк
  python3 extract.py --check     — показать строки без перевода (код возврата 1)
  python3 extract.py --sync      — дописать недостающие строки в i18n/dict.tsv
                                   (с пустыми колонками для перевода)
  python3 extract.py --stats     — только числа

Словарь: i18n/dict.tsv (ru · en · zh · es · de · fr). Сборка в dict.js: build_dict.py.
"""
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# Что сканируем. ai-engine.js и ai-lab.html — лаборатория разработчика, не игра.
SOURCES = ['index.html', 'online.js', 'cg.js']
TSV = ROOT / 'i18n' / 'dict.tsv'
IGNORE = ROOT / 'i18n' / 'ignore.txt'     # строки, которые переводить не нужно
LANGS = ['en', 'zh', 'es', 'de', 'fr']

CYR = re.compile(r'[А-Яа-яЁё]')
ATTRS = ('title', 'placeholder', 'aria-label', 'alt')
INLINE = {'b', 'i', 'em', 'strong', 'u', 'code', 'kbd', 'br', 'sub', 'sup', 'mark'}
VOID = {'br', 'hr', 'img', 'input', 'meta', 'link', 'wbr'}
NO_UNIT = {'script', 'style', 'textarea', 'select', 'option', 'title'}


def norm(s):
    return re.sub(r'\s+', ' ', s).strip()


def renumber(s):
    """{1} {3} → {0} {1}: нумерация подстановок внутри строки с нуля, по порядку."""
    seen = {}
    return re.sub(r'\{(\d+)\}', lambda m: '{%d}' % seen.setdefault(m.group(1), len(seen)), s)


# ---------------------------------------------------------------- JS-сканер
def _unescape(body):
    def rep(m):
        e = m.group(1)
        if e[0] == 'u':
            return chr(int(e[1:].strip('{}'), 16))
        if e[0] == 'x':
            return chr(int(e[1:], 16))
        return {'n': '\n', 't': '\t', 'r': '\r'}.get(e, e)
    return re.sub(r'\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)', rep, body, flags=re.S)


def scan_js(s, i=0, in_expr=False, out=None):
    """Возвращает (индекс, список строк). Для шаблонов `${e}` → `{k}`."""
    if out is None:
        out = []
    n, depth, prev = len(s), 0, ''
    while i < n:
        c = s[i]
        if in_expr:
            if c == '{':
                depth += 1
            elif c == '}':
                if depth == 0:
                    return i + 1, out
                depth -= 1
        if s.startswith('//', i):
            j = s.find('\n', i)
            i = n if j < 0 else j
            continue
        if s.startswith('/*', i):
            j = s.find('*/', i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in '\'"':
            j = i + 1
            while j < n and s[j] != c:
                j += 2 if s[j] == '\\' else 1
            out.append(_unescape(s[i + 1:j]))
            i, prev = j + 1, '"'
            continue
        if c == '`':
            i = _template(s, i, out)
            prev = '"'
            continue
        if c == '/':
            if prev == '' or prev in '(,=:[!&|?{};+-*%<>~^':      # литерал регулярки
                j, in_cls = i + 1, False
                while j < n and (in_cls or s[j] != '/'):
                    if s[j] == '\\':
                        j += 1
                    elif s[j] == '[':
                        in_cls = True
                    elif s[j] == ']':
                        in_cls = False
                    j += 1
                i, prev = j + 1, ')'
                continue
        if not c.isspace():
            prev = c
        i += 1
    return i, out


def _template(s, i, out):
    n, j, buf, k = len(s), i + 1, [], 0
    while j < n:
        c = s[j]
        if c == '\\':
            buf.append(s[j:j + 2])
            j += 2
        elif c == '`':
            out.append(_unescape(''.join(buf)))
            return j + 1
        elif s.startswith('${', j):
            j, _ = scan_js(s, j + 2, True, out)
            buf.append('{%d}' % k)
            k += 1
        else:
            buf.append(c)
            j += 1
    return j


# ---------------------------------------------------------------- HTML-дерево
class El:
    def __init__(self, tag, attrs):
        self.tag, self.attrs, self.kids = tag, attrs, []

    def text(self):
        return ''.join(k if isinstance(k, str) else k.text() for k in self.kids)

    def elems(self):
        for k in self.kids:
            if isinstance(k, El):
                yield k
                yield from k.elems()


class Tree(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = El('#root', [])
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        el = El(tag, attrs)
        self.stack[-1].kids.append(el)
        if tag not in VOID:
            self.stack.append(el)

    def handle_startendtag(self, tag, attrs):
        self.stack[-1].kids.append(El(tag, attrs))

    def handle_endtag(self, tag):
        for k in range(len(self.stack) - 1, 0, -1):
            if self.stack[k].tag == tag:
                del self.stack[k:]
                return

    def handle_data(self, data):
        self.stack[-1].kids.append(data)


def esc_text(s):
    return s.replace('&', '&amp;').replace('\u00a0', '&nbsp;').replace('<', '&lt;').replace('>', '&gt;')


def esc_attr(s):
    return s.replace('&', '&amp;').replace('\u00a0', '&nbsp;').replace('"', '&quot;')


def inner_html(el):
    out = []
    for k in el.kids:
        if isinstance(k, str):
            out.append(esc_text(k))
        else:
            a = ''.join(' %s="%s"' % (n, esc_attr(v or '')) for n, v in k.attrs)
            out.append('<%s%s>' % (k.tag, a) if k.tag in VOID else '<%s%s>%s</%s>' % (k.tag, a, inner_html(k), k.tag))
    return ''.join(out)


def is_unit(el):
    """Те же правила, что isUnit в i18n.js."""
    if el.tag in NO_UNIT or not CYR.search(el.text()):
        return False
    kids = list(el.elems())
    if not any(k.tag in INLINE for k in kids):      # нужна хотя бы одна <b>/<i>/<br>…
        return False
    for k in kids:
        if any(n == 'id' for n, _ in k.attrs):
            return False
        if k.tag in INLINE:
            continue
        if k.tag == 'span' and not CYR.search(k.text()):
            continue
        return False
    return True


def walk(el, add):
    if el.tag in ('script', 'style'):
        return
    for name, val in el.attrs:
        if name in ATTRS or (name == 'value' and (el.tag == 'button' or ('type', 'button') in el.attrs)):
            if val and CYR.search(val):
                add(val)
    if is_unit(el):
        add(inner_html(el))
        return
    for k in el.kids:
        if isinstance(k, str):
            if CYR.search(k):
                add(k)
        else:
            walk(k, add)


def from_html(src, add, js_add):
    p = Tree()
    p.feed(src)
    p.close()

    def go(el):
        if el.tag == 'script':
            js_add(''.join(k for k in el.kids if isinstance(k, str)))
            return
        if el.tag == 'style':
            return
        for k in el.kids:
            if isinstance(k, El):
                go(k)
    go(p.root)
    for k in p.root.kids:
        if isinstance(k, El):
            walk(k, add)
        elif CYR.search(k):          # текст на верхнем уровне фрагмента
            add(k)


# ---------------------------------------------------------------- сбор
def collect():
    found = {}      # строка → список файлов

    def make_add(fname):
        def add(s):
            s = renumber(norm(s))
            if not s or not CYR.search(s) or len(re.findall(r'[A-Za-zА-Яа-яЁё]', s)) < 2:
                return
            found.setdefault(s, [])
            if fname not in found[s]:
                found[s].append(fname)
        return add

    for f in SOURCES:
        src = (ROOT / f).read_text(encoding='utf-8')
        add = make_add(f)

        def js_add(code, add=add):
            for s in scan_js(code)[1]:
                if not CYR.search(s):
                    continue
                if re.search(r'<[A-Za-z/][^>]*>', s):          # HTML-фрагмент в JS
                    from_html(s, add, lambda c: None)
                else:
                    add(s)
        if f.endswith('.js'):
            js_add(src)
        else:
            from_html(src, add, js_add)
    for s in load_ignore():
        found.pop(s, None)
    return found


def load_ignore():
    if not IGNORE.exists():
        return set()
    return {norm(l) for l in IGNORE.read_text(encoding='utf-8').splitlines() if l.strip() and not l.startswith('#')}


# ---------------------------------------------------------------- TSV
def tsv_esc(s):
    return s.replace('\\', '\\\\').replace('\t', '\\t').replace('\n', '\\n')


def tsv_unesc(s):
    return re.sub(r'\\([\\tn])', lambda m: {'\\': '\\', 't': '\t', 'n': '\n'}[m.group(1)], s)


def load_tsv():
    rows = {}
    if not TSV.exists():
        return rows
    for ln, line in enumerate(TSV.read_text(encoding='utf-8').splitlines()):
        if ln == 0 or not line.strip():
            continue
        cells = [tsv_unesc(c) for c in line.split('\t')]
        cells += [''] * (6 - len(cells))
        rows[cells[0]] = dict(zip(LANGS, cells[1:6]))
    return rows


def main(argv):
    found = collect()
    rows = load_tsv()
    missing = [s for s in found if s not in rows]
    partial = [s for s in found if s in rows and any(not rows[s][l].strip() for l in LANGS)]
    stale = [s for s in rows if s not in found]

    if '--check' in argv or '--sync' in argv:
        print('Найдено русских строк: %d · в словаре: %d' % (len(found), len(found) - len(missing)))
        if missing:
            print('\nБЕЗ ПЕРЕВОДА (нет в i18n/dict.tsv): %d' % len(missing))
            for s in missing:
                print('  • %s   [%s]' % (s, ', '.join(found[s])))
        if partial:
            print('\nПЕРЕВЕДЕНЫ НЕ НА ВСЕ ЯЗЫКИ: %d' % len(partial))
            for s in partial:
                print('  • %s  (пусто: %s)' % (s, ', '.join(l for l in LANGS if not rows[s][l].strip())))
        if stale:
            print('\nУстарели (в словаре, но в исходниках не найдены): %d' % len(stale))
            for s in stale:
                print('  · %s' % s)
        if '--sync' in argv and missing:
            with TSV.open('a', encoding='utf-8') as fh:
                for s in missing:
                    fh.write(tsv_esc(s) + '\t' * 5 + '\n')
            print('\nДописано %d строк в %s — заполните колонки и запустите build_dict.py' % (len(missing), TSV.relative_to(ROOT)))
        if not missing and not partial:
            print('OK: все строки переведены.')
        return 1 if (missing or partial) else 0

    if '--stats' in argv:
        print(len(found))
        return 0
    for s, files in found.items():
        print(s)
    print('\n# всего: %d' % len(found), file=sys.stderr)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
