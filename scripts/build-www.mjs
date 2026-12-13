// Собирает www/ для Capacitor: только файлы игры, без .env, solver/ и прочего.
import { rmSync, mkdirSync, cpSync } from 'node:fs';
const FILES = ['index.html', 'ai-engine.js', 'online.js', 'vendor', 'assets/logo-dark.png', 'dict.js', 'i18n.js'];
rmSync('www', { recursive: true, force: true });
mkdirSync('www');
for (const f of FILES) cpSync(f, `www/${f}`, { recursive: true });
console.log('www/ собран:', FILES.join(', '));
