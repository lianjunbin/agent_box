import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  checkoutBranch,
  execGit,
  getRepoStatus,
  initPrototypeWorktree,
  inspectLegacyWorktrees,
  migrateLegacyWorktrees,
} from '../server/gitService.mjs';

async function initTempGitRepo(dir) {
  await fs.mkdir(dir, { recursive: true });
  await execGit(dir, ['init', '-b', 'master']);
  await execGit(dir, ['config', 'user.name', 'Test User']);
  await execGit(dir, ['config', 'user.email', 'test@example.com']);
  await fs.writeFile(path.join(dir, 'index.txt'), 'v1\n', 'utf8');
  await execGit(dir, ['add', '.']);
  await execGit(dir, ['commit', '-m', 'init']);
  await execGit(dir, ['branch', 'prd/2026-10-22-pix-14305']);
  await execGit(dir, ['branch', 'feature/demo']);
}

test('脏工作区切分支触发 DIRTY_WORKTREE，支持 stash 和 discard 护栏', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitbox-dirty-'));
  try {
    const repo = path.join(root, 'demo');
    await initTempGitRepo(repo);

    // 制造未提交改动
    await fs.writeFile(path.join(repo, 'index.txt'), 'dirty change\n', 'utf8');

    await assert.rejects(
      () => checkoutBranch(repo, { branch: 'feature/demo' }),
      (err) => err.code === 'DIRTY_WORKTREE' && err.details.dirtyCount === 1
    );

    // Stash 后切换
    const res1 = await checkoutBranch(repo, { branch: 'feature/demo', dirtyAction: 'stash' });
    assert.equal(res1.status.rawBranch, 'feature/demo');
    assert.equal(res1.status.dirtyCount, 0);
    assert.ok(res1.stashMessage);

    // 再次制造未提交改动 + 未跟踪文件，测试 discard
    await fs.writeFile(path.join(repo, 'untracked.txt'), 'tmp\n', 'utf8');
    const res2 = await checkoutBranch(repo, { branch: 'master', dirtyAction: 'discard' });
    assert.equal(res2.status.rawBranch, 'master');
    assert.equal(res2.status.dirtyCount, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('旧式多目录 worktree（图 1）可体检并安全改造为单一固定工作区（图 2）', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitbox-migrate-'));
  try {
    const mainRepo = path.join(root, 'pixcake-admin-web');
    const wtDir = path.join(root, 'pixcake-admin-web-worktrees');
    await initTempGitRepo(mainRepo);

    await fs.mkdir(wtDir, { recursive: true });
    const sub1 = path.join(wtDir, 'prd-old-1');
    const sub2 = path.join(wtDir, 'prd-old-2');
    await execGit(mainRepo, ['worktree', 'add', '--detach', sub1, 'HEAD']);
    await execGit(mainRepo, ['worktree', 'add', '--detach', sub2, 'HEAD']);
    // 在 sub2 里放一个脏文件验证体检能发现
    await fs.writeFile(path.join(sub2, 'index.txt'), 'dirty\n', 'utf8');

    const inspection = await inspectLegacyWorktrees(mainRepo, wtDir);
    assert.equal(inspection.entries.length, 2);
    const dirtyEntry = inspection.entries.find((e) => e.name === 'prd-old-2');
    assert.equal(dirtyEntry.dirtyCount, 1);

    // 未 force 时拒绝改造
    await assert.rejects(
      () => migrateLegacyWorktrees(mainRepo, wtDir, { force: false }),
      (err) => err.code === 'LEGACY_DIRTY_ENTRIES'
    );

    // force 确认后改造为单工作区
    const migrated = await migrateLegacyWorktrees(mainRepo, wtDir, { force: true });
    assert.equal(migrated.removedCount, 2);

    // 验证 wtDir 根下直接存在 .git 且可以直接切分支
    const st = await getRepoStatus(wtDir);
    assert.equal(st.dirtyCount, 0);
    const switched = await checkoutBranch(wtDir, {
      branch: 'prd/2026-10-22-pix-14305',
      isPrototype: true,
    });
    assert.equal(switched.status.rawBranch, 'prd/2026-10-22-pix-14305');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('initPrototypeWorktree 可一键初始化缺失的原型副工作区', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitbox-init-wt-'));
  try {
    const mainRepo = path.join(root, 'evoto-web');
    const wtDir = path.join(root, 'evoto-web-worktrees');
    await initTempGitRepo(mainRepo);

    const res = await initPrototypeWorktree(mainRepo, wtDir);
    assert.equal(res.worktreesDir, wtDir);
    const st = await getRepoStatus(wtDir);
    assert.equal(st.dirtyCount, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
