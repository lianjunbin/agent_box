import { extractJiraKey, parseSprintDate } from './branchNaming.mjs';

function buildAuthHeader(email, apiToken) {
  const token = Buffer.from(`${email}:${apiToken}`, 'utf8').toString('base64');
  return `Basic ${token}`;
}

function normalizeBaseUrl(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '');
}

/**
 * 从 Jira issue fields 中智能提取 Sprint 名称（兼容 Jira Cloud customfield_10020 等多种格式）
 */
export function extractSprintNameFromFields(fields = {}) {
  const candidates = [];
  if (fields.sprint) candidates.push(fields.sprint);
  for (const [k, v] of Object.entries(fields)) {
    if (!k.startsWith('customfield_') || !v) continue;
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item && typeof item === 'object' && typeof item.name === 'string' && ('state' in item || 'boardId' in item)) {
          candidates.push(item);
        }
      }
    } else if (typeof v === 'object' && typeof v.name === 'string' && ('state' in v || 'boardId' in v)) {
      candidates.push(v);
    }
  }
  if (candidates.length === 0) return '';
  // 优先选 active 状态的 Sprint，其次最后一个
  const active = candidates.find((c) => c.state === 'active');
  return (active || candidates[candidates.length - 1])?.name || '';
}

/**
 * 将 Jira Cloud v3 的 ADF (Atlassian Document Format) 递归还原为可读文本
 */
export function extractAdfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(extractAdfText).join('');

  const type = node.type;
  if (type === 'text') {
    const linkMark = (node.marks || []).find((m) => m.type === 'link' && m.attrs?.href);
    return linkMark ? `${node.text || ''} (${linkMark.attrs.href})` : (node.text || '');
  }
  if (type === 'hardBreak') return '\n';
  if (type === 'mention') return node.attrs?.text || '@用户';
  if (type === 'inlineCard') return node.attrs?.url || '';
  if (type === 'emoji') return node.attrs?.shortName || '';

  const inner = Array.isArray(node.content) ? node.content.map(extractAdfText).join('') : '';
  if (type === 'paragraph') return `${inner}\n`;
  if (type === 'heading') {
    const level = Math.min(Math.max(Number(node.attrs?.level) || 3, 1), 6);
    return `${'#'.repeat(level)} ${inner}\n`;
  }
  if (type === 'listItem') {
    return `- ${inner.trim().replace(/\n+/g, '\n  ')}\n`;
  }
  if (type === 'bulletList' || type === 'orderedList') {
    return `${inner}\n`;
  }
  if (type === 'codeBlock') {
    return `\`\`\`\n${inner}\n\`\`\`\n`;
  }
  if (type === 'blockquote') {
    return `> ${inner.trim().replace(/\n/g, '\n> ')}\n`;
  }
  if (type === 'tableRow') {
    return `${(node.content || []).map((cell) => extractAdfText(cell).trim()).join(' | ')}\n`;
  }
  if (type === 'tableCell' || type === 'tableHeader') {
    return `${inner.trim()} `;
  }
  return inner;
}

export function parseJiraIssuePayload(data, baseUrl = '') {
  const fields = data?.fields || {};
  const key = data?.key || '';
  const issueType = fields.issuetype?.name || '';
  const isBug = /bug|缺陷|故障|线上问题/i.test(issueType);
  const sprintName = extractSprintNameFromFields(fields);
  const sprintDate = sprintName ? parseSprintDate(sprintName) : '';
  const description = extractAdfText(fields.description).replace(/\n{3,}/g, '\n\n').trim();
  const subtasks = Array.isArray(fields.subtasks)
    ? fields.subtasks.map((st) => ({
        key: st.key || '',
        summary: st.fields?.summary || '',
        status: st.fields?.status?.name || '',
        issueType: st.fields?.issuetype?.name || '',
        assignee: st.fields?.assignee?.displayName || '',
      }))
    : [];

  const attachments = Array.isArray(fields.attachment)
    ? fields.attachment.map((att) => ({
        id: String(att.id || ''),
        filename: att.filename || 'attachment',
        mimeType: att.mimeType || 'application/octet-stream',
        size: Number(att.size || 0),
        isImage: String(att.mimeType || '').startsWith('image/'),
        contentUrl: att.content || '',
      }))
    : [];

  return {
    key,
    url: baseUrl ? `${normalizeBaseUrl(baseUrl)}/browse/${key}` : '',
    summary: fields.summary || '',
    description,
    status: fields.status?.name || '',
    issueType,
    isBug,
    priority: fields.priority?.name || '',
    assignee: fields.assignee?.displayName || '',
    reporter: fields.reporter?.displayName || '',
    sprintName,
    sprintDate,
    subtasks,
    attachments,
  };
}

