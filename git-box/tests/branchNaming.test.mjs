import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  buildBranchCandidates,
  extractJiraKey,
  parseSprintDate,
} from '../server/branchNaming.mjs';
import { createBranchFromLatestBase, execGit } from '../server/gitService.mjs';

test('parseSprintDate 能准确解析中文 Sprint 名称与多种日期格式', () => {
  assert.equal(parseSprintDate('Evoto-PUB-2026年12月2日'), '2026-12-02');
  assert.equal(parseSprintDate('2026/8/6'), '2026-08-06');
  assert.equal(parseSprintDate('2026-11-11'), '2026-11-11');
});

test('extractJiraKey 能从单号或完整 URL 提取 Jira Key', () => {
  assert.equal(extractJiraKey('EP-21980'), 'EP-21980');
  assert.equal(extractJiraKey('https://tssoft.atlassian.net/browse/PIX-14305'), 'PIX-14305');
});

test('buildBranchCandidates 生成符合团队规范的 feature / hotfix 备选分支名', () => {
  const feat = buildBranchCandidates({
    type: 'feature',
    jiraInput: 'EP-20393',
    sprintInput: 'Evoto-PUB-2026年11月11日',
    author: 'ljb',
    slugInput: 'channel setting',
  });
  assert.equal(feat.candidates[0].name, 'feature/2026-11-11/ljb_EP-20393channel_setting');
  assert.ok(feat.candidates.length >= 3);

  const fixWithJira = buildBranchCandidates({
    type: 'hotfix',
    jiraInput: 'EP-21980',
    sprintInput: '2026-08-26',
    author: 'ljb',
    slugInput: 'review_preset_sort',
  });
  assert.equal(fixWithJira.candidates[0].name, 'hotfix/2026-08-26/EP-21980ljb_review_preset_sort');
  assert.ok(fixWithJira.candidates.some((c) => c.name === 'hotfix/2026-08-26/ljb_review_preset_sort'));
});

test('createBranchFromLatestBase 先 fetch 远端最新主分支再以 --no-track 创建分支', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gitbox-latest-base-'));
  try {
    const bare = path.join(root, 'origin.git');
    const seed = path.join(root, 'seed');
    const local = path.join(root, 'local');

    await fs.mkdir(bare, { recursive: true });
    await execGit(bare, ['init', '--bare', '-b', 'master']);

    await fs.mkdir(seed, { recursive: true });
    await execGit(seed, ['init', '-b', 'master']);
    await execGit(seed, ['config', 'user.name', 'Test']);
    await execGit(seed, ['config', 'user.email', 'test@example.com']);
    await fs.writeFile(path.join(seed, 'a.txt'), 'v1\n', 'utf8');
    await execGit(seed, ['add', '.']);
    await execGit(seed, ['commit', '-m', 'v1']);
    await execGit(seed, ['remote', 'add', 'origin', bare]);
    await execGit(seed, ['push', '-u', 'origin', 'master']);

    // 克隆出 local
    await execGit(root, ['clone', bare, local]);
    await execGit(local, ['config', 'user.name', 'Test']);
    await execGit(local, ['config', 'user.email', 'test@example.com']);

    // 远端 master 推入新提交 v2（此时 local 还是旧的 v1）
    await fs.writeFile(path.join(seed, 'a.txt'), 'v2-latest\n', 'utf8');
    await execGit(seed, ['add', '.']);
    await execGit(seed, ['commit', '-m', 'v2']);
    await execGit(seed, ['push', 'origin', 'master']);

    // 调用 createBranchFromLatestBase，应自动 fetch 并包含 v2-latest 且无 upstream
    const res = await createBranchFromLatestBase(local, {
      name: 'feature/2026-12-02/ljb_EP-21980channel_setting',
    });

    assert.equal(res.branch, 'feature/2026-12-02/ljb_EP-21980channel_setting');
    assert.equal(res.baseRef, 'origin/master');
    assert.equal(res.status.upstream, '');

    const content = await fs.readFile(path.join(local, 'a.txt'), 'utf8');
    assert.equal(content, 'v2-latest\n');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
