// load-progress.js - ロード進行バー連携
// （game.js を分割したファイル。読み込み順は index.html を参照）


// ==========================================
// 読み込み進行バー（debuglog.js の LoadProgress に進み具合を伝える。debuglog.js が無くてもゲームは動く）
//   0〜5%: 国データ / 5〜70%: 各国の地図 / 70〜97%: 隣接グラフ / 100%: 完了
// ==========================================
function loadProgress(percent, label) {
    try {
        if (typeof window !== 'undefined' && window.LoadProgress) window.LoadProgress.set(percent, label);
    } catch (e) {}
}
function loadProgressDone() {
    try {
        if (typeof window !== 'undefined' && window.LoadProgress) window.LoadProgress.done();
    } catch (e) {}
}
function loadProgressFail(message) {
    try {
        if (typeof window !== 'undefined' && window.LoadProgress) window.LoadProgress.fail(message);
    } catch (e) {}
}
// 隣接グラフ構築の中での進み具合（0〜1）を、全体の 70〜97% に割り当てる
function graphProgress(ratio, label) {
    loadProgress(70 + 27 * Math.max(0, Math.min(1, ratio)), label);
}

const loadStartedAt = (typeof performance !== 'undefined') ? performance.now() : Date.now();
function loadElapsedMs() {
    return Math.round(((typeof performance !== 'undefined') ? performance.now() : Date.now()) - loadStartedAt);
}

// GeoJSONデータ読み込み
