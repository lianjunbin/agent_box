<script setup>
defineProps({
  query: { type: String, required: true },
  jiraKey: { type: String, default: '' },
  jiraIssue: { type: Object, default: null },
  jiraError: { type: String, default: '' },
  jiraLoading: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  matches: { type: Array, required: true },
  clients: { type: Array, required: true },
});

const emit = defineEmits([
  'close',
  'refresh-after-fetch',
  'checkout',
  'open-client',
  'open-url',
  'select-project',
  'create-for-jira',
  'open-dingtalk',
  'open-integrations',
]);
</script>

<template>
  <section class="jira-search-panel">
    <div class="jira-search-head">
      <div class="jira-search-title">
        <strong>跨项目分支检索</strong>
        <span class="badge badge-group">{{ jiraKey || query }}</span>
        <span v-if="loading" class="jira-search-sub">正在扫描全仓本地与远端分支...</span>
        <span v-else class="jira-search-sub">
          命中 <strong>{{ matches.length }}</strong> 个项目
        </span>
      </div>
      <div class="detail-head-actions">
        <button
          class="btn btn-xs"
          @click="emit('open-dingtalk', {
            jiraIssue,
            jiraKey,
            items: matches.map((m) => ({
              project: m.project.alias || m.project.name,
              repo: m.project.name,
              branch: m.branches[0]?.name || ''
            }))
          })"
        >
          钉钉协作
        </button>
        <button
          v-if="jiraKey"
          class="btn btn-xs btn-primary"
          @click="emit('create-for-jira', jiraKey)"
        >
          + 为 {{ jiraKey }} 建分支
        </button>
        <button class="btn btn-xs" :disabled="loading" @click="emit('refresh-after-fetch')">
          同步后重查
        </button>
        <button class="icon-btn" title="收起检索结果" @click="emit('close')">✕</button>
      </div>
    </div>

    <!-- Jira 单据详情卡片 -->
    <div v-if="jiraKey" class="jira-issue-card">
      <div v-if="jiraLoading" class="jira-search-sub">正在读取 Jira {{ jiraKey }} 详情...</div>
      <div v-else-if="jiraIssue" class="jira-issue-content">
        <div class="jira-issue-top">
          <span class="badge" :class="jiraIssue.isBug ? 'badge-danger' : 'badge-group'">
            {{ jiraIssue.issueType || 'Jira' }}
          </span>
          <strong class="jira-issue-summary">{{ jiraIssue.summary }}</strong>
          <span class="badge badge-ok">{{ jiraIssue.status }}</span>
          <button v-if="jiraIssue.url" class="btn btn-xs btn-ghost" @click="emit('open-url', jiraIssue.url)">
            打开 Jira ↗
          </button>
        </div>
        <div class="jira-issue-meta">
          <span v-if="jiraIssue.sprintName">Sprint：<strong>{{ jiraIssue.sprintName }}</strong></span>
          <span v-if="jiraIssue.assignee">经办人：{{ jiraIssue.assignee }}</span>
          <span v-if="jiraIssue.reporter">报告人：{{ jiraIssue.reporter }}</span>
          <span v-if="jiraIssue.subtasks?.length">子任务：{{ jiraIssue.subtasks.length }} 个</span>
        </div>
      </div>
      <div v-else-if="jiraError" class="jira-issue-err">
        <span>{{ jiraError }}</span>
        <button class="btn btn-xs" @click="emit('open-integrations')">去配置 Jira Token</button>
      </div>
    </div>

    <div v-if="!loading && matches.length === 0" class="jira-search-empty">
      本地与已同步的远端分支中未找到包含 <code>{{ jiraKey || query }}</code> 的分支。
      可以点击右上角「Fetch 后重查」拉取最新远端分支，或点「为 {{ jiraKey || query }} 建分支」。
    </div>

    <div v-else-if="matches.length > 0" class="jira-match-list">
      <div v-for="item in matches" :key="item.project.key" class="jira-match-card">
        <div class="jira-match-head">
          <div class="jira-match-proj" @click="emit('select-project', item.project.key)">
            <span class="row-alias">{{ item.project.alias || item.project.name }}</span>
            <span class="badge badge-group">{{ item.project.group }}</span>
            <span class="card-repo-name">{{ item.project.name }}</span>
          </div>
          <div class="action-row">
            <button
              v-for="c in clients.slice(0, 3)"
              :key="c.id"
              class="btn btn-xs btn-ghost"
              @click="emit('open-client', { clientId: c.id, targetPath: item.project.mainRepo.path })"
            >
              {{ c.label }}
            </button>
          </div>
        </div>

        <div class="jira-branch-rows">
          <div v-for="b in item.branches" :key="b.fullRef" class="jira-branch-row">
            <div class="branch-meta">
              <div class="branch-name-line">
                <span>{{ b.name }}</span>
                <span v-if="b.isCurrent" class="badge badge-ok">当前</span>
                <span v-if="b.isPrototypeBranch" class="badge badge-proto">原型</span>
                <span v-if="b.isRemote" class="badge">远端</span>
                <span v-else class="badge badge-group">本地</span>
              </div>
              <div class="branch-subject">{{ b.relativeDate }} · {{ b.subject }}</div>
            </div>
            <div class="action-row" style="flex-shrink: 0">
              <button
                class="btn btn-xs btn-primary"
                :disabled="b.isCurrent"
                @click="emit('checkout', {
                  repoPath: item.project.mainRepo.path,
                  branch: b.name,
                  isRemote: b.isRemote,
                  isPrototype: false,
                  title: `${item.project.alias || item.project.name} · 主开发仓`
                })"
              >
                切到主仓
              </button>
              <button
                v-if="item.project.prototypeWorktree.mode === 'single_worktree'"
                class="btn btn-xs"
                @click="emit('checkout', {
                  repoPath: item.project.prototypeWorktree.path,
                  branch: b.name,
                  isRemote: b.isRemote,
                  isPrototype: true,
                  title: `${item.project.alias || item.project.name} · 原型工作区`
                })"
              >
                切到原型仓
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
