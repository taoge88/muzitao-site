// 激活码自助领取：数据存 Supabase（与记账同一项目），码只在数据库里。
// publishable key 是公开键，数据靠 RLS + 后台函数保护；普通用户读不到码库。
const ACT_CONFIG = {
  SUPABASE_URL: 'https://yjjxcsdvessfrbyvmvjo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_aSX0AqO6UEWYaFo-5k-JMQ_glfQu4u-'
};
const sb = window.supabase.createClient(ACT_CONFIG.SUPABASE_URL, ACT_CONFIG.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtTime = t => new Date(t).toLocaleString('zh-CN', { hour12: false });
const maskEmail = e => { const p = String(e || '').split('@')[0]; return p.length > 3 ? p.slice(0, 2) + '***@' + String(e).split('@')[1] : e; };
// 显示「名字（打码邮箱）」；没填名字时只显示打码邮箱
const displayUser = (name, email) => String(name || '').trim()
  ? `${String(name).trim()}（${maskEmail(email)}）` : maskEmail(email);

const state = { user: null, isAdmin: false, approved: false, profileName: '', lines: [], settings: null,
  view: 'claim', enteredApp: false, boardPeriod: 'all', myPage: 0, myTotal: 0, adminLoaded: {} };
// 刷新序号：退出/切换账号后，旧 refresh 的异步结果一律作废，不能把导航又显示回来
let refreshSeq = 0;
function clearUserUI() {
  $('act-user').textContent = '';
  $('act-nav-admin').hidden = true;
  $('act-nav-admin').style.display = 'none';
  $('act-notice').hidden = true;
  $('act-notice').style.display = 'none';
}
const PAGE_SIZE = 10;

function banner(msg) { const b = $('act-banner'); b.hidden = !msg; b.textContent = msg || ''; }
function setupBanner() {
  banner('后台数据库还没开通：请管理员在 Supabase 后台 SQL Editor 执行 supabase-activation.sql 后刷新本页。');
}

async function init() {
  const { data } = await sb.auth.getSession();
  state.user = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, session) => {
    const uid = session?.user?.id || null;
    if (uid !== (state.user?.id || null)) {
      state.user = session?.user || null;
      state.enteredApp = false; state.view = 'claim';
      refresh();
    }
  });
  await refresh();
}

// 管理员判断与记账一致：记账 profiles.is_admin 为准。
// 双查：is_admin() 函数 + 直查自己在记账 profiles 的 is_admin，任一为真即管理员。
// 只查一次 RPC 时，刚登录会话令牌还没跟上会误判成普通用户、被送去等待审核。
async function checkAdmin() {
  const [rpc, prof] = await Promise.all([
    sb.rpc('is_admin'),
    sb.from('profiles').select('is_admin').eq('user_id', state.user.id).maybeSingle()
  ]);
  return {
    isAdmin: rpc.data === true || prof.data?.is_admin === true,
    failed: !!rpc.error && !!prof.error
  };
}

