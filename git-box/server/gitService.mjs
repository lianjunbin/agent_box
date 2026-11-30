import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export class GitActionError extends Error {
  constructor(message, code = 'GIT_ERROR', details = {}) {
    super(message);
    this.name = 'GitActionError';
    this.code = code;
    this.details = details;
  }
}

export async function execGit(cwd, args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        LC_ALL: 'C',
      },
      timeout: options.timeout ?? 60000,
    });
    return { stdout: stdout ?? '', stderr: stderr ?? '' };
  } catch (err) {
    const stderr = (err.stderr || '').toString().trim();
    const stdout = (err.stdout || '').toString().trim();
    const msg = stderr || stdout || err.message || 'git 命令执行失败';
    throw new GitActionError(msg, 'GIT_EXEC_FAILED', {
      args,
      cwd,
      stderr,
      stdout,
      exitCode: err.code,
    });
  }
}

export async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function getRepoStatus(repoPath) {
  const [{ stdout: statusOut }, { stdout: headHashOut }] = await Promise.all([
    execGit(repoPath, ['status', '--porcelain=v2', '--branch']),
    execGit(repoPath, ['rev-parse', '--short', 'HEAD']).catch(() => ({ stdout: '' })),
  ]);

  let branch = '';
  let upstream = '';
  let ahead = 0;
  let behind = 0;
  let detached = false;
  const files = [];

  for (const line of statusOut.split('\n')) {
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      branch = line.slice('# branch.head '.length).trim();
      if (branch === '(detached)') {
        detached = true;
      }
    } else if (line.startsWith('# branch.upstream ')) {
      upstream = line.slice('# branch.upstream '.length).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+)\s+-(\d+)/);
      if (m) {
        ahead = Number(m[1]);
        behind = Number(m[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ') || line.startsWith('u ')) {
      const parts = line.split(' ');
      const xy = parts[1] || '';
      const filePath = line.startsWith('2 ')
        ? line.split('\t')[0].split(' ').slice(9).join(' ')
        : parts.slice(8).join(' ');
      files.push({ status: xy, path: filePath, untracked: false });
    } else if (line.startsWith('? ')) {
      files.push({ status: '??', path: line.slice(2), untracked: true });
    }
  }

  let displayBranch = branch;
  if (detached) {
    const shortHash = headHashOut.trim();
    // 尝试找到指向当前 HEAD 的远端分支名，方便原型工作区展示
    const { stdout: pointsAt } = await execGit(repoPath, [
      'branch',
      '-r',
      '--points-at',
      'HEAD',
      '--format=%(refname:short)',
    ]).catch(() => ({ stdout: '' }));
    const remoteMatch = pointsAt
      .split('\n')
      .map((s) => s.trim())
      .find((s) => s && !s.endsWith('/HEAD'));
    displayBranch = remoteMatch ? `${remoteMatch} (只读)` : `HEAD@${shortHash || 'detached'}`;
  }

  return {
    branch: displayBranch,
    rawBranch: branch,
    detached,
    shortHash: headHashOut.trim(),
    upstream,
    ahead,
    behind,
    dirtyCount: files.length,
    files,
  };
}

export async function listBranches(repoPath, { isPrototype = false } = {}) {
  const { stdout } = await execGit(repoPath, [
    'for-each-ref',
    '--sort=-committerdate',
    '--format=%(refname:short)\t%(refname)\t%(committerdate:relative)\t%(HEAD)\t%(subject)',
    'refs/heads',
    'refs/remotes/origin',
  ]);

  const local = [];
  const remote = [];

  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const [shortName, fullRef, relDate, headMark, ...subjectParts] = line.split('\t');
    if (!shortName || shortName === 'origin/HEAD' || shortName === 'origin') continue;
    const item = {
      name: shortName,
      fullRef,
      isRemote: fullRef.startsWith('refs/remotes/'),
      isCurrent: headMark === '*',
      relativeDate: relDate || '',
      subject: subjectParts.join('\t') || '',
      isPrototypeBranch: /^(origin\/)?(prd|design|proto|prototype)[\/_-]/i.test(shortName),
    };
    if (item.isRemote) {
      remote.push(item);
    } else {
      local.push(item);
    }
  }

  const all = [...local, ...remote];
  if (isPrototype) {
    all.sort((a, b) => {
      if (a.isPrototypeBranch !== b.isPrototypeBranch) {
        return a.isPrototypeBranch ? -1 : 1;
      }
      return 0;
    });
  }
  return all;
}

