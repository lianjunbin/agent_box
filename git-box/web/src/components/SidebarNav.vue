<script setup>
import { ref } from 'vue';

defineProps({
  activeFilter: { type: String, required: true },
  counts: { type: Object, required: true },
  groupTree: { type: Array, required: true },
  includeHidden: { type: Boolean, default: false },
  jiraReady: { type: Boolean, default: false },
});

const emit = defineEmits([
  'select-filter',
  'update:includeHidden',
  'open-settings',
  'open-categories',
  'open-integrations',
]);

const collapsedMap = ref({});

function toggleExpand(groupName) {
  collapsedMap.value = {
    ...collapsedMap.value,
    [groupName]: !collapsedMap.value[groupName],
  };
}
</script>

<template>
  <aside class="sidebar">
    <div class="brand">
      <div class="brand-logo">GB</div>
      <div>
        <div class="brand-title">GitBox</div>
        <div class="brand-sub">多仓库与原型工作区</div>
      </div>
    </div>

    <div class="nav-section">
      <div class="nav-label">日常工作台</div>
      <button
        class="nav-item"
        :class="{ active: activeFilter === 'work' }"
        @click="emit('select-filter', 'work')"
      >
        <span>全部业务项目</span>
        <span class="badge">{{ counts.work }}</span>
      </button>
      <button
        class="nav-item"
        :class="{ active: activeFilter === 'jira-workbench' }"
        @click="emit('select-filter', 'jira-workbench')"
      >
        <span>Jira 需求与 @小哥</span>
        <span class="badge" :class="jiraReady ? 'badge-group' : ''">{{ jiraReady ? '可用' : '未配' }}</span>
      </button>
      <button
        class="nav-item"
        :class="{ active: activeFilter === 'has-wt' }"
        @click="emit('select-filter', 'has-wt')"
      >
        <span>有原型工作区</span>
        <span class="badge">{{ counts.hasWt }}</span>
      </button>
      <button
        v-if="counts.legacy > 0"
        class="nav-item"
        :class="{ active: activeFilter === 'legacy' }"
        @click="emit('select-filter', 'legacy')"
      >
        <span>旧目录待改造</span>
        <span class="badge badge-warn">{{ counts.legacy }}</span>
      </button>
      <button
        class="nav-item"
        :class="{ active: activeFilter === 'running' }"
        @click="emit('select-filter', 'running')"
      >
        <span>运行中 test 服务</span>
        <span class="badge badge-ok">{{ counts.running }}</span>
      </button>
    </div>

    <div class="nav-section">
      <div class="nav-label">业务分类</div>
      <div v-for="g in groupTree" :key="g.name" class="tree-group">
        <div
          class="nav-item tree-parent"
          :class="{ active: activeFilter === `group:${g.name}` }"
          @click="emit('select-filter', `group:${g.name}`)"
        >
          <span class="tree-parent-left">
            <button
              v-if="g.children.length > 0"
              type="button"
              class="tree-arrow"
              @click.stop="toggleExpand(g.name)"
            >
              {{ collapsedMap[g.name] ? '▸' : '▾' }}
            </button>
            <span v-else class="tree-arrow-spacer"></span>
            <span>{{ g.name }}</span>
          </span>
          <span class="badge">{{ g.count }}</span>
        </div>

        <div v-if="g.children.length > 0 && !collapsedMap[g.name]" class="tree-children">
          <button
            v-for="sub in g.children"
            :key="sub.name"
            class="nav-item tree-child"
            :class="{ active: activeFilter === `subgroup:${g.name}::${sub.name}` }"
            @click="emit('select-filter', `subgroup:${g.name}::${sub.name}`)"
          >
            <span>{{ sub.name }}</span>
            <span class="badge">{{ sub.count }}</span>
          </button>
        </div>
      </div>
    </div>

    <div class="nav-section">
      <div class="nav-label">维护与归档</div>
      <button
        class="nav-item"
        :class="{ active: activeFilter === 'other' }"
        @click="emit('select-filter', 'other')"
      >
        <span>其他 / 非日常项目</span>
        <span class="badge">{{ counts.other }}</span>
      </button>
      <button class="nav-item" @click="emit('open-categories')">
        <span>分类管理（国内/海外）</span>
        <span class="badge badge-group">调整</span>
      </button>
      <button class="nav-item" @click="emit('open-integrations')">
        <span>Jira 与钉钉集成</span>
        <span class="badge" :class="jiraReady ? 'badge-ok' : ''">{{ jiraReady ? '已配' : '设置' }}</span>
      </button>
    </div>

    <div class="sidebar-footer">
      <label class="toggle-row">
        <input
          type="checkbox"
          :checked="includeHidden"
          @change="emit('update:includeHidden', $event.target.checked)"
        />
        <span>显示已隐藏项目</span>
      </label>
      <button class="btn btn-ghost btn-block" @click="emit('open-settings')">
        扫描目录与分组设置
      </button>
    </div>
  </aside>
</template>
