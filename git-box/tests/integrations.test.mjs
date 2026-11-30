import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJiraIssuePayload } from '../server/jiraService.mjs';
import { buildDingTalkPayload, buildSignedWebhookUrl } from '../server/dingtalkService.mjs';

test('parseJiraIssuePayload 准确提取 Sprint 中文日期、Bug 类型与子任务', () => {
  const sample = {
    key: 'EP-21980',
    fields: {
      summary: '官网运营位内容配置根据换行符换行',
      description: {
        type: 'doc',
        version: 1,
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: '背景：运营位文案需要支持手动换行展示。' }] },
          {
            type: 'bulletList',
            content: [
              { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '后台输入框支持回车换行' }] }] },
              { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '官网前台按换行符渲染' }] }] },
            ],
          },
        ],
      },
      status: { name: '开发完成' },
      issuetype: { name: 'Bug' },
      priority: { name: 'P2' },
      assignee: { displayName: '郭玲' },
      reporter: { displayName: '张三' },
      customfield_10020: [
        { id: 1, state: 'active', boardId: 9, name: 'Evoto-PUB-2026年12月2日' },
      ],
      subtasks: [
        {
          key: 'EP-21983',
          fields: {
            summary: '【产品需求】官网运营位内容配置 ---前端',
            status: { name: '已完成' },
            issuetype: { name: '子任务' },
          },
        },
      ],
    },
  };

  const parsed = parseJiraIssuePayload(sample, 'https://tssoft.atlassian.net');
  assert.equal(parsed.key, 'EP-21980');
  assert.equal(parsed.url, 'https://tssoft.atlassian.net/browse/EP-21980');
  assert.equal(parsed.isBug, true);
  assert.equal(parsed.sprintName, 'Evoto-PUB-2026年12月2日');
  assert.equal(parsed.sprintDate, '2026-12-02');
  assert.equal(parsed.assignee, '郭玲');
  assert.equal(parsed.subtasks.length, 1);
  assert.equal(parsed.subtasks[0].key, 'EP-21983');
  assert.ok(parsed.description.includes('运营位文案需要支持手动换行展示'));
  assert.ok(parsed.description.includes('- 后台输入框支持回车换行'));
});

test('buildSignedWebhookUrl 正确追加 timestamp 与 HMAC-SHA256 签名', () => {
  const base = 'https://oapi.dingtalk.com/robot/send?access_token=demo_token';
  const unsigned = buildSignedWebhookUrl(base, '');
  assert.equal(unsigned, base);

  const signed = buildSignedWebhookUrl(base, 'SEC_demo_secret', 1700000000000);
  assert.ok(signed.includes('&timestamp=1700000000000&sign='));
  assert.ok(signed.length > base.length + 30);
});

test('buildDingTalkPayload 自动在正文补齐 @手机号 并设置 atMobiles', () => {
  const payload = buildDingTalkPayload({
    title: '需求确认',
    text: '请确认 EP-21980 需求细节',
    atMobiles: ['13800138000'],
  });
  assert.equal(payload.msgtype, 'markdown');
  assert.deepEqual(payload.at.atMobiles, ['13800138000']);
  assert.ok(payload.markdown.text.includes('@13800138000'));
});
