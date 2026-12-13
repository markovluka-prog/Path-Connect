// node --check для всех скриптов проекта, включая встроенные <script> в html. Запуск: node tests/check-syntax.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FILES = ['i18n.js', 'dict.js', 'online.js', 'cg.js', 'ai-engine.js', 'tests/i18n.test.js', 'tests/check-syntax.js', 'scripts/build-www.mjs'];
const HTML = ['index.html', 'ai-lab.html'];
let bad = 0, n = 0;

function check(file, label) {
  n++;
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (r.status) { bad++; console.log('FAIL ' + label + '\n' + r.stderr); } else console.log('ok   ' + label);
}
for (const f of FILES) check(path.join(ROOT, f), f);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-syntax-'));
for (const f of HTML) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  let i = 0;
  for (const m of src.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    const tmpFile = path.join(tmp, `${f}.${++i}.js`);
    fs.writeFileSync(tmpFile, m[1]);
    check(tmpFile, `${f} <script> #${i}`);
  }
}
console.log(bad ? `\nОШИБОК СИНТАКСИСА: ${bad}` : `\nСинтаксис ок (${n} скриптов)`);
process.exit(bad ? 1 : 0);
