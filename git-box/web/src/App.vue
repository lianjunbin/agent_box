<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api } from './api.js';
import SidebarNav from './components/SidebarNav.vue';
import FilterBar from './components/FilterBar.vue';
import ProjectListTable from './components/ProjectListTable.vue';
import ProjectDetailPanel from './components/ProjectDetailPanel.vue';
import BranchModal from './components/BranchModal.vue';
import CommitModal from './components/CommitModal.vue';
import LegacyMigrateModal from './components/LegacyMigrateModal.vue';
import DevLogsModal from './components/DevLogsModal.vue';
import CrossProjectBranchModal from './components/CrossProjectBranchModal.vue';
import ProjectEditModal from './components/ProjectEditModal.vue';
import SettingsModal from './components/SettingsModal.vue';
import CategoryManagerModal from './components/CategoryManagerModal.vue';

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
const crossBranchInitialPaths = ref(null); // null 表示关闭，数组表示打开并预选的 repoPaths
const editingProject = ref(null);
const showSettings = ref(false);
const showCategoryManager = ref(false);
const allProjectsForCategory = ref([]);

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
  if (key === 'has-wt') return p.prototypeWorktree.mode !== 'missing';
  return true;
}

const sidebarCounts = computed(() => ({
  work: projects.value.filter((p) => !isOtherProject(p)).length,
  other: projects.value.filter((p) => isOtherProject(p)).length,
  hasWt: projects.value.filter((p) => p.prototypeWorktree.mode !== 'missing').length,
  legacy: projects.value.filter((p) => p.prototypeWorktree.mode === 'legacy_multi').length,
  running: Object.values(devServers.value).filter((s) => s.running).length,
}));

const businessGroups = computed(() =>
  (config.value.groups || [])
    .filter((g) => g !== OTHER_GROUP)
    .map((name) => ({
      name,
      count: projects.value.filter((p) => p.group === name).length,
    }))
);

const scopedProjects = computed(() =>
  projects.value.filter((p) => {
    if (activeFilter.value === 'work') return !isOtherProject(p);
    if (activeFilter.value === 'other') return isOtherProject(p);
    if (activeFilter.value === 'has-wt') return p.prototypeWorktree.mode !== 'missing';
    if (activeFilter.value === 'legacy') return p.prototypeWorktree.mode === 'legacy_multi';
    if (activeFilter.value === 'running') {
      const mRun = devServers.value[p.mainRepo.path]?.running;
      const wRun = devServers.value[p.prototypeWorktree.path]?.running;
      return Boolean(mRun || wRun);
    }
    if (activeFilter.value.startsWith('group:')) {
      return p.group === activeFilter.value.slice('group:'.length);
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
    showToast({ msg: 'Fetch 完成', type: 'ok' });
    await loadWorkspace();
  } catch (err) {
    showToast({ msg: err.message, type: 'error' });
  }
}

async function handlePull(repoPath) {
  try {
    const res = await api('/api/git/pull', { method: 'POST', body: JSON.stringify({ repoPath }) });
    showToast({ msg: `Pull 完成：${res.output}`, type: 'ok' });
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
      :business-groups="businessGroups"
      v-model:include-hidden="includeHidden"
      @select-filter="handleSelectFilter"
      @open-settings="showSettings = true"
      @open-categories="openCategoryManager"
    />

    <main class="main-area">
      <header class="topbar">
        <div class="search-box">
          <input
            v-model="search"
            type="search"
            placeholder="搜索中文别名、仓库名、分支名或 Jira 编号（如 蛋糕 / 14305）..."
          />
        </div>
        <div class="topbar-actions">
          <button
            class="btn btn-primary"
            @click="crossBranchInitialPaths = selectedProject ? [selectedProject.mainRepo.path] : []"
          >
            + 按 Jira 建分支
          </button>
          <button class="btn btn-secondary" :disabled="fetchingAll" @click="handleFetchAll">
            {{ fetchingAll ? `Fetch 中 (${filteredProjects.length})...` : '全部 Fetch' }}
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
          @open-branches="branchModal = $event"
          @open-create-branch="crossBranchInitialPaths = [$event.repoPath]"
          @open-commit="commitRepoPath = $event"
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
    v-if="crossBranchInitialPaths !== null"
    :projects="projects"
    :initial-selected-paths="crossBranchInitialPaths"
    :default-author="config.authorAbbr || 'ljb'"
    @close="crossBranchInitialPaths = null"
    @done="crossBranchInitialPaths = null; loadWorkspace()"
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
