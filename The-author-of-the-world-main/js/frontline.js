// frontline.js - ゲーム開始時の戦線（実際の戦線に合わせて、区画の持ち主を入れ替える）
// （読み込み順は index.html を参照）
//   data/frontline.json: { "overrides": [ { "from": "UKR", "owner": "RUS", "districts": ["区画名", ...] } ] }
//   from の国の区画のうち、districts に名前がある区画を、owner の国の領土にして始める。

let frontlineData = null;

function loadFrontlineData() {
    const cfg = GAME_CONFIG.frontline || {};
    if (!cfg.file) return;
    fetch(cfg.file)
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(j => {
            frontlineData = Array.isArray(j.overrides) ? j.overrides : null;
            const n = (frontlineData || []).reduce((s, o) => s + (o.districts || []).length, 0);
            console.log(`[frontline] ${cfg.file} を読み込みました（入れ替える区画 ${n} 件）`);
        })
        .catch(e => console.warn(`[frontline] ${cfg.file} を読み込めませんでした（戦線は地図ファイルのままです）: ${e.message}`));
}
loadFrontlineData();

function frontlineName(p) { return String(p.name || p.NAME || p.shapeName || p.nam || p.name_latin || '').trim().toLowerCase(); }

// ゲーム開始時（reset の後）に呼ぶ。入れ替えた区画の数を返す
function applyFrontline() {
    if (!frontlineData || !allWorldLayers.length) return 0;
    let n = 0;
    frontlineData.forEach(o => {
        const names = new Set((o.districts || []).map(s => String(s).trim().toLowerCase()));
        const col = countriesData[o.owner] && countriesData[o.owner].color;
        if (!names.size || !countriesData[o.owner]) return;
        allWorldLayers.forEach(l => {
            const p = l.feature.properties;
            if (o.from && p.owner !== o.from) return;
            if (!names.has(frontlineName(p))) return;
            p.owner = o.owner;
            if (col && l.setStyle) l.setStyle({ fillColor: col, fillOpacity: 0.5 });
            n++;
        });
    });
    if (n) console.log(`[frontline] 戦線を適用: ${n} 区画`);
    return n;
}
