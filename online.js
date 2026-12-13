// ============================================================
//  ОНЛАЙН-РЕЖИМ (Supabase Realtime: broadcast + presence)
//
//  Таблицы БД не используются — только каналы реалтайма:
//   • pc-lobby        — очередь «случайный соперник» (presence)
//   • pc-room-<КОД>   — комната на двоих: ходы (broadcast) + кто в сети (presence)
//
//  Правила не дублируются: ход применяется через оригинальный onClick
//  из index.html, поэтому онлайн всегда играет по тем же правилам.
//  Таймаут хода: 15 с → ход пропускается (pass).
// ============================================================

// ⚠️ Только ПУБЛИЧНЫЙ anon / publishable ключ. НИКОГДА не service_role.
const WEB_URL = 'https://markovluka-prog.github.io/Path-Connect/';
const SB_URL ='https://cxhpcmgtvuhxhqhjryth.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImN4aHBjbWd0dnVoeGhxaGpyeXRoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0ODMyNDMsImV4cCI6MjA5NjA1OTI0M30.o_nSHWRHJb1SU8JBE7p_154hLPwpt7yYo9uPdkArr-E';

const TURN_MS = 15000;      // время на ход
const CLAIM_GRACE = 3000;   // через сколько после таймаута соперник засчитывает пропуск сам
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const myId = Math.random().toString(36).slice(2, 10);

let sb = null, lobbyCh = null, roomCh = null;
let roomCode = null, myColor = null, oppId = null, oppPresent = false;
let isRandom = false, randomTimer = null, joinT = 0;
let netMoves = [];          // лог ходов партии — для синхронизации/переподключения
let applyingRemote = false;
let netError = '';
let turnStart = 0;          // когда начался текущий ход (локальные часы)

const other = c => c === 'red' ? 'blue' : 'red';
const colorName = c => c === 'red' ? 'Красный' : 'Синий';
const byJoin = (a, b) => (a.t - b.t) || (a.id < b.id ? -1 : 1);

function getSB(){
  if (sb) return sb;
  if (!window.supabase || !window.supabase.createClient) throw new Error('Supabase не загрузился (нет интернета?)');
  sb = window.supabase.createClient(SB_URL, SB_KEY, { realtime: { params: { eventsPerSecond: 10 } } });
  return sb;
}
function presenceList(ch){
  return Object.values(ch.presenceState()).map(a => a[0]).filter(Boolean).sort(byJoin);
}
function sendRoom(event, payload = {}){
  if (roomCh) roomCh.send({ type: 'broadcast', event, payload });
}

