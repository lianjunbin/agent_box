<script setup>
import { ref } from 'vue';
import { api } from '../api.js';

const props = defineProps({
  integrations: { type: Object, required: true },
});

const emit = defineEmits(['close', 'done', 'toast']);

const tab = ref('jira'); // jira | dingtalk
const busy = ref(false);
const testingJira = ref(false);

// Jira 表单
const jiraBaseUrl = ref(props.integrations?.jira?.baseUrl || 'https://tssoft.atlassian.net');
const jiraEmail = ref(props.integrations?.jira?.email || '');
const jiraToken = ref('');
const hasJiraToken = ref(Boolean(props.integrations?.jira?.hasToken));

// 钉钉 Webhook 与常用联系人
const webhooks = ref(
  (props.integrations?.dingtalk?.webhooks || []).map((w) => ({
    id: w.id,
    name: w.name,
    url: w.url,
    secret: '',
    hasSecret: Boolean(w.hasSecret),
  }))
);

const contacts = ref(
  (props.integrations?.dingtalk?.contacts || [{ name: '小哥', mobile: '', role: '智能体' }]).map((c) => ({
    name: c.name || '',
    mobile: c.mobile || '',
    role: c.role || '',
  }))
);

function addWebhook() {
  webhooks.value.push({
    id: `wh_${Date.now()}`,
    name: '',
    url: '',
    secret: '',
    hasSecret: false,
  });
}

function removeWebhook(idx) {
  webhooks.value.splice(idx, 1);
}

function addContact() {
  contacts.value.push({ name: '', mobile: '', role: '产品' });
}

function removeContact(idx) {
  contacts.value.splice(idx, 1);
}

async function handleTestJira() {
  testingJira.value = true;
  try {
    const res = await api('/api/jira/test', {
      method: 'POST',
      body: JSON.stringify({
        baseUrl: jiraBaseUrl.value.trim(),
        email: jiraEmail.value.trim(),
        apiToken: jiraToken.value.trim(),
      }),
    });
    emit('toast', { msg: `Jira 连接成功！当前账号：${res.user.displayName || res.user.emailAddress}`, type: 'ok' });
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    testingJira.value = false;
  }
}

async function handleTestWebhook(wh) {
  if (!wh.url.trim()) {
    emit('toast', { msg: '请先填写 Webhook 地址', type: 'error' });
    return;
  }
  try {
    await api('/api/dingtalk/send', {
      method: 'POST',
      body: JSON.stringify({
        webhookId: wh.id,
        url: wh.url.trim(),
        secret: wh.secret.trim(),
        title: 'GitBox 钉钉连通性测试',
        text: '### GitBox 连通性测试\n钉钉群机器人已成功关联，可随时发送需求确认与提测通知。',
      }),
    });
    emit('toast', { msg: `测试消息已发送到「${wh.name || '钉钉群'}」`, type: 'ok' });
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  }
}

