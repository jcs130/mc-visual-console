import { readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const originalAssets = fileURLToPath(new URL('../../asset-packs/native-1.21.1/', import.meta.url));
const tests = fileURLToPath(new URL('./test/', import.meta.url));
// Repeating an absolute worktree path for every file exceeds CreateProcess's
// command-line limit on Windows. Keep explicit discovery and the package cwd.
const files = (await readdir(tests)).filter(name => name.endsWith('.test.mjs')).sort().map(name => 'tools/test/' + name);
if (!files.length) throw new Error('No renderer tests found');
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=6', ...files], { cwd: new URL('../', import.meta.url), stdio: 'inherit', env: {
  ...process.env,
  NATIVE_GUIDE_ASSET_DIR: process.env.NATIVE_GUIDE_ASSET_DIR ?? originalAssets,
  NATIVE_YSM_ASSET_DIR: process.env.NATIVE_YSM_ASSET_DIR ?? originalAssets,
} });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
