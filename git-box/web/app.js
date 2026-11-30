const OTHER_GROUP = '其他';

const state = {
  config: { scanDirs: [], groups: [], projects: {} },
  clients: [],
  projects: [],
  devServers: {},
  activeFilter: 'work', // work | has-wt | legacy | running | other | group:<name>
  statusFilter: 'all', // all | dirty | behind | ahead | has-wt
  search: '',
  includeHidden: false,
  loading: false,
  logPollTimer: null,
};

function isOtherProject(p) {
  return (p.group || OTHER_GROUP) === OTHER_GROUP;
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({ ok: false, error: '返回解析失败' }));
  if (!res.ok || !data.ok) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.code = data.code;
    err.details = data.details;
    throw err;
  }
  return data;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(msg, type = 'info') {
  const stack = document.getElementById('toast-stack');
  const el = document.createElement('div');
  el.className = `toast ${type === 'ok' ? 'toast-ok' : type === 'error' ? 'toast-error' : ''}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 5000 : 3000);
}

function openModal({ title, bodyHtml, footerHtml = '' }) {
  stopLogPolling();
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-body').innerHTML = bodyHtml;
  document.getElementById('modal-footer').innerHTML = footerHtml;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  stopLogPolling();
  document.getElementById('modal-backdrop').classList.add('hidden');
}

function stopLogPolling() {
  if (state.logPollTimer) {
    clearInterval(state.logPollTimer);
    state.logPollTimer = null;
  }
}

async function loadWorkspace() {
  state.loading = true;
  try {
    const data = await api(`/api/workspace?includeHidden=${state.includeHidden ? '1' : '0'}`);
    state.config = data.config;
    state.clients = data.clients || [];
    state.projects = data.projects || [];
    state.devServers = data.devServers || {};
    renderAll();
  } catch (err) {
    toast(`加载失败：${err.message}`, 'error');
  } finally {
    state.loading = false;
  }
}

function getBaseScopedProjects() {
  return state.projects.filter((p) => {
    if (state.activeFilter === 'work') return !isOtherProject(p);
    if (state.activeFilter === 'other') return isOtherProject(p);
    if (state.activeFilter === 'has-wt') return p.prototypeWorktree.mode !== 'missing';
    if (state.activeFilter === 'legacy') return p.prototypeWorktree.mode === 'legacy_multi';
    if (state.activeFilter === 'running') {
      const mRun = state.devServers[p.mainRepo.path]?.running;
      const wRun = state.devServers[p.prototypeWorktree.path]?.running;
      return Boolean(mRun || wRun);
    }
    if (state.activeFilter.startsWith('group:')) {
      const grp = state.activeFilter.slice('group:'.length);
      return p.group === grp;
    }
    return true;
  });
}

function matchStatusFilter(p, filterKey) {
  if (filterKey === 'all') return true;
  const mst = p.mainRepo.status;
  const wst = p.prototypeWorktree.status;
  if (filterKey === 'dirty') {
    return (mst?.dirtyCount || 0) > 0 || (wst?.dirtyCount || 0) > 0;
  }
  if (filterKey === 'behind') {
    return (mst?.behind || 0) > 0 || (wst?.behind || 0) > 0;
  }
  if (filterKey === 'ahead') {
    return (mst?.ahead || 0) > 0 || (wst?.ahead || 0) > 0;
  }
  if (filterKey === 'has-wt') {
    return p.prototypeWorktree.mode !== 'missing';
  }
  return true;
}

function getFilteredProjects() {
  const kw = state.search.trim().toLowerCase();
  return getBaseScopedProjects().filter((p) => {
    if (!matchStatusFilter(p, state.statusFilter)) return false;
    if (!kw) return true;
    const haystack = [
      p.alias,
      p.name,
      p.group,
      p.mainRepo.status?.branch,
      p.prototypeWorktree.status?.branch,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(kw);
  });
}

function renderSidebar() {
  const workCount = state.projects.filter((p) => !isOtherProject(p)).length;
  const otherCount = state.projects.filter((p) => isOtherProject(p)).length;
  const hasWt = state.projects.filter((p) => p.prototypeWorktree.mode !== 'missing').length;
  const legacy = state.projects.filter((p) => p.prototypeWorktree.mode === 'legacy_multi').length;
  const running = Object.values(state.devServers).filter((s) => s.running).length;

  document.getElementById('count-work').textContent = workCount;
  document.getElementById('count-other').textContent = otherCount;
  document.getElementById('count-wt').textContent = hasWt;
  document.getElementById('count-legacy').textContent = legacy;
  document.getElementById('count-running').textContent = running;

  const groupNav = document.getElementById('group-nav-list');
  const groups = (state.config.groups || []).filter((g) => g !== OTHER_GROUP);
  groupNav.innerHTML = groups
    .map((g) => {
      const cnt = state.projects.filter((p) => p.group === g).length;
      const filterKey = `group:${g}`;
      return `
        <button class="nav-item ${state.activeFilter === filterKey ? 'active' : ''}" data-filter="${escapeHtml(filterKey)}">
          <span>${escapeHtml(g)}</span>
          <span class="badge">${cnt}</span>
        </button>
      `;
    })
    .join('');

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === state.activeFilter);
    btn.onclick = () => {
      state.activeFilter = btn.dataset.filter;
      state.statusFilter = 'all';
      renderAll();
    };
  });
}

function renderFilterBar() {
  const scoped = getBaseScopedProjects();
  const chips = [
    { id: 'all', label: '全部', count: scoped.length },
    { id: 'dirty', label: '有未提交改动', count: scoped.filter((p) => matchStatusFilter(p, 'dirty')).length },
    { id: 'behind', label: '落后远端 ↓', count: scoped.filter((p) => matchStatusFilter(p, 'behind')).length },
    { id: 'ahead', label: '待推送 ↑', count: scoped.filter((p) => matchStatusFilter(p, 'ahead')).length },
    { id: 'has-wt', label: '含原型工作区', count: scoped.filter((p) => matchStatusFilter(p, 'has-wt')).length },
  ];

  const hasExtraFilter = state.statusFilter !== 'all' || state.search.trim() !== '';
  const bar = document.getElementById('filter-bar');
  bar.innerHTML = `
    <span class="filter-label">快速过滤：</span>
    ${chips
      .map(
        (c) => `
      <button class="chip ${state.statusFilter === c.id ? 'active' : ''}" data-status-filter="${c.id}">
        <span>${c.label}</span>
        <span class="badge">${c.count}</span>
      </button>
    `
      )
      .join('')}
    ${hasExtraFilter ? `<button class="btn btn-xs btn-ghost" id="btn-clear-filters">清空筛选</button>` : ''}
  `;

  bar.querySelectorAll('[data-status-filter]').forEach((btn) => {
    btn.onclick = () => {
      state.statusFilter = btn.dataset.statusFilter;
      renderAll();
    };
  });
  const clearBtn = document.getElementById('btn-clear-filters');
  if (clearBtn) {
    clearBtn.onclick = () => {
      state.statusFilter = 'all';
      state.search = '';
      document.getElementById('search-input').value = '';
      renderAll();
    };
  }
}

function renderDevControls(repoPath, projectKey, devScript) {
  const srv = state.devServers[repoPath];
  if (srv && srv.running) {
    const portLabel = srv.port ? `:${srv.port}` : '启动中...';
    return `
      <span class="badge badge-ok">test ${escapeHtml(portLabel)}</span>
      ${srv.url ? `<button class="btn btn-xs btn-ok" data-action="open-url" data-url="${escapeHtml(srv.url)}">打开预览</button>` : ''}
      <button class="btn btn-xs" data-action="dev-logs" data-path="${escapeHtml(repoPath)}">日志</button>
      <button class="btn btn-xs btn-warn" data-action="dev-stop" data-path="${escapeHtml(repoPath)}">停止</button>
    `;
  }
  return `
    <button class="btn btn-xs" data-action="dev-start" data-path="${escapeHtml(repoPath)}" data-script="${escapeHtml(devScript || '')}">
      ▶ 启动 test
    </button>
  `;
}

function renderClientButtons(repoPath) {
  return `
    <div class="client-row">
      <span class="client-label">打开:</span>
      ${state.clients
        .map(
          (c) => `
        <button class="btn btn-xs btn-ghost" data-action="open-client" data-client="${escapeHtml(c.id)}" data-path="${escapeHtml(repoPath)}">
          ${escapeHtml(c.label)}
        </button>
      `
        )
        .join('')}
    </div>
  `;
}

function renderStatusBadges(st, repoPath) {
  if (!st) return '';
  const items = [];
  if (st.ahead > 0) items.push(`<span class="badge badge-group">↑${st.ahead}</span>`);
  if (st.behind > 0) items.push(`<span class="badge badge-warn">↓${st.behind}</span>`);
  if (st.dirtyCount > 0) {
    items.push(
      `<button class="btn btn-xs btn-warn" data-action="open-commit" data-path="${escapeHtml(repoPath)}">改动 ${st.dirtyCount}</button>`
    );
  } else {
    items.push(`<span class="badge badge-ok">干净</span>`);
  }
  return items.join('');
}

function renderPrototypePane(p) {
  const wt = p.prototypeWorktree;
  if (wt.mode === 'single_worktree') {
    const st = wt.status;
    return `
      <div class="pane">
        <div class="pane-head">
          <div class="pane-role role-proto">原型工作区 · 固定单目录</div>
          <span class="badge badge-proto">${escapeHtml(p.name)}-worktrees</span>
        </div>
        <div class="branch-row">
          <span class="branch-pill branch-pill-proto" data-action="copy-branch" data-branch="${escapeHtml(st?.branch || '')}" title="点击复制分支名">${escapeHtml(st?.branch || '未知')}</span>
          ${renderStatusBadges(st, wt.path)}
        </div>
        <div class="action-row">
          <button class="btn btn-sm btn-primary" data-action="open-branches" data-path="${escapeHtml(wt.path)}" data-proto="1" data-title="${escapeHtml(p.alias || p.name)} · 原型工作区">切换原型分支</button>
          <button class="btn btn-sm" data-action="pull" data-path="${escapeHtml(wt.path)}">Pull</button>
          ${renderDevControls(wt.path, p.key, p.devScript)}
        </div>
        ${renderClientButtons(wt.path)}
      </div>
    `;
  }

  if (wt.mode === 'legacy_multi') {
    const names = wt.legacyNames || [];
    return `
      <div class="pane">
        <div class="pane-head">
          <div class="pane-role role-proto">原型工作区 · 旧式多目录</div>
          <span class="badge badge-warn">待改造 (${wt.legacyCount} 个子目录)</span>
        </div>
        <div class="notice-box notice-warn">
          当前为旧式多子目录结构（非单分支工作区），改造后将固定为单一原型工作区：
          ${
            names.length > 0
              ? `<div class="legacy-tags">${names.map((n) => `<span class="legacy-tag">${escapeHtml(n)}</span>`).join('')}${wt.legacyCount > names.length ? `<span class="legacy-tag">+${wt.legacyCount - names.length}</span>` : ''}</div>`
              : ''
          }
        </div>
        <div class="action-row">
          <button class="btn btn-sm btn-warn" data-action="inspect-legacy" data-main="${escapeHtml(p.mainRepo.path)}" data-wt="${escapeHtml(wt.path)}" data-name="${escapeHtml(p.alias || p.name)}">
            体检并改造为单工作区
          </button>
          <button class="btn btn-sm" data-action="open-client" data-client="finder" data-path="${escapeHtml(wt.path)}">在 Finder 查看</button>
        </div>
      </div>
    `;
  }

  if (wt.mode === 'empty_dir') {
    return `
      <div class="pane">
        <div class="pane-head">
          <div class="pane-role role-proto">原型工作区 · 空目录</div>
          <span class="badge badge-warn">${escapeHtml(p.name)}-worktrees</span>
        </div>
        <div class="branch-row">
          <span class="branch-pill branch-pill-empty">未绑定分支（当前为空文件夹）</span>
        </div>
        <div class="action-row">
          <button class="btn btn-sm" data-action="init-wt" data-main="${escapeHtml(p.mainRepo.path)}" data-wt="${escapeHtml(wt.path)}" data-name="${escapeHtml(p.alias || p.name)}">
            初始化为固定原型工作区
          </button>
          <button class="btn btn-sm" data-action="open-client" data-client="finder" data-path="${escapeHtml(wt.path)}">在 Finder 查看</button>
        </div>
      </div>
    `;
  }

  return '';
}

function renderProjects() {
  const listEl = document.getElementById('project-list');
  const filtered = getFilteredProjects();
  const runningCount = Object.values(state.devServers).filter((s) => s.running).length;
  const legacyCount = state.projects.filter((p) => p.prototypeWorktree.mode === 'legacy_multi').length;

  document.getElementById('summary-bar').innerHTML = `
    <span>显示 <strong>${filtered.length}</strong> / ${state.projects.length} 个仓库</span>
    <span>扫描目录：<code>${escapeHtml((state.config.scanDirs || []).join(', '))}</code></span>
    ${legacyCount > 0 ? `<span style="color:var(--warn)">待改造旧目录：${legacyCount}</span>` : ''}
    ${runningCount > 0 ? `<span style="color:var(--ok)">运行中 test 服务：${runningCount}</span>` : ''}
  `;

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state">没有匹配的仓库。可以调整搜索关键词，或在左下角设置扫描目录。</div>`;
    return;
  }

  listEl.innerHTML = filtered
    .map((p) => {
      const mst = p.mainRepo.status;
      return `
        <article class="project-card ${p.hidden ? 'is-hidden-item' : ''}">
          <div class="card-header">
            <div class="card-title-group">
              <span class="card-alias">${escapeHtml(p.alias || p.name)}</span>
              ${p.alias ? `<span class="card-repo-name">${escapeHtml(p.name)}</span>` : ''}
              <span class="badge badge-group">${escapeHtml(p.group)}</span>
              ${p.hidden ? '<span class="badge">已隐藏</span>' : ''}
            </div>
            <div class="card-header-actions">
              <button class="btn btn-xs" data-action="fetch" data-path="${escapeHtml(p.mainRepo.path)}">Fetch</button>
              <button class="btn btn-xs" data-action="edit-project" data-key="${escapeHtml(p.key)}">${state.activeFilter === 'other' ? '移入业务分组' : '别名/分组'}</button>
              ${
                state.activeFilter === 'other' && !p.hidden
                  ? `<button class="btn btn-xs btn-ghost" data-action="quick-hide" data-key="${escapeHtml(p.key)}">隐藏</button>`
                  : ''
              }
            </div>
          </div>

          <div class="card-panes ${p.prototypeWorktree.mode === 'missing' ? 'single-pane' : ''}">
            <div class="pane">
              <div class="pane-head">
                <div class="pane-role role-main">主开发仓</div>
                <span class="card-repo-name">${escapeHtml(p.name)}</span>
              </div>
              <div class="branch-row">
                <span class="branch-pill" data-action="copy-branch" data-branch="${escapeHtml(mst?.branch || '')}" title="点击复制分支名">${escapeHtml(mst?.branch || '未知')}</span>
                ${renderStatusBadges(mst, p.mainRepo.path)}
              </div>
              <div class="action-row">
                <button class="btn btn-sm" data-action="open-branches" data-path="${escapeHtml(p.mainRepo.path)}" data-proto="0" data-title="${escapeHtml(p.alias || p.name)} · 主开发仓">切分支</button>
                <button class="btn btn-sm" data-action="pull" data-path="${escapeHtml(p.mainRepo.path)}">Pull</button>
                <button class="btn btn-sm" data-action="open-create-branch" data-path="${escapeHtml(p.mainRepo.path)}" data-base="${escapeHtml(mst?.rawBranch || '')}">新建分支</button>
                <button class="btn btn-sm" data-action="open-commit" data-path="${escapeHtml(p.mainRepo.path)}">提交/推送</button>
                ${renderDevControls(p.mainRepo.path, p.key, p.devScript)}
              </div>
              ${renderClientButtons(p.mainRepo.path)}
            </div>

            ${renderPrototypePane(p)}
          </div>
        </article>
      `;
    })
    .join('');
}

