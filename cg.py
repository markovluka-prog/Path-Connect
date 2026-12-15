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
FILES = ['ai-engine.js', 'online.js', 'cg.js', 'dict.js', 'i18n.js', 'vendor/supabase.min.js',
         'vendor/THIRD_PARTY_LICENSES.txt', 'assets/logo-dark.png']   # лицензии MIT/Apache обязаны лежать рядом с библиотекой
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
    html = patch(html, '<script src="online.js"></script>', '<script src="online.js"></script>\n<script src="cg.js"></script>', 'cg.js')

    online = (ROOT / 'online.js').read_text(encoding='utf-8')
    online = re.sub(r"const WEB_URL = '[^']*';", "const WEB_URL = '';", online, count=1)   # ссылки на сторонние сайты в сборке не нужны
    # Адрес страницы в iframe CrazyGames не трогаем (там czy_invite_params, useLocalSdk, muteAudio), а свои ?room= не нужны:
    # приглашения идут через game.inviteParams / addJoinRoomListener (cg.js).
    online = patch(online, "  if (location.search.includes('room=')) history.replaceState(null, '', location.pathname);\n", '', 'replaceState при выходе')
    online = patch(online, "  if (!random) history.replaceState(null, '', location.pathname + '?room=' + code);\n", '', 'replaceState при входе')
    online = patch(online, "const urlRoom = new URLSearchParams(location.search).get('room');", 'const urlRoom = null;', '?room=')

    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    (OUT / 'index.html').write_text(html, encoding='utf-8')
    for f in FILES:
        dst = OUT / f
        dst.parent.mkdir(parents=True, exist_ok=True)
        if f == 'online.js':
            dst.write_text(online, encoding='utf-8')
        else:
            shutil.copyfile(ROOT / f, dst)

    names = sorted(p.relative_to(OUT).as_posix() for p in OUT.rglob('*') if p.is_file())
    with zipfile.ZipFile(ZIP, 'w', zipfile.ZIP_DEFLATED) as z:
        for n in names:
            z.write(OUT / n, n)
    total = sum((OUT / n).stat().st_size for n in names)
    print(f'crazygames/: {len(names)} файлов, {total / 1048576:.2f} МБ без сжатия (цель ≤ {LIMIT_MB} МБ, лимит 50), zip {ZIP.stat().st_size / 1048576:.2f} МБ')
    # абсолютные адреса в собранных файлах: только SDK и Supabase (онлайн)
    urls = set()
    for n in names:
        if n.endswith(('.html', '.js')) and not n.startswith('vendor/'):
            urls |= set(re.findall(r'https?://[^\s\'"`)<>]+', (OUT / n).read_text(encoding='utf-8')))
    print('внешние адреса:', *sorted(urls), sep='\n  ')


if __name__ == '__main__':
    main()
