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
const slugInput = ref('');
const sprintInput = ref('');
const author = ref(props.defaultAuthor || 'ljb');
const baseBranch = ref('');
const autoStash = ref(false);
const showAdvanced = ref(false);

const selectedPaths = ref(new Set(props.initialSelectedPaths));
const repoSearch = ref('');

const candidates = ref([]);
const parsedDate = ref('');
const parsedJira = ref('');
const finalBranchName = ref('');
const manualEdited = ref(false);

const busy = ref(false);
const loadingJira = ref(false);
const jiraSummaryHint = ref('');
const batchResults = ref([]);

async function fetchJiraMeta() {
  const key = extractJiraLocal(jiraInput.value);
  if (!key) {
    emit('toast', { msg: '请先输入 Jira 单号或链接（如 EP-21980）', type: 'error' });
    return;
  }
  loadingJira.value = true;
  try {
    const res = await api(`/api/jira/issue?key=${encodeURIComponent(key)}`);
    const issue = res.issue;
    jiraSummaryHint.value = `[${issue.issueType}] ${issue.summary}${issue.sprintName ? ` · ${issue.sprintName}` : ''}`;
    type.value = issue.isBug ? 'hotfix' : 'feature';
    if (issue.sprintName) {
      sprintInput.value = issue.sprintName;
    }
    emit('toast', { msg: `已读取 ${issue.key}：${issue.sprintDate ? `自动匹配日期 ${issue.sprintDate}` : '已带入类型'}`, type: 'ok' });
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    loadingJira.value = false;
  }
}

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
      push(`hotfix/${date}/${jiraKey}${abbr}_${slug}`, '推荐', true);
      push(`hotfix/${date}/${abbr}_${jiraKey}_${slug}`, '备选');
      push(`hotfix/${date}/${abbr}_${slug}`, '简洁版');
    } else {
      push(`hotfix/${date}/${abbr}_${slug}`, '推荐', true);
      push(`hotfix/${date}/fix_${abbr}_${slug}`, '备选');
    }
  } else {
    if (jiraKey) {
      push(`feature/${date}/${abbr}_${jiraKey}${slug}`, '推荐', true);
      push(`feature/${date}/${abbr}_${jiraKey}_${slug}`, '备选');
      push(`feature/${date}/${jiraKey}_${abbr}_${slug}`, '备选');
    } else {
      push(`feature/${date}/${abbr}_${slug}`, '推荐', true);
      push(`feature/${date}/${abbr}_feat_${slug}`, '备选');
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
    emit('toast', { msg: '请至少选择一个目标项目', type: 'error' });
    return;
  }
  const branchName = finalBranchName.value.trim();
  if (!branchName) {
    emit('toast', { msg: '请确认分支名称', type: 'error' });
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
      emit('toast', { msg: `已在 ${okCount} 个项目基于最新远端主分支创建 ${branchName}`, type: 'ok' });
      emit('done');
    } else {
      emit('toast', { msg: `完成：成功 ${okCount} 个，失败 ${failCount} 个`, type: 'error' });
    }
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    busy.value = false;
  }
}