export async function searchRepoBranches(repoPath, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const branches = await listBranches(repoPath, { isPrototype: false }).catch(() => []);
  return branches.filter(
    (b) => b.name.toLowerCase().includes(q) || b.subject.toLowerCase().includes(q)
  );
}

export async function checkoutBranch(repoPath, {
  branch,
  isRemote = false,
  dirtyAction = null,
  isPrototype = false,
} = {}) {
  if (!branch || typeof branch !== 'string') {
    throw new GitActionError('请指定要切换的分支名', 'INVALID_BRANCH');
  }

  const status = await getRepoStatus(repoPath);
  let stashMessage = null;

  if (status.dirtyCount > 0) {
    if (!dirtyAction) {
      throw new GitActionError(
        `当前工作区有 ${status.dirtyCount} 个未提交改动，请选择处理方式后再切换分支`,
        'DIRTY_WORKTREE',
        { dirtyCount: status.dirtyCount, files: status.files.slice(0, 30) }
      );
    }
    if (dirtyAction === 'stash') {
      stashMessage = `git-box auto-stash before -> ${branch} (${new Date().toISOString().slice(0, 19)})`;
      await execGit(repoPath, ['stash', 'push', '-u', '-m', stashMessage]);
    } else if (dirtyAction === 'discard') {
      await execGit(repoPath, ['reset', '--hard']);
      await execGit(repoPath, ['clean', '-fd']);
    } else {
      throw new GitActionError(`未知的脏工作区处理方式: ${dirtyAction}`, 'INVALID_DIRTY_ACTION');
    }
  }

  let detachedFallback = false;
  const targetIsRemote = isRemote || branch.startsWith('origin/');

  if (targetIsRemote) {
    const remoteRef = branch.startsWith('origin/') ? branch : `origin/${branch}`;
    const localName = remoteRef.replace(/^origin\//, '');

    if (isPrototype) {
      // 原型工作区：尝试切为跟踪分支；若与主仓同名分支冲突则自动以只读 detached HEAD 检出
      try {
        await execGit(repoPath, ['checkout', '-B', localName, remoteRef]);
      } catch (err) {
        if (/already used by worktree|already checked out/i.test(err.message)) {
          await execGit(repoPath, ['checkout', '--detach', remoteRef]);
          detachedFallback = true;
        } else {
          throw err;
        }
      }
    } else {
      // 主开发仓：先检查本地是否已有该分支
      const hasLocal = await execGit(repoPath, ['show-ref', '--verify', '--quiet', `refs/heads/${localName}`])
        .then(() => true)
        .catch(() => false);
      if (hasLocal) {
        await execGit(repoPath, ['checkout', localName]);
      } else {
        await execGit(repoPath, ['checkout', '-b', localName, '--track', remoteRef]);
      }
    }
  } else {
    try {
      await execGit(repoPath, ['checkout', branch]);
    } catch (err) {
      if (/already used by worktree|already checked out/i.test(err.message)) {
        if (isPrototype) {
          await execGit(repoPath, ['checkout', '--detach', branch]);
          detachedFallback = true;
        } else {
          throw new GitActionError(
            `分支 "${branch}" 当前已在另一个工作区检出，请先切换另一工作区后再操作`,
            'BRANCH_IN_USE'
          );
        }
      } else {
        throw err;
      }
    }
  }

  const nextStatus = await getRepoStatus(repoPath);
  return {
    status: nextStatus,
    stashMessage,
    detachedFallback,
  };
}

export async function createBranch(repoPath, { name, base = '' } = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName || /\s/.test(cleanName)) {
    throw new GitActionError('分支名不能为空且不能包含空格', 'INVALID_BRANCH');
  }
  const args = ['checkout', '-b', cleanName];
  if (base && base.trim()) {
    args.push(base.trim());
  }
  await execGit(repoPath, args);
  return getRepoStatus(repoPath);
}