// ---------- UI ----------
const css = document.createElement('style');
css.textContent = `
  .online-panel { display: flex; flex-direction: column; gap: 12px; width: 100%; max-width: 440px; }
  .online-panel[hidden] { display: none; }

  .lobby-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .lobby-card { background: linear-gradient(145deg, #27273c, #1a1a2a); border: 1px solid var(--border); border-radius: 14px; padding: 14px; text-align: left; color: var(--text); cursor: pointer; display: flex; flex-direction: column; gap: 4px; transition: transform .15s, border-color .15s, box-shadow .15s; }
  .lobby-card:hover { transform: translateY(-2px); border-color: var(--accent); box-shadow: 0 8px 24px -10px rgba(166,227,161,.5); }
  .lobby-card .ic { font-size: 26px; line-height: 1; }
  .lobby-card b { font-size: 15px; }
  .lobby-card small { font-size: 12px; color: var(--text-muted); }

  .join-row { display: flex; gap: 8px; }
  .join-row input { flex: 1; min-width: 0; background: var(--bg); color: var(--text); border: 2px solid var(--border); border-radius: 10px; padding: 10px; font-size: 18px; font-weight: 800; letter-spacing: 6px; text-align: center; text-transform: uppercase; user-select: text; -webkit-user-select: text; touch-action: manipulation; transition: border-color .15s; }
  .join-row input::placeholder { letter-spacing: 3px; font-weight: 600; color: var(--text-muted); }
  .join-row input:focus { outline: none; border-color: var(--accent); }
  .btn { border: none; border-radius: 10px; padding: 10px 16px; font-size: 14px; font-weight: 700; cursor: pointer; transition: filter .15s, background .15s; }
  .btn-accent { background: var(--accent); color: #10221a; }
  .btn-accent:hover { filter: brightness(1.08); }
  .btn-ghost { background: var(--border); color: var(--text); }
  .btn-ghost:hover { background: var(--surface-hover); }
  .btn-exit { background: rgba(255,74,74,.12); color: #ff8080; border: 1px solid rgba(255,74,74,.45); }
  .btn-exit:hover { background: rgba(255,74,74,.22); }

  .search-box { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 18px; border-radius: 14px; background: rgba(0,0,0,.2); border: 1px dashed var(--border); }
  .spinner { width: 34px; height: 34px; border-radius: 50%; border: 3px solid var(--border); border-top-color: var(--accent); animation: spin .9s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }

  .match-bar { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; }
  .pl { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 8px 10px; border-radius: 12px; background: rgba(0,0,0,.25); border: 2px solid transparent; transition: border-color .2s, box-shadow .2s, opacity .2s; }
  .pl.right { flex-direction: row-reverse; text-align: right; }
  .pl.active { border-color: currentColor; box-shadow: 0 0 18px -4px currentColor; }
  .pl.off { opacity: .45; }
  .pl .av { flex: none; width: 30px; height: 30px; border-radius: 50%; background: currentColor; display: grid; place-items: center; font-size: 15px; box-shadow: 0 0 10px currentColor; }
  .pl .tx { min-width: 0; display: flex; flex-direction: column; }
  .pl .nm { color: var(--text); font-weight: 700; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pl .sub { color: var(--text-muted); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .ring { position: relative; width: 48px; height: 48px; }
  .ring svg { width: 48px; height: 48px; transform: rotate(-90deg); }
  .ring circle { fill: none; stroke-width: 4; }
  .ring .bg { stroke: var(--border); }
  .ring .fg { stroke: var(--accent); stroke-linecap: round; transition: stroke .2s; }
  .ring .num { position: absolute; inset: 0; display: grid; place-items: center; font-weight: 800; font-size: 15px; font-variant-numeric: tabular-nums; }
  .ring.warn .fg { stroke: var(--primary); }
  .ring.warn .num { color: var(--primary); animation: tick 1s infinite; }
  .ring.idle { opacity: .35; }
  @keyframes tick { 50% { transform: scale(1.15); } }

  .room-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 13px; color: var(--text-muted); }
  .room-row .code { color: var(--accent); font-size: 18px; font-weight: 800; letter-spacing: 4px; margin-left: 4px; }
  .room-row .left { display: flex; align-items: center; gap: 8px; }
  .online-err { color: #ff8080; font-size: 13px; text-align: center; background: rgba(255,74,74,.08); border-radius: 8px; padding: 8px; }

  .pc-toast { position: fixed; top: max(18px, calc(env(safe-area-inset-top) + 8px)); left: 50%; transform: translate(-50%, -16px); opacity: 0; pointer-events: none; background: #2b2b40; color: var(--text); border: 1px solid var(--border); padding: 10px 18px; border-radius: 12px; font-size: 14px; font-weight: 600; box-shadow: 0 10px 30px rgba(0,0,0,.5); transition: opacity .25s, transform .25s; z-index: 200; max-width: calc(100% - 32px); text-align: center; }
  .pc-toast.show { opacity: 1; transform: translate(-50%, 0); }

  @media (max-width: 480px) {
    .lobby-cards { grid-template-columns: 1fr; }
    .pl .av { width: 24px; height: 24px; font-size: 12px; }
    .match-bar { gap: 6px; }
    .pl { padding: 6px 8px; gap: 6px; }
    .pl .nm { font-size: 12px; }
    .menu-panel .mode-btn { padding: 6px 8px; font-size: 12px; white-space: nowrap; }
  }
`;
document.head.appendChild(css);

const menuPanel = document.querySelector('.menu-panel');
const onlineBtn = document.createElement('button');
onlineBtn.className = 'mode-btn';
onlineBtn.setAttribute('onclick', "setMode('online')");
onlineBtn.textContent = '🌐 Онлайн';
menuPanel.appendChild(onlineBtn);

const panel = document.createElement('div');
panel.className = 'online-panel'; panel.hidden = true;
menuPanel.after(panel);
const resetBtn = document.getElementById('reset');
const resetLabel = resetBtn.textContent;

