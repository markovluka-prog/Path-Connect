#!/usr/bin/env python3
"""Собирает i18n/dict.tsv → dict.js (window.I18N_DICT) и проверяет словарь.

  python3 build_dict.py

Проверки (при ошибке dict.js не пишется):
  • заполнены все 5 языков;
  • набор подстановок {0}, {1}… совпадает с русским оригиналом;
  • набор HTML-тегов совпадает с русским оригиналом;
  • в переводах нет кириллицы;
  • нет дублей ключей.
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract import LANGS, TSV, ROOT, CYR, tsv_unesc  # noqa: E402

OUT = ROOT / 'dict.js'


def main():
    lines = TSV.read_text(encoding='utf-8').splitlines()
    assert lines[0].split('\t') == ['ru'] + LANGS, 'шапка dict.tsv должна быть: ru ' + ' '.join(LANGS)
    dic, errors = {}, []
    for n, line in enumerate(lines[1:], 2):
        if not line.strip():
            continue
        cells = [tsv_unesc(c) for c in line.split('\t')]
        if len(cells) != 6:
            errors.append('строка %d: ожидалось 6 колонок, а их %d' % (n, len(cells)))
            continue
        ru, tr = cells[0], dict(zip(LANGS, cells[1:]))
        if ru in dic:
            errors.append('строка %d: дубль ключа «%s»' % (n, ru))
        ph = lambda s: sorted(re.findall(r'\{\d+\}', s))
        tags = lambda s: sorted(re.findall(r'</?[a-z]+[^>]*>', s))
        for l in LANGS:
            v = tr[l]
            if not v.strip():
                errors.append('строка %d: нет перевода %s для «%s»' % (n, l, ru))
                continue
            if CYR.search(v):
                errors.append('строка %d: кириллица в %s: «%s»' % (n, l, v))
            if ph(v) != ph(ru):
                errors.append('строка %d: подстановки %s не совпадают в %s: «%s»' % (n, ph(ru), l, v))
            if tags(v) != tags(ru):
                errors.append('строка %d: HTML-теги не совпадают в %s: «%s»' % (n, l, v))
        dic[ru] = tr
    if errors:
        print('\n'.join(errors))
        print('\ndict.js НЕ собран: %d ошибок' % len(errors))
        return 1
    body = json.dumps(dic, ensure_ascii=False, indent=1)
    OUT.write_text('// Автогенерация: python3 build_dict.py (источник — i18n/dict.tsv). Не править вручную.\n'
                   'window.I18N_DICT = %s;\n' % body, encoding='utf-8')
    print('dict.js: %d строк × %d языков' % (len(dic), len(LANGS)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