async function refresh() {
  const seq = ++refreshSeq;
  banner('');
  if (!state.user) { clearUserUI(); show('auth'); return; }
  // 先与本地会话对齐，避免刚登录时 state.user 与令牌不一致
  const { data: sess } = await sb.auth.getSession();
  if (seq !== refreshSeq) return;
  if (sess.session?.user && sess.session.user.id !== state.user.id) {
    state.user = sess.session.user;
    state.enteredApp = false; state.view = 'claim';
  }
  const uid = state.user.id;
  const stale = () => seq !== refreshSeq || (state.user?.id || null) !== uid;
  // 管理员判断 + 申请资料
  let adminCheck = await checkAdmin();
  if (stale()) return;
  if (adminCheck.failed) { setupBanner(); clearUserUI(); show('auth'); return; }
  state.isAdmin = adminCheck.isAdmin;
  let { data: profile, error } = await sb.from('act_profiles')
    .select('*').eq('user_id', state.user.id).maybeSingle();
  if (stale()) return;
  if (error) { setupBanner(); clearUserUI(); show('auth'); return; }
  // 没判出管理员、又没通过审核（将进等待审核）时延迟重查一次：
  // 登录瞬间令牌传播慢会让 is_admin 误报 false，管理员不能被挡在等待审核。
  if (!state.isAdmin && profile?.approved !== true) {
    await new Promise(r => setTimeout(r, 700));
    if (stale()) return;
    adminCheck = await checkAdmin();
    if (stale()) return;
    state.isAdmin = adminCheck.isAdmin;
  }
  // 注册时填的名字存在 auth user_metadata（本机 localStorage 兜底），首次登录写入申请资料
  const metaName = String(state.user.user_metadata?.name
    || localStorage.getItem('act_pending_name') || '').trim();
  // 管理员自愈：没有申请资料就建已批准的，有未批准的直接批准，永不进等待审核
  if (state.isAdmin && (!profile || profile.approved !== true)) {
    const row = { user_id: state.user.id, email: state.user.email, approved: true };
    if (!profile || ('name' in profile && !profile.name && metaName)) row.name = metaName;
    let up = await sb.from('act_profiles').upsert(row).select().single();
    if (up.error && 'name' in row) { // name 列还没建时退回旧写法
      delete row.name;
      up = await sb.from('act_profiles').upsert(row).select().single();
    }
    if (stale()) return;
    if (up.data) profile = up.data;
  }
  if (!profile && !state.isAdmin) {
    let ins = await sb.from('act_profiles')
      .insert({ user_id: state.user.id, email: state.user.email, name: metaName }).select().single();
    if (ins.error) // name 列还没建（SQL 未跑）时退回旧写法，不挡注册
      ins = await sb.from('act_profiles')
        .insert({ user_id: state.user.id, email: state.user.email }).select().single();
    profile = ins.data || null;
    if (stale()) return;
  }
  // name 列已建、资料里还没名字、但注册时填过：补写进去
  if (profile && 'name' in profile && !profile.name && metaName) {
    const { error: nameErr } = await sb.rpc('act_set_name', { p_name: metaName });
    if (stale()) return;
    if (!nameErr) profile.name = metaName;
  }
  state.profileName = String(profile?.name || '').trim();
  state.approved = state.isAdmin || profile?.approved === true;
  const linesRes = await sb.from('act_lines').select('*').order('sort');
  if (stale()) return;
  const setRes = await sb.from('act_settings').select('*').eq('id', 1).maybeSingle();
  if (stale()) return;
  if (linesRes.error || setRes.error) { setupBanner(); clearUserUI(); show('auth'); return; }
  state.lines = linesRes.data || [];
  state.settings = setRes.data || { per_user_daily: 5, daily_total: 0, notice: '' };
  const notice = $('act-notice');
  notice.hidden = !state.settings.notice;
  notice.style.display = state.settings.notice ? '' : 'none';
  notice.textContent = state.settings.notice || '';
  fillLineSelects();
  // 老用户没填名字：先补名字再进（name 列未建时 profile 里没有 name 键，不拦截）
  const needName = !state.isAdmin && profile && 'name' in profile && !state.profileName;
  if (needName || !state.approved) {
    clearUserUI();
    $('waiting-name-box').hidden = !needName;
    $('waiting-name-box').style.display = needName ? '' : 'none';
    $('waiting-title').textContent = needName ? '先填名字' : '等待审核';
    $('waiting-hint').textContent = needName
      ? '填上名字管理员才知道你是谁，领取记录和排行榜也会显示名字。'
      : '你的申请已提交，管理员审核通过后就能领取激活码。审核后刷新本页即可。';
    show('waiting');
    return;
  }
  $('act-nav-admin').hidden = !state.isAdmin;
  $('act-nav-admin').style.display = state.isAdmin ? '' : 'none';
  $('act-user').textContent = displayUser(state.profileName, state.user.email)
    + (state.isAdmin ? '（管理员）' : '');
  // 管理员登录直接进管理后台；之后自己点导航切换，不再被 refresh 拉回
  if (state.isAdmin && !state.enteredApp) state.view = 'admin';
  state.enteredApp = true;
  show(state.view);
  loadView(state.view);
}

function show(view) {
  // hidden 之外再写内联 display：旧缓存 CSS 的 display:flex 也盖不住
  for (const v of ['auth', 'waiting', 'claim', 'board', 'admin']) {
    $('view-' + v).hidden = v !== view;
    $('view-' + v).style.display = v === view ? '' : 'none';
  }
  // 未登录只看登录/注册，未审核只看等待审核：顶部导航和公告都不露
  const inApp = ['claim', 'board', 'admin'].includes(view);
  $('act-nav').hidden = !inApp;
  $('act-nav').style.display = inApp ? '' : 'none';
  if (!inApp) { $('act-notice').hidden = true; $('act-notice').style.display = 'none'; }
  document.querySelectorAll('#act-nav button[data-view]').forEach(b =>
    b.classList.toggle('on', b.dataset.view === view));
  if (['claim', 'board', 'admin'].includes(view)) state.view = view;
}
function loadView(view) {
  if (view === 'claim') { loadLines(); loadMyClaims(); }
  if (view === 'board') loadBoard();
  if (view === 'admin') loadAdminTab(document.querySelector('#admin-tabs button.on').dataset.tab);
}
function fillLineSelects() {
  const opts = state.lines.map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  $('board-line').innerHTML = '<option value="">全部线路</option>' + opts;
  $('code-line').innerHTML = '<option value="">全部线路</option>' + opts;
  $('import-line').innerHTML = opts;
}