function renderAll() {
  renderSidebar();
  renderFilterBar();
  renderProjects();
}

/* ===== 交互弹窗逻辑 ===== */

async function showBranchesModal(repoPath, isPrototype, title) {
  openModal({
    title: `切换分支 · ${title}`,
    bodyHtml: `<div class="empty-state">正在读取本地与远端分支...</div>`,
  });

  try {
    const data = await api(`/api/git/branches?repoPath=${encodeURIComponent(repoPath)}&isPrototype=${isPrototype ? '1' : '0'}`);
    const branches = data.branches || [];
    const initialSearch = state.search.trim();

    const renderList = (kw) => {
      const q = kw.trim().toLowerCase();
      const matched = q
        ? branches.filter((b) => b.name.toLowerCase().includes(q) || b.subject.toLowerCase().includes(q))
        : branches;
      const listContainer = document.getElementById('branch-modal-list');
      if (!listContainer) return;
      if (matched.length === 0) {
        listContainer.innerHTML = `<div class="empty-state">未找到匹配分支（可先点击 Fetch 拉取远端最新分支）</div>`;
        return;
      }
      listContainer.innerHTML = matched
        .slice(0, 150)
        .map(
          (b) => `
          <div class="branch-item">
            <div class="branch-meta">
              <div class="branch-name-line">
                <span>${escapeHtml(b.name)}</span>
                ${b.isCurrent ? '<span class="badge badge-ok">当前</span>' : ''}
                ${b.isPrototypeBranch ? '<span class="badge badge-proto">原型</span>' : ''}
                ${b.isRemote ? '<span class="badge">远端</span>' : '<span class="badge badge-group">本地</span>'}
              </div>
              <div class="branch-subject">${escapeHtml(b.relativeDate)} · ${escapeHtml(b.subject)}</div>
            </div>
            <button class="btn btn-sm btn-primary" data-pick-branch="${escapeHtml(b.name)}" data-is-remote="${b.isRemote ? '1' : '0'}" ${b.isCurrent ? 'disabled' : ''}>
              切换
            </button>
          </div>
        `
        )
        .join('');

      listContainer.querySelectorAll('[data-pick-branch]').forEach((btn) => {
        btn.onclick = () =>
          executeCheckout(repoPath, {
            branch: btn.dataset.pickBranch,
            isRemote: btn.dataset.isRemote === '1',
            isPrototype,
          });
      });
    };

    openModal({
      title: `切换分支 · ${title}`,
      bodyHtml: `
        <div class="form-field">
          <input type="search" id="branch-search-input" value="${escapeHtml(initialSearch)}" placeholder="按分支名、prd/、Jira 编号（如 14305）实时筛选..." />
        </div>
        <div class="branch-list" id="branch-modal-list"></div>
      `,
      footerHtml: `<button class="btn" id="btn-modal-cancel">关闭</button>`,
    });

    document.getElementById('btn-modal-cancel').onclick = closeModal;
    const input = document.getElementById('branch-search-input');
    input.focus();
    input.oninput = () => renderList(input.value);
    renderList(initialSearch);
  } catch (err) {
    toast(`读取分支失败：${err.message}`, 'error');
    closeModal();
  }
}

