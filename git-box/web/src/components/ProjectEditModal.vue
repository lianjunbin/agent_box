<script setup>
import { ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  project: { type: Object, required: true },
  groups: { type: Array, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

const alias = ref(props.project.alias || '');
const group = ref(props.project.group || '其他');
const subGroup = ref(props.project.subGroup || '');
const devScript = ref(props.project.devScript || '');
const hidden = ref(Boolean(props.project.hidden));
const busy = ref(false);

async function save() {
  busy.value = true;
  try {
    await api('/api/config/project', {
      method: 'POST',
      body: JSON.stringify({
        projectKey: props.project.key,
        patch: {
          alias: alias.value.trim(),
          group: group.value,
          subGroup: subGroup.value.trim(),
          devScript: devScript.value.trim(),
          hidden: hidden.value,
        },
      }),
    });
    emit('toast', { msg: '项目配置已保存', type: 'ok' });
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
        <h3>项目配置 · {{ project.name }}</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div class="form-field">
          <label>中文业务别名</label>
          <input v-model="alias" placeholder="例如：蛋糕老后台" />
        </div>
        <div class="form-grid-2">
          <div class="form-field">
            <label>一级大区 / 分组</label>
            <select v-model="group">
              <option v-for="g in groups" :key="g" :value="g">{{ g }}</option>
            </select>
          </div>
          <div class="form-field">
            <label>二级子分类（可选）</label>
            <input
              v-model="subGroup"
              list="subgroup-suggestions"
              placeholder="如 后台 / 商家后台 / 官网 / 内嵌 / 小程序 / Instant"
            />
            <datalist id="subgroup-suggestions">
              <option value="后台" />
              <option value="商家后台" />
              <option value="官网" />
              <option value="内嵌" />
              <option value="小程序" />
              <option value="Evoto 官网" />
              <option value="Evoto Video" />
              <option value="Instant" />
            </datalist>
          </div>
        </div>
        <div class="form-field">
          <label>自定义启动脚本（留空则默认优先识别 package.json 的 test）</label>
          <input v-model="devScript" placeholder="例如：test / dev:test / dev" />
        </div>
        <label class="toggle-row">
          <input v-model="hidden" type="checkbox" />
          <span>在默认列表中隐藏该项目</span>
        </label>
      </div>

      <div class="modal-footer">
        <button class="btn" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy" @click="save">保存</button>
      </div>
    </div>
  </div>
</template>