// ---------- 登录 / 注册 ----------

// ---------- 防刷验证码：登录/注册输错 3 次后，必须填图形验证码才能继续 ----------
// 本地生成、免费、无需第三方账号；失败次数存本机，30 分钟无失败自动清零，登录成功清零。
// 注意：这是页面层防刷（挡住在页面上开外挂/脚本连点）；绕过页面直连接口的，靠 Supabase 自带限流，
// 要更强可再接 Cloudflare Turnstile（需掏哥的 Cloudflare 账号建站点密钥 + Supabase 后台开启）。
const CAPTCHA_AFTER = 3;
const AUTH_FAIL_KEY = 'act_auth_fails';
let captchaCode = '';
function loadAuthFails() {
  try {
    const v = JSON.parse(localStorage.getItem(AUTH_FAIL_KEY) || 'null');
    if (!v || Date.now() - v.t > 30 * 60 * 1000) return 0;
    return Math.max(0, v.n | 0);
  } catch { return 0; }
}
function saveAuthFails(n) {
  try {
    if (n <= 0) localStorage.removeItem(AUTH_FAIL_KEY);
    else localStorage.setItem(AUTH_FAIL_KEY, JSON.stringify({ n, t: Date.now() }));
  } catch { /* 本机存不了也不挡登录 */ }
}
function newCaptcha() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 去掉易混的 I/L/O/0/1
  captchaCode = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  const cv = $('auth-captcha-img'); if (!cv) return;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff8ec'; ctx.fillRect(0, 0, cv.width, cv.height);
  for (let i = 0; i < 5; i++) { // 干扰线
    ctx.strokeStyle = `rgba(${120 + Math.random() * 80 | 0},${100 + Math.random() * 60 | 0},40,.45)`;
    ctx.beginPath();
    ctx.moveTo(Math.random() * cv.width, Math.random() * cv.height);
    ctx.lineTo(Math.random() * cv.width, Math.random() * cv.height);
    ctx.stroke();
  }
  for (let i = 0; i < 40; i++) { // 噪点
    ctx.fillStyle = `rgba(90,110,90,${.15 + Math.random() * .3})`;
    ctx.fillRect(Math.random() * cv.width, Math.random() * cv.height, 2, 2);
  }
  const colors = ['#1d4d33', '#8a6d00', '#7a3b1e', '#205a6e'];
  [...captchaCode].forEach((ch, i) => {
    ctx.save();
    ctx.font = `bold ${26 + Math.random() * 6 | 0}px Georgia, serif`;
    ctx.fillStyle = colors[i % colors.length];
    ctx.translate(20 + i * 32, 33 + (Math.random() * 6 - 3));
    ctx.rotate((Math.random() * 24 - 12) * Math.PI / 180);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
  $('auth-captcha').value = '';
}
function updateCaptchaUI() {
  const need = loadAuthFails() >= CAPTCHA_AFTER;
  const box = $('auth-captcha-box');
  box.hidden = !need;
  box.style.display = need ? '' : 'none';
  if (need && !captchaCode) newCaptcha();
  if (!need) { captchaCode = ''; $('auth-captcha').value = ''; }
  return need;
}
function recordAuthFail() {
  const n = loadAuthFails() + 1;
  saveAuthFails(n);
  if (n >= CAPTCHA_AFTER) { captchaCode = ''; updateCaptchaUI(); }
  return n;
}

// 登录只邮箱+密码；点「注册账号」才显示名字（必填）
let authMode = 'login';
function setAuthMode(mode) {
  authMode = mode;
  const reg = mode === 'register';
  $('auth-name-label').hidden = !reg;
  $('auth-name-label').style.display = reg ? '' : 'none';
  $('auth-title').textContent = reg ? '注册领取' : '登录领取';
  $('auth-hint').textContent = reg
    ? '填名字、邮箱和密码注册，管理员审核通过后就能领取。'
    : '用邮箱和密码登录。第一次用点「注册账号」。';
  $('auth-login').textContent = reg ? '返回登录' : '登录';
  $('auth-login').classList.toggle('ghost', reg);
  $('auth-register').textContent = reg ? '注册并提交审核' : '注册账号';
  $('auth-register').classList.toggle('ghost', !reg);
  $('auth-password').autocomplete = reg ? 'new-password' : 'current-password';
  $('auth-msg').textContent = '';
  updateCaptchaUI();
  if (reg) $('auth-name').focus();
}
async function authAction(register) {
  const name = $('auth-name').value.trim();
  const email = $('auth-email').value.trim(), password = $('auth-password').value;
  const msg = $('auth-msg'); msg.textContent = '';
  if (register && !name) { msg.textContent = '注册请先填名字，管理员靠名字认人。'; $('auth-name').focus(); return; }
  if (!email || password.length < 6) { msg.textContent = '请填邮箱，密码至少 6 位。'; return; }
  // 输错 3 次后：先过验证码，验证码一次性、每次尝试后换新图
  if (loadAuthFails() >= CAPTCHA_AFTER) {
    const input = $('auth-captcha').value.trim().toUpperCase();
    if (!input) { msg.textContent = '输错次数较多，请先填验证码。'; $('auth-captcha').focus(); return; }
    if (input !== captchaCode) {
      msg.textContent = '验证码不对，已换一张，请重新填。';
      newCaptcha(); $('auth-captcha').focus(); return;
    }
    captchaCode = ''; // 用过即作废，下次尝试要填新图
  }
  if (register) localStorage.setItem('act_pending_name', name);
  $('auth-login').disabled = true; $('auth-register').disabled = true;
  let data, error;
  try {
    ({ data, error } = register
      ? await sb.auth.signUp({ email, password, options: { data: { name } } })
      : await sb.auth.signInWithPassword({ email, password }));
  } finally {
    $('auth-login').disabled = false; $('auth-register').disabled = false;
  }
  if (error) {
    if (/already registered/i.test(error.message)) {
      setAuthMode('login');
      msg.textContent = '这个邮箱已经注册过了，直接登录就行。';
    } else {
      const n = recordAuthFail();
      msg.textContent = '失败：' + error.message
        + (n >= CAPTCHA_AFTER ? ' 输错次数较多，下次请先填验证码。' : `（已输错 ${n} 次，输错 ${CAPTCHA_AFTER} 次后要填验证码）`);
    }
    return;
  }
  saveAuthFails(0); updateCaptchaUI();
  if (register && !data.session) {
    setAuthMode('login');
    msg.textContent = '注册成功，请用刚注册的邮箱密码登录。';
    return;
  }
  state.user = data.user; state.enteredApp = false; state.view = 'claim';
  await refresh();
}
$('auth-login').onclick = () => authMode === 'register' ? setAuthMode('login') : authAction(false);
$('auth-register').onclick = () => authMode === 'login' ? setAuthMode('register') : authAction(true);
$('auth-password').addEventListener('keydown', e => {
  if (e.key === 'Enter') authAction(authMode === 'register');
});
$('auth-captcha-refresh').onclick = () => { newCaptcha(); $('auth-captcha').focus(); };
$('auth-captcha-img').onclick = () => newCaptcha();
$('auth-captcha').addEventListener('keydown', e => {
  if (e.key === 'Enter') authAction(authMode === 'register');
});
updateCaptchaUI();
async function logout() {
  // 先立刻清状态和界面（不等网络），退出后只剩登录/注册
  refreshSeq++;
  Object.assign(state, { user: null, isAdmin: false, approved: false, profileName: '',
    lines: [], settings: null, view: 'claim', enteredApp: false, myPage: 0, myTotal: 0, adminLoaded: {} });
  banner('');
  clearUserUI();
  $('auth-password').value = '';
  $('auth-name').value = '';
  setAuthMode('login');
  $('import-modal').hidden = true;
  $('import-modal').style.display = 'none';
  show('auth');
  // 再真正 signOut；网络卡住时超时兜底改本地退出，绝不让按钮「没反应」
  try {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('signOut timeout')), 3000));
    const { error } = await Promise.race([sb.auth.signOut(), timeout]);
    if (error) await sb.auth.signOut({ scope: 'local' });
  } catch {
    try { await sb.auth.signOut({ scope: 'local' }); } catch { /* 本地会话已清 */ }
  }
  // signOut 触发的 onAuthStateChange 可能已 refresh 过；再清一次确保干净
  if (!state.user) { clearUserUI(); show('auth'); }
}
$('act-logout').onclick = logout;
$('waiting-logout').onclick = logout;
$('waiting-refresh').onclick = refresh;
$('waiting-save-name').onclick = async () => {
  const name = $('waiting-name').value.trim();
  const msg = $('waiting-msg'); msg.textContent = '';
  if (!name) { msg.textContent = '请填名字。'; $('waiting-name').focus(); return; }
  const { error } = await sb.rpc('act_set_name', { p_name: name });
  if (error) { msg.textContent = '保存失败：' + error.message; return; }
  localStorage.setItem('act_pending_name', name);
  await refresh();
};
document.querySelectorAll('#act-nav button[data-view]').forEach(b =>
  b.onclick = () => { show(b.dataset.view); loadView(b.dataset.view); });