async function executeCheckout(repoPath, { branch, isRemote, isPrototype, dirtyAction = null }) {
  try {
    const res = await api('/api/git/checkout', {
      method: 'POST',
      body: JSON.stringify({ repoPath, branch, isRemote, isPrototype, dirtyAction }),
    });
    closeModal();
    let msg = `已切换到 ${res.status.branch}`;
    if (res.stashMessage) msg += '（已自动暂存原改动到 Stash）';
    if (res.detachedFallback) msg += '（同名分支已被主仓占用，已以只读方式检出）';
    toast(msg, 'ok');
    await loadWorkspace();
  } catch (err) {
    if (err.code === 'DIRTY_WORKTREE') {
      const files = err.details?.files || [];
      openModal({
        title: '工作区有未提交改动 · 切分支护栏',
        bodyHtml: `
          <div class="notice-box notice-warn">
            切换到 <code>${escapeHtml(branch)}</code> 前，检测到当前目录有 <strong>${err.details?.dirtyCount || files.length}</strong> 个未提交文件。请选择处理方式：
          </div>
          <div class="file-list">
            ${files.map((f) => `<div class="file-row"><span>${escapeHtml(f.status)}</span><span>${escapeHtml(f.path)}</span></div>`).join('')}
          </div>
        `,
        footerHtml: `
          <button class="btn" id="btn-guard-cancel">取消</button>
          <button class="btn btn-danger" id="btn-guard-discard">丢弃本地改动并切换</button>
          <button class="btn btn-primary" id="btn-guard-stash">暂存 (Stash) 后切换</button>
        `,
      });
      document.getElementById('btn-guard-cancel').onclick = closeModal;
      document.getElementById('btn-guard-stash').onclick = () =>
        executeCheckout(repoPath, { branch, isRemote, isPrototype, dirtyAction: 'stash' });
      document.getElementById('btn-guard-discard').onclick = () =>
        executeCheckout(repoPath, { branch, isRemote, isPrototype, dirtyAction: 'discard' });
      return;
    }
    toast(`切换分支失败：${err.message}`, 'error');
  }
}

