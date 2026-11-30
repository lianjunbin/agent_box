<script setup>
import { computed } from 'vue';

const props = defineProps({
  project: { type: Object, required: true },
  clients: { type: Array, required: true },
  devServers: { type: Object, required: true },
  isOtherView: { type: Boolean, default: false },
});

const emit = defineEmits([
  'copy-branch',
  'fetch',
  'pull',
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

const mainStatus = computed(() => props.project.mainRepo.status);
const wt = computed(() => props.project.prototypeWorktree);
const mainServer = computed(() => props.devServers[props.project.mainRepo.path]);
const wtServer = computed(() => props.devServers[wt.value.path]);
const displayName = computed(() => props.project.alias || props.project.name);
</script>

<template>
  <article class="project-card" :class="{ 'is-hidden-item': project.hidden }">
    <div class="card-header">
      <div class="card-title-group">
        <span class="card-alias">{{ displayName }}</span>
        <span v-if="project.alias" class="card-repo-name">{{ project.name }}</span>
        <span class="badge badge-group">{{ project.group }}</span>
        <span v-if="project.hidden" class="badge">已隐藏</span>
      </div>
      <div class="card-header-actions">
        <button class="btn btn-xs" @click="emit('fetch', project.mainRepo.path)">Fetch</button>
        <button class="btn btn-xs" @click="emit('edit-project', project)">
          {{ isOtherView ? '移入业务分组' : '别名/分组' }}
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

    <div class="card-panes" :class="{ 'single-pane': wt.mode === 'missing' }">
      <!-- 主开发仓 -->
      <div class="pane">
        <div class="pane-head">
          <div class="pane-role role-main">主开发仓</div>
          <span class="card-repo-name">{{ project.name }}</span>
        </div>
        <div class="branch-row">
          <span
            class="branch-pill"
            title="点击复制分支名"
            @click="emit('copy-branch', mainStatus?.branch)"
          >
            {{ mainStatus?.branch || '未知' }}
          </span>
          <span v-if="mainStatus?.ahead > 0" class="badge badge-group">↑{{ mainStatus.ahead }}</span>
          <span v-if="mainStatus?.behind > 0" class="badge badge-warn">↓{{ mainStatus.behind }}</span>
          <button
            v-if="mainStatus?.dirtyCount > 0"
            class="btn btn-xs btn-warn"
            @click="emit('open-commit', project.mainRepo.path)"
          >
            改动 {{ mainStatus.dirtyCount }}
          </button>
          <span v-else class="badge badge-ok">干净</span>
        </div>
        <div class="action-row">
          <button
            class="btn btn-sm"
            @click="emit('open-branches', { repoPath: project.mainRepo.path, isPrototype: false, title: `${displayName} · 主开发仓` })"
          >
            切分支
          </button>
          <button class="btn btn-sm" @click="emit('pull', project.mainRepo.path)">Pull</button>
          <button
            class="btn btn-sm"
            @click="emit('open-create-branch', { repoPath: project.mainRepo.path, base: mainStatus?.rawBranch || '' })"
          >
            新建分支
          </button>
          <button class="btn btn-sm" @click="emit('open-commit', project.mainRepo.path)">提交/推送</button>

          <template v-if="mainServer?.running">
            <span class="badge badge-ok">test {{ mainServer.port ? `:${mainServer.port}` : '启动中...' }}</span>
            <button v-if="mainServer.url" class="btn btn-xs btn-ok" @click="emit('open-url', mainServer.url)">
              打开预览
            </button>
            <button class="btn btn-xs" @click="emit('dev-logs', project.mainRepo.path)">日志</button>
            <button class="btn btn-xs btn-warn" @click="emit('dev-stop', project.mainRepo.path)">停止</button>
          </template>
          <button
            v-else
            class="btn btn-xs"
            @click="emit('dev-start', { repoPath: project.mainRepo.path, overrideScript: project.devScript })"
          >
            ▶ 启动 test
          </button>
        </div>

        <div class="client-row">
          <span class="client-label">打开:</span>
          <button
            v-for="c in clients"
            :key="c.id"
            class="btn btn-xs btn-ghost"
            @click="emit('open-client', { clientId: c.id, targetPath: project.mainRepo.path })"
          >
            {{ c.label }}
          </button>
        </div>
      </div>

      <!-- 原型工作区：仅在目录实际存在时显示 -->
      <div v-if="wt.mode === 'single_worktree'" class="pane">
        <div class="pane-head">
          <div class="pane-role role-proto">原型工作区 · 固定单目录</div>
          <span class="badge badge-proto">{{ project.name }}-worktrees</span>
        </div>
        <div class="branch-row">
          <span
            class="branch-pill branch-pill-proto"
            title="点击复制分支名"
            @click="emit('copy-branch', wt.status?.branch)"
          >
            {{ wt.status?.branch || '未知' }}
          </span>
          <span v-if="wt.status?.ahead > 0" class="badge badge-group">↑{{ wt.status.ahead }}</span>
          <span v-if="wt.status?.behind > 0" class="badge badge-warn">↓{{ wt.status.behind }}</span>
          <button
            v-if="wt.status?.dirtyCount > 0"
            class="btn btn-xs btn-warn"
            @click="emit('open-commit', wt.path)"
          >
            改动 {{ wt.status.dirtyCount }}
          </button>
          <span v-else class="badge badge-ok">干净</span>
        </div>
        <div class="action-row">
          <button
            class="btn btn-sm btn-primary"
            @click="emit('open-branches', { repoPath: wt.path, isPrototype: true, title: `${displayName} · 原型工作区` })"
          >
            切换原型分支
          </button>
          <button class="btn btn-sm" @click="emit('pull', wt.path)">Pull</button>

          <template v-if="wtServer?.running">
            <span class="badge badge-ok">test {{ wtServer.port ? `:${wtServer.port}` : '启动中...' }}</span>
            <button v-if="wtServer.url" class="btn btn-xs btn-ok" @click="emit('open-url', wtServer.url)">
              打开预览
            </button>
            <button class="btn btn-xs" @click="emit('dev-logs', wt.path)">日志</button>
            <button class="btn btn-xs btn-warn" @click="emit('dev-stop', wt.path)">停止</button>
          </template>
          <button
            v-else
            class="btn btn-xs"
            @click="emit('dev-start', { repoPath: wt.path, overrideScript: project.devScript })"
          >
            ▶ 启动 test
          </button>
        </div>

        <div class="client-row">
          <span class="client-label">打开:</span>
          <button
            v-for="c in clients"
            :key="c.id"
            class="btn btn-xs btn-ghost"
            @click="emit('open-client', { clientId: c.id, targetPath: wt.path })"
          >
            {{ c.label }}
          </button>
        </div>
      </div>

      <div v-else-if="wt.mode === 'legacy_multi'" class="pane">
        <div class="pane-head">
          <div class="pane-role role-proto">原型工作区 · 旧式多目录</div>
          <span class="badge badge-warn">待改造 ({{ wt.legacyCount }} 个子目录)</span>
        </div>
        <div class="notice-box notice-warn">
          当前为旧式多子目录结构（非单分支工作区），改造后将固定为单一原型工作区：
          <div v-if="wt.legacyNames?.length" class="legacy-tags">
            <span v-for="n in wt.legacyNames" :key="n" class="legacy-tag">{{ n }}</span>
            <span v-if="wt.legacyCount > wt.legacyNames.length" class="legacy-tag">
              +{{ wt.legacyCount - wt.legacyNames.length }}
            </span>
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

      <div v-else-if="wt.mode === 'empty_dir'" class="pane">
        <div class="pane-head">
          <div class="pane-role role-proto">原型工作区 · 空目录</div>
          <span class="badge badge-warn">{{ project.name }}-worktrees</span>
        </div>
        <div class="branch-row">
          <span class="branch-pill branch-pill-empty">未绑定分支（当前为空文件夹）</span>
        </div>
        <div class="action-row">
          <button
            class="btn btn-sm"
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
    </div>
  </article>
</template>
