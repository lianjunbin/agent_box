<script setup>
import { nextTick, onMounted, onUnmounted, ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  repoPath: { type: String, required: true },
});

const emit = defineEmits(['close', 'stopped', 'open-url', 'toast']);

const logs = ref([]);
const serverState = ref({ status: 'starting', running: true, url: null });
const preEl = ref(null);
let timer = null;

async function refreshLogs() {
  try {
    const data = await api(`/api/dev/logs?repoPath=${encodeURIComponent(props.repoPath)}`);
    logs.value = data.logs || [];
    serverState.value = data.state || serverState.value;
    await nextTick();
    if (preEl.value) {
      preEl.value.scrollTop = preEl.value.scrollHeight;
    }
  } catch {
    // ignore transient poll error
  }
}

async function stopServer() {
  try {
    await api('/api/dev/stop', {
      method: 'POST',
      body: JSON.stringify({ repoPath: props.repoPath }),
    });
    emit('toast', { msg: '已停止预览服务', type: 'ok' });
    await refreshLogs();
    emit('stopped');
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  }
}

onMounted(() => {
  refreshLogs();
  timer = setInterval(refreshLogs, 1500);
});

onUnmounted(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>test 预览服务日志 · {{ repoPath.split('/').pop() }}</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div class="branch-row">
          <span class="badge" :class="{ 'badge-ok': serverState.running }">
            状态：{{ serverState.status }}
          </span>
          <button
            v-if="serverState.url"
            class="btn btn-xs btn-ok"
            @click="emit('open-url', serverState.url)"
          >
            打开 {{ serverState.url }}
          </button>
        </div>
        <pre ref="preEl" class="code-block">{{ logs.join('\n') || '(暂无日志输出)' }}</pre>
      </div>

      <div class="modal-footer">
        <button class="btn btn-warn" @click="stopServer">停止服务</button>
        <button class="btn" @click="emit('close')">关闭</button>
      </div>
    </div>
  </div>
</template>