// ---------- 领取台 ----------
async function loadLines() {
  const { data, error } = await sb.rpc('act_line_stats');
  if (error) { banner('读取线路失败：' + error.message); return; }
  $('act-lines').innerHTML = (data || []).map(l => `
    <div class="act-line-card">
      <h3>${esc(l.name)}${l.enabled ? '' : '（已关闭）'}</h3>
      <div class="num">${l.available}</div><p>当前库存</p>
      <p>今日已领 ${l.claimed_today} · 你今天已领 ${l.my_today} / 每日限领 ${l.my_limit > 0 ? l.my_limit : '不限'}</p>
      <button data-claim="${esc(l.line_id)}" ${(!l.enabled || l.available <= 0) ? 'disabled' : ''}>领取一个</button>
    </div>`).join('');
  document.querySelectorAll('[data-claim]').forEach(b => b.onclick = () => claim(b));
}
async function claim(btn) {
  btn.disabled = true; btn.textContent = '领取中…';
  const { data, error } = await sb.rpc('act_claim', { p_line: btn.dataset.claim });
  if (error) { alert(error.message); }
  else {
    alert('领取成功！\n\n' + data + '\n\n已记到下方「我的领取记录」，可点复制。');
    state.myPage = 0;
  }
  loadLines(); loadMyClaims();
}
async function loadMyClaims() {
  const from = state.myPage * PAGE_SIZE;
  const { data, count, error } = await sb.from('act_claims')
    .select('*', { count: 'exact' }).eq('user_id', state.user.id)
    .order('claimed_at', { ascending: false }).range(from, from + PAGE_SIZE - 1);
  if (error) { banner('读取领取记录失败：' + error.message); return; }
  state.myTotal = count || 0;
  const lineName = id => state.lines.find(l => l.id === id)?.name || id;
  $('my-claims').innerHTML = (data || []).map(r => `<tr>
    <td>${fmtTime(r.claimed_at)}</td><td>${esc(lineName(r.line_id))}</td>
    <td class="code">${esc(r.code)}</td>
    <td><button class="copy-btn ghost" data-copy="${esc(r.code)}">复制</button></td></tr>`).join('')
    || '<tr><td colspan="4">还没有领取记录</td></tr>';
  bindCopy();
  const pages = Math.max(1, Math.ceil(state.myTotal / PAGE_SIZE));
  $('my-page-info').textContent = `第 ${state.myPage + 1} / ${pages} 页，共 ${state.myTotal} 条`;
  $('my-prev').disabled = state.myPage <= 0;
  $('my-next').disabled = state.myPage >= pages - 1;
}
$('my-prev').onclick = () => { if (state.myPage > 0) { state.myPage--; loadMyClaims(); } };
$('my-next').onclick = () => { state.myPage++; loadMyClaims(); };
function bindCopy() {
  document.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = '已复制'; }
    catch { prompt('复制这个激活码：', b.dataset.copy); }
    setTimeout(() => b.textContent = '复制', 1500);
  });
}

