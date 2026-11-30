<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api } from './api.js';
import SidebarNav from './components/SidebarNav.vue';
import FilterBar from './components/FilterBar.vue';
import ProjectListTable from './components/ProjectListTable.vue';
import ProjectDetailPanel from './components/ProjectDetailPanel.vue';
import CrossBranchSearchPanel from './components/CrossBranchSearchPanel.vue';
import BranchModal from './components/BranchModal.vue';
import CommitModal from './components/CommitModal.vue';
import LegacyMigrateModal from './components/LegacyMigrateModal.vue';
import DevLogsModal from './components/DevLogsModal.vue';
import CrossProjectBranchModal from './components/CrossProjectBranchModal.vue';
import ProjectEditModal from './components/ProjectEditModal.vue';
import SettingsModal from './components/SettingsModal.vue';
import CategoryManagerModal from './components/CategoryManagerModal.vue';
import IntegrationsModal from './components/IntegrationsModal.vue';
import DingTalkSendModal from './components/DingTalkSendModal.vue';
import JiraWorkbenchView from './components/JiraWorkbenchView.vue';

const OTHER_GROUP = '其他';

const config = ref({ scanDirs: [], groups: [], projects: {} });
const clients = ref([]);
const projects = ref([]);
const devServers = ref({});
const activeFilter = ref('work');
const statusFilter = ref('all');
const search = ref('');
const includeHidden = ref(false);
const loading = ref(true);
const fetchingAll = ref(false);
const selectedKey = ref('');

const toasts = ref([]);
let toastSeq = 0;

// 弹窗状态
const branchModal = ref(null);
const commitRepoPath = ref(null);
const legacyModal = ref(null);
const devLogsRepoPath = ref(null);
const crossBranchModalState = ref(null); // null 或 { paths: [], jira: '' }
const editingProject = ref(null);
const showSettings = ref(false);
const showCategoryManager = ref(false);
const showIntegrations = ref(false);
const dingtalkContext = ref(null);
const allProjectsForCategory = ref([]);

// 全仓跨项目 Jira / 分支检索状态
const branchSearchVisible = ref(false);
const branchSearchLoading = ref(false);
const branchSearchQuery = ref('');
const branchSearchJiraKey = ref('');
const branchSearchMatches = ref([]);
const jiraIssueDetail = ref(null);
const jiraIssueLoading = ref(false);
const jiraIssueError = ref('');
let searchDebounceTimer = null;

function looksLikeJiraOrTicket(text) {
  const s = String(text || '').trim();
  if (!s) return false;
  return /\b[A-Za-z]{2,10}-\d+\b/.test(s) || /^https?:\/\//i.test(s) || /^\d{4,}$/.test(s);
}

async function runCrossBranchSearch(rawText) {
  const q = String(rawText ?? search.value).trim();
  if (!q) {
    branchSearchVisible.value = false;
    branchSearchMatches.value = [];
    return;
  }
  branchSearchVisible.value = true;
  branchSearchLoading.value = true;
  branchSearchQuery.value = q;
  jiraIssueDetail.value = null;
  jiraIssueError.value = '';
  try {
    const data = await api(`/api/git/search-branches?q=${encodeURIComponent(q)}`);
    branchSearchJiraKey.value = data.jiraKey || '';
    branchSearchMatches.value = data.matches || [];

    if (data.jiraKey) {
      jiraIssueLoading.value = true;
      api(`/api/jira/issue?key=${encodeURIComponent(data.jiraKey)}`)
        .then((res) => {
          jiraIssueDetail.value = res.issue || null;
        })
        .catch((err) => {
          jiraIssueError.value = err.message;
        })
        .finally(() => {
          jiraIssueLoading.value = false;
        });
    }
  } catch (err) {
    showToast({ msg: `跨仓检索失败：${err.message}`, type: 'error' });
  } finally {
    branchSearchLoading.value = false;
  }
}

watch(search, (val) => {
  if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
  const trimmed = val.trim();
  if (!trimmed) {
    branchSearchVisible.value = false;
    branchSearchMatches.value = [];
    return;
  }
  if (looksLikeJiraOrTicket(trimmed)) {
    searchDebounceTimer = setTimeout(() => {
      runCrossBranchSearch(trimmed);
    }, 300);
  }
});

