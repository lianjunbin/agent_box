<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  project: { type: Object, default: null },
  clients: { type: Array, required: true },
  devServers: { type: Object, required: true },
  isOtherView: { type: Boolean, default: false },
});

const emit = defineEmits([
  'copy-branch',
  'fetch',
  'pull',
  'push',
  'open-branches',
  'open-create-branch',
  'open-commit',
  'edit-project',
  'quick-hide',
  'inspect-legacy',
  'init-wt',
  'open-client',
  'open-url',
  'dev-start',
  'dev-stop',
  'dev-logs',
]);

const activeTab = ref('main'); // main | proto
const commits = ref([]);
const loadingLog = ref(false);
const expandedHash = ref('');
const commitDetailMap = ref({});

const wt = computed(() => props.project?.prototypeWorktree);
const hasProto = computed(() => wt.value && wt.value.mode !== 'missing');
const displayName = computed(() => (props.project ? props.project.alias || props.project.name : ''));

const activeRepoPath = computed(() => {
  if (!props.project) return '';
  if (activeTab.value === 'proto' && wt.value?.mode === 'single_worktree') {
    return wt.value.path;
  }
  return props.project.mainRepo.path;
});

const activeStatus = computed(() => {
  if (!props.project) return null;
  if (activeTab.value === 'proto' && wt.value?.mode === 'single_worktree') {
    return wt.value.status;
  }
  return props.project.mainRepo.status;
});

const activeServer = computed(() => (activeRepoPath.value ? props.devServers[activeRepoPath.value] : null));

watch(
  () => props.project?.key,
  () => {
    activeTab.value = 'main';
    expandedHash.value = '';
  }
);

async function loadCommitHistory(repoPath) {
  if (!repoPath) {
    commits.value = [];
    return;
  }
  loadingLog.value = true;
  expandedHash.value = '';
  try {
    const data = await api(`/api/git/log?repoPath=${encodeURIComponent(repoPath)}&limit=15`);
    commits.value = data.commits || [];
  } catch {
    commits.value = [];
  } finally {
    loadingLog.value = false;
  }
}

watch(
  [activeRepoPath, () => activeStatus.value?.branch, () => activeStatus.value?.shortHash],
  ([repoPath]) => {
    if (activeTab.value === 'proto' && wt.value?.mode !== 'single_worktree') {
      commits.value = [];
      return;
    }
    loadCommitHistory(repoPath);
  },
  { immediate: true }
);

async function toggleCommitDetail(hash) {
  if (expandedHash.value === hash) {
    expandedHash.value = '';
    return;
  }
  expandedHash.value = hash;
  if (commitDetailMap.value[hash]) return;
  try {
    const data = await api(
      `/api/git/commit-detail?repoPath=${encodeURIComponent(activeRepoPath.value)}&hash=${encodeURIComponent(hash)}`
    );
    commitDetailMap.value = { ...commitDetailMap.value, [hash]: data.detail || '(无变更文件详情)' };
  } catch (err) {
    commitDetailMap.value = { ...commitDetailMap.value, [hash]: `读取失败：${err.message}` };
  }
}
</script>

