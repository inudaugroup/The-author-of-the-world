// ui-scale.js - UIの大きさを変える設定（Esc → Setting）
// （読み込み順は index.html を参照。pause-menu.js の後）
//
//   ・状態バー・左のメニュー・右の情報パネル・技術/外交/市場の画面・Escメニューの大きさを、70%〜160%で変えられる
//   ・地図は変わらない。選んだ大きさはこのブラウザに覚えさせる

const UI_SCALE_MIN = 0.7, UI_SCALE_MAX = 1.6, UI_SCALE_STEP = 0.1;
let uiScale = 1;

function loadUiScale() {
    try {
        const v = parseFloat(localStorage.getItem('uiScale'));
        if (v >= UI_SCALE_MIN && v <= UI_SCALE_MAX) uiScale = v;
    } catch (e) {}
}

function applyUiScale() {
    let st = document.getElementById('uiScaleStyle');
    if (!st) { st = document.createElement('style'); st.id = 'uiScaleStyle'; document.head.appendChild(st); }
    const s = uiScale;
    st.textContent = `
        #statusHudBar, #sideMenu, #sideInfoPanel, #pauseMenu > *, #settingsPanel > div { zoom: ${s}; }
        #techPanel > div, #diplomacyPanel > div, #marketPanel > div {
            zoom: ${s};
            max-height: calc(92vh / ${s}) !important;
            max-width: calc(96vw / ${s}) !important;
        }`;
}

function setUiScale(v) {
    v = Math.round(Math.max(UI_SCALE_MIN, Math.min(UI_SCALE_MAX, v)) * 10) / 10;
    uiScale = v;
    try { localStorage.setItem('uiScale', String(v)); } catch (e) {}
    applyUiScale();
    const lab = document.getElementById('uiScaleLabel'); if (lab) lab.textContent = Math.round(v * 100) + '%';
    const sl = document.getElementById('uiScaleSlider'); if (sl) sl.value = String(v);
}

function openSettings() {
    let p = document.getElementById('settingsPanel');
    if (!p) {
        p = document.createElement('div');
        p.id = 'settingsPanel';
        p.style.cssText = 'display:none; position:fixed; inset:0; z-index:6100; background:rgba(0,0,0,0.6); align-items:center; justify-content:center;';
        p.addEventListener('click', e => { if (e.target === p) closeSettings(); });
        document.body.appendChild(p);
    }
    const b = 'padding:6px 14px; background:#333; color:#fff; border:1px solid #777; border-radius:4px; cursor:pointer; font-size:16px;';
    p.innerHTML = `
        <div style="background:#15191d; border:1px solid #777; border-radius:10px; padding:20px 26px; color:#eee; width:min(420px, 92vw);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
                <div style="font-size:20px; font-weight:bold;">⚙ Setting</div>
                <button onclick="closeSettings()" style="${b}">✕</button>
            </div>
            <div style="margin-bottom:6px;">🖥 UIの大きさ <b id="uiScaleLabel" style="color:#ffd54f;">${Math.round(uiScale * 100)}%</b></div>
            <div style="display:flex; gap:8px; align-items:center;">
                <button onclick="setUiScale(uiScale - ${UI_SCALE_STEP})" style="${b}">－</button>
                <input id="uiScaleSlider" type="range" min="${UI_SCALE_MIN}" max="${UI_SCALE_MAX}" step="${UI_SCALE_STEP}" value="${uiScale}" style="flex:1;" oninput="setUiScale(parseFloat(this.value))">
                <button onclick="setUiScale(uiScale + ${UI_SCALE_STEP})" style="${b}">＋</button>
            </div>
            <div style="margin-top:12px;"><button onclick="setUiScale(1)" style="${b}">100% に戻す</button></div>
        </div>`;
    p.style.display = 'flex';
}

function closeSettings() {
    const p = document.getElementById('settingsPanel');
    if (p) p.style.display = 'none';
}

document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        const p = document.getElementById('settingsPanel');
        if (p && p.style.display === 'flex') { closeSettings(); e.stopImmediatePropagation(); }
    }
}, true);

loadUiScale();
applyUiScale();
