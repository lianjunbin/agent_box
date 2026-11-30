<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  repoPath: { type: String, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

const PRIMARY_TYPES = [
  { id: 'Feature', label: '新功能' },
  { id: 'Bugfix', label: '修 Bug' },
  { id: 'Optimize', label: '优化' },
  { id: 'Style', label: '样式' },
  { id: 'Chore', label: '杂项' },
];

const MORE_TYPES = [
  { id: 'Perf', label: '【Perf】性能优化' },
  { id: 'Test', label: '【Test】测试' },
  { id: 'Build', label: '【Build】构建变更' },
  { id: 'Docs', label: '【Docs】文档' },
  { id: 'Revert', label: '【Revert】回滚' },
];

const loading = ref(true);
const branch = ref('');
const files = ref([]);
const diffText = ref('');
const showDiff = ref(false);

const commitType = ref('Feature');
const jiraKey = ref('');
const subject = ref('');
const bodyText = ref('');
const showMoreOptions = ref(false);
const customMessage = ref('');
const manualMessage = ref(false);
const busy = ref(false);

const generatedMessage = computed(() => {
  const cleanSubject = subject.value.trim().replace(/[。.]$/, '');
  const lines = [];
  const cleanJira = jiraKey.value.trim().toUpperCase().replace(/^JIRA-/, '');
  if (commitType.value === 'Bugfix' && cleanJira) {
    lines.push(`Fixed JIRA-${cleanJira}`);
  }
  lines.push(`【${commitType.value}】${cleanSubject}`);
  const body = bodyText.value.trim();
  if (body) {
    lines.push('');
    lines.push(body);
  }
  return lines.join('\n');
});

watch(generatedMessage, (val) => {
  if (!manualMessage.value) {
    customMessage.value = val;
  }
}, { immediate: true });

onMounted(async () => {
  try {
    const data = await api(`/api/git/status?repoPath=${encodeURIComponent(props.repoPath)}`);
    branch.value = data.status.branch || '';
    files.value = data.status.files || [];

    const jiraMatch = branch.value.toUpperCase().match(/\b([A-Z]{2,10}-\d+)\b/);
    if (jiraMatch) jiraKey.value = jiraMatch[1];
    if (/^hotfix\//i.test(branch.value)) commitType.value = 'Bugfix';
    else if (/^feature\//i.test(branch.value)) commitType.value = 'Feature';
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
    emit('close');
  } finally {
    loading.value = false;
  }
});

async function loadDiff(filePath) {
  showDiff.value = true;
  diffText.value = '加载 Diff 中...';
  try {
    const data = await api(
      `/api/git/diff?repoPath=${encodeURIComponent(props.repoPath)}&filePath=${encodeURIComponent(filePath)}`
    );
    diffText.value = data.diff || '(新文件或无文本差异)';
  } catch (err) {
    diffText.value = `加载失败: ${err.message}`;
  }
}

async function submit(push) {
  const finalMsg = customMessage.value.trim();
  if (!finalMsg || /^【[A-Za-z]+】$/.test(finalMsg.split('\n').pop() || '')) {
    emit('toast', { msg: '请填写一句中文提交说明', type: 'error' });
    return;
  }
  busy.value = true;
  try {
    await api('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ repoPath: props.repoPath, message: finalMsg, push }),
    });
    emit('toast', { msg: push ? '已提交并推送到远端' : '已提交到本地', type: 'ok' });
    emit('done');
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>提交代码 · {{ branch || '加载中' }}</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div v-if="loading" class="empty-state">正在读取改动文件...</div>
        <template v-else>
          <!-- 1. 变更文件 -->
          <div class="form-field">
            <label>待提交改动（{{ files.length }} 个文件）</label>
            <div class="file-list" style="max-height: 135px">
              <div v-if="files.length === 0" class="empty-state" style="padding: 14px">
                当前工作区干净，无需提交。
              </div>
              <div v-for="f in files" :key="f.path" class="file-row">
                <span><strong>{{ f.status }}</strong> {{ f.path }}</span>
                <button class="btn btn-xs" @click="loadDiff(f.path)">看差异</button>
              </div>
            </div>
          </div>

          <pre v-if="showDiff" class="code-block" style="max-height: 180px">{{ diffText }}</pre>

          <!-- 2. 选类型 + 写一句话 -->
          <div class="form-field">
            <label>提交类型（CC 规范）</label>
            <div class="action-row">
              <button
                v-for="t in PRIMARY_TYPES"
                :key="t.id"
                type="button"
                class="chip"
                :class="{ active: commitType === t.id }"
                @click="commitType = t.id"
              >
                【{{ t.id }}】{{ t.label }}
              </button>
              <select
                class="cat-select"
                :value="MORE_TYPES.some((m) => m.id === commitType) ? commitType : ''"
                @change="$event.target.value && (commitType = $event.target.value)"
              >
                <option value="">更多类型...</option>
                <option v-for="m in MORE_TYPES" :key="m.id" :value="m.id">{{ m.label }}</option>
              </select>
            </div>
          </div>

          <div class="form-field">
            <label>提交说明</label>
            <input
              v-model="subject"
              placeholder="一句话描述改了什么（如：修复分页页码计算错误）"
              autofocus
              @keyup.enter="files.length > 0 && submit(false)"
            />
          </div>

          <!-- 仅 Bugfix 时展示关联 Jira 单号（自动从分支名带出） -->
          <div v-if="commitType === 'Bugfix'" class="form-field">
            <label>关联 Jira Bug 单号（自动生成首行 Fixed JIRA-xxx）</label>
            <input v-model="jiraKey" placeholder="如 EP-21980（留空则不加首行）" />
          </div>

          <!-- 简洁预览条 -->
          <div class="commit-preview-bar">
            <div class="pane-head">
              <span class="section-caption">规范预览</span>
              <button type="button" class="btn btn-xs btn-ghost" @click="showMoreOptions = !showMoreOptions">
                {{ showMoreOptions ? '收起正文/编辑' : '+ 补充正文或手改' }}
              </button>
            </div>
            <pre v-if="!showMoreOptions" class="commit-preview-text">{{ customMessage }}</pre>
            <template v-else>
              <textarea
                v-model="bodyText"
                style="min-height: 52px; margin-top: 6px"
                placeholder="可选：补充详细说明 Body..."
              />
              <textarea
                v-model="customMessage"
                style="font-family: var(--mono); min-height: 68px; margin-top: 6px"
                @input="manualMessage = true"
              />
            </template>
          </div>
        </template>
      </div>

      <div class="modal-footer">
        <button class="btn" @click="emit('close')">关闭</button>
        <button class="btn btn-secondary" :disabled="files.length === 0 || busy" @click="submit(false)">
          仅提交到本地
        </button>
        <button class="btn btn-primary" :disabled="files.length === 0 || busy" @click="submit(true)">
          提交并推送到远端
        </button>
      </div>
    </div>
  </div>
</template>
