// Fade to Dark — AR headset mode.
// Stereo side-by-side rendering, gyro head look and Joy-Con (Gamepad API) controls, added on top of the
// open-world game through window.FTD. Turn it on from the title screen or Pause → AR headset mode.
(function () {
  'use strict';
  var KEY = 'ftd-ar-settings';
  var DEF = {
    ipd: 63, screenWidth: 104, eyeScale: 1, fov: 70, sens: 1, hudScale: 0.6,
    picture: 'rotate', swapEyes: false, headRoll: true,
    firstPerson: true, snapTurn: true, snapAngle: 30, buttonLayout: 'nintendo',
  };
  function load() {
    try {
      var r = JSON.parse(localStorage.getItem(KEY) || 'null');
      var o = {};
      for (var k in DEF) o[k] = r && typeof r[k] === typeof DEF[k] ? r[k] : DEF[k];
      return o;
    } catch (e) { var d = {}; for (var j in DEF) d[j] = DEF[j]; return d; }
  }
  var s = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { } }

  var AR = window.FTDAR = {
    on: false, s: s, roll: 0, fakePad: null, debug: { renders: 0, padId: '' },
    enable: enable, disable: disable, toggle: toggle, recenter: recenter, render: render, openSettings: openSettings,
  };

  var DEG = Math.PI / 180;
  var ready = function () { return window.FTD && FTD.G && FTD.G.renderer && FTD.G.camera && FTD.THREE && FTD.Player; };

  // ---------------- orientation ----------------
  var ori = { a: 0, b: 0, g: 0, has: false };
  function onOri(e) { if (e.alpha == null || e.beta == null || e.gamma == null) return; ori.a = e.alpha; ori.b = e.beta; ori.g = e.gamma; ori.has = true; }
  addEventListener('deviceorientation', onOri);
  async function askMotion() {
    try {
      var D = window.DeviceOrientationEvent, M = window.DeviceMotionEvent;
      if (D && typeof D.requestPermission === 'function') { var r = await D.requestPermission(); if (M && M.requestPermission) { try { await M.requestPermission(); } catch (e) { } } return r; }
    } catch (e) { return 'denied'; }
    return 'granted';
  }
  var q0, q1, qS, eul, zee, qHead, last = null;
  function headPose() {
    var T = FTD.THREE;
    if (!q0) { q0 = new T.Quaternion(); q1 = new T.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); qS = new T.Quaternion(); eul = new T.Euler(); zee = new T.Vector3(0, 0, 1); qHead = new T.Quaternion(); }
    var so = screen.orientation, ang = so && typeof so.angle === 'number' ? so.angle : (window.orientation || 0);
    eul.set(ori.b * DEG, ori.a * DEG, -ori.g * DEG, 'YXZ');
    qHead.setFromEuler(eul).multiply(q1).multiply(qS.setFromAxisAngle(zee, -ang * DEG));
    eul.setFromQuaternion(qHead, 'YXZ');
    return { yaw: eul.y, pitch: eul.x, roll: eul.z };
  }
  function wrap(a) { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; }
  // Applies head movement to the game's own camera, so aiming and walking direction follow your head.
  function headStep() {
    if (!AR.on || !ori.has || !ready()) return;
    var h = headPose(), cam = FTD.Player.cam;
    if (!last) { last = h; return; }
    var dy = wrap(h.yaw - last.yaw);
    last = h;
    if (FTD.G.paused) return;
    cam.yaw += dy * s.sens;
    cam.pitch = Math.max(-1.25, Math.min(1.2, h.pitch * s.sens));
    if (Math.abs(dy) > 0.0015) cam.idle = 0;
    AR.roll = s.headRoll ? h.roll : 0;
  }
  function recenter() { last = null; toast('Re-centred'); }

  // How the headset's optics change the picture, and the opposite transform we apply so it looks right.
  var PICTURE = { normal: [1, 1, 'Normal'], mirror: [-1, 1, 'Mirror (left-right)'], flip: [1, -1, 'Flip (upside down)'], rotate: [-1, -1, 'Rotate 180°'] };
  var PICTURE_ORDER = ['rotate', 'normal', 'mirror', 'flip'];
  function cyclePicture() {
    s.picture = PICTURE_ORDER[(PICTURE_ORDER.indexOf(s.picture) + 1) % PICTURE_ORDER.length];
    save(); key = ''; placeEyes();
    var msg = 'Headset picture: ' + PICTURE[s.picture][2];
    try { FTD.Ui.ui.note(msg); } catch (e) { }
    toast(msg);
  }
  AR.cyclePicture = cyclePicture;

  // ---------------- stereo rendering ----------------
  var eyes = null, rects = [], key = '', qRoll, vRight;
  function layout(W, H) {
    var k = [W, H, s.ipd, s.screenWidth, s.eyeScale].join(',');
    if (k === key) return; key = k;
    var half = W / 2, off = (s.ipd / 2) * (W / s.screenWidth);
    var vw = half * s.eyeScale, vh = H * s.eyeScale, y = (H - vh) / 2;
    rects = [
      { x: Math.max(0, Math.min(half - vw, W / 2 - off - vw / 2)), y: y, w: vw, h: vh },
      { x: Math.max(half, Math.min(W - vw, W / 2 + off - vw / 2)), y: y, w: vw, h: vh },
    ];
    placeEyes();
  }
  function render(renderer, scene, cam) {
    var T = FTD.THREE;
    if (!eyes) { eyes = [new T.PerspectiveCamera(), new T.PerspectiveCamera()]; qRoll = new T.Quaternion(); vRight = new T.Vector3(); }
    var el = renderer.domElement, W = el.clientWidth || innerWidth, H = el.clientHeight || innerHeight;
    layout(W, H);
    renderer.setScissorTest(true);
    renderer.setViewport(0, 0, W, H); renderer.setScissor(0, 0, W, H);
    renderer.clear();
    qRoll.setFromAxisAngle(vRight.set(0, 0, 1), AR.roll || 0);
    var fov = cam.fov < 45 ? cam.fov : s.fov; // keep scope / aim zoom
    var autoShadow = renderer.shadowMap.autoUpdate;
    for (var i = 0; i < 2; i++) {
      var e = eyes[i], r = rects[s.swapEyes ? 1 - i : i];
      e.quaternion.copy(cam.quaternion).multiply(qRoll);
      vRight.set(1, 0, 0).applyQuaternion(e.quaternion);
      e.position.copy(cam.position).addScaledVector(vRight, (i ? 0.5 : -0.5) * s.ipd / 1000);
      e.fov = fov; e.aspect = r.w / r.h; e.near = cam.near; e.far = cam.far; e.layers.mask = cam.layers.mask;
      e.updateProjectionMatrix(); e.updateMatrixWorld();
      var vy = H - r.y - r.h;
      renderer.setViewport(r.x, vy, r.w, r.h); renderer.setScissor(r.x, vy, r.w, r.h);
      if (i === 1) renderer.shadowMap.autoUpdate = false; // shadows only need computing once per frame
      // Desktop quality runs the game's post-processing (lighting, exposure, bloom); its last pass draws into
      // the current viewport, so it can run once per eye. Phones in lite mode have no post pass.
      var post = FTD.G.post;
      if (post) { renderer.setRenderTarget(null); renderer.setScissorTest(true); post.render(scene, e); }
      else renderer.render(scene, e);
    }
    renderer.shadowMap.autoUpdate = autoShadow;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, W, H);
    AR.debug.renders++;
  }

  // ---------------- per-eye HUD (copies of the game's HUD and menus) ----------------
  var root = null, eyeEls = [], mirrorT = 0;
  var MIRROR = ['hud', 'menu', 'wheel', 'map'];
  var cssDone = false;
  function injectCss() {
    if (cssDone) return; cssDone = true;
    var css = document.createElement('style');
    css.textContent =
      'body.ftd-ar>#hud,body.ftd-ar>#menu,body.ftd-ar>#wheel,body.ftd-ar>#map,body.ftd-ar>#touch{visibility:hidden!important}' +
      '#ftdAr{position:fixed;inset:0;z-index:45;pointer-events:none;display:none;transform-origin:50% 50%}' +
      'body.ftd-ar #ftdAr{display:block}' +
      '.ftdAr-eye{position:absolute;overflow:hidden}' +
      '.ftdAr-box{position:absolute;left:0;top:0;transform-origin:0 0}' +
      '.ftdAr-dot{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:#fff;box-shadow:0 0 4px #000;opacity:.8}' +
      '#ftdArPanel{position:fixed;inset:0;z-index:80;background:rgba(6,8,15,.97);color:#eee;font:15px/1.4 system-ui,sans-serif;overflow-y:auto;padding:max(16px,env(safe-area-inset-top)) 16px 24px;display:none;touch-action:pan-y}' +
      '#ftdArPanel.on{display:block}#ftdArPanel h2{margin:.2em 0 .6em;font-size:22px}#ftdArPanel .r{display:grid;grid-template-columns:1fr auto auto;gap:10px;align-items:center;min-height:44px;border-bottom:1px solid #222}' +
      '#ftdArPanel input[type=range]{width:min(42vw,220px)}#ftdArPanel input[type=checkbox]{width:24px;height:24px}#ftdArPanel output{min-width:3em;text-align:right;color:#9fd}' +
      '#ftdArPanel button,#ftdArBtns button{font:600 15px system-ui,sans-serif;min-height:44px;padding:0 16px;border-radius:10px;border:1px solid #445;background:#141826;color:#fff}' +
      '#ftdArPanel .b{display:flex;gap:10px;justify-content:flex-end;margin-top:16px}#ftdArPanel p{color:#9aa;font-size:13px}' +
      '#ftdArBtns{position:fixed;z-index:70;right:max(12px,env(safe-area-inset-right));top:max(12px,env(safe-area-inset-top));display:flex;gap:8px}' +
      '#ftdArBtns button.on{background:#1d6b4f;border-color:#3dffb5}' +
      '#ftdArToast{position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:90;background:#141826;color:#fff;border:1px solid #3dffb5;border-radius:8px;padding:8px 14px;font:14px system-ui,sans-serif;opacity:0;transition:opacity .3s;pointer-events:none}';
    document.head.appendChild(css);
  }
  function buildRoot() {
    if (root) return;
    injectCss();
    root = document.createElement('div'); root.id = 'ftdAr';
    for (var i = 0; i < 2; i++) {
      var eye = document.createElement('div'); eye.className = 'ftdAr-eye';
      var box = document.createElement('div'); box.className = 'ftdAr-box';
      var dot = document.createElement('div'); dot.className = 'ftdAr-dot';
      eye.appendChild(box); eye.appendChild(dot); root.appendChild(eye); eyeEls.push({ eye: eye, box: box });
    }
    document.body.appendChild(root);
    placeEyes();
  }
  function placeEyes() {
    if (!root || !rects.length) return;
    var P = PICTURE[s.picture] || PICTURE.normal;
    root.style.transform = 'scale(' + P[0] + ',' + P[1] + ')';
    var canvas = FTD.G && FTD.G.renderer && FTD.G.renderer.domElement;
    if (canvas) canvas.style.transform = root.style.transform;
    for (var i = 0; i < 2; i++) {
      var r = rects[i], E = eyeEls[i], k = s.hudScale;
      E.eye.style.cssText = 'left:' + r.x + 'px;top:' + r.y + 'px;width:' + r.w + 'px;height:' + r.h + 'px';
      E.box.style.width = (r.w / k) + 'px'; E.box.style.height = (r.h / k) + 'px';
      E.box.style.transform = 'scale(' + k + ')';
    }
  }
  // Copy the game's HUD and any open menu into both eyes ~10 times a second.
  function mirror(dt) {
    if (!AR.on || !root) return;
    mirrorT -= dt; if (mirrorT > 0) return; mirrorT = 0.1;
    var html = '';
    for (var i = 0; i < MIRROR.length; i++) { var src = document.getElementById(MIRROR[i]); if (src) html += src.outerHTML; }
    for (var j = 0; j < 2; j++) {
      var box = eyeEls[j].box;
      box.innerHTML = html;
      // canvases (radar, map) come over blank: paint them from the originals
      var cs = box.getElementsByTagName('canvas');
      for (var c = 0; c < cs.length; c++) {
        var orig = cs[c].id && document.getElementById(cs[c].id);
        if (orig && orig !== cs[c] && orig.width) { try { cs[c].width = orig.width; cs[c].height = orig.height; cs[c].getContext('2d').drawImage(orig, 0, 0); } catch (e) { } }
      }
    }
  }

  // ---------------- Joy-Con / gamepad ----------------
  var prev = [], held = {}, snapArmed = true, padActive = false, minusT = 0, minusDone = false;
  function face() { return s.buttonLayout === 'nintendo' ? { A: 1, B: 0, X: 3, Y: 2 } : { A: 0, B: 1, X: 2, Y: 3 }; }
  function pads() {
    if (AR.fakePad) return [AR.fakePad];
    var out = [], l = navigator.getGamepads ? navigator.getGamepads() : [];
    for (var i = 0; i < l.length; i++) if (l[i] && l[i].connected !== false) out.push(l[i]);
    return out;
  }
  function setKey(code, on) {
    var inp = FTD.Player.inp;
    if (on) { inp.k[code] = true; held[code] = true; }
    else if (held[code]) { inp.k[code] = false; delete held[code]; }
  }
  function releaseAll() {
    var inp = FTD.Player.inp;
    for (var c in held) inp.k[c] = false;
    held = {};
    if (padActive) { inp.lmb = inp.rmb = false; inp.mx = inp.my = 0; inp.sprint = false; inp.gas = 0; padActive = false; }
  }
  function weaponScroll(dir) { dispatchEvent(new WheelEvent('wheel', { deltaY: dir * 120 })); }
  function padStep() {
    if (!ready()) return;
    var list = pads();
    if (!list.length) { if (padActive) releaseAll(); AR.debug.padId = ''; return; }
    var B = [], X = [0, 0, 0, 0];
    for (var p = 0; p < list.length; p++) {
      var g = list[p];
      for (var i = 0; i < g.buttons.length; i++) { var bb = g.buttons[i]; var v = bb ? (bb.pressed ? Math.max(bb.value || 0, 1) : bb.value || 0) : 0; B[i] = Math.max(B[i] || 0, v); }
      for (var a = 0; a < 4; a++) { var av = (g.axes && g.axes[a]) || 0; if (Math.abs(av) > Math.abs(X[a])) X[a] = av; }
    }
    AR.debug.padId = list.map(function (q) { return q.id; }).join(' + ');
    var down = function (i) { return (B[i] || 0) > 0.5; };
    var edge = function (i) { return down(i) && !prev[i]; };
    var F = face(), G = FTD.G, inp = FTD.Player.inp, ui = FTD.Ui.ui, tap = FTD.tap, cam = FTD.Player.cam;
    var dz = function (v) { return Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82; };
    var lx = dz(X[0]), ly = dz(X[1]), rx = dz(X[2]), ry = dz(X[3]);
    var nav = edgeStick(ly);

    if (!G.started) { /* title screen: use the touch screen */ }
    else if (ui.menuOpen) {
      if (padActive) releaseAll();
      if (edge(12) || nav < 0) tap('ArrowUp');
      if (edge(13) || nav > 0) tap('ArrowDown');
      if (edge(F.A)) tap('Enter');
      if (edge(F.B) || edge(9)) tap('Escape');
      if (edge(8)) recenter();
    } else {
      padActive = true;
      var veh = !!(G.player && G.player.veh);
      inp.mx = lx; inp.my = -ly;
      inp.sprint = down(10) || Math.hypot(lx, ly) > 0.97;
      inp.lmb = veh ? down(5) : down(7);
      inp.rmb = veh ? false : down(6);
      inp.gas = veh ? ((B[7] || 0) > 0.05 ? B[7] : (B[6] || 0) > 0.05 ? -B[6] : 0) : 0;
      setKey('Space', down(F.A)); if (edge(F.A)) tap('Space');
      if (veh) setKey('KeyC', down(F.B)); else { setKey('KeyC', false); if (edge(F.B)) tap('KeyC'); }
      if (edge(F.X)) tap('KeyF');
      if (edge(F.Y)) tap(veh ? 'KeyH' : 'KeyE');
      if (!veh && edge(5)) tap('KeyR');
      if (!veh && edge(4)) tap('KeyG');
      if (edge(9)) tap('KeyP');
      if (down(8)) { if (!minusT) minusT = performance.now(); if (AR.on && performance.now() - minusT > 1200 && !minusDone) { minusDone = true; cyclePicture(); } }
      else { if (prev[8] && !minusDone) { if (AR.on) recenter(); else tap('KeyM'); } minusT = 0; minusDone = false; }
      if (edge(12)) tap('ArrowUp');
      if (edge(13)) tap('KeyX');
      if (edge(14)) { if (veh) tap('KeyQ'); else weaponScroll(-1); }
      if (edge(15)) { if (veh) tap('KeyQ'); else weaponScroll(1); }
      if (edge(11)) tap('KeyV');
      // Right stick: snap turn (comfort) in AR, normal camera look otherwise.
      if (AR.on && s.snapTurn) {
        if (snapArmed && Math.abs(rx) > 0.7) { cam.yaw -= Math.sign(rx) * s.snapAngle * DEG; cam.idle = 0; snapArmed = false; }
        else if (Math.abs(rx) < 0.3) snapArmed = true;
      } else if (rx || ry) { inp.dx += rx * 16; inp.dy += ry * (AR.on ? 0 : 11); }
    }
    for (var k = 0; k < Math.max(prev.length, B.length); k++) prev[k] = down(k);
  }
  var stickNav = 0;
  function edgeStick(v) {
    var out = 0;
    if (stickNav === 0 && Math.abs(v) > 0.6) { stickNav = Math.sign(v); out = stickNav; }
    else if (Math.abs(v) < 0.3) stickNav = 0;
    return out;
  }

  // ---------------- on / off ----------------
  var wake = null;
  async function enable() {
    if (AR.on) return;
    var perm = await askMotion();
    buildRoot();
    AR.on = true; last = null; key = '';
    document.body.classList.add('ftd-ar');
    if (s.firstPerson && FTD.G && FTD.G.player) FTD.G.player.fpv = true;
    try { if ('wakeLock' in navigator) wake = await navigator.wakeLock.request('screen'); } catch (e) { }
    try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () { }); } catch (e) { }
    toast(perm === 'denied' ? 'AR on — motion access was denied, so head look will not work' : 'AR headset mode on · press − to re-centre');
    syncButtons();
  }
  function disable() {
    if (!AR.on) return;
    AR.on = false; AR.roll = 0;
    document.body.classList.remove('ftd-ar');
    var c = FTD.G && FTD.G.renderer && FTD.G.renderer.domElement; if (c) c.style.transform = '';
    try { if (wake) wake.release(); } catch (e) { } wake = null;
    if (FTD.G && FTD.G.render) FTD.G.render();
    toast('AR headset mode off');
    syncButtons();
  }
  function toggle() { if (AR.on) disable(); else enable(); }

  // ---------------- settings panel ----------------
  var ROWS = [
    ['ipd', 'IPD (mm)', 50, 78, 1], ['screenWidth', 'Screen width (mm) — iPhone SE 3 ≈ 104', 80, 170, 1],
    ['eyeScale', 'Eye view size', 0.6, 1, 0.02], ['fov', 'Field of view (°)', 45, 100, 1],
    ['sens', 'Head look sensitivity', 0.5, 2, 0.05], ['hudScale', 'HUD size', 0.35, 1, 0.05],
    ['snapAngle', 'Snap turn angle (°)', 15, 90, 5],
    ['swapEyes', 'Swap left/right eyes'],
    ['headRoll', 'Tilt the view with your head'], ['firstPerson', 'Switch to first-person in AR'], ['snapTurn', 'Right stick snap turn in AR'],
  ];
  var panel = null;
  function openSettings() {
    if (!panel) {
      panel = document.createElement('div'); panel.id = 'ftdArPanel';
      document.body.appendChild(panel);
    }
    var h = '<h2>AR headset settings</h2><p id="ftdArPad"></p>';
    ROWS.forEach(function (r) {
      var k = r[0];
      if (r.length > 2) h += '<label class="r"><span>' + r[1] + '</span><input type="range" data-k="' + k + '" min="' + r[2] + '" max="' + r[3] + '" step="' + r[4] + '" value="' + s[k] + '"><output>' + s[k] + '</output></label>';
      else h += '<label class="r"><span>' + r[1] + '</span><input type="checkbox" data-k="' + k + '"' + (s[k] ? ' checked' : '') + '><span></span></label>';
    });
    h += '<label class="r"><span>Headset picture (if text is upside down or left/right feels backwards, change this)</span><select data-k="picture">' + PICTURE_ORDER.map(function (k) { return '<option value="' + k + '">' + PICTURE[k][2] + '</option>'; }).join('') + '</select><span></span></label>';
    h += '<label class="r"><span>Joy-Con face buttons</span><select data-k="buttonLayout"><option value="nintendo">Nintendo labels (A = right)</option><option value="position">Xbox positions (A = bottom)</option></select><span></span></label>';
    h += '<p>Joy-Con: head = look/aim · ZR fire (gas in cars) · ZL aim (brake) · R reload (fire in cars) · L grenade · A jump/handbrake · B crouch · X enter/exit car · Y use (horn in cars) · D-pad ◀▶ weapons (radio in cars) · ▲ phone · ▼ special · R-stick click first-person · + pause · − re-centre (hold − to change the headset picture). Menus: D-pad/stick + A, B to go back.</p>';
    h += '<div class="b"><button data-a="reset">Reset</button><button data-a="toggle">' + (AR.on ? 'Turn AR off' : 'Turn AR on') + '</button><button data-a="close">Done</button></div>';
    panel.innerHTML = h;
    panel.querySelector('select[data-k=buttonLayout]').value = s.buttonLayout;
    panel.querySelector('select[data-k=picture]').value = s.picture;
    panel.oninput = panel.onchange = function (e) {
      var t = e.target, k = t.dataset && t.dataset.k; if (!k) return;
      s[k] = t.type === 'checkbox' ? t.checked : t.type === 'range' ? +t.value : t.value;
      if (t.nextElementSibling && t.nextElementSibling.tagName === 'OUTPUT') t.nextElementSibling.textContent = t.value;
      key = ''; save(); placeEyes();
    };
    panel.onclick = function (e) {
      var a = e.target.dataset && e.target.dataset.a; if (!a) return;
      if (a === 'close') panel.classList.remove('on');
      if (a === 'reset') { for (var k in DEF) s[k] = DEF[k]; save(); key = ''; openSettings(); }
      if (a === 'toggle') { toggle(); panel.classList.remove('on'); }
    };
    panel.classList.add('on');
  }

  // ---------------- title-screen buttons & toast ----------------
  var btns = null;
  function buildButtons() {
    if (btns || !document.body) return;
    injectCss();
    btns = document.createElement('div'); btns.id = 'ftdArBtns';
    btns.innerHTML = '<button data-a="ar">AR headset: Off</button><button data-a="set">AR settings</button>';
    btns.onclick = function (e) {
      var a = e.target.dataset && e.target.dataset.a;
      if (a === 'ar') toggle(); else if (a === 'set') openSettings();
    };
    document.body.appendChild(btns);
  }
  function syncButtons() {
    if (!btns) return;
    var b = btns.querySelector('[data-a=ar]');
    b.textContent = 'AR headset: ' + (AR.on ? 'On' : 'Off'); b.classList.toggle('on', AR.on);
    btns.style.display = FTD && FTD.G && FTD.G.started ? 'none' : 'flex';
  }
  var toastEl = null, toastT = 0;
  function toast(t) {
    if (!toastEl) { toastEl = document.createElement('div'); toastEl.id = 'ftdArToast'; document.body.appendChild(toastEl); }
    toastEl.textContent = t; toastEl.style.opacity = '1';
    clearTimeout(toastT); toastT = setTimeout(function () { toastEl.style.opacity = '0'; }, 2600);
  }
  addEventListener('gamepadconnected', function (e) { toast('Controller connected: ' + e.gamepad.id); });

  // ---------------- main hook ----------------
  var hooked = false, lastT = performance.now();
  function hook() {
    if (hooked || !ready() || !FTD.G.frame) return;
    hooked = true;
    var orig = FTD.G.frame;
    FTD.G.frame = function (dt) { headStep(); return orig.apply(this, arguments); };
  }
  function tick(t) {
    requestAnimationFrame(tick);
    var dt = Math.min(0.1, (t - lastT) / 1000 || 0); lastT = t;
    if (!document.body) return;
    buildButtons();
    if (!ready()) return;
    hook();
    padStep();
    if (AR.on && FTD.G.paused) headStep();
    mirror(dt);
    syncButtons();
    var pd = document.getElementById('ftdArPad');
    if (pd && panel && panel.classList.contains('on')) pd.textContent = AR.debug.padId ? 'Controller: ' + AR.debug.padId : 'No controller detected — press a button on the Joy-Cons.';
  }
  requestAnimationFrame(tick);
  if (/[#&]ar\b/.test(location.hash)) addEventListener('load', function () { setTimeout(enable, 500); });
})();