/**
 * 解析仓库最新的远端默认主分支（优先 origin/HEAD -> origin/master -> origin/main -> origin/develop）
 */
export async function resolveRemoteMainRef(repoPath, preferredBase = '') {
  const pref = String(preferredBase || '').trim();
  if (pref) {
    const candidates = pref.startsWith('origin/') ? [pref] : [`origin/${pref}`, pref];
    for (const ref of candidates) {
      const ok = await execGit(repoPath, ['rev-parse', '--verify', '--quiet', ref])
        .then(() => true)
        .catch(() => false);
      if (ok) return ref;
    }
  }

  // 尝试读取 origin/HEAD 符号引用
  const sym = await execGit(repoPath, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
    .then((r) => r.stdout.trim())
    .catch(() => '');
  if (sym) return sym;

  for (const ref of ['origin/master', 'origin/main', 'origin/develop', 'master', 'main', 'HEAD']) {
    const ok = await execGit(repoPath, ['rev-parse', '--verify', '--quiet', ref])
      .then(() => true)
      .catch(() => false);
    if (ok) return ref;
  }
  return 'HEAD';
}

/**
 * 先 fetch 更新远端最新主分支，再基于最新主分支用 --no-track 创建并切换新分支
 */
export async function createBranchFromLatestBase(repoPath, {
  name,
  base = '',
  dirtyAction = null,
  skipFetch = false,
} = {}) {
  const cleanName = String(name || '').trim();
  if (!cleanName || /\s/.test(cleanName)) {
    throw new GitActionError('分支名不能为空且不能包含空格', 'INVALID_BRANCH');
  }

  const status = await getRepoStatus(repoPath);
  let stashMessage = null;
  if (status.dirtyCount > 0) {
    if (!dirtyAction) {
      throw new GitActionError(
        `工作区有 ${status.dirtyCount} 个未提交改动，请先处理或开启自动 Stash`,
        'DIRTY_WORKTREE',
        { dirtyCount: status.dirtyCount, files: status.files.slice(0, 20) }
      );
    }
    if (dirtyAction === 'stash') {
      stashMessage = `git-box auto-stash before create ${cleanName} (${new Date().toISOString().slice(0, 19)})`;
      await execGit(repoPath, ['stash', 'push', '-u', '-m', stashMessage]);
    } else if (dirtyAction === 'discard') {
      await execGit(repoPath, ['reset', '--hard']);
      await execGit(repoPath, ['clean', '-fd']);
    }
  }

  if (!skipFetch) {
    const hasOrigin = await execGit(repoPath, ['remote', 'get-url', 'origin'])
      .then(() => true)
      .catch(() => false);
    if (hasOrigin) {
      await execGit(repoPath, ['fetch', 'origin', '--prune']);
    }
  }

  const baseRef = await resolveRemoteMainRef(repoPath, base);
  const { stdout: baseHashOut } = await execGit(repoPath, ['rev-parse', '--short', baseRef]);
  await execGit(repoPath, ['checkout', '-b', cleanName, '--no-track', baseRef]);

  return {
    branch: cleanName,
    baseRef,
    baseCommit: baseHashOut.trim(),
    stashMessage,
    status: await getRepoStatus(repoPath),
  };
}

export async function fetchRepo(repoPath) {
  await execGit(repoPath, ['fetch', '--all', '--prune']);
  return getRepoStatus(repoPath);
}

export async function pullRepo(repoPath) {
  const status = await getRepoStatus(repoPath);
  if (status.detached) {
    throw new GitActionError('当前处于只读分离头状态，请先切到具体分支再拉取最新代码', 'DETACHED_HEAD');
  }
  try {
    const { stdout } = await execGit(repoPath, ['pull', '--ff-only']);
    return { output: stdout.trim() || '已是最新', status: await getRepoStatus(repoPath) };
  } catch (err) {
    throw new GitActionError(
      `无法快进拉取（可能存在分叉或冲突），建议在 IDE / SourceTree 中处理。\n${err.message}`,
      'PULL_FAILED'
    );
  }
}

export async function pushRepo(repoPath) {
  const status = await getRepoStatus(repoPath);
  if (!status.rawBranch || status.detached) {
    throw new GitActionError('当前处于只读分离头状态，无法推送到远端', 'DETACHED_HEAD');
  }
  const args = status.upstream ? ['push'] : ['push', '-u', 'origin', status.rawBranch];
  const res = await execGit(repoPath, args);
  return {
    output: (res.stdout || res.stderr || '推送成功').trim(),
    status: await getRepoStatus(repoPath),
  };
}

export async function getCommitLog(repoPath, limit = 15) {
  const max = Math.min(Math.max(Number(limit) || 15, 1), 50);
  const { stdout } = await execGit(repoPath, [
    'log',
    `-n`,
    String(max),
    '--format=%H\t%h\t%an\t%ar\t%s',
  ]).catch(() => ({ stdout: '' }));

  return stdout
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const [hash, shortHash, author, relativeDate, ...subjectParts] = line.split('\t');
      return {
        hash,
        shortHash,
        author,
        relativeDate,
        subject: subjectParts.join('\t'),
      };
    });
}

