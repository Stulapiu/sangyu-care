/* ============================================================
   老人端 · 交互逻辑
   ============================================================ */
(function () {
  'use strict';

  const ses = SY.requireRole('elder', 'index.html?role=elder' + (location.hash || ''));
  if (!ses) return;

  const elder = SY.elderById(ses.id);
  const $ = s => document.querySelector(s);
  const card = $('#voiceCard');
  const micBtn = $('#micBtn');
  const stateMain = $('#stateMain');
  const stateSub = $('#stateSub');
  const liveText = $('#liveText');
  const waveBox = $('#wave');

  let stage = 'idle';
  let listenSession = null;
  let autoTimer = null;
  let inputSource = '语音';
  let pendingText = '';

  const TYPE_ICON = {
    '助餐': 'fuel', '水电故障': 'drop', '家电维修': 'grid', '健康咨询': 'pulse',
    '居家保洁': 'spark', '政策咨询': 'shield', '家政': 'hand', '其他': 'file'
  };

  /* ---------------- 问候 ---------------- */
  function greetWord() {
    const h = new Date().getHours();
    if (h < 6) return '夜深了';
    if (h < 9) return '早上好';
    if (h < 12) return '上午好';
    if (h < 14) return '中午好';
    if (h < 18) return '下午好';
    return '晚上好';
  }
  function honorific(e) {
    return e.gender === '女' ? '奶奶' : '爷爷';
  }
  function shortName(e) { return e.name.slice(0, 1); }

  function initHeader() {
    $('#whoAva').textContent = shortName(elder);
    $('#whoName').textContent = elder.name;
    $('#whoAddr').textContent = elder.building + ' ' + elder.unit;
    $('#greetHi').innerHTML = elder.name.slice(0, 1) + honorific(elder) + '，' + greetWord();

    const d = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    $('#greetDate').textContent = (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 星期' + week;

    const tips = [
      '天冷了，记得多喝热水',
      '今天降温，出门加件衣裳',
      '有事随时跟我说，我一直在',
      '上午天气好，可以下楼走走'
    ];
    $('#greetWeather').textContent = tips[d.getDate() % tips.length];
  }

  /* ---------------- 声波 ---------------- */
  const BAR_COUNT = 34;
  const bars = [];
  for (let i = 0; i < BAR_COUNT; i++) {
    const b = document.createElement('i');
    waveBox.appendChild(b);
    bars.push({ el: b, v: 0, phase: Math.random() * Math.PI * 2 });
  }
  let level = 0, waveRaf = null, waveT = 0;

  function waveLoop() {
    waveT += 16;
    bars.forEach((b, i) => {
      const target = (stage === 'listening' || stage === 'thinking')
        ? Math.min(1, level) * (0.18 + 0.82 * Math.pow(Math.sin(waveT * 0.004 + i * 0.42 + b.phase), 2))
        : 0;
      b.v += (target - b.v) * 0.22;
      const h = 5 + 40 * b.v;
      b.el.style.height = h.toFixed(1) + 'px';
      b.el.style.opacity = stage === 'listening' ? (0.35 + 0.65 * b.v).toFixed(2) : '';
    });
    waveRaf = requestAnimationFrame(waveLoop);
  }
  waveLoop();

  /* ---------------- 阶段切换 ---------------- */
  function setStage(s) {
    stage = s;
    card.dataset.stage = s;
    if (s !== 'listening') { level = 0; }
  }

  function resetToIdle() {
    setStage('idle');
    aiPending = false;
    aiSeq++;
    if (aiSettle) { const f = aiSettle; aiSettle = null; f(); }
    aiWait = null;
    stateMain.textContent = '点一下这个圆，就能说话';
    stateSub.textContent = '说清楚是啥事、在哪个屋就行';
    liveText.innerHTML = '';
    micBtn.querySelector('.lbl').textContent = '按一下 说话';
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
  }

  /* ---------------- 语音主流程 ---------------- */
  let stuckTimer = null;
  function clearStuck() {
    if (stuckTimer) { clearTimeout(stuckTimer); stuckTimer = null; }
  }

  function startListening() {
    inputSource = '语音';
    clearStuck();
    setStage('listening');
    stateMain.textContent = '我在听，您慢慢说';
    stateSub.textContent = '说完了，再点一下这个圆';
    micBtn.querySelector('.lbl').textContent = '说完点这里';
    liveText.innerHTML = '<span class="cursor"></span>';

    const mock = !Speech.isConfigured();
    const sess = Speech.listen({
      onLevel(v) { level = v; },
      onPartial(t) {
        liveText.innerHTML = SY.escapeHtml(t) + '<span class="cursor"></span>';
      },
      onFinal(t) {
        clearStuck();
        liveText.innerHTML = SY.escapeHtml(t);
        setStage('thinking');
        stateMain.textContent = '让我理一理…';
        stateSub.textContent = '正在帮您填好地址和联系人';
        micBtn.querySelector('.lbl').textContent = '按一下 说话';
        setTimeout(() => buildConfirm(t, inputSource), 620);
      },
      onError(err) {
        clearStuck();
        resetToIdle();
        const msg = (err && err.message) || '';
        // 麦克风权限、打开方式、服务未启动这类问题要原样告知，不能一律糊成「没听清」
        const envIssue = /麦克风|权限|浏览器|识别|连不上|服务|打开/.test(msg);
        UI.toast(envIssue && msg ? msg : '没有听清楚，我们再试一次', 'err');
        console.warn(err);
      }
    });
    listenSession = sess;

    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      if (stage === 'listening') stopListening();
    }, mock ? 3400 : 30000);
  }

  function stopListening() {
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    if (!listenSession) return;
    listenSession.stop();
    listenSession = null;

    // 点完立刻给反馈：识别要几秒，不能让人以为按钮坏了
    if (stage === 'listening') {
      setStage('thinking');
      stateMain.textContent = '正在把您的话转成文字…';
      stateSub.textContent = '稍等一下，马上就好';
      micBtn.querySelector('.lbl').textContent = '正在认字…';
    }

    clearStuck();
    stuckTimer = setTimeout(() => {
      if (stage === 'thinking' && !confirmCtx) {
        resetToIdle();
        UI.toast('这次没听清（识别超时），您再说一遍试试', 'err');
      }
    }, 28000);
  }

  micBtn.addEventListener('click', () => {
    if (stage === 'idle' || stage === 'done') {
      if (stage === 'done') { resetToIdle(); }
      startListening();
    } else if (stage === 'listening') {
      stopListening();
    }
  });

  /* ---------------- 识别确认 ---------------- */
  let aiResult = null;      // 智能体研判结果
  let aiSeq = 0;            // 防止旧请求覆盖新结果
  let aiPending = false;    // 研判进行中（确认页要显示「正在研判」，提交前要等一下）
  let aiWait = null;        // 研判完成的 Promise，提交按钮用它等结果
  let aiSettle = null;      // 上述 Promise 的 resolve

  /* 给提交按钮留一个「等研判」的把手：8 秒兜底放行，防止请求挂住把按钮锁死 */
  function armAiWait() {
    let done = false;
    aiWait = new Promise(res => {
      aiSettle = () => { if (!done) { done = true; res(); } };
      setTimeout(aiSettle, 8000);
    });
  }
  let polishSeq = 0;        // 同音字校正的请求序号
  let confirmCtx = null;    // 当前确认页的上下文

  /* 本机识别服务地址（同音字校正与研判都挂在这个服务上） */
  function relayBase() {
    try {
      const c = window.Speech && Speech.loadConfig ? Speech.loadConfig() : null;
      const ep = (c && c.endpoint) || 'http://localhost:8124/asr';
      return ep.replace(/\/asr\/?$/, '');
    } catch (e) { return 'http://localhost:8124'; }
  }

  /* 同音字校正：识别结果里「关门/楼税」这类同音错字，交给智能体按上下文改回来。
     只改字，不改句式；接口不可用时静默跳过，老人端不受影响。 */
  function polishText(text, seq) {
    /* 线上静态托管连不到本机中继，跳过校正，别让控制台刷报错 */
    try {
      if (location.protocol === 'https:' && window.Speech && Speech.pageIsLocal && !Speech.pageIsLocal()) {
        return Promise.resolve(null);
      }
    } catch (e) {}
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, 6000);
    return fetch(relayBase() + '/polish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text }),
      signal: ctrl ? ctrl.signal : undefined
    }).then(r => r.json()).then(d => {
      clearTimeout(timer);
      return seq === polishSeq ? d : null;
    }).catch(() => { clearTimeout(timer); return null; });
  }

  function showPolishNote(info) {
    const box = $('#polishNote');
    if (!box) return;
    if (!info) { box.hidden = true; return; }
    $('#pnCount').textContent = info.fixes.length;
    $('#pnOrig').textContent = '识别原文：' + info.orig;
    $('#pnOrig').hidden = true;
    $('#pnToggle').textContent = '看原文';
    box.hidden = false;
  }

  function paintConfirm() {
    if (!confirmCtx) return;
    const cls = confirmCtx.cls;
    const fill = confirmCtx.fill;
    const staff = confirmCtx.staff;
    const ai = aiResult;
    const esc = SY.escapeHtml;

    const type = ai ? ai.type : cls.type;
    const urgency = ai ? ai.urgency : cls.urgency;

    const rows = [
      { k: '要办的事', v: type },
      { k: '去的地方', v: fill.filled.location },
      { k: '联系人', v: fill.filled.guardian || elder.guardian },
      { k: '联系电话', v: fill.filled.phone || elder.phone }
    ];

    let html = rows.map(r =>
      '<div class="row"><span class="k">' + r.k + '</span><span class="v' +
      (r.v ? '' : ' miss') + '">' + (r.v || '待补充') + '</span></div>'
    ).join('');

    html += '<div class="row" style="grid-column:1/-1"><span class="k">会自动派给</span><span class="v">' +
      (staff ? staff.name + '（' + staff.org + '）' : '社区值班人员') + '</span></div>';

    if (urgency === '紧急') {
      html += '<div class="row" style="grid-column:1/-1"><span class="k">紧急程度</span>' +
        '<span class="v miss">紧急 · 已置顶提醒</span></div>';
    } else if (urgency === '较急') {
      html += '<div class="row" style="grid-column:1/-1"><span class="k">紧急程度</span>' +
        '<span class="v">较急 · 当天处理</span></div>';
    }

    if (ai && ai.suggest) {
      html += '<div class="row" style="grid-column:1/-1"><span class="k">智能体建议</span>' +
        '<span class="v">' + esc(ai.suggest) + '</span></div>';
    } else if (aiPending) {
      /* 研判要 2–3 秒。先占位，让「正在研判」可见，
         否则观众看到的是确认页上压根没有这一栏，以为没接智能体。 */
      html += '<div class="row" style="grid-column:1/-1"><span class="k">智能体建议</span>' +
        '<span class="v" style="color:var(--slate-l)">正在研判…</span></div>';
    }
    if (ai && ai.missing && ai.missing.length) {
      html += '<div class="row" style="grid-column:1/-1"><span class="k">还需要补</span>' +
        '<span class="v miss">' + esc(ai.missing.join('、')) + '</span></div>';
    }

    $('#filledBox').innerHTML = html;
  }

  function buildConfirm(text, source) {
    pendingText = String(text || '').trim();
    inputSource = source || '语音';
    if (!pendingText) { resetToIdle(); return; }

    const cls = SY.classify(pendingText);
    const fill = SY.autoFill(pendingText, elder);
    const staff = SY.staffById(SY.assigneeFor(cls.type));

    confirmCtx = { cls, fill, staff };
    aiResult = null;
    /* 从确认页第一帧就占位：同音字校正 + 研判加起来要 1–3 秒，
       中间这段真空期如果不占位，观众会以为这一栏根本不存在。 */
    aiPending = !!(window.Dify && Dify.isConfigured());
    aiWait = null;
    if (aiSettle) { const f = aiSettle; aiSettle = null; f(); }
    if (aiPending) armAiWait();
    polishSeq++;
    showPolishNote(null);

    $('#saidText').textContent = pendingText;
    paintConfirm();

    stateMain.textContent = '您看，是不是这个意思';
    stateSub.textContent = '';
    setStage('confirm');

    const seq = polishSeq;

    // ① 先校正同音字：改完再用校正后的句子去做研判，避免「楼税」这类错字带偏分类
    polishText(pendingText, seq).then(d => {
      if (seq !== polishSeq) return pendingText;
      if (d && d.ok && d.changed && d.text && d.text !== pendingText) {
        showPolishNote({ orig: pendingText, fixes: d.fixes || [] });
        pendingText = d.text;
        $('#saidText').textContent = pendingText;
        // 类型、地点等信息跟着校正后的句子重算
        const c2 = SY.classify(pendingText);
        const f2 = SY.autoFill(pendingText, elder);
        confirmCtx = { cls: c2, fill: f2, staff: SY.staffById(SY.assigneeFor(c2.type)) };
        paintConfirm();
        stateSub.textContent = '已按上下文改正 ' + (d.fixes || []).length + ' 处同音字';
      }
      return pendingText;
    }).then(text => {
      if (seq !== polishSeq) return;
      if (!(window.Dify && Dify.isConfigured())) return;
      // ② 智能体研判：失败或超时自动退回本地规则
      aiPending = true;
      if (!aiWait) armAiWait();
      paintConfirm();                       // 先把「正在研判…」显示出来
      stateSub.textContent = stateSub.textContent || '智能体正在核对…';
      const aseq = ++aiSeq;
      Dify.judge({ text: text, elder: elder }).then(r => {
        if (aseq === aiSeq && seq === polishSeq) {
          if (r) {
            aiResult = r;
            paintConfirm();
            stateSub.textContent = '智能体已核对，可以直接改上面的话';
          } else {
            paintConfirm();
            stateSub.textContent = '智能体没响应，已按本地规则判定';
          }
        }
      }).then(() => {
        if (aseq !== aiSeq) return;          // 已被新的一次识别取代，别动新流程的把手
        aiPending = false;
        paintConfirm();
        if (aiSettle) { const f = aiSettle; aiSettle = null; f(); }
      });
    });
  }

  $('#pnToggle').addEventListener('click', () => {
    const o = $('#pnOrig');
    o.hidden = !o.hidden;
    $('#pnToggle').textContent = o.hidden ? '看原文' : '收起原文';
  });

  $('#retryBtn').addEventListener('click', () => {
    aiSeq++;                                 // 作废进行中的研判
    polishSeq++;                             // 作废进行中的校正
    resetToIdle();
    startListening();
  });

  let submitting = false;
  $('#submitTicketBtn').addEventListener('click', () => {
    if (submitting) return;
    const btn = $('#submitTicketBtn');
    /* 老人手快，确认页一出现就点「就这样报」，此时研判往往还在路上（2–4 秒）。
       等它一下（最多 4 秒），别让第一条工单丢了智能体建议。 */
    if (aiPending && aiWait) {
      submitting = true;
      const old = btn.textContent;
      btn.disabled = true;
      btn.textContent = '智能体正在核对…';
      const race = Promise.race([
        aiWait,
        new Promise(res => setTimeout(res, 4000))
      ]);
      race.then(() => {
        submitting = false;
        btn.disabled = false;
        btn.textContent = old;
        doSubmit();
      });
      return;
    }
    doSubmit();
  });

  function doSubmit() {
    const text = ($('#saidText').innerText || '').trim();
    if (!text) { UI.toast('内容不能为空', 'err'); return; }
    const ai = aiResult;
    const t = SY.createTicket({
      elderId: elder.id,
      content: text,
      source: inputSource,
      type: ai ? ai.type : undefined,
      urgency: ai ? ai.urgency : undefined,
      ai: ai                                   // 交给 store 做「有效 / 疑似无效」初筛
    });
    showDone(t, ai);
  }

  function showDone(t, ai) {
    setStage('done');
    $('#doneNo').textContent = t.id;
    const staff = SY.staffById(SY.assigneeFor(t.type)) || { name: '社区值班人员', org: '社区' };
    const pol = SY.matchPolicies(elder)[0];

    let say = '您的事我已经报给社区了，工单号 ' + t.id.slice(-3) + '。' + t.type + '，已经通知' + staff.name + '。';
    if (t.urgency === '紧急') say = '已经按紧急件报给社区值班室，' + staff.name + '马上处理。';
    if (ai && ai.reply) say = ai.reply;
    if (pol) say += '另外，您的情况符合' + pol.name + '，' + pol.amount + '，可以让家里人帮您问问社区。';

    $('#doneSay').textContent = say;
    Speech.speak(say);
    renderProgress();
    renderHistory();
    UI.toast('已提交，社区马上就能看到', 'ok');
  }

  $('#btnSpeakAgain').addEventListener('click', () => {
    Speech.speak($('#doneSay').textContent);
  });

  /* 成功页停留后要能接着报下一件。
     原来 done 阶段把麦克风圆整个隐藏了，老人退不回去，只能刷新页面。 */
  $('#btnNewReport').addEventListener('click', () => {
    Speech.stopSpeak();
    pendingText = '';
    confirmCtx = null;
    aiResult = null;
    resetToIdle();
    const card = $('#voiceCard');
    if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    UI.toast('再按一下话筒，就能说下一件事', 'ok');
  });
  $('#btnGoProgress').addEventListener('click', () => {
    $('#progressCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#progressCard').animate(
      [{ boxShadow: '0 0 0 0 rgba(201,148,51,.45)' }, { boxShadow: '0 0 0 14px rgba(201,148,51,0)' }],
      { duration: 1100, easing: 'ease-out' }
    );
  });

  /* ---------------- 进度 ---------------- */
  const STEP_DEF = [
    { lb: '已提交', key: 'createdAt' },
    { lb: '已接单', key: 'acceptedAt' },
    { lb: '处理中', key: 'processingAt' },
    { lb: '已完成', key: 'doneAt' }
  ];
  function stepOf(status) {
    return { '待接单': 0, '已接单': 1, '处理中': 2, '已完成': 3 }[status] || 0;
  }

  function renderProgress() {
    const t = SY.activeTicketOf(elder.id) || SY.ticketsOf(elder.id)[0];
    const box = $('#pcSteps');
    const foot = $('#pcFoot');

    if (!t) {
      $('#pcNo').textContent = '还没有正在办的事';
      box.innerHTML = '<div class="pc-empty"><div class="big">您还没有报过事</div><div>点上面那个大圆，说一句就行</div></div>';
      foot.innerHTML = '';
      return;
    }

    $('#pcNo').textContent = t.id + ' · ' + t.type;
    const cur = stepOf(t.status);
    const staff0 = () => SY.staffById(t.assignee);

    box.innerHTML = STEP_DEF.map((s, i) => {
      const cls = t.status === '已完成' ? (i <= cur ? 'done' : '') : (i < cur ? 'done' : i === cur ? 'now' : '');
      const tm = t[s.key];
      return '<div class="step ' + cls + '">' +
        '<div class="rail"><div class="pt">' +
        '<svg viewBox="0 0 24 24" fill="none"><path d="M4.8 12.6l4.6 4.6L19.4 7.2" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</div></div>' +
        '<div class="body"><div class="lb">' + s.lb + '</div>' +
        '<div class="tm">' + (tm ? SY.fmtTime(tm) : (i === cur ? '进行中' : '待处理')) + '</div></div>' +
        '</div>';
    }).join('');

    // 社区留言（双向沟通的老人侧入口）
    const msgs = (t.messages || []).filter(m => m.from === 'admin' || m.from === 'elder').slice(-1);
    if (msgs.length) {
      const m = msgs[0];
      const who = m.from === 'admin' ? ((staff0() || {}).name || '社区') + ' 留言' : '我说过';
      box.insertAdjacentHTML('beforeend',
        '<div class="pc-msg"><div class="tx"><div class="who">' + who + '</div>' +
        '<div class="b">' + SY.escapeHtml(m.text) + '</div></div>' +
        '<button class="btn btn--ghost" id="pcReply">回一句</button></div>');
      const rp = $('#pcReply');
      if (rp) rp.addEventListener('click', () => replyModal(t));
    }

    const staff = SY.staffById(t.assignee);
    foot.innerHTML =
      '<div style="font-size:12.5px;color:var(--slate);display:flex;align-items:center;gap:6px">' +
      UI.icon('user', 13) +
      (staff ? staff.name + ' · ' + staff.org : '等待社区接单') +
      '</div>' +
      '<button class="link-btn" id="pcAsk">问问进度</button>';

    const ask = $('#pcAsk');
    if (ask) ask.addEventListener('click', () => {
      const msg = t.status === '已完成'
        ? '您报的' + t.type + '已经办完了。'
        : '您报的' + t.type + '，现在是' + t.status + '，' + (staff ? staff.name + '在负责' : '正在安排人') + '。';
      Speech.speak(msg);
      UI.toast(msg);
    });
  }

  $('#pcSpeak').addEventListener('click', () => {
    const t = SY.activeTicketOf(elder.id) || SY.ticketsOf(elder.id)[0];
    if (!t) { Speech.speak('您还没有报过事情。'); return; }
    const staff = SY.staffById(t.assignee);
    Speech.speak('您报的' + t.type + '，现在是' + t.status + '。' + (staff ? staff.name + '在负责。' : ''));
    UI.toast('正在播报');
  });

  /* ---------------- 回复社区留言 ---------------- */
  function replyModal(t) {
    const quick = ['好的，麻烦你们了', '我在家，随时可以来', '能不能下午再来', '我听不太清，麻烦打电话'];
    UI.modal({
      title: '回一句',
      sub: '您说的话会直接发给社区工作人员',
      body:
        '<div class="type-wrap">' +
        '<textarea class="textarea" id="replyTa" style="min-height:110px;font-size:16px" placeholder="想说什么就写下来"></textarea>' +
        '<div><div style="font-size:12px;color:var(--slate-l);margin-bottom:8px">也可以点下面的话</div>' +
        '<div class="quick-row" id="replyQuick">' +
        quick.map(q => '<button class="quick-chip" data-q="' + q + '">' + q + '</button>').join('') +
        '</div></div></div>',
      footer: '<button class="btn btn--ghost" data-close>取消</button><button class="btn btn--amber" id="replyGo">发出去</button>',
      onMount(api) {
        const ta = api.el.querySelector('#replyTa');
        api.el.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => {
          ta.value = b.dataset.q; ta.focus();
        }));
        api.el.querySelector('#replyGo').addEventListener('click', () => {
          const v = ta.value.trim();
          if (!v) { UI.toast('还没写内容', 'err'); return; }
          SY.addMessage(t.id, 'elder', v);
          api.close();
          UI.toast('已经发给社区了', 'ok');
          renderProgress();
        });
        setTimeout(() => ta.focus(), 120);
      }
    });
  }

  /* ---------------- 政策 ---------------- */
  function renderPolicy() {
    const list = SY.matchPolicies(elder).slice(0, 3);
    $('#policyCount').textContent = list.length + ' 项';
    if (!list.length) {
      $('#policyList').innerHTML = '<div class="pc-empty" style="padding:10px 0 4px">暂无匹配的政策</div>';
      return;
    }
    $('#policyList').innerHTML = list.map(p =>
      '<div class="policy-item" data-policy="' + p.id + '">' +
      '<div class="ic">' + UI.icon('shield', 16) + '</div>' +
      '<div class="tx"><div class="n">' + p.name + '</div><div class="a">' + p.target + ' · ' + p.amount + '</div></div>' +
      '<div class="go">' + UI.icon('arrow', 15) + '</div>' +
      '</div>'
    ).join('');

    $('#policyList').querySelectorAll('[data-policy]').forEach(el => {
      el.addEventListener('click', () => {
        const p = SY.policies().find(x => x.id === el.dataset.policy);
        UI.modal({
          title: p.name,
          sub: p.target + ' · ' + p.amount,
          body:
            '<p class="lead" style="margin-bottom:14px">' + p.desc + '</p>' +
            '<div class="card card--pad" style="background:var(--paper);border-style:dashed">' +
            '<div style="font-size:12px;color:var(--slate-l);letter-spacing:.1em;margin-bottom:6px">怎么办理</div>' +
            '<div style="font-size:14.5px;line-height:1.8">带好身份证、户口本到社区服务大厅，或让家里人代办。有不清楚的，按上面的语音按钮问一句就行。</div>' +
            '</div>',
          footer:
            '<button class="btn btn--ghost" data-close>关闭</button>' +
            '<button class="btn btn--amber" data-say>念给我听</button>',
          onMount(api) {
            api.el.querySelector('[data-say]').addEventListener('click', () => {
              Speech.speak(p.name + '。' + p.target + '，' + p.amount + '。' + p.desc);
            });
          }
        });
      });
    });
  }

  /* ---------------- 历史 ---------------- */
  function renderHistory() {
    const list = SY.ticketsOf(elder.id);
    $('#historyCount').textContent = list.length + ' 条';
    if (!list.length) {
      $('#historyList').innerHTML =
        '<div class="empty" style="padding:34px 20px"><div class="ico">' + UI.icon('inbox', 20) + '</div><p>还没有报过事</p></div>';
      return;
    }
    $('#historyList').innerHTML = list.slice(0, 6).map(t => {
      const tone = SY.STATUS[t.status].tone;
      return '<div class="h-row" data-ticket="' + t.id + '">' +
        '<div class="ic">' + UI.icon('file', 17) + '</div>' +
        '<div class="tx"><div class="c">' + SY.escapeHtml(t.content) + '</div>' +
        '<div class="m">' + t.type + ' · ' + SY.fmtTime(t.createdAt) + '</div></div>' +
        '<div class="r"><span class="tag tag--' + tone + '">' + t.status + '</span></div>' +
        '</div>';
    }).join('');

    $('#historyList').querySelectorAll('[data-ticket]').forEach(el => {
      el.addEventListener('click', () => openTicket(el.dataset.ticket));
    });
  }

  function openTicket(id) {
    const t = SY.ticketById(id);
    if (!t) return;
    const staff = SY.staffById(t.assignee);
    UI.modal({
      title: t.type,
      sub: t.id + ' · ' + SY.fmtTime(t.createdAt),
      body:
        '<div class="card card--pad" style="background:#FCFAF5;border-color:#EFE8D8;margin-bottom:14px">' +
        '<div style="font-size:11.5px;color:var(--amber-d);letter-spacing:.14em;font-weight:700;margin-bottom:6px">您当时说的</div>' +
        '<div style="font-size:16px;line-height:1.7">' + SY.escapeHtml(t.content) + '</div></div>' +
        '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">' +
        '<span class="tag tag--' + SY.STATUS[t.status].tone + '">' + t.status + '</span>' +
        '<span class="tag">' + t.source + '上报</span>' +
        '<span class="tag">' + (t.urgency || '一般') + '</span>' +
        (staff ? '<span class="tag tag--blue">' + staff.name + ' · ' + staff.org + '</span>' : '') +
        '</div>' +
        '<div style="font-size:13.5px;color:var(--slate);line-height:2">' +
        '提交时间：' + SY.fmtTime(t.createdAt, true) + '<br>' +
        (t.acceptedAt ? '接单时间：' + SY.fmtTime(t.acceptedAt, true) + '<br>' : '') +
        (t.doneAt ? '办结时间：' + SY.fmtTime(t.doneAt, true) : '') +
        '</div>',
      footer: '<button class="btn btn--ghost" data-close>关闭</button><button class="btn" data-say>念给我听</button>',
      onMount(api) {
        api.el.querySelector('[data-say]').addEventListener('click', () => {
          Speech.speak('您报的' + t.type + '，是' + t.status + '。' + (staff ? staff.name + '在负责。' : ''));
        });
      }
    });
  }

  /* ---------------- 紧急求助 ---------------- */
  const sosCard = $('#sosCard');
  $('#sosBtn').addEventListener('click', () => { sosCard.dataset.armed = '1'; });
  $('#sosCancel').addEventListener('click', () => { sosCard.dataset.armed = '0'; });

  $('#sosYes').addEventListener('click', () => {
    sosCard.dataset.armed = '0';
    const t = SY.createTicket({
      elderId: elder.id,
      content: '【紧急求助】' + elder.name + ' 一键呼叫，未说明具体事由，需立即联系确认。',
      source: '紧急',
      urgency: '紧急',
      type: '其他',
      ai: { valid: true }            // 一键呼救永远按有效诉求处理，不参与初筛
    });
    const now = Date.now();
    t.acceptedAt = now;
    t.responseMin = 1;
    t.status = '已接单';
    t.assignee = 'S01';
    t.escalated = true;
    SY.addMessage(t.id, 'system', '紧急求助：已推送老人档案与住址至值班室，置顶强提醒。');
    SY.updateElder(elder.id, {}); // 触发持久化
    localStorage.setItem('SY_DB_V1', JSON.stringify(SY.db));

    const msg = '已经通知社区值班室了，' + elder.name + '，' + elder.address + '。值班的人马上联系您，别着急。';
    Speech.speak(msg);

    UI.modal({
      title: '社区值班室已收到',
      sub: '已推送您的档案与住址 · ' + SY.fmtClock(now),
      size: 'sm',
      body:
        '<div style="display:flex;flex-direction:column;gap:12px">' +
        '<div class="card card--pad" style="background:var(--neg-bg);border-color:#EFD6D3">' +
        '<div style="font-size:12px;color:var(--neg);letter-spacing:.12em;font-weight:700;margin-bottom:6px">已通知</div>' +
        '<div style="font-size:15px;line-height:1.8">张桂芳（第三网格 · 值班）<br>内线 801</div></div>' +
        '<div style="font-size:13.5px;color:var(--slate);line-height:1.9">' +
        '工作人员会看到您的姓名、年龄、住址、既往病史和紧急联系人。' +
        '<br>如果情况危急，请同时拨打 120。</div>' +
        '</div>',
      footer:
        '<button class="btn btn--ghost" data-close>我知道了</button>' +
        '<a class="btn btn--danger" href="tel:120">拨打 120</a>',
      onMount(api) {
        api.el.querySelector('[data-close]').addEventListener('click', () => {
          renderProgress(); renderHistory();
        });
      }
    });
    renderProgress(); renderHistory();
  });

  /* ---------------- 手写输入 ---------------- */
  $('#btnHandwrite').addEventListener('click', () => {
    UI.modal({
      title: '手写输入',
      sub: '在小黑板上把想说的话写下来，写完点「认一下」',
      body:
        '<div class="hw-wrap">' +
        '<div class="hw-canvas-box" id="hwBox"><canvas id="hwCanvas"></canvas>' +
        '<div class="ph">在这里写字</div></div>' +
        '<div class="hw-tools"><button class="link-btn" id="hwClear">擦掉重写</button>' +
        '<span class="grow"></span><span class="tag" id="hwBadge">笔画识别</span></div>' +
        '<p class="hw-note">写完点「认一下」，由手写识别服务辨认笔迹；认出来以后会自动校正同音字（需本机启动识别服务）。</p>' +
        '</div>',
      footer: '<button class="btn btn--ghost" data-close>取消</button><button class="btn btn--amber" id="hwGo">认一下</button>',
      onMount(api) {
        const box = api.el.querySelector('#hwBox');
        const cv = api.el.querySelector('#hwCanvas');
        const ctx = cv.getContext('2d');
        let drawing = false, dirty = false;

        function fit() {
          const r = box.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          const img = dirty ? cv.toDataURL() : null;
          cv.width = r.width * dpr; cv.height = r.height * dpr;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.lineWidth = 3.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
          ctx.strokeStyle = '#16304F';
          if (img) { const im = new Image(); im.onload = () => ctx.drawImage(im, 0, 0, r.width, r.height); im.src = img; }
        }
        setTimeout(fit, 30);

        function pos(e) {
          const r = cv.getBoundingClientRect();
          const p = e.touches ? e.touches[0] : e;
          return { x: p.clientX - r.left, y: p.clientY - r.top };
        }
        function down(e) {
          e.preventDefault();
          drawing = true; dirty = true; box.classList.add('written');
          const p = pos(e); ctx.beginPath(); ctx.moveTo(p.x, p.y);
        }
        function move(e) {
          if (!drawing) return;
          e.preventDefault();
          const p = pos(e); ctx.lineTo(p.x, p.y); ctx.stroke();
        }
        function up() { drawing = false; }

        cv.addEventListener('mousedown', down);
        cv.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
        cv.addEventListener('touchstart', down, { passive: false });
        cv.addEventListener('touchmove', move, { passive: false });
        cv.addEventListener('touchend', up);

        /* 画布只有笔迹、没有底色：导出前铺一层白纸，否则透明 PNG 会被模型当成黑底 */
        function exportPNG() {
          const off = document.createElement('canvas');
          off.width = cv.width; off.height = cv.height;
          const o = off.getContext('2d');
          o.fillStyle = '#FFFFFF';
          o.fillRect(0, 0, off.width, off.height);
          o.drawImage(cv, 0, 0);
          return off.toDataURL('image/png');
        }

        /* 笔迹太少时模型只能瞎猜，先拦一道 */
        function inkPixels() {
          const w = 240, h = Math.max(1, Math.round(240 * cv.height / cv.width));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const o = c.getContext('2d');
          o.fillStyle = '#FFFFFF'; o.fillRect(0, 0, w, h);
          o.drawImage(cv, 0, 0, w, h);
          const d = o.getImageData(0, 0, w, h).data;
          let n = 0;
          for (let i = 0; i < d.length; i += 4) { if (d[i] < 190) n++; }
          return n;
        }

        api.el.querySelector('#hwClear').addEventListener('click', () => {
          ctx.clearRect(0, 0, cv.width, cv.height);
          dirty = false; box.classList.remove('written');
        });

        api.el.querySelector('#hwGo').addEventListener('click', async () => {
          if (!dirty) { UI.toast('还没写呢', 'err'); return; }
          if (inkPixels() < 600) { UI.toast('字有点少，再多写几个字', 'warn'); return; }
          const btn = api.el.querySelector('#hwGo');
          btn.disabled = true;
          let sec = 0;
          btn.textContent = '正在认字…';
          const tick = setInterval(() => { sec++; btn.textContent = '正在认字…' + sec + 's'; }, 1000);
          try {
            const res = await Speech.recognizeHandwriting(exportPNG());
            api.close();
            if (res.simulated) UI.toast('识别未接通，已改用示例文字：' + (res.error || ''), 'warn');
            setTimeout(() => buildConfirm(res.text, '手写'), 180);
          } catch (err) {
            const msg = (err && err.name === 'AbortError') ? '认字超时了，再试一次' : ('识别失败：' + err.message);
            UI.toast(msg, 'err');
          } finally {
            clearInterval(tick);
            btn.disabled = false; btn.textContent = '认一下';
          }
        });
        setTimeout(() => api.el.querySelector('#hwGo').focus(), 100);
      }
    });
  });

  /* ---------------- 打字输入 ---------------- */
  $('#btnType').addEventListener('click', () => {
    UI.modal({
      title: '打字输入',
      sub: '用拼音打出来，也可以用下面的常用话',
      body:
        '<div class="type-wrap">' +
        '<textarea class="textarea" id="typeTa" style="min-height:120px;font-size:16px" placeholder="想说啥就写啥，比如：家里水管漏水了"></textarea>' +
        '<div><div style="font-size:12px;color:var(--slate-l);margin-bottom:8px">常用的话，点一下就填上</div>' +
        '<div class="quick-row" id="quickRow"></div></div>' +
        '</div>',
      footer: '<button class="btn btn--ghost" data-close>取消</button><button class="btn btn--amber" id="typeGo">就这句</button>',
      onMount(api) {
        const ta = api.el.querySelector('#typeTa');
        api.el.querySelector('#quickRow').innerHTML = SY_DATA.quickPhrases
          .map(p => '<button class="quick-chip" data-p="' + p + '">' + p + '</button>').join('');
        api.el.querySelectorAll('[data-p]').forEach(b => {
          b.addEventListener('click', () => {
            ta.value = (ta.value ? ta.value + '，' : '') + b.dataset.p;
            ta.focus();
          });
        });
        api.el.querySelector('#typeGo').addEventListener('click', () => {
          const v = ta.value.trim();
          if (!v) { UI.toast('还没写内容', 'err'); return; }
          api.close();
          setTimeout(() => buildConfirm(v, '打字'), 180);
        });
        setTimeout(() => ta.focus(), 120);
      }
    });
  });

  /* ---------------- 设置 ---------------- */
  function openSettings() {
    const cfg = Speech.loadConfig();
    const live = !!(Speech.realMode && Speech.realMode());
    const offline = !!(Speech.relayState && Speech.relayState() === false);
    const stateTxt = live ? '方言识别已连接' : (offline ? '中继未启动' : '原型演示中');
    const stateTag = live ? 'tag--green' : 'tag--amber';
    UI.modal({
      title: '设置',
      sub: '语音识别服务、播报与个人信息',
      size: 'lg',
      body:
        '<div class="set-sec">' +
        '<div class="h">语音识别服务 <span class="tag ' + stateTag + '">' + stateTxt + '</span></div>' +
        '<div style="font-size:12.5px;color:var(--slate-l);line-height:1.8;margin-bottom:14px">' +
        '方言识别由本机的「语音识别中转服务」提供（讯飞听写 · 中原官话），密钥只存在服务端，网页里不放。' +
        '中转服务没启动时会自动改用本地模拟，演示不会中断。' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
        '<div class="field"><label>识别服务地址（Endpoint）</label>' +
        '<input class="input" id="cfgEndpoint" placeholder="https://your-asr/api/recognize" value="' + (cfg.endpoint || '') + '"></div>' +
        '<div class="field"><label>API Key</label>' +
        '<input class="input" id="cfgKey" type="password" placeholder="sk-... / 应用密钥" value="' + (cfg.apiKey || '') + '"></div>' +
        '<div class="field"><label>AppID（部分平台需要）</label>' +
        '<input class="input" id="cfgAppId" placeholder="可选" value="' + (cfg.appId || '') + '"></div>' +
        '<div class="field"><label>方言</label>' +
        '<select class="select" id="cfgDialect">' +
        '<option value="zhongyuan"' + (cfg.dialect === 'zhongyuan' ? ' selected' : '') + '>中原官话</option>' +
        '<option value="mandarin"' + (cfg.dialect === 'mandarin' ? ' selected' : '') + '>普通话</option>' +
        '</select></div>' +
        '</div></div>' +

        '<div class="set-sec">' +
        '<div class="h">手写识别服务</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">' +
        '<div class="field"><label>识别服务地址</label>' +
        '<input class="input" id="cfgHw" placeholder="http://localhost:8124/hw" value="' + (cfg.handwritingEndpoint || '') + '"></div>' +
        '<div class="field"><label>API Key</label>' +
        '<input class="input" id="cfgHwKey" type="password" placeholder="留空即可，密钥在服务端" value="' + (cfg.handwritingKey || '') + '"></div>' +
        '</div></div>' +

        '<div class="set-sec">' +
        '<div class="h">播报</div>' +
        '<div class="set-row"><div class="lb">语音播报<small>提交结果、进度、政策都会念给您听</small></div>' +
        '<label class="switch"><input type="checkbox" id="cfgTts"' + (cfg.ttsEnabled ? ' checked' : '') + '><span></span></label></div>' +
        '<div class="set-row"><div class="lb">语速<small>觉得快或慢，可以调一下</small></div>' +
        '<div class="fs-group" id="rateGroup">' +
        '<button data-rate="0.8"' + (cfg.ttsRate == 0.8 ? ' class="on"' : '') + '>慢一点</button>' +
        '<button data-rate="0.95"' + (cfg.ttsRate == 0.95 ? ' class="on"' : '') + '>正好</button>' +
        '<button data-rate="1.1"' + (cfg.ttsRate == 1.1 ? ' class="on"' : '') + '>快一点</button>' +
        '</div></div>' +
        '</div>' +

        '<div class="set-sec">' +
        '<div class="h">我的档案</div>' +
        '<div style="font-size:13px;line-height:2;color:var(--slate)">' +
        '姓名：' + elder.name + '（' + elder.age + ' 岁）<br>' +
        '住址：' + elder.address + '<br>' +
        '紧急联系人：' + elder.guardian + ' ' + elder.guardianPhone + '<br>' +
        '档案编号：' + elder.id + '</div>' +
        '</div>',
      footer:
        '<button class="btn btn--ghost" data-reset>恢复默认</button>' +
        '<span style="flex:1"></span>' +
        '<button class="btn btn--ghost" data-close>取消</button>' +
        '<button class="btn btn--amber" data-save>保存</button>',
      onMount(api) {
        api.el.querySelectorAll('#rateGroup button').forEach(b => {
          b.addEventListener('click', () => {
            api.el.querySelectorAll('#rateGroup button').forEach(x => x.classList.remove('on'));
            b.classList.add('on');
          });
        });
        api.el.querySelector('[data-reset]').addEventListener('click', () => {
          Speech.saveConfig(Speech.DEFAULTS);
          Speech.stopSpeak();
          UI.toast('已恢复默认设置', 'ok');
          api.close();
          updateModeTag();
        });
        api.el.querySelector('[data-save]').addEventListener('click', () => {
          const rateBtn = api.el.querySelector('#rateGroup .on');
          Speech.saveConfig({
            provider: api.el.querySelector('#cfgEndpoint').value.trim() ? 'custom' : 'mock',
            endpoint: api.el.querySelector('#cfgEndpoint').value.trim(),
            apiKey: api.el.querySelector('#cfgKey').value.trim(),
            appId: api.el.querySelector('#cfgAppId').value.trim(),
            dialect: api.el.querySelector('#cfgDialect').value,
            handwritingEndpoint: api.el.querySelector('#cfgHw').value.trim(),
            handwritingKey: api.el.querySelector('#cfgHwKey').value.trim(),
            ttsEnabled: api.el.querySelector('#cfgTts').checked,
            ttsRate: rateBtn ? parseFloat(rateBtn.dataset.rate) : 0.95
          });
          updateModeTag();
          api.close();
          UI.toast('设置已保存', 'ok');
        });
      }
    });
  }

  function updateModeTag() {
    const live = !!(Speech.realMode && Speech.realMode());
    const tag = $('#asrModeTag');
    if (!tag) return;
    if (live) {
      tag.textContent = '方言识别';
      tag.className = 'tag tag--green';
      tag.title = '已连接本机语音识别中转服务（讯飞听写 · 中原官话）';
    } else if (Speech.relayState && Speech.relayState() === false) {
      tag.textContent = '模拟演示';
      tag.className = 'tag tag--amber';
      tag.title = '没找到语音识别中转服务，当前使用本地模拟。双击 asr-relay/start-asr.bat 可开启真识别';
    } else {
      tag.textContent = '识别待命';
      tag.className = 'tag tag--amber';
      tag.title = '正在检测语音识别服务';
    }
  }

  $('#btnSettings').addEventListener('click', openSettings);
  $('#btnLogout').addEventListener('click', () => {
    UI.confirm({ title: '要退出吗', text: '退出后需要重新输入 ID 和密码。', okText: '退出', danger: true })
      .then(ok => {
        if (!ok) return;
        SY.logout('elder'); Speech.stopSpeak();
        location.replace('index.html?role=elder');
      });
  });

  /* 播报开关 */
  let ttsOn = Speech.loadConfig().ttsEnabled;
  function paintTtsBtn() {
    const b = $('#btnSpeakToggle');
    b.style.color = ttsOn ? '' : 'var(--slate-xl)';
    b.title = ttsOn ? '语音播报：开' : '语音播报：关';
  }
  $('#btnSpeakToggle').addEventListener('click', () => {
    ttsOn = !ttsOn;
    Speech.saveConfig({ ttsEnabled: ttsOn });
    paintTtsBtn();
    if (!ttsOn) Speech.stopSpeak();
    UI.toast(ttsOn ? '语音播报已打开' : '语音播报已关闭', 'ok');
  });

  /* ---------------- 启动 ---------------- */
  function boot() {
    SY.touchSession();                 // 长期免登录：进页面顺手续期
    initHeader();
    updateModeTag();
    // 问一下本机的中转服务在不在，在线就用讯飞真识别，离线就退回演示
    if (Speech.probe) Speech.probe().then(() => updateModeTag());
    paintTtsBtn();
    renderPolicy();
    renderProgress();
    renderHistory();
    SY.onChange(() => { renderProgress(); });
    resetToIdle();

    if (!Speech.supportsTTS) {
      $('#speakHint').innerHTML = '<span style="font-size:11.5px;color:var(--slate-xl)">当前浏览器不支持语音播报，可用文字阅读</span>';
    }
  }

  boot();
})();
