import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigStore } from './configStore.mjs';
import { scanWorkspaceProjects } from './repoScanner.mjs';
import {
  GitActionError,
  checkoutBranch,
  commitAndPush,
  createBranch,
  createBranchFromLatestBase,
  fetchRepo,
  getCommitDetail,
  getCommitLog,
  getDiff,
  getRepoStatus,
  initPrototypeWorktree,
  inspectLegacyWorktrees,
  listBranches,
  migrateLegacyWorktrees,
  pullRepo,
  pushRepo,
  searchRepoBranches,
} from './gitService.mjs';
import { buildBranchCandidates, extractJiraKey } from './branchNaming.mjs';
import { detectAvailableClients, openExternalUrl, openInClient } from './clientLauncher.mjs';
import { DevServerManager, detectPackageScript } from './devServerManager.mjs';
import { fetchJiraAttachment, fetchJiraIssue, testJiraConnection } from './jiraService.mjs';
import { openLocalDingTalk, sendDingTalkWebhook } from './dingtalkService.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function sanitizeConfigForClient(cfg) {
  const jira = cfg.integrations?.jira || {};
  const dingtalk = cfg.integrations?.dingtalk || {};
  return {
    ...cfg,
    integrations: {
      jira: {
        baseUrl: jira.baseUrl || '',
        email: jira.email || '',
        hasToken: Boolean(jira.apiToken),
      },
      dingtalk: {
        webhooks: (dingtalk.webhooks || []).map((w) => ({
          id: w.id,
          name: w.name,
          url: w.url,
          hasSecret: Boolean(w.secret),
        })),
        contacts: dingtalk.contacts || [],
      },
    },
  };
}