async function handleCrossCheckout(payload) {
  try {
    const res = await api('/api/git/checkout', {
      method: 'POST',
      body: JSON.stringify({
        repoPath: payload.repoPath,
        branch: payload.branch,
        isRemote: payload.isRemote,
        isPrototype: payload.isPrototype,
      }),
    });
    showToast({ msg: `已切换到 ${res.status.branch}`, type: 'ok' });
    await loadWorkspace();
    await runCrossBranchSearch(branchSearchQuery.value);
  } catch (err) {
    if (err.code === 'DIRTY_WORKTREE') {
      // 无缝交由 BranchModal 走脏工作区护栏处理
      branchModal.value = {
        repoPath: payload.repoPath,
        isPrototype: payload.isPrototype,
        title: payload.title,
      };
      showToast({ msg: '工作区有未提交改动，请在弹窗中处理后切换' });
      return;
    }
    showToast({ msg: `切换失败：${err.message}`, type: 'error' });
  }
}

async function handleSearchRefreshAfterFetch() {
  const targets = scopedProjects.value.map((p) => p.mainRepo.path);
  if (targets.length > 0) {
    branchSearchLoading.value = true;
    await api('/api/git/fetch-all', {
      method: 'POST',
      body: JSON.stringify({ repoPaths: targets }),
    }).catch(() => {});
    await loadWorkspace();
  }
  await runCrossBranchSearch(branchSearchQuery.value);
}

async function openCategoryManager() {
  try {
    const data = await api('/api/workspace?includeHidden=1');
    allProjectsForCategory.value = data.projects || [];
    showCategoryManager.value = true;
  } catch (err) {
    showToast({ msg: `加载项目失败：${err.message}`, type: 'error' });
  }
}

function showToast({ msg, type = 'info' }) {
  const id = ++toastSeq;
  toasts.value.push({ id, msg, type });
  setTimeout(() => {
    toasts.value = toasts.value.filter((t) => t.id !== id);
  }, type === 'error' ? 5000 : 3000);
}

function isOtherProject(p) {
  return (p.group || OTHER_GROUP) === OTHER_GROUP;
}

function matchStatusFilter(p, key) {
  if (key === 'all') return true;
  const mst = p.mainRepo.status;
  const wst = p.prototypeWorktree.status;
  if (key === 'dirty') return (mst?.dirtyCount || 0) > 0 || (wst?.dirtyCount || 0) > 0;
  if (key === 'behind') return (mst?.behind || 0) > 0 || (wst?.behind || 0) > 0;
  if (key === 'ahead') return (mst?.ahead || 0) > 0 || (wst?.ahead || 0) > 0;
  if (key === 'has-wt') return p.prototypeWorktree.mode === 'single_worktree';
  return true;
}

const sidebarCounts = computed(() => ({
  work: projects.value.filter((p) => !isOtherProject(p)).length,
  other: projects.value.filter((p) => isOtherProject(p)).length,
  hasWt: projects.value.filter((p) => p.prototypeWorktree.mode === 'single_worktree').length,
  legacy: projects.value.filter((p) => p.prototypeWorktree.mode === 'legacy_multi').length,
  running: Object.values(devServers.value).filter((s) => s.running).length,
}));

const SUBGROUP_ORDER = {
  国内: ['后台', '商家后台', '官网', '内嵌', '小程序'],
  海外: ['Evoto 官网', 'Evoto Video', 'Instant', '后台', '商家后台'],
};