<template>
  <aside class="detail-panel">
    <div v-if="!project" class="empty-state" style="padding: 60px 20px">
      点击左侧任意项目，在此查看分支、同步远端、查看提交历史及打开客户端。
    </div>

    <template v-else>
      <!-- 项目标题头 -->
      <div class="detail-head">
        <div style="min-width: 0">
          <div class="detail-title">{{ displayName }}</div>
          <div class="detail-sub">
            <span>{{ project.name }}</span>
            <span class="badge badge-group">{{ project.group }}</span>
          </div>
        </div>
        <div class="detail-head-actions">
          <button class="btn btn-xs" @click="emit('edit-project', project)">
            {{ isOtherView ? '移入分组' : '编辑别名/分类' }}
          </button>
          <button
            v-if="isOtherView && !project.hidden"
            class="btn btn-xs btn-ghost"
            @click="emit('quick-hide', project.key)"
          >
            隐藏
          </button>
        </div>
      </div>

      <!-- 主开发仓 / 原型工作区 分段 Tab -->
      <div v-if="hasProto" class="seg-tabs">
        <button
          class="seg-tab"
          :class="{ active: activeTab === 'main' }"
          @click="activeTab = 'main'"
        >
          主开发仓
        </button>
        <button
          class="seg-tab"
          :class="{ active: activeTab === 'proto' }"
          @click="activeTab = 'proto'"
        >
          原型工作区
          <span v-if="wt.mode === 'legacy_multi'" class="badge badge-warn" style="margin-left: 4px">
            待改造
          </span>
        </button>
      </div>

      <!-- 原型工作区特殊态：旧多目录 / 空目录 -->
      <div v-if="activeTab === 'proto' && wt.mode === 'legacy_multi'" class="detail-section">
        <div class="notice-box notice-warn">
          当前为旧式多子目录结构（{{ wt.legacyCount }} 个子目录），改造后将固定为单一原型工作区：
          <div v-if="wt.legacyNames?.length" class="legacy-tags">
            <span v-for="n in wt.legacyNames" :key="n" class="legacy-tag">{{ n }}</span>
          </div>
        </div>
        <div class="action-row">
          <button
            class="btn btn-sm btn-warn"
            @click="emit('inspect-legacy', { mainRepoPath: project.mainRepo.path, worktreesDir: wt.path, name: displayName })"
          >
            体检并改造为单工作区
          </button>
          <button
            class="btn btn-sm"
            @click="emit('open-client', { clientId: 'finder', targetPath: wt.path })"
          >
            在 Finder 查看
          </button>
        </div>
      </div>

      <div v-else-if="activeTab === 'proto' && wt.mode === 'empty_dir'" class="detail-section">
        <div class="notice-box notice-muted">
          <code>{{ project.name }}-worktrees</code> 目前是空目录，尚未绑定 Git 分支。
        </div>
        <div class="action-row">
          <button
            class="btn btn-sm btn-primary"
            @click="emit('init-wt', { mainRepoPath: project.mainRepo.path, worktreesDir: wt.path, name: displayName })"
          >
            初始化为固定原型工作区
          </button>
          <button
            class="btn btn-sm"
            @click="emit('open-client', { clientId: 'finder', targetPath: wt.path })"
          >
            在 Finder 查看
          </button>
        </div>
      </div>

      <!-- 正常 Git 工作区操作区（主仓 或 固定单目录原型仓） -->
      <template v-else>
        <!-- 1. 当前分支与同步 -->
        <div class="detail-section">
          <div class="pane-head">
            <span class="section-caption">
              {{ activeTab === 'proto' ? '当前原型分支' : '当前所在分支' }}
            </span>
            <div class="action-row">
              <span v-if="activeStatus?.ahead > 0" class="badge badge-group">待推送 ↑{{ activeStatus.ahead }}</span>
              <span v-if="activeStatus?.behind > 0" class="badge badge-warn">落后远端 ↓{{ activeStatus.behind }}</span>
              <button
                v-if="activeStatus?.dirtyCount > 0"
                class="btn btn-xs btn-warn"
                @click="emit('open-commit', activeRepoPath)"
              >
                {{ activeStatus.dirtyCount }} 个未提交改动
              </button>
              <span v-else class="badge badge-ok">工作区干净</span>
            </div>
          </div>

          <div
            class="branch-pill"
            :class="{ 'branch-pill-proto': activeTab === 'proto' }"
            title="点击复制分支名"
            @click="emit('copy-branch', activeStatus?.branch)"
          >
            {{ activeStatus?.branch || '未知' }}
          </div>

          <!-- 核心直白中文 Git 操作按钮 -->
          <div class="git-action-grid">
            <button
              class="btn btn-sm btn-primary"
              @click="emit('open-branches', {
                repoPath: activeRepoPath,
                isPrototype: activeTab === 'proto',
                title: `${displayName} · ${activeTab === 'proto' ? '原型工作区' : '主开发仓'}`
              })"
            >
              {{ activeTab === 'proto' ? '切换原型分支' : '切换分支' }}
            </button>
            <button
              class="btn btn-sm"
              title="git pull：拉取当前分支的远端最新代码到本地"
              @click="emit('pull', activeRepoPath)"
            >
              拉取最新代码
            </button>
            <button
              class="btn btn-sm"
              title="git fetch：同步远端所有新分支与提交记录（不改动本地代码）"
              @click="emit('fetch', activeRepoPath)"
            >
              同步远端
            </button>
            <button
              v-if="activeTab === 'main'"
              class="btn btn-sm"
              title="git push：将本地已提交的代码推送到远端"
              @click="emit('push', activeRepoPath)"
            >
              推送到远端{{ activeStatus?.ahead > 0 ? ` (${activeStatus.ahead})` : '' }}
            </button>
            <button
              v-if="activeTab === 'main'"
              class="btn btn-sm"
              @click="emit('open-commit', activeRepoPath)"
            >
              提交代码{{ activeStatus?.dirtyCount > 0 ? ` (${activeStatus.dirtyCount})` : '' }}
            </button>
            <button
              v-if="activeTab === 'main'"
              class="btn btn-sm"
              @click="emit('open-create-branch', { repoPath: activeRepoPath, base: activeStatus?.rawBranch || '' })"
            >
              + 按 Jira 建分支
            </button>
          </div>
        </div>

        <!-- 2. 本地 test 预览 & 客户端直达 -->
        <div class="detail-section">
          <div class="pane-head">
            <span class="section-caption">本地预览与客户端</span>
            <div class="action-row">
              <template v-if="activeServer?.running">
                <span class="badge badge-ok">test {{ activeServer.port ? `:${activeServer.port}` : '启动中' }}</span>
                <button v-if="activeServer.url" class="btn btn-xs btn-ok" @click="emit('open-url', activeServer.url)">
                  打开浏览器
                </button>
                <button class="btn btn-xs" @click="emit('dev-logs', activeRepoPath)">日志</button>
                <button class="btn btn-xs btn-warn" @click="emit('dev-stop', activeRepoPath)">停止</button>
              </template>
              <button
                v-else
                class="btn btn-xs"
                @click="emit('dev-start', { repoPath: activeRepoPath, overrideScript: project.devScript })"
              >
                ▶ 启动 test 环境
              </button>
            </div>
          </div>

          <div class="client-pills">
            <button
              v-for="c in clients"
              :key="c.id"
              class="btn btn-xs"
              @click="emit('open-client', { clientId: c.id, targetPath: activeRepoPath })"
            >
              {{ c.label }}
            </button>
          </div>
        </div>

        <!-- 3. 最近提交历史 -->
        <div class="detail-section">
          <div class="pane-head">
            <span class="section-caption">最近提交历史</span>
            <button class="btn btn-xs btn-ghost" @click="loadCommitHistory(activeRepoPath)">刷新历史</button>
          </div>

          <div v-if="loadingLog" class="history-empty">加载提交记录中...</div>
          <div v-else-if="commits.length === 0" class="history-empty">暂无提交历史</div>
          <div v-else class="history-list">
            <div v-for="c in commits" :key="c.hash" class="history-item">
              <div class="history-row" @click="toggleCommitDetail(c.hash)">
                <div class="history-subject" :title="c.subject">{{ c.subject }}</div>
                <div class="history-meta">
                  <span class="history-hash">{{ c.shortHash }}</span>
                  <span>{{ c.author }}</span>
                  <span>{{ c.relativeDate }}</span>
                </div>
              </div>
              <pre v-if="expandedHash === c.hash" class="history-detail">{{ commitDetailMap[c.hash] || '加载变更文件中...' }}</pre>
            </div>
          </div>
        </div>
      </template>
    </template>
  </aside>
</template>