export async function getCommitDetail(repoPath, hash) {
  const cleanHash = String(hash || '').trim();
  if (!/^[a-f0-9]{6,40}$/i.test(cleanHash)) {
    throw new GitActionError('无效的 commit hash', 'INVALID_HASH');
  }
  const { stdout } = await execGit(repoPath, [
    'show',
    '--stat',
    '--format=%B',
    cleanHash,
  ]);
  return stdout.trim();
}

export async function getDiff(repoPath, filePath = '') {
  const args = ['diff', 'HEAD'];
  if (filePath) {
    args.push('--', filePath);
  }
  const { stdout } = await execGit(repoPath, args).catch(() => ({ stdout: '' }));
  return stdout.slice(0, 60000);
}

export async function commitAndPush(repoPath, { message, files = [], push = false } = {}) {
  const msg = String(message || '').trim();
  if (!msg) {
    throw new GitActionError('提交信息不能为空', 'EMPTY_COMMIT_MSG');
  }
  if (Array.isArray(files) && files.length > 0) {
    await execGit(repoPath, ['add', '--', ...files]);
  } else {
    await execGit(repoPath, ['add', '-A']);
  }

  await execGit(repoPath, ['commit', '-m', msg]);

  let pushOutput = '';
  if (push) {
    const status = await getRepoStatus(repoPath);
    if (!status.rawBranch || status.detached) {
      throw new GitActionError('处于分离头状态，无法推送', 'DETACHED_HEAD');
    }
    const pushArgs = status.upstream
      ? ['push']
      : ['push', '-u', 'origin', status.rawBranch];
    const res = await execGit(repoPath, pushArgs);
    pushOutput = (res.stdout || res.stderr || '推送成功').trim();
  }

  return {
    status: await getRepoStatus(repoPath),
    pushOutput,
  };
}

export async function listWorktrees(mainRepoPath) {
  const { stdout } = await execGit(mainRepoPath, ['worktree', 'list', '--porcelain']);
  const items = [];
  let current = null;
  for (const line of stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current) items.push(current);
      current = { path: line.slice('worktree '.length).trim(), branch: '', detached: false };
    } else if (line.startsWith('branch ') && current) {
      current.branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
    } else if (line === 'detached' && current) {
      current.detached = true;
    }
  }
  if (current) items.push(current);
  return items;
}

