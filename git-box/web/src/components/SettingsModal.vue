<script setup>
import { ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  config: { type: Object, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

const scanDirsText = ref((props.config.scanDirs || []).join('\n'));
const groupsText = ref((props.config.groups || []).join('\n'));
const busy = ref(false);

async function save() {
  busy.value = true;
  try {
    const scanDirs = scanDirsText.value.split('\n').map((s) => s.trim()).filter(Boolean);
    const groups = groupsText.value.split('\n').map((s) => s.trim()).filter(Boolean);
    await api('/api/config/settings', {
      method: 'POST',
      body: JSON.stringify({ scanDirs, groups }),
    });
    emit('toast', { msg: '设置已保存', type: 'ok' });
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
        <h3>扫描目录与分组设置</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div class="form-field">
          <label>本地仓库扫描目录（每行一个路径）</label>
          <textarea v-model="scanDirsText" />
        </div>
        <div class="form-field">
          <label>业务分组列表（每行一个分组名）</label>
          <textarea v-model="groupsText" />
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy" @click="save">保存并重新扫描</button>
      </div>
    </div>
  </div>
</template>
