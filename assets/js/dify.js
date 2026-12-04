/* ============================================================
   桑榆智援 · Dify 智能体接入层
   ------------------------------------------------------------
   ★ 智能体接口集中在本文件 ★

   工作流：Dify「桑榆智援 · 诉求研判」
   入参  ：text（老人原话）、profile（老人档案 JSON）
   出参  ：result（结构化 JSON 字符串）

   未配置 API Key 时自动降级为本地规则（store.js 的 classify），
   页面功能不受影响，只是不显示「AI 研判」标记。
   ============================================================ */
(function (global) {
  'use strict';

  const CFG_KEY = 'SY_DIFY_CFG_V1';

  /* 指向本机 Dify（docker compose 起的 Dify 1.9，nginx 监听 8080）。
     若 Dify 没起，自动回退到 asr-relay 内置的同协议节点（localhost:8124），
     演示不会因为 Docker 没开而卡住。 */
  const DEFAULTS = {
    enabled: true,
    baseUrl: 'http://localhost:8080',                 // 本机 Dify 服务
    apiKey: 'app-jsL8ioYE3GFuBYsbDXbRpVZ9',           // Dify 应用 Key（桑榆智援 · 诉求研判）
    timeout: 20000
  };
  const FALLBACK_BASE = 'http://localhost:8124';       // Dify 未启动时的同协议节点

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      return Object.assign({}, DEFAULTS, raw ? JSON.parse(raw) : {});
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }

  function saveConfig(patch) {
    const next = Object.assign(loadConfig(), patch || {});
    try { localStorage.setItem(CFG_KEY, JSON.stringify(next)); } catch (e) {}
    return next;
  }

  function isConfigured() {
    const c = loadConfig();
    return !!(c.enabled && c.baseUrl && c.apiKey);
  }

  /* 给设置页用的三态：已接入 / 已关闭 / 缺 Key。
     「未接入」这种一句话判断，看不出是自己点了关闭还是 Key 被清空了。 */
  function status() {
    const c = loadConfig();
    if (!c.enabled) return { code: 'off', text: '已关闭', why: '手动关闭了智能体，老人端走本地规则' };
    if (!c.baseUrl) return { code: 'bad', text: '缺地址', why: '工作流服务地址为空' };
    if (!c.apiKey) return { code: 'bad', text: '缺 Key', why: '应用 API Key 为空' };
    return { code: 'on', text: '已接入', why: c.baseUrl };
  }

  /* Dify 工作流对外约定的字段，允许缺省。
     ★ 类型词表必须和 store.js 的 TYPE_LIST 对齐 ★
     工作流里用的是「家政保洁 / 康复护理」，系统里是「家政 / 健康咨询」，
     这里做一次别名归一，否则工单会落到不存在的类目上（筛选和统计都会漏）。 */
  const TYPES = ['助餐', '居家保洁', '家电维修', '水电故障', '健康咨询', '政策咨询', '家政', '其他'];
  const TYPE_ALIAS = {
    '家政保洁': '家政', '保洁': '居家保洁', '家居保洁': '居家保洁',
    '康复护理': '家政', '护理': '家政'
  };
  const URGENCIES = ['紧急', '较急', '一般'];

  function normalize(obj) {
    if (!obj || typeof obj !== 'object') return null;
    // 家政保洁 / 康复护理 这类工作流旧词表映射到系统八类上
    if (TYPE_ALIAS[obj.type]) obj = Object.assign({}, obj, { type: TYPE_ALIAS[obj.type] });
    const type = TYPES.indexOf(obj.type) >= 0 ? obj.type : '其他';
    const urgency = URGENCIES.indexOf(obj.urgency) >= 0 ? obj.urgency : '一般';
    const tags = Array.isArray(obj.tags) ? obj.tags.slice(0, 4).map(String) : [];
    /* valid 允许三种写法：布尔、'true'/'false' 字符串、1/0。
       本机 8124 节点会给 valid，Dify 里的工作流目前没这一栏（只给 type/suggest），
       所以缺省时按「有明确分类 + 给出建议」推断为有效，否则交回本地规则。 */
    let valid;
    if (typeof obj.valid === 'boolean') valid = obj.valid;
    else if (obj.valid === 'true' || obj.valid === 1) valid = true;
    else if (obj.valid === 'false' || obj.valid === 0) valid = false;
    else if (obj.valid === undefined || obj.valid === null) {
      valid = (type !== '其他' && !!(obj.suggest || obj.summary)) ? true : undefined;
    }
    return {
      type,
      urgency,
      title: String(obj.title || '').slice(0, 40),
      summary: String(obj.summary || '').slice(0, 120),
      suggest: String(obj.suggest || '').slice(0, 120),
      reply: String(obj.reply || '').slice(0, 160),
      missing: Array.isArray(obj.missing) ? obj.missing.slice(0, 4).map(String) : [],
      tags,
      valid,
      invalidReason: String(obj.invalid_reason || obj.invalidReason || '').slice(0, 60)
    };
  }

  /* 把老人档案压成一段短文本，避免请求体过大 */
  function profileText(elder) {
    if (!elder) return '';
    return [
      '姓名：' + (elder.name || ''),
      '年龄：' + (elder.age || ''),
      '住址：' + [elder.building, elder.unit].filter(Boolean).join(' '),
      '健康状况：' + (Array.isArray(elder.health) ? elder.health.join('、') : (elder.health || '')),
      '独居：' + (elder.livingAlone ? '是' : '否'),
      '紧急联系人：' + (elder.guardian || '') + '（' + (elder.phone || '') + '）'
    ].join('\n');
  }

  /**
   * 调用 Dify 工作流做诉求研判
   * @returns {Promise<null|{type,urgency,title,summary,suggest,reply,missing,tags}>}
   */
  function judge(payload) {
    const cfg = loadConfig();
    if (!isConfigured()) return Promise.resolve(null);

    /* 线上静态托管（https 且非本机/局域网）没有本机 Dify，
       直接交给 store.js 的本地规则，既不用等 20 秒超时，也不刷报错。 */
    try {
      const h = location.hostname;
      const localHost = h === 'localhost' || h === '127.0.0.1' || h === '[::1]'
        || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
      if (location.protocol === 'https:' && !localHost) return Promise.resolve(null);
    } catch (e) {}

    const text = String((payload && payload.text) || '').trim();
    if (!text) return Promise.resolve(null);

    const body = {
      inputs: {
        text: text,
        profile: profileText(payload.elder)
      },
      response_mode: 'blocking',
      user: 'elder-' + ((payload.elder && payload.elder.id) || 'demo')
    };

    /* 一次完整尝试：连不上、超时、非 2xx（Key 错 / 工作流没发布）都算失败，
       交给上层决定是否回退到本机 8124 节点。
       注意不能复用同一个 AbortController——一旦 abort，后续请求会立刻失败。 */
    function attempt(base, withAuth) {
      const c = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const t = setTimeout(() => { if (c) c.abort(); }, cfg.timeout || 20000);
      const headers = { 'Content-Type': 'application/json' };
      /* 本机 8124 节点校验的是自己的本地密钥，跟 Dify 应用 Key 不是同一个东西，
         拿 Dify 的 Key 去请求会 401。本地节点只监听 127.0.0.1，不带鉴权即可。 */
      if (withAuth) headers['Authorization'] = 'Bearer ' + cfg.apiKey;
      return fetch(base.replace(/\/+$/, '') + '/v1/workflows/run', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(body),
        signal: c ? c.signal : undefined
      }).then(res => {
        clearTimeout(t);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }, err => { clearTimeout(t); throw err; });
    }

    const primary = cfg.baseUrl.replace(/\/+$/, '');
    const fallback = FALLBACK_BASE.replace(/\/+$/, '');
    const first = attempt(primary, primary !== fallback);
    const chain = primary === fallback
      ? first
      : first.catch(err => {
          console.warn('[Dify] 主服务不可用（' + err.message + '），回退本机 8124 研判节点');
          return attempt(fallback, false);
        });

    return chain.then(json => {
      const outputs = (json && json.data && json.data.outputs) || {};
      let raw = outputs.result;
      if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch (e) { return null; }
      }
      return normalize(raw);
    }).catch(err => {
      console.warn('[Dify] 研判失败，已降级为本地规则：', err.message);
      return null;
    });
  }

  global.Dify = {
    loadConfig, saveConfig, isConfigured, judge, profileText, status,
    DEFAULTS, FALLBACK_BASE,
    TYPES, URGENCIES
  };
})(window);
