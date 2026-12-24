// Mobile-friendly front end for XRoar Online 1.13.1: game launcher, onscreen
// keyboard, virtual joystick and cartridge loading. Vanilla JS, no jQuery.
// Talks to the unmodified emulator through its exported wasm_* functions.

(function () {
'use strict';

var TV_RGB = 3;
var DEFAULT_MACHINE = 'coco3';
var DEFAULT_CART = 'rsdos';

var ready = false;
var currentGame = null;
var launchToken = 0;
var isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);

function $(id) { return document.getElementById(id); }
function call(name, ret, types, args) { return Module.ccall(name, ret, types, args); }
function resume() { try { if (typeof resumeAudio === 'function') resumeAudio(); } catch (e) {} }

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Machine helpers

function machineName() {
	var s = $('machine');
	return s && s.selectedOptions[0] ? s.selectedOptions[0].text : '';
}

function layoutForMachine() {
	var n = machineName();
	if (/CoCo 3|Deluxe CoCo/i.test(n)) return 'coco3';
	if (/MC-10|Alice/i.test(n)) return 'mc10';
	return 'coco';
}

function cartIsRom() {
	var s = $('cart');
	var t = s && s.selectedOptions[0] ? s.selectedOptions[0].text : '';
	return s && s.selectedOptions[0] && /romcart|^$/i.test(s.selectedOptions[0].dataset.romcart || '') || false;
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Game launcher

function setHint(text) { $('game-hint').textContent = text; }

function updateGameButtons() {
	var btns = document.querySelectorAll('#game-buttons button');
	btns.forEach(function (b) { b.setAttribute('aria-current', currentGame && b.dataset.game === currentGame.id ? 'true' : 'false'); });
}

function updateURL(game) {
	try {
		var u = new URL(window.location.href);
		var keep = [];
		u.searchParams.forEach(function (v, k) { if (k !== 'game') keep.push([k, v]); });
		var q = keep.map(function (kv) { return encodeURIComponent(kv[0]) + '=' + encodeURIComponent(kv[1]); });
		if (game) q.unshift('game=' + encodeURIComponent(game.id));
		history.replaceState(null, '', u.pathname + (q.length ? '?' + q.join('&') : '') + u.hash);
	} catch (e) {}
}

function findGame(id) {
	if (!id || typeof games === 'undefined') return null;
	id = String(id).toLowerCase().replace(/[^a-z0-9]/g, '');
	for (var i = 0; i < games.length; i++) {
		if (games[i].id === id) return games[i];
		if (games[i].id === 'seabattle' && (id === 'seabattle' || id === 'seabattl')) return games[i];
	}
	return null;
}

async function fetchIntoFS(url, path) {
	var r = await fetch(url, { cache: 'no-cache' });
	if (!r.ok) throw new Error(url + ': HTTP ' + r.status);
	var buf = new Uint8Array(await r.arrayBuffer());
	Module.FS.writeFile(path, buf);
}

async function launchGame(game, updateUrl) {
	if (!ready) return;
	resume();
	var token = ++launchToken;
	currentGame = game;
	updateGameButtons();
	if (updateUrl !== false) updateURL(game);
	setHint('Loading ' + game.name + '\u2026');
	var fname = game.disk.split('/').pop();
	try {
		await fetchIntoFS(game.disk, '/' + fname);
	} catch (e) {
		setHint('Could not load ' + game.name + ': ' + e.message);
		return;
	}
	if (token !== launchToken) return;
	releaseAllKeys();
	joyReleaseAll();
	// Same sequence as XRoar's own software menu: insert media, select
	// machine + cartridge (hard reset), bind joysticks, set video, type BASIC.
	start_program({
		machine: game.machine || DEFAULT_MACHINE,
		cart: game.cart || DEFAULT_CART,
		disk0: fname,
		tv_input: (game.tv_input === undefined) ? TV_RGB : game.tv_input,
		joy_right: game.joy === 'left' ? '' : 'wasm',
		joy_left: game.joy === 'left' ? 'wasm' : '',
		basic: game.basic || '',
	});
	joyPort = game.joy === 'left' ? 'left' : 'right';
	updateJoyPortUI();
	setTimeout(function () {
		if (token !== launchToken) return;
		// start_program applies tv_input itself; re-apply in case a machine
		// change restored the default profile.
		wasm_set_int('tv_input', (game.tv_input === undefined) ? TV_RGB : game.tv_input);
		setHint(game.hint || game.name);
		updateKeyboardLayout();
	}, 1500);
	$('canvas').focus({ preventScroll: true });
}

function buildGameButtons() {
	var box = $('game-buttons');
	if (typeof games === 'undefined') return;
	games.forEach(function (g) {
		var b = document.createElement('button');
		b.type = 'button';
		b.dataset.game = g.id;
		b.textContent = g.name;
		b.title = 'Start ' + g.name + (g.author ? ' by ' + g.author : '');
		b.addEventListener('click', function () { launchGame(g); });
		box.appendChild(b);
	});
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Onscreen keyboard (USB HID scancodes, as expected by wasm_scan_press)

var MODS = { shift: [0xe1], ctrl: [0xe0], alt: [0xe2] };

// key: [label, scancode, shifted label, width, classes]
function K(label, code, alt, w, cls) { return { l: label, c: code, a: alt, w: w, cls: cls || '' }; }

var LAYOUTS = {
	coco: [
		[K('1','0x1e','!'), K('2','0x1f','"'), K('3','0x20','#'), K('4','0x21','$'), K('5','0x22','%'), K('6','0x23','&'), K('7','0x24',"'"), K('8','0x25','('), K('9','0x26',')'), K('0','0x27'), K(':','0x2d','*'), K('-','0x2e','='), K('BRK','0x29',null,1.6,'mod')],
		[K('\u2191','0x52',null,1,'mod'), K('Q','0x14'), K('W','0x1a'), K('E','0x08'), K('R','0x15'), K('T','0x17'), K('Y','0x1c'), K('U','0x18'), K('I','0x0c'), K('O','0x12'), K('P','0x13'), K('@','0x2f'), K('\u2190','0x50',null,1,'mod'), K('\u2192','0x4f',']',1,'mod')],
		[K('\u2193','0x51','[',1,'mod'), K('A','0x04'), K('S','0x16'), K('D','0x07'), K('F','0x09'), K('G','0x0a'), K('H','0x0b'), K('J','0x0d'), K('K','0x0e'), K('L','0x0f'), K(';','0x33','+'), K('ENT','0x28',null,1.8,'mod'), K('CLR','0x4a','\\',1.4,'mod')],
		[K('⇧','0xe1',null,1.8,'mod sticky shift'), K('Z','0x1d'), K('X','0x1b'), K('C','0x06'), K('V','0x19'), K('B','0x05'), K('N','0x11'), K('M','0x10'), K(',','0x36','<'), K('.','0x37','>'), K('/','0x38','?'), K('⇧','0xe5',null,1.8,'mod sticky shift')],
		[K('SPACE','0x2c',null,8,'mod')],
	],
	coco3: [
		[K('ESC','0x29',null,1.3,'mod'), K('1','0x1e','!'), K('2','0x1f','"'), K('3','0x20','#'), K('4','0x21','$'), K('5','0x22','%'), K('6','0x23','&'), K('7','0x24',"'"), K('8','0x25','('), K('9','0x26',')'), K('0','0x27'), K(':','0x2d','*'), K('-','0x2e','='), K('BRK','0x29',null,1.6,'mod')],
		[K('ALT','0xe2',null,1.3,'mod sticky alt'), K('Q','0x14'), K('W','0x1a'), K('E','0x08'), K('R','0x15'), K('T','0x17'), K('Y','0x1c'), K('U','0x18'), K('I','0x0c'), K('O','0x12'), K('P','0x13'), K('@','0x2f'), K('CLR','0x4a','\\',1.4,'mod'), K('\u2191','0x52',null,1,'mod')],
		[K('CTRL','0xe0',null,1.3,'mod sticky ctrl'), K('A','0x04'), K('S','0x16'), K('D','0x07'), K('F','0x09'), K('G','0x0a'), K('H','0x0b'), K('J','0x0d'), K('K','0x0e'), K('L','0x0f'), K(';','0x33','+'), K('ENT','0x28',null,1.8,'mod'), K('\u2190','0x50',null,1,'mod'), K('\u2192','0x4f',']',1,'mod')],
		[K('⇧','0xe1',null,1.8,'mod sticky shift'), K('Z','0x1d'), K('X','0x1b'), K('C','0x06'), K('V','0x19'), K('B','0x05'), K('N','0x11'), K('M','0x10'), K(',','0x36','<'), K('.','0x37','>'), K('/','0x38','?'), K('⇧','0xe5',null,1.8,'mod sticky shift'), K('\u2193','0x51','[',1,'mod')],
		[K('F1','0x3a',null,1.3,'mod'), K('F2','0x3b',null,1.3,'mod'), K('SPACE','0x2c',null,8,'mod')],
	],
	mc10: [
		[K('1','0x1e','!'), K('2','0x1f','"'), K('3','0x20','#'), K('4','0x21','$'), K('5','0x22','%'), K('6','0x23','&'), K('7','0x24',"'"), K('8','0x25','('), K('9','0x26',')'), K('0','0x27'), K(':','0x2d','*'), K('-','0x2e','='), K('BRK','0x29',null,1.6,'mod')],
		[K('Q','0x14'), K('W','0x1a'), K('E','0x08'), K('R','0x15'), K('T','0x17'), K('Y','0x1c'), K('U','0x18'), K('I','0x0c'), K('O','0x12'), K('P','0x13'), K('@','0x2f'), K('BRK','0x29',null,1.4,'mod')],
		[K('A','0x04'), K('S','0x16'), K('D','0x07'), K('F','0x09'), K('G','0x0a'), K('H','0x0b'), K('J','0x0d'), K('K','0x0e'), K('L','0x0f'), K(';','0x33','+'), K('ENT','0x28',null,2,'mod')],
		[K('CTRL','0xe0',null,1.8,'mod sticky ctrl'), K('Z','0x1d'), K('X','0x1b'), K('C','0x06'), K('V','0x19'), K('B','0x05'), K('N','0x11'), K('M','0x10'), K(',','0x36','<'), K('.','0x37','>'), K('/','0x38','?'), K('⇧','0xe5',null,1.8,'mod sticky shift')],
		[K('SPACE','0x2c',null,8,'mod')],
	],
};

var kbLayout = '';
var activePointers = new Map();   // pointerId -> key element
var heldByPointer = new Map();    // key element -> count
var latched = new Set();          // sticky modifier key elements currently latched
var pressedCodes = new Map();     // scancode -> press count

function stickyOn() { var c = $('sticky-keys'); return !c || c.checked; }

function keyCode(el) { return parseInt(el.dataset.code, 16); }
function isStickyMod(el) { return el.classList.contains('sticky'); }

function pressCode(code) {
	var n = pressedCodes.get(code) || 0;
	pressedCodes.set(code, n + 1);
	if (n === 0) wasm_scan_press(code);
}
function releaseCode(code) {
	var n = pressedCodes.get(code) || 0;
	if (n <= 1) { pressedCodes.delete(code); wasm_scan_release(code); }
	else pressedCodes.set(code, n - 1);
}

function shiftActive() {
	var s = false;
	document.querySelectorAll('#keyboard .key.shift').forEach(function (el) {
		if (el.classList.contains('pressed') || el.classList.contains('latched')) s = true;
	});
	return s;
}

function updateLegends() {
	var sh = shiftActive();
	document.querySelectorAll('#keyboard .key[data-alt]').forEach(function (el) {
		el.querySelector('.lbl').textContent = sh ? el.dataset.alt : el.dataset.label;
	});
}

function modDown(el) {
	pressCode(keyCode(el));
	el.classList.add('pressed');
	updateLegends();
}
function modUp(el) {
	releaseCode(keyCode(el));
	el.classList.remove('pressed');
	updateLegends();
}

function releaseLatched() {
	latched.forEach(function (el) { el.classList.remove('latched'); modUp(el); });
	latched.clear();
}

function releaseAllKeys() {
	activePointers.clear();
	heldByPointer.clear();
	latched.forEach(function (el) { el.classList.remove('latched'); });
	latched.clear();
	pressedCodes.forEach(function (n, code) { wasm_scan_release(code); });
	pressedCodes.clear();
	document.querySelectorAll('#keyboard .key.pressed').forEach(function (el) { el.classList.remove('pressed'); });
	updateLegends();
}

function keyDown(el, pointerId) {
	resume();
	if (isStickyMod(el) && stickyOn()) {
		if (latched.has(el)) {
			latched.delete(el);
			el.classList.remove('latched');
			modUp(el);
		} else {
			latched.add(el);
			el.classList.add('latched');
			modDown(el);
		}
		return;
	}
	activePointers.set(pointerId, el);
	var n = (heldByPointer.get(el) || 0) + 1;
	heldByPointer.set(el, n);
	if (n === 1) {
		pressCode(keyCode(el));
		el.classList.add('pressed');
		if (el.classList.contains('shift')) updateLegends();
	}
}

function keyUp(pointerId) {
	var el = activePointers.get(pointerId);
	if (!el) return;
	activePointers.delete(pointerId);
	var n = (heldByPointer.get(el) || 1) - 1;
	if (n > 0) { heldByPointer.set(el, n); return; }
	heldByPointer.delete(el);
	releaseCode(keyCode(el));
	el.classList.remove('pressed');
	if (el.classList.contains('shift')) updateLegends();
	// A sticky modifier stays down until the next non-modifier key is released.
	if (latched.size && !isStickyMod(el)) releaseLatched();
}

function buildKeyboard(layout) {
	var kb = $('keyboard');
	releaseAllKeys();
	kb.innerHTML = '';
	kb.dataset.layout = layout;
	LAYOUTS[layout].forEach(function (row) {
		var r = document.createElement('div');
		r.className = 'kb-row';
		row.forEach(function (k) {
			var el = document.createElement('div');
			el.className = 'key' + (k.cls ? ' ' + k.cls : '');
			el.dataset.code = k.c;
			el.dataset.label = k.l;
			if (k.a) el.dataset.alt = k.a;
			if (k.w) el.style.setProperty('--w', k.w);
			var lbl = document.createElement('span');
			lbl.className = 'lbl';
			lbl.textContent = k.l;
			el.appendChild(lbl);
			if (k.a && k.l.length === 1) {
				var sm = document.createElement('small');
				sm.textContent = k.a;
				el.appendChild(sm);
			}
			el.setAttribute('role', 'button');
			el.setAttribute('aria-label', k.l === ' ' ? 'Space' : k.l);
			r.appendChild(el);
		});
		kb.appendChild(r);
	});
	kbLayout = layout;
	$('kb-layout-name').textContent = layout === 'coco3' ? 'CoCo 3 keyboard' : (layout === 'mc10' ? 'MC-10 keyboard' : 'CoCo keyboard');
}

function updateKeyboardLayout() {
	var l = layoutForMachine();
	if (l !== kbLayout) buildKeyboard(l);
}

function initKeyboard() {
	var kb = $('keyboard');
	buildKeyboard('coco3');
	kb.addEventListener('pointerdown', function (e) {
		var el = e.target.closest('.key');
		if (!el) return;
		e.preventDefault();
		try { kb.setPointerCapture(e.pointerId); } catch (x) {}
		keyDown(el, e.pointerId);
	});
	var up = function (e) { if (activePointers.has(e.pointerId)) { e.preventDefault(); keyUp(e.pointerId); } };
	kb.addEventListener('pointerup', up);
	kb.addEventListener('pointercancel', up);
	kb.addEventListener('lostpointercapture', up);
	kb.addEventListener('contextmenu', function (e) { e.preventDefault(); });
	// Sliding a finger to another key: release old, press new (non-sticky keys only).
	kb.addEventListener('pointermove', function (e) {
		if (!activePointers.has(e.pointerId)) return;
		var t = document.elementFromPoint(e.clientX, e.clientY);
		var el = t && t.closest ? t.closest('.key') : null;
		var cur = activePointers.get(e.pointerId);
		if (el && el !== cur && !isStickyMod(el)) {
			keyUp(e.pointerId);
			keyDown(el, e.pointerId);
		}
	});
	$('sticky-keys').addEventListener('change', function () { releaseLatched(); });
	$('machine').addEventListener('change', function () { setTimeout(updateKeyboardLayout, 300); });
	window.addEventListener('blur', releaseAllKeys);
	document.addEventListener('visibilitychange', function () { if (document.hidden) { releaseAllKeys(); joyReleaseAll(); } });
	// Observe the machine menu label changing (XRoar updates the <select>).
	new MutationObserver(function () { updateKeyboardLayout(); }).observe($('machine'), { childList: true, attributes: true, subtree: true });
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Virtual joystick: wasm_js_set_axis(axis, 0..65535), centre 32767/32256;
// wasm_js_set_button(0|1, 0|1). Config name "wasm" = "Virtual joystick".

var joyPort = 'right';
var joyMode = 'stick';
var AXIS_MIN = 0, AXIS_MAX = 65535, AXIS_CENTRE = 32767;
var stickPointer = null;
var dpadPointer = null;
var firePointers = new Map();

function setAxes(x, y) {
	// x, y in -1..1
	var ax = Math.round(AXIS_CENTRE + x * (x < 0 ? AXIS_CENTRE : AXIS_MAX - AXIS_CENTRE));
	var ay = Math.round(AXIS_CENTRE + y * (y < 0 ? AXIS_CENTRE : AXIS_MAX - AXIS_CENTRE));
	wasm_js_set_axis(0, Math.max(AXIS_MIN, Math.min(AXIS_MAX, ax)));
	wasm_js_set_axis(1, Math.max(AXIS_MIN, Math.min(AXIS_MAX, ay)));
	var dirs = [];
	if (y < -0.3) dirs.push('up'); if (y > 0.3) dirs.push('down');
	if (x < -0.3) dirs.push('left'); if (x > 0.3) dirs.push('right');
	$('dpad').dataset.dir = dirs.join(' ');
	$('joy-status').textContent = (dirs.length ? dirs.join('+') : 'Centred') + '  (' + joyPort + ' port)';
}

function joyReleaseAll() {
	stickPointer = null; dpadPointer = null;
	setAxes(0, 0);
	var h = $('stick-handle'); h.style.transform = '';
	firePointers.clear();
	wasm_js_set_button(0, 0); wasm_js_set_button(1, 0);
	document.querySelectorAll('.xr-fire-btn.pressed').forEach(function (b) { b.classList.remove('pressed'); });
}

function updateJoyPortUI() {
	$('joy-port').textContent = 'Port: ' + (joyPort === 'right' ? 'Right' : 'Left');
}

function bindJoyPort() {
	wasm_set_joystick_by_name(0, joyPort === 'right' ? 'wasm' : '');
	wasm_set_joystick_by_name(1, joyPort === 'left' ? 'wasm' : '');
	updateJoyPortUI();
	setAxes(0, 0);
}

function setJoyMode(mode) {
	joyMode = mode;
	$('stick').hidden = mode !== 'stick';
	$('dpad').hidden = mode !== 'dpad';
	$('joy-mode-stick').setAttribute('aria-pressed', mode === 'stick' ? 'true' : 'false');
	$('joy-mode-dpad').setAttribute('aria-pressed', mode === 'dpad' ? 'true' : 'false');
	setAxes(0, 0);
	$('stick-handle').style.transform = '';
}

function initJoystick() {
	var stick = $('stick'), handle = $('stick-handle'), dpad = $('dpad');

	function stickMove(e) {
		var r = stick.getBoundingClientRect();
		var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
		var rad = r.width / 2 * 0.62;
		var dx = e.clientX - cx, dy = e.clientY - cy;
		var d = Math.hypot(dx, dy);
		if (d > rad) { dx = dx / d * rad; dy = dy / d * rad; }
		handle.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
		var x = dx / rad, y = dy / rad;
		// Small dead zone, then push to full deflection past ~55% so
		// digital CoCo games register reliably.
		var m = Math.hypot(x, y);
		if (m < 0.18) { x = 0; y = 0; }
		else if (m > 0.55) { var s = Math.min(1, m) / m; x *= s * 1.0; y *= s * 1.0; if (m > 0.55) { x = x / Math.hypot(x, y) * Math.min(1, Math.hypot(x, y) / 0.8); y = y / Math.hypot(x, y) * Math.min(1, Math.hypot(x, y) / 0.8); } }
		setAxes(x, y);
	}
	stick.addEventListener('pointerdown', function (e) {
		e.preventDefault(); resume();
		stickPointer = e.pointerId;
		try { stick.setPointerCapture(e.pointerId); } catch (x) {}
		stickMove(e);
	});
	stick.addEventListener('pointermove', function (e) { if (e.pointerId === stickPointer) { e.preventDefault(); stickMove(e); } });
	var stickEnd = function (e) {
		if (e.pointerId !== stickPointer) return;
		stickPointer = null;
		handle.style.transform = '';
		setAxes(0, 0);
	};
	stick.addEventListener('pointerup', stickEnd);
	stick.addEventListener('pointercancel', stickEnd);
	stick.addEventListener('lostpointercapture', stickEnd);

	function dpadMove(e) {
		var r = dpad.getBoundingClientRect();
		var x = (e.clientX - r.left) / r.width * 2 - 1;
		var y = (e.clientY - r.top) / r.height * 2 - 1;
		var ax = Math.abs(x), ay = Math.abs(y);
		if (ax < 0.22 && ay < 0.22) { setAxes(0, 0); return; }
		// 8-way: a direction counts when it is at least ~40% of the other.
		var ox = 0, oy = 0;
		if (ax > ay * 0.42) ox = x < 0 ? -1 : 1;
		if (ay > ax * 0.42) oy = y < 0 ? -1 : 1;
		setAxes(ox, oy);
	}
	dpad.addEventListener('pointerdown', function (e) {
		e.preventDefault(); resume();
		dpadPointer = e.pointerId;
		try { dpad.setPointerCapture(e.pointerId); } catch (x) {}
		dpadMove(e);
	});
	dpad.addEventListener('pointermove', function (e) { if (e.pointerId === dpadPointer) { e.preventDefault(); dpadMove(e); } });
	var dpadEnd = function (e) { if (e.pointerId !== dpadPointer) return; dpadPointer = null; setAxes(0, 0); };
	dpad.addEventListener('pointerup', dpadEnd);
	dpad.addEventListener('pointercancel', dpadEnd);
	dpad.addEventListener('lostpointercapture', dpadEnd);

	document.querySelectorAll('.xr-fire-btn').forEach(function (b) {
		var btn = Number(b.dataset.btn);
		b.addEventListener('pointerdown', function (e) {
			e.preventDefault(); resume();
			try { b.setPointerCapture(e.pointerId); } catch (x) {}
			firePointers.set(e.pointerId, b);
			b.classList.add('pressed');
			wasm_js_set_button(btn, 1);
		});
		var end = function (e) {
			if (!firePointers.has(e.pointerId)) return;
			firePointers.delete(e.pointerId);
			var still = false;
			firePointers.forEach(function (bb) { if (bb === b) still = true; });
			if (!still) { b.classList.remove('pressed'); wasm_js_set_button(btn, 0); }
		};
		b.addEventListener('pointerup', end);
		b.addEventListener('pointercancel', end);
		b.addEventListener('lostpointercapture', end);
		b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
	});

	$('joy-mode-stick').addEventListener('click', function () { setJoyMode('stick'); });
	$('joy-mode-dpad').addEventListener('click', function () { setJoyMode('dpad'); });
	$('joy-port').addEventListener('click', function () { joyPort = joyPort === 'right' ? 'left' : 'right'; bindJoyPort(); });
	window.addEventListener('blur', joyReleaseAll);
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Quick actions and panel toggles

function setPanel(which, show) {
	var panel = which === 'kb' ? $('kb-panel') : $('joy-panel');
	var btn = which === 'kb' ? $('btn-keyboard') : $('btn-joystick');
	panel.hidden = !show;
	btn.setAttribute('aria-pressed', show ? 'true' : 'false');
	var inputs = $('touch-inputs');
	inputs.classList.toggle('hide-kb', $('kb-panel').hidden);
	inputs.classList.toggle('hide-joy', $('joy-panel').hidden);
	inputs.hidden = $('kb-panel').hidden && $('joy-panel').hidden;
	try { localStorage.setItem('xroar-show-' + which, show ? '1' : '0'); } catch (e) {}
}

var muted = false, savedGain = -3;
function setMuted(m) {
	muted = m;
	if (m) {
		var g = $('gain');
		savedGain = g ? Number(g.value) : -3;
		wasm_set_float('gain', -50, 0);
	} else {
		wasm_set_float('gain', savedGain, 0);
	}
	$('btn-mute').setAttribute('aria-pressed', m ? 'true' : 'false');
	$('btn-mute').textContent = m ? 'Unmute' : 'Mute';
}

function initActions() {
	$('btn-keyboard').addEventListener('click', function () { setPanel('kb', $('kb-panel').hidden); });
	$('btn-joystick').addEventListener('click', function () { setPanel('joy', $('joy-panel').hidden); });
	$('btn-reset').addEventListener('click', function () {
		resume();
		if (currentGame) launchGame(currentGame, false);
		else { releaseAllKeys(); wasm_hard_reset(); }
	});
	$('btn-mute').addEventListener('click', function () { setMuted(!muted); });
	$('btn-fullscreen').addEventListener('click', function () {
		resume();
		var wrap = $('screen-wrap');
		if (document.fullscreenElement) { document.exitFullscreen(); return; }
		if (wrap.requestFullscreen) {
			wrap.requestFullscreen().catch(function () { wasm_set_int('fullscreen', 1, 1); });
		} else if (wrap.webkitRequestFullscreen) {
			wrap.webkitRequestFullscreen();
		} else {
			wasm_set_int('fullscreen', 1, 1);
		}
	});
	var opts = $('options-panel');
	$('btn-options').addEventListener('click', function () {
		opts.open = !opts.open;
		$('btn-options').setAttribute('aria-expanded', opts.open ? 'true' : 'false');
		if (opts.open) opts.scrollIntoView({ behavior: 'smooth', block: 'start' });
	});
	opts.addEventListener('toggle', function () { $('btn-options').setAttribute('aria-expanded', opts.open ? 'true' : 'false'); });

	// Restore panel visibility preferences.
	try {
		if (localStorage.getItem('xroar-show-kb') === '0') setPanel('kb', false);
		if (localStorage.getItem('xroar-show-joy') === '0') setPanel('joy', false);
	} catch (e) {}
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Cartridge / media loading

function mediaStatus(t) { $('media-status').textContent = t; }

function readFile(file) {
	return new Promise(function (resolve, reject) {
		var fr = new FileReader();
		fr.onload = function () { resolve(new Uint8Array(fr.result)); };
		fr.onerror = reject;
		fr.readAsArrayBuffer(file);
	});
}

function extOf(name) { var m = /\.([^.]+)$/.exec(name); return m ? m[1].toLowerCase() : ''; }

async function loadCartridge(file) {
	resume();
	var ext = extOf(file.name);
	var name = file.name.replace(/[\/\\]/g, '_');
	if (ext === 'pak' || ext === 'bin') name = name.replace(/\.[^.]+$/, '') + '.rom';
	else if (ext !== 'rom' && ext !== 'ccc') {
		mediaStatus('"' + file.name + '" is not a cartridge ROM. Use .rom or .ccc (or .pak).');
		return;
	}
	var data = await readFile(file);
	Module.FS.writeFile('/' + name, data);
	launchToken++;
	currentGame = null;
	updateGameButtons();
	// wasm_load_file type 1 = load and autorun: inserts the ROM cartridge and
	// hard resets so the cartridge starts.
	wasm_load_file(name, 1, 0);
	mediaStatus('Cartridge "' + name + '" inserted (' + data.length + ' bytes); machine reset to start it.');
}

async function insertDisk(file) {
	resume();
	var data = await readFile(file);
	Module.FS.writeFile('/' + file.name, data);
	wasm_load_file(file.name, 3, 0);
	mediaStatus('Disk "' + file.name + '" inserted in drive 1. Type DIR, RUN"..." or DOS at the BASIC prompt.');
}

async function handleDroppedFile(file) {
	var ext = extOf(file.name);
	if (ext === 'rom' || ext === 'ccc' || ext === 'pak') return loadCartridge(file);
	if (ext === 'dsk' || ext === 'vdk' || ext === 'dmk' || ext === 'jvc' || ext === 'os9') return insertDisk(file);
	var data = await readFile(file);
	Module.FS.writeFile('/' + file.name, data);
	wasm_load_file(file.name, 1, 0);
	mediaStatus('Loaded "' + file.name + '".');
}

function ejectCartridge() {
	resume();
	// Selecting the machine's default cartridge (RS-DOS on a CoCo) or none.
	var sel = $('cart');
	var target = null;
	for (var i = 0; i < sel.options.length; i++) {
		if (/RS-DOS|Disk/i.test(sel.options[i].text) && target === null) target = sel.options[i].value;
	}
	var machine = machineName();
	if (/Dragon/i.test(machine)) target = '0';
	wasm_set_int('cartridge', Number(target === null ? 0 : target), 1);
	setTimeout(function () { wasm_hard_reset(); }, 100);
	mediaStatus('Cartridge ejected; machine reset.');
}

function initMedia() {
	$('cart-file').addEventListener('change', function () { if (this.files[0]) loadCartridge(this.files[0]); this.value = ''; });
	$('disk-file').addEventListener('change', function () { if (this.files[0]) insertDisk(this.files[0]); this.value = ''; });
	$('cart-eject').addEventListener('click', ejectCartridge);
	$('cart-eject').addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ejectCartridge(); } });

	var wrap = $('screen-wrap'), hint = $('drop-hint'), depth = 0;
	window.addEventListener('dragover', function (e) { e.preventDefault(); });
	window.addEventListener('drop', function (e) { e.preventDefault(); });
	wrap.addEventListener('dragenter', function (e) { e.preventDefault(); depth++; hint.hidden = false; });
	wrap.addEventListener('dragleave', function () { depth = Math.max(0, depth - 1); if (!depth) hint.hidden = true; });
	wrap.addEventListener('drop', function (e) {
		e.preventDefault(); depth = 0; hint.hidden = true;
		var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
		if (f) handleDroppedFile(f);
	});
}

// - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
// Initialisation: wrap XRoar's ui_done_initialising callback.

function queryGame() {
	var p = new URLSearchParams(window.location.search);
	var g = null;
	p.forEach(function (v, k) { if (k.toLowerCase() === 'game') g = v; });
	return g;
}

function queryHasMachine() {
	var found = false;
	new URLSearchParams(window.location.search).forEach(function (v, k) {
		k = k.toLowerCase();
		if (k === 'machine' || k === '-machine' || k === 'nodos') found = true;
	});
	return found;
}

var origDone = window.ui_done_initialising;
window.ui_done_initialising = function () {
	if (typeof origDone === 'function') origDone.apply(this, arguments);
	ready = true;
	try {
		buildGameButtons();
		initKeyboard();
		initJoystick();
		initActions();
		initMedia();
		// Bind the virtual joystick to the right port by default.
		bindJoyPort();
		var g = findGame(queryGame());
		if (g) {
			launchGame(g, false);
		} else {
			{
				// Landing default: RGB whenever the machine is a CoCo 3 (512K), unless the URL picks a video input.
				var hasTV = false;
				new URLSearchParams(window.location.search).forEach(function (v, k) { if (k.toLowerCase() === 'tv_input') hasTV = true; });
				if (!hasTV && /CoCo 3/i.test(machineName())) wasm_set_int('tv_input', TV_RGB);
			}
			setTimeout(updateKeyboardLayout, 500);
			if (queryGame()) setHint('Unknown game "' + queryGame() + '". Choose Sudoku 2.1, Sea Battle or Trogdor.');
		}
	} catch (e) {
		console.error('xroar-ui init failed', e);
	}
};

})();