export function createAppServer({
  configStore = new ConfigStore(),
  devServerManager = new DevServerManager(),
  webDir = path.resolve(__dirname, '../web/dist'),
} = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = urlObj.pathname;

      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, pid: process.pid });
      }

      if (pathname === '/api/workspace' && req.method === 'GET') {
        const includeHidden = urlObj.searchParams.get('includeHidden') === '1';
        const config = await configStore.load();
        const [projects, clients] = await Promise.all([
          scanWorkspaceProjects(config, { includeHidden }),
          detectAvailableClients(),
        ]);
        const devServers = devServerManager.getAllStates();
        return sendJson(res, 200, {
          ok: true,
          config: sanitizeConfigForClient(config),
          clients,
          projects,
          devServers,
        });
      }

      if (pathname === '/api/config/integrations' && req.method === 'POST') {
        const body = await readJsonBody(req);
        // 保留已有 webhook secret（若前端未重新输入）
        if (Array.isArray(body.dingtalk?.webhooks)) {
          const prevCfg = await configStore.load();
          const prevMap = new Map((prevCfg.integrations?.dingtalk?.webhooks || []).map((w) => [w.id, w]));
          body.dingtalk.webhooks = body.dingtalk.webhooks.map((w) => ({
            ...w,
            secret: w.secret ? w.secret : (prevMap.get(w.id)?.secret || ''),
          }));
        }
        const config = await configStore.updateIntegrations(body);
        return sendJson(res, 200, { ok: true, config: sanitizeConfigForClient(config) });
      }

      if (pathname === '/api/jira/test' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const cfg = await configStore.load();
        const jiraCfg = {
          baseUrl: body.baseUrl || cfg.integrations?.jira?.baseUrl,
          email: body.email || cfg.integrations?.jira?.email,
          apiToken: body.apiToken || cfg.integrations?.jira?.apiToken,
        };
        const user = await testJiraConnection(jiraCfg);
        return sendJson(res, 200, { ok: true, user });
      }

      if (pathname === '/api/jira/issue' && req.method === 'GET') {
        const key = urlObj.searchParams.get('key') || '';
        const cfg = await configStore.load();
        const issue = await fetchJiraIssue(cfg.integrations?.jira, key);
        return sendJson(res, 200, { ok: true, issue });
      }

      if (pathname === '/api/jira/attachment' && req.method === 'GET') {
        const id = urlObj.searchParams.get('id') || '';
        const cfg = await configStore.load();
        const { contentType, buffer } = await fetchJiraAttachment(cfg.integrations?.jira, id);
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=300',
        });
        res.end(buffer);
        return;
      }

      if (pathname === '/api/dingtalk/send' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const cfg = await configStore.load();
        const webhook = (cfg.integrations?.dingtalk?.webhooks || []).find((w) => w.id === body.webhookId);
        const url = webhook?.url || body.url;
        const secret = webhook?.secret || body.secret || '';
        if (!url) {
          return sendJson(res, 400, { ok: false, error: '请先选择或配置钉钉群 Webhook' });
        }
        const result = await sendDingTalkWebhook({
          url,
          secret,
          msgtype: body.msgtype || 'markdown',
          title: body.title || 'GitBox 协作通知',
          text: body.text || '',
          atMobiles: body.atMobiles || [],
          isAtAll: Boolean(body.isAtAll),
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/dingtalk/open-app' && req.method === 'POST') {
        const body = await readJsonBody(req).catch(() => ({}));
        const result = await openLocalDingTalk(body.text || '');
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/config/settings' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await configStore.updateSettings(body);
        return sendJson(res, 200, { ok: true, config });
      }

      if (pathname === '/api/config/project' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (!body.projectKey) {
          return sendJson(res, 400, { ok: false, error: '缺少 projectKey' });
        }
        const config = await configStore.updateProject(body.projectKey, body.patch || {});
        return sendJson(res, 200, { ok: true, config });
      }

      if (pathname === '/api/config/categories-batch' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = await configStore.batchUpdateCategories({
          groups: body.groups,
          projects: body.projects,
        });
        return sendJson(res, 200, { ok: true, config });
      }

      if (pathname === '/api/git/status' && req.method === 'GET') {
        const repoPath = urlObj.searchParams.get('repoPath');
        if (!repoPath) return sendJson(res, 400, { ok: false, error: '缺少 repoPath' });
        const status = await getRepoStatus(repoPath);
        return sendJson(res, 200, { ok: true, status });
      }

      if (pathname === '/api/git/branches' && req.method === 'GET') {
        const repoPath = urlObj.searchParams.get('repoPath');
        const isPrototype = urlObj.searchParams.get('isPrototype') === '1';
        if (!repoPath) return sendJson(res, 400, { ok: false, error: '缺少 repoPath' });
        const branches = await listBranches(repoPath, { isPrototype });
        return sendJson(res, 200, { ok: true, branches });
      }

      if (pathname === '/api/git/search-branches' && req.method === 'GET') {
        const rawQuery = (urlObj.searchParams.get('q') || '').trim();
        const includeOther = urlObj.searchParams.get('includeOther') === '1';
        if (!rawQuery) {
          return sendJson(res, 200, { ok: true, query: '', jiraKey: '', matches: [] });
        }
        const jiraKey = extractJiraKey(rawQuery);
        const searchToken = jiraKey || rawQuery;
        const config = await configStore.load();
        const projects = await scanWorkspaceProjects(config, { includeHidden: false });
        const targets = includeOther
          ? projects
          : projects.filter((p) => (p.group || '其他') !== '其他');

        const found = await Promise.all(
          targets.map(async (p) => {
            const branches = await searchRepoBranches(p.mainRepo.path, searchToken);
            if (branches.length === 0) return null;
            return {
              project: p,
              branches,
            };
          })
        );

        const matches = found.filter(Boolean);
        return sendJson(res, 200, {
          ok: true,
          query: rawQuery,
          jiraKey,
          searchToken,
          matches,
        });
      }

      if (pathname === '/api/git/checkout' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await checkoutBranch(body.repoPath, {
          branch: body.branch,
          isRemote: Boolean(body.isRemote),
          dirtyAction: body.dirtyAction || null,
          isPrototype: Boolean(body.isPrototype),
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/git/create-branch' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const status = await createBranch(body.repoPath, { name: body.name, base: body.base });
        return sendJson(res, 200, { ok: true, status });
      }

      if (pathname === '/api/git/suggest-branches' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const suggestion = buildBranchCandidates({
          type: body.type,
          jiraInput: body.jiraInput,
          sprintInput: body.sprintInput,
          author: body.author,
          slugInput: body.slugInput,
        });
        return sendJson(res, 200, { ok: true, ...suggestion });
      }

      if (pathname === '/api/git/batch-create-branch' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const repoPaths = Array.isArray(body.repoPaths) ? body.repoPaths.filter(Boolean) : [];
        if (repoPaths.length === 0) {
          return sendJson(res, 400, { ok: false, error: '请至少选择一个目标仓库' });
        }
        if (body.authorAbbr) {
          await configStore.updateSettings({ authorAbbr: body.authorAbbr });
        }
        const results = await Promise.all(
          repoPaths.map(async (repoPath) => {
            try {
              const resItem = await createBranchFromLatestBase(repoPath, {
                name: body.branchName,
                base: body.base || '',
                dirtyAction: body.dirtyAction || null,
                skipFetch: Boolean(body.skipFetch),
              });
              return { repoPath, ok: true, ...resItem };
            } catch (err) {
              return {
                repoPath,
                ok: false,
                code: err.code || 'CREATE_FAILED',
                error: err.message,
              };
            }
          })
        );
        return sendJson(res, 200, { ok: true, results });
      }

      if (pathname === '/api/git/fetch' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const status = await fetchRepo(body.repoPath);
        return sendJson(res, 200, { ok: true, status });
      }

      if (pathname === '/api/git/fetch-all' && req.method === 'POST') {
        const body = await readJsonBody(req).catch(() => ({}));
        const config = await configStore.load();
        const projects = await scanWorkspaceProjects(config, { includeHidden: false });
        const targetPaths = Array.isArray(body.repoPaths) && body.repoPaths.length > 0
          ? new Set(body.repoPaths)
          : null;
        const targets = targetPaths
          ? projects.filter((p) => targetPaths.has(p.mainRepo.path))
          : projects;
        const results = await Promise.all(
          targets.map(async (p) => {
            try {
              await fetchRepo(p.mainRepo.path);
              return { key: p.key, ok: true };
            } catch (err) {
              return { key: p.key, ok: false, error: err.message };
            }
          })
        );
        return sendJson(res, 200, { ok: true, results });
      }

      if (pathname === '/api/git/pull' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await pullRepo(body.repoPath);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/git/push' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await pushRepo(body.repoPath);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/git/log' && req.method === 'GET') {
        const repoPath = urlObj.searchParams.get('repoPath');
        const limit = Number(urlObj.searchParams.get('limit') || 15);
        if (!repoPath) return sendJson(res, 400, { ok: false, error: '缺少 repoPath' });
        const commits = await getCommitLog(repoPath, limit);
        return sendJson(res, 200, { ok: true, commits });
      }

      if (pathname === '/api/git/commit-detail' && req.method === 'GET') {
        const repoPath = urlObj.searchParams.get('repoPath');
        const hash = urlObj.searchParams.get('hash');
        if (!repoPath || !hash) return sendJson(res, 400, { ok: false, error: '缺少参数' });
        const detail = await getCommitDetail(repoPath, hash);
        return sendJson(res, 200, { ok: true, detail });
      }

      if (pathname === '/api/git/diff' && req.method === 'GET') {
        const repoPath = urlObj.searchParams.get('repoPath');
        const filePath = urlObj.searchParams.get('filePath') || '';
        if (!repoPath) return sendJson(res, 400, { ok: false, error: '缺少 repoPath' });
        const diff = await getDiff(repoPath, filePath);
        return sendJson(res, 200, { ok: true, diff });
      }

      if (pathname === '/api/git/commit' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await commitAndPush(body.repoPath, {
          message: body.message,
          files: body.files,
          push: Boolean(body.push),
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/worktree/inspect' && req.method === 'GET') {
        const mainRepoPath = urlObj.searchParams.get('mainRepoPath');
        const worktreesDir = urlObj.searchParams.get('worktreesDir');
        if (!mainRepoPath || !worktreesDir) {
          return sendJson(res, 400, { ok: false, error: '缺少 mainRepoPath 或 worktreesDir' });
        }
        const inspection = await inspectLegacyWorktrees(mainRepoPath, worktreesDir);
        return sendJson(res, 200, { ok: true, inspection });
      }

      if (pathname === '/api/worktree/init' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await initPrototypeWorktree(body.mainRepoPath, body.worktreesDir, {
          baseRef: body.baseRef || '',
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/worktree/migrate' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await migrateLegacyWorktrees(body.mainRepoPath, body.worktreesDir, {
          force: Boolean(body.force),
          baseRef: body.baseRef || '',
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/client/open' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await openInClient(body.clientId, body.targetPath);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/client/open-url' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = await openExternalUrl(body.url);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (pathname === '/api/dev/detect' && req.method === 'GET') {
        const repoPath = urlObj.searchParams.get('repoPath');
        const overrideScript = urlObj.searchParams.get('overrideScript') || '';
        if (!repoPath) return sendJson(res, 400, { ok: false, error: '缺少 repoPath' });
        const detected = await detectPackageScript(repoPath, overrideScript);
        return sendJson(res, 200, { ok: true, detected });
      }

      if (pathname === '/api/dev/start' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const state = await devServerManager.start(body.repoPath, body.overrideScript || '');
        return sendJson(res, 200, { ok: true, state });
      }

      if (pathname === '/api/dev/stop' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const state = await devServerManager.stop(body.repoPath);
        return sendJson(res, 200, { ok: true, state });
      }

      if (pathname === '/api/dev/logs' && req.method === 'GET') {
        const repoPath = urlObj.searchParams.get('repoPath');
        if (!repoPath) return sendJson(res, 400, { ok: false, error: '缺少 repoPath' });
        const data = devServerManager.getLogs(repoPath);
        return sendJson(res, 200, { ok: true, ...data });
      }

      if (pathname === '/api/shutdown' && req.method === 'POST') {
        sendJson(res, 200, { ok: true });
        await devServerManager.stopAll();
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 500);
        return;
      }

      // 静态前端资源托管
      const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const fullFile = path.resolve(webDir, safeRel);
      if (!fullFile.startsWith(path.resolve(webDir))) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      try {
        const content = await fs.readFile(fullFile);
        const ext = path.extname(fullFile);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        res.end(content);
      } catch {
        res.writeHead(404);
        res.end('Not Found');
      }
    } catch (err) {
      if (err instanceof GitActionError) {
        return sendJson(res, 409, {
          ok: false,
          code: err.code,
          error: err.message,
          details: err.details,
        });
      }
      return sendJson(res, 500, {
        ok: false,
        code: 'INTERNAL_ERROR',
        error: err?.message || '服务端发生未知错误',
      });
    }
  });

  return { server, devServerManager };
}

// 直接作为入口运行时启动服务
const isDirectEntry = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectEntry) {
  const port = Number(process.env.GIT_BOX_PORT || 18920);
  const webDir = process.env.GIT_BOX_WEB_DIR || path.resolve(__dirname, '../web/dist');
  const { server, devServerManager } = createAppServer({ webDir });

  const shutdown = async () => {
    await devServerManager.stopAll();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 500);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  server.listen(port, '127.0.0.1', () => {
    console.log(`[git-box] listening on http://127.0.0.1:${port}`);
  });
}