// ---------- 排行榜 ----------
async function loadBoard() {
  const totals = await sb.rpc('act_totals');
  if (!totals.error && totals.data?.[0]) {
    const t = totals.data[0];
    $('board-stats').innerHTML = [
      ['总领取', t.total_claimed], ['今日领取', t.today_claimed],
      ['当前库存', t.available], ['参与人数', t.participants]
    ].map(([k, v]) => `<div class="act-stat"><b>${v}</b><span>${k}</span></div>`).join('');
  }
  const { data, error } = await sb.rpc('act_leaderboard',
    { p_period: state.boardPeriod, p_line: $('board-line').value || null });
  $('board-rows').innerHTML = error
    ? `<tr><td colspan="3">${esc(error.message)}</td></tr>`
    : (data || []).map((r, i) => `<tr><td>${i + 1}</td><td>${esc(r.display_name)}</td><td>${r.total}</td></tr>`).join('')
      || '<tr><td colspan="3">暂无数据</td></tr>';
  const recent = await sb.rpc('act_recent_claims', { p_limit: 20 });
  $('board-recent').innerHTML = (recent.data || []).map(r => `<tr>
    <td>${fmtTime(r.claimed_at)}</td><td>${esc(r.line_name)}</td><td>${esc(r.display_name)}</td></tr>`).join('')
    || '<tr><td colspan="3">暂无记录</td></tr>';
}
document.querySelectorAll('#view-board [data-period]').forEach(b => b.onclick = () => {
  state.boardPeriod = b.dataset.period;
  document.querySelectorAll('#view-board [data-period]').forEach(x => x.classList.toggle('on', x === b));
  loadBoard();
});
$('board-line').onchange = loadBoard;

