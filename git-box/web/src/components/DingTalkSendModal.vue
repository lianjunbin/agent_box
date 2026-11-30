<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  dingtalkConfig: { type: Object, required: true },
  context: { type: Object, default: () => ({}) }, // { jiraIssue, projectName, repoName, branch, items: [{ project, branch }] }
});

const emit = defineEmits(['close', 'toast']);

const webhooks = computed(() => props.dingtalkConfig?.webhooks || []);
const contacts = computed(() => props.dingtalkConfig?.contacts || []);

const templateType = ref('confirm'); // confirm | xiaoge | test
const selectedWebhookId = ref(webhooks.value[0]?.id || '');
const selectedContacts = ref(new Set());
const title = ref('');
const content = ref('');
const busy = ref(false);

function buildTemplateText(kind) {
  const ctx = props.context || {};
  const issue = ctx.jiraIssue;
  const jiraLine = issue
    ? `**Jira**：[${issue.key}](${issue.url}) ${issue.summary}${issue.sprintName ? `（${issue.sprintName}）` : ''}`
    : ctx.jiraKey
      ? `**Jira**：${ctx.jiraKey}`
      : '';

  const branchLines = Array.isArray(ctx.items) && ctx.items.length > 0
    ? ctx.items.map((i) => `- **${i.project}**（\`${i.repo}\`）：\`${i.branch}\``).join('\n')
    : ctx.projectName
      ? `- **${ctx.projectName}**（\`${ctx.repoName || ''}\`）：\`${ctx.branch || ''}\``
      : '';

  if (kind === 'xiaoge') {
    title.value = `@小哥 协作${issue?.key ? ` · ${issue.key}` : ''}`;
    return [
      `@小哥 请协助处理以下需求上下文：`,
      jiraLine,
      branchLines ? `**涉及项目与分支**：\n${branchLines}` : '',
      `**问题 / 诉求**：请补充具体问题...`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  if (kind === 'test') {
    title.value = `提测同步${issue?.key ? ` · ${issue.key}` : ''}`;
    return [
      `### 前端提测同步`,
      jiraLine,
      branchLines ? `**涉及项目与分支**：\n${branchLines}` : '',
      `**自测与说明**：已完成功能开发与自测，请测试同学验收。`,
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  title.value = `需求确认${issue?.key ? ` · ${issue.key}` : ''}`;
  const productHint = issue?.reporter ? `（产品/提单人：${issue.reporter}）` : '';
  return [
    `### 需求细节确认${productHint}`,
    jiraLine,
    branchLines ? `**当前开发分支**：\n${branchLines}` : '',
    `**待确认点**：\n1. `,
  ]
    .filter(Boolean)
    .join('\n\n');
}

watch(templateType, (val) => {
  content.value = buildTemplateText(val);
}, { immediate: true });

function toggleContact(name) {
  const next = new Set(selectedContacts.value);
  if (next.has(name)) next.delete(name);
  else next.add(name);
  selectedContacts.value = next;
}

function getSelectedAtMobiles() {
  return contacts.value
    .filter((c) => selectedContacts.value.has(c.name) && c.mobile)
    .map((c) => c.mobile);
}

function getPlainMessageWithMentions() {
  const names = Array.from(selectedContacts.value);
  const prefix = names
    .filter((n) => !content.value.includes(`@${n}`))
    .map((n) => `@${n}`)
    .join(' ');
  return prefix ? `${prefix} ${content.value}` : content.value;
}

async function sendViaWebhook() {
  if (!selectedWebhookId.value) {
    emit('toast', { msg: '请先在「Jira 与钉钉集成」中配置至少一个钉钉群 Webhook，或点击右侧「复制并打开本机钉钉」', type: 'error' });
    return;
  }
  busy.value = true;
  try {
    await api('/api/dingtalk/send', {
      method: 'POST',
      body: JSON.stringify({
        webhookId: selectedWebhookId.value,
        title: title.value.trim() || 'GitBox 协作通知',
        text: getPlainMessageWithMentions(),
        atMobiles: getSelectedAtMobiles(),
      }),
    });
    emit('toast', { msg: '已发送到钉钉群', type: 'ok' });
    emit('close');
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    busy.value = false;
  }
}

async function copyAndOpenDingTalk() {
  const text = getPlainMessageWithMentions();
  try {
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(text);
    }
    await api('/api/dingtalk/open-app', { method: 'POST' });
    emit('toast', { msg: '消息已复制并唤起本机钉钉，直接粘贴发送即可', type: 'ok' });
    emit('close');
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>钉钉协作通知</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div class="seg-tabs" style="grid-template-columns: repeat(3, 1fr)">
          <button type="button" class="seg-tab" :class="{ active: templateType === 'confirm' }" @click="templateType = 'confirm'">
            需求确认 (@产品)
          </button>
          <button type="button" class="seg-tab" :class="{ active: templateType === 'xiaoge' }" @click="templateType = 'xiaoge'">
            @小哥 协作
          </button>
          <button type="button" class="seg-tab" :class="{ active: templateType === 'test' }" @click="templateType = 'test'">
            提测同步
          </button>
        </div>

        <div v-if="contacts.length > 0" class="form-field">
          <label>@提及对象（点选自动加入提醒）</label>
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
          <label>发送到钉钉群（Webhook）</label>
          <select v-model="selectedWebhookId">
            <option v-for="w in webhooks" :key="w.id" :value="w.id">{{ w.name }}</option>
          </select>
        </div>

        <div class="form-field">
          <label>消息内容（支持 Markdown，可直接修改）</label>
          <textarea v-model="content" style="min-height: 150px; font-family: var(--mono); font-size: 12px" />
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn" @click="emit('close')">取消</button>
        <button class="btn btn-secondary" @click="copyAndOpenDingTalk">
          复制并打开本机钉钉
        </button>
        <button class="btn btn-primary" :disabled="busy || webhooks.length === 0" @click="sendViaWebhook">
          {{ busy ? '发送中...' : '发送到钉钉群' }}
        </button>
      </div>
    </div>
  </div>
</template>
