import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const suite = mkdtempSync(join(tmpdir(), 'neon-cut-coverage-suite-'));
try {
  for (const dir of ['scripts','src']) mkdirSync(join(suite, dir));
  for (const file of ['index.html','tsconfig.json','src/game.ts','scripts/build-game.mjs','scripts/coverage-scenario.mjs']) {
    copyFileSync(join(root,file),join(suite,file));
  }
  copyFileSync(new URL('./accessible-run.mjs',import.meta.url),join(suite,'scripts','accessible-run.mjs'));
  symlinkSync(join(root,'node_modules'),join(suite,'node_modules'),'junction');
  const template = readFileSync(join(root,'scripts','coverage-source.mjs'),'utf8');
  const marker = 'const summary = covered.toSummary().toJSON();';
  assert.equal(template.split(marker).length,2,'expected one authored coverage reporting point');
  const combined = template.replace(marker, `
const {runAccessibleCoverage, runLifecycleEdges} = await import('./accessible-run.mjs');
const additional = await runAccessibleCoverage(html.slice(0, insertAt) + compiled.outputText + html.slice(end));
assert.deepEqual(Object.keys(additional), [filename]);
for (const kind of ['statementMap','fnMap','branchMap']) assert.deepEqual(additional[filename][kind], layout[kind]);
covered.merge(additional[filename]);
const edgeReports = await runLifecycleEdges(html.slice(0, insertAt) + compiled.outputText + html.slice(end));
assert.equal(edgeReports.length, 4);
for (const edge of edgeReports) {
  assert.deepEqual(Object.keys(edge), [filename]);
  for (const kind of ['statementMap','fnMap','branchMap']) assert.deepEqual(edge[filename][kind], layout[kind]);
  covered.merge(edge[filename]);
}
` + marker);
  const report = join(suite,'scripts','combined-report.mjs');
  writeFileSync(report,combined);
  execFileSync(process.execPath,[report],{ cwd:suite,stdio:'inherit' });
} finally {
  rmSync(suite,{recursive:true,force:true});
}