// ---------- 管理后台 ----------
document.querySelectorAll('#admin-tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#admin-tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.admin-pane').forEach(p => p.hidden = p.dataset.pane !== b.dataset.tab);
  loadAdminTab(b.dataset.tab);
});
function loadAdminTab(tab) {
  ({ review: loadReview, overview: loadOverview, codes: loadCodes,
     imports: loadImports, claims: loadAdminClaims, settings: loadSettings })[tab]?.();
}

async function loadReview() {
  const [{ data: users, error }, { data: limits }] = await Promise.all([
    sb.from('act_profiles').select('*').order('created_at'),
    sb.from('act_user_limits').select('*')
  ]);
  if (error) { $('admin-users').innerHTML = esc(error.message); return; }
  const lim = (uid, line) => limits?.find(x => x.user_id === uid && x.line_id === line)?.daily_limit
    ?? state.settings.per_user_daily;
  $('admin-users').innerHTML = (users || []).map(u => `
    <div class="act-user-row" data-user="${u.user_id}">
      <div class="head">
        <span class="act-name-edit">
          <input type="text" data-name maxlength="30" value="${esc(String(u.name || '').trim())}"
            placeholder="未填名字，点这里设置" aria-label="用户名字">
          <button class="ghost" data-act="savename">保存名字</button>
        </span>
        <span class="badge">${esc(maskEmail(u.email))}</span>
        <span class="badge ${u.approved ? 'ok' : 'wait'}">${u.approved ? '已通过' : '待审核'}</span>
        <span class="badge">${fmtTime(u.created_at)} 申请</span>
        ${u.approved
          ? `<button class="ghost" data-act="disable">停用</button>`
          : `<button data-act="approve">通过</button><button class="danger" data-act="reject">拒绝</button>`}
      </div>
      <div class="limits">${state.lines.map(l => `
        <label>${esc(l.name)} 每日限领
          <input type="number" min="0" data-limit="${esc(l.id)}" value="${lim(u.user_id, l.id)}"></label>`).join('')}
        <button class="ghost" data-act="savelimits">保存限领</button>
      </div>
    </div>`).join('') || '<p class="lead">还没有人申请。</p>';
  document.querySelectorAll('.act-user-row').forEach(row => {
    const uid = row.dataset.user;
    const nameInput = row.querySelector('[data-name]');
    nameInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') row.querySelector('[data-act="savename"]').click();
    });
    row.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
      if (b.dataset.act === 'savename') {
        // 管理员给任意用户改/设置名字（未填名字的也能设置）
        const name = nameInput.value.trim();
        if (!name) { alert('名字不能为空，请填一个名字再保存。'); nameInput.focus(); return; }
        if (name.length > 30) { alert('名字太长了（最多 30 个字）。'); nameInput.focus(); return; }
        b.disabled = true;
        // 优先走后台函数：同时同步历史领取记录，排行榜/领取记录立刻显示新名字
        let { error } = await sb.rpc('act_admin_set_name', { p_user_id: uid, p_name: name });
        if (error) {
          // 函数还没建（SQL 未跑）时退回直改申请资料（管理员 RLS 允许），名字照样生效，
          // 只是旧领取记录里的名字快照要等 SQL 跑完后下次改名才同步
          const fb = await sb.from('act_profiles').update({ name })
            .eq('user_id', uid).select('user_id');
          error = fb.error || (fb.data?.length ? null : new Error('保存失败，请确认你是管理员后重试。'));
        }
        b.disabled = false;
        if (error) return alert(error.message);
        if (uid === state.user.id) {
          state.profileName = name;
          $('act-user').textContent = displayUser(name, state.user.email) + '（管理员）';
        }
        alert('名字已保存：' + name);
      } else if (b.dataset.act === 'approve' || b.dataset.act === 'disable') {
        const { error } = await sb.from('act_profiles')
          .update({ approved: b.dataset.act === 'approve' }).eq('user_id', uid);
        if (error) return alert(error.message);
      } else if (b.dataset.act === 'reject') {
        if (!confirm('拒绝这个申请？用户下次登录会重新申请。')) return;
        const { error } = await sb.from('act_profiles').delete().eq('user_id', uid);
        if (error) return alert(error.message);
      } else if (b.dataset.act === 'savelimits') {
        const rows = [...row.querySelectorAll('[data-limit]')].map(i => ({
          user_id: uid, line_id: i.dataset.limit, daily_limit: Math.max(0, parseInt(i.value) || 0)
        }));
        const { error } = await sb.from('act_user_limits').upsert(rows);
        if (error) return alert(error.message);
        alert('限领已保存');
      }
      loadReview();
    });
  });
}

