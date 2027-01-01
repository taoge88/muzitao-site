// 下载页：工具目录存 Supabase site_downloads 表（与记账/激活码同一项目）。
// RLS 保证：未登录/非管理员只能查到 is_public=true 的行，私人工具链接查不到；
// 管理员（is_admin()）可全部读写。下载链接只存数据库，不进公开网页源码。
const DL_CONFIG = {
  SUPABASE_URL: 'https://yjjxcsdvessfrbyvmvjo.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_aSX0AqO6UEWYaFo-5k-JMQ_glfQu4u-'
};
const sb = window.supabase.createClient(DL_CONFIG.SUPABASE_URL, DL_CONFIG.SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);
const maskEmail = e => { const p = String(e || '').split('@')[0]; return p.length > 3 ? p.slice(0, 2) + '***@' + String(e).split('@')[1] : e; };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : '';

let isAdmin = false;
let items = [];
let editingId = null;

// 输错 3 次出图形验证码（与小说/激活码/记账一致的防刷）
const FAIL_KEY = 'dl_login_fails';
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
  const c = $('dl-captcha-img'); if (!c) return;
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
  $('dl-captcha-box').hidden = !need;
  $('dl-captcha-box').style.display = need ? '' : 'none';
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

function render() {
  $('dl-list-title').textContent = isAdmin ? '全部工具（管理员）' : '公开工具';
  if (!items.length) {
    $('dl-list').innerHTML = '<p class="dl-empty">' + (isAdmin
      ? '还没有工具，在下面「新增工具」里填名称和下载链接，保存后就出现在这儿。'
      : '暂时还没有公开工具，掏哥整理好会放上来。') + '</p>';
    return;
  }
  $('dl-list').innerHTML = items.map(it => {
    const url = safeUrl(it.url);
    return '<div class="dl-item">'
      + '<h3>' + esc(it.name) + '</h3>'
      + (it.description ? '<p>' + esc(it.description) + '</p>' : '')
      + '<div class="dl-meta">'
      + (it.category ? '<span class="dl-badge">' + esc(it.category) + '</span>' : '')
      + (isAdmin ? '<span class="dl-badge' + (it.is_public ? '' : ' private') + '">' + (it.is_public ? '公开' : '私人') + '</span>' : '')
      + '</div>'
      + '<div class="dl-actions">'
      + (url ? '<a class="dl-btn" href="' + esc(url) + '" target="_blank" rel="noopener">下载</a>' : '<span class="dl-badge private">链接无效</span>')
      + (isAdmin
        ? '<button class="dl-ghost" data-edit="' + esc(it.id) + '">编辑</button>'
          + '<button class="dl-del" data-del="' + esc(it.id) + '">删除</button>'
        : '')
      + '</div></div>';
  }).join('');
  if (isAdmin) {
    document.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => startEdit(b.dataset.edit)));
    document.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => removeItem(b.dataset.del)));
  }
}

async function loadItems() {
  // 不加 is_public 过滤：RLS 决定能查到什么（访客只有公开行，管理员全部）
  const { data, error } = await sb.from('site_downloads')
    .select('id,name,description,category,url,is_public,sort,created_at,updated_at')
    .order('sort', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) {
    items = [];
    render();
    $('dl-list-msg').textContent = '下载目录还没开通：请管理员在 Supabase 后台 SQL Editor 执行 supabase-downloads.sql 后刷新本页。';
    return;
  }
  items = data || [];
  $('dl-list-msg').textContent = '';
  render();
}

function resetForm() {
  editingId = null;
  $('dl-form-title').textContent = '新增工具';
  $('dl-name').value = '';
  $('dl-desc').value = '';
  $('dl-category').value = '';
  $('dl-url').value = '';
  $('dl-sort').value = '0';
  $('dl-public').checked = false; // 默认不公开
  $('dl-cancel').hidden = true;
  $('dl-form-msg').textContent = '';
}

function startEdit(id) {
  const it = items.find(x => String(x.id) === String(id));
  if (!it) return;
  editingId = it.id;
  $('dl-form-title').textContent = '编辑工具';
  $('dl-name').value = it.name || '';
  $('dl-desc').value = it.description || '';
  $('dl-category').value = it.category || '';
  $('dl-url').value = it.url || '';
  $('dl-sort').value = it.sort || 0;
  $('dl-public').checked = !!it.is_public;
  $('dl-cancel').hidden = false;
  $('dl-form-msg').textContent = '';
  $('dl-form-panel').scrollIntoView({ behavior: 'smooth' });
}

