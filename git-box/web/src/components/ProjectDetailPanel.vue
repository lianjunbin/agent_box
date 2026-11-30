<script setup>
import { computed } from 'vue';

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

const mainStatus = computed(() => props.project?.mainRepo.status);
const wt = computed(() => props.project?.prototypeWorktree);
const mainServer = computed(() => (props.project ? props.devServers[props.project.mainRepo.path] : null));
const wtServer = computed(() => (props.project ? props.devServers[wt.value.path] : null));
const displayName = computed(() => (props.project ? props.project.alias || props.project.name : ''));
</script>

<template>
  <aside class="detail-panel">
    <div v-if="!project" class="empty-state" style="padding: 60px 20px">
      点击左侧任意项目，在此查看详情并操作 Git 分支与客户端。
    </div>

    <template v-else>
      <div class="detail-head">
        <div>
          <div class="detail-title">{{ displayName }}</div>
          <div class="detail-sub">
            <span>{{ project.name }}</span>
            <span class="badge badge-group">{{ project.group }}</span>
          </div>
        </div>
        <div class="detail-head-actions">
          <button class="btn btn-xs" @click="emit('fetch', project.mainRepo.path)">Fetch</button>
          <button class="btn btn-xs" @click="emit('edit-project', project)">
            {{ isOtherView ? '移入分组' : '编辑' }}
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

      <!-- 主开发仓 -->
      <div class="detail-section">
        <div class="pane-head">
          <div class="pane-role role-main">主开发仓</div>
          <span v-if="mainStatus?.dirtyCount === 0" class="badge badge-ok">干净</span>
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
            未提交 {{ mainStatus.dirtyCount }}
          </button>
        </div>

        <div class="action-row">
          <button
            class="btn btn-sm btn-primary"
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
        </div>

        <div class="action-row">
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
            ▶ 启动 test 环境
          </button>
        </div>

        <div class="client-row">
          <span class="client-label">客户端:</span>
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

      <!-- 原型工作区（仅存在目录时显示） -->
      <div v-if="wt.mode !== 'missing'" class="detail-section detail-section-proto">
        <template v-if="wt.mode === 'single_worktree'">
          <div class="pane-head">
            <div class="pane-role role-proto">原型工作区 · 固定单目录</div>
            <span v-if="wt.status?.dirtyCount === 0" class="badge badge-ok">干净</span>
          </div>

          <div class="branch-row">
            <span
              class="branch-pill branch-pill-proto"
              title="点击复制分支名"
              @click="emit('copy-branch', wt.status?.branch)"
            >
              {{ wt.status?.branch || '未知' }}
            </span>
            <button
              v-if="wt.status?.dirtyCount > 0"
              class="btn btn-xs btn-warn"
              @click="emit('open-commit', wt.path)"
            >
              未提交 {{ wt.status.dirtyCount }}
            </button>
          </div>

          <div class="action-row">
            <button
              class="btn btn-sm btn-primary"
              @click="emit('open-branches', { repoPath: wt.path, isPrototype: true, title: `${displayName} · 原型工作区` })"
            >
              切换原型分支
            </button>
            <button class="btn btn-sm" @click="emit('pull', wt.path)">Pull</button>
          </div>

          <div class="action-row">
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
              ▶ 启动 test 环境
            </button>
          </div>

          <div class="client-row">
            <span class="client-label">客户端:</span>
            <button
              v-for="c in clients"
              :key="c.id"
              class="btn btn-xs btn-ghost"
              @click="emit('open-client', { clientId: c.id, targetPath: wt.path })"
            >
              {{ c.label }}
            </button>
          </div>
        </template>

        <template v-else-if="wt.mode === 'legacy_multi'">
          <div class="pane-head">
            <div class="pane-role role-proto">原型工作区 · 旧式多目录</div>
            <span class="badge badge-warn">{{ wt.legacyCount }} 个子目录</span>
          </div>
          <div class="notice-box notice-warn">
            改造后将固定为单一原型工作区，切分支不再产生新目录：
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
              Finder 查看
            </button>
          </div>
        </template>

        <template v-else-if="wt.mode === 'empty_dir'">
          <div class="pane-head">
            <div class="pane-role role-proto">原型工作区 · 空目录</div>
            <span class="badge">未绑定分支</span>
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
              Finder 查看
            </button>
          </div>
        </template>
      </div>
    </template>
  </aside>
</template>
