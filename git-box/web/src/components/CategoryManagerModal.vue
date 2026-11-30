<script setup>
import { computed, ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  projects: { type: Array, required: true },
  groups: { type: Array, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

const OTHER_GROUP = '其他';

const localGroups = ref(
  Array.from(new Set([...(props.groups || ['国内', '海外', '公共组件与SDK']), OTHER_GROUP]))
);
const newGroupName = ref('');
const filterGroup = ref('ALL');
const keyword = ref('');
const busy = ref(false);

// 本地可编辑副本
const rows = ref(
  props.projects.map((p) => ({
    key: p.key,
    name: p.name,
    alias: p.alias || '',
    group: p.group || OTHER_GROUP,
    subGroup: p.subGroup || '',
    hidden: Boolean(p.hidden),
  }))
);

const filteredRows = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  return rows.value.filter((r) => {
    if (filterGroup.value !== 'ALL' && r.group !== filterGroup.value) return false;
    if (!kw) return true;
    return `${r.name} ${r.alias} ${r.group}`.toLowerCase().includes(kw);
  });
});

function countByGroup(groupName) {
  return rows.value.filter((r) => r.group === groupName).length;
}

function addGroup() {
  const name = newGroupName.value.trim();
  if (!name) return;
  if (localGroups.value.includes(name)) {
    emit('toast', { msg: `分类「${name}」已存在` });
    return;
  }
  const idx = localGroups.value.indexOf(OTHER_GROUP);
  if (idx >= 0) {
    localGroups.value.splice(idx, 0, name);
  } else {
    localGroups.value.push(name);
  }
  newGroupName.value = '';
}

function removeGroup(name) {
  if (name === OTHER_GROUP) return;
  localGroups.value = localGroups.value.filter((g) => g !== name);
  for (const r of rows.value) {
    if (r.group === name) r.group = OTHER_GROUP;
  }
  if (filterGroup.value === name) filterGroup.value = 'ALL';
}

function autoClassifyByRegion() {
  for (const g of ['国内', '海外', '公共组件与SDK', OTHER_GROUP]) {
    if (!localGroups.value.includes(g)) {
      const idx = localGroups.value.indexOf(OTHER_GROUP);
      if (idx >= 0) localGroups.value.splice(idx, 0, g);
      else localGroups.value.push(g);
    }
  }
  for (const r of rows.value) {
    const text = `${r.name} ${r.alias}`.toLowerCase();
    if (/(^|[-_])(evoto|ep|instant)([-_]|$)|evoto|instant/.test(text)) {
      r.group = '海外';
    } else if (/(^|[-_])(pixcake|pix)([-_]|$)|pixcake|pixcheese|pixsoda|business-admin|蛋糕/.test(text)) {
      r.group = '国内';
    } else if (text.includes('sdk') || text.includes('component')) {
      r.group = '公共组件与SDK';
    } else {
      r.group = OTHER_GROUP;
    }
  }
  emit('toast', { msg: '已按「国内(pixcake/pix/蛋糕) / 海外(evoto/ep)」规则预分配，确认无误后点击保存', type: 'ok' });
}

async function saveAll() {
  busy.value = true;
  try {
    const projectMap = {};
    for (const r of rows.value) {
      projectMap[r.key] = {
        alias: r.alias.trim(),
        group: r.group,
        subGroup: r.subGroup.trim(),
        hidden: r.hidden,
      };
    }
    await api('/api/config/categories-batch', {
      method: 'POST',
      body: JSON.stringify({
        groups: localGroups.value,
        projects: projectMap,
      }),
    });
    emit('toast', { msg: '分类与别名调整已保存', type: 'ok' });
    emit('done');
  } catch (err) {
    emit('toast', { msg: `保存失败：${err.message}`, type: 'error' });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>分类管理 · 按国内 / 海外与业务线调整</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <!-- 分组维护区 -->
        <div class="cat-toolbar">
          <div class="cat-group-tags">
            <span v-for="g in localGroups" :key="g" class="cat-group-pill">
              <span>{{ g }} ({{ countByGroup(g) }})</span>
              <button
                v-if="g !== OTHER_GROUP"
                class="cat-del-btn"
                title="删除此分类（项目移入其他）"
                @click="removeGroup(g)"
              >
                ×
              </button>
            </span>
          </div>
          <div class="cat-add-row">
            <input
              v-model="newGroupName"
              class="cat-input-sm"
              placeholder="新增分类名..."
              @keyup.enter="addGroup"
            />
            <button class="btn btn-sm" @click="addGroup">添加分类</button>
            <button class="btn btn-sm btn-secondary" @click="autoClassifyByRegion">
              一键按国内 / 海外自动归类
            </button>
          </div>
        </div>

        <!-- 筛选栏 -->
        <div class="cat-filter-row">
          <input
            v-model="keyword"
            type="search"
            class="cat-search"
            placeholder="搜索仓库名或中文别名..."
          />
          <select v-model="filterGroup" class="cat-select">
            <option value="ALL">全部分类 ({{ rows.length }})</option>
            <option v-for="g in localGroups" :key="g" :value="g">
              {{ g }} ({{ countByGroup(g) }})
            </option>
          </select>
        </div>

        <!-- 仓库批量分类列表 -->
        <div class="cat-table">
          <div v-for="r in filteredRows" :key="r.key" class="cat-row">
            <div class="cat-repo-col">
              <div class="cat-repo-name">{{ r.name }}</div>
              <input
                v-model="r.alias"
                class="cat-alias-input"
                placeholder="中文别名（如 蛋糕老后台）"
              />
            </div>

            <div class="cat-pills-col">
              <button
                v-for="g in localGroups"
                :key="g"
                class="chip"
                :class="{ active: r.group === g }"
                @click="r.group = g"
              >
                {{ g }}
              </button>
              <input
                v-model="r.subGroup"
                class="cat-alias-input"
                style="width: 112px"
                placeholder="二级分类(如后台)"
              />
            </div>

            <label class="toggle-row" style="flex-shrink: 0">
              <input v-model="r.hidden" type="checkbox" />
              <span>隐藏</span>
            </label>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy" @click="saveAll">
          {{ busy ? '保存中...' : '保存全部分类调整' }}
        </button>
      </div>
    </div>
  </div>
</template>