async function removeItem(id) {
  const it = items.find(x => String(x.id) === String(id));
  if (!confirm('删除工具「' + (it ? it.name : '') + '」？只是从目录里删掉，NAS/网盘里的文件不受影响。')) return;
  const { error } = await sb.from('site_downloads').delete().eq('id', id);
  if (error) { $('dl-list-msg').textContent = '删除失败：' + error.message; return; }
  if (String(editingId) === String(id)) resetForm();
  await loadItems();
}

function showGuest(msg) {
  isAdmin = false;
  $('dl-login-panel').hidden = false;
  $('dl-form-panel').hidden = true;
  $('dl-admin-box').hidden = true;
  $('dl-admin-user').textContent = '';
  resetForm();
  if (msg) $('dl-login-msg').textContent = msg;
  refreshCaptchaVisibility();
  render();
}

async function refresh() {
  const { data } = await sb.auth.getSession();
  const user = data.session?.user || null;
  if (!user) { showGuest(''); await loadItems(); return; }
  let admin = await checkAdmin(user);
  if (!admin) { // 登录瞬间令牌传播慢，延迟重查一次防误判
    await new Promise(r => setTimeout(r, 700));
    admin = await checkAdmin(user);
  }
  if (!admin) {
    showGuest('这个账号不是管理员，只能看公开工具。用记账管理员邮箱登录才能管理。');
    await loadItems();
    return;
  }
  isAdmin = true;
  $('dl-login-panel').hidden = true;
  $('dl-form-panel').hidden = false;
  $('dl-admin-box').hidden = false;
  $('dl-admin-user').textContent = maskEmail(user.email) + '（管理员）';
  resetForm();
  await loadItems();
}

$('dl-login').addEventListener('click', async () => {
  const email = $('dl-email').value.trim();
  const password = $('dl-password').value;
  const msg = $('dl-login-msg');
  if (!email || password.length < 6) { msg.textContent = '请填邮箱，密码至少 6 位。'; return; }
  if (failCount() >= 3) {
    const input = $('dl-captcha').value.trim().toUpperCase();
    if (!input || input !== captchaAnswer) {
      msg.textContent = '验证码不对，重新填。';
      $('dl-captcha').value = ''; drawCaptcha(); return;
    }
    captchaAnswer = ''; // 一次性
  }
  $('dl-login').disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email, password });
  $('dl-login').disabled = false;
  if (error) {
    const n = failCount() + 1; setFails(n);
    msg.textContent = '登录失败：邮箱或密码不对。已输错 ' + n + ' 次' + (n >= 3 ? '，下面填验证码再试。' : '，输错 3 次后要填验证码。');
    refreshCaptchaVisibility();
    return;
  }
  setFails(0);
  $('dl-password').value = '';
  msg.textContent = '';
  await refresh();
});
$('dl-captcha-refresh').addEventListener('click', drawCaptcha);
$('dl-captcha-img').addEventListener('click', drawCaptcha);
$('dl-password').addEventListener('keydown', e => { if (e.key === 'Enter') $('dl-login').click(); });

$('dl-logout').addEventListener('click', async () => {
  // 先清界面（含私人工具）再退出，网络卡住也不假死
  items = items.filter(it => it.is_public);
  showGuest('已退出。');
  try { await Promise.race([sb.auth.signOut(), new Promise(r => setTimeout(r, 3000))]); } catch {}
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  await loadItems();
});

$('dl-save').addEventListener('click', async () => {
  const row = {
    name: $('dl-name').value.trim(),
    description: $('dl-desc').value.trim(),
    category: $('dl-category').value.trim(),
    url: $('dl-url').value.trim(),
    sort: parseInt($('dl-sort').value, 10) || 0,
    is_public: $('dl-public').checked,
    updated_at: new Date().toISOString()
  };
  const msg = $('dl-form-msg');
  if (!row.name) { msg.textContent = '先填工具名称。'; return; }
  if (!safeUrl(row.url)) { msg.textContent = '下载链接要以 http:// 或 https:// 开头。'; return; }
  $('dl-save').disabled = true;
  const { error } = editingId
    ? await sb.from('site_downloads').update(row).eq('id', editingId)
    : await sb.from('site_downloads').insert(row);
  $('dl-save').disabled = false;
  if (error) {
    msg.textContent = '保存失败：' + error.message + '（下载目录表没开通时先执行 supabase-downloads.sql）';
    return;
  }
  resetForm();
  msg.textContent = '已保存。';
  await loadItems();
});
$('dl-cancel').addEventListener('click', resetForm);

sb.auth.onAuthStateChange((_e, session) => {
  if (!session && isAdmin) { items = items.filter(it => it.is_public); showGuest(''); }
});
refresh();
