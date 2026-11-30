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
  // 国内：后台 / 商家后台 / 官网 / 内嵌 / 小程序
  'pixcake-admin-web': { alias: '蛋糕老后台', group: '国内', subGroup: '后台' },
  'pixcake-admin-permission-web': { alias: '新权限后台', group: '国内', subGroup: '后台' },
  'pixcake-admin-resource-web': { alias: '资源平台', group: '国内', subGroup: '后台' },
  'pixcake-admin-subsystem-finance-web': { alias: '财务平台', group: '国内', subGroup: '后台' },
  'pixcake-admin-subsystem-crm-web': { alias: 'CRM 平台', group: '国内', subGroup: '后台' },
  'pixcake-admin-subsystem-activity-web': { alias: '活动平台', group: '国内', subGroup: '后台' },
  'pixcake-admin-subsystem-infra-web': { alias: '基础架构平台', group: '国内', subGroup: '后台' },
  'pixcake-guide-admin-web': { alias: '引导管理后台', group: '国内', subGroup: '后台' },
  'pixcake-notification-web': { alias: '消息通知平台', group: '国内', subGroup: '后台' },
  'pixcake-tag-admin-web': { alias: '标签管理后台', group: '国内', subGroup: '后台' },
  'pixcake-training-platform': { alias: '培训平台', group: '国内', subGroup: '后台' },
  'pixcake-external-admin': { alias: '外部商家后台', group: '国内', subGroup: '商家后台' },
  'business-admin': { alias: '商业商家后台', group: '国内', subGroup: '商家后台' },
  'pixcake-web-2.0': { alias: '像素蛋糕官网 2.0', group: '国内', subGroup: '官网' },
  'pixsoda-web': { alias: 'Pixsoda 官网', group: '国内', subGroup: '官网' },
  'pixsoda-framer': { alias: 'Pixsoda Framer', group: '国内', subGroup: '官网' },
  'pixcake-inline-web': { alias: '在线修图内嵌', group: '国内', subGroup: '内嵌' },
  'pixcake-miniprogram-wx': { alias: '像素蛋糕小程序', group: '国内', subGroup: '小程序' },
  'pixcheese-miniprogram': { alias: '像素芝士小程序', group: '国内', subGroup: '小程序' },

  // 海外：Evoto 官网 / Evoto Video / Instant / 后台 / 商家后台
  'evoto-web': { alias: 'Evoto 官网', group: '海外', subGroup: 'Evoto 官网' },
  'evoto-web-landings': { alias: 'Evoto 落地页', group: '海外', subGroup: 'Evoto 官网' },
  'evoto-video-web': { alias: 'Evoto Video', group: '海外', subGroup: 'Evoto Video' },
  'instant-web': { alias: 'Instant Web', group: '海外', subGroup: 'Instant' },
  'evoto-admin': { alias: 'Evoto 管理后台', group: '海外', subGroup: '后台' },
  'evoto-admin-h5': { alias: 'Evoto 后台 H5', group: '海外', subGroup: '后台' },
  'evoto-distributor-admin-web': { alias: 'Evoto 分销商后台', group: '海外', subGroup: '后台' },
  'evoto-information-admin-web': { alias: 'Evoto 资讯后台', group: '海外', subGroup: '后台' },
  'evoto-protocol-admin-web': { alias: 'Evoto 协议后台', group: '海外', subGroup: '后台' },
  'evoto-tag-admin-web': { alias: 'Evoto 标签后台', group: '海外', subGroup: '后台' },
  'evoto-business-admin': { alias: 'Evoto 商家后台', group: '海外', subGroup: '商家后台' },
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

export function inferDefaultSubGroup(repoName, group = '') {
  if (DEFAULT_PROJECT_PRESETS[repoName]?.subGroup) {
    return DEFAULT_PROJECT_PRESETS[repoName].subGroup;
  }
  const lower = repoName.toLowerCase();
  if (group === '国内') {
    if (lower.includes('miniprogram')) return '小程序';
    if (lower.includes('inline')) return '内嵌';
    if (lower.includes('business') || lower.includes('external')) return '商家后台';
    if (lower.includes('admin') || lower.includes('platform')) return '后台';
    if (lower.includes('web')) return '官网';
  }
  if (group === '海外') {
    if (lower.includes('video')) return 'Evoto Video';
    if (lower.includes('instant')) return 'Instant';
    if (lower.includes('business')) return '商家后台';
    if (lower.includes('admin')) return '后台';
    if (lower.includes('web')) return 'Evoto 官网';
  }
  return '';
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

        const resolvedGroup = meta.group || inferDefaultGroup(item.name, meta.alias || '');
        return {
          key: item.name,
          name: item.name,
          alias: meta.alias || inferDefaultAlias(item.name),
          group: resolvedGroup,
          subGroup: meta.subGroup !== undefined ? meta.subGroup : inferDefaultSubGroup(item.name, resolvedGroup),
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
