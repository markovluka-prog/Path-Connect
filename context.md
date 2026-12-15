# Path Connect — контекст для Claude

**Статус (2026-10-19):** веб-игра работает (GitHub Pages), iOS-обёртка готова к сборке в Xcode, в App Store ещё не отправлено.

## Что сделано
- Правило: кто **запер** кого-либо (соперника или себя) — проигрывает (`canStillConnect`, `declareLockWin`).
- Анимация линии пути при победе (`findWinPath`, `drawWinLine`).
- Онлайн-режим (Supabase) удалён 2026-12-15 вместе с `online.js`, `vendor/` и разделами политики: внешних сервисов, кроме SDK CrazyGames в сборке для CrazyGames, нет.
- Мобильная вёрстка, стена в 2 тапа + кнопка поворота, вибрация (Capacitor Haptics).
- iOS: `ios/` (Capacitor 7, SPM), `assets/` иконка/сплэш, `appstore/` метаданные и скриншоты.
- Страницы поддержки: репо My-Projects → `support.pc.html`, `privacy-policy.pc.html`.

## Что дальше
- Лука на Mac: подпись, Archive, загрузка в App Store Connect (см. `appstore/APPSTORE.md`).
- Лука дорабатывает ИИ сам — логику ИИ без запроса не трогать.

## Что нельзя ломать
- `cg.js` оборачивает по имени: haptic, build, setMode, setLevel, updateStatus, declareWin, declareLockWin; читает board, used, over, tool, flags, gameMode, aiLevel, winPath, toolBtns, hintEl, grid, isTouch.
- UI-логику тапов держать в `onCellTap`, правила хода — в `onClick`.
- `finishTurn()` должен быть безопасен без хода (ИИ без ходов пропускает).
- После правок веб-файлов: `npm run ios:sync`.
