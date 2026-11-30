<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  repoPath: { type: String, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

// 完整复用团队 git-commit Skill 的 10 种【Type】规范
const COMMIT_TYPES = [
  { id: 'Feature', label: '【Feature】新功能' },
  { id: 'Bugfix', label: '【Bugfix】修缺陷' },
  { id: 'Optimize', label: '【Optimize】代码优化' },
  { id: 'Style', label: '【Style】样式/UI' },
  { id: 'Perf', label: '【Perf】性能优化' },
  { id: 'Test', label: '【Test】测试' },
  { id: 'Chore', label: '【Chore】杂项维护' },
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

    // 从分支名自动识别 Jira 单号与默认 Type
    const jiraMatch = branch.value.toUpperCase().match(/\b([A-Z]{2,10}-\d+)\b/);
    if (jiraMatch) {
      jiraKey.value = jiraMatch[1];
    }
    if (/^hotfix\//i.test(branch.value)) {
      commitType.value = 'Bugfix';
    } else if (/^feature\//i.test(branch.value)) {
      commitType.value = 'Feature';
    }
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

function resetPreview() {
  manualMessage.value = false;
  customMessage.value = generatedMessage.value;
}

async function submit(push) {
  const finalMsg = customMessage.value.trim();
  if (!finalMsg || /^【[A-Za-z]+】$/.test(finalMsg.split('\n').pop() || '')) {
    emit('toast', { msg: '请填写简洁的中文提交说明', type: 'error' });
    return;
  }
  busy.value = true;
  try {
    await api('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ repoPath: props.repoPath, message: finalMsg, push }),
    });
    emit('toast', { msg: push ? '已按规范提交并推送到远端' : '已按规范提交到本地仓库', type: 'ok' });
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
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>规范提交与推送 · {{ branch || '加载中' }}</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div v-if="loading" class="empty-state">正在读取变更状态...</div>
        <template v-else>
          <div class="form-field">
            <label>未提交文件（{{ files.length }} 个，点击 Diff 预览）</label>
            <div class="file-list">
              <div v-if="files.length === 0" class="empty-state" style="padding: 16px">
                当前工作区干净，无待提交改动。
              </div>
              <div v-for="f in files" :key="f.path" class="file-row">
                <span><strong>{{ f.status }}</strong> {{ f.path }}</span>
                <button class="btn btn-xs" @click="loadDiff(f.path)">Diff</button>
              </div>
            </div>
          </div>

          <pre v-if="showDiff" class="code-block">{{ diffText }}</pre>

          <!-- CC 团队提交规范构建器 -->
          <div class="form-field">
            <label>提交类型（复用 CC 团队规范，严禁混用 feat/fix）</label>
            <div class="action-row">
              <button
                v-for="t in COMMIT_TYPES"
                :key="t.id"
                type="button"
                class="chip"
                :class="{ active: commitType === t.id }"
                @click="commitType = t.id"
              >
                {{ t.label }}
              </button>
            </div>
          </div>

          <div class="form-grid-2">
            <div class="form-field">
              <label>中文简述（结尾无需句号）</label>
              <input v-model="subject" placeholder="例如：修复分页页码计算错误 / 新增渠道配置" />
            </div>
            <div class="form-field">
              <label>
                关联 Jira 单号（选【Bugfix】时自动生成首行 Fixed JIRA-xxx）
              </label>
              <input v-model="jiraKey" placeholder="自动从分支名识别，如 EP-21980" />
            </div>
          </div>

          <div class="form-field">
            <label>详细正文 Body（可选）</label>
            <textarea v-model="bodyText" style="min-height: 54px" placeholder="补充变更动机或关键点..." />
          </div>

          <div class="form-field">
            <div class="pane-head">
              <label>最终 Commit Message 预览（可直接微调）</label>
              <button v-if="manualMessage" class="btn btn-xs btn-ghost" @click="resetPreview">
                恢复自动生成
              </button>
            </div>
            <textarea
              v-model="customMessage"
              style="font-family: var(--mono); min-height: 76px"
              @input="manualMessage = true"
            />
          </div>
        </template>
      </div>

      <div class="modal-footer">
        <button class="btn" @click="emit('close')">关闭</button>
        <button class="btn btn-secondary" :disabled="files.length === 0 || busy" @click="submit(false)">
          仅提交 (Commit)
        </button>
        <button class="btn btn-primary" :disabled="files.length === 0 || busy" @click="submit(true)">
          提交并推送 (Commit &amp; Push)
        </button>
      </div>
    </div>
  </div>
</template>