const groupTree = computed(() => {
  const orderedTopGroups = (config.value.groups || []).filter((g) => g !== OTHER_GROUP);
  return orderedTopGroups
    .map((groupName) => {
      const items = projects.value.filter((p) => p.group === groupName);
      const subMap = new Map();
      for (const p of items) {
        const sub = (p.subGroup || '').trim();
        if (!sub) continue;
        subMap.set(sub, (subMap.get(sub) || 0) + 1);
      }
      const prefOrder = SUBGROUP_ORDER[groupName] || [];
      const children = Array.from(subMap.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => {
          const ia = prefOrder.indexOf(a.name);
          const ib = prefOrder.indexOf(b.name);
          if (ia >= 0 && ib >= 0) return ia - ib;
          if (ia >= 0) return -1;
          if (ib >= 0) return 1;
          return a.name.localeCompare(b.name);
        });
      return {
        name: groupName,
        count: items.length,
        children,
      };
    })
    .filter((g) => g.count > 0 || ['国内', '海外', '公共组件与SDK'].includes(g.name));
});

const scopedProjects = computed(() =>
  projects.value.filter((p) => {
    if (activeFilter.value === 'work') return !isOtherProject(p);
    if (activeFilter.value === 'other') return isOtherProject(p);
    if (activeFilter.value === 'has-wt') return p.prototypeWorktree.mode === 'single_worktree';
    if (activeFilter.value === 'legacy') return p.prototypeWorktree.mode === 'legacy_multi';
    if (activeFilter.value === 'running') {
      const mRun = devServers.value[p.mainRepo.path]?.running;
      const wRun = devServers.value[p.prototypeWorktree.path]?.running;
      return Boolean(mRun || wRun);
    }
    if (activeFilter.value.startsWith('group:')) {
      return p.group === activeFilter.value.slice('group:'.length);
    }
    if (activeFilter.value.startsWith('subgroup:')) {
      const [grp, sub] = activeFilter.value.slice('subgroup:'.length).split('::');
      return p.group === grp && (p.subGroup || '') === sub;
    }
    return true;
  })
);

const filterChips = computed(() => [
  { id: 'all', label: '全部', count: scopedProjects.value.length },
  { id: 'dirty', label: '有未提交改动', count: scopedProjects.value.filter((p) => matchStatusFilter(p, 'dirty')).length },
  { id: 'behind', label: '落后远端 ↓', count: scopedProjects.value.filter((p) => matchStatusFilter(p, 'behind')).length },
  { id: 'ahead', label: '待推送 ↑', count: scopedProjects.value.filter((p) => matchStatusFilter(p, 'ahead')).length },
  { id: 'has-wt', label: '含原型工作区', count: scopedProjects.value.filter((p) => matchStatusFilter(p, 'has-wt')).length },
]);

const filteredProjects = computed(() => {
  const kw = search.value.trim().toLowerCase();
  return scopedProjects.value.filter((p) => {
    if (!matchStatusFilter(p, statusFilter.value)) return false;
    if (!kw) return true;
    const haystack = [
      p.alias,
      p.name,
      p.group,
      p.subGroup,
      p.mainRepo.status?.branch,
      p.prototypeWorktree.status?.branch,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(kw);
  });
});

const selectedProject = computed(() => {
  if (!filteredProjects.value.length) return null;
  return filteredProjects.value.find((p) => p.key === selectedKey.value) || filteredProjects.value[0];
});

watch(filteredProjects, (list) => {
  if (list.length > 0 && !list.some((p) => p.key === selectedKey.value)) {
    selectedKey.value = list[0].key;
  }
});

async function loadWorkspace() {
  loading.value = true;
  try {
    const data = await api(`/api/workspace?includeHidden=${includeHidden.value ? '1' : '0'}`);
    config.value = data.config;
    clients.value = data.clients || [];
    projects.value = data.projects || [];
    devServers.value = data.devServers || {};
  } catch (err) {
    showToast({ msg: `加载失败：${err.message}`, type: 'error' });
  } finally {
    loading.value = false;
  }
}

watch(includeHidden, () => loadWorkspace());

function handleSelectFilter(filterKey) {
  activeFilter.value = filterKey;
  statusFilter.value = 'all';
}

function handleClearFilters() {
  statusFilter.value = 'all';
  search.value = '';
}

async function handleFetchAll() {
  const targets = filteredProjects.value.map((p) => p.mainRepo.path);
  if (targets.length === 0) {
    showToast({ msg: '当前筛选结果没有可 Fetch 的仓库' });
    return;
  }
  fetchingAll.value = true;
  try {
    const res = await api('/api/git/fetch-all', {
      method: 'POST',
      body: JSON.stringify({ repoPaths: targets }),
    });
    const okCount = (res.results || []).filter((r) => r.ok).length;
    const failCount = (res.results || []).length - okCount;
    showToast({
      msg: `Fetch 完成：成功 ${okCount} 个${failCount ? `，失败 ${failCount} 个` : ''}`,
      type: failCount ? 'info' : 'ok',
    });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: `批量 Fetch 失败：${err.message}`, type: 'error' });
  } finally {
    fetchingAll.value = false;
  }
}

