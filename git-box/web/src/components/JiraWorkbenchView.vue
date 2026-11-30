<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  dingtalkConfig: { type: Object, required: true },
  clients: { type: Array, required: true },
  jiraReady: { type: Boolean, default: false },
});

const emit = defineEmits([
  'toast',
  'open-url',
  'open-client',
  'open-integrations',
  'create-for-jira',
  'checkout',
]);

const RECENT_KEY = 'gitbox_recent_jira_keys';
function loadRecentKeys() {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const arr = JSON.parse(raw || '[]');
    return Array.isArray(arr) ? arr.slice(0, 8) : [];
  } catch {
    return [];
  }
}

const jiraInput = ref('');
const recentKeys = ref(loadRecentKeys());
const loading = ref(false);
const errorMsg = ref('');
const issue = ref(null);
const branchMatches = ref([]);
const previewImage = ref(null); // { url, filename }

// 右侧 @小哥 & 钉钉协作状态
const mode = ref('analyze'); // analyze | bug | confirm | test
const webhooks = computed(() => props.dingtalkConfig?.webhooks || []);
const contacts = computed(() => props.dingtalkConfig?.contacts || []);
const selectedWebhookId = ref(webhooks.value[0]?.id || '');
const selectedContacts = ref(new Set(['小哥']));
const messageText = ref('');
const sending = ref(false);

watch(webhooks, (list) => {
  if (!selectedWebhookId.value && list.length > 0) {
    selectedWebhookId.value = list[0].id;
  }
}, { immediate: true });

function saveRecentKey(key) {
  const next = [key, ...recentKeys.value.filter((k) => k !== key)].slice(0, 8);
  recentKeys.value = next;
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
}

