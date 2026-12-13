#!/usr/bin/env python3
"""Проверка CrazyGames-сборки в настоящем браузере (нужны playwright + chromium и интернет для SDK).

  python3 cg.py && python3 tests/check_cg.py [папка_для_скриншотов]

Открывает crazygames/index.html с ?useLocalSdk=true, играет партии против ИИ и проверяет:
нет ошибок в консоли, gameplayStart при старте, gameplayStop на итогах, реклама блокирует интерфейс
и возвращает управление, muteAudio выключает звук, подсказки обучения исчезают после действия.
"""
import functools, http.server, re, sys, threading, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = Path(sys.argv[1]) if len(sys.argv) > 1 else None
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a, **k): pass
H = functools.partial(Quiet, directory=str(ROOT / 'crazygames'))
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{srv.server_port}/index.html'

EVENTS = [(r'Requesting gameplay start', 'gameplayStart'), (r'Requesting gameplay stop', 'gameplayStop'),
          (r'(?i)request(ing)? .*ad.*midgame|midgame.*ad', 'requestAd:midgame'), (r'(?i)update room', 'updateRoom'), (r'(?i)left room', 'leftRoom')]
fails = []
def check(ok, msg):
    print(('  ok   ' if ok else '  FAIL ') + msg)
    if not ok: fails.append(msg)

def play_match(page, limit=80):
    """Красный ходит в первые свободные клетки, пока партия не закончится."""
    for _ in range(limit):
        if page.evaluate('over'): return True
        if page.evaluate("gameMode==='ai' && current==='blue'"): page.wait_for_timeout(120); continue
        i = page.evaluate("(()=>{const o=[11,12,13,14,15,16,17,18,28,38,48,58,68,78,87].find(i=>!board[i]&&!flags[i]); return o ?? board.findIndex((c,i)=>!c&&!flags[i]);})()")
        page.evaluate(f'onCellTap({i})'); page.wait_for_timeout(60)
    return page.evaluate('over')