async function saveAll() {
  busy.value = true;
  try {
    await api('/api/config/integrations', {
      method: 'POST',
      body: JSON.stringify({
        jira: {
          baseUrl: jiraBaseUrl.value.trim(),
          email: jiraEmail.value.trim(),
          apiToken: jiraToken.value.trim(),
        },
        dingtalk: {
          webhooks: webhooks.value.map((w) => ({
            id: w.id,
            name: w.name.trim(),
            url: w.url.trim(),
            secret: w.secret.trim(),
          })),
          contacts: contacts.value.map((c) => ({
            name: c.name.trim(),
            mobile: c.mobile.trim(),
            role: c.role.trim(),
          })),
        },
      }),
    });
    emit('toast', { msg: 'Jira 与钉钉集成配置已保存到本机（权限 600）', type: 'ok' });
    emit('done');
  } catch (err) {
    emit('toast', { msg: err.message, type: 'error' });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal modal-wide" role="dialog" aria-modal="true">
      <div class="modal-header">
        <h3>Jira 与钉钉集成设置</h3>
        <button class="icon-btn" @click="emit('close')">✕</button>
      </div>

      <div class="modal-body">
        <div class="seg-tabs" style="max-width: 300px">
          <button type="button" class="seg-tab" :class="{ active: tab === 'jira' }" @click="tab = 'jira'">
            Jira 官方 API
          </button>
          <button type="button" class="seg-tab" :class="{ active: tab === 'dingtalk' }" @click="tab = 'dingtalk'">
            钉钉群与 @联系人
          </button>
        </div>

        <!-- Jira 设置 -->
        <template v-if="tab === 'jira'">
          <div class="notice-box notice-muted">
            使用 Atlassian 官方 REST API v3 读取单据标题、状态、Sprint 日期与子任务。Token 仅保存在你本机
            <code>~/Library/Application Support/git-box/config.json</code>（600 权限），不会上传或写入任何代码仓库。
          </div>

          <div class="form-field">
            <label>Jira 站点地址</label>
            <input v-model="jiraBaseUrl" placeholder="https://tssoft.atlassian.net" />
          </div>

          <div class="form-grid-2">
            <div class="form-field">
              <label>Atlassian 登录邮箱</label>
              <input v-model="jiraEmail" placeholder="your.name@company.com" />
            </div>
            <div class="form-field">
              <label>
                API Token
                <span v-if="hasJiraToken" class="badge badge-ok" style="margin-left: 6px">已保存</span>
              </label>
              <input
                v-model="jiraToken"
                type="password"
                :placeholder="hasJiraToken ? '已保存（留空保持不变，填新值则覆盖）' : '在 Atlassian 账号安全设置中生成 API Token'"
              />
            </div>
          </div>

          <div class="action-row">
            <button class="btn btn-sm" :disabled="testingJira" @click="handleTestJira">
              {{ testingJira ? '测试中...' : '测试 Jira 连接' }}
            </button>
          </div>
        </template>

        <!-- 钉钉设置 -->
        <template v-else>
          <div class="notice-box notice-muted">
            配置钉钉群自定义机器人 Webhook（支持加签 Secret）后，可直接从 GitBox 发需求确认 / 提测通知并 @对应同事；
            未配置 Webhook 时也可一键复制消息并自动唤起本机钉钉客户端。
          </div>

          <div class="form-field">
            <div class="pane-head">
              <label>钉钉群机器人 Webhook</label>
              <button class="btn btn-xs" @click="addWebhook">+ 添加群机器人</button>
            </div>

            <div v-if="webhooks.length === 0" class="history-empty">暂未添加群机器人，点击右上角添加</div>
            <div v-for="(wh, idx) in webhooks" :key="wh.id" class="integration-card">
              <div class="form-grid-2">
                <input v-model="wh.name" placeholder="群名称（如 Evoto 产研群）" />
                <input
                  v-model="wh.secret"
                  type="password"
                  :placeholder="wh.hasSecret ? '加签 Secret 已保存（留空不变）' : '加签 Secret（SEC... 可选）'"
                />
              </div>
              <div class="search-box-flex" style="margin-top: 6px">
                <input v-model="wh.url" placeholder="https://oapi.dingtalk.com/robot/send?access_token=..." />
                <button class="btn btn-xs" @click="handleTestWebhook(wh)">测试</button>
                <button class="btn btn-xs btn-ghost" @click="removeWebhook(idx)">删除</button>
              </div>
            </div>
          </div>

          <div class="form-field">
            <div class="pane-head">
              <label>常用 @联系人（产品 / 测试 / @小哥）</label>
              <button class="btn btn-xs" @click="addContact">+ 添加联系人</button>
            </div>
            <div v-for="(c, idx) in contacts" :key="idx" class="contact-row">
              <input v-model="c.name" placeholder="姓名（如 小哥 / 张三）" />
              <input v-model="c.role" placeholder="角色（产品 / 智能体）" />
              <input v-model="c.mobile" placeholder="手机号（群机器人 @提醒用，可选）" />
              <button class="btn btn-xs btn-ghost" @click="removeContact(idx)">删除</button>
            </div>
          </div>
        </template>
      </div>

      <div class="modal-footer">
        <button class="btn" :disabled="busy" @click="emit('close')">取消</button>
        <button class="btn btn-primary" :disabled="busy" @click="saveAll">
          {{ busy ? '保存中...' : '保存集成配置' }}
        </button>
      </div>
    </div>
  </div>
</template>
