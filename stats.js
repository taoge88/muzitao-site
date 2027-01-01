// 访问统计看板：管理员登录后读 Supabase site_visits，算 PV/UV/来源/时间（北京时间）。
const STATS_CONFIG = {
  SUPABASE_URL: 'https://yjjxcsdvessfrbyvmvjo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_aSX0AqO6UEWYaFo-5k-JMQ_glfQu4u-'
};
const sb = window.supabase.createClient(STATS_CONFIG.SUPABASE_URL, STATS_CONFIG.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const maskEmail = e => { const p = String(e || '').split('@')[0]; return p.length > 3 ? p.slice(0, 2) + '***@' + String(e).split('@')[1] : e; };

// 输错 3 次出图形验证码（与激活码/记账/小说一致）
const FAIL_KEY = 'stats_login_fails';
let captchaAnswer = '';
function failCount() {
  try {
    const v = JSON.parse(localStorage.getItem(FAIL_KEY) || '{}');
    if (Date.now() - (v.at || 0) > 30 * 60 * 1000) return 0;
    return v.n || 0;
  } catch { return 0; }
}
function setFails(n) { localStorage.setItem(FAIL_KEY, JSON.stringify({ n, at: Date.now() })); }
function drawCaptcha() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  captchaAnswer = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  const c = $('stats-captcha-img'); if (!c) return;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff8ec'; ctx.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 5; i++) {
    ctx.strokeStyle = `hsl(${Math.random() * 360},40%,70%)`;
    ctx.beginPath(); ctx.moveTo(Math.random() * c.width, Math.random() * c.height);
    ctx.lineTo(Math.random() * c.width, Math.random() * c.height); ctx.stroke();
  }
  captchaAnswer.split('').forEach((ch, i) => {
    ctx.save();
    ctx.font = 'bold 30px sans-serif';
    ctx.fillStyle = `hsl(${Math.random() * 360},55%,32%)`;
    ctx.translate(24 + i * 32, 34); ctx.rotate((Math.random() - .5) * .5);
    ctx.fillText(ch, -10, 0); ctx.restore();
  });
}
function refreshCaptchaVisibility() {
  const need = failCount() >= 3;
  $('stats-captcha-box').hidden = !need;
  $('stats-captcha-box').style.display = need ? '' : 'none';
  if (need) drawCaptcha();
}

async function checkAdmin(user) {
  const [rpc, prof] = await Promise.all([
    sb.rpc('is_admin'),
    sb.from('profiles').select('is_admin').eq('user_id', user.id).maybeSingle()
  ]);
  return rpc.data === true || prof.data?.is_admin === true;
}

function showLogin(msg) {
  $('stats-login-panel').hidden = false;
  $('stats-panel').hidden = true;
  if (msg) $('stats-login-msg').textContent = msg;
  refreshCaptchaVisibility();
}

