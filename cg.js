// ============================================================
//  CrazyGames: интеграция SDK v3 + режимы удержания.
//
//  Подключается ТОЛЬКО в сборке для CrazyGames (python3 cg.py), где выставлен
//  window.TWCG = true. В обычную сборку / iOS файл не входит.
//  Ничего не переписывает в игре: оборачивает функции по имени так же, как online.js.
//  Вне доменов CrazyGames SDK отключён — игра работает и без него (sdk = null).
// ============================================================
(function () {
  'use strict';
  if (!window.TWCG) return;

  const $ = id => document.getElementById(id);
  const qs = s => document.querySelector(s);
  let sdk = null;                 // window.CrazyGames.SDK, если он включён на этом домене
  let ready = false;              // сохранение прочитано
  let user = null;                // { username, profilePictureUrl } или null (гость)
  let sdkMute = false;            // game.settings.muteAudio (важнее кнопки звука)
  let adActive = false, adMute = false;
  let mut = 'classic', dailyRun = false, internalMode = false;
  let lastWinner = null, ended = false, resOpen = false, resTimer = 0, matchStart = Date.now();

  // ---------- сохранение: SDK data → запасной localStorage ----------
  const SAVE_KEY = 'tw_save', OLD_LANG_KEY = 'tw_lang';
  let save = { v: 1, tut: false, snd: true, lang: null, level: null, stats: { played: 0, wins: 0, streak: 0, best: 0 }, daily: { last: null, days: 0 } };
  const store = {
    get(k) {
      try { if (sdk) { const v = sdk.data.getItem(k); if (v != null) return v; } } catch (e) { /* Progress Save выключен */ }
      try { return localStorage.getItem(k); } catch (e) { return null; }
    },
    set(k, v) {
      try { if (sdk) sdk.data.setItem(k, v); } catch (e) { /* Progress Save выключен */ }
      try { localStorage.setItem(k, v); } catch (e) { /* приватный режим */ }
    },
  };
  function loadSave() {
    try {
      const o = JSON.parse(store.get(SAVE_KEY) || 'null');
      if (o && typeof o === 'object') save = Object.assign(save, o, { stats: Object.assign(save.stats, o.stats), daily: Object.assign(save.daily, o.daily) });
    } catch (e) { /* битое сохранение — начинаем заново */ }
    // перенос старого ключа языка (до CrazyGames язык жил только в localStorage)
    try { const old = localStorage.getItem(OLD_LANG_KEY); if (old && !save.lang) save.lang = old; } catch (e) { /* ничего */ }
  }
  function saveNow() { store.set(SAVE_KEY, JSON.stringify(save)); }

  // ---------- звук: свой, синтезированный (файлов нет) ----------
  let ac = null;
  const muted = () => sdkMute || adMute || save.snd === false;
  function ensureAudio() {
    if (muted()) return;
    try {
      if (!ac) { const A = window.AudioContext || window.webkitAudioContext; if (A) ac = new A(); }
      // после прерывания звука на iOS контекст «interrupted» — возобновляем по жесту
      if (ac && ac.state !== 'running') { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); }
    } catch (e) { /* без звука */ }
  }
  function beep(freq, dur, type, vol, delay) {
    if (!ac || muted() || ac.state !== 'running') return;
    const t = ac.currentTime + (delay || 0), o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.07, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function sfx(kind) {
    if (kind === 'move') beep(520, 0.07, 'triangle', 0.06);
    else if (kind === 'win') [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.18, 'triangle', 0.07, i * 0.1));
    else if (kind === 'lose') { beep(247, 0.22, 'sawtooth', 0.04); beep(185, 0.32, 'sawtooth', 0.04, 0.2); }
    else if (kind === 'click') beep(660, 0.05, 'sine', 0.05);
  }
  ['pointerdown', 'keydown', 'touchend'].forEach(ev => document.addEventListener(ev, ensureAudio, true));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ac && ac.state !== 'running') ac.resume().catch(() => {}); });
  const _haptic = haptic;
  haptic = function (kind) { _haptic(kind); if (kind === 'move') sfx('move'); };

  // ---------- интерфейс ----------
  const css = document.createElement('style');
  css.textContent = `
  .cg-row { display: flex; gap: 6px; width: 100%; justify-content: center; flex-wrap: wrap; }
  .cg-row[hidden] { display: none; }
  .cg-btn { background: rgba(0,0,0,0.2); border: none; color: var(--text-muted); padding: 6px 12px; font-size: 13px; font-weight: 600; border-radius: 6px; cursor: pointer; white-space: nowrap; transition: all 0.2s; }
  @media (hover: hover) { .cg-btn:hover { color: var(--text); background: var(--border); } }
  .cg-btn.done { color: var(--accent); }
  @media (pointer: coarse) { .cg-btn { min-height: 44px; } }
  @media (max-height: 420px) { .cg-btn { padding: 4px 8px; font-size: 12px; } }
  .cg-snd { font-size: 13px; }
  .cg-snd:disabled { opacity: .4; cursor: not-allowed; }
  .hint.cg-tut { color: var(--accent); font-weight: 600; }
  .cg-skip { background: none; border: none; color: var(--text-muted); font-size: 12px; text-decoration: underline; cursor: pointer; margin-top: -6px; }
  .cg-skip[hidden] { display: none; }
  .cell.cg-glow:not(.filled) { animation: cgGlow .9s ease-in-out infinite alternate; box-shadow: inset 0 0 0 2px var(--accent); }
  .tool.cg-glow { animation: cgGlow .9s ease-in-out infinite alternate; border-color: var(--accent); }
  @keyframes cgGlow { from { background: rgba(166,227,161,.06); } to { background: rgba(166,227,161,.38); } }
  #cgAd { position: fixed; inset: 0; z-index: 10000; background: rgba(8,8,16,.92); display: none; align-items: center; justify-content: center; color: var(--text); font-size: 15px; font-weight: 600; }
  #cgAd.on { display: flex; }
  .cg-res { text-align: center; }
  .cg-res .cg-ico { font-size: 44px; line-height: 1; }
  .cg-res h2 { margin: 8px 0 4px; background: none; -webkit-text-fill-color: var(--text); color: var(--text); }
  .cg-res .cg-sub { color: var(--text-muted); font-size: 13px; }
  .cg-res .cg-goal { margin: 14px 0 4px; padding: 10px; border-radius: 10px; background: rgba(0,0,0,.25); font-size: 13px; line-height: 1.6; text-align: left; }
  .cg-res .close { margin-top: 14px; }
  .cg-res .cg-alt { display: block; width: 100%; margin-top: 8px; background: var(--border); color: var(--text); border: none; padding: 10px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; }
  .cg-res .cg-alt[hidden] { display: none; }
  .cg-res .cg-av { width: 20px; height: 20px; border-radius: 50%; vertical-align: -5px; margin-right: 4px; }
  @media (max-height: 420px) { .cg-res .cg-ico { display: none; } .cg-res .cg-goal { margin-top: 8px; padding: 6px 10px; } }
  .cg-privacy { width: 100%; max-width: 440px; text-align: center; color: var(--text-muted); font-size: 12px; line-height: 1.5; }
  .cg-privacy a { color: var(--text-muted); text-decoration: underline; white-space: nowrap; }
  @media (hover: hover) { .cg-privacy a:hover { color: var(--text); } }
  .online-panel[hidden] + .cg-privacy { display: none; }
  `;
  document.head.appendChild(css);

  // уведомление о конфиденциальности под онлайн-панелью: ник уходит на свой сервер (Supabase), а это
  // «данные сверх событий SDK» — CrazyGames требует простое уведомление без блокирующего окна (User Consent).
  // Ставится соседом панели, а не внутрь: renderPanel() перезаписывает её innerHTML. Видна только вместе с панелью (CSS выше).
  const PRIVACY_URL = 'https://markovluka-prog.github.io/Path-Connect/privacy.html';
  const privacy = document.createElement('div'); privacy.className = 'cg-privacy';
  const privacyTxt = document.createElement('span'); privacyTxt.textContent = 'Соперник видит ваш ник';
  const privacyLink = document.createElement('a');
  privacyLink.href = PRIVACY_URL; privacyLink.target = '_blank'; privacyLink.rel = 'noopener noreferrer';
  privacyLink.textContent = 'Политика конфиденциальности';
  privacy.append('🔒 ', privacyTxt, ' · ', privacyLink);
  panel.after(privacy);

  // кнопка звука рядом с «?»
  const sndBtn = document.createElement('button');
  sndBtn.className = 'rules-btn cg-snd'; sndBtn.id = 'cgSnd'; sndBtn.setAttribute('aria-label', 'Звук');
  qs('.title-row').appendChild(sndBtn);
  function paintSnd() { sndBtn.textContent = muted() ? '🔇' : '🔊'; sndBtn.disabled = sdkMute; }
  sndBtn.addEventListener('click', () => { if (sdkMute) return; save.snd = save.snd === false; saveNow(); ensureAudio(); paintSnd(); sfx('click'); });

  // режим партии (мутатор) и задание дня
  const MUTS = ['classic', 'nostar', 'nowall'];
  const MUT_LABEL = { classic: '🎲 Классика', nostar: '🚫⭐ Без звезды', nowall: '🚫🧱 Без стены' };
  // свои классы (не .mode-btn): setMode() в index.html перебирает все .mode-btn и ждёт у них onclick
  const row = document.createElement('div'); row.className = 'cg-row';
  const mutBtn = document.createElement('button'); mutBtn.className = 'cg-btn'; mutBtn.id = 'cgMut';
  const dailyBtn = document.createElement('button'); dailyBtn.className = 'cg-btn'; dailyBtn.id = 'cgDailyBtn';
  row.append(mutBtn, dailyBtn);
  qs('.tools').before(row);

  const utcDay = () => Math.floor(Date.now() / 864e5);
  const dailyMut = () => MUTS[utcDay() % MUTS.length];
  const dailyDone = () => save.daily.last === utcDay();
  function paintRow() {
    mutBtn.textContent = MUT_LABEL[mut];
    dailyBtn.textContent = dailyDone() ? '✅ Задание дня' : '📅 Задание дня';
    dailyBtn.classList.toggle('done', dailyDone());
    row.hidden = gameMode === 'online';
  }
  mutBtn.addEventListener('click', () => { mut = MUTS[(MUTS.indexOf(mut) + 1) % MUTS.length]; dailyRun = false; paintRow(); build(); });
  function startDaily() {
    if (aiLevel === 'easy') setLevel('medium');          // задание дня — не на «Легко»
    dailyRun = true; mut = dailyMut(); internalMode = true;
    try { setMode('ai'); } finally { internalMode = false; }
    paintRow();
  }
  dailyBtn.addEventListener('click', startDaily);

  function applyMutator() {
    if (gameMode === 'online') return;
    if (mut === 'nostar') { used.red.star = true; used.blue.star = true; }
    if (mut === 'nowall') { used.red.wall = true; used.blue.wall = true; }
    updateStatus();
  }
  const _setLevel = setLevel;
  setLevel = function (l) { _setLevel(l); save.level = aiLevel; if (ready) saveNow(); };
  const _build = build;
  build = function () { _build(); lastWinner = null; ended = false; matchStart = Date.now(); hideRes(); applyMutator(); };
  const _setMode = setMode;
  setMode = function (mode) { if (!internalMode) dailyRun = false; _setMode(mode); paintRow(); };
  const _updateStatus = updateStatus;
  updateStatus = function () {
    _updateStatus();
    if (gameMode !== 'online') {
      if (mut === 'nostar') $('star-count').textContent = 'Выключено';
      if (mut === 'nowall') $('wall-count').textContent = 'Выключено';
    }
    tutShown = ''; tutorialTick();
  };
  const _dw = declareWin, _dlw = declareLockWin;
  declareWin = function (p, ...r) { lastWinner = p; return _dw(p, ...r); };
  declareLockWin = function (p, ...r) { lastWinner = p; return _dlw(p, ...r); };

  // ---------- обучение первой партии ----------
  const skipBtn = document.createElement('button'); skipBtn.className = 'cg-skip'; skipBtn.hidden = true; skipBtn.textContent = 'Пропустить подсказки';
  hintEl.after(skipBtn);
  let tutShown = '', tutSkipped = false;
  const TUT = [
    'Нажмите на клетку рядом с красным флагом — отсюда начнётся ваш путь',
    'Отлично! Продолжайте цепочку к синему флагу — ИИ будет мешать',
    'Попробуйте ⭐ звезду (диагональные связи) или 🧱 стену (блок из 3 клеток)',
  ];
  function myMoves() { let n = 0; for (const c of board) if (c && c.owner === 'red' && c.type !== 'wall') n++; return n + (used.red.wall ? 1 : 0); }
  function clearGlow() { document.querySelectorAll('.cg-glow').forEach(e => e.classList.remove('cg-glow')); }
  function endTut() { if (save.tut) return; save.tut = true; saveNow(); tutorialTick(); updateStatus(); }
  function tutorialTick() {
    const m = myMoves();
    let step = -1;
    if (ready && !save.tut && !tutSkipped && gameMode === 'ai' && mut === 'classic' && !dailyRun && !over && !$('splash')) {
      if (m >= 3 || (m === 2 && tool !== 'normal')) { save.tut = true; saveNow(); } else step = m;
    }
    skipBtn.hidden = step < 0;
    if (step < 0) { tutShown = ''; hintEl.classList.remove('cg-tut'); clearGlow(); return; }
    if (tutShown !== TUT[step]) {
      tutShown = TUT[step]; hintEl.textContent = TUT[step]; hintEl.classList.add('cg-tut'); clearGlow();
      if (step === 0) [1, 10, 12, 21].forEach(i => { if (!board[i] && !flags[i]) grid.children[i].classList.add('cg-glow'); });
      if (step === 2) toolBtns.forEach(b => { if (b.dataset.tool !== 'normal' && !b.disabled) b.classList.add('cg-glow'); });
    }
  }
  skipBtn.addEventListener('click', () => { tutSkipped = true; endTut(); });

  // ---------- реклама ----------
  const curtain = document.createElement('div'); curtain.id = 'cgAd'; curtain.textContent = 'Реклама…';
  document.body.appendChild(curtain);
  // midgame только в паузе между партиями; на время ролика — шторка и тишина, любая ошибка = просто продолжаем
  function afterBreak(fn) {
    if (!sdk || save.stats.played < 2) return fn();       // первую партию не прерываем рекламой
    let finished = false, guard = 0;
    const fin = () => { if (finished) return; finished = true; clearTimeout(guard); adActive = false; adMute = false; curtain.classList.remove('on'); paintSnd(); fn(); };
    adActive = true; curtain.classList.add('on');
    guard = setTimeout(fin, 120000);
    try {
      const p = sdk.ad.requestAd('midgame', {
        adStarted: () => { adMute = true; paintSnd(); },
        adFinished: fin,
        adError: fin,
      });
      if (p && p.catch) p.catch(fin);
    } catch (e) { fin(); }
  }

  // ---------- итоги партии ----------
  const res = document.createElement('div'); res.className = 'overlay'; res.id = 'cgRes';
  res.innerHTML = `<div class="modal cg-res">
    <div class="cg-ico" id="cgResIco"></div>
    <h2 id="cgResTitle"></h2>
    <div class="cg-sub" id="cgResSub"></div>
    <div class="cg-goal" id="cgResGoal"></div>
    <button class="close" id="cgAgain">▶ Ещё раз</button>
    <button class="cg-alt" id="cgResDaily">📅 Задание дня</button>
    <button class="cg-alt" id="cgResClose">Посмотреть поле</button>
  </div>`;
  document.body.appendChild(res);
  function hideRes() { clearTimeout(resTimer); resTimer = 0; resOpen = false; res.classList.remove('open'); }
  const humanColor = () => gameMode === 'ai' ? 'red' : gameMode === 'online' ? myColor : null;
  const goalFor = s => [3, 5, 10, 20, 50].find(g => g > s) || s + 10;

  function onEnd() {
    ended = true;
    const me = humanColor();
    const won = me && lastWinner === me, lost = me && lastWinner && lastWinner !== me;
    if (me) {                                           // статистика только против ИИ и онлайн
      const st = save.stats;
      if (lastWinner || over) st.played++;
      if (won) { st.wins++; st.streak++; st.best = Math.max(st.best, st.streak); }
      else if (lost) st.streak = 0;
      if (won && gameMode === 'ai' && dailyRun && aiLevel !== 'easy' && !dailyDone()) {
        save.daily.days = save.daily.last === utcDay() - 1 ? save.daily.days + 1 : 1;
        save.daily.last = utcDay();
        try { if (sdk) sdk.game.happytime(); } catch (e) { /* не критично */ }
        paintRow();
      }
    }
    if (!save.tut) { save.tut = true; }
    saveNow();
    clearTimeout(resTimer);
    resTimer = setTimeout(() => showRes(me, won, lost), Math.min(2600, 900 + (winPath ? winPath.length * 120 : 0)));  // даём досмотреть линию победы
  }

  function showRes(me, won, lost) {
    if (!over || resOpen) return;
    const st = save.stats;
    let ico = '🤝', title = 'Ничья!', sub = '';
    if (lastWinner) {
      if (me) { ico = won ? '🏆' : '💪'; title = won ? 'Вы победили! 🎉' : (gameMode === 'ai' ? 'ИИ победил 😔' : 'Соперник победил 😔'); sub = won ? '' : 'Реванш одним нажатием!'; }
      else { ico = '🏆'; title = `Победил ${lastWinner === 'red' ? 'Красный' : 'Синий'}! 🎉`; }
    }
    $('cgResIco').textContent = ico; $('cgResTitle').textContent = title; $('cgResSub').textContent = sub;
    const goal = $('cgResGoal'); goal.textContent = '';
    const line = txt => { const d = document.createElement('div'); d.textContent = txt; goal.appendChild(d); return d; };
    if (user) {
      const d = document.createElement('div'); d.setAttribute('data-no-i18n', '');
      if (/^https:\/\//.test(user.profilePictureUrl || '')) { const im = document.createElement('img'); im.className = 'cg-av'; im.alt = ''; im.src = user.profilePictureUrl; d.appendChild(im); }
      d.appendChild(document.createTextNode(user.username)); goal.appendChild(d);
    }
    if (me) line(`🎯 Серия побед: ${st.streak} из ${goalFor(st.streak)}`);
    line(dailyDone() ? `✅ Задание дня выполнено. Дней подряд: ${save.daily.days}` : '📅 Задание дня: победите ИИ');
    $('cgResDaily').hidden = dailyDone();
    resOpen = true; res.classList.add('open'); syncGameplay();
    sfx(won ? 'win' : lost ? 'lose' : 'click');
  }
  function again(then) {
    hideRes();
    afterBreak(() => {
      if (then) return then();
      if (gameMode === 'online') {
        if (!$('reset').hidden) $('reset').click();
        else if (isRandom) { leaveOnline(); findRandom(); }
      } else build();
    });
  }
  $('cgAgain').addEventListener('click', () => again());
  $('cgResDaily').addEventListener('click', () => again(startDaily));
  $('cgResClose').addEventListener('click', hideRes);

  // ---------- gameplayStart / gameplayStop ----------
  let playing = false;
  function wantPlay() {
    if ($('splash') || over || adActive || resOpen || $('rulesOverlay').classList.contains('open')) return false;
    if (gameMode === 'online') return !!(roomCh && myColor && oppPresent);
    return true;
  }
  function syncGameplay() {
    if (!sdk) return;
    const want = wantPlay();
    if (want === playing) return;
    playing = want;
    try { want ? sdk.game.gameplayStart() : sdk.game.gameplayStop(); } catch (e) { /* не критично */ }
  }

  // ---------- онлайн: комнаты CrazyGames, ники, ссылка-приглашение, боты ----------
  const cleanNick = s => String(s || '').replace(/[<>&"'`]/g, '').slice(0, 20);
  let lastRoomKey = '', inviteWatch = null, botT = 0;
  function syncRoom() {
    if (!sdk) return;
    const inRoom = !!(roomCh && roomCode);
    const key = inRoom ? roomCode + '|' + (isRandom ? 'r' : 'p') + '|' + (oppPresent ? 1 : 0) : '';
    if (key === lastRoomKey) return;
    const was = lastRoomKey !== ''; lastRoomKey = key;
    try {
      if (inRoom) {
        const r = { roomId: roomCode, isJoinable: !isRandom && !oppPresent };   // случайные матчи по приглашению не открываются
        if (!isRandom) r.inviteParams = { room: roomCode };
        sdk.game.updateRoom(r);
      } else if (was) sdk.game.leftRoom();
    } catch (e) { lastRoomKey = '!' + key; /* SDK ограничивает частоту (250 мс) — повторим на следующем тике */ }
  }
  const _leave = leaveOnline;
  leaveOnline = function (...a) { clearTimeout(botT); botT = 0; const r = _leave.apply(this, a); syncRoom(); return r; };
  const _join = joinRoom;
  joinRoom = function (...a) { const r = _join.apply(this, a); syncRoom(); return r; };

  // боты: если за 7 секунд случайный соперник не нашёлся — играем с ИИ (честно подписано)
  function botFallback() {
    botT = 0;
    if (gameMode !== 'online' || oppPresent || myColor) return;
    leaveOnline(); internalMode = false; setMode('ai');
    toast('Игроков онлайн сейчас нет — играем с ботом');
  }
  // сервер недоступен при поиске случайного соперника — тоже играем с ботом, а не показываем ошибку
  const _fail = fail;
  fail = function (e) {
    const searching = gameMode === 'online' && (lobbyCh || (roomCh && isRandom)) && !oppPresent;
    _fail(e);
    if (searching) botFallback();
  };
  const _findRandom = findRandom;
  findRandom = function (...a) {
    const r = _findRandom.apply(this, a);
    if (!botT) botT = setTimeout(() => { if (lobbyCh || (roomCh && isRandom)) botFallback(); else botT = 0; }, 7000);
    return r;
  };

  function decorateBar() {
    const me = $('plMe'), opp = $('plOpp'); if (!me || !opp) return;
    const setNm = (el, nick) => { const nm = el.querySelector('.nm'); if (nm && nm.textContent !== nick) { nm.textContent = nick; nm.setAttribute('data-no-i18n', ''); } };
    if (user && user.username) {
      setNm(me, cleanNick(user.username));
      const av = me.querySelector('.av');
      if (av && /^https:\/\//.test(user.profilePictureUrl || '') && !av.querySelector('img')) {
        av.textContent = ''; const im = document.createElement('img'); im.alt = ''; im.src = user.profilePictureUrl; im.style.cssText = 'width:100%;height:100%;border-radius:50%;object-fit:cover';
        av.appendChild(im);
      }
    }
    const o = roomCh ? presenceList(roomCh).find(p => p.id !== myId) : null;
    if (o && o.nick) setNm(opp, cleanNick(o.nick));
  }
  const _umb = updateMatchBar;
  updateMatchBar = function () { _umb(); decorateBar(); };

  // «Ссылка» — приглашение CrazyGames вместо адреса страницы
  panel.addEventListener('click', e => {
    const a = e.target.closest('[data-a="copy"]'); if (!a) return;
    e.stopImmediatePropagation();
    if (!roomCode) return;
    Promise.resolve(sdk ? sdk.game.inviteLink({ room: roomCode }) : null).then(link => {
      if (!link) return toast('Код комнаты: ' + roomCode);
      return navigator.clipboard.writeText(link).then(() => toast('📋 Ссылка скопирована'), () => toast('Код комнаты: ' + roomCode));
    }).catch(() => toast('Код комнаты: ' + roomCode));
  }, true);

  function joinInvite(code) {
    code = String(code || '').toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) { toast('Комната не найдена'); return; }
    if (roomCode === code && roomCh) return;
    inviteWatch = { code, t: Date.now() };
    setMode('online'); joinRoom(code, false);
  }
  function startInstant() {
    let code = ''; for (let k = 0; k < 4; k++) code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
    setMode('online'); joinRoom(code, false);               // новая приватная комната с настройками по умолчанию
  }
  function watchInvite() {
    if (!inviteWatch) return;
    if (roomCode !== inviteWatch.code || oppPresent || myColor) { inviteWatch = null; return; }
    if (Date.now() - inviteWatch.t > 9000) { inviteWatch = null; netError = 'Комната не найдена или уже закрыта'; leaveOnline(true); }
  }

  // ---------- общий тик ----------
  setInterval(() => {
    syncGameplay(); syncRoom(); watchInvite();
    if (ready) { tutorialTick(); if (over && !ended) onEnd(); }
  }, 300);

  // ---------- старт ----------
  function applyLang(code) {
    if (!window.I18N || !code) return;
    try { window.I18N.setLang(code, { noSave: true }); } catch (e) { /* ничего */ }
  }
  function setUser(u) {
    user = u && u.username ? { username: cleanNick(u.username), profilePictureUrl: u.profilePictureUrl || '' } : null;
    window.TWCG_NICK = user ? user.username : '';
    if (ready) updateMatchBar();
  }
  async function main() {
    const S = window.CrazyGames && window.CrazyGames.SDK;
    if (S) { try { await S.init(); if (S.environment !== 'disabled') sdk = S; } catch (e) { sdk = null; } }
    loadSave();
    if (sdk) {
      try { const si = sdk.user.systemInfo; if (si && si.device) isTouch = si.device.type !== 'desktop'; } catch (e) { /* остаётся по умолчанию */ }
      try {
        sdkMute = !!sdk.game.settings.muteAudio;
        sdk.game.addSettingsChangeListener(s => { sdkMute = !!(s && s.muteAudio); paintSnd(); });  // disableChat: в игре нет чата
      } catch (e) { /* ничего */ }
      try {
        if (sdk.user.isUserAccountAvailable !== false) {
          setUser(await sdk.user.getUser());
          sdk.user.addAuthListener(setUser);
        }
      } catch (e) { /* гость */ }
    }
    // язык: явный выбор игрока → сохранённый → язык платформы → английский
    let explicit = null; try { explicit = localStorage.getItem(OLD_LANG_KEY); } catch (e) { /* ничего */ }
    if (!explicit) {
      let code = save.lang;
      if (!code && sdk) { try { code = String(sdk.user.systemInfo.locale || '').slice(0, 2).toLowerCase(); } catch (e) { /* ничего */ } }
      if (window.I18N && window.I18N.langs.some(l => l.code === code)) applyLang(code);
    }
    if (window.I18N) window.I18N.onChange(code => { save.lang = code; saveNow(); });
    // новичкам — средний уровень (в обычной версии по умолчанию «Сложно»)
    _setLevel(['easy', 'medium', 'hard'].includes(save.level) ? save.level : 'medium');
    ready = true; paintSnd(); paintRow(); saveNow();
    if (sdk) {
      const ip = sdk.game.inviteParams;
      if (ip && ip.room) joinInvite(ip.room);
      else if (sdk.game.isInstantMultiplayer) startInstant();
      try { sdk.game.addJoinRoomListener(p => joinInvite(p && p.room)); } catch (e) { /* ничего */ }
    }
    syncGameplay(); tutorialTick();
  }

  // вход сразу в игру: против ИИ, без выбора режима
  internalMode = true; setMode('ai'); internalMode = false;
  paintSnd(); paintRow();
  main();
})();
