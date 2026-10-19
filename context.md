# Path Connect — контекст для Claude

**Статус (2026-10-19):** веб-игра работает (GitHub Pages), iOS-обёртка готова к сборке в Xcode, в App Store ещё не отправлено.

## Что сделано
- Правило: кто **запер** кого-либо (соперника или себя) — проигрывает (`canStillConnect`, `declareLockWin`).
- Анимация линии пути при победе (`findWinPath`, `drawWinLine`).
- Онлайн через Supabase Realtime (`online.js`), таймаут хода 15 с.
- Мобильная вёрстка, стена в 2 тапа + кнопка поворота, вибрация (Capacitor Haptics).
- iOS: `ios/` (Capacitor 7, SPM), `assets/` иконка/сплэш, `appstore/` метаданные и скриншоты.
- Страницы поддержки: репо My-Projects → `support.pc.html`, `privacy-policy.pc.html`.

## Что дальше
- Лука на Mac: подпись, Archive, загрузка в App Store Connect (см. `appstore/APPSTORE.md`).
- Лука дорабатывает ИИ сам — логику ИИ без запроса не трогать.

## Что нельзя ломать
- `online.js` оборачивает по имени: onClick, onEnter, build, setMode, updateStatus, declareWin, declareLockWin; читает board, current, over, tool, used, wallDir, flags, toolBtns, statusEl, hintEl, COLORS, gameMode.
- Сетевые ходы идут через оригинальный `onClick` — UI-логику тапов держать в `onCellTap`.
- `finishTurn()` должен быть безопасен без хода (таймаут = пропуск).
- `.env` (service_role) никогда не коммитить; в `online.js` — только anon-ключ.
- После правок веб-файлов: `npm run ios:sync`.
