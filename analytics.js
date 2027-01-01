// muzitao.cn 免费访问统计埋点：写入 Supabase site_visits 表（匿名只能写入，只有管理员能读）。
// 不用第三方、不花钱。统计页 stats.html 本身不计数，免得掏哥看统计把数字看涨。
(function () {
  try {
    if (/stats\.html$/.test(location.pathname)) return;
    if (localStorage.getItem('muzitao_no_track') === '1') return; // 掏哥自己可关（统计页里有开关）
    var SUPABASE_URL = 'https://yjjxcsdvessfrbyvmvjo.supabase.co';
    var KEY = 'sb_publishable_aSX0AqO6UEWYaFo-5k-JMQ_glfQu4u-';
    function uid(store, key) {
      var v = store.getItem(key);
      if (!v) {
        v = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
          : 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
        store.setItem(key, v);
      }
      return v;
    }
    var path = location.pathname || '/';
    if (path === '/' || /\/$/.test(path)) path += 'index.html';
    var body = {
      path: path.slice(0, 200),
      page_title: (document.title || '').slice(0, 120),
      referrer: (document.referrer || '').slice(0, 300),
      visitor_id: uid(localStorage, 'muzitao_visitor_id').slice(0, 64),   // 算 UV（独立访客）
      session_id: uid(sessionStorage, 'muzitao_session_id').slice(0, 64),
      user_agent: (navigator.userAgent || '').slice(0, 300),
      language: (navigator.language || '').slice(0, 20),
      screen: (screen.width + 'x' + screen.height).slice(0, 20)
    };
    fetch(SUPABASE_URL + '/rest/v1/site_visits', {
      method: 'POST',
      keepalive: true,
      headers: {
        'apikey': KEY,
        'Authorization': 'Bearer ' + KEY,
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify(body)
    }).catch(function () { /* 表还没开通/断网时静默，不影响看网页 */ });
  } catch (e) { /* 统计失败绝不挡页面 */ }
})();
