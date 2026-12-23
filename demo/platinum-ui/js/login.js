(function () {
  'use strict';

  var win = document.getElementById('login-win');
  var form = document.getElementById('login-form');
  var user = document.getElementById('login-user');
  var pass = document.getElementById('login-pass');
  var remember = document.getElementById('login-remember');
  var status = document.getElementById('login-status');
  var cancel = document.getElementById('login-cancel');

  var KEY = 'exe-demo-login';
  var HINT = 'Press Return to log in';

  // This is a static demo: the remembered credentials live in this browser's
  // localStorage only. A real application must use the system keychain.
  function save(userName, password) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ user: userName, pass: password }));
    } catch (e) { /* private mode: remembering is simply unavailable */ }
  }
  function forget() {
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }
  function restore() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* ignore */ }
    if (!saved || typeof saved.user !== 'string') return;
    user.value = saved.user;
    if (typeof saved.pass === 'string') {
      pass.value = saved.pass;
      remember.checked = true;
    }
  }

  function say(text, kind) {
    status.textContent = text;
    status.className = 'login-status' + (kind ? ' ' + kind : '');
    win.removeAttribute('data-state');
    if (kind) win.setAttribute('data-state', kind);
    user.removeAttribute('aria-invalid');
    pass.removeAttribute('aria-invalid');
  }

  function clearFieldError(el) {
    if (status.classList.contains('err') || status.classList.contains('ok')) say(HINT, '');
    el.removeAttribute('aria-invalid');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = user.value.trim();
    var secret = pass.value;

    if (!name) {
      say('Enter your user name.', 'err');
      user.setAttribute('aria-invalid', 'true');
      user.focus();
      return;
    }
    if (!secret) {
      say('Enter your password.', 'err');
      pass.setAttribute('aria-invalid', 'true');
      pass.focus();
      return;
    }
    if (name !== 'demo' || secret !== 'watchdog') {
      say('User name or password is incorrect. Try again.', 'err');
      pass.focus();
      pass.select();
      return;
    }

    if (remember.checked) save(name, secret);
    else forget();
    say('Logged in. Welcome back, ' + name + '.', 'ok');
  });

  user.addEventListener('input', function () { clearFieldError(user); });
  pass.addEventListener('input', function () { clearFieldError(pass); });

  remember.addEventListener('change', function () {
    if (!remember.checked) forget();
    else if (win.getAttribute('data-state') === 'ok') save(user.value.trim(), pass.value);
  });

  function reset() {
    forget();
    user.value = '';
    pass.value = '';
    remember.checked = false;
    say(HINT, '');
    user.focus();
  }

  cancel.addEventListener('click', reset);
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); reset(); }
  });

  restore();
  user.focus();
})();
