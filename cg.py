#!/usr/bin/env python3
"""Сборка версии для CrazyGames (Full Launch).

  python3 cg.py

Берёт исходники игры, НЕ меняя их, и кладёт в crazygames/:
  • index.html — игра + флаг window.TWCG + SDK v3 в <head> + cg.js;
  • остальные файлы (относительные пути) и zip для загрузки на developer.crazygames.com.
Обычная версия (GitHub Pages / iOS) собирается как раньше и про CrazyGames ничего не знает.
"""
import re
import shutil
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'crazygames'
ZIP = OUT / 'path-connect-crazygames.zip'
SDK_URL = 'https://sdk.crazygames.com/crazygames-sdk-v3.js'
FILES = ['ai-engine.js', 'cg.js', 'dict.js', 'i18n.js', 'assets/logo-dark.png']
LIMIT_MB = 20          # цель для мобильной главной (жёсткий лимит CrazyGames — 50 МБ)


def patch(src, old, new, what, count=1):
    if src.count(old) != count:
        sys.exit(f'cg.py: не нашёл место для правки «{what}» — исходник изменился, обновите cg.py')
    return src.replace(old, new)


def main():
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    html = patch(html, '<title>Path Connect</title>',
                 '<title>Path Connect</title>\n<script>window.TWCG = true;</script>\n'
                 f'<script src="{SDK_URL}"></script>', 'SDK в <head>')
    # заставка короче: игра должна быть понятна и доступна сразу
    html = patch(html, 'setTimeout(go,2200)', 'setTimeout(go,1400)', 'длина заставки')
    # Escape не используется как игровая кнопка
    html = patch(html, "    document.addEventListener('keydown', e => { if (e.key === 'Escape') rulesOverlay.classList.remove('open'); });\n", '', 'Escape')
    html = patch(html, '<script src="ai-engine.js"></script>', '<script src="ai-engine.js"></script>\n<script src="cg.js"></script>', 'cg.js')

    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    (OUT / 'index.html').write_text(html, encoding='utf-8')
    for f in FILES:
        dst = OUT / f
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / f, dst)

    names = sorted(p.relative_to(OUT).as_posix() for p in OUT.rglob('*') if p.is_file())
    with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED) as z:
        for n in names:
            z.write(OUT / n, n)
    total = sum((OUT / n).stat().st_size for n in names)
    print(f'crazygames/: {len(names)} файлов, {total / 1048576:.2f} МБ без сжатия (цель ≤ {LIMIT_MB} МБ, лимит 50), zip {ZIP.stat().st_size / 1048576:.2f} МБ')
    # абсолютные адреса в собранных файлах: только SDK CrazyGames
    urls = set()
    for n in names:
        if n.endswith(('.html', '.js')):
            urls |= set(re.findall(r'https?://[^\s\'"`)<>]+', (OUT / n).read_text(encoding='utf-8')))
    print('внешние адреса:', *sorted(urls), sep='\n  ')


if __name__ == '__main__':
    main()