export async function fetchJiraAttachment(jiraCfg, attachmentId) {
  const baseUrl = normalizeBaseUrl(jiraCfg?.baseUrl);
  const email = String(jiraCfg?.email || '').trim();
  const apiToken = String(jiraCfg?.apiToken || '').trim();
  const cleanId = String(attachmentId || '').trim();
  if (!baseUrl || !email || !apiToken) {
    throw new Error('未配置 Jira 认证信息');
  }
  if (!/^\d+$/.test(cleanId)) {
    throw new Error('无效的附件 ID');
  }

  const res = await fetch(`${baseUrl}/rest/api/3/attachment/content/${cleanId}`, {
    headers: {
      Authorization: buildAuthHeader(email, apiToken),
    },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`拉取附件失败 (${res.status})`);
  }
  const contentType = res.headers.get('content-type') || 'application/octet-stream';
  const arrayBuf = await res.arrayBuffer();
  return {
    contentType,
    buffer: Buffer.from(arrayBuf),
  };
}

export async function testJiraConnection(jiraCfg) {
  const baseUrl = normalizeBaseUrl(jiraCfg?.baseUrl);
  const email = String(jiraCfg?.email || '').trim();
  const apiToken = String(jiraCfg?.apiToken || '').trim();
  if (!baseUrl || !email || !apiToken) {
    throw new Error('请先完整填写 Jira 域名、邮箱和 API Token');
  }

  const res = await fetch(`${baseUrl}/rest/api/3/myself`, {
    headers: {
      Authorization: buildAuthHeader(email, apiToken),
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Jira 认证失败 (${res.status})：${errText.slice(0, 160) || res.statusText}`);
  }
  const user = await res.json();
  return {
    displayName: user.displayName || '',
    emailAddress: user.emailAddress || email,
    accountId: user.accountId || '',
  };
}

export async function fetchJiraIssue(jiraCfg, keyOrUrl) {
  const baseUrl = normalizeBaseUrl(jiraCfg?.baseUrl);
  const email = String(jiraCfg?.email || '').trim();
  const apiToken = String(jiraCfg?.apiToken || '').trim();
  if (!baseUrl || !email || !apiToken) {
    throw new Error('尚未配置 Jira 域名、邮箱或 API Token，请在左下角「Jira 与钉钉集成」中设置');
  }

  const key = extractJiraKey(keyOrUrl);
  if (!key) {
    throw new Error(`无法从「${keyOrUrl}」中识别有效的 Jira 单号（如 EP-21980）`);
  }

  const res = await fetch(`${baseUrl}/rest/api/3/issue/${encodeURIComponent(key)}`, {
    headers: {
      Authorization: buildAuthHeader(email, apiToken),
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    if (res.status === 404) {
      throw new Error(`未找到 Jira 单据 ${key}，请检查单号或访问权限`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error('Jira 认证失败或无权限，请检查邮箱与 API Token');
    }
    throw new Error(`读取 Jira 失败 (${res.status} ${res.statusText})`);
  }

  const data = await res.json();
  return parseJiraIssuePayload(data, baseUrl);
}