export async function inspectLegacyWorktrees(mainRepoPath, worktreesDir) {
  const exists = await pathExists(worktreesDir);
  if (!exists) {
    return { exists: false, entries: [] };
  }
  const registered = await listWorktrees(mainRepoPath).catch(() => []);
  const registeredSet = new Set(registered.map((w) => path.resolve(w.path)));
  const dirents = await fs.readdir(worktreesDir, { withFileTypes: true });
  const entries = [];

  for (const d of dirents) {
    if (!d.isDirectory() || d.name.startsWith('.')) continue;
    const subPath = path.join(worktreesDir, d.name);
    const hasGit = await pathExists(path.join(subPath, '.git'));
    let branch = '';
    let dirtyCount = 0;
    if (hasGit) {
      const st = await getRepoStatus(subPath).catch(() => null);
      if (st) {
        branch = st.branch;
        dirtyCount = st.dirtyCount;
      }
    }
    entries.push({
      name: d.name,
      path: subPath,
      hasGit,
      isRegisteredWorktree: registeredSet.has(path.resolve(subPath)),
      branch,
      dirtyCount,
    });
  }

  return { exists: true, entries };
}

async function resolveDefaultPrototypeRef(mainRepoPath, preferredRef = '') {
  if (preferredRef && preferredRef.trim()) {
    return preferredRef.trim();
  }
  const candidates = ['origin/master', 'origin/main', 'origin/test', 'HEAD'];
  for (const ref of candidates) {
    const ok = await execGit(mainRepoPath, ['rev-parse', '--verify', '--quiet', ref])
      .then(() => true)
      .catch(() => false);
    if (ok) return ref;
  }
  return 'HEAD';
}

export async function initPrototypeWorktree(mainRepoPath, worktreesDir, { baseRef = '' } = {}) {
  if (await pathExists(worktreesDir)) {
    const entries = await fs.readdir(worktreesDir).catch(() => []);
    const meaningful = entries.filter((name) => name !== '.DS_Store');
    if (meaningful.length > 0) {
      throw new GitActionError(`目标路径已存在且非空: ${worktreesDir}`, 'TARGET_EXISTS');
    }
    // 仅为空目录（或仅含 .DS_Store）时清理后绑定为固定 worktree
    await fs.rm(worktreesDir, { recursive: true, force: true });
  }
  const ref = await resolveDefaultPrototypeRef(mainRepoPath, baseRef);
  await execGit(mainRepoPath, ['worktree', 'add', '--detach', worktreesDir, ref]);
  return {
    worktreesDir,
    ref,
    status: await getRepoStatus(worktreesDir),
  };
}

export async function migrateLegacyWorktrees(mainRepoPath, worktreesDir, { force = false, baseRef = '' } = {}) {
  const inspection = await inspectLegacyWorktrees(mainRepoPath, worktreesDir);
  if (!inspection.exists) {
    return initPrototypeWorktree(mainRepoPath, worktreesDir, { baseRef });
  }

  const dirtyEntries = inspection.entries.filter((e) => e.dirtyCount > 0);
  if (dirtyEntries.length > 0 && !force) {
    throw new GitActionError(
      `发现 ${dirtyEntries.length} 个旧子目录包含未提交改动，请确认后再强制改造`,
      'LEGACY_DIRTY_ENTRIES',
      { dirtyEntries }
    );
  }

  // 先移除已注册的 git worktree
  for (const entry of inspection.entries) {
    if (entry.isRegisteredWorktree) {
      const args = ['worktree', 'remove'];
      if (force || entry.dirtyCount > 0) args.push('--force');
      args.push(entry.path);
      await execGit(mainRepoPath, args).catch(async () => {
        // 如果 worktree 元数据已损坏，后续统一删除目录并 prune
        await fs.rm(entry.path, { recursive: true, force: true });
      });
    } else {
      await fs.rm(entry.path, { recursive: true, force: true });
    }
  }

  await execGit(mainRepoPath, ['worktree', 'prune']);
  await fs.rm(worktreesDir, { recursive: true, force: true });

  const ref = await resolveDefaultPrototypeRef(mainRepoPath, baseRef);
  await execGit(mainRepoPath, ['worktree', 'add', '--detach', worktreesDir, ref]);

  return {
    removedCount: inspection.entries.length,
    worktreesDir,
    ref,
    status: await getRepoStatus(worktreesDir),
  };
}
