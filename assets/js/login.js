/* 登录页交互 */
(function () {
  'use strict';

  const roleBox = document.querySelector('.roles');
  const form = document.getElementById('loginForm');
  const uid = document.getElementById('uid');
  const pwd = document.getElementById('pwd');
  const errBox = document.getElementById('loginError');
  const errText = document.getElementById('loginErrorText');
  const submit = document.getElementById('submitBtn');
  const uidLabel = document.getElementById('uidLabel');
  const uidHint = document.getElementById('uidHint');
  const hint = document.getElementById('rememberHint');
  let role = 'elder';

  const COPY = {
    elder: {
      label: '老人档案编号',
      hint: 'ID 由社区在录入档案时分配，与您的个人信息一一对应',
      ph: '例如 E1001'
    },
    admin: {
      label: '社区工作工号',
      hint: '工号由街道统一分配，登录后按职责范围查看工单',
      ph: '例如 sg001'
    }
  };

  function setRole(next, keepValues) {
    role = next;
    roleBox.dataset.role = next;
    roleBox.querySelectorAll('[data-role-btn]').forEach(b => {
      b.classList.toggle('on', b.dataset.roleBtn === next);
    });
    uidLabel.textContent = COPY[next].label;
    uidHint.textContent = DEMO
      ? '演示模式：直接点上面的身份卡即可进入，不用输编号和密码'
      : COPY[next].hint;
    uid.placeholder = COPY[next].ph;
    // 免登录提示只对老人端显示
    if (hint) hint.style.display = next === 'elder' ? '' : 'none';
    hideError();
    if (!keepValues) { uid.value = ''; pwd.value = ''; }
    uid.focus({ preventScroll: true });
  }

  /* 演示直通：链接带 ?demo=1 时，点身份卡就直接进，不用输编号和密码。
     扫码看演示的评委、现场答辩都不必记演示账号。 */
  const DEMO = (() => {
    try { return new URLSearchParams(location.search).get('demo') === '1'; } catch (e) { return false; }
  })();

  function demoEnter(r) {
    const ok = r === 'admin'
      ? SY.login(SY_DATA.accounts.admin.id, SY_DATA.accounts.admin.password, 'admin', true)
      : (function () {
          const e0 = SY.elders()[0];
          return e0 ? SY.login(e0.id, e0.password, 'elder', true) : { ok: false };
        })();
    if (!ok || !ok.ok) { showError('演示账号不可用，请手动输入'); return; }
    submit.classList.add('loading');
    submit.querySelector('.txt').textContent = '演 示 直 通';
    setTimeout(() => {
      location.href = (r === 'elder' ? 'elder.html' : 'admin.html') + (location.hash || '');
    }, 300);
  }

  roleBox.querySelectorAll('[data-role-btn]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.roleBtn === role && !DEMO) return;
      setRole(btn.dataset.roleBtn);
      if (DEMO) demoEnter(btn.dataset.roleBtn);
    });
  });

  /* 密码可见切换 */
  document.getElementById('pwToggle').addEventListener('click', function () {
    const show = pwd.type === 'password';
    pwd.type = show ? 'text' : 'password';
    this.style.color = show ? '#12233A' : '';
  });

  document.querySelectorAll('[data-fill]').forEach(chip => {
    chip.addEventListener('click', () => {
      const [r, id, pw] = chip.dataset.fill.split('|');
      setRole(r);
      uid.value = id;
      pwd.value = pw;
      hideError();
      submit.focus({ preventScroll: true });
    });
  });

  function showError(msg) {
    errText.textContent = msg;
    errBox.classList.add('show');
    errBox.style.animation = 'none';
    void errBox.offsetWidth;
    errBox.style.animation = '';
  }
  function hideError() { errBox.classList.remove('show'); }

  form.addEventListener('submit', e => {
    e.preventDefault();
    hideError();
    if (!uid.value.trim()) { showError('请输入唯一 ID'); uid.focus(); return; }
    if (!pwd.value) { showError('请输入密码'); pwd.focus(); return; }

    submit.classList.add('loading');
    submit.querySelector('.txt').textContent = '正 在 验 证';

    setTimeout(() => {
      const res = SY.login(uid.value, pwd.value, role);
      if (!res.ok) {
        submit.classList.remove('loading');
        submit.querySelector('.txt').textContent = '进 入 系 统';
        showError(res.msg);
        return;
      }
      submit.querySelector('.txt').textContent = '验 证 通 过';
      setTimeout(() => {
        location.href = (role === 'elder' ? 'elder.html' : 'admin.html') + (location.hash || '');
      }, 260);
    }, 420);
  });

  [uid, pwd].forEach(el => el.addEventListener('input', hideError));

  /* 已登录则直接进入：老人端长期保留，社区端只在当前标签页有效。
     ★ 带 ?role= 进来时只认这个角色 ★
     否则同一个浏览器里登过老人端（localStorage 长期免登录），
     再从社区端入口进来会被拽回老人端页面，演示时两端不断串台。 */
  const wantRole = (new URLSearchParams(location.search).get('role') || '').toLowerCase();
  const e = SY.touchSession ? SY.touchSession('elder') : SY.session('elder');
  const a = SY.session('admin');
  const last = SY.lastRole ? SY.lastRole() : 'elder';
  const elderAlive = !!(e && SY.elderById(e.id));

  if (wantRole === 'admin') {
    if (a) location.replace('admin.html' + (location.hash || ''));
    else { setRole('admin', true); uid.focus({ preventScroll: true }); }
  } else if (wantRole === 'elder') {
    if (elderAlive) location.replace('elder.html');
    else { setRole('elder', true); uid.focus({ preventScroll: true }); }
  } else if (elderAlive && (last === 'elder' || !a)) {
    location.replace('elder.html');
  } else if (a) {
    location.replace('admin.html' + (location.hash || ''));
  } else if (elderAlive) {
    location.replace('elder.html');
  } else {
    uid.focus();
  }

  /* 扫码进来时先把「演示模式」的提示亮出来，不然看到的还是那句要编号的说明 */
  if (DEMO && !wantRole) setRole(role, true);
})();
