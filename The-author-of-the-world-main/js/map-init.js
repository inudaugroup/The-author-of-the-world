// map-init.js - 地図の初期化（Leaflet ではなく、自前の canvas 地図 js/cmap.js を使う）
// （game.js を分割したファイル。読み込み順は index.html を参照）

const map = L.map('map', {
    minZoom: 3,
    seaColor: GAME_CONFIG.render.seaColor,
    landColor: GAME_CONFIG.render.landColor,
    seaImage: GAME_CONFIG.render.seaImage
}).setView([46.97, 142.73], 7);

map.setMaxBounds([
    [-90, -180],
    [90, 180]
]);

// 背景の海: ocean.json のポリゴンを海の色で描く（読み込めなければ、全体を海の色にする）
(function loadSeaBackdrop() {
    const file = GAME_CONFIG.ocean && GAME_CONFIG.ocean.file;
    if (GAME_CONFIG.render.seaImage || !file) return;
    fetch(file)
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(j => map.setBackdrop(j, { stroke: false, fillColor: GAME_CONFIG.render.seaColor, fillOpacity: 1 }))
        .catch(e => {
            console.warn('[map] 海のデータを読み込めなかったため、背景を海の色にします: ' + e.message);
            map.options.landColor = GAME_CONFIG.render.seaColor;
            map._invalidate();
        });
})();