function showCreateBranchModal(repoPath, currentBase) {
  openModal({
    title: '新建并切换分支',
    bodyHtml: `
      <div class="form-field">
        <label>新分支名称</label>
        <input id="new-branch-name" placeholder="例如 feature/pix-14305-demo" />
      </div>
      <div class="form-field">
        <label>基于基线（留空则基于当前 HEAD）</label>
        <input id="new-branch-base" value="${escapeHtml(currentBase)}" placeholder="例如 master / origin/master" />
      </div>
    `,
    footerHtml: `
      <button class="btn" id="btn-cb-cancel">取消</button>
      <button class="btn btn-primary" id="btn-cb-confirm">创建并切换</button>
    `,
  });
  document.getElementById('btn-cb-cancel').onclick = closeModal;
  document.getElementById('btn-cb-confirm').onclick = async () => {
    const name = document.getElementById('new-branch-name').value.trim();
    const base = document.getElementById('new-branch-base').value.trim();
    try {
      await api('/api/git/create-branch', {
        method: 'POST',
        body: JSON.stringify({ repoPath, name, base }),
      });
      closeModal();
      toast(`已创建并切换到 ${name}`, 'ok');
      await loadWorkspace();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

async function showCommitModal(repoPath) {
  openModal({
    title: '变更文件与提交推送',
    bodyHtml: `<div class="empty-state">正在读取变更状态...</div>`,
  });

  try {
    const { status } = await api(`/api/git/status?repoPath=${encodeURIComponent(repoPath)}`);
    const files = status.files || [];
    openModal({
      title: `提交与推送 · ${status.branch}`,
      bodyHtml: `
        <div class="form-field">
          <label>未提交文件（${files.length} 个，点击文件名查看 Diff）</label>
          <div class="file-list" id="commit-file-list">
            ${
              files.length === 0
                ? '<div class="empty-state" style="padding:18px">当前工作区干净，无待提交改动。</div>'
                : files
                    .map(
                      (f) => `
                  <div class="file-row">
                    <span><strong>${escapeHtml(f.status)}</strong> ${escapeHtml(f.path)}</span>
                    <button class="btn btn-xs" data-diff-file="${escapeHtml(f.path)}">Diff</button>
                  </div>
                `
                    )
                    .join('')
            }
          </div>
        </div>
        <pre class="code-block hidden" id="commit-diff-preview"></pre>
        <div class="form-field">
          <label>Commit Message</label>
          <textarea id="commit-msg-input" placeholder="输入提交说明..."></textarea>
        </div>
      `,
      footerHtml: `
        <button class="btn" id="btn-cm-cancel">关闭</button>
        <button class="btn btn-secondary" id="btn-cm-only" ${files.length === 0 ? 'disabled' : ''}>仅提交 (Commit)</button>
        <button class="btn btn-primary" id="btn-cm-push" ${files.length === 0 ? 'disabled' : ''}>提交并推送 (Commit & Push)</button>
      `,
    });

    document.getElementById('btn-cm-cancel').onclick = closeModal;
    document.querySelectorAll('[data-diff-file]').forEach((btn) => {
      btn.onclick = async () => {
        const pre = document.getElementById('commit-diff-preview');
        pre.classList.remove('hidden');
        pre.textContent = '加载 Diff 中...';
        try {
          const d = await api(
            `/api/git/diff?repoPath=${encodeURIComponent(repoPath)}&filePath=${encodeURIComponent(btn.dataset.diffFile)}`
          );
          pre.textContent = d.diff || '(新文件或无文本差异)';
        } catch (e) {
          pre.textContent = `加载失败: ${e.message}`;
        }
      };
    });

    const doCommit = async (push) => {
      const message = document.getElementById('commit-msg-input').value.trim();
      try {
        await api('/api/git/commit', {
          method: 'POST',
          body: JSON.stringify({ repoPath, message, push }),
        });
        closeModal();
        toast(push ? '已提交并推送到远端' : '已提交到本地仓库', 'ok');
        await loadWorkspace();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    document.getElementById('btn-cm-only').onclick = () => doCommit(false);
    document.getElementById('btn-cm-push').onclick = () => doCommit(true);
  } catch (err) {
    toast(err.message, 'error');
    closeModal();
  }
}

async function showLegacyInspectModal(mainRepoPath, worktreesDir, name) {
  openModal({
    title: `旧式多目录 Worktree 体检 · ${name}`,
    bodyHtml: `<div class="empty-state">正在扫描旧子目录与未提交改动...</div>`,
  });

  try {
    const { inspection } = await api(
      `/api/worktree/inspect?mainRepoPath=${encodeURIComponent(mainRepoPath)}&worktreesDir=${encodeURIComponent(worktreesDir)}`
    );
    const entries = inspection.entries || [];
    const hasDirty = entries.some((e) => e.dirtyCount > 0);

    openModal({
      title: `改造为单一固定原型工作区 · ${name}`,
      bodyHtml: `
        <div class="notice-box ${hasDirty ? 'notice-warn' : 'notice-muted'}">
          ${
            hasDirty
              ? '以下旧子目录中存在未提交改动！清理改造会删除这些旧子目录，并在原路径新建唯一的固定原型工作区（绝不触碰主开发仓）。'
              : `共发现 ${entries.length} 个旧子目录，均无未提交改动。确认后将清理这些子目录并重建为单一固定原型工作区（绝不触碰主开发仓）。`
          }
        </div>
        <div class="file-list">
          ${
            entries.length === 0
              ? '<div class="empty-state" style="padding:14px">目录为空，可直接重建为固定单工作区。</div>'
              : entries
                  .map(
                    (e) => `
                <div class="file-row">
                  <span>${escapeHtml(e.name)} <small style="color:var(--text-muted)">(${escapeHtml(e.branch || '非Git目录')})</small></span>
                  ${e.dirtyCount > 0 ? `<span class="badge badge-danger">未提交改动 ${e.dirtyCount}</span>` : '<span class="badge badge-ok">干净</span>'}
                </div>
              `
                  )
                  .join('')
          }
        </div>
        ${
          hasDirty
            ? `<label class="toggle-row"><input type="checkbox" id="confirm-force-migrate" /> <span>我已确认上述旧子目录改动不需要保留，允许强制清理并改造</span></label>`
            : ''
        }
      `,
      footerHtml: `
        <button class="btn" id="btn-mig-cancel">取消</button>
        <button class="btn btn-danger" id="btn-mig-confirm" ${hasDirty ? 'disabled' : ''}>确认清理并改造为单工作区</button>
      `,
    });

    document.getElementById('btn-mig-cancel').onclick = closeModal;
    const confirmBtn = document.getElementById('btn-mig-confirm');
    const chk = document.getElementById('confirm-force-migrate');
    if (chk) {
      chk.onchange = () => {
        confirmBtn.disabled = !chk.checked;
      };
    }

    confirmBtn.onclick = async () => {
      confirmBtn.disabled = true;
      confirmBtn.textContent = '改造中...';
      try {
        await api('/api/worktree/migrate', {
          method: 'POST',
          body: JSON.stringify({ mainRepoPath, worktreesDir, force: hasDirty }),
        });
        closeModal();
        toast(`${name} 已成功改造为固定单目录原型工作区`, 'ok');
        await loadWorkspace();
      } catch (err) {
        toast(`改造失败：${err.message}`, 'error');
        confirmBtn.disabled = false;
        confirmBtn.textContent = '确认清理并改造为单工作区';
      }
    };
  } catch (err) {
    toast(err.message, 'error');
    closeModal();
  }
}

function showProjectEditModal(projectKey) {
  const project = state.projects.find((p) => p.key === projectKey);
  if (!project) return;
  const groups = state.config.groups || [];

  openModal({
    title: `项目配置 · ${project.name}`,
    bodyHtml: `
      <div class="form-field">
        <label>中文业务别名</label>
        <input id="proj-alias" value="${escapeHtml(project.alias)}" placeholder="例如：蛋糕老后台" />
      </div>
      <div class="form-field">
        <label>所属分组</label>
        <select id="proj-group">
          ${groups.map((g) => `<option value="${escapeHtml(g)}" ${g === project.group ? 'selected' : ''}>${escapeHtml(g)}</option>`).join('')}
        </select>
      </div>
      <div class="form-field">
        <label>自定义启动脚本（留空则默认优先识别 package.json 的 test）</label>
        <input id="proj-script" value="${escapeHtml(project.devScript)}" placeholder="例如：test / dev:test / dev" />
      </div>
      <label class="toggle-row">
        <input type="checkbox" id="proj-hidden" ${project.hidden ? 'checked' : ''} />
        <span>在默认列表中隐藏该项目</span>
      </label>
    `,
    footerHtml: `
      <button class="btn" id="btn-pe-cancel">取消</button>
      <button class="btn btn-primary" id="btn-pe-save">保存</button>
    `,
  });

  document.getElementById('btn-pe-cancel').onclick = closeModal;
  document.getElementById('btn-pe-save').onclick = async () => {
    try {
      await api('/api/config/project', {
        method: 'POST',
        body: JSON.stringify({
          projectKey,
          patch: {
            alias: document.getElementById('proj-alias').value.trim(),
            group: document.getElementById('proj-group').value,
            devScript: document.getElementById('proj-script').value.trim(),
            hidden: document.getElementById('proj-hidden').checked,
          },
        }),
      });
      closeModal();
      toast('项目配置已保存', 'ok');
      await loadWorkspace();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

function showSettingsModal() {
  openModal({
    title: '扫描目录与分组设置',
    bodyHtml: `
      <div class="form-field">
        <label>本地仓库扫描目录（每行一个路径）</label>
        <textarea id="set-scan-dirs">${escapeHtml((state.config.scanDirs || []).join('\n'))}</textarea>
      </div>
      <div class="form-field">
        <label>业务分组列表（每行一个分组名）</label>
        <textarea id="set-groups">${escapeHtml((state.config.groups || []).join('\n'))}</textarea>
      </div>
    `,
    footerHtml: `
      <button class="btn" id="btn-set-cancel">取消</button>
      <button class="btn btn-primary" id="btn-set-save">保存并重新扫描</button>
    `,
  });

  document.getElementById('btn-set-cancel').onclick = closeModal;
  document.getElementById('btn-set-save').onclick = async () => {
    const scanDirs = document.getElementById('set-scan-dirs').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const groups = document.getElementById('set-groups').value.split('\n').map((s) => s.trim()).filter(Boolean);
    try {
      await api('/api/config/settings', {
        method: 'POST',
        body: JSON.stringify({ scanDirs, groups }),
      });
      closeModal();
      toast('设置已保存', 'ok');
      await loadWorkspace();
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

async function showDevLogsModal(repoPath) {
  openModal({
    title: `test 预览服务日志 · ${repoPath.split('/').pop()}`,
    bodyHtml: `
      <div id="dev-log-status" class="branch-row"></div>
      <pre class="code-block" id="dev-log-pre">加载日志中...</pre>
    `,
    footerHtml: `
      <button class="btn btn-warn" id="btn-log-stop">停止服务</button>
      <button class="btn" id="btn-log-close">关闭</button>
    `,
  });

  const refreshLogs = async () => {
    try {
      const data = await api(`/api/dev/logs?repoPath=${encodeURIComponent(repoPath)}`);
      const pre = document.getElementById('dev-log-pre');
      const statusEl = document.getElementById('dev-log-status');
      if (!pre || !statusEl) return;
      const st = data.state;
      statusEl.innerHTML = `
        <span class="badge ${st.running ? 'badge-ok' : ''}">状态：${escapeHtml(st.status)}</span>
        ${st.url ? `<button class="btn btn-xs btn-ok" id="btn-log-open-url">打开 ${escapeHtml(st.url)}</button>` : ''}
      `;
      const openBtn = document.getElementById('btn-log-open-url');
      if (openBtn) {
        openBtn.onclick = () => api('/api/client/open-url', { method: 'POST', body: JSON.stringify({ url: st.url }) });
      }
      pre.textContent = (data.logs || []).join('\n') || '(暂无日志输出)';
      pre.scrollTop = pre.scrollHeight;
    } catch {
      // ignore transient errors
    }
  };

  document.getElementById('btn-log-close').onclick = closeModal;
  document.getElementById('btn-log-stop').onclick = async () => {
    await api('/api/dev/stop', { method: 'POST', body: JSON.stringify({ repoPath }) });
    toast('已停止预览服务', 'ok');
    await refreshLogs();
    await loadWorkspace();
  };

  await refreshLogs();
  state.logPollTimer = setInterval(refreshLogs, 1500);
}

/* ===== 事件绑定 ===== */

document.getElementById('modal-close').onclick = closeModal;
document.getElementById('modal-backdrop').onclick = (e) => {
  if (e.target.id === 'modal-backdrop') closeModal();
};

document.getElementById('search-input').oninput = (e) => {
  state.search = e.target.value;
  renderFilterBar();
  renderProjects();
};

document.getElementById('toggle-hidden').onchange = (e) => {
  state.includeHidden = e.target.checked;
  loadWorkspace();
};

document.getElementById('btn-open-settings').onclick = showSettingsModal;
document.getElementById('btn-refresh').onclick = () => {
  loadWorkspace();
  toast('已刷新仓库状态');
};

document.getElementById('btn-fetch-all').onclick = async () => {
  const btn = document.getElementById('btn-fetch-all');
  const targets = getFilteredProjects().map((p) => p.mainRepo.path);
  if (targets.length === 0) {
    toast('当前筛选结果没有可 Fetch 的仓库');
    return;
  }
  btn.disabled = true;
  btn.textContent = `Fetch 中 (${targets.length})...`;
  try {
    const res = await api('/api/git/fetch-all', {
      method: 'POST',
      body: JSON.stringify({ repoPaths: targets }),
    });
    const okCount = (res.results || []).filter((r) => r.ok).length;
    const failCount = (res.results || []).length - okCount;
    toast(`Fetch 完成：成功 ${okCount} 个${failCount ? `，失败 ${failCount} 个` : ''}`, failCount ? 'info' : 'ok');
    await loadWorkspace();
  } catch (err) {
    toast(`批量 Fetch 失败：${err.message}`, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = '全部 Fetch';
  }
};

document.getElementById('project-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  try {
    if (action === 'copy-branch') {
      const text = (btn.dataset.branch || '').replace(/\s*\(只读\)$/, '');
      if (text && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        toast(`已复制分支名：${text}`, 'ok');
      }
    } else if (action === 'open-branches') {
      showBranchesModal(btn.dataset.path, btn.dataset.proto === '1', btn.dataset.title);
    } else if (action === 'open-create-branch') {
      showCreateBranchModal(btn.dataset.path, btn.dataset.base);
    } else if (action === 'open-commit') {
      showCommitModal(btn.dataset.path);
    } else if (action === 'edit-project') {
      showProjectEditModal(btn.dataset.key);
    } else if (action === 'quick-hide') {
      await api('/api/config/project', {
        method: 'POST',
        body: JSON.stringify({ projectKey: btn.dataset.key, patch: { hidden: true } }),
      });
      toast('已隐藏该项目（可在左下角勾选“显示已隐藏项目”恢复）', 'ok');
      await loadWorkspace();
    } else if (action === 'inspect-legacy') {
      showLegacyInspectModal(btn.dataset.main, btn.dataset.wt, btn.dataset.name);
    } else if (action === 'init-wt') {
      btn.disabled = true;
      btn.textContent = '初始化中...';
      await api('/api/worktree/init', {
        method: 'POST',
        body: JSON.stringify({ mainRepoPath: btn.dataset.main, worktreesDir: btn.dataset.wt }),
      });
      toast(`${btn.dataset.name} 原型工作区初始化成功`, 'ok');
      await loadWorkspace();
    } else if (action === 'fetch') {
      btn.disabled = true;
      await api('/api/git/fetch', { method: 'POST', body: JSON.stringify({ repoPath: btn.dataset.path }) });
      toast('Fetch 完成', 'ok');
      await loadWorkspace();
    } else if (action === 'pull') {
      btn.disabled = true;
      const res = await api('/api/git/pull', { method: 'POST', body: JSON.stringify({ repoPath: btn.dataset.path }) });
      toast(`Pull 完成：${res.output}`, 'ok');
      await loadWorkspace();
    } else if (action === 'open-client') {
      await api('/api/client/open', {
        method: 'POST',
        body: JSON.stringify({ clientId: btn.dataset.client, targetPath: btn.dataset.path }),
      });
    } else if (action === 'open-url') {
      await api('/api/client/open-url', { method: 'POST', body: JSON.stringify({ url: btn.dataset.url }) });
    } else if (action === 'dev-start') {
      btn.disabled = true;
      await api('/api/dev/start', {
        method: 'POST',
        body: JSON.stringify({ repoPath: btn.dataset.path, overrideScript: btn.dataset.script }),
      });
      toast('已启动 test 预览服务，可在日志中查看端口', 'ok');
      await loadWorkspace();
      showDevLogsModal(btn.dataset.path);
    } else if (action === 'dev-stop') {
      await api('/api/dev/stop', { method: 'POST', body: JSON.stringify({ repoPath: btn.dataset.path }) });
      toast('已停止预览服务', 'ok');
      await loadWorkspace();
    } else if (action === 'dev-logs') {
      showDevLogsModal(btn.dataset.path);
    }
  } catch (err) {
    toast(err.message, 'error');
    btn.disabled = false;
  }
});

// 定时刷新运行中 dev server 端口状态
setInterval(async () => {
  if (Object.values(state.devServers).some((s) => s.running && !s.port)) {
    await loadWorkspace();
  }
}, 3000);

loadWorkspace();
