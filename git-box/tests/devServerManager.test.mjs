import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  detectPackageScript,
  extractLocalUrl,
  pickPreviewScript,
} from '../server/devServerManager.mjs';

test('pickPreviewScript 优先识别 vite --mode test，排除 jest/vitest 单测脚本', () => {
  const pixcakeScripts = {
    dev: 'node build/beforePackage.js pixcake && vite --mode development',
    test: 'node build/beforePackage.js pixcake && vite --mode test',
    pre: 'vite --mode pre',
  };
  assert.equal(pickPreviewScript(pixcakeScripts).scriptName, 'test');

  const jestScripts = {
    test: 'jest --watchAll',
    'dev:test': 'vite --mode test',
    dev: 'vite',
  };
  assert.equal(pickPreviewScript(jestScripts).scriptName, 'dev:test');

  // 用户手动覆盖优先
  assert.equal(pickPreviewScript(pixcakeScripts, 'pre').scriptName, 'pre');
});

test('extractLocalUrl 正确处理 ANSI 颜色码与多种本机地址格式', () => {
  const viteOutput = '\x1b[32m  ➜  Local:   http://localhost:5173/\x1b[0m';
  assert.deepEqual(extractLocalUrl(viteOutput), {
    port: 5173,
    url: 'http://localhost:5173',
  });

  const zeroHost = 'Server listening on http://0.0.0.0:8080/app';
  assert.deepEqual(extractLocalUrl(zeroHost), {
    port: 8080,
    url: 'http://localhost:8080',
  });
});

test('detectPackageScript 根据锁文件准确识别 yarn / pnpm / npm', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitbox-dev-'));
  try {
    await fs.writeFile(
      path.join(root, 'package.json'),
      JSON.stringify({ scripts: { test: 'vite --mode test', dev: 'vite' } }),
      'utf8'
    );
    await fs.writeFile(path.join(root, 'yarn.lock'), '', 'utf8');

    const detected = await detectPackageScript(root);
    assert.equal(detected.hasPackageJson, true);
    assert.equal(detected.packageManager, 'yarn');
    assert.equal(detected.scriptName, 'test');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
