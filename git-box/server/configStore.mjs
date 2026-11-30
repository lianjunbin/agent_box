import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export function getDefaultConfigPath() {
  return path.join(os.homedir(), 'Library', 'Application Support', 'git-box', 'config.json');
}

export function createDefaultConfig() {
  return {
    version: 1,
    authorAbbr: 'ljb',
    scanDirs: [path.join(os.homedir(), 'Documents')],
    groups: ['国内', '海外', '公共组件与SDK', '其他'],
    projects: {},
  };
}

export class ConfigStore {
  constructor(configPath = getDefaultConfigPath()) {
    this.configPath = configPath;
  }

  async load() {
    const defaults = createDefaultConfig();
    try {
      const raw = await fs.readFile(this.configPath, 'utf8');
      const parsed = JSON.parse(raw);

      // 平滑迁移早期遗留的 Pixcake / Evoto 顶层分组到 国内 / 海外
      const legacyGroupMap = { Pixcake: '国内', Evoto: '海外' };
      const rawGroups = Array.isArray(parsed.groups) && parsed.groups.length > 0
        ? parsed.groups
        : defaults.groups;
      const migratedGroups = Array.from(
        new Set(
          rawGroups
            .map((g) => legacyGroupMap[g] || g)
            .filter(Boolean)
        )
      );
      for (const req of ['国内', '海外', '公共组件与SDK', '其他']) {
        if (!migratedGroups.includes(req)) {
          const idx = migratedGroups.indexOf('其他');
          if (idx >= 0 && req !== '其他') migratedGroups.splice(idx, 0, req);
          else migratedGroups.push(req);
        }
      }

      const rawProjects = parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {};
      const migratedProjects = {};
      for (const [k, v] of Object.entries(rawProjects)) {
        if (v && typeof v === 'object') {
          migratedProjects[k] = {
            ...v,
            group: v.group ? (legacyGroupMap[v.group] || v.group) : v.group,
          };
        }
      }

      return {
        ...defaults,
        ...parsed,
        scanDirs: Array.isArray(parsed.scanDirs) && parsed.scanDirs.length > 0
          ? parsed.scanDirs
          : defaults.scanDirs,
        groups: migratedGroups,
        projects: migratedProjects,
      };
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return defaults;
      }
      throw err;
    }
  }

  async save(config) {
    await fs.mkdir(path.dirname(this.configPath), { recursive: true });
    const tmpPath = `${this.configPath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(config, null, 2), 'utf8');
    await fs.rename(tmpPath, this.configPath);
    return config;
  }

  async updateProject(projectKey, patch) {
    const cfg = await this.load();
    const prev = cfg.projects[projectKey] || {};
    const next = { ...prev, ...patch };
    cfg.projects[projectKey] = next;
    if (patch.group && !cfg.groups.includes(patch.group)) {
      cfg.groups.push(patch.group);
    }
    await this.save(cfg);
    return cfg;
  }

  async batchUpdateCategories({ groups, projects }) {
    const cfg = await this.load();
    if (Array.isArray(groups) && groups.length > 0) {
      const cleaned = Array.from(new Set(groups.map((g) => String(g).trim()).filter(Boolean)));
      if (!cleaned.includes('其他')) cleaned.push('其他');
      cfg.groups = cleaned;
    }
    if (projects && typeof projects === 'object') {
      for (const [key, patch] of Object.entries(projects)) {
        cfg.projects[key] = { ...(cfg.projects[key] || {}), ...patch };
      }
    }
    await this.save(cfg);
    return cfg;
  }

  async updateSettings(patch) {
    const cfg = await this.load();
    if (Array.isArray(patch.scanDirs)) {
      cfg.scanDirs = patch.scanDirs
        .map((d) => String(d).trim().replace(/^~(?=$|\/)/, os.homedir()))
        .filter(Boolean);
    }
    if (Array.isArray(patch.groups)) {
      cfg.groups = Array.from(new Set(patch.groups.map((g) => String(g).trim()).filter(Boolean)));
    }
    if (typeof patch.authorAbbr === 'string' && patch.authorAbbr.trim()) {
      cfg.authorAbbr = patch.authorAbbr.trim();
    }
    await this.save(cfg);
    return cfg;
  }
}