const toastEl = document.createElement('div');
toastEl.className = 'pc-toast';
document.body.appendChild(toastEl);
let toastTimer = null;
function toast(text){
  toastEl.textContent = text; toastEl.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

const RING_C = 2 * Math.PI * 20;

function renderPanel(){
  const err = netError ? `<div class="online-err">${netError}</div>` : '';
  if (lobbyCh){
    panel.innerHTML = `
      <div class="search-box">
        <div class="spinner"></div>
        <div>🎲 Ищем случайного соперника…</div>
        <button class="btn btn-exit" data-a="leave">🚪 Отменить поиск</button>
      </div>${err}`;
  } else if (roomCode){
    const label = isRandom ? '🎲 Случайный матч' : `Комната <span class="code">${roomCode}</span>`;
    const copy = isRandom ? '' : '<button class="btn btn-ghost" data-a="copy">📋 Ссылка</button>';
    panel.innerHTML = `
      <div class="match-bar">
        <div class="pl" id="plMe"><div class="av">🙂</div><div class="tx"><span class="nm">Вы</span><span class="sub" id="plMeSub"></span></div></div>
        <div class="ring idle" id="ring"><svg viewBox="0 0 48 48"><circle class="bg" cx="24" cy="24" r="20"/><circle class="fg" id="ringFg" cx="24" cy="24" r="20" stroke-dasharray="${RING_C}" stroke-dashoffset="0"/></svg><div class="num" id="ringNum">15</div></div>
        <div class="pl right" id="plOpp"><div class="av">👤</div><div class="tx"><span class="nm">Соперник</span><span class="sub" id="plOppSub"></span></div></div>
      </div>
      <div class="room-row">
        <div class="left">${label} ${copy}</div>
        <button class="btn btn-exit" data-a="leave">🚪 Выйти из игры</button>
      </div>${err}`;
    updateMatchBar();
  } else {
    panel.innerHTML = `
      <div class="lobby-cards">
        <button class="lobby-card" data-a="random"><span class="ic">🎲</span><b>Случайный соперник</b><small>Найти игрока онлайн</small></button>
        <button class="lobby-card" data-a="create"><span class="ic">➕</span><b>Создать комнату</b><small>Код для друга</small></button>
      </div>
      <div class="join-row">
        <input id="roomInput" maxlength="4" placeholder="КОД" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go">
        <button class="btn btn-accent" data-a="join">Войти →</button>
      </div>${err}`;
    const inp = panel.querySelector('#roomInput');
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') joinByInput(); });
    // Экранная клавиатура iPad: после её появления держим поле ввода в видимой части.
    inp.addEventListener('focus', () => { if (matchMedia('(pointer: coarse)').matches) setTimeout(() => inp.scrollIntoView({ block: 'center', behavior: 'smooth' }), 300); });
  }
}

function updateMatchBar(){
  const me = document.getElementById('plMe'); if (!me) return;
  const opp = document.getElementById('plOpp');
  const oc = myColor ? other(myColor) : null;
  me.style.color = myColor ? COLORS[myColor] : 'var(--text-muted)';
  opp.style.color = oc ? COLORS[oc] : 'var(--text-muted)';
  document.getElementById('plMeSub').textContent = myColor ? colorName(myColor) : 'подключение…';
  document.getElementById('plOppSub').textContent = !oppPresent ? (netMoves.length ? 'отключился' : 'ждём…') : (oc ? colorName(oc) : 'в сети');
  const live = myColor && oppPresent && !over;
  me.classList.toggle('active', !!live && current === myColor);
  opp.classList.toggle('active', !!live && current === oc);
  opp.classList.toggle('off', !oppPresent);
  tickTimer();
}

function joinByInput(){
  const code = (panel.querySelector('#roomInput').value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 4){ netError = 'Код — 4 символа'; renderPanel(); return; }
  joinRoom(code, false);
}
panel.addEventListener('click', e => {
  const a = e.target.closest('[data-a]'); if (!a) return;
  netError = '';
  switch (a.dataset.a){
    case 'random': findRandom(); break;
    case 'create': {
      let code = ''; for (let k = 0; k < 4; k++) code += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
      joinRoom(code, false); break;
    }
    case 'join': joinByInput(); break;
    case 'leave':
      if (myColor && oppPresent && !over && netMoves.length && !confirm('Выйти из партии?')) return;
      leaveOnline(); toast('Вы вышли из игры'); break;
    case 'copy': {
      // В iOS-приложении адрес страницы — capacitor://localhost, поэтому ссылка ведёт на веб-версию.
      const base = /^https?:$/.test(location.protocol) ? location.origin + location.pathname : WEB_URL;
      const link = base + '?room=' + roomCode;
      const copy = () => navigator.clipboard?.writeText(link).then(() => toast('📋 Ссылка скопирована'), () => prompt('Ссылка на комнату:', link));
      if (navigator.share) navigator.share({ text: 'Сыграем в Path Connect? Код комнаты: ' + roomCode, url: link }).catch(e => { if (e?.name !== 'AbortError') copy(); });
      else copy();
      break;
    }
  }
});

// ---------- Таймер хода ----------
function timerLive(){
  return gameMode === 'online' && roomCh && myColor && oppPresent && !over;
}
function tickTimer(){
  const ring = document.getElementById('ring'); if (!ring) return;
  const fg = document.getElementById('ringFg'), num = document.getElementById('ringNum');
  if (!timerLive()){
    ring.classList.add('idle'); ring.classList.remove('warn');
    fg.style.strokeDashoffset = 0; num.textContent = over ? '🏁' : '15';
    return;
  }
  const left = Math.min(TURN_MS, Math.max(0, TURN_MS - (Date.now() - turnStart)));
  ring.classList.remove('idle');
  ring.classList.toggle('warn', left <= 5000);
  fg.style.strokeDashoffset = RING_C * (1 - left / TURN_MS);
  num.textContent = Math.ceil(left / 1000);
}
setInterval(() => {
  tickTimer();
  if (!timerLive()) return;
  const elapsed = Date.now() - turnStart;
  // Свой ход истёк → пропускаем сами. Соперник завис/закрыл вкладку → засчитываем за него.
  if ((current === myColor && elapsed >= TURN_MS) || (current !== myColor && elapsed >= TURN_MS + CLAIM_GRACE)){
    const n = netMoves.length, m = { player: current, pass: true };
    if (applyNetMove(m)) sendRoom('move', { n, m });
  }
}, 200);

// ---------- Подключение ----------
function fail(e){
  netError = '⚠️ ' + (e && e.message ? e.message : e);
  leaveOnline(true);
}

async function leaveOnline(keepError = false){
  clearTimeout(randomTimer);
  const chans = [lobbyCh, roomCh].filter(Boolean);
  lobbyCh = null; roomCh = null;
  roomCode = null; myColor = null; oppId = null; oppPresent = false; isRandom = false;
  if (!keepError) netError = '';
  if (location.search.includes('room=')) history.replaceState(null, '', location.pathname);
  if (gameMode === 'online'){ build(); renderPanel(); }
  for (const ch of chans) { try { await sb.removeChannel(ch); } catch {} }
}

function findRandom(){
  let client; try { client = getSB(); } catch (e) { return fail(e); }
  leaveOnline();
  const t = Date.now();
  const ch = client.channel('pc-lobby', { config: { presence: { key: myId } } });
  lobbyCh = ch; renderPanel(); updateStatus();
  ch.on('presence', { event: 'sync' }, () => {
    if (lobbyCh !== ch) return;
    const list = presenceList(ch);
    const i = list.findIndex(p => p.id === myId);
    if (i < 0) return;
    const j = i ^ 1;                       // пары: (0,1), (2,3), ...
    if (j >= list.length) return;
    const [a, b] = [list[Math.min(i, j)], list[Math.max(i, j)]];
    const code = 'M' + a.id + b.id;        // одинаковый код у обоих
    // Уходим из лобби не сразу: пусть пара успеет нас увидеть.
    lobbyCh = null; setTimeout(() => client.removeChannel(ch), 3000);
    joinRoom(code, true);
  }).subscribe(status => {
    if (status === 'SUBSCRIBED') ch.track({ id: myId, t });
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { if (lobbyCh === ch) fail('Не удалось подключиться к лобби'); }
  });
}

function joinRoom(code, random){
  let client; try { client = getSB(); } catch (e) { return fail(e); }
  const prevLobby = lobbyCh; lobbyCh = null;
  if (prevLobby) client.removeChannel(prevLobby);
  if (roomCh) client.removeChannel(roomCh);
  roomCode = code; isRandom = random; myColor = null; oppId = null; oppPresent = false;
  joinT = Date.now();
  build();
  const ch = client.channel('pc-room-' + code, { config: { broadcast: { self: false }, presence: { key: myId } } });
  roomCh = ch;
  renderPanel();
  if (!random) history.replaceState(null, '', location.pathname + '?room=' + code);

  ch.on('broadcast', { event: 'move' }, ({ payload }) => {
    if (roomCh !== ch) return;
    if (payload.n < netMoves.length) return;                 // дубликат (например, двойной pass)
    if (payload.n > netMoves.length || (payload.m.player === myColor && !payload.m.pass)) { sendRoom('sync-req'); return; }
    if (!applyNetMove(payload.m)) sendRoom('sync-req');
  })
  .on('broadcast', { event: 'sync-req' }, () => { if (roomCh === ch) sendState(); })
  .on('broadcast', { event: 'state' }, ({ payload }) => { if (roomCh === ch) loadState(payload); })
  .on('broadcast', { event: 'rematch' }, ({ payload }) => { if (roomCh === ch) { startRematch(payload.colors); toast('🔁 Реванш! Цвета поменялись'); } })
  .on('presence', { event: 'sync' }, () => { if (roomCh === ch) onRoomPresence(); })
  .subscribe(status => {
    if (status === 'SUBSCRIBED') ch.track({ id: myId, t: joinT, nick: window.TWCG_NICK || undefined });
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { if (roomCh === ch) fail('Нет связи с сервером'); }
  });

  if (random){
    clearTimeout(randomTimer);
    randomTimer = setTimeout(() => { if (roomCh === ch && !oppPresent) findRandom(); }, 10000);
  }
  updateStatus();
}

function onRoomPresence(){
  const list = presenceList(roomCh);
  const meIdx = list.findIndex(p => p.id === myId);
  if (meIdx < 0) return;
  if (!myColor && meIdx >= 2){ netError = 'Комната занята — там уже двое'; leaveOnline(true); return; }
  const opp = list.find(p => p.id !== myId);
  const prevOpp = oppId, wasPresent = oppPresent;
  oppPresent = !!opp;
  if (opp){
    oppId = opp.id; clearTimeout(randomTimer);
    if (!wasPresent) turnStart = Date.now();                            // ход начинается заново
    if (!myColor && meIdx === 0){ myColor = 'red'; sendState(); toast('Соперник подключился!'); }
    else if (myColor && opp.id !== prevOpp){ sendState(); toast(netMoves.length ? 'Соперник вернулся' : 'Соперник подключился!'); }
    else if (!myColor) setTimeout(() => { if (!myColor && oppPresent) sendRoom('sync-req'); }, 1500);
  } else if (wasPresent && !over) toast('Соперник отключился');
  updateStatus();
}

function sendState(){
  if (!myColor || !oppId) return;
  sendRoom('state', { colors: { [myId]: myColor, [oppId]: other(myColor) }, moves: netMoves });
}

function loadState(p){
  if (!p.colors || !p.colors[myId]) return;
  myColor = p.colors[myId];
  replay(p.moves || []);
}

function replay(moves){
  build();
  applyingRemote = true;
  for (const m of moves) applyNetMove(m);
  applyingRemote = false;
  turnStart = Date.now();
  updateStatus();
}

// Применяет ход через ОРИГИНАЛЬНЫЙ onClick (те же правила, что и офлайн).
// Pass (таймаут) — просто передаёт ход через оригинальный finishTurn.
function applyNetMove(m){
  if (over || m.player !== current) return false;
  const n = netMoves.length;
  if (m.pass){
    netMoves[n] = m;
    tool = 'normal'; clearPreview(); finishTurn();
    turnStart = Date.now();
    if (!applyingRemote) toast(m.player === myColor ? '⏱ Время вышло — ваш ход пропущен' : '⏱ Соперник не успел — ваш ход');
    return true;
  }
  const keepDir = wallDir, before = current;
  tool = m.tool; wallDir = m.dir;
  _onClick(m.cell);
  wallDir = keepDir;
  const ok = current !== before || over;
  if (ok){ netMoves[n] = m; turnStart = Date.now(); }
  else { tool = 'normal'; updateStatus(); }
  return ok;
}

function startRematch(colors){
  if (colors && colors[myId]) myColor = colors[myId];
  replay([]);
}

function inputBlocked(){
  return over || !roomCh || !myColor || !oppPresent || current !== myColor;
}

// ---------- Обёртки над функциями игры ----------
const _onClick = onClick;
onClick = function(i){
  if (gameMode !== 'online') return _onClick(i);
  if (flags[i] || inputBlocked()) return;
  const m = { player: myColor, cell: i, tool, dir: wallDir };
  const n = netMoves.length;
  if (applyNetMove(m)) sendRoom('move', { n, m });
};

const _onEnter = onEnter;
onEnter = function(i){
  if (gameMode === 'online' && inputBlocked()) return;
  return _onEnter(i);
};

const _build = build;
build = function(){
  netMoves = [];
  return _build();
};

const _setMode = setMode;
setMode = function(mode){
  if (mode === 'online' && gameMode === 'online') return;   // не сбрасывать идущую партию
  if (mode !== 'online' && (roomCh || lobbyCh)) leaveOnline();
  gameMode = mode;               // нужно до build() внутри _setMode
  panel.hidden = mode !== 'online';
  resetBtn.textContent = mode === 'online' ? '🔁 Реванш (цвета меняются)' : resetLabel;
  resetBtn.hidden = mode === 'online';
  netError = '';
  if (mode === 'online') renderPanel();
  _setMode(mode);
};

function wrapWin(name, okText, badText){
  if (typeof window[name] !== 'function') return;
  const orig = window[name];
  window[name] = function(player, ...rest){
    orig(player, ...rest);
    if (gameMode !== 'online' || !myColor) return;
    const dot = `<span class="dot" style="background:${COLORS[player]}"></span>`;
    statusEl.innerHTML = `${dot} ${player === myColor ? okText : badText}`;
    updateMatchBar();
  };
}
wrapWin('declareWin', 'Вы победили! 🎉', 'Соперник победил 😔');
wrapWin('declareLockWin', 'Соперник вас запер — вы победили! 🔒', 'Вы заперли соперника — поражение 🔒');

const _updateStatus = updateStatus;
updateStatus = function(){
  if (gameMode !== 'online') return _updateStatus();
  updateMatchBar();
  resetBtn.hidden = !(roomCh && myColor && oppPresent);
  if (over) return;
  const me = myColor || current;
  document.getElementById('star-count').textContent = used[me].star ? 'Использовано' : '1 доступна';
  document.getElementById('wall-count').textContent = used[me].wall ? 'Использовано' : '1 доступна (3кл)';
  const blocked = inputBlocked();
  toolBtns.forEach(b => {
    b.classList.toggle('active', b.dataset.tool === tool && !blocked);
    b.disabled = blocked || (b.dataset.tool === 'star' && used[me].star) || (b.dataset.tool === 'wall' && used[me].wall);
  });

  let status, hint = '';
  if (lobbyCh) { status = '🎲 Поиск соперника…'; hint = 'Как только кто-то зайдёт — игра начнётся.'; }
  else if (!roomCh) { status = '🌐 Онлайн'; hint = 'Случайный игрок или комната с другом по коду.'; }
  else if (!myColor || !oppPresent) {
    status = '⏳ Ждём соперника…';
    hint = netMoves.length ? 'Соперник отключился — ждём, пока вернётся.' : (isRandom ? 'Подключаемся…' : `Отправьте другу код ${roomCode} или ссылку.`);
  } else {
    const dot = `<span class="dot" style="color:${COLORS[current]}; background:${COLORS[current]}"></span>`;
    status = `${dot} ${current === myColor ? 'Ваш ход' : 'Ход соперника'}`;
    if (current !== myColor) hint = 'Соперник думает… У каждого 15 секунд на ход.';
    else if (tool === 'wall') hint = 'Стена (3 клетки). [R] для разворота';
    else hint = 'Соедините свой флаг с чужим. 15 секунд на ход!';
  }
  statusEl.innerHTML = status;
  hintEl.textContent = hint;
};

// Реванш вместо локального сброса (перехватываем до обработчика index.html).
resetBtn.addEventListener('click', e => {
  if (gameMode !== 'online') return;
  e.stopImmediatePropagation();
  if (!roomCh || !myColor || !oppPresent) return;
  if (!over && netMoves.length && !confirm('Партия ещё идёт. Начать заново?')) return;
  const colors = { [myId]: other(myColor), [oppId]: myColor };
  sendRoom('rematch', { colors });
  startRematch(colors);
}, true);

// Прямая ссылка ?room=КОД
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom && /^[A-Z0-9]{4}$/i.test(urlRoom)){
  setMode('online');
  joinRoom(urlRoom.toUpperCase(), false);
}
