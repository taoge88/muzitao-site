// 我的 NAS 页：管理员登录后才显示 NAS 入口按钮（nas.muzitao.cn，隧道接通后可用）。
// 源码里只有计划域名，没有真实 NAS 地址/IP/密码。登录写法与下载/小说页一致。
const NAS_CONFIG = {
  SUPABASE_URL: 'https://yjjxcsdvessfrbyvmvjo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_aSX0AqO6UEWYaFo-5k-JMQ_glfQu4u-'
};
const sb = window.supabase.createClient(NAS_CONFIG.SUPABASE_URL, NAS_CONFIG.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const maskEmail = e => { const p = String(e || '').split('@')[0]; return p.length > 3 ? p.slice(0, 2) + '***@' + String(e).split('@')[1] : e; };

let isAdmin = false;

// 输错 3 次出图形验证码（与下载/小说/激活码/记账一致的防刷）
const FAIL_KEY = 'nas_login_fails';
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
  const c = $('nas-captcha-img'); if (!c) return;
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
  $('nas-captcha-box').hidden = !need;
  $('nas-captcha-box').style.display = need ? '' : 'none';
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

function showGuest(msg) {
  isAdmin = false;
  $('nas-panel').hidden = true;
  $('nas-login-panel').hidden = false;
  $('nas-admin-user').textContent = '';
  if (msg) $('nas-login-msg').textContent = msg;
  refreshCaptchaVisibility();
}

async function refresh() {
  const { data } = await sb.auth.getSession();
  const user = data.session?.user || null;
  if (!user) { showGuest(''); return; }
  let admin = await checkAdmin(user);
  if (!admin) { // 登录瞬间令牌传播慢，延迟重查一次防误判
    await new Promise(r => setTimeout(r, 700));
    admin = await checkAdmin(user);
  }
  if (!admin) {
    showGuest('这个账号不是管理员，进不了 NAS。用记账管理员邮箱登录。');
    return;
  }
  isAdmin = true;
  $('nas-login-panel').hidden = true;
  $('nas-panel').hidden = false;
  $('nas-admin-user').textContent = maskEmail(user.email) + '（管理员）';
}

$('nas-login').addEventListener('click', async () => {
  const email = $('nas-email').value.trim();
  const password = $('nas-password').value;
  const msg = $('nas-login-msg');
  if (!email || password.length < 6) { msg.textContent = '请填邮箱，密码至少 6 位。'; return; }
  if (failCount() >= 3) {
    const input = $('nas-captcha').value.trim().toUpperCase();
    if (!input || input !== captchaAnswer) {
      msg.textContent = '验证码不对，重新填。';
      $('nas-captcha').value = ''; drawCaptcha(); return;
    }
    captchaAnswer = ''; // 一次性
  }
  $('nas-login').disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email, password });
  $('nas-login').disabled = false;
  if (error) {
    const n = failCount() + 1; setFails(n);
    msg.textContent = '登录失败：邮箱或密码不对。已输错 ' + n + ' 次' + (n >= 3 ? '，下面填验证码再试。' : '，输错 3 次后要填验证码。');
    refreshCaptchaVisibility();
    return;
  }
  setFails(0);
  $('nas-password').value = '';
  msg.textContent = '';
  await refresh();
});
$('nas-captcha-refresh').addEventListener('click', drawCaptcha);
$('nas-captcha-img').addEventListener('click', drawCaptcha);
$('nas-password').addEventListener('keydown', e => { if (e.key === 'Enter') $('nas-login').click(); });

$('nas-logout').addEventListener('click', async () => {
  // 先清界面（藏 NAS 入口）再退出，网络卡住也不假死
  showGuest('已退出。');
  try { await Promise.race([sb.auth.signOut(), new Promise(r => setTimeout(r, 3000))]); } catch {}
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
});

sb.auth.onAuthStateChange((_e, session) => {
  if (!session && isAdmin) showGuest('');
});
refresh();
