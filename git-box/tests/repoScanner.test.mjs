import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execGit } from '../server/gitService.mjs';
import { scanWorkspaceProjects } from '../server/repoScanner.mjs';

async function initTempGitRepo(dir, initialBranch = 'master') {
  await fs.mkdir(dir, { recursive: true });
  await execGit(dir, ['init', '-b', initialBranch]);
  await execGit(dir, ['config', 'user.name', 'Test User']);
  await execGit(dir, ['config', 'user.email', 'test@example.com']);
  await fs.writeFile(path.join(dir, 'README.md'), '# test\n', 'utf8');
  await execGit(dir, ['add', '.']);
  await execGit(dir, ['commit', '-m', 'init']);
}

test('scanWorkspaceProjects 准确区分 missing / single_worktree / legacy_multi 并应用中文别名', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitbox-scan-'));
  try {
    // 1. missing worktree
    await initTempGitRepo(path.join(root, 'evoto-web'));

    // 2. single_worktree (图 2)
    const singleMain = path.join(root, 'evoto-business-admin');
    const singleWt = path.join(root, 'evoto-business-admin-worktrees');
    await initTempGitRepo(singleMain);
    await execGit(singleMain, ['worktree', 'add', '--detach', singleWt, 'HEAD']);

    // 3. legacy_multi (图 1)
    const legacyMain = path.join(root, 'pixcake-admin-web');
    const legacyParent = path.join(root, 'pixcake-admin-web-worktrees');
    await initTempGitRepo(legacyMain);
    await fs.mkdir(legacyParent, { recursive: true });
    await execGit(legacyMain, ['worktree', 'add', '--detach', path.join(legacyParent, 'prd-14305'), 'HEAD']);
    await execGit(legacyMain, ['worktree', 'add', '--detach', path.join(legacyParent, 'prd-14074'), 'HEAD']);

    // 4. empty_dir（如 pixcake-admin-permission-web-worktrees 空文件夹）
    await initTempGitRepo(path.join(root, 'pixcake-admin-permission-web'));
    await fs.mkdir(path.join(root, 'pixcake-admin-permission-web-worktrees'), { recursive: true });

    const config = {
      scanDirs: [root],
      groups: ['国内', '海外', '公共组件与SDK', '其他'],
      projects: {
        'pixcake-admin-web': { alias: '蛋糕老后台', group: '国内' },
      },
    };

    const projects = await scanWorkspaceProjects(config);
    assert.equal(projects.length, 4);

    const byName = Object.fromEntries(projects.map((p) => [p.name, p]));
    assert.equal(byName['evoto-web'].prototypeWorktree.mode, 'missing');
    assert.equal(byName['evoto-web'].group, '海外');
    assert.equal(byName['evoto-business-admin'].prototypeWorktree.mode, 'single_worktree');
    assert.equal(byName['evoto-business-admin'].group, '海外');
    assert.equal(byName['pixcake-admin-web'].alias, '蛋糕老后台');
    assert.equal(byName['pixcake-admin-web'].group, '国内');
    assert.equal(byName['pixcake-admin-web'].prototypeWorktree.mode, 'legacy_multi');
    assert.equal(byName['pixcake-admin-web'].prototypeWorktree.legacyCount, 2);
    assert.equal(byName['pixcake-admin-permission-web'].prototypeWorktree.mode, 'empty_dir');
    assert.equal(byName['pixcake-admin-permission-web'].group, '国内');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
