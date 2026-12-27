(function () {
  var btn = document.getElementById('theme-toggle');
  if (!btn) return;
  btn.addEventListener('click', function () {
    var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    var consented = false;
    try { consented = /(?:^|;\s*)infiniinbox_cookie_consent=accepted/.test(document.cookie); } catch (e) {}
    if (!consented) return;
    var secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = 'infiniinbox_theme=' + next + '; Path=/; Max-Age=31536000; SameSite=Lax' + secure;
  });
})();
