<script setup>
import { ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  repoPath: { type: String, required: true },
  initialBase: { type: String, default: '' },
});

const emit = defineEmits(['close', 'done', 'toast']);

const name = ref('');
const base = ref(props.initialBase);
const busy = ref(false);

async function submit() {
  busy.value = true;
  try {
    await api('/api/git/create-branch', {
      method: 'POST',
      body: JSON.stringify({
        repoPath: props.repoPath,
        name: name.value.trim(),
        base: base.value.trim(),
      }),
    });
    emit('toast', { msg: `已创建并切换到 ${name.value.trim()}`, type: 'ok' });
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
        <h3>新建并切换分支</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div class="form-field">
          <label>新分支名称</label>
          <input v-model="name" placeholder="例如 feature/pix-14305-demo" autofocus />
        </div>
        <div class="form-field">
          <label>基于基线（留空则基于当前 HEAD）</label>
          <input v-model="base" placeholder="例如 master / origin/master" />
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy" @click="submit">创建并切换</button>
      </div>
    </div>
  </div>
</template>