function bars(el, rows, gold) {
  const max = Math.max(1, ...rows.map(r => r[1]));
  el.innerHTML = rows.map(([lab, v]) => `<div class="act-bar-row">
    <span class="lab">${esc(lab)}</span>
    <span class="act-bar ${gold ? 'gold' : ''}" style="width:${Math.round(v / max * 55)}%"></span>
    <span>${v}</span></div>`).join('') || '<p class="lead">暂无数据</p>';
}
async function loadOverview() {
  const [{ data: claims }, { data: stats }] = await Promise.all([
    sb.from('act_claims').select('line_id,claimed_at,user_id').order('claimed_at', { ascending: false }).limit(5000),
    sb.rpc('act_line_stats')
  ]);
  const all = claims || [];
  const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
  const stock = (stats || []).reduce((s, l) => s + Number(l.available), 0);
  $('admin-stats').innerHTML = [
    ['总领取', all.length],
    ['今日领取', all.filter(c => new Date(c.claimed_at) >= todayStart).length],
    ['当前库存', stock],
    ['参与人数', new Set(all.map(c => c.user_id)).size]
  ].map(([k, v]) => `<div class="act-stat"><b>${v}</b><span>${k}</span></div>`).join('');
  const days = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date(todayStart); d.setDate(d.getDate() - i);
    const next = new Date(d); next.setDate(next.getDate() + 1);
    days.push([`${d.getMonth() + 1}/${d.getDate()}`,
      all.filter(c => { const t = new Date(c.claimed_at); return t >= d && t < next; }).length]);
  }
  bars($('admin-trend'), days);
  bars($('admin-share'), state.lines.map(l =>
    [l.name, all.filter(c => c.line_id === l.id).length]), true);
  bars($('admin-stock'), (stats || []).map(l => [l.name, Number(l.available)]));
}

