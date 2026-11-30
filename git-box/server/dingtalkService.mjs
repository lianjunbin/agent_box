import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function copyToMacClipboard(text) {
  return new Promise((resolve, reject) => {
    const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`pbcopy exited with code ${code}`));
    });
    child.stdin.end(String(text || ''), 'utf8');
  });
}

/**
 * 钉钉自定义机器人 HMAC-SHA256 加签
 */
export function buildSignedWebhookUrl(webhookUrl, secret = '', timestamp = Date.now()) {
  const cleanUrl = String(webhookUrl || '').trim();
  if (!cleanUrl) {
    throw new Error('Webhook 地址不能为空');
  }
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) {
    return cleanUrl;
  }
  const stringToSign = `${timestamp}\n${cleanSecret}`;
  const hmac = crypto.createHmac('sha256', cleanSecret).update(stringToSign).digest('base64');
  const sign = encodeURIComponent(hmac);
  const sep = cleanUrl.includes('?') ? '&' : '?';
  return `${cleanUrl}${sep}timestamp=${timestamp}&sign=${sign}`;
}

export function buildDingTalkPayload({
  msgtype = 'markdown',
  title = 'GitBox 协作通知',
  text = '',
  atMobiles = [],
  isAtAll = false,
} = {}) {
  const cleanMobiles = Array.from(
    new Set((atMobiles || []).map((m) => String(m).trim()).filter(Boolean))
  );

  // 钉钉 markdown/text 要真实触发 @ 高亮，正文里必须包含 @手机号
  let finalText = String(text || '').trim();
  const missingAt = cleanMobiles.filter((m) => !finalText.includes(`@${m}`));
  if (missingAt.length > 0) {
    finalText = `${finalText}\n\n${missingAt.map((m) => `@${m}`).join(' ')}`;
  }

  const at = {
    atMobiles: cleanMobiles,
    isAtAll: Boolean(isAtAll),
  };

  if (msgtype === 'text') {
    return {
      msgtype: 'text',
      text: { content: finalText },
      at,
    };
  }

  return {
    msgtype: 'markdown',
    markdown: {
      title: String(title || 'GitBox 协作通知'),
      text: finalText,
    },
    at,
  };
}

export async function sendDingTalkWebhook({
  url,
  secret = '',
  msgtype = 'markdown',
  title = 'GitBox 协作通知',
  text = '',
  atMobiles = [],
  isAtAll = false,
}) {
  const signedUrl = buildSignedWebhookUrl(url, secret);
  const payload = buildDingTalkPayload({ msgtype, title, text, atMobiles, isAtAll });

  const res = await fetch(signedUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (typeof data.errcode === 'number' && data.errcode !== 0)) {
    throw new Error(`钉钉发送失败：${data.errmsg || res.statusText || '未知错误'} (code=${data.errcode ?? res.status})`);
  }
  return { sent: true, errcode: data.errcode ?? 0, errmsg: data.errmsg || 'ok' };
}

export async function openLocalDingTalk(textToCopy = '') {
  if (textToCopy) {
    await copyToMacClipboard(textToCopy);
  }
  try {
    await execFileAsync('open', ['-a', '/Applications/DingTalk.app']);
  } catch {
    await execFileAsync('open', ['-a', 'DingTalk']);
  }
  return { opened: true, copied: Boolean(textToCopy) };
}
