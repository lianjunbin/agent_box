<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  repoPath: { type: String, required: true },
  isPrototype: { type: Boolean, default: false },
  title: { type: String, required: true },
  initialSearch: { type: String, default: '' },
});

const emit = defineEmits(['close', 'done', 'toast']);

const loading = ref(true);
const branches = ref([]);
const keyword = ref(props.initialSearch);
const dirtyGuard = ref(null); // { branch, isRemote, dirtyCount, files }
const busy = ref(false);

const filteredBranches = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  if (!q) return branches.value.slice(0, 150);
  return branches.value
    .filter((b) => b.name.toLowerCase().includes(q) || b.subject.toLowerCase().includes(q))
    .slice(0, 150);
});

onMounted(async () => {
  try {
    const data = await api(
      `/api/git/branches?repoPath=${encodeURIComponent(props.repoPath)}&isPrototype=${props.isPrototype ? '1' : '0'}`
    );
    branches.value = data.branches || [];
  } catch (err) {
    emit('toast', { msg: `读取分支失败：${err.message}`, type: 'error' });
    emit('close');
  } finally {
    loading.value = false;
  }
});

async function checkout(branch, isRemote, dirtyAction = null) {
  busy.value = true;
  try {
    const res = await api('/api/git/checkout', {
      method: 'POST',
      body: JSON.stringify({
        repoPath: props.repoPath,
        branch,
        isRemote,
        isPrototype: props.isPrototype,
        dirtyAction,
      }),
    });
    let msg = `已切换到 ${res.status.branch}`;
    if (res.stashMessage) msg += '（已自动暂存原改动到 Stash）';
    if (res.detachedFallback) msg += '（同名分支已被主仓占用，已以只读方式检出）';
    emit('toast', { msg, type: 'ok' });
    emit('done');
  } catch (err) {
    if (err.code === 'DIRTY_WORKTREE') {
      dirtyGuard.value = {
        branch,
        isRemote,
        dirtyCount: err.details?.dirtyCount || err.details?.files?.length || 0,
        files: err.details?.files || [],
      };
      return;
    }
    emit('toast', { msg: `切换分支失败：${err.message}`, type: 'error' });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>{{ dirtyGuard ? '工作区有未提交改动 · 切分支护栏' : `切换分支 · ${title}` }}</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <template v-if="dirtyGuard">
          <div class="notice-box notice-warn">
            切换到 <code>{{ dirtyGuard.branch }}</code> 前，检测到当前目录有
            <strong>{{ dirtyGuard.dirtyCount }}</strong> 个未提交文件。请选择处理方式：
          </div>
          <div class="file-list">
            <div v-for="f in dirtyGuard.files" :key="f.path" class="file-row">
              <span>{{ f.status }}</span>
              <span>{{ f.path }}</span>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="form-field">
            <input
              v-model="keyword"
              type="search"
              placeholder="按分支名、prd/、Jira 编号（如 14305）实时筛选..."
              autofocus
            />
          </div>
          <div v-if="loading" class="empty-state">正在读取本地与远端分支...</div>
          <div v-else-if="filteredBranches.length === 0" class="empty-state">
            未找到匹配分支（可先点击 Fetch 拉取远端最新分支）
          </div>
          <div v-else class="branch-list">
            <div v-for="b in filteredBranches" :key="b.fullRef" class="branch-item">
              <div class="branch-meta">
                <div class="branch-name-line">
                  <span>{{ b.name }}</span>
                  <span v-if="b.isCurrent" class="badge badge-ok">当前</span>
                  <span v-if="b.isPrototypeBranch" class="badge badge-proto">原型</span>
                  <span v-if="b.isRemote" class="badge">远端</span>
                  <span v-else class="badge badge-group">本地</span>
                </div>
                <div class="branch-subject">{{ b.relativeDate }} · {{ b.subject }}</div>
              </div>
              <button
                class="btn btn-sm btn-primary"
                :disabled="b.isCurrent || busy"
                @click="checkout(b.name, b.isRemote)"
              >
                切换
              </button>
            </div>
          </div>
        </template>
      </div>

      <div class="modal-footer">
        <template v-if="dirtyGuard">
          <button class="btn" :disabled="busy" @click="dirtyGuard = null">返回</button>
          <button
            class="btn btn-danger"
            :disabled="busy"
            @click="checkout(dirtyGuard.branch, dirtyGuard.isRemote, 'discard')"
          >
            丢弃本地改动并切换
          </button>
          <button
            class="btn btn-primary"
            :disabled="busy"
            @click="checkout(dirtyGuard.branch, dirtyGuard.isRemote, 'stash')"
          >
            暂存 (Stash) 后切换
          </button>
        </template>
        <button v-else class="btn" @click="emit('close')">关闭</button>
      </div>
    </div>
  </div>
</template>
