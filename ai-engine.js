// ============================================================
//  ИИ Path Connect по этапам. Общий код для игры (index.html)
//  и лаборатории с визуализацией (ai-lab.html).
//
//  1. Ищет ВСЕ кратчайшие пути себе и сопернику — с учётом
//     ещё не потраченных звезды и стены — и отмечает клетки,
//     куда ходить нельзя (ход запер бы кого-то = поражение).
//  2. Веса ходов (храним в шестых долях балла):
//     блок соперника: 4/3, если он закончит быстрее, 3/3 — так же,
//       2/3 — медленнее;
//     развитие себя: 4/3 / 3/3 / 2/3 по тому же принципу для себя,
//       минус 1/6 за каждую пустую клетку отрыва от уже построенного
//       (2/3 = 4/6 → через клетку 3/6 → через две 2/6).
//     Если ход и блокирует, и развивает — баллы складываются.
//  3. Ход с наибольшим баллом; при равенстве — тот, через который
//     проходит большая доля кратчайших путей.
// ============================================================
(function (global) {
  const RED_FLAG = 11, BLUE_FLAG = 88;
  const FLAGS = { [RED_FLAG]: 'red', [BLUE_FLAG]: 'blue' };
  const START = { red: RED_FLAG, blue: BLUE_FLAG }, END = { red: BLUE_FLAG, blue: RED_FLAG };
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
  function pathInfo(player, b, used) {
    const S = START[player], E = END[player];
    const sid = (cell, s, w, a) => ((cell * 2 + s) * 2 + w) * 2 + a;
    const dec = id => ({ cell: id >> 3, s: (id >> 2) & 1, w: (id >> 1) & 1, a: id & 1 });
    const ownStar = i => !!(b[i] && b[i].owner === player && b[i].type === 'star');

    function edgesFrom(id) {
      const { cell: u, s, w, a } = dec(id), out = [];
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

    const N = 800, dist = new Array(N).fill(Infinity), done = new Array(N).fill(false), pred = new Array(N).fill(null);
    const start = sid(S, used[player].star ? 0 : 1, used[player].wall ? 0 : 1, 0);
    dist[start] = 0;
    for (;;) {
      let u = -1; for (let i = 0; i < N; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0) break; done[u] = true;
      if ((u >> 3) === E) continue;
      for (const e of edgesFrom(u)) {
        e.from = u; const nd = dist[u] + e.cost;
        if (nd < dist[e.to]) { dist[e.to] = nd; pred[e.to] = [e]; }
        else if (nd === dist[e.to]) pred[e.to].push(e);
      }
    }
    let D = Infinity; const goals = [];
    for (let s = 0; s < 2; s++) for (let w = 0; w < 2; w++) { const g = sid(E, s, w, 0); if (dist[g] < D) D = dist[g]; }
    const res = { player, D, moves: Infinity, count: 0, actions: new Map(), cellThrough: new Map(), cells: new Set(), paths: [] };
    if (D === Infinity) return res;
    for (let s = 0; s < 2; s++) for (let w = 0; w < 2; w++) { const g = sid(E, s, w, 0); if (dist[g] === D) goals.push(g); }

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
    const cf = new Map([[start, 1]]), cb = new Map(goals.map(g => [g, 1]));
    for (const v of order) if (v !== start) cf.set(v, (pred[v] || []).filter(e => useful.has(e.from)).reduce((t, e) => t + cf.get(e.from), 0));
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

    // Несколько путей целиком — для рисования.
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
    return res;
  }

  // Клетки, куда игроку `ai` нельзя поставить обычную фишку (заперла бы кого-то).
  function forbiddenCells(ai, b, used) {
    const set = new Set();
    for (let i = 0; i < 100; i++) {
      if (b[i] || FLAGS[i]) continue;
      if (!isLegal(ai, { kind: 'normal', cells: [i] }, b, used)) set.add(i);
    }
    return set;
  }
  function isLegal(ai, move, b, used) {
    const type = move.kind === 'star' ? 'star' : move.kind === 'wall' ? 'wall' : 'normal';
    for (const c of move.cells) b[c] = { owner: ai, type };
    const u = { red: { ...used.red }, blue: { ...used.blue } };
    if (type !== 'normal') u[ai][type] = true;
    const ok = checkWin(ai, b) || (canStillConnect('red', b, !u.red.star) && canStillConnect('blue', b, !u.blue.star));
    for (const c of move.cells) b[c] = null;
    return ok;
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
      // Звезда связывается и по диагонали.
      if (cells.length === 1 && diag(c).some(n => n === START[player] || n === END[player] || (b[n] && b[n].owner === player))) g = 0;
    }
    return g === Infinity ? 9 : g;
  }

  // ============================================================
  //  ЭТАП 2. Веса (в шестых долях балла).
  // ============================================================
  function scoreMoves(ai, me, op, forbidden, b, used) {
    const kBlock = op.moves < me.moves ? 4 : op.moves > me.moves ? 2 : 3;   // в третях
    const kDev = me.moves < op.moves ? 4 : me.moves > op.moves ? 2 : 3;
    const cands = new Map();
    for (const a of me.actions.values())
      cands.set(a.key, { key: a.key, kind: a.kind, cells: a.cells, dir: a.dir, dev: true, devShare: a.through / me.count });
    for (const c of op.cells) if (!cands.has('n' + c))
      cands.set('n' + c, { key: 'n' + c, kind: 'normal', cells: [c], dev: false, devShare: 0 });
    const list = [], illegal = [];
    for (const m of cands.values()) {
      const legal = m.kind === 'normal' ? !forbidden.has(m.cells[0]) : isLegal(ai, m, b, used);
      if (!legal) { illegal.push(m); continue; }
      m.block = m.cells.some(c => op.cellThrough.has(c));
      m.blockShare = m.block ? Math.max(...m.cells.map(c => (op.cellThrough.get(c) || 0) / op.count)) : 0;
      m.gap = m.dev ? gapOf(ai, m.cells, b) : 0;
      m.blockPts = m.block ? 2 * kBlock : 0;
      m.devPts = m.dev ? Math.max(1, 2 * kDev - m.gap) : 0;
      m.sixths = m.blockPts + m.devPts;
      m.tie = m.blockShare + m.devShare;
      list.push(m);
    }
    list.sort((x, y) => y.sixths - x.sixths || y.tie - x.tie || x.cells[0] - y.cells[0]);
    return { kBlock, kDev, list, illegal };
  }

  // ============================================================
  //  ЭТАП 3. Выбор хода.
  // ============================================================
  function chooseMove(ai, s1, s2, b) {
    if (s1.me.moves === 1) {
      const win = s2.list.find(m => m.dev);
      if (win) return { move: win, reason: 'win' };
    }
    if (s2.list.length) return { move: s2.list[0], reason: 'score' };
    for (let i = 0; i < 100; i++) if (!b[i] && !FLAGS[i] && !s1.forbidden.has(i)) return { move: { kind: 'normal', cells: [i] }, reason: 'fallback' };
    for (let i = 0; i < 100; i++) if (!b[i] && !FLAGS[i]) return { move: { kind: 'normal', cells: [i] }, reason: 'fallback' };
    return null;
  }

  function analyze(ai, b, used) {
    b = b.slice();
    const s1 = { me: pathInfo(ai, b, used), op: pathInfo(other(ai), b, used), forbidden: forbiddenCells(ai, b, used) };
    const s2 = scoreMoves(ai, s1.me, s1.op, s1.forbidden, b, used);
    const s3 = chooseMove(ai, s1, s2, b);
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
    const what = [m.block && 'блок', m.dev && (m.gap ? `развитие (отрыв ${m.gap})` : 'развитие')].filter(Boolean).join(' + ');
    return `${moveName(m)} — ${what}, ${fmt6(m.sixths)} балл.`;
  }

  global.AIEngine = { analyze, pathInfo, forbiddenCells, scoreMoves, chooseMove, isLegal, gapOf, fmt6, cellName, moveName, explain, START, END, other };
})(typeof window !== 'undefined' ? window : globalThis);
