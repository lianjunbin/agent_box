import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

const UNIT_TEST_RUNNER_RE = /^\s*(jest|vitest|mocha|ava|tap|karma|playwright|cypress|node\s+--test)\b/i;
const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const URL_PORT_RE = /(https?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{2,5})/i;

export function stripAnsi(text) {
  return String(text || '').replace(ANSI_RE, '');
}

export function extractLocalUrl(text) {
  const clean = stripAnsi(text);
  const match = clean.match(URL_PORT_RE);
  if (!match) return null;
  const protocol = match[1].toLowerCase();
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return {
    port,
    url: `${protocol}://localhost:${port}`,
  };
}

export function pickPreviewScript(scripts = {}, overrideScript = '') {
  if (!scripts || typeof scripts !== 'object') return null;

  const override = String(overrideScript || '').trim();
  if (override && typeof scripts[override] === 'string') {
    return { scriptName: override, command: scripts[override] };
  }

  // 优先匹配项目默认的 test 环境脚本（如 vite --mode test），排除明显是单测命令的脚本
  if (typeof scripts.test === 'string' && !UNIT_TEST_RUNNER_RE.test(scripts.test.trim())) {
    return { scriptName: 'test', command: scripts.test };
  }

  const fallbacks = ['dev:test', 'serve:test', 'start:test', 'dev', 'serve', 'start'];
  for (const name of fallbacks) {
    if (typeof scripts[name] === 'string' && scripts[name].trim()) {
      return { scriptName: name, command: scripts[name] };
    }
  }
  return null;
}

export async function detectPackageScript(repoPath, overrideScript = '') {
  const pkgPath = path.join(repoPath, 'package.json');
  let pkg;
  try {
    const raw = await fs.readFile(pkgPath, 'utf8');
    pkg = JSON.parse(raw);
  } catch {
    return { hasPackageJson: false, packageManager: null, scriptName: null, command: null, availableScripts: [] };
  }

  let packageManager = 'npm';
  const hasYarnLock = await fs.access(path.join(repoPath, 'yarn.lock')).then(() => true).catch(() => false);
  const hasPnpmLock = await fs.access(path.join(repoPath, 'pnpm-lock.yaml')).then(() => true).catch(() => false);
  if (hasYarnLock) packageManager = 'yarn';
  else if (hasPnpmLock) packageManager = 'pnpm';

  const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const picked = pickPreviewScript(scripts, overrideScript);

  return {
    hasPackageJson: true,
    packageManager,
    scriptName: picked?.scriptName || null,
    command: picked?.command || null,
    availableScripts: Object.keys(scripts),
  };
}

export class DevServerManager {
  constructor() {
    this.sessions = new Map();
  }

  getState(repoPath) {
    const entry = this.sessions.get(repoPath);
    if (!entry) {
      return {
        running: false,
        status: 'stopped',
        port: null,
        url: null,
        scriptName: null,
        packageManager: null,
        pid: null,
      };
    }
    return {
      running: entry.status === 'starting' || entry.status === 'running',
      status: entry.status,
      port: entry.port,
      url: entry.url,
      scriptName: entry.scriptName,
      packageManager: entry.packageManager,
      pid: entry.pid,
      exitCode: entry.exitCode,
      startedAt: entry.startedAt,
    };
  }

  getAllStates() {
    const result = {};
    for (const [repoPath] of this.sessions) {
      result[repoPath] = this.getState(repoPath);
    }
    return result;
  }

  getLogs(repoPath) {
    const entry = this.sessions.get(repoPath);
    if (!entry) return { logs: [], state: this.getState(repoPath) };
    return { logs: entry.logs.slice(-300), state: this.getState(repoPath) };
  }

  async start(repoPath, overrideScript = '') {
    const existing = this.sessions.get(repoPath);
    if (existing && (existing.status === 'starting' || existing.status === 'running')) {
      return this.getState(repoPath);
    }

    const detected = await detectPackageScript(repoPath, overrideScript);
    if (!detected.hasPackageJson || !detected.scriptName) {
      throw new Error('未在 package.json 中找到可用的 test/dev 启动脚本，可在项目设置中手动指定');
    }

    const pm = detected.packageManager;
    const args = pm === 'npm' ? ['run', detected.scriptName] : [detected.scriptName];

    const child = spawn(pm, args, {
      cwd: repoPath,
      detached: true,
      env: {
        ...process.env,
        FORCE_COLOR: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const entry = {
      child,
      pid: child.pid,
      packageManager: pm,
      scriptName: detected.scriptName,
      status: 'starting',
      port: null,
      url: null,
      exitCode: null,
      startedAt: Date.now(),
      logs: [`[git-box] 执行: ${pm} ${args.join(' ')} (cwd: ${repoPath})`],
    };
    this.sessions.set(repoPath, entry);

    const onChunk = (chunk) => {
      const text = stripAnsi(chunk.toString('utf8'));
      for (const line of text.split(/\r?\n/)) {
        if (!line) continue;
        entry.logs.push(line);
        if (entry.logs.length > 400) {
          entry.logs.splice(0, entry.logs.length - 300);
        }
        if (!entry.url) {
          const found = extractLocalUrl(line);
          if (found) {
            entry.port = found.port;
            entry.url = found.url;
            entry.status = 'running';
          }
        }
      }
    };

    child.stdout?.on('data', onChunk);
    child.stderr?.on('data', onChunk);

    child.on('error', (err) => {
      entry.logs.push(`[git-box] 启动失败: ${err.message}`);
      entry.status = 'error';
    });

    child.on('exit', (code, signal) => {
      entry.exitCode = code;
      entry.status = 'stopped';
      entry.logs.push(`[git-box] 进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`);
    });

    return this.getState(repoPath);
  }

  async stop(repoPath) {
    const entry = this.sessions.get(repoPath);
    if (!entry || !entry.child || entry.status === 'stopped') {
      return this.getState(repoPath);
    }

    const pid = entry.child.pid;
    entry.logs.push('[git-box] 正在停止预览服务...');
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        entry.child.kill('SIGTERM');
      } catch {
        // already exited
      }
    }

    setTimeout(() => {
      if (entry.status !== 'stopped') {
        try {
          process.kill(-pid, 'SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 1500);

    entry.status = 'stopped';
    return this.getState(repoPath);
  }

  async stopAll() {
    const tasks = [];
    for (const [repoPath] of this.sessions) {
      tasks.push(this.stop(repoPath));
    }
    await Promise.all(tasks);
  }
}