async function loadCodes() {
  let q = sb.from('act_codes').select('*').order('created_at', { ascending: false }).limit(200);
  if ($('code-line').value) q = q.eq('line_id', $('code-line').value);
  if ($('code-status').value) q = q.eq('status', $('code-status').value);
  if ($('code-search').value.trim()) q = q.ilike('code', '%' + $('code-search').value.trim() + '%');
  const { data, error } = await q;
  const lineName = id => state.lines.find(l => l.id === id)?.name || id;
  $('code-rows').innerHTML = error ? `<tr><td colspan="4">${esc(error.message)}</td></tr>`
    : (data || []).map(c => `<tr><td class="code">${esc(c.code)}</td><td>${esc(lineName(c.line_id))}</td>
        <td>${c.status === 'available' ? '未领取' : '已领取'}</td><td>${fmtTime(c.created_at)}</td></tr>`).join('')
      || '<tr><td colspan="4">码库是空的，点「导入激活码」加码</td></tr>';
}
$('code-query').onclick = loadCodes;
$('code-clear').onclick = async () => {
  const line = $('code-line').value;
  const name = line ? state.lines.find(l => l.id === line)?.name : '全部线路';
  if (!confirm(`清空「${name}」所有未领取的码？已领取的不受影响，此操作不可恢复。`)) return;
  let q = sb.from('act_codes').delete().eq('status', 'available');
  if (line) q = q.eq('line_id', line);
  const { error } = await q;
  $('code-msg').textContent = error ? error.message : '已清空未领取的码。';
  loadCodes();
};
$('code-import-open').onclick = () => { $('import-modal').hidden = false; $('import-msg').textContent = ''; };
$('import-cancel').onclick = () => $('import-modal').hidden = true;
$('import-submit').onclick = async () => {
  const line = $('import-line').value;
  const codes = [...new Set($('import-text').value.split('\n').map(s => s.trim()).filter(Boolean))];
  const msg = $('import-msg');
  if (!codes.length) { msg.textContent = '请粘贴激活码，每行一个。'; return; }
  msg.textContent = '导入中…';
  const { data: imp, error: impErr } = await sb.from('act_imports')
    .insert({ line_id: line, code_count: 0, created_by: state.user.id }).select().single();
  if (impErr) { msg.textContent = impErr.message; return; }
  let inserted = 0;
  for (let i = 0; i < codes.length; i += 500) {
    const batch = codes.slice(i, i + 500).map(code => ({ line_id: line, code, import_id: imp.id }));
    const { data, error } = await sb.from('act_codes')
      .upsert(batch, { onConflict: 'code', ignoreDuplicates: true }).select('id');
    if (error) { msg.textContent = '导入失败：' + error.message; return; }
    inserted += data?.length || 0;
  }
  await sb.from('act_imports').update({ code_count: inserted }).eq('id', imp.id);
  msg.textContent = `导入完成：新增 ${inserted} 个，重复跳过 ${codes.length - inserted} 个。`;
  $('import-text').value = '';
  loadCodes();
};

async function loadImports() {
  const { data, error } = await sb.from('act_imports').select('*')
    .order('created_at', { ascending: false }).limit(100);
  const lineName = id => state.lines.find(l => l.id === id)?.name || id;
  $('import-rows').innerHTML = error ? `<tr><td colspan="3">${esc(error.message)}</td></tr>`
    : (data || []).map(r => `<tr><td>${fmtTime(r.created_at)}</td>
        <td>${esc(lineName(r.line_id))}</td><td>${r.code_count}</td></tr>`).join('')
      || '<tr><td colspan="3">还没有导入记录</td></tr>';
}
async function loadAdminClaims() {
  const [{ data, error }, { data: profiles }] = await Promise.all([
    sb.from('act_claims').select('*').order('claimed_at', { ascending: false }).limit(200),
    sb.from('act_profiles').select('user_id,name')
  ]);
  const nameOf = r => String(r.name || '').trim()
    || profiles?.find(p => p.user_id === r.user_id)?.name || '';
  const lineName = id => state.lines.find(l => l.id === id)?.name || id;
  $('admin-claim-rows').innerHTML = error ? `<tr><td colspan="4">${esc(error.message)}</td></tr>`
    : (data || []).map(r => `<tr><td>${fmtTime(r.claimed_at)}</td><td>${esc(displayUser(nameOf(r), r.email))}</td>
        <td>${esc(lineName(r.line_id))}</td><td class="code">${esc(r.code)}</td></tr>`).join('')
      || '<tr><td colspan="4">还没有领取记录</td></tr>';
}

function loadSettings() {
  $('set-per-user').value = state.settings.per_user_daily;
  $('set-daily-total').value = state.settings.daily_total;
  $('set-notice').value = state.settings.notice || '';
  $('set-lines').innerHTML = state.lines.map(l => `
    <div class="set-line-row" data-line="${esc(l.id)}">
      <input type="text" value="${esc(l.name)}">
      <label><input type="checkbox" ${l.enabled ? 'checked' : ''}> 启用</label>
    </div>`).join('');
}
$('set-save').onclick = async () => {
  const { error } = await sb.from('act_settings').update({
    per_user_daily: Math.max(0, parseInt($('set-per-user').value) || 0),
    daily_total: Math.max(0, parseInt($('set-daily-total').value) || 0),
    notice: $('set-notice').value.trim()
  }).eq('id', 1);
  if (error) { $('set-msg').textContent = error.message; return; }
  for (const row of document.querySelectorAll('.set-line-row')) {
    const { error: e2 } = await sb.from('act_lines').update({
      name: row.querySelector('input[type=text]').value.trim() || row.dataset.line,
      enabled: row.querySelector('input[type=checkbox]').checked
    }).eq('id', row.dataset.line);
    if (e2) { $('set-msg').textContent = e2.message; return; }
  }
  $('set-msg').textContent = '设置已保存。';
  await refresh();
};

init();
