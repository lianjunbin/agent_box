import fs from 'node:fs/promises';
import path from 'node:path';
import { getRepoStatus, pathExists } from './gitService.mjs';

async function detectWorktreeMode(worktreesDir) {
  if (!(await pathExists(worktreesDir))) {
    return { mode: 'missing', legacyCount: 0 };
  }

  // 图 2：目录根下直接有 .git 文件或目录，即为单一固定工作区
  if (await pathExists(path.join(worktreesDir, '.git'))) {
    return { mode: 'single_worktree', legacyCount: 0 };
  }

  // 图 1：检查是否包含含 .git 的子目录或普通子目录
  const dirents = await fs.readdir(worktreesDir, { withFileTypes: true }).catch(() => []);
  const subDirs = dirents.filter((d) => d.isDirectory() && !d.name.startsWith('.'));
  let gitSubCount = 0;
  for (const d of subDirs) {
    if (await pathExists(path.join(worktreesDir, d.name, '.git'))) {
      gitSubCount += 1;
    }
  }

  if (gitSubCount > 0 || subDirs.length > 0) {
    return {
      mode: 'legacy_multi',
      legacyCount: subDirs.length,
      legacyNames: subDirs.map((d) => d.name).slice(0, 5),
    };
  }

  // 空目录（既无 .git 也无子目录，如 pixcake-admin-permission-web-worktrees）
  return { mode: 'empty_dir', legacyCount: 0, legacyNames: [] };
}

export function inferDefaultGroup(repoName, alias = '') {
  const text = `${repoName} ${alias}`.toLowerCase();
  if (/(^|[-_])(evoto|ep)([-_]|$)|evoto/.test(text)) return '海外';
  if (/(^|[-_])(pixcake|pix)([-_]|$)|pixcake|pixcheese|pixsoda|蛋糕/.test(text)) return '国内';
  if (text.includes('sdk') || text.includes('component')) return '公共组件与SDK';
  return '其他';
}

export async function scanWorkspaceProjects(config, { includeHidden = false } = {}) {
  const results = [];
  const seenPaths = new Set();

  for (const rootDir of config.scanDirs) {
    if (!(await pathExists(rootDir))) continue;
    const dirents = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);

    const mainCandidates = [];
    for (const d of dirents) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue;
      if (d.name.endsWith('-worktrees')) continue;
      const fullPath = path.join(rootDir, d.name);
      if (seenPaths.has(fullPath)) continue;
      if (await pathExists(path.join(fullPath, '.git'))) {
        seenPaths.add(fullPath);
        mainCandidates.push({ name: d.name, path: fullPath, rootDir });
      }
    }

    const scanned = await Promise.all(
      mainCandidates.map(async (item) => {
        const meta = config.projects?.[item.name] || {};
        if (!includeHidden && meta.hidden) {
          return null;
        }

        const worktreesDir = path.join(item.rootDir, `${item.name}-worktrees`);
        const [mainStatus, wtDetect] = await Promise.all([
          getRepoStatus(item.path).catch((err) => ({
            branch: '读取失败',
            rawBranch: '',
            detached: false,
            shortHash: '',
            upstream: '',
            ahead: 0,
            behind: 0,
            dirtyCount: 0,
            files: [],
            error: err.message,
          })),
          detectWorktreeMode(worktreesDir),
        ]);

        let prototypeStatus = null;
        if (wtDetect.mode === 'single_worktree') {
          prototypeStatus = await getRepoStatus(worktreesDir).catch((err) => ({
            branch: '读取失败',
            rawBranch: '',
            detached: false,
            shortHash: '',
            upstream: '',
            ahead: 0,
            behind: 0,
            dirtyCount: 0,
            files: [],
            error: err.message,
          }));
        }

        return {
          key: item.name,
          name: item.name,
          alias: meta.alias || '',
          group: meta.group || inferDefaultGroup(item.name, meta.alias || ''),
          hidden: Boolean(meta.hidden),
          devScript: meta.devScript || '',
          mainRepo: {
            path: item.path,
            status: mainStatus,
          },
          prototypeWorktree: {
            path: worktreesDir,
            mode: wtDetect.mode,
            legacyCount: wtDetect.legacyCount,
            legacyNames: wtDetect.legacyNames || [],
            status: prototypeStatus,
          },
        };
      })
    );

    for (const p of scanned) {
      if (p) results.push(p);
    }
  }

  results.sort((a, b) => {
    // 优先展示有别名或有副工作区的项目
    const scoreA = (a.alias ? 2 : 0) + (a.prototypeWorktree.mode !== 'missing' ? 1 : 0);
    const scoreB = (b.alias ? 2 : 0) + (b.prototypeWorktree.mode !== 'missing' ? 1 : 0);
    if (scoreA !== scoreB) return scoreB - scoreA;
    return a.name.localeCompare(b.name);
  });

  return results;
}