with sync_playwright() as p:
    br = p.chromium.launch()
    def open_page(w=907, h=510, q='?useLocalSdk=true', mobile=False):
        ctx = br.new_context(viewport={'width': w, 'height': h}, has_touch=mobile, is_mobile=mobile)
        pg = ctx.new_page(); logs = []; pg.sdk_events = []; pg.sdk_raw = []
        def on_console(m):
            if m.type in ('error', 'warning'): logs.append((m.type, m.text))
            txt = m.text.replace('%c', '').split('color: white;')[-1].strip()
            pg.sdk_raw.append(txt)
            for rx, name in EVENTS:
                if re.search(rx, txt): pg.sdk_events.append(name); break
        pg.on('console', on_console)
        pg.on('pageerror', lambda e: logs.append(('pageerror', str(e))))
        pg.goto(BASE + q); return pg, logs

    print('1. Старт, подсказки, gameplayStart')
    pg, logs = open_page()
    pg.wait_for_timeout(3500)
    log = pg.sdk_events
    check('gameplayStart' in log, f'gameplayStart пришёл при старте: {log}')
    check(pg.evaluate("gameMode") == 'ai', 'вход сразу в игру против ИИ')
    hint0 = pg.inner_text('#hint'); check(pg.locator('.cell.cg-glow').count() > 0, 'шаг 1: подсвечены клетки у флага — ' + hint0)
    if SHOTS: pg.screenshot(path=str(SHOTS / 'cg-907x510-start.png'))
    pg.evaluate('onCellTap(12)'); pg.wait_for_timeout(900)
    check(pg.locator('.cell.cg-glow').count() == 0 and pg.inner_text('#hint') != hint0, 'подсказка сменилась после хода: ' + pg.inner_text('#hint'))
    pg.wait_for_timeout(600); pg.evaluate('onCellTap(13)'); pg.wait_for_timeout(900)
    check(pg.locator('.tool.cg-glow').count() == 2, 'шаг 3: подсвечены звезда и стена: ' + pg.inner_text('#hint'))
    pg.evaluate("document.querySelector('[data-tool=star]').click()"); pg.wait_for_timeout(500)
    check('cg-tut' not in pg.get_attribute('#hint', 'class'), 'обучение исчезло после выбора звезды')
    check(pg.evaluate('JSON.parse(localStorage.tw_save).tut') is True, 'tut=true сохранён (localStorage-запас)')

    print('2. Партии, итоги, gameplayStop, реклама')
    for n in (1, 2):
        pg.evaluate('build()'); pg.wait_for_timeout(300)
        check(play_match(pg), f'партия {n} дошла до конца')
        pg.wait_for_timeout(3600)
        check(pg.locator('#cgRes.open').count() == 1, f'панель итогов открыта (партия {n}): ' + pg.inner_text('#cgResTitle'))
        if n == 1 and SHOTS: pg.screenshot(path=str(SHOTS / 'cg-907x510-result.png'))
        check(pg.sdk_events.count('gameplayStop') >= 1, 'gameplayStop на итогах')
        if n == 1: pg.click('#cgAgain'); pg.wait_for_timeout(500); check(not pg.evaluate('over'), 'первая партия: «Ещё раз» без рекламы')
    pg.click('#cgAgain'); pg.wait_for_timeout(400)
    check('requestAd:midgame' in pg.sdk_events, 'midgame запрошен на «Ещё раз» после 2-й партии')
    on = pg.locator('#cgAd.on').count() == 1
    check(on, 'шторка поверх интерфейса во время рекламы')
    if SHOTS: pg.screenshot(path=str(SHOTS / 'cg-907x510-ad.png'))
    for _ in range(60):
        if pg.locator('#cgAd.on').count() == 0: break
        pg.wait_for_timeout(500)
    check(pg.locator('#cgAd.on').count() == 0 and not pg.evaluate('over'), 'после рекламы шторка снята и началась новая партия')
    pg.wait_for_timeout(500); check(pg.sdk_events[-1] == 'gameplayStart', 'gameplayStart после возврата управления')
    bad = [l for l in logs if l[0] in ('error', 'pageerror')]
    check(not bad, f'нет ошибок в консоли: {bad[:3]}')
    print('   предупреждения:', [l for l in logs if l[0] == 'warning'][:3])
    pg.context.close()

    print('3. muteAudio и язык платформы')
    pg, logs = open_page(q='?useLocalSdk=true&muteAudio=true')
    pg.wait_for_timeout(2500)
    check(pg.evaluate("document.getElementById('cgSnd').disabled && document.getElementById('cgSnd').textContent==='🔇'"), 'muteAudio=true: кнопка звука выключена и заблокирована')
    check(pg.evaluate("document.documentElement.lang") == 'en', 'язык по умолчанию — английский: ' + pg.inner_text('#cgMut'))
    pg.context.close()

    print('4. Телефон 800x450 / десктоп 1280x720')
    for w, h, mob, nm in ((800, 450, True, 'mobile'), (1280, 720, False, 'desktop')):
        pg, logs = open_page(w, h, mobile=mob); pg.wait_for_timeout(3000)
        ov = pg.evaluate('document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight + 2')
        print('   systemInfo:', pg.evaluate('JSON.stringify(CrazyGames.SDK.user.systemInfo.device)'))
        print(f'   {nm}: isTouch={pg.evaluate("isTouch")}, прокрутка страницы={ov}')
        if SHOTS: pg.screenshot(path=str(SHOTS / f'cg-{w}x{h}.png'))
        check(not [l for l in logs if l[0] in ('error', 'pageerror')], f'{nm}: нет ошибок в консоли')
        pg.context.close()

    print('5. Онлайн: Instant Multiplayer, приглашение, комната не найдена, бот')
    A, la = open_page(q='?useLocalSdk=true&instantJoin=true'); A.wait_for_timeout(4000)
    code = A.evaluate('roomCode')
    check(A.evaluate("gameMode") == 'online' and bool(code), f'instantJoin: сразу создана приватная комната {code}')
    check('updateRoom' in A.sdk_events, 'updateRoom при создании комнаты')
    B, lb = open_page(q=f'?useLocalSdk=true&czy_invite=true&room={code}'); B.wait_for_timeout(6000)
    check(B.evaluate('roomCode') == code and bool(B.evaluate('myColor')) and bool(A.evaluate('myColor')), 'заход по приглашению: оба в партии')
    check(A.sdk_events.count('updateRoom') >= 2, 'комната стала неоткрытой (isJoinable:false) после захода второго: ' + str(A.sdk_events.count('updateRoom')))
    check(A.sdk_events[-1:] == ['gameplayStart'] or 'gameplayStart' in A.sdk_events, 'gameplayStart когда соперник на месте')
    nm = A.evaluate("document.querySelector('#plMe .nm').textContent + ' / ' + document.querySelector('#plOpp .nm').textContent")
    check('User1' in nm, 'ники CrazyGames в панели матча: ' + nm)
    B.close(); A.wait_for_timeout(500); A.evaluate("document.querySelector('[data-a=leave]') && leaveOnline()"); A.wait_for_timeout(800)
    check('leftRoom' in A.sdk_events, 'leftRoom при выходе из комнаты')
    C, lc = open_page(q='?useLocalSdk=true&czy_invite=true&room=ZZZ9'); C.wait_for_timeout(12500)
    check('closed' in C.inner_text('.online-err') if C.locator('.online-err').count() else False, 'несуществующая комната: понятное сообщение')
    ctx = br.new_context(viewport={'width': 907, 'height': 510}); D = ctx.new_page(); dl = []
    D.on('pageerror', lambda e: dl.append(str(e)))
    ctx.route(re.compile(r'.*supabase\.co.*'), lambda r: r.abort())
    D.goto(BASE + '?useLocalSdk=true'); D.wait_for_timeout(2500)
    D.evaluate("setMode('online'); findRandom()"); D.wait_for_timeout(9500)
    check(D.evaluate('gameMode') == 'ai', 'нет игроков/сервера: ушли в игру с ботом (режим ai)')
    check(not dl, f'без исключений JS: {dl}')
    for pg_ in (A, C, D): pg_.context.close()
    br.close()
print('\nОШИБОК:', len(fails)) if fails else print('\nВсе проверки CrazyGames-сборки прошли')
sys.exit(1 if fails else 0)