function buildAnalysisMessage() {
  if (!issue.value) return '';
  const it = issue.value;
  const desc = it.description
    ? (it.description.length > 900 ? `${it.description.slice(0, 900)}\n...(已截断)` : it.description)
    : '（该 Jira 单暂无正文描述）';
  const subLines = (it.subtasks || [])
    .map((s) => `- ${s.key} [${s.status}] ${s.summary}`)
    .join('\n');
  const repoLines = (branchMatches.value || [])
    .map((m) => `- ${m.project.alias || m.project.name}（${m.project.name}）：${m.branches.map((b) => b.name).slice(0, 2).join(', ')}`)
    .join('\n');

  if (mode.value === 'analyze') {
    return [
      `@小哥 请帮我分析以下 Jira 需求，给出前端改动范围、边界与风险点、接口联调关注点以及任务拆解建议：`,
      `【Jira】${it.key} ${it.summary}`,
      it.url ? `【链接】${it.url}` : '',
      it.sprintName ? `【Sprint】${it.sprintName}（状态：${it.status}）` : `【状态】${it.status}`,
      `【需求正文】\n${desc}`,
      subLines ? `【子任务清单】\n${subLines}` : '',
      repoLines ? `【已匹配代码仓与分支】\n${repoLines}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (mode.value === 'bug') {
    return [
      `@小哥 请帮我分析这个缺陷单的可能根因、排查路径与回归要点：`,
      `【Jira】${it.key} ${it.summary}`,
      it.url ? `【链接】${it.url}` : '',
      `【问题描述】\n${desc}`,
      repoLines ? `【涉及代码仓】\n${repoLines}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (mode.value === 'confirm') {
    return [
      `【需求细节确认】${it.reporter ? `（提单人：${it.reporter}）` : ''}`,
      `Jira：${it.key} ${it.summary}`,
      it.url ? `链接：${it.url}` : '',
      `待确认问题：\n1. `,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `【前端提测同步】${it.key} ${it.summary}`,
    it.url ? `链接：${it.url}` : '',
    repoLines ? `涉及项目与分支：\n${repoLines}` : '',
    `已完成开发与自测，请测试同学验收。`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

watch([issue, branchMatches, mode], () => {
  messageText.value = buildAnalysisMessage();
});

async function fetchJiraAndBranches(inputOverride = null) {
  const raw = String(inputOverride ?? jiraInput.value).trim();
  if (!raw) {
    emit('toast', { msg: '请输入 Jira 单号（如 EP-21980）或粘贴 Jira 链接', type: 'error' });
    return;
  }
  jiraInput.value = raw;
  loading.value = true;
  errorMsg.value = '';
  try {
    const [issueRes, branchRes] = await Promise.all([
      api(`/api/jira/issue?key=${encodeURIComponent(raw)}`),
      api(`/api/git/search-branches?q=${encodeURIComponent(raw)}`).catch(() => ({ matches: [] })),
    ]);
    issue.value = issueRes.issue;
    branchMatches.value = branchRes.matches || [];
    if (issue.value?.key) {
      saveRecentKey(issue.value.key);
    }
    mode.value = issue.value?.isBug ? 'bug' : 'analyze';
  } catch (err) {
    errorMsg.value = err.message;
    issue.value = null;
    branchMatches.value = [];
  } finally {
    loading.value = false;
  }
}

function toggleContact(name) {
  const next = new Set(selectedContacts.value);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  selectedContacts.value = next;
}

function getFinalMessage() {
  const names = Array.from(selectedContacts.value);
  const missing = names.filter((n) => !messageText.value.includes(`@${n}`)).map((n) => `@${n}`);
  return missing.length > 0 ? `${missing.join(' ')} ${messageText.value}` : messageText.value;
}

async function copyAndOpenDingTalk() {
  if (!messageText.value.trim()) return;
  try {
    await api('/api/dingtalk/open-app', {
      method: 'POST',
      body: JSON.stringify({ text: getFinalMessage() }),
    });
    emit('toast', { msg: '分析指令已写入剪贴板并唤起本机钉钉，直接 Cmd+V 粘贴发给 @小哥 即可', type: 'ok' });
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  }
}

async function sendToDingTalkGroup() {
  if (!selectedWebhookId.value) {
    emit('toast', { msg: '尚未配置钉钉群 Webhook，可直接点「复制并打开本机钉钉」', type: 'error' });
    return;
  }
  sending.value = true;
  try {
    const atMobiles = contacts.value
      .filter((c) => selectedContacts.value.has(c.name) && c.mobile)
      .map((c) => c.mobile);
    await api('/api/dingtalk/send', {
      method: 'POST',
      body: JSON.stringify({
        webhookId: selectedWebhookId.value,
        title: `${issue.value?.key || 'Jira'} · @小哥 需求分析`,
        text: getFinalMessage(),
        atMobiles,
      }),
    });
    emit('toast', { msg: '已发送到钉钉群', type: 'ok' });
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    sending.value = false;
  }
}
</script>

<template>
  <div class="jira-workbench">
    <!-- 顶部抓取栏 -->
    <header class="topbar">
      <div class="search-box search-box-flex">
        <input
          v-model="jiraInput"
          type="search"
          placeholder="输入 Jira 单号（如 EP-21980）或粘贴完整 Jira 链接，抓取需求正文并让 @小哥 分析..."
          @keyup.enter="fetchJiraAndBranches()"
        />
        <button class="btn btn-primary" :disabled="loading" @click="fetchJiraAndBranches()">
          {{ loading ? '抓取中...' : '抓取 Jira 需求' }}
        </button>
      </div>
      <div class="topbar-actions">
        <button class="btn btn-secondary" @click="emit('open-integrations')">
          {{ jiraReady ? '集成设置 (已通)' : '配置 Jira / 钉钉' }}
        </button>
      </div>
    </header>

    <!-- 最近抓取快捷记录 -->
    <section v-if="recentKeys.length > 0" class="filter-bar">
      <span class="filter-label">最近查看：</span>
      <button
        v-for="k in recentKeys"
        :key="k"
        class="chip"
        :class="{ active: issue?.key === k }"
        @click="fetchJiraAndBranches(k)"
      >
        {{ k }}
      </button>
    </section>

    <!-- 主体左右分栏 -->
    <div class="workspace-split">
      <!-- 左侧：Jira 完整详情 + 子任务 + 关联仓库分支 -->
      <section class="jira-wb-left">
        <div v-if="loading" class="empty-state">正在从 Jira 抓取需求详情与关联仓库分支...</div>

        <div v-else-if="errorMsg" class="detail-section" style="margin: 16px">
          <div class="notice-box notice-warn">{{ errorMsg }}</div>
          <div class="action-row">
            <button class="btn btn-sm btn-primary" @click="emit('open-integrations')">检查 Jira 集成配置</button>
          </div>
        </div>

        <div v-else-if="!issue" class="empty-state" style="padding: 80px 24px">
          <div style="font-size: 15px; font-weight: 600; color: var(--text); margin-bottom: 8px">
            Jira 需求读取 &amp; @小哥 分析工作台
          </div>
          <div>在上方粘贴 Jira 链接或输入单号（如 <code>EP-21980</code>），即可抓取完整需求正文、子任务与本地分支，并在右侧一键 @小哥 进行需求分析。</div>
        </div>

        <div v-else class="jira-wb-cards">
          <!-- 1. 单据概览 -->
          <div class="detail-section">
            <div class="pane-head">
              <div class="action-row">
                <span class="badge" :class="issue.isBug ? 'badge-danger' : 'badge-group'">
                  {{ issue.issueType || 'Jira' }}
                </span>
                <span class="badge badge-group">{{ issue.key }}</span>
                <span class="badge badge-ok">{{ issue.status }}</span>
                <span v-if="issue.priority" class="badge">{{ issue.priority }}</span>
              </div>
              <div class="action-row">
                <button
                  class="btn btn-xs btn-primary"
                  @click="emit('create-for-jira', { jira: issue.key, paths: branchMatches.map((m) => m.project.mainRepo.path) })"
                >
                  + 按此单建分支
                </button>
                <button v-if="issue.url" class="btn btn-xs" @click="emit('open-url', issue.url)">
                  浏览器打开 ↗
                </button>
              </div>
            </div>

            <div class="detail-title" style="font-size: 16px">{{ issue.summary }}</div>

            <div class="jira-issue-meta">
              <span v-if="issue.sprintName">
                Sprint：<strong>{{ issue.sprintName }}</strong>
                <span v-if="issue.sprintDate" class="badge badge-ok" style="margin-left: 4px">{{ issue.sprintDate }}</span>
              </span>
              <span v-if="issue.assignee">经办人：{{ issue.assignee }}</span>
              <span v-if="issue.reporter">报告人：{{ issue.reporter }}</span>
            </div>
          </div>

          <!-- 2. 需求正文描述 + 截图附件 -->
          <div class="detail-section">
            <div class="section-caption">需求正文描述</div>
            <pre v-if="issue.description" class="jira-desc-box">{{ issue.description }}</pre>
            <div v-else class="history-empty">该 Jira 单暂无正文描述（具体细节可能在子任务或评论中）</div>

            <template v-if="issue.attachments?.length">
              <div class="section-caption" style="margin-top: 6px">
                截图与附件（{{ issue.attachments.length }} 个，点击图片可放大）
              </div>
              <div class="jira-att-grid">
                <div
                  v-for="att in issue.attachments"
                  :key="att.id"
                  class="jira-att-card"
                >
                  <img
                    v-if="att.isImage"
                    class="jira-att-img"
                    :src="`/api/jira/attachment?id=${encodeURIComponent(att.id)}`"
                    :alt="att.filename"
                    @click="previewImage = { url: `/api/jira/attachment?id=${encodeURIComponent(att.id)}`, filename: att.filename }"
                  />
                  <div v-else class="jira-att-file">
                    <span>📎 {{ att.filename }}</span>
                    <button
                      v-if="issue.url"
                      class="btn btn-xs"
                      @click="emit('open-url', issue.url)"
                    >
                      去 Jira 查看
                    </button>
                  </div>
                  <div v-if="att.isImage" class="jira-att-caption" :title="att.filename">{{ att.filename }}</div>
                </div>
              </div>
            </template>
          </div>

          <!-- 3. 子任务清单 -->
          <div class="detail-section">
            <div class="section-caption">子任务清单（{{ issue.subtasks?.length || 0 }} 个）</div>
            <div v-if="!issue.subtasks?.length" class="history-empty">无子任务</div>
            <div v-else class="file-list" style="max-height: 220px">
              <div v-for="st in issue.subtasks" :key="st.key" class="file-row">
                <span style="font-family: var(--sans)">
                  <strong style="font-family: var(--mono); color: var(--primary)">{{ st.key }}</strong>
                  {{ st.summary }}
                </span>
                <span
                  class="badge"
                  :class="st.status.includes('完成') ? 'badge-ok' : st.status.includes('开发') ? 'badge-group' : ''"
                >
                  {{ st.status }}
                </span>
              </div>
            </div>
          </div>

          <!-- 4. 关联本地项目与分支 -->
          <div class="detail-section">
            <div class="section-caption">关联的本地项目与分支（命中 {{ branchMatches.length }} 个项目）</div>
            <div v-if="branchMatches.length === 0" class="history-empty">
              本地暂未匹配到包含 {{ issue.key }} 的分支，可点击上方「+ 按此单建分支」创建。
            </div>
            <div v-else class="jira-match-list">
              <div v-for="m in branchMatches" :key="m.project.key" class="jira-match-card">
                <div class="jira-match-head">
                  <div class="action-row">
                    <span class="row-alias">{{ m.project.alias || m.project.name }}</span>
                    <span class="badge badge-group">{{ m.project.group }}</span>
                  </div>
                  <div class="action-row">
                    <button
                      v-for="c in clients.slice(0, 3)"
                      :key="c.id"
                      class="btn btn-xs btn-ghost"
                      @click="emit('open-client', { clientId: c.id, targetPath: m.project.mainRepo.path })"
                    >
                      {{ c.label }}
                    </button>
                  </div>
                </div>
                <div class="jira-branch-rows">
                  <div v-for="b in m.branches" :key="b.fullRef" class="jira-branch-row">
                    <span class="branch-chip">{{ b.name }}</span>
                    <button
                      class="btn btn-xs btn-primary"
                      :disabled="b.isCurrent"
                      @click="emit('checkout', {
                        repoPath: m.project.mainRepo.path,
                        branch: b.name,
                        isRemote: b.isRemote,
                        isPrototype: false,
                        title: `${m.project.alias || m.project.name} · 主开发仓`
                      })"
                    >
                      {{ b.isCurrent ? '当前分支' : '切到主仓' }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 右侧：@小哥 需求分析 & 钉钉直达面板 -->
      <aside class="detail-panel" style="width: 430px">
        <div class="detail-head">
          <div>
            <div class="detail-title">@小哥 需求分析与钉钉</div>
            <div class="detail-sub">自动携带当前 Jira 正文与分支上下文</div>
          </div>
        </div>

        <div class="detail-section">
          <div class="section-caption">选择协作模式</div>
          <div class="action-row">
            <button type="button" class="chip" :class="{ active: mode === 'analyze' }" @click="mode = 'analyze'">
              @小哥 分析需求
            </button>
            <button type="button" class="chip" :class="{ active: mode === 'bug' }" @click="mode = 'bug'">
              @小哥 排查 Bug
            </button>
            <button type="button" class="chip" :class="{ active: mode === 'confirm' }" @click="mode = 'confirm'">
              @产品 需求确认
            </button>
            <button type="button" class="chip" :class="{ active: mode === 'test' }" @click="mode = 'test'">
              提测同步
            </button>
          </div>
        </div>

        <div class="detail-section">
          <div v-if="contacts.length > 0" class="form-field">
            <label>@提及对象</label>
            <div class="action-row">
              <button
                v-for="c in contacts"
                :key="c.name"
                type="button"
                class="chip"
                :class="{ active: selectedContacts.has(c.name) }"
                @click="toggleContact(c.name)"
              >
                @{{ c.name }}<span v-if="c.role" style="opacity: 0.7">({{ c.role }})</span>
              </button>
            </div>
          </div>

          <div v-if="webhooks.length > 0" class="form-field">
            <label>目标钉钉群（Webhook）</label>
            <select v-model="selectedWebhookId">
              <option v-for="w in webhooks" :key="w.id" :value="w.id">{{ w.name }}</option>
            </select>
          </div>

          <div class="form-field">
            <label>发送给 @小哥 / 钉钉的消息内容（可直接编辑）</label>
            <textarea
              v-model="messageText"
              style="min-height: 240px; font-family: var(--mono); font-size: 12px"
              placeholder="先在左侧抓取一个 Jira 单据，这里会自动生成发给 @小哥 的完整分析指令..."
            />
          </div>

          <div class="action-row">
            <button
              class="btn btn-primary"
              style="flex: 1; justify-content: center"
              :disabled="!messageText.trim()"
              @click="copyAndOpenDingTalk"
            >
              复制并打开本机钉钉 (@小哥)
            </button>
            <button
              v-if="webhooks.length > 0"
              class="btn btn-secondary"
              :disabled="sending || !messageText.trim()"
              @click="sendToDingTalkGroup"
            >
              {{ sending ? '发送中...' : '发到钉钉群' }}
            </button>
          </div>
        </div>
      </aside>
    </div>

    <!-- 图片大图灯箱 -->
    <div v-if="previewImage" class="modal-backdrop" @click.self="previewImage = null">
      <div class="modal modal-wide" style="max-width: 92vw">
        <div class="modal-header">
          <h3>{{ previewImage.filename }}</h3>
          <button class="icon-btn" @click="previewImage = null">✕</button>
        </div>
        <div class="modal-body" style="align-items: center; background: #111827">
          <img :src="previewImage.url" :alt="previewImage.filename" style="max-width: 100%; max-height: 74vh; border-radius: 6px" />
        </div>
      </div>
    </div>
  </div>
</template>
