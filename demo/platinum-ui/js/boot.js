(function () {
  'use strict';

  // A static stand-in for web/framework/BootScreen.tsx: the splash runs for a
  // set duration and then holds until the auth probe answers. There is no
  // server here, so the probe is a short timer; "Slow auth probe" is the long
  // one that makes the hold visible. Nothing is fetched.
  var KEY = 'exe-demo-boot-seen';
  var stage = document.getElementById('boot-stage');
  var bar = document.getElementById('boot-bar');
  var fill = document.getElementById('boot-bar-fill');
  var label = document.getElementById('boot-label');
  var read = document.getElementById('boot-readout');
  var exts = document.getElementById('boot-exts');
  var icons = Array.prototype.slice.call(exts.querySelectorAll('.boot-ext'));
  var replay = document.getElementById('boot-replay');
  var fullBtn = document.getElementById('boot-full');
  var exitBtn = document.getElementById('boot-exit');
  var durationSel = document.getElementById('boot-duration');
  var slow = document.getElementById('boot-slow');
  var parade = document.getElementById('boot-parade');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  var tick = null;
  var probe = null;

  function stop() {
    if (tick !== null) { clearInterval(tick); tick = null; }
    if (probe !== null) { clearTimeout(probe); probe = null; }
  }

  function say(text, kind) {
    read.textContent = text;
    read.className = 'boot-readout' + (kind ? ' ' + kind : '');
  }

  function progress(p) {
    var pct = Math.max(0, Math.min(100, Math.round(p * 100)));
    fill.style.width = pct + '%';
    bar.setAttribute('aria-valuenow', String(pct));
    return pct;
  }

  function reveal(n) {
    for (var i = 0; i < icons.length; i++) {
      if (i < n) icons[i].classList.add('on');
      else icons[i].classList.remove('on');
    }
  }

  function settled() {
    stop();
    progress(1);
    reveal(parade.checked ? icons.length : 0);
    label.textContent = 'Welcome to WatchDog OS';
    stage.setAttribute('data-state', 'ready');
    say('Ready — the desktop is up. Replay to see the startup again.', 'ok');
  }

  function waitForProbe() {
    label.textContent = 'Starting Up…';
    say('Animation finished; waiting for the authentication probe…');
    probe = setTimeout(settled, slow.checked ? 2000 : 160);
  }

  function play() {
    stop();
    var duration = Number(durationSel.value) || 1000;
    label.textContent = 'Starting Up…';
    stage.setAttribute('data-state', 'running');
    progress(0);
    reveal(0);

    // The guide's reduced-motion rule: draw the settled frame, start no timer.
    if (reduced.matches) { settled(); return; }

    say('Starting Up… 0%');
    var start = Date.now();
    tick = setInterval(function () {
      var elapsed = Date.now() - start;
      if (elapsed >= duration) {
        stop();
        progress(1);
        waitForProbe();
        return;
      }
      var p = elapsed / duration;
      var pct = progress(p);
      // The last extension lands just before the bar completes, as on the desk.
      var shown = Math.min(icons.length, Math.floor(p * (icons.length + 1)));
      reveal(parade.checked ? shown : 0);
      say('Starting Up… ' + pct + '%');
    }, 50);
  }

  replay.addEventListener('click', play);

  parade.addEventListener('change', function () {
    if (stage.getAttribute('data-state') === 'ready') reveal(parade.checked ? icons.length : 0);
  });

  durationSel.addEventListener('change', function () {
    if (stage.getAttribute('data-state') === 'ready') say('Duration set. Replay to see the startup again.');
  });

  function setFull(on) {
    document.body.classList.toggle('full', on);
    fullBtn.textContent = on ? 'Exit Full Screen' : 'Full Screen';
    (on ? exitBtn : replay).focus();
  }
  fullBtn.addEventListener('click', function () { setFull(!document.body.classList.contains('full')); });
  exitBtn.addEventListener('click', function () { setFull(false); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('full') && !e.defaultPrevented) {
      e.preventDefault();
      setFull(false);
    }
  });

  // Once per browser tab, as the desktop's startup screen is once per session.
  var seen = null;
  try { seen = sessionStorage.getItem(KEY); } catch (e) { /* private mode */ }
  if (seen) settled();
  else {
    try { sessionStorage.setItem(KEY, '1'); } catch (e) { /* ignore */ }
    play();
  }
})();
