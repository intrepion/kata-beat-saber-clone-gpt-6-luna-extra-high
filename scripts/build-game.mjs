import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const index = join(root, 'index.html');
const begin = '    /* BEGIN GENERATED GAME */\n';
const end = '    /* END GENERATED GAME */\n';
const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--check')) {
  throw new Error('Usage: node scripts/build-game.mjs [--check]');
}
const temp = mkdtempSync(join(tmpdir(), 'neon-cut-build-'));
try {
  const out = join(temp, 'game.js');
  execFileSync(process.execPath, [
    join(root, 'node_modules/typescript/bin/tsc'), '-p', join(root, 'tsconfig.json'),
    '--outFile', out
  ], { cwd: root, stdio: 'inherit' });
  const js = readFileSync(out, 'utf8').replace(/\n$/, '');
  if (/<\/?script(?=[\s/>])|<!--/i.test(js)) {
    throw new Error('Compiled JavaScript contains a sequence that is unsafe in an inline HTML script');
  }
  const raw = readFileSync(index, 'utf8');
  const html = raw.replace(/\r\n/g, '\n');
  const start = html.indexOf(begin);
  const finish = html.indexOf(end);
  if (start < 0 || finish < start || start !== html.lastIndexOf(begin) || finish !== html.lastIndexOf(end)) {
    throw new Error('Expected exactly one generated game section in index.html');
  }
  const inline = js.split('\n').map(line => line ? '    ' + line : '').join('\n');
  const next = html.slice(0, start + begin.length) + inline + '\n' + html.slice(finish);
  if (args[0] === '--check') {
    if (raw !== next) throw new Error('index.html is stale; run npm run build and commit the result');
  } else if (raw !== next) {
    writeFileSync(index, next);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
