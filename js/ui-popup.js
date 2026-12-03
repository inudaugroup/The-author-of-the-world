// ui-popup.js - ゲーム内ポップアップ / 左下の知らせ / タイトル画面（国選択）
//   ・alert() をブラウザのダイアログではなく、ゲーム内のポップアップに置き換える
//   ・gamePopup(msg, {title, flags:[タグ], buttons:[{label,color,onClick}]})  … 画面中央のポップアップ
//   ・gameConfirm(msg, onYes, {title, yes, no})                               … はい/いいえ
//   ・gameFeed(msg, {flags:[タグ], ms})                                         … 左下に出て自動で消える知らせ
//   ・flagImg(tag, height)                                                      … 国旗の <img> を返す
//   ・タイトル画面: ロゴ → 「始める」 → 国を選ぶ（読み込み完了まで待つ）
//   index.html では gameclock.js の次（できるだけ早く）に読み込む

function escHtmlUI(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function flagImg(tag, h) {
    try {
        const c = (typeof countriesData !== 'undefined') ? countriesData[tag] : null;
        const src = c && typeof getFlagSrc === 'function' ? getFlagSrc(c, h) : '';
        if (!src) return '';
        return `<img src="${escHtmlUI(src)}" alt="" onerror="this.style.display='none'" style="height:${h}px; vertical-align:middle; margin-right:6px; border:1px solid #666; border-radius:2px;">`;
    } catch (e) { return ''; }
}

(function () {
    if (document.getElementById('uiPopupCss')) return;
    const s = document.createElement('style');
    s.id = 'uiPopupCss';
    s.textContent = `
    #gamePopupOv{position:fixed;inset:0;z-index:4600;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;}
    #gamePopupBox{background:#15191d;border:1px solid #888;border-radius:10px;padding:20px 26px;color:#eee;width:min(520px,92vw);box-shadow:0 8px 30px rgba(0,0,0,.6);}
    #gamePopupBox .gp-title{font-size:18px;font-weight:bold;margin-bottom:8px;}
    #gamePopupBox .gp-flags{margin-bottom:8px;}
    #gamePopupBox .gp-msg{font-size:15px;line-height:1.6;white-space:pre-wrap;margin:6px 0 14px;}
    #gamePopupBox .gp-btns{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;}
    #gamePopupBox button{padding:7px 18px;border:1px solid #777;border-radius:6px;color:#fff;background:#37474f;cursor:pointer;font-weight:bold;font-size:14px;}
    #gameFeed{position:fixed;left:20px;bottom:230px;z-index:3400;display:flex;flex-direction:column;gap:6px;align-items:flex-start;pointer-events:none;max-width:min(420px,80vw);}
    #gameFeed .gf-item{background:rgba(20,20,20,.92);color:#fff;padding:7px 14px;border-radius:8px;border-left:4px solid #ffb300;font-size:13px;font-weight:bold;box-shadow:0 2px 10px rgba(0,0,0,.5);transition:opacity .5s;}
    .tl-card{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#20262c;border:1px solid #444;border-radius:6px;color:#eee;cursor:pointer;text-align:left;font-size:14px;}
    .tl-card:hover{background:#2c353d;border-color:#90caf9;}
    .tl-card small{color:#888;margin-left:4px;}
    `;
    document.head.appendChild(s);
})();

// ==========================================
// 中央のポップアップ（順番待ちで1つずつ表示）
// ==========================================
const gamePopupQueue = [];
let gamePopupCur = null;

function gamePopup(msg, opts) {
    gamePopupQueue.push({ msg: String(msg == null ? '' : msg), opts: opts || {} });
    if (!gamePopupCur) gamePopupNext();
}

function gamePopupNext() {
    gamePopupCur = gamePopupQueue.shift() || null;
    let ov = document.getElementById('gamePopupOv');
    if (!gamePopupCur) { if (ov) ov.remove(); return; }
    let { msg, opts } = gamePopupCur;
    let title = opts.title || '';
    const m = !title && msg.match(/^【(.+?)】\s*\n?/);     // 「【宣戦布告】…」の見出し部分を、タイトルにする
    if (m) { title = m[1]; msg = msg.slice(m[0].length); }
    const buttons = (opts.buttons && opts.buttons.length) ? opts.buttons : [{ label: 'OK' }];
    if (!ov) { ov = document.createElement('div'); ov.id = 'gamePopupOv'; document.body.appendChild(ov); }
    ov.innerHTML = `<div id="gamePopupBox">
        ${title ? `<div class="gp-title">${escHtmlUI(title)}</div>` : ''}
        ${(opts.flags || []).length ? `<div class="gp-flags">${opts.flags.map(t => flagImg(t, 28)).join('')}</div>` : ''}
        <div class="gp-msg">${escHtmlUI(msg)}</div>
        <div class="gp-btns">${buttons.map((b, i) => `<button data-i="${i}" ${b.color ? `style="background:${b.color}"` : ''}>${escHtmlUI(b.label)}</button>`).join('')}</div></div>`;
    ov.querySelectorAll('button').forEach(btn => btn.onclick = () => gamePopupClose(buttons[+btn.dataset.i]));
    const first = ov.querySelector('button:last-child'); if (first) first.focus();
}

function gamePopupClose(btn) {
    const cur = gamePopupCur;
    gamePopupCur = null;
    try { if (btn && btn.onClick) btn.onClick(); else if (cur && cur.opts.onClose) cur.opts.onClose(); } catch (e) { console.error(e); }
    gamePopupNext();
}

function gameConfirm(msg, onYes, opts) {
    opts = opts || {};
    gamePopup(msg, {
        title: opts.title, flags: opts.flags,
        buttons: [{ label: opts.no || 'キャンセル' }, { label: opts.yes || 'はい', color: opts.color || '#b71c1c', onClick: onYes }]
    });
}

// Esc: ポップアップを閉じる（ほかの Esc 処理は走らせない） / Enter: 最後のボタン（OK/はい）
document.addEventListener('keydown', function (e) {
    if (!gamePopupCur) return;
    const ov = document.getElementById('gamePopupOv');
    if (!ov) return;
    if (e.key === 'Escape') {
        e._escHandled = true; e.stopPropagation();
        const bs = ov.querySelectorAll('button'); if (bs.length) bs[0].click();
    }
}, true);

// ブラウザの alert は、ゲーム内ポップアップに置き換える
window.alert = function (msg) { gamePopup(msg); };

// ==========================================
// 左下の知らせ（クリック不要・数秒で消える）
// ==========================================
function gameFeed(msg, opts) {
    opts = opts || {};
    let box = document.getElementById('gameFeed');
    if (!box) { box = document.createElement('div'); box.id = 'gameFeed'; document.body.appendChild(box); }
    const it = document.createElement('div');
    it.className = 'gf-item';
    it.innerHTML = (opts.flags || []).map(t => flagImg(t, 16)).join('') + escHtmlUI(msg);
    box.appendChild(it);
    while (box.children.length > 6) box.firstChild.remove();
    setTimeout(() => { it.style.opacity = '0'; setTimeout(() => it.remove(), 500); }, opts.ms || 9000);
}

// ==========================================
// タイトル画面（ロゴ → 始める → 国を選ぶ）
// ==========================================
const titleUI = { stage: 'start', search: '' };

// チートモード（ソロゲームなので、始めるときに自分で決める）
try { window.cheatMode = localStorage.getItem('aow_cheat') === '1'; } catch (e) { window.cheatMode = false; }
function setCheatMode(on) {
    window.cheatMode = !!on;
    try { localStorage.setItem('aow_cheat', on ? '1' : '0'); } catch (e) {}
    if (!on) { const box = document.getElementById('cheatConsole'); if (box) box.style.display = 'none'; }
}

function titlePlayable() {
    if (typeof countriesData === 'undefined') return [];
    const keys = Object.keys(countriesData).filter(t => {
        const c = countriesData[t];
        return c && c.playable !== false && c.capital && c.capital.lat != null;
    });
    // 地図（geojson）が読み込めた国だけ選べる。ファイルが無い・空の国は一覧に出さない
    const hasMap = t => {
        const g = (typeof countryMapLayers !== 'undefined' && countryMapLayers[t]) || (countriesData[t] && countriesData[t].mapLayer);
        if (!g) return false;
        let n = 0;
        try { if (g.eachLayer) g.eachLayer(() => { n++; }); else n = 1; } catch (e) { n = 1; }
        return n > 0;
    };
    return keys.filter(hasMap);
}

function titleShow(stage) {
    titleUI.stage = stage || 'start';
    const st = document.getElementById('titleStage');
    if (!st) return;
    if (titleUI.stage === 'start') {
        const cheatOk = !(typeof GAME_CONFIG !== 'undefined' && GAME_CONFIG.debug && GAME_CONFIG.debug.cheatEnabled === false);
        st.innerHTML = `<button id="titleStartBtn" onclick="titleShow('pick')" style="padding:14px 64px;font-size:22px;font-weight:bold;letter-spacing:6px;background:#c62828;color:#fff;border:2px solid #ffcdd2;border-radius:10px;cursor:pointer;">始める</button>
            ${cheatOk ? `<div style="margin-top:14px;"><label style="color:#ddd;font-size:14px;cursor:pointer;user-select:none;"><input type="checkbox" id="titleCheat" ${window.cheatMode ? 'checked' : ''} onchange="setCheatMode(this.checked)" style="vertical-align:middle;margin-right:6px;">チートモード（F2でコンソール）</label></div>` : ''}`;
        return;
    }
    st.innerHTML = `
        <div style="font-size:22px;font-weight:bold;color:#fff;margin-bottom:10px;">国を選択してください</div>
        <div style="display:flex;gap:10px;justify-content:center;align-items:center;margin-bottom:10px;">
            <button onclick="titleShow('start')" style="padding:6px 12px;background:#444;color:#fff;border:1px solid #777;border-radius:6px;cursor:pointer;">← 戻る</button>
            <input id="titleSearch" value="${escHtmlUI(titleUI.search)}" placeholder="国名・タグで検索" oninput="titleSetSearch(this.value)"
                style="padding:6px 10px;width:240px;background:#222;color:#fff;border:1px solid #666;border-radius:6px;">
        </div>
        <div id="titleList" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;max-height:52vh;overflow-y:auto;padding:4px;"></div>`;
    titleRenderList();
    const inp = document.getElementById('titleSearch'); if (inp) inp.focus();
}

function titleSetSearch(v) { titleUI.search = v; titleRenderList(); }   // 一覧だけ作り直す（検索欄を作り直すと日本語入力が壊れる）

function titleRenderList() {
    const box = document.getElementById('titleList');
    if (!box) return;
    const q = titleUI.search.trim().toLowerCase();
    const first = ['SNL', 'JPN', 'CHN'];                  // おすすめ（最初から遊べる国）を先頭に
    const list = titlePlayable()
        .filter(t => !q || t.toLowerCase().includes(q) || String(countriesData[t].name || '').toLowerCase().includes(q))
        .sort((a, b) => {
            const fa = first.indexOf(a), fb = first.indexOf(b);
            if (fa >= 0 || fb >= 0) return (fa < 0 ? 99 : fa) - (fb < 0 ? 99 : fb);
            return String(countriesData[a].name).localeCompare(String(countriesData[b].name), 'ja');
        });
    box.innerHTML = list.map(t => {
        const c = countriesData[t];
        const pop = c.population ? ` · 👥 ${Math.round(c.population / 10000).toLocaleString()}万` : '';
        return `<button class="tl-card" onclick="selectCountry('${t}')">${flagImg(t, 22)}<span><b>${first.includes(t) ? '★ ' : ''}${escHtmlUI(c.name)}</b><small>${t}${pop}</small></span></button>`;
    }).join('') || '<div style="color:#999;padding:12px;">該当する国がありません</div>';
}

(function initTitle() {
    const modal = document.getElementById('countrySelectModal');
    if (!modal) return;
    const h1 = modal.querySelector('.modal-title'); if (h1) h1.style.display = 'none';
    const ind = document.getElementById('worldLoadingIndicator');
    const box = document.getElementById('countryBtnContainer');

    const wrap = document.createElement('div');
    wrap.id = 'titleWrap';
    wrap.style.cssText = 'margin:auto;padding:20px 12px;display:flex;flex-direction:column;align-items:center;text-align:center;max-width:100vw;';
    const logo = document.createElement('img');
    logo.id = 'titleLogo';
    logo.src = (typeof GAME_CONFIG !== 'undefined' && GAME_CONFIG.title && GAME_CONFIG.title.logo) || 'logo.webp';
    logo.alt = 'The Author of the World';
    logo.onerror = () => { logo.style.display = 'none'; };
    logo.style.cssText = 'display:block;width:min(560px,80vw);max-height:40vh;object-fit:contain;margin-bottom:12px;';
    wrap.appendChild(logo);
    if (ind) wrap.appendChild(ind);
    if (box) {
        box.className = '';
        box.style.display = 'none';                      // 読み込みが終わると main.js が表示する
        box.style.width = 'min(920px, 94vw)';
        box.innerHTML = '<div id="titleStage"></div>';
        wrap.appendChild(box);
    }
    modal.appendChild(wrap);
    modal.style.overflowY = 'auto';
    titleShow('start');
})();
