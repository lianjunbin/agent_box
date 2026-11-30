<script setup>
import { onMounted, ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  repoPath: { type: String, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

const loading = ref(true);
const branch = ref('');
const files = ref([]);
const diffText = ref('');
const showDiff = ref(false);
const message = ref('');
const busy = ref(false);

onMounted(async () => {
  try {
    const data = await api(`/api/git/status?repoPath=${encodeURIComponent(props.repoPath)}`);
    branch.value = data.status.branch || '';
    files.value = data.status.files || [];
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
  busy.value = true;
  try {
    await api('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ repoPath: props.repoPath, message: message.value.trim(), push }),
    });
    emit('toast', { msg: push ? '已提交并推送到远端' : '已提交到本地仓库', type: 'ok' });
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
        <h3>提交与推送 · {{ branch || '加载中' }}</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div v-if="loading" class="empty-state">正在读取变更状态...</div>
        <template v-else>
          <div class="form-field">
            <label>未提交文件（{{ files.length }} 个，点击 Diff 预览）</label>
            <div class="file-list">
              <div v-if="files.length === 0" class="empty-state" style="padding: 18px">
                当前工作区干净，无待提交改动。
              </div>
              <div v-for="f in files" :key="f.path" class="file-row">
                <span><strong>{{ f.status }}</strong> {{ f.path }}</span>
                <button class="btn btn-xs" @click="loadDiff(f.path)">Diff</button>
              </div>
            </div>
          </div>

          <pre v-if="showDiff" class="code-block">{{ diffText }}</pre>

          <div class="form-field">
            <label>Commit Message</label>
            <textarea v-model="message" placeholder="输入提交说明..." />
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