function repoLabelByPath(repoPath) {
  const found = props.projects.find((p) => p.mainRepo.path === repoPath);
  return found ? found.alias || found.name : repoPath.split('/').pop();
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>按 Jira 新建分支</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <!-- 核心 3 项：类型 + Jira + 英文简述 -->
        <div class="seg-tabs" style="max-width: 240px">
          <button
            type="button"
            class="seg-tab"
            :class="{ active: type === 'feature' }"
            @click="type = 'feature'"
          >
            功能 (feature)
          </button>
          <button
            type="button"
            class="seg-tab"
            :class="{ active: type === 'hotfix' }"
            @click="type = 'hotfix'"
          >
            修 Bug (hotfix)
          </button>
        </div>

        <div class="form-grid-2">
          <div class="form-field">
            <label>
              Jira 单号或链接
              <span v-if="parsedJira" class="badge badge-group" style="margin-left: 4px">{{ parsedJira }}</span>
            </label>
            <div class="search-box-flex">
              <input v-model="jiraInput" placeholder="EP-21980 或粘贴链接" autofocus />
              <button
                type="button"
                class="btn btn-sm"
                :disabled="!parsedJira || loadingJira"
                @click="fetchJiraMeta"
              >
                {{ loadingJira ? '读取中' : '读取 Jira' }}
              </button>
            </div>
            <div v-if="jiraSummaryHint" class="jira-hint-line">{{ jiraSummaryHint }}</div>
          </div>
          <div class="form-field">
            <label>英文简述</label>
            <input v-model="slugInput" placeholder="如 channel_setting" />
          </div>
        </div>

        <!-- 备选分支名 + 最终微调 -->
        <div class="form-field">
          <label>分支名称（点选推荐，可直接编辑）</label>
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
            style="font-family: var(--mono); margin-top: 4px"
            @input="manualEdited = true"
          />
        </div>

        <!-- 折叠的高级设置（Sprint 日期 / 人员缩写 / 基准分支 / 自动 Stash） -->
        <div class="advanced-box">
          <button type="button" class="advanced-toggle" @click="showAdvanced = !showAdvanced">
            <span>{{ showAdvanced ? '▾' : '▸' }} 更多设置</span>
            <span class="advanced-summary">
              日期 {{ parsedDate }} · {{ author }} · {{ baseBranch || '自动同步远端最新主分支' }}
            </span>
          </button>
          <div v-if="showAdvanced" class="advanced-content">
            <div class="form-grid-2">
              <div class="form-field">
                <label>Sprint / 迭代日期</label>
                <input v-model="sprintInput" placeholder="如 Evoto-PUB-2026年12月2日" />
              </div>
              <div class="form-field">
                <label>人员缩写</label>
                <input v-model="author" placeholder="ljb" />
              </div>
            </div>
            <div class="form-field">
              <label>基准主分支（留空自动识别 origin/master 或 origin/main）</label>
              <input v-model="baseBranch" placeholder="留空即可" />
            </div>
            <label class="toggle-row">
              <input v-model="autoStash" type="checkbox" />
              <span>遇未提交改动时自动暂存 (Stash) 后再建分支</span>
            </label>
          </div>
        </div>

        <!-- 紧凑胶囊式目标仓库多选 -->
        <div class="form-field">
          <div class="pane-head">
            <label>目标项目（已选 {{ selectedPaths.size }} 个，支持跨项目多选）</label>
            <input
              v-model="repoSearch"
              type="search"
              class="cat-input-sm"
              style="width: 170px"
              placeholder="筛选项目..."
            />
          </div>
          <div class="repo-pill-picker">
            <button
              v-for="p in filteredRepos"
              :key="p.key"
              type="button"
              class="chip"
              :class="{ active: selectedPaths.has(p.mainRepo.path) }"
              :title="`${p.name}（当前：${p.mainRepo.status?.branch || ''}）`"
              @click="toggleRepo(p.mainRepo.path)"
            >
              <span>{{ selectedPaths.has(p.mainRepo.path) ? '✓' : '+' }}</span>
              <span>{{ p.alias || p.name }}</span>
            </button>
          </div>
        </div>

        <div v-if="batchResults.length > 0" class="file-list">
          <div v-for="r in batchResults" :key="r.repoPath" class="file-row">
            <span>{{ repoLabelByPath(r.repoPath) }}</span>
            <span v-if="r.ok" class="badge badge-ok">成功 ({{ r.baseRef }})</span>
            <span v-else class="badge badge-danger">{{ r.error }}</span>
          </div>
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy || selectedPaths.size === 0" @click="submit">
          {{ busy ? '正在同步主分支并创建...' : `同步最新主分支并创建 (${selectedPaths.size})` }}
        </button>
      </div>
    </div>
  </div>
</template>
