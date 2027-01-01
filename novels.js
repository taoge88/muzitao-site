// 我的小说管理员登录口：用记账管理员邮箱登录（与记账/激活码同一 Supabase 项目）。
// 私人进度存在数据库 novel_admin_notes（RLS 只有管理员能读），不写进公开网页源码。
const NOVEL_CONFIG = {
  SUPABASE_URL: 'https://yjjxcsdvessfrbyvmvjo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_aSX0AqO6UEWYaFo-5k-JMQ_glfQu4u-'
};
const sb = window.supabase.createClient(NOVEL_CONFIG.SUPABASE_URL, NOVEL_CONFIG.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const maskEmail = e => { const p = String(e || '').split('@')[0]; return p.length > 3 ? p.slice(0, 2) + '***@' + String(e).split('@')[1] : e; };

// 输错 3 次出图形验证码（与激活码/记账一致的防刷）
const FAIL_KEY = 'novel_login_fails';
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
  const c = $('novel-captcha-img'); if (!c) return;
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
  $('novel-captcha-box').hidden = !need;
  $('novel-captcha-box').style.display = need ? '' : 'none';
  if (need) drawCaptcha();
}

// 管理员判断与记账一致：is_admin() + 直查记账 profiles.is_admin，任一为真即管理员
async function checkAdmin(user) {
  const [rpc, prof] = await Promise.all([
    sb.rpc('is_admin'),
    sb.from('profiles').select('is_admin').eq('user_id', user.id).maybeSingle()
  ]);
  return rpc.data === true || prof.data?.is_admin === true;
}

function setGatedVisible(visible) {
  document.querySelectorAll('.novel-gated').forEach(el => {
    el.hidden = !visible;
    el.style.display = visible ? '' : 'none';
  });
}

function showLogin(msg) {
  setGatedVisible(false);
  $('novel-login-panel').hidden = false;
  $('novel-private-panel').hidden = true;
  if (msg) $('novel-login-msg').textContent = msg;
  refreshCaptchaVisibility();
}

async function showPrivate(user) {
  setGatedVisible(true);
  $('novel-login-panel').hidden = true;
  $('novel-private-panel').hidden = false;
  $('novel-admin-user').textContent = maskEmail(user.email) + '（管理员）';
  const { data, error } = await sb.from('novel_admin_notes')
    .select('content,updated_at').eq('id', 1).maybeSingle();
  if (error) {
    $('novel-notes-msg').textContent = '私人进度表还没开通：请管理员在 Supabase 后台 SQL Editor 执行 supabase-novels-admin.sql 后刷新本页。';
    return;
  }
  $('novel-notes').value = data?.content || '';
  $('novel-notes-msg').textContent = data?.updated_at
    ? '上次更新：' + new Date(data.updated_at).toLocaleString('zh-CN', { hour12: false }) : '';
  if (!data?.content) $('novel-notes-msg').textContent += ' 还没填进度，在上面写好点保存，以后登录就能看。';
}

async function refresh() {
  const { data } = await sb.auth.getSession();
  const user = data.session?.user || null;
  if (!user) { showLogin(''); return; }
  let isAdmin = await checkAdmin(user);
  if (!isAdmin) { // 登录瞬间令牌传播慢，延迟重查一次防误判
    await new Promise(r => setTimeout(r, 700));
    isAdmin = await checkAdmin(user);
  }
  if (!isAdmin) {
    showLogin('这个账号不是管理员，看不到私人进度。用记账管理员邮箱登录。');
    return;
  }
  await showPrivate(user);
}

$('novel-login').addEventListener('click', async () => {
  const email = $('novel-email').value.trim();
  const password = $('novel-password').value;
  const msg = $('novel-login-msg');
  if (!email || password.length < 6) { msg.textContent = '请填邮箱，密码至少 6 位。'; return; }
  if (failCount() >= 3) {
    const input = $('novel-captcha').value.trim().toUpperCase();
    if (!input || input !== captchaAnswer) {
      msg.textContent = '验证码不对，重新填。';
      $('novel-captcha').value = ''; drawCaptcha(); return;
    }
    captchaAnswer = ''; // 一次性
  }
  $('novel-login').disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email, password });
  $('novel-login').disabled = false;
  if (error) {
    const n = failCount() + 1; setFails(n);
    msg.textContent = '登录失败：邮箱或密码不对。已输错 ' + n + ' 次' + (n >= 3 ? '，下面填验证码再试。' : '，输错 3 次后要填验证码。');
    refreshCaptchaVisibility();
    return;
  }
  setFails(0);
  $('novel-password').value = '';
  await refresh();
});
$('novel-captcha-refresh').addEventListener('click', drawCaptcha);
$('novel-captcha-img').addEventListener('click', drawCaptcha);
$('novel-password').addEventListener('keydown', e => { if (e.key === 'Enter') $('novel-login').click(); });

$('novel-logout').addEventListener('click', async () => {
  // 先清界面再退出，网络卡住也不假死
  $('novel-notes').value = '';
  showLogin('已退出。');
  try { await Promise.race([sb.auth.signOut(), new Promise(r => setTimeout(r, 3000))]); } catch {}
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
});

$('novel-notes-save').addEventListener('click', async () => {
  const content = $('novel-notes').value;
  $('novel-notes-save').disabled = true;
  const { error } = await sb.from('novel_admin_notes')
    .upsert({ id: 1, content, updated_at: new Date().toISOString() });
  $('novel-notes-save').disabled = false;
  $('novel-notes-msg').textContent = error
    ? '保存失败：' + error.message + '（私人进度表没开通时先执行 supabase-novels-admin.sql）'
    : '已保存：' + new Date().toLocaleString('zh-CN', { hour12: false });
});

sb.auth.onAuthStateChange((_e, session) => { if (!session) showLogin(''); });
refresh();
