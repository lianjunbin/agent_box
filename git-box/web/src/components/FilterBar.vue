<script setup>
defineProps({
  chips: { type: Array, required: true },
  statusFilter: { type: String, required: true },
  hasExtraFilter: { type: Boolean, default: false },
});

const emit = defineEmits(['select-status', 'clear']);
</script>

<template>
  <section class="filter-bar">
    <span class="filter-label">快速过滤：</span>
    <button
      v-for="chip in chips"
      :key="chip.id"
      class="chip"
      :class="{ active: statusFilter === chip.id }"
      @click="emit('select-status', chip.id)"
    >
      <span>{{ chip.label }}</span>
      <span class="badge">{{ chip.count }}</span>
    </button>
    <button v-if="hasExtraFilter" class="btn btn-xs btn-ghost" @click="emit('clear')">
      清空筛选
    </button>
  </section>
</template>
