import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (relativePath) => readFileSync(path.join(srcRoot, relativePath), 'utf8');

const modelShare = read('components/ModelSharePanel.tsx');
const ambient = read('components/AmbientBackground.tsx');
const leaderboard = read('components/LeaderboardTable.tsx');
const app = read('App.tsx');

const checks = [
  ['ModelSharePanel imports escapeHtml', /import \{ escapeHtml \} from '\.\.\/lib\/escape'/.test(modelShare)],
  ['ModelSharePanel escapes tooltip name', modelShare.includes("escapeHtml(item.name ?? '')")],
  ['AmbientBackground is memoized', ambient.includes('memo(function AmbientBackground')],
  ['AmbientBackground stabilizes onUnsupported', ambient.includes('useCallback(() => setWebglFailed(true), [])')],
  ['AmbientBackground passes stable callback', ambient.includes('onUnsupported={handleUnsupported}')],
  ['LeaderboardTable exposes output_tokens sort header', leaderboard.includes('value="output_tokens"')],
  ['App tracks model stats degradation', app.includes('setModelStatsDegraded(true)')],
  ['App passes degraded flag to panel', app.includes('degraded={modelStatsDegraded}')]
];

const failed = checks.filter(([, ok]) => !ok);
for (const [name, ok] of checks) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
}

if (failed.length > 0) {
  console.error(`\n${failed.length} audit fix assertion(s) failed`);
  process.exit(1);
}

console.log('\nAll audit fix assertions passed');
