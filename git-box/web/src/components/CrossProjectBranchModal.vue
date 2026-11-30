<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  projects: { type: Array, required: true },
  initialSelectedPaths: { type: Array, default: () => [] },
  defaultAuthor: { type: String, default: 'ljb' },
  initialJira: { type: String, default: '' },
});

const emit = defineEmits(['close', 'done', 'toast']);

const type = ref('feature'); // feature | hotfix
const jiraInput = ref(props.initialJira || '');
const sprintInput = ref('');
const author = ref(props.defaultAuthor || 'ljb');
const slugInput = ref('');
const baseBranch = ref(''); // 留空自动探测远端主分支
const autoStash = ref(false);

const selectedPaths = ref(new Set(props.initialSelectedPaths));
const repoSearch = ref('');

const candidates = ref([]);
const parsedDate = ref('');
const parsedJira = ref('');
const finalBranchName = ref('');
const manualEdited = ref(false);

const busy = ref(false);
const batchResults = ref([]);

function extractJiraLocal(text) {
  const m = String(text || '').toUpperCase().match(/\b([A-Z]{2,10}-\d+)\b/);
  return m ? m[1] : '';
}

function parseSprintDateLocal(text) {
  const raw = String(text || '').trim();
  if (raw) {
    const cn = raw.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
    if (cn) return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`;
    const iso = raw.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function normalizeSlugLocal(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

function recomputeCandidates() {
  const jiraKey = extractJiraLocal(jiraInput.value);
  const date = parseSprintDateLocal(sprintInput.value);
  const abbr = normalizeSlugLocal(author.value) || 'ljb';
  const slug = normalizeSlugLocal(slugInput.value) || 'task';

  parsedJira.value = jiraKey;
  parsedDate.value = date;

  const list = [];
  const push = (name, label, recommended = false) => {
    if (!list.some((x) => x.name === name)) list.push({ name, label, recommended });
  };

  if (type.value === 'hotfix') {
    if (jiraKey) {
      push(`hotfix/${date}/${jiraKey}${abbr}_${slug}`, '推荐 · 标准 Bugfix（含 Jira）', true);
      push(`hotfix/${date}/${abbr}_${jiraKey}_${slug}`, '备选 · 人员前缀 + Jira 分隔');
      push(`hotfix/${date}/${abbr}_${slug}`, '备选 · 简洁版（不含 Jira）');
    } else {
      push(`hotfix/${date}/${abbr}_${slug}`, '推荐 · 标准 Bugfix', true);
      push(`hotfix/${date}/fix_${abbr}_${slug}`, '备选 · fix 前缀');
    }
  } else {
    if (jiraKey) {
      push(`feature/${date}/${abbr}_${jiraKey}${slug}`, '推荐 · 标准 Feature（含 Jira）', true);
      push(`feature/${date}/${abbr}_${jiraKey}_${slug}`, '备选 · 下划线分隔更易读');
      push(`feature/${date}/${jiraKey}_${abbr}_${slug}`, '备选 · Jira 置前');
    } else {
      push(`feature/${date}/${abbr}_${slug}`, '推荐 · 标准 Feature', true);
      push(`feature/${date}/${abbr}_feat_${slug}`, '备选 · feat 标识');
    }
  }

  candidates.value = list;
  if (!manualEdited.value && list.length > 0) {
    finalBranchName.value = list[0].name;
  }
}

watch([type, jiraInput, sprintInput, author, slugInput], recomputeCandidates, { immediate: true });

function pickCandidate(name) {
  finalBranchName.value = name;
  manualEdited.value = false;
}

const filteredRepos = computed(() => {
  const kw = repoSearch.value.trim().toLowerCase();
  return props.projects.filter((p) => {
    if (p.group === '其他' && !selectedPaths.value.has(p.mainRepo.path)) return false;
    if (!kw) return true;
    return `${p.alias} ${p.name} ${p.group}`.toLowerCase().includes(kw);
  });
});

function toggleRepo(repoPath) {
  const next = new Set(selectedPaths.value);
  if (next.has(repoPath)) next.delete(repoPath);
  else next.add(repoPath);
  selectedPaths.value = next;
}

async function submit() {
  const repoPaths = Array.from(selectedPaths.value);
  if (repoPaths.length === 0) {
    emit('toast', { msg: '请至少选择一个目标项目仓库', type: 'error' });
    return;
  }
  const branchName = finalBranchName.value.trim();
  if (!branchName) {
    emit('toast', { msg: '请确认要创建的分支名称', type: 'error' });
    return;
  }

  busy.value = true;
  batchResults.value = [];
  try {
    const res = await api('/api/git/batch-create-branch', {
      method: 'POST',
      body: JSON.stringify({
        repoPaths,
        branchName,
        base: baseBranch.value.trim(),
        dirtyAction: autoStash.value ? 'stash' : null,
        authorAbbr: author.value.trim(),
      }),
    });
    batchResults.value = res.results || [];
    const okCount = batchResults.value.filter((r) => r.ok).length;
    const failCount = batchResults.value.length - okCount;
    if (failCount === 0) {
      emit('toast', { msg: `已在 ${okCount} 个仓库基于最新远端主分支创建 ${branchName}`, type: 'ok' });
      emit('done');
    } else {
      emit('toast', { msg: `完成：成功 ${okCount} 个，失败 ${failCount} 个（请查看下方明细）`, type: 'error' });
    }
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    busy.value = false;
  }
}

function repoLabelByPath(repoPath) {
  const found = props.projects.find((p) => p.mainRepo.path === repoPath);
  return found ? `${found.alias || found.name} (${found.name})` : repoPath.split('/').pop();
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>按 Jira 规范跨项目建分支（自动同步最新远端主分支）</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <!-- 1. 基本信息 -->
        <div class="form-grid-2">
          <div class="form-field">
            <label>分支类型</label>
            <div class="action-row">
              <button
                type="button"
                class="chip"
                :class="{ active: type === 'feature' }"
                @click="type = 'feature'"
              >
                功能分支 (feature)
              </button>
              <button
                type="button"
                class="chip"
                :class="{ active: type === 'hotfix' }"
                @click="type = 'hotfix'"
              >
                缺陷修复 (hotfix)
              </button>
            </div>
          </div>

          <div class="form-field">
            <label>人员缩写</label>
            <input v-model="author" placeholder="例如 ljb" />
          </div>

          <div class="form-field">
            <label>
              Jira 单号或链接
              <span v-if="parsedJira" class="badge badge-group" style="margin-left: 6px">已识别 {{ parsedJira }}</span>
            </label>
            <input v-model="jiraInput" placeholder="输入 EP-21980、PIX-14305 或粘贴 Jira URL" />
          </div>

          <div class="form-field">
            <label>
              Sprint / 日期（建议填入 Jira Sprint）
              <span class="badge badge-ok" style="margin-left: 6px">解析日期：{{ parsedDate }}</span>
            </label>
            <input
              v-model="sprintInput"
              placeholder="如 Evoto-PUB-2026年12月2日 或 2026-12-02（留空默认今天）"
            />
          </div>

          <div class="form-field">
            <label>功能 / 问题英文简述（slug）</label>
            <input v-model="slugInput" placeholder="如 channel_setting 或 review_preset_sort" />
          </div>

          <div class="form-field">
            <label>基准主分支（留空自动 fetch 最新远端主分支）</label>
            <input v-model="baseBranch" placeholder="默认自动识别 origin/master 或 origin/main" />
          </div>
        </div>

        <!-- 2. 备选分支名推荐 -->
        <div class="form-field">
          <label>备选分支名称（点选推荐方案，或在下方微调）</label>
          <div class="candidate-list">
            <button
              v-for="c in candidates"
              :key="c.name"
              type="button"
              class="candidate-item"
              :class="{ active: finalBranchName === c.name }"
              @click="pickCandidate(c.name)"
            >
              <span class="candidate-name">{{ c.name }}</span>
              <span class="badge" :class="c.recommended ? 'badge-group' : ''">{{ c.label }}</span>
            </button>
          </div>
          <input
            v-model="finalBranchName"
            style="font-family: var(--mono); margin-top: 6px"
            placeholder="最终要创建的分支名..."
            @input="manualEdited = true"
          />
        </div>

        <!-- 3. 目标仓库多选（支持跨项目批量建分支） -->
        <div class="form-field">
          <div class="pane-head">
            <label>目标仓库（支持跨项目多选，已选 {{ selectedPaths.size }} 个）</label>
            <input
              v-model="repoSearch"
              type="search"
              class="cat-input-sm"
              style="width: 220px"
              placeholder="筛选业务名或仓库名..."
            />
          </div>
          <div class="multi-repo-grid">
            <label
              v-for="p in filteredRepos"
              :key="p.key"
              class="multi-repo-item"
              :class="{ checked: selectedPaths.has(p.mainRepo.path) }"
            >
              <input
                type="checkbox"
                :checked="selectedPaths.has(p.mainRepo.path)"
                @change="toggleRepo(p.mainRepo.path)"
              />
              <div class="multi-repo-text">
                <div class="multi-repo-alias">
                  {{ p.alias || p.name }}
                  <span class="badge badge-group">{{ p.group }}</span>
                </div>
                <div class="multi-repo-sub">{{ p.name }} · 当前: {{ p.mainRepo.status?.branch }}</div>
              </div>
            </label>
          </div>
        </div>

        <label class="toggle-row">
          <input v-model="autoStash" type="checkbox" />
          <span>如果目标仓库有未提交改动，自动 Stash 暂存后再同步主分支建新分支</span>
        </label>

        <!-- 执行结果明细 -->
        <div v-if="batchResults.length > 0" class="file-list">
          <div v-for="r in batchResults" :key="r.repoPath" class="file-row">
            <span>{{ repoLabelByPath(r.repoPath) }}</span>
            <span v-if="r.ok" class="badge badge-ok">
              成功 · 基于 {{ r.baseRef }} ({{ r.baseCommit }})
            </span>
            <span v-else class="badge badge-danger">{{ r.error }}</span>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy || selectedPaths.size === 0" @click="submit">
          {{ busy ? '正在同步主分支并创建...' : `同步最新主分支并创建 (${selectedPaths.size} 个仓库)` }}
        </button>
      </div>
    </div>
  </div>
</template>