async function handleCopyBranch(branch) {
  const text = String(branch || '').replace(/\s*\(只读\)$/, '');
  if (!text || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast({ msg: `已复制分支名：${text}`, type: 'ok' });
  } catch {
    // ignore clipboard denied
  }
}

async function handleFetch(repoPath) {
  try {
    await api('/api/git/fetch', { method: 'POST', body: JSON.stringify({ repoPath }) });
    showToast({ msg: '已同步远端最新分支与提交信息', type: 'ok' });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handlePull(repoPath) {
  try {
    const res = await api('/api/git/pull', { method: 'POST', body: JSON.stringify({ repoPath }) });
    showToast({ msg: `拉取最新代码完成：${res.output}`, type: 'ok' });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handlePush(repoPath) {
  try {
    const res = await api('/api/git/push', { method: 'POST', body: JSON.stringify({ repoPath }) });
    showToast({ msg: `推送到远端完成：${res.output || '成功'}`, type: 'ok' });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handleQuickHide(projectKey) {
  try {
    await api('/api/config/project', {
      method: 'POST',
      body: JSON.stringify({ projectKey, patch: { hidden: true } }),
    });
    showToast({ msg: '已隐藏该项目（可在左下角勾选“显示已隐藏项目”恢复）', type: 'ok' });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handleInitWt({ mainRepoPath, worktreesDir, name }) {
  try {
    await api('/api/worktree/init', {
      method: 'POST',
      body: JSON.stringify({ mainRepoPath, worktreesDir }),
    });
    showToast({ msg: `${name} 原型工作区初始化成功`, type: 'ok' });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handleOpenClient({ clientId, targetPath }) {
  try {
    await api('/api/client/open', {
      method: 'POST',
      body: JSON.stringify({ clientId, targetPath }),
    });
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handleOpenUrl(url) {
  try {
    await api('/api/client/open-url', { method: 'POST', body: JSON.stringify({ url }) });
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handleDevStart({ repoPath, overrideScript }) {
  try {
    await api('/api/dev/start', {
      method: 'POST',
      body: JSON.stringify({ repoPath, overrideScript }),
    });
    showToast({ msg: '已启动 test 预览服务，可在日志中查看端口', type: 'ok' });
    await loadWorkspace();
    devLogsRepoPath.value = repoPath;
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handleDevStop(repoPath) {
  try {
    await api('/api/dev/stop', { method: 'POST', body: JSON.stringify({ repoPath }) });
    showToast({ msg: '已停止预览服务', type: 'ok' });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

let pollTimer = null;
onMounted(() => {
  loadWorkspace();
  pollTimer = setInterval(() => {
    if (Object.values(devServers.value).some((s) => s.running && !s.port)) {
      loadWorkspace();
    }
  }, 3000);
});

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer);
});
</script>

<template>
  <div class="app-shell">
    <SidebarNav
      :active-filter="activeFilter"
      :counts="sidebarCounts"
      :group-tree="groupTree"
      :jira-ready="Boolean(config.integrations?.jira?.hasToken)"
      v-model:include-hidden="includeHidden"
      @select-filter="handleSelectFilter"
      @open-settings="showSettings = true"
      @open-categories="openCategoryManager"
      @open-integrations="showIntegrations = true"
    />

    <main class="main-area">
      <JiraWorkbenchView
        v-if="activeFilter === 'jira-workbench'"
        :dingtalk-config="config.integrations?.dingtalk || { webhooks: [], contacts: [] }"
        :clients="clients"
        :jira-ready="Boolean(config.integrations?.jira?.hasToken)"
        @toast="showToast"
        @open-url="handleOpenUrl"
        @open-client="handleOpenClient"
        @open-integrations="showIntegrations = true"
        @create-for-jira="crossBranchModalState = { paths: $event.paths, jira: $event.jira }"
        @checkout="handleCrossCheckout"
      />

      <template v-else>
      <header class="topbar">
        <div class="search-box search-box-flex">
          <input
            v-model="search"
            type="search"
            placeholder="输入中文名、仓库名，或粘贴 Jira 单号 / 链接（如 EP-21980）自动跨项目查分支..."
            @keyup.enter="runCrossBranchSearch()"
          />
          <button class="btn btn-secondary" @click="runCrossBranchSearch()">跨仓查分支</button>
        </div>
        <div class="topbar-actions">
          <button
            class="btn btn-primary"
            @click="crossBranchModalState = { paths: selectedProject ? [selectedProject.mainRepo.path] : [], jira: branchSearchJiraKey || '' }"
          >
            + 按 Jira 建分支
          </button>
          <button
            class="btn btn-secondary"
            :disabled="fetchingAll"
            title="同步所有当前项目远端的最新分支与提交记录（不改本地代码）"
            @click="handleFetchAll"
          >
            {{ fetchingAll ? `同步中 (${filteredProjects.length})...` : '同步远端' }}
          </button>
          <button class="btn btn-secondary" @click="loadWorkspace(); showToast({ msg: '已刷新仓库状态' })">
            刷新
          </button>
        </div>
      </header>

      <FilterBar
        :chips="filterChips"
        :status-filter="statusFilter"
        :has-extra-filter="statusFilter !== 'all' || search.trim() !== ''"
        @select-status="statusFilter = $event"
        @clear="handleClearFilters"
      />

      <section class="summary-bar">
        <span>显示 <strong>{{ filteredProjects.length }}</strong> / {{ scopedProjects.length }} 个仓库</span>
        <span>扫描目录：<code>{{ (config.scanDirs || []).join(', ') }}</code></span>
        <span v-if="sidebarCounts.legacy > 0" style="color: var(--warn)">
          待改造旧目录：{{ sidebarCounts.legacy }}
        </span>
        <span v-if="sidebarCounts.running > 0" style="color: var(--ok)">
          运行中 test 服务：{{ sidebarCounts.running }}
        </span>
      </section>

      <CrossBranchSearchPanel
        v-if="branchSearchVisible"
        :query="branchSearchQuery"
        :jira-key="branchSearchJiraKey"
        :jira-issue="jiraIssueDetail"
        :jira-error="jiraIssueError"
        :jira-loading="jiraIssueLoading"
        :loading="branchSearchLoading"
        :matches="branchSearchMatches"
        :clients="clients"
        @close="branchSearchVisible = false"
        @refresh-after-fetch="handleSearchRefreshAfterFetch"
        @checkout="handleCrossCheckout"
        @open-client="handleOpenClient"
        @open-url="handleOpenUrl"
        @select-project="selectedKey = $event"
        @create-for-jira="crossBranchModalState = { paths: branchSearchMatches.map((m) => m.project.mainRepo.path), jira: $event }"
        @open-dingtalk="dingtalkContext = $event"
        @open-integrations="showIntegrations = true"
      />

      <div class="workspace-split">
        <section class="project-list-pane">
          <div v-if="loading && projects.length === 0" class="empty-state">正在扫描本地仓库...</div>
          <div v-else-if="filteredProjects.length === 0" class="empty-state">
            没有匹配的仓库。可以调整过滤条件或搜索词，或在左侧打开「分类管理」。
          </div>
          <ProjectListTable
            v-else
            :projects="filteredProjects"
            :selected-key="selectedProject?.key || ''"
            :dev-servers="devServers"
            :show-group-tag="!activeFilter.startsWith('group:')"
            @select="selectedKey = $event"
            @copy-branch="handleCopyBranch"
          />
        </section>

        <ProjectDetailPanel
          :project="selectedProject"
          :clients="clients"
          :dev-servers="devServers"
          :is-other-view="activeFilter === 'other'"
          @copy-branch="handleCopyBranch"
          @fetch="handleFetch"
          @pull="handlePull"
          @push="handlePush"
          @open-branches="branchModal = $event"
          @open-create-branch="crossBranchModalState = { paths: [$event.repoPath], jira: '' }"
          @open-commit="commitRepoPath = $event"
          @open-dingtalk="dingtalkContext = $event"
          @edit-project="editingProject = $event"
          @quick-hide="handleQuickHide"
          @inspect-legacy="legacyModal = $event"
          @init-wt="handleInitWt"
          @open-client="handleOpenClient"
          @open-url="handleOpenUrl"
          @dev-start="handleDevStart"
          @dev-stop="handleDevStop"
          @dev-logs="devLogsRepoPath = $event"
        />
      </div>
      </template>
    </main>
  </div>

  <BranchModal
    v-if="branchModal"
    :repo-path="branchModal.repoPath"
    :is-prototype="branchModal.isPrototype"
    :title="branchModal.title"
    :initial-search="search"
    @close="branchModal = null"
    @done="branchModal = null; loadWorkspace()"
    @toast="showToast"
  />

  <CommitModal
    v-if="commitRepoPath"
    :repo-path="commitRepoPath"
    @close="commitRepoPath = null"
    @done="commitRepoPath = null; loadWorkspace()"
    @toast="showToast"
  />

  <LegacyMigrateModal
    v-if="legacyModal"
    :main-repo-path="legacyModal.mainRepoPath"
    :worktrees-dir="legacyModal.worktreesDir"
    :name="legacyModal.name"
    @close="legacyModal = null"
    @done="legacyModal = null; loadWorkspace()"
    @toast="showToast"
  />

  <DevLogsModal
    v-if="devLogsRepoPath"
    :repo-path="devLogsRepoPath"
    @close="devLogsRepoPath = null"
    @stopped="loadWorkspace()"
    @open-url="handleOpenUrl"
    @toast="showToast"
  />

  <CrossProjectBranchModal
    v-if="crossBranchModalState !== null"
    :projects="projects"
    :initial-selected-paths="crossBranchModalState.paths"
    :initial-jira="crossBranchModalState.jira"
    :default-author="config.authorAbbr || 'ljb'"
    @close="crossBranchModalState = null"
    @done="crossBranchModalState = null; loadWorkspace()"
    @toast="showToast"
  />

  <ProjectEditModal
    v-if="editingProject"
    :project="editingProject"
    :groups="config.groups || []"
    @close="editingProject = null"
    @done="editingProject = null; loadWorkspace()"
    @toast="showToast"
  />

  <SettingsModal
    v-if="showSettings"
    :config="config"
    @close="showSettings = false"
    @done="showSettings = false; loadWorkspace()"
    @toast="showToast"
  />

  <CategoryManagerModal
    v-if="showCategoryManager"
    :projects="allProjectsForCategory"
    :groups="config.groups || []"
    @close="showCategoryManager = false"
    @done="showCategoryManager = false; loadWorkspace()"
    @toast="showToast"
  />

  <IntegrationsModal
    v-if="showIntegrations"
    :integrations="config.integrations || { jira: {}, dingtalk: { webhooks: [], contacts: [] } }"
    @close="showIntegrations = false"
    @done="showIntegrations = false; loadWorkspace()"
    @toast="showToast"
  />

  <DingTalkSendModal
    v-if="dingtalkContext !== null"
    :dingtalk-config="config.integrations?.dingtalk || { webhooks: [], contacts: [] }"
    :context="dingtalkContext"
    @close="dingtalkContext = null"
    @toast="showToast"
  />

  <div class="toast-stack">
    <div
      v-for="t in toasts"
      :key="t.id"
      class="toast"
      :class="{ 'toast-ok': t.type === 'ok', 'toast-error': t.type === 'error' }"
    >
      {{ t.msg }}
    </div>
  </div>
</template>