// 北京时间日期键 YYYY-MM-DD
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const dayKey = d => dayFmt.format(d);
function shiftDay(key, delta) {
  const d = new Date(key + 'T12:00:00+08:00');
  d.setDate(d.getDate() + delta);
  return dayKey(d);
}
function deviceOf(ua) {
  ua = ua || '';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone/iPad';
  if (/Android/i.test(ua)) return '安卓';
  if (/Windows/i.test(ua)) return 'Windows电脑';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac电脑';
  if (/bot|crawler|spider/i.test(ua)) return '爬虫';
  return '其他';
}
function sourceOf(ref) {
  if (!ref) return '直接打开/收藏';
  try {
    const h = new URL(ref).hostname;
    if (/muzitao\.cn|taoge88\.github\.io/.test(h)) return '站内跳转';
    return h;
  } catch { return '其他'; }
}
function bars(el, rows) {
  if (!rows.length) { el.innerHTML = '<p class="lead">还没有数据，有人访问后这里就会有。</p>'; return; }
  const max = Math.max(...rows.map(r => r[1]), 1);
  el.innerHTML = rows.map(([name, n]) =>
    `<div class="stats-bar-row"><span class="name" title="${esc(name)}">${esc(name)}</span>` +
    `<span class="stats-bar"><i style="width:${Math.max(2, Math.round(n / max * 100))}%"></i></span>` +
    `<span class="num">${n}</span></div>`).join('');
}
function topCounts(rows, keyFn, limit) {
  const m = new Map();
  rows.forEach(r => { const k = keyFn(r); m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

async function loadStats() {
  $('stats-note').textContent = '加载中…';
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const [recent, total] = await Promise.all([
    sb.from('site_visits').select('created_at,path,referrer,visitor_id,user_agent')
      .gte('created_at', since).order('created_at', { ascending: false }).limit(5000),
    sb.from('site_visits').select('id', { count: 'exact', head: true })
  ]);
  if (recent.error) {
    $('stats-note').textContent = '统计表还没开通：请管理员在 Supabase 后台 SQL Editor 执行 supabase-site-visits.sql，跑完刷新本页就有数了。';
    $('stats-cards').innerHTML = '';
    return;
  }
  const rows = recent.data || [];
  const today = dayKey(new Date());
  const yesterday = shiftDay(today, -1);
  const last7 = new Set(Array.from({ length: 7 }, (_, i) => shiftDay(today, -i)));
  const pvUv = list => [list.length, new Set(list.map(r => r.visitor_id)).size];
  const byDay = k => rows.filter(r => dayKey(new Date(r.created_at)) === k);
  const [todayPv, todayUv] = pvUv(byDay(today));
  const [yPv, yUv] = pvUv(byDay(yesterday));
  const [wPv, wUv] = pvUv(rows.filter(r => last7.has(dayKey(new Date(r.created_at)))));
  const [mPv, mUv] = pvUv(rows);
  const cards = [
    ['今日访问 PV', todayPv], ['今日访客 UV', todayUv],
    ['昨日 PV', yPv], ['昨日 UV', yUv],
    ['近7天 PV', wPv], ['近7天 UV', wUv],
    ['近30天 PV', mPv], ['近30天 UV', mUv],
    ['累计 PV（全部）', total.count ?? mPv]
  ];
  $('stats-cards').innerHTML = cards.map(([label, n]) =>
    `<div class="stats-card"><b>${n}</b><span>${label}</span></div>`).join('');
  $('stats-note').textContent = rows.length >= 5000
    ? '近30天记录超过5000条，下面按最近5000条算。PV=打开页面次数，UV=独立访客人数（同一设备同一浏览器算1人）。'
    : 'PV=打开页面次数，UV=独立访客人数（同一设备同一浏览器算1人）。从统计开通那天开始算，之前的访问没有记录。';

  const daily = Array.from({ length: 14 }, (_, i) => {
    const k = shiftDay(today, i - 13);
    return [k.slice(5), byDay(k).length];
  });
  bars($('stats-daily'), daily);
  bars($('stats-pages'), topCounts(rows, r => r.path, 10));
  bars($('stats-referrers'), topCounts(rows, r => sourceOf(r.referrer), 10));

  $('stats-recent').innerHTML = rows.slice(0, 50).map(r => {
    const t = new Date(r.created_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
    return `<tr><td>${esc(t)}</td><td>${esc(r.path)}</td><td>${esc(sourceOf(r.referrer))}</td><td>${esc(deviceOf(r.user_agent))}</td></tr>`;
  }).join('') || '<tr><td colspan="4">还没有访问记录。</td></tr>';
}

function refreshNoTrackBtn() {
  $('stats-no-track').textContent = localStorage.getItem('muzitao_no_track') === '1'
    ? '已开启：不统计我自己（点此恢复统计）' : '不统计我自己（这台设备）';
}

async function showPanel(user) {
  $('stats-login-panel').hidden = true;
  $('stats-panel').hidden = false;
  $('stats-admin-user').textContent = maskEmail(user.email) + '（管理员）';
  refreshNoTrackBtn();
  await loadStats();
}

async function refresh() {
  const { data } = await sb.auth.getSession();
  const user = data.session?.user || null;
  if (!user) { showLogin(''); return; }
  let isAdmin = await checkAdmin(user);
  if (!isAdmin) {
    await new Promise(r => setTimeout(r, 700));
    isAdmin = await checkAdmin(user);
  }
  if (!isAdmin) { showLogin('这个账号不是管理员，看不到统计。用记账管理员邮箱登录。'); return; }
  await showPanel(user);
}

$('stats-login').addEventListener('click', async () => {
  const email = $('stats-email').value.trim();
  const password = $('stats-password').value;
  const msg = $('stats-login-msg');
  if (!email || password.length < 6) { msg.textContent = '请填邮箱，密码至少 6 位。'; return; }
  if (failCount() >= 3) {
    const input = $('stats-captcha').value.trim().toUpperCase();
    if (!input || input !== captchaAnswer) {
      msg.textContent = '验证码不对，重新填。';
      $('stats-captcha').value = ''; drawCaptcha(); return;
    }
    captchaAnswer = '';
  }
  $('stats-login').disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email, password });
  $('stats-login').disabled = false;
  if (error) {
    const n = failCount() + 1; setFails(n);
    msg.textContent = '登录失败：邮箱或密码不对。已输错 ' + n + ' 次' + (n >= 3 ? '，下面填验证码再试。' : '，输错 3 次后要填验证码。');
    refreshCaptchaVisibility();
    return;
  }
  setFails(0);
  $('stats-password').value = '';
  await refresh();
});
$('stats-captcha-refresh').addEventListener('click', drawCaptcha);
$('stats-captcha-img').addEventListener('click', drawCaptcha);
$('stats-password').addEventListener('keydown', e => { if (e.key === 'Enter') $('stats-login').click(); });
$('stats-refresh').addEventListener('click', loadStats);
$('stats-no-track').addEventListener('click', () => {
  if (localStorage.getItem('muzitao_no_track') === '1') localStorage.removeItem('muzitao_no_track');
  else localStorage.setItem('muzitao_no_track', '1');
  refreshNoTrackBtn();
});
$('stats-logout').addEventListener('click', async () => {
  showLogin('已退出。');
  try { await Promise.race([sb.auth.signOut(), new Promise(r => setTimeout(r, 3000))]); } catch {}
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
});

sb.auth.onAuthStateChange((_e, session) => { if (!session) showLogin(''); });
refresh();
