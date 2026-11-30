import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const execFileAsync = promisify(execFile);

const CLIENT_DEFS = [
  { id: 'cursor', label: 'Cursor', appNames: ['Cursor'] },
  { id: 'vscode', label: 'VS Code', appNames: ['Visual Studio Code'] },
  { id: 'antigravity', label: 'Antigravity', appNames: ['Antigravity'] },
  { id: 'sourcetree', label: 'SourceTree', appNames: ['Sourcetree', 'SourceTree'] },
  { id: 'iterm', label: 'iTerm', appNames: ['iTerm', 'iTerm2'] },
  { id: 'terminal', label: '终端', appNames: ['Terminal'], alwaysAvailable: true },
  { id: 'finder', label: 'Finder', appNames: ['Finder'], alwaysAvailable: true },
];

async function findInstalledAppName(appNames) {
  const dirs = ['/Applications', path.join(os.homedir(), 'Applications'), '/System/Applications', '/System/Applications/Utilities'];
  for (const name of appNames) {
    for (const dir of dirs) {
      try {
        await fs.access(path.join(dir, `${name}.app`));
        return name;
      } catch {
        // continue
      }
    }
  }
  return null;
}

export async function detectAvailableClients() {
  const results = [];
  for (const def of CLIENT_DEFS) {
    const resolvedApp = await findInstalledAppName(def.appNames);
    if (resolvedApp || def.alwaysAvailable) {
      results.push({
        id: def.id,
        label: def.label,
        appName: resolvedApp || def.appNames[0],
        available: true,
      });
    }
  }
  return results;
}

export async function openInClient(clientId, targetPath) {
  if (!targetPath) {
    throw new Error('目标目录不能为空');
  }
  await fs.access(targetPath);

  if (clientId === 'finder') {
    await execFileAsync('open', [targetPath]);
    return { opened: true, clientId, targetPath };
  }

  const def = CLIENT_DEFS.find((c) => c.id === clientId);
  if (!def) {
    throw new Error(`不支持的客户端类型: ${clientId}`);
  }
  const appName = (await findInstalledAppName(def.appNames)) || def.appNames[0];
  await execFileAsync('open', ['-a', appName, targetPath]);
  return { opened: true, clientId, appName, targetPath };
}

export async function openExternalUrl(url) {
  if (!/^https?:\/\//i.test(String(url || ''))) {
    throw new Error('仅允许打开 http/https 链接');
  }
  await execFileAsync('open', [url]);
  return { opened: true, url };
}
