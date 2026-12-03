// pause-menu.js - Esc で開くメニュー（Setting / Change country）
// （game.js を分割したファイル。読み込み順は index.html を参照）

const PAUSE_MENU_TEXT = {
    resume: '▶ ゲームに戻る',
    setting: '⚙ Setting',
    restart: '🔄 Restart',
    changeCountry: '🌐 Change country'   // 後で「To home」に変える予定
};

function isPauseMenuOpen() {
    const m = document.getElementById('pauseMenu');
    return !!m && m.style.display !== 'none';
}

function ensurePauseMenu() {
    let m = document.getElementById('pauseMenu');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'pauseMenu';
    m.style.cssText = 'display:none; position:fixed; inset:0; z-index:6000; background:rgba(0,0,0,0.7); ' +
        'align-items:center; justify-content:center; flex-direction:column;';
    const btn = 'display:block; width:260px; margin:8px; padding:12px 24px; font-size:16px; cursor:pointer; ' +
        'background:#222; color:#fff; border:1px solid #888; border-radius:6px;';
    m.innerHTML = `
        <div style="color:#fff; font-size:22px; font-weight:bold; margin-bottom:12px;">メニュー</div>
        <button id="pauseResumeBtn" style="${btn}">${PAUSE_MENU_TEXT.resume}</button>
        <button id="pauseSettingBtn" style="${btn}">${PAUSE_MENU_TEXT.setting}</button>
        <button id="pauseRestartBtn" style="${btn}">${PAUSE_MENU_TEXT.restart}</button>
        <button id="pauseChangeCountryBtn" style="${btn}">${PAUSE_MENU_TEXT.changeCountry}</button>
        <div style="color:#aaa; font-size:12px; margin-top:8px;">Esc でも閉じられます</div>`;
    document.body.appendChild(m);
    m.addEventListener('click', e => { if (e.target === m) closePauseMenu(); });
    document.getElementById('pauseResumeBtn').onclick = closePauseMenu;
    document.getElementById('pauseSettingBtn').onclick = openSettings;
    document.getElementById('pauseRestartBtn').onclick = restartGame;
    document.getElementById('pauseChangeCountryBtn').onclick = changeCountry;
    return m;
}

function openPauseMenu() {
    ensurePauseMenu().style.display = 'flex';
}

function closePauseMenu() {
    const m = document.getElementById('pauseMenu');
    if (m) m.style.display = 'none';
}

// 設定画面は ui-scale.js の openSettings()（UIの大きさ）

// ゲーム中の画面状態（選択中の操作・出撃済みの師団・進軍リスト）を片付ける
function clearInGameState() {
    if (typeof cancelAttackSelection === 'function' && (isAttackSelecting || isChoosingTarget)) cancelAttackSelection();
    if (isMoveSelecting) cancelMoveSelection();
    closeSidePanel();

    // 出撃済みの師団マーカーと、左下の進軍リストを片付ける
    if (typeof armies !== 'undefined') {
        armies.forEach(a => { if (a.marker) map.removeLayer(a.marker); });
        armies.length = 0;
    }
    const panel = document.getElementById('activeArmyPanel');
    if (panel) panel.innerHTML = '';
}

// 同じ国でゲームを最初からやり直す
function restartGame() {
    const tag = playerCountry;
    if (!tag) return;
    gameConfirm('最初からやり直しますか？（今の進行状況は失われます）', () => {
        closePauseMenu();
        clearInGameState();
        selectCountry(tag);   // 領土・都市・軍・戦争状態をすべて作り直す
    }, { title: 'やり直し', yes: 'やり直す' });
}

// 国選択画面に戻る（選び直すと selectCountry がゲーム状態を作り直す）
function changeCountry() {
    closePauseMenu();
    clearInGameState();

    playerCountry = null;
    const hudBar = document.getElementById('statusHudBar');
    if (hudBar) { hudBar.style.display = 'none'; hudBar.dataset.owner = ''; }

    const modal = document.getElementById('countrySelectModal');
    if (modal) modal.style.display = 'flex';
    if (typeof titleShow === 'function') titleShow('pick');   // 国の選び直しは、始めるボタンを飛ばして一覧から
}

document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (e._escHandled) return;                              // 選択キャンセルなど、他の処理で使った
    if (typeof isTechPanelOpen === 'function' && isTechPanelOpen()) { closeTechPanel(); return; }   // 技術ツリーを開いているときは、まずそれを閉じる
    if (typeof isMarketPanelOpen === 'function' && isMarketPanelOpen()) { closeMarketPanel(); return; }
    if (typeof isDiplomacyPanelOpen === 'function' && isDiplomacyPanelOpen()) { closeDiplomacyPanel(); return; }   // 外交画面も同じ
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return; // チートコンソール等の入力欄
    const modal = document.getElementById('countrySelectModal');
    if (!playerCountry || (modal && modal.style.display !== 'none')) return; // 国選択中は開かない
    if (isPauseMenuOpen()) closePauseMenu(); else openPauseMenu();
});
