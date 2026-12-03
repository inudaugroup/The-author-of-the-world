// ==========================================
// debuglog.js — ゲーム内ログ画面（黒い画面）と、起動時の読み込み進行バー
//   index.html で、他のスクリプトより先に読み込んでください。
//   ・console.log / info / warn / error / debug、console.time、未処理のエラー、
//     読み込み失敗したファイル、fetch の結果を集めて、黒い画面に表示します。
//   ・開閉: 画面右下の「📜 ログ」ボタン、または F9 キー。閉じるのは Esc でも可。
//   ・ロード中は、進行バーの下の「📜 ログを見る」ボタンから開けます。
//   ・ログ画面だけ消したいときは config.js の debug.logViewer を false にします（ロード中のボタンは残ります）。
// ==========================================
(function () {
    'use strict';

    var MAX_ENTRIES = 3000;     // 保持するログの最大行数
    var MAX_TEXT = 2000;        // 1行あたりの最大文字数

    var entries = [];
    var counts = { log: 0, info: 0, warn: 0, error: 0, debug: 0 };
    var timers = {};
    var nowMs = function () {
        return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
    };

    // ---------- 文字列化 ----------
    function fmt(a) {
        try {
            if (typeof a === 'string') return a;
            if (a === undefined) return 'undefined';
            if (a === null) return 'null';
            if (a instanceof Error) return a.stack || (a.name + ': ' + a.message);
            if (typeof a === 'object') {
                var seen = [];
                var s = JSON.stringify(a, function (k, v) {
                    if (typeof v === 'object' && v !== null) {
                        if (seen.indexOf(v) !== -1) return '[Circular]';
                        seen.push(v);
                    }
                    return v;
                });
                return s === undefined ? String(a) : s;
            }
            return String(a);
        } catch (e) {
            try { return Object.prototype.toString.call(a); } catch (e2) { return '[unprintable]'; }
        }
    }

    // ---------- ログの記録 ----------
    var pending = [];
    var flushScheduled = false;

    function push(level, args) {
        try {
            var text = Array.prototype.map.call(args, fmt).join(' ');
            if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT) + ' …(truncated)';
            var entry = { t: nowMs(), level: level, text: text };
            entries.push(entry);
            counts[level] = (counts[level] || 0) + 1;
            if (entries.length > MAX_ENTRIES + 200) entries.splice(0, 200);
            if (overlay && overlay.style.display !== 'none') {
                pending.push(entry);
                if (!flushScheduled) {
                    flushScheduled = true;
                    setTimeout(flush, 50);
                }
            }
            updateBadge();
        } catch (e) { /* ログ処理でゲームを止めない */ }
    }

    // console を横取りして、元の出力もそのまま行う
    var orig = {};
    ['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
        orig[level] = (console[level] || console.log).bind(console);
        console[level] = function () {
            push(level, arguments);
            orig[level].apply(null, arguments);
        };
    });
    var origTime = console.time ? console.time.bind(console) : function () {};
    var origTimeEnd = console.timeEnd ? console.timeEnd.bind(console) : function () {};
    console.time = function (label) {
        timers[label === undefined ? 'default' : label] = nowMs();
        origTime(label);
    };
    console.timeEnd = function (label) {
        var key = label === undefined ? 'default' : label;
        if (timers[key] !== undefined) {
            push('log', [key + ': ' + (nowMs() - timers[key]).toFixed(1) + ' ms']);
            delete timers[key];
        }
        origTimeEnd(label);
    };

    // 未処理のエラー / 読み込めなかったファイル
    window.addEventListener('error', function (e) {
        if (e && e.target && e.target !== window && (e.target.src || e.target.href)) {
            push('error', ['Failed to load resource: ' + (e.target.src || e.target.href)]);
        } else if (e) {
            push('error', ['Uncaught ' + (e.message || 'error') + ' (' + (e.filename || '') + ':' + (e.lineno || 0) + ':' + (e.colno || 0) + ')']);
        }
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
        push('error', ['Unhandled promise rejection: ' + fmt(e && e.reason)]);
    });

    // fetch の結果（HTTPステータスと所要時間）も記録する
    if (typeof window.fetch === 'function') {
        var origFetch = window.fetch;
        window.fetch = function (input) {
            var url = (typeof input === 'string') ? input : ((input && input.url) || String(input));
            var t0 = nowMs();
            return origFetch.apply(this, arguments).then(function (res) {
                push(res.ok ? 'info' : 'error', ['[fetch] ' + res.status + ' ' + url + ' (' + Math.round(nowMs() - t0) + ' ms)']);
                return res;
            }, function (err) {
                push('error', ['[fetch] FAILED ' + url + ' : ' + (err && err.message ? err.message : err)]);
                throw err;
            });
        };
    }

    // ---------- 見た目 ----------
    var style = document.createElement('style');
    style.id = 'debuglog-style';
    style.textContent = [
        '#gameLogOverlay{display:none;position:fixed;inset:0;z-index:20000;background:#000;color:#ddd;flex-direction:column;font-family:Consolas,Menlo,"Courier New",monospace;font-size:12px;}',
        '#gameLogOverlay .gl-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 10px;border-bottom:1px solid #333;background:#0b0b0b;}',
        '#gameLogOverlay .gl-title{color:#0f0;font-weight:bold;margin-right:auto;}',
        '#gameLogOverlay button{background:#1a1a1a;color:#ddd;border:1px solid #555;border-radius:4px;padding:4px 10px;cursor:pointer;font-family:inherit;font-size:12px;}',
        '#gameLogOverlay button:hover{background:#2a2a2a;}',
        '#gameLogOverlay button.gl-on{border-color:#0f0;color:#0f0;}',
        '#gameLogOverlay .gl-body{flex:1;overflow-y:auto;padding:6px 10px;white-space:pre-wrap;word-break:break-word;line-height:1.45;}',
        '#gameLogOverlay .gl-row .gl-t{color:#777;}',
        '#gameLogOverlay .gl-row .gl-l{display:inline-block;min-width:44px;font-weight:bold;}',
        '#gameLogOverlay .gl-log .gl-l{color:#888;}',
        '#gameLogOverlay .gl-info .gl-l{color:#4fc3f7;}',
        '#gameLogOverlay .gl-debug .gl-l{color:#9575cd;}',
        '#gameLogOverlay .gl-warn{color:#ffd54f;}',
        '#gameLogOverlay .gl-warn .gl-l{color:#ffb300;}',
        '#gameLogOverlay .gl-error{color:#ff8a80;}',
        '#gameLogOverlay .gl-error .gl-l{color:#ff5252;}',
        '#gameLogOverlay .gl-body[data-filter="warn"] .gl-log,#gameLogOverlay .gl-body[data-filter="warn"] .gl-info,#gameLogOverlay .gl-body[data-filter="warn"] .gl-debug{display:none;}',
        '#gameLogOverlay .gl-body[data-filter="error"] .gl-log,#gameLogOverlay .gl-body[data-filter="error"] .gl-info,#gameLogOverlay .gl-body[data-filter="error"] .gl-debug,#gameLogOverlay .gl-body[data-filter="error"] .gl-warn{display:none;}',
        '#gameLogToggle{display:none;position:fixed;right:12px;bottom:34px;z-index:15000;background:rgba(0,0,0,0.8);color:#0f0;border:1px solid #0a0;border-radius:6px;padding:5px 10px;font-family:Consolas,Menlo,monospace;font-size:12px;cursor:pointer;}',
        '#gameLogToggle:hover{background:#000;}',
        '#gameLogToggle .gl-badge{display:none;margin-left:6px;background:#d32f2f;color:#fff;border-radius:8px;padding:0 6px;font-size:11px;}',
        // 読み込み進行バー
        '.lp-wrap{width:min(420px,86vw);margin:16px auto 0;text-align:left;}',
        '.lp-bar{position:relative;height:14px;background:#333;border-radius:7px;overflow:hidden;box-shadow:inset 0 1px 3px rgba(0,0,0,0.6);}',
        '.lp-fill{position:absolute;left:0;top:0;bottom:0;width:0%;background:linear-gradient(90deg,#00c2a8,#4fa3ff);border-radius:7px;transition:width .25s ease;overflow:hidden;}',
        '.lp-fill::after{content:"";position:absolute;top:0;bottom:0;left:0;width:40%;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.45),transparent);animation:lpSheen 1.2s linear infinite;}',
        '.lp-wrap.lp-failed .lp-fill{background:#e53935;}',
        '.lp-wrap.lp-failed .lp-fill::after,.lp-wrap.lp-done .lp-fill::after{animation:none;display:none;}',
        '@keyframes lpSheen{from{transform:translateX(-100%);}to{transform:translateX(350%);}}',
        '.lp-row{display:flex;justify-content:space-between;gap:10px;margin-top:6px;font-size:13px;color:#fff;}',
        '.lp-pct{font-weight:bold;color:#00ffcc;min-width:42px;text-align:right;}',
        '.lp-sub{margin-top:2px;font-size:11px;color:#9aa;}',
        '.lp-wrap.lp-failed .lp-label{color:#ff8a80;}',
        '.lp-logbtn{margin-top:12px;background:#111;color:#0f0;border:1px solid #0a0;border-radius:4px;padding:6px 14px;font-family:Consolas,Menlo,monospace;font-size:12px;cursor:pointer;}',
        '.lp-logbtn:hover{background:#000;}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);

    var overlay = null, bodyEl = null, titleEl = null, toggleBtn = null, filterBtns = {};

    function lineText(en) {
        return ('[' + (en.t / 1000).toFixed(2) + 's]').padStart(10) + ' ' + en.level.toUpperCase().padEnd(5) + ' ' + en.text;
    }

    function makeRow(en) {
        var row = document.createElement('div');
        row.className = 'gl-row gl-' + en.level;
        var t = document.createElement('span');
        t.className = 'gl-t';
        t.textContent = ('[' + (en.t / 1000).toFixed(2) + 's]').padStart(10);
        var l = document.createElement('span');
        l.className = 'gl-l';
        l.textContent = en.level.toUpperCase();
        var msg = document.createElement('span');
        msg.textContent = en.text;
        // 文字を選択してコピーしたときも読めるように、間に空白の文字を入れる
        row.appendChild(t); row.appendChild(document.createTextNode(' '));
        row.appendChild(l); row.appendChild(document.createTextNode(' '));
        row.appendChild(msg);
        return row;
    }

    function updateTitle() {
        if (titleEl) {
            titleEl.textContent = 'Console log  (' + entries.length + ' lines / ' + counts.warn + ' warn / ' + counts.error + ' error)';
        }
    }

    function flush() {
        flushScheduled = false;
        if (!bodyEl || pending.length === 0) return;
        var nearBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 60;
        var frag = document.createDocumentFragment();
        pending.forEach(function (en) { frag.appendChild(makeRow(en)); });
        pending = [];
        bodyEl.appendChild(frag);
        while (bodyEl.childElementCount > MAX_ENTRIES) bodyEl.removeChild(bodyEl.firstChild);
        if (nearBottom) bodyEl.scrollTop = bodyEl.scrollHeight;
        updateTitle();
    }

    function renderAll() {
        if (!bodyEl) return;
        bodyEl.textContent = '';
        pending = [];
        var frag = document.createDocumentFragment();
        entries.forEach(function (en) { frag.appendChild(makeRow(en)); });
        bodyEl.appendChild(frag);
        bodyEl.scrollTop = bodyEl.scrollHeight;
        updateTitle();
    }

    function copyAll() {
        var text = entries.map(lineText).join('\n');
        var done = function () { flash('Copied'); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
        } else {
            fallbackCopy(text); done();
        }
    }
    function fallbackCopy(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;left:-9999px;top:0;';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        document.body.removeChild(ta);
    }
    function flash(msg) {
        if (!titleEl) return;
        var old = titleEl.textContent;
        titleEl.textContent = msg;
        setTimeout(updateTitle, 900);
        void old;
    }

    function setFilter(f) {
        if (!bodyEl) return;
        bodyEl.setAttribute('data-filter', f);
        Object.keys(filterBtns).forEach(function (k) {
            filterBtns[k].className = (k === f) ? 'gl-on' : '';
        });
    }

    function ensureOverlay() {
        if (overlay) return overlay;
        overlay = document.createElement('div');
        overlay.id = 'gameLogOverlay';

        var head = document.createElement('div');
        head.className = 'gl-head';
        titleEl = document.createElement('span');
        titleEl.className = 'gl-title';
        head.appendChild(titleEl);

        [['all', 'All'], ['warn', 'Warn+'], ['error', 'Error']].forEach(function (p) {
            var b = document.createElement('button');
            b.textContent = p[1];
            b.onclick = function () { setFilter(p[0]); };
            filterBtns[p[0]] = b;
            head.appendChild(b);
        });
        var copy = document.createElement('button');
        copy.textContent = 'Copy';
        copy.onclick = copyAll;
        head.appendChild(copy);
        var clear = document.createElement('button');
        clear.textContent = 'Clear';
        clear.onclick = function () {
            entries.length = 0;
            counts = { log: 0, info: 0, warn: 0, error: 0, debug: 0 };
            renderAll();
            updateBadge();
        };
        head.appendChild(clear);
        var close = document.createElement('button');
        close.textContent = '✕ Close';
        close.onclick = closeLog;
        head.appendChild(close);

        bodyEl = document.createElement('div');
        bodyEl.className = 'gl-body';
        overlay.appendChild(head);
        overlay.appendChild(bodyEl);
        document.body.appendChild(overlay);
        setFilter('all');
        return overlay;
    }

    function openLog() {
        ensureOverlay();
        overlay.style.display = 'flex';
        renderAll();
    }
    function closeLog() {
        if (overlay) overlay.style.display = 'none';
    }
    function toggleLog() {
        if (overlay && overlay.style.display !== 'none') closeLog(); else openLog();
    }

    function viewerEnabled() {
        try {
            return !(window.GAME_CONFIG && window.GAME_CONFIG.debug && window.GAME_CONFIG.debug.logViewer === false);
        } catch (e) { return true; }
    }

    function ensureToggle() {
        if (toggleBtn) return toggleBtn;
        toggleBtn = document.createElement('button');
        toggleBtn.id = 'gameLogToggle';
        toggleBtn.innerHTML = '📜 ログ<span class="gl-badge"></span>';
        toggleBtn.title = 'コンソールログを黒い画面で表示（F9）';
        toggleBtn.onclick = toggleLog;
        document.body.appendChild(toggleBtn);
        return toggleBtn;
    }

    function updateBadge() {
        if (!toggleBtn) return;
        var badge = toggleBtn.querySelector('.gl-badge');
        if (!badge) return;
        if (counts.error > 0) {
            badge.style.display = 'inline-block';
            badge.textContent = String(counts.error);
        } else {
            badge.style.display = 'none';
        }
    }

    function showToggle() {
        if (!viewerEnabled()) return;
        ensureToggle().style.display = 'block';
        updateBadge();
    }

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && overlay && overlay.style.display !== 'none') {
            closeLog();
            e.stopImmediatePropagation();
            return;
        }
        if (e.key === 'F9' && viewerEnabled()) {
            e.preventDefault();
            toggleLog();
        }
    });

    // ---------- 読み込み進行バー ----------
    var lp = { built: false, root: null, fill: null, label: null, pct: null, sub: null, value: 0, started: nowMs(), ticker: null, finished: false, failed: false };

    function buildProgress() {
        if (lp.built) return;
        var host = document.getElementById('worldLoadingIndicator');
        if (!host) {
            // index.html にロード中表示が無い場合は、画面の中央に自前で出す
            host = document.createElement('div');
            host.id = 'worldLoadingIndicator';
            host.style.cssText = 'position:fixed;left:50%;top:40%;transform:translate(-50%,-50%);z-index:9000;color:#fff;text-align:center;background:rgba(0,0,0,0.85);padding:24px 32px;border-radius:10px;';
            document.body.appendChild(host);
        }
        var wrap = document.createElement('div');
        wrap.className = 'lp-wrap';
        wrap.innerHTML =
            '<div class="lp-bar"><div class="lp-fill"></div></div>' +
            '<div class="lp-row"><span class="lp-label">準備中…</span><span class="lp-pct">0%</span></div>' +
            '<div class="lp-sub">経過 0.0 秒</div>';
        host.appendChild(wrap);
        var btn = document.createElement('button');
        btn.className = 'lp-logbtn';
        btn.textContent = '📜 ログを見る';
        btn.onclick = openLog;
        var btnWrap = document.createElement('div');
        btnWrap.style.cssText = 'text-align:center;';
        btnWrap.appendChild(btn);
        host.appendChild(btnWrap);

        lp.root = wrap;
        lp.fill = wrap.querySelector('.lp-fill');
        lp.label = wrap.querySelector('.lp-label');
        lp.pct = wrap.querySelector('.lp-pct');
        lp.sub = wrap.querySelector('.lp-sub');
        lp.built = true;
        lp.ticker = setInterval(tick, 100);
    }

    function tick() {
        if (!lp.built) return;
        lp.sub.textContent = '経過 ' + ((nowMs() - lp.started) / 1000).toFixed(1) + ' 秒';
    }

    function stopTicker() {
        if (lp.ticker) { clearInterval(lp.ticker); lp.ticker = null; }
        tick();
    }

    window.LoadProgress = {
        // percent: 0〜100（戻りません） / label: 今やっている作業
        set: function (percent, label) {
            if (lp.finished || lp.failed) return;
            buildProgress();
            var p = Math.max(0, Math.min(100, Number(percent) || 0));
            if (p < lp.value) p = lp.value;
            lp.value = p;
            lp.fill.style.width = p.toFixed(1) + '%';
            lp.pct.textContent = Math.floor(p) + '%';
            if (label) lp.label.textContent = label;
            tick();
        },
        done: function () {
            if (lp.failed) return;
            buildProgress();
            lp.finished = true;
            lp.value = 100;
            lp.fill.style.width = '100%';
            lp.pct.textContent = '100%';
            lp.label.textContent = '準備完了';
            lp.root.className = 'lp-wrap lp-done';
            stopTicker();
            push('info', ['[load] finished in ' + ((nowMs() - lp.started) / 1000).toFixed(2) + ' s']);
            showToggle();
        },
        fail: function (message) {
            buildProgress();
            lp.failed = true;
            lp.root.className = 'lp-wrap lp-failed';
            lp.label.textContent = message || '読み込みに失敗しました。ログを確認してください。';
            // 回り続けるスピナーは「まだ読み込み中」に見えてしまうので止めて隠す
            var spin = document.querySelector('#worldLoadingIndicator [style*="worldLoadingSpin"]');
            if (spin) spin.style.display = 'none';
            stopTicker();
            showToggle();
        },
        elapsedMs: function () { return nowMs() - lp.started; }
    };

    window.GameLog = {
        open: openLog,
        close: closeLog,
        toggle: toggleLog,
        entries: entries,
        add: function (level, text) { push(level, [text]); },
        showButton: showToggle
    };

    // 画面の準備ができた時点で進行バーを出しておく（game.js が動き出す前から見える）
    function early() {
        buildProgress();
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', early);
    } else {
        early();
    }
})();
