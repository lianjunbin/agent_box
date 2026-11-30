<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  mainRepoPath: { type: String, required: true },
  worktreesDir: { type: String, required: true },
  name: { type: String, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

const loading = ref(true);
const entries = ref([]);
const confirmedDirty = ref(false);
const busy = ref(false);

const hasDirty = computed(() => entries.value.some((e) => e.dirtyCount > 0));

onMounted(async () => {
  try {
    const data = await api(
      `/api/worktree/inspect?mainRepoPath=${encodeURIComponent(props.mainRepoPath)}&worktreesDir=${encodeURIComponent(props.worktreesDir)}`
    );
    entries.value = data.inspection?.entries || [];
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
    emit('close');
  } finally {
    loading.value = false;
  }
});

async function migrate() {
  busy.value = true;
  try {
    await api('/api/worktree/migrate', {
      method: 'POST',
      body: JSON.stringify({
        mainRepoPath: props.mainRepoPath,
        worktreesDir: props.worktreesDir,
        force: hasDirty.value,
      }),
    });
    emit('toast', { msg: `${props.name} 已成功改造为固定单目录原型工作区`, type: 'ok' });
    emit('done');
  } catch (err) {
    emit('toast', { msg: `改造失败：${err.message}`, type: 'error' });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>改造为单一固定原型工作区 · {{ name }}</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div v-if="loading" class="empty-state">正在扫描旧子目录与未提交改动...</div>
        <template v-else>
          <div class="notice-box" :class="hasDirty ? 'notice-warn' : 'notice-muted'">
            <template v-if="hasDirty">
              以下旧子目录中存在未提交改动！清理改造会删除这些旧子目录，并在原路径新建唯一的固定原型工作区（绝不触碰主开发仓）。
            </template>
            <template v-else>
              共发现 {{ entries.length }} 个旧子目录，均无未提交改动。确认后将清理这些子目录并重建为单一固定原型工作区（绝不触碰主开发仓）。
            </template>
          </div>

          <div class="file-list">
            <div v-if="entries.length === 0" class="empty-state" style="padding: 14px">
              目录为空，可直接重建为固定单工作区。
            </div>
            <div v-for="e in entries" :key="e.path" class="file-row">
              <span>
                {{ e.name }}
                <small style="color: var(--text-muted)">({{ e.branch || '非Git目录' }})</small>
              </span>
              <span v-if="e.dirtyCount > 0" class="badge badge-danger">未提交改动 {{ e.dirtyCount }}</span>
              <span v-else class="badge badge-ok">干净</span>
            </div>
          </div>

          <label v-if="hasDirty" class="toggle-row">
            <input v-model="confirmedDirty" type="checkbox" />
            <span>我已确认上述旧子目录改动不需要保留，允许强制清理并改造</span>
          </label>
        </template>
      </div>

      <div class="modal-footer">
        <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button
          class="btn btn-danger"
          :disabled="loading || busy || (hasDirty && !confirmedDirty)"
          @click="migrate"
        >
          {{ busy ? '改造中...' : '确认清理并改造为单工作区' }}
        </button>
      </div>
    </div>
  </div>
</template>
