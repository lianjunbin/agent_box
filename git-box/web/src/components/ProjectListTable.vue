<script setup>
defineProps({
  projects: { type: Array, required: true },
  selectedKey: { type: String, default: '' },
  devServers: { type: Object, required: true },
  showGroupTag: { type: Boolean, default: true },
});

const emit = defineEmits(['select', 'copy-branch']);
</script>

<template>
  <div class="repo-table">
    <div class="repo-table-head">
      <div class="col-name">业务系统 / 仓库</div>
      <div class="col-main">主开发仓分支</div>
      <div class="col-proto">原型工作区</div>
    </div>

    <div
      v-for="p in projects"
      :key="p.key"
      class="repo-row"
      :class="{
        selected: p.key === selectedKey,
        'is-hidden-item': p.hidden,
      }"
      @click="emit('select', p.key)"
    >
      <div class="col-name">
        <div class="row-title-line">
          <span class="row-alias">{{ p.alias || p.name }}</span>
          <span v-if="showGroupTag" class="badge badge-group">
            {{ p.subGroup ? `${p.group} · ${p.subGroup}` : p.group }}
          </span>
          <span v-else-if="p.subGroup" class="badge">{{ p.subGroup }}</span>
          <span v-if="p.hidden" class="badge">已隐藏</span>
          <span
            v-if="devServers[p.mainRepo.path]?.running || devServers[p.prototypeWorktree.path]?.running"
            class="badge badge-ok"
          >
            test 运行中
          </span>
        </div>
        <div class="row-repo-sub">{{ p.name }}</div>
      </div>

      <div class="col-main">
        <div class="row-branch-line">
          <span
            class="branch-chip"
            :title="p.mainRepo.status?.branch"
            @click.stop="emit('copy-branch', p.mainRepo.status?.branch)"
          >
            {{ p.mainRepo.status?.branch || '未知' }}
          </span>
          <span v-if="p.mainRepo.status?.dirtyCount > 0" class="dot-badge dot-warn" title="有未提交改动">
            {{ p.mainRepo.status.dirtyCount }}
          </span>
          <span v-if="p.mainRepo.status?.behind > 0" class="dot-badge dot-warn" title="落后远端">
            ↓{{ p.mainRepo.status.behind }}
          </span>
          <span v-if="p.mainRepo.status?.ahead > 0" class="dot-badge dot-info" title="待推送">
            ↑{{ p.mainRepo.status.ahead }}
          </span>
        </div>
      </div>

      <div class="col-proto">
        <template v-if="p.prototypeWorktree.mode === 'single_worktree'">
          <div class="row-branch-line">
            <span
              class="branch-chip branch-chip-proto"
              :title="p.prototypeWorktree.status?.branch"
              @click.stop="emit('copy-branch', p.prototypeWorktree.status?.branch)"
            >
              {{ p.prototypeWorktree.status?.branch || '未知' }}
            </span>
            <span
              v-if="p.prototypeWorktree.status?.dirtyCount > 0"
              class="dot-badge dot-warn"
            >
              {{ p.prototypeWorktree.status.dirtyCount }}
            </span>
          </div>
        </template>
        <span v-else-if="p.prototypeWorktree.mode === 'legacy_multi'" class="badge badge-warn">
          旧多目录 ({{ p.prototypeWorktree.legacyCount }})
        </span>
        <span v-else-if="p.prototypeWorktree.mode === 'empty_dir'" class="badge">
          空目录未绑定
        </span>
        <span v-else class="proto-none">—</span>
      </div>
    </div>
  </div>
</template>
