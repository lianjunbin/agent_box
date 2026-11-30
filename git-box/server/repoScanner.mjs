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

const DEFAULT_PROJECT_PRESETS = {
  // 国内（像素蛋糕 / Pixcake / 商业后台等）
  'pixcake-admin-web': { alias: '蛋糕老后台', group: '国内' },
  'pixcake-admin-permission-web': { alias: '新权限后台', group: '国内' },
  'pixcake-admin-resource-web': { alias: '资源平台', group: '国内' },
  'pixcake-admin-subsystem-finance-web': { alias: '财务平台', group: '国内' },
  'pixcake-admin-subsystem-crm-web': { alias: 'CRM 平台', group: '国内' },
  'pixcake-admin-subsystem-activity-web': { alias: '活动平台', group: '国内' },
  'pixcake-admin-subsystem-infra-web': { alias: '基础架构平台', group: '国内' },
  'pixcake-external-admin': { alias: '商家/外部后台', group: '国内' },
  'pixcake-guide-admin-web': { alias: '引导管理后台', group: '国内' },
  'pixcake-notification-web': { alias: '消息通知平台', group: '国内' },
  'pixcake-tag-admin-web': { alias: '标签管理后台', group: '国内' },
  'pixcake-training-platform': { alias: '培训平台', group: '国内' },
  'pixcake-inline-web': { alias: '在线修图 Web', group: '国内' },
  'pixcake-web-2.0': { alias: '像素蛋糕官网 2.0', group: '国内' },
  'pixcake-miniprogram-wx': { alias: '像素蛋糕小程序', group: '国内' },
  'pixcheese-miniprogram': { alias: '像素芝士小程序', group: '国内' },
  'pixsoda-web': { alias: 'Pixsoda Web', group: '国内' },
  'pixsoda-framer': { alias: 'Pixsoda Framer', group: '国内' },
  'business-admin': { alias: '商业后台', group: '国内' },

  // 海外（Evoto / Instant / Video 等）
  'evoto-admin': { alias: 'Evoto 管理后台', group: '海外' },
  'evoto-admin-h5': { alias: 'Evoto 后台 H5', group: '海外' },
  'evoto-business-admin': { alias: 'Evoto 商家后台', group: '海外' },
  'evoto-distributor-admin-web': { alias: 'Evoto 分销商后台', group: '海外' },
  'evoto-information-admin-web': { alias: 'Evoto 资讯后台', group: '海外' },
  'evoto-protocol-admin-web': { alias: 'Evoto 协议后台', group: '海外' },
  'evoto-tag-admin-web': { alias: 'Evoto 标签后台', group: '海外' },
  'evoto-video-web': { alias: 'Evoto Video', group: '海外' },
  'evoto-web': { alias: 'Evoto 官网', group: '海外' },
  'evoto-web-landings': { alias: 'Evoto 落地页', group: '海外' },
  'instant-web': { alias: 'Instant Web', group: '海外' },
};

export function inferDefaultGroup(repoName, alias = '') {
  if (DEFAULT_PROJECT_PRESETS[repoName]) {
    return DEFAULT_PROJECT_PRESETS[repoName].group;
  }
  const text = `${repoName} ${alias}`.toLowerCase();
  if (/(^|[-_])(evoto|ep|instant)([-_]|$)|evoto|instant/.test(text)) return '海外';
  if (/(^|[-_])(pixcake|pix)([-_]|$)|pixcake|pixcheese|pixsoda|蛋糕/.test(text)) return '国内';
  if (text.includes('sdk') || text.includes('component')) return '公共组件与SDK';
  return '其他';
}

export function inferDefaultAlias(repoName) {
  return DEFAULT_PROJECT_PRESETS[repoName]?.alias || '';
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
          alias: meta.alias || inferDefaultAlias(item.name),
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
