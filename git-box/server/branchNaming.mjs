/**
 * 从文本或 Jira URL 中提取标准 Jira 单号（如 EP-21980、PIX-14305）
 */
export function extractJiraKey(input = '') {
  const match = String(input || '').toUpperCase().match(/\b([A-Z]{2,10}-\d+)\b/);
  return match ? match[1] : '';
}

/**
 * 解析 Sprint 名称或日期字符串为 YYYY-MM-DD
 * 支持示例：
 * - "Evoto-PUB-2026年12月2日" -> "2026-12-02"
 * - "2026-12-02" / "2026/12/2" / "2026.12.2" -> "2026-12-02"
 */
export function parseSprintDate(input = '', fallbackDate = null) {
  const raw = String(input || '').trim();
  if (raw) {
    const cn = raw.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?/);
    if (cn) {
      return `${cn[1]}-${cn[2].padStart(2, '0')}-${cn[3].padStart(2, '0')}`;
    }
    const iso = raw.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (iso) {
      return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    }
  }
  const d = fallbackDate instanceof Date ? fallbackDate : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 清洗 slug（转小写、空白和横杠转为下划线、去除非法字符）
 */
export function normalizeSlug(input = '') {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * 生成规范化的备选分支名称列表
 * - feature 示例：feature/2026-11-11/ljb_EP-20393channel_setting
 * - hotfix  示例：hotfix/2026-08-26/EP-21980ljb_review_preset_sort 或 hotfix/2026-08-26/ljb_review_preset_sort
 */
export function buildBranchCandidates({
  type = 'feature',
  jiraInput = '',
  sprintInput = '',
  author = 'ljb',
  slugInput = '',
  fallbackDate = null,
} = {}) {
  const kind = type === 'hotfix' ? 'hotfix' : 'feature';
  const jiraKey = extractJiraKey(jiraInput);
  const date = parseSprintDate(sprintInput, fallbackDate);
  const abbr = normalizeSlug(author) || 'dev';
  const slug = normalizeSlug(slugInput) || 'task';

  const candidates = [];
  const pushUnique = (name, label, recommended = false) => {
    if (!candidates.some((c) => c.name === name)) {
      candidates.push({ name, label, recommended });
    }
  };

  if (kind === 'hotfix') {
    if (jiraKey) {
      pushUnique(`hotfix/${date}/${jiraKey}${abbr}_${slug}`, '推荐 · 标准 Bugfix（含 Jira）', true);
      pushUnique(`hotfix/${date}/${abbr}_${jiraKey}_${slug}`, '备选 · 人员前缀 + Jira 分隔');
      pushUnique(`hotfix/${date}/${abbr}_${slug}`, '备选 · 简洁版（不含 Jira）');
    } else {
      pushUnique(`hotfix/${date}/${abbr}_${slug}`, '推荐 · 标准 Bugfix', true);
      pushUnique(`hotfix/${date}/fix_${abbr}_${slug}`, '备选 · fix 前缀');
    }
  } else {
    if (jiraKey) {
      pushUnique(`feature/${date}/${abbr}_${jiraKey}${slug}`, '推荐 · 标准 Feature（含 Jira）', true);
      pushUnique(`feature/${date}/${abbr}_${jiraKey}_${slug}`, '备选 · 下划线分隔更易读');
      pushUnique(`feature/${date}/${jiraKey}_${abbr}_${slug}`, '备选 · Jira 置前');
    } else {
      pushUnique(`feature/${date}/${abbr}_${slug}`, '推荐 · 标准 Feature', true);
      pushUnique(`feature/${date}/${abbr}_feat_${slug}`, '备选 · feat 标识');
    }
  }

  return {
    type: kind,
    jiraKey,
    date,
    author: abbr,
    slug,
    candidates,
  };
}
