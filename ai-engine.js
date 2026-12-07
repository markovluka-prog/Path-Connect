// ============================================================
//  ИИ Path Connect по этапам. Общий код для игры (index.html)
//  и лаборатории с визуализацией (ai-lab.html).
//
//  1. Ищет ВСЕ кратчайшие пути себе и сопернику — с учётом
//     ещё не потраченных звезды и стены — и отмечает клетки,
//     куда ходить нельзя (ход запер бы кого-то = поражение).
//  2. Веса ходов (храним в шестых долях балла). Кто быстрее —
//     с учётом очереди хода (ходящий при равенстве успевает первым).
//     блок соперника: 4/3, если он закончит быстрее, 2/3 — если нет
//       (режим «по реальному эффекту» есть в config.effectBlock, но в
//       арене против прошлой версии он играл хуже — выключен);
//     развитие себя: 4/3, если я закончу быстрее, 2/3 — если нет,
//       минус 1/6 за каждую пустую клетку отрыва от уже построенного;
//     запас: +1/6, если после хода у своего пути нет узких мест.
//     Если ход и блокирует, и развивает — баллы складываются.
//  3. Для 6 лучших ходов прогнозирует ответ соперника и выбирает
//     ход, после которого гонка лучше; при равенстве — по баллам.
// ============================================================
(function (global) {
  const RED_FLAG = 11, BLUE_FLAG = 88;
  const FLAGS = { [RED_FLAG]: 'red', [BLUE_FLAG]: 'blue' };
  const START = { red: RED_FLAG, blue: BLUE_FLAG }, END = { red: BLUE_FLAG, blue: RED_FLAG };
  // Переключатели улучшений (для проверки в арене).
  const config = { tempo: true, effectBlock: false, backup: true, look: 6 };
  const BIG = 1000;          // цена одного хода; шаги по клеткам — тай-брейк
  const PATH_LIMIT = 40;     // сколько путей перечислять для рисования
  const other = p => p === 'red' ? 'blue' : 'red';

  // ---------- правила ----------
  const rc = i => [Math.floor(i / 10), i % 10];
  function orth(i) { const [r, c] = rc(i), res = [];
    if (r > 0) res.push(i - 10); if (r < 9) res.push(i + 10); if (c > 0) res.push(i - 1); if (c < 9) res.push(i + 1); return res; }
  function diag(i) { const [r, c] = rc(i), res = [];
    if (r > 0 && c > 0) res.push(i - 11); if (r > 0 && c < 9) res.push(i - 9); if (r < 9 && c > 0) res.push(i + 9); if (r < 9 && c < 9) res.push(i + 11); return res; }
  function touchesFlag(i, flag, b) {
    return orth(i).includes(flag) || !!(b[i] && b[i].type === 'star' && diag(i).includes(flag));
  }
  function linked(i, player, b) {
    const res = [];
    for (const n of orth(i)) if (b[n] && b[n].owner === player) res.push(n);
    const iStar = b[i] && b[i].type === 'star';
    for (const n of diag(i)) if (b[n] && b[n].owner === player && (iStar || b[n].type === 'star')) res.push(n);
    return res;
  }
  function checkWin(player, b) {
    const start = []; for (let i = 0; i < 100; i++) if (b[i] && b[i].owner === player && touchesFlag(i, START[player], b)) start.push(i);
    const seen = new Set(start), q = [...start];
    while (q.length) { const cur = q.shift(); if (touchesFlag(cur, END[player], b)) return true;
      for (const n of linked(cur, player, b)) if (!seen.has(n)) { seen.add(n); q.push(n); } }
    return false;
  }
  function canStillConnect(player, b, starLeft) {
    const t = b.map((p, i) => p || (FLAGS[i] ? null : { owner: player, type: 'normal' }));
    if (checkWin(player, t)) return true;
    if (!starLeft) return false;
    for (let i = 0; i < 100; i++) {
      if (b[i] || FLAGS[i]) continue;
      t[i] = { owner: player, type: 'star' }; if (checkWin(player, t)) return true; t[i] = { owner: player, type: 'normal' };
    }
    return false;
  }
  function wallCells(i, dir, b) {
    const [r, c] = rc(i), cells = [];
    for (let k = 0; k < 3; k++) { const nr = dir === 'h' ? r : r + k, nc = dir === 'h' ? c + k : c;
      if (nr > 9 || nc > 9) return null; const idx = nr * 10 + nc; if (FLAGS[idx] || b[idx]) return null; cells.push(idx); }
    return cells;
  }

  // ============================================================
  //  ЭТАП 1. Все кратчайшие пути игрока со звездой и стеной.
  //  Состояние поиска: (клетка, звезда ещё есть, стена ещё есть,
  //  стоим на только что поставленной звезде). Длина пути — число
  //  ходов (стена = 1 ход на 3 клетки), при равенстве — меньше шагов.
  // ============================================================
  const sid = (cell, s, w, a) => ((cell * 2 + s) * 2 + w) * 2 + a;

  function makeGraph(player, b) {
    const E = END[player];
    const ownStar = i => !!(b[i] && b[i].owner === player && b[i].type === 'star');
    function edgesFrom(id) {
      const u = id >> 3, s = (id >> 2) & 1, w = (id >> 1) & 1, a = id & 1, out = [];
      const here = a === 1 || (!FLAGS[u] && ownStar(u));
      for (const [v, isDiag] of [...orth(u).map(v => [v, false]), ...diag(u).map(v => [v, true])]) {
        const free = !isDiag || here;            // можно ли шагнуть без новой звезды
        if (v === E) { if (free) out.push({ to: sid(E, s, w, 0), cost: 1, kind: 'end', cells: [], trail: [] }); continue; }
        if (FLAGS[v]) continue;
        if (b[v]) {
          if (b[v].owner === player && (free || ownStar(v))) out.push({ to: sid(v, s, w, 0), cost: 1, kind: 'own', cells: [], trail: [v] });
          continue;
        }
        if (free) out.push({ to: sid(v, s, w, 0), cost: BIG + 1, kind: 'normal', cells: [v], trail: [v], key: 'n' + v });
        if (s) out.push({ to: sid(v, 0, w, 1), cost: BIG + 1, kind: 'star', cells: [v], trail: [v], key: 's' + v });
        if (w && free) {
          for (const dir of ['h', 'v']) {
            const step = dir === 'h' ? 1 : 10;
            for (let k = 0; k < 3; k++) {
              const anchor = v - k * step;
              if (anchor < 0 || (dir === 'h' && Math.floor(anchor / 10) !== Math.floor(v / 10))) continue;
              const cells = wallCells(anchor, dir, b);
              if (!cells || cells[k] !== v) continue;
              for (let j = 0; j < 3; j++) {
                const trail = j >= k ? cells.slice(k, j + 1) : cells.slice(j, k + 1).reverse();
                out.push({ to: sid(cells[j], s, 0, 0), cost: BIG + trail.length, kind: 'wall', cells, dir, trail, key: 'w' + anchor + dir });
              }
            }
          }
        }
      }
      return out;
    }
    return { E, edgesFrom };
  }
  const startId = (player, used) => sid(START[player], used[player].star ? 0 : 1, used[player].wall ? 0 : 1, 0);

  // Дейкстра на двоичной куче. withPred — собрать все «тугие» рёбра.
  function dijkstra(g, start, withPred) {
    const N = 800, dist = new Array(N).fill(Infinity), done = new Uint8Array(N), pred = withPred ? new Array(N).fill(null) : null;
    const hd = [], hi = [];
    const push = (d, i) => { let k = hd.length; hd.push(d); hi.push(i);
      while (k > 0) { const p = (k - 1) >> 1; if (hd[p] <= hd[k]) break; [hd[p], hd[k]] = [hd[k], hd[p]]; [hi[p], hi[k]] = [hi[k], hi[p]]; k = p; } };
    const pop = () => { const d = hd[0], i = hi[0], ld = hd.pop(), li = hi.pop();
      if (hd.length) { hd[0] = ld; hi[0] = li; let k = 0;
        for (;;) { const l = 2 * k + 1, r = l + 1; let m = k;
          if (l < hd.length && hd[l] < hd[m]) m = l; if (r < hd.length && hd[r] < hd[m]) m = r;
          if (m === k) break; [hd[m], hd[k]] = [hd[k], hd[m]]; [hi[m], hi[k]] = [hi[k], hi[m]]; k = m; } }
      return [d, i]; };
    dist[start] = 0; push(0, start);
    while (hd.length) {
      const [d, u] = pop();
      if (done[u]) continue; done[u] = 1;
      if ((u >> 3) === g.E) { if (!withPred) return { dist, D: d }; continue; }
      for (const e of g.edgesFrom(u)) {
        e.from = u; const nd = d + e.cost;
        if (nd < dist[e.to]) { dist[e.to] = nd; if (pred) pred[e.to] = [e]; push(nd, e.to); }
        else if (pred && nd === dist[e.to]) pred[e.to].push(e);
      }
    }
    return { dist, pred, D: Infinity };
  }

  // Быстро: сколько ходов игроку осталось до соединения.
  function pathMoves(player, b, used) {
    const { D } = dijkstra(makeGraph(player, b), startId(player, used), false);
    return D === Infinity ? Infinity : Math.floor(D / BIG);
  }

  function pathInfo(player, b, used, withPaths = true) {
    const g = makeGraph(player, b), E = g.E, start = startId(player, used);
    const { dist, pred } = dijkstra(g, start, true);
    let D = Infinity; const goals = [];
    for (let s = 0; s < 2; s++) for (let w = 0; w < 2; w++) { const t = sid(E, s, w, 0); if (dist[t] < D) D = dist[t]; }
    const res = { player, D, moves: Infinity, count: 0, actions: new Map(), cellThrough: new Map(), cells: new Set(), paths: [] };
    if (D === Infinity) return res;
    for (let s = 0; s < 2; s++) for (let w = 0; w < 2; w++) { const t = sid(E, s, w, 0); if (dist[t] === D) goals.push(t); }

    // Подграф всех кратчайших путей: идём назад от целей по «тугим» рёбрам.
    const useful = new Set(goals), stack = [...goals], outE = new Map();
    while (stack.length) {
      const v = stack.pop();
      for (const e of pred[v] || []) {
        if (!outE.has(e.from)) outE.set(e.from, []);
        outE.get(e.from).push(e);
        if (!useful.has(e.from)) { useful.add(e.from); stack.push(e.from); }
      }
    }
    const order = [...useful].sort((x, y) => dist[x] - dist[y]);
    const cf = new Map([[start, 1]]), cb = new Map(goals.map(t => [t, 1]));
    for (const v of order) if (v !== start) cf.set(v, (pred[v] || []).reduce((t, e) => t + cf.get(e.from), 0));
    for (const u of [...order].reverse()) if (!cb.has(u)) cb.set(u, (outE.get(u) || []).reduce((t, e) => t + cb.get(e.to), 0));
    res.count = cb.get(start);
    for (const list of outE.values()) for (const e of list) {
      if (!e.key) continue;
      const n = cf.get(e.from) * cb.get(e.to);
      if (!res.actions.has(e.key)) res.actions.set(e.key, { key: e.key, kind: e.kind, cells: e.cells, dir: e.dir, through: 0 });
      res.actions.get(e.key).through += n;
      for (const c of e.cells) res.cellThrough.set(c, (res.cellThrough.get(c) || 0) + n);
    }
    res.cells = new Set(res.cellThrough.keys());
    res.moves = Math.floor(D / BIG);
    // Узкие места — пустые клетки, через которые идут ВСЕ кратчайшие пути.
    res.bottlenecks = [...res.cellThrough].filter(([, t]) => t >= res.count).map(([c]) => c);

    if (withPaths) {
      const dfs = (u, trail, acts) => {
        if (res.paths.length >= PATH_LIMIT) return;
        if ((u >> 3) === E) { res.paths.push({ trail: [...trail], acts: [...acts] }); return; }
        for (const e of outE.get(u) || []) {
          trail.push(...e.trail); if (e.key) acts.push(e);
          dfs(e.to, trail, acts);
          trail.length -= e.trail.length; if (e.key) acts.pop();
        }
      };
      dfs(start, [], []);
    }
    return res;
  }

  // ---------- ходы ----------
  const typeOf = m => m.kind === 'star' ? 'star' : m.kind === 'wall' ? 'wall' : 'normal';
  function applyMove(player, m, b, used) {
    const type = typeOf(m), nb = b.slice(), nu = { red: { ...used.red }, blue: { ...used.blue } };
    for (const c of m.cells) nb[c] = { owner: player, type };
    if (type !== 'normal') nu[player][type] = true;
    return [nb, nu];
  }
  function isLegal(ai, move, b, used) {
    const [nb, nu] = applyMove(ai, move, b, used);
    return checkWin(ai, nb) || (canStillConnect('red', nb, !nu.red.star) && canStillConnect('blue', nb, !nu.blue.star));
  }
  // Клетки, куда игроку `ai` нельзя поставить обычную фишку (заперла бы кого-то).
  function forbiddenCells(ai, b, used) {
    const set = new Set();
    for (let i = 0; i < 100; i++) if (!b[i] && !FLAGS[i] && !isLegal(ai, { kind: 'normal', cells: [i] }, b, used)) set.add(i);
    return set;
  }

  // Отрыв от уже построенного: сколько пустых клеток отделяет ход
  // от ближайшей своей фигуры или своих флагов (0 — стоит вплотную).
  function gapOf(player, cells, b) {
    const d = new Array(100).fill(Infinity), q = [];
    for (let i = 0; i < 100; i++) {
      const anchor = i === START[player] || i === END[player] || (b[i] && b[i].owner === player);
      if (!anchor) continue;
      const nb = [...orth(i), ...(b[i] && b[i].type === 'star' ? diag(i) : [])];
      for (const n of nb) if (!b[n] && !FLAGS[n] && d[n] > 0) { d[n] = 0; q.push(n); }
    }
    while (q.length) { const u = q.shift(); for (const n of orth(u)) if (!b[n] && !FLAGS[n] && d[n] === Infinity) { d[n] = d[u] + 1; q.push(n); } }
    let g = Infinity;
    for (const c of cells) {
      g = Math.min(g, d[c]);
      if (cells.length === 1 && diag(c).some(n => n === START[player] || n === END[player] || (b[n] && b[n].owner === player))) g = 0;
    }
    return g === Infinity ? 9 : g;
  }

  // ============================================================
  //  ЭТАП 2. Веса (в шестых долях балла). Ходит `ai`.
  //  Скорость сравнивается с учётом очереди: ходящему нужно m ходов,
  //  сопернику o — ходящий закончит раньше, если m ≤ o.
  //  Блок — по реальному эффекту: удлинил путь соперника хотя бы на
  //  ход → полный вес (+1/3 за каждый следующий ход); не удлинил →
  //  вес × доля перекрытых кратчайших путей.
  //  Запас: +1/6, если после хода у своего пути нет узких мест.
  // ============================================================
  function scoreMoves(ai, me, op, b, used, opts = {}) {
    const meFirst = me.moves <= op.moves;
    let kBlock = meFirst ? 2 : 4;   // в третях: соперник быстрее → 4/3
    let kDev = meFirst ? 4 : 2;
    if (!config.tempo) { kBlock = op.moves < me.moves ? 4 : op.moves > me.moves ? 2 : 3; kDev = me.moves < op.moves ? 4 : me.moves > op.moves ? 2 : 3; }
    const cands = new Map();
    for (const a of me.actions.values())
      cands.set(a.key, { key: a.key, kind: a.kind, cells: a.cells, dir: a.dir, dev: true, devShare: a.through / me.count });
    for (const c of op.cells) if (!cands.has('n' + c))
      cands.set('n' + c, { key: 'n' + c, kind: 'normal', cells: [c], dev: false, devShare: 0 });
    const list = [], illegal = [];
    for (const m of cands.values()) {
      if (opts.forbidden && !(m.kind === 'normal' ? !opts.forbidden.has(m.cells[0]) : isLegal(ai, m, b, used))) { illegal.push(m); continue; }
      m.blockShare = Math.max(0, ...m.cells.map(c => (op.cellThrough.get(c) || 0) / op.count));
      m.delta = 0; m.blockPts = 0;
      // Путь соперника может удлиниться, только если ход перекрывает ВСЕ его
      // кратчайшие пути (узкое место) — только тогда пересчитываем точно.
      if (!config.effectBlock) m.blockPts = m.blockShare > 0 ? 2 * kBlock : 0;
      else if (m.blockShare > 0 && (m.blockShare >= 1 || m.kind === 'wall')) {
        const [nb, nu] = applyMove(ai, m, b, used);
        const after = pathMoves(op.player, nb, nu);
        if (after === Infinity) { illegal.push(m); continue; }   // запер бы соперника
        m.delta = after - op.moves;
        if (config.effectBlock === 'bonus') m.blockPts = 2 * kBlock + 2 * Math.max(0, m.delta);
        else m.blockPts = m.delta >= 1 ? 2 * kBlock + 2 * (m.delta - 1) : Math.max(1, Math.round(2 * kBlock * m.blockShare));
      } else if (m.blockShare > 0) m.blockPts = config.effectBlock === 'bonus' ? 2 * kBlock : Math.max(1, Math.round(2 * kBlock * m.blockShare));
      m.block = m.blockPts > 0;
      m.gap = m.dev ? gapOf(ai, m.cells, b) : 0;
      m.devPts = m.dev ? Math.max(1, 2 * kDev - m.gap) : 0;
      m.backup = false;
      m.sixths = m.blockPts + m.devPts;
      m.tie = m.blockShare + m.devShare;
      if (m.sixths > 0) list.push(m);
    }
    // Запас (+1/6) считаем только там, где он может изменить верх списка.
    if (opts.backup && config.backup && list.length) {
      const top = Math.max(...list.map(m => m.sixths));
      for (const m of list) {
        if (!m.dev || m.sixths < top - 1) continue;
        const [nb, nu] = applyMove(ai, m, b, used);
        if (checkWin(ai, nb)) continue;
        const mi = pathInfo(ai, nb, nu, false);
        m.backup = mi.moves < Infinity && mi.bottlenecks.length === 0;
        if (m.backup) m.sixths += 1;
      }
    }
    list.sort((x, y) => y.sixths - x.sixths || y.tie - x.tie || x.cells[0] - y.cells[0]);
    return { kBlock, kDev, meFirst, list, illegal };
  }

  // Быстрый выбор хода без заглядывания (для прогноза ответа соперника).
  function quickChoice(p, b, used) {
    const me = pathInfo(p, b, used, false), op = pathInfo(other(p), b, used, false);
    const s2 = scoreMoves(p, me, op, b, used);
    if (me.moves === 1) { const w = s2.list.find(m => m.dev && checkWin(p, applyMove(p, m, b, used)[0])); if (w) return w; }
    for (const m of s2.list) if (isLegal(p, m, b, used)) return m;
    for (let i = 0; i < 100; i++) if (!b[i] && !FLAGS[i]) { const m = { kind: 'normal', cells: [i] }; if (isLegal(p, m, b, used)) return m; }
    return null;
  }

  // ============================================================
  //  ЭТАП 3. Выбор: для лучших LOOK ходов прогнозируем ответ
  //  соперника (по тем же весам) и берём ход, после которого гонка
  //  лучше всего (ходов сопернику − ходов ИИ). Ничья — по баллам.
  // ============================================================
  function chooseMove(ai, s1, s2, b, used) {
    if (s1.me.moves === 1) {
      const win = s2.list.find(m => m.dev && checkWin(ai, applyMove(ai, m, b, used)[0]));
      if (win) return { move: win, reason: 'win', look: [] };
    }
    const look = [];
    for (const m of s2.list.slice(0, config.look)) {
      const [b2, u2] = applyMove(ai, m, b, used);
      const reply = quickChoice(other(ai), b2, u2);
      let race, meAfter, opAfter;
      if (!reply) { meAfter = pathMoves(ai, b2, u2); opAfter = pathMoves(other(ai), b2, u2); race = opAfter - meAfter; }
      else {
        const [b3, u3] = applyMove(other(ai), reply, b2, u2);
        if (checkWin(other(ai), b3)) { race = -Infinity; meAfter = pathMoves(ai, b3, u3); opAfter = 0; }
        else { meAfter = pathMoves(ai, b3, u3); opAfter = pathMoves(other(ai), b3, u3); race = opAfter - meAfter; }
      }
      look.push({ move: m, reply, meAfter, opAfter, race });
    }
    if (!config.look && s2.list.length) return { move: s2.list[0], reason: 'score', look };
    if (look.length) {
      const best = [...look].sort((x, y) => y.race - x.race || y.move.sixths - x.move.sixths || y.move.tie - x.move.tie)[0];
      return { move: best.move, reason: 'look', look, best };
    }
    for (let i = 0; i < 100; i++) if (!b[i] && !FLAGS[i] && !s1.forbidden.has(i)) return { move: { kind: 'normal', cells: [i] }, reason: 'fallback', look };
    for (let i = 0; i < 100; i++) if (!b[i] && !FLAGS[i]) return { move: { kind: 'normal', cells: [i] }, reason: 'fallback', look };
    return null;
  }

  function analyze(ai, b, used) {
    b = b.slice();
    const s1 = { me: pathInfo(ai, b, used), op: pathInfo(other(ai), b, used), forbidden: forbiddenCells(ai, b, used) };
    const s2 = scoreMoves(ai, s1.me, s1.op, b, used, { forbidden: s1.forbidden, backup: true });
    const s3 = chooseMove(ai, s1, s2, b, used);
    return { ai, s1, s2, s3 };
  }

  // Доли балла: 6/6 → «1», 4/6 → «2/3», 3/6 → «3/6».
  function fmt6(x) { return x % 6 === 0 ? String(x / 6) : x % 2 === 0 ? `${x / 2}/3` : `${x}/6`; }
  function cellName(i) { const [r, c] = rc(i); return 'ABCDEFGHIJ'[c] + (r + 1); }
  const KIND = { normal: 'фишка', star: 'звезда', wall: 'стена' };
  function moveName(m) {
    return m.kind === 'wall' ? `стена ${cellName(m.cells[0])}–${cellName(m.cells[2])}` : `${KIND[m.kind]} ${cellName(m.cells[0])}`;
  }
  function explain(r) {
    if (!r.s3) return 'ходить некуда';
    const m = r.s3.move;
    if (r.s3.reason === 'win') return `${moveName(m)} — победный ход`;
    if (r.s3.reason === 'fallback') return `${moveName(m)} — без баллов, первая разрешённая клетка`;
    const what = [m.block && 'блок', m.dev && (m.gap ? `развитие (отрыв ${m.gap})` : 'развитие'), m.backup && 'запас'].filter(Boolean).join(' + ');
    let t = `${moveName(m)} — ${what}, ${fmt6(m.sixths)} балл.`;
    const L = r.s3.best;
    if (L) t += L.reply ? `; ответ соперника ${moveName(L.reply)} → ходов: ИИ ${L.meAfter}, соперник ${L.opAfter}` : '';
    return t;
  }

  global.AIEngine = { config, analyze, pathInfo, pathMoves, applyMove, quickChoice, forbiddenCells, scoreMoves, chooseMove, isLegal, gapOf, fmt6, cellName, moveName, explain, START, END, other };
})(typeof window !== 'undefined' ? window : globalThis);
