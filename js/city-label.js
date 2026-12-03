// city-label.js - 都市ラベル・定期更新
// （game.js を分割したファイル。読み込み順は index.html を参照）

// ==========================================
// 都市ラベル（種類アイコン＋数）の見た目と更新
// ==========================================
(function injectCityLabelStyle() {
    const st = document.createElement('style');
    st.textContent = `
        .city-label { pointer-events: none; }
        .city-label-inner { background: rgba(15,15,15,0.82); color: #fff; border: 1.5px solid #888; border-radius: 5px;
            padding: 1px 5px; font-size: 11px; line-height: 1.25; white-space: nowrap; box-shadow: 0 1px 3px rgba(0,0,0,0.5); }
        .city-label-inner .cl-item { margin-right: 5px; }
        .city-label-inner .cl-item b { margin-left: 1px; }
        .city-label-inner .cl-sub { color: #bde; font-size: 10px; }
        .city-zoom-far .city-label-inner .cl-sub { display: none; }
        .city-zoom-far .city-label-inner { font-size: 10px; padding: 0 3px; }
    `;
    document.head.appendChild(st);
})();

function updateCityLabelZoomClass() {
    const el = map.getContainer();
    if (map.getZoom() < 6) el.classList.add('city-zoom-far'); else el.classList.remove('city-zoom-far');
}
map.on('zoomend', updateCityLabelZoomClass);
updateCityLabelZoomClass();

// 兵力の回復・戦闘・占領で変わる表示を、1秒ごとに反映する（内容が変わったラベルだけ作り直す）
setInterval(refreshAllCityVisuals, 1000);
