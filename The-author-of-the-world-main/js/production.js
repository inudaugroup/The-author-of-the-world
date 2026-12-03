// production.js - 工業都市の生産ライン（民需 / 軍事 / 市場）と在庫
// （読み込み順は index.html を参照。money.js の後）
//
//   ・工業都市のある区画には、生産ラインが config.js の production.lines 本（既定5本）ある
//   ・各ラインを「民需（物資＝物資供給率）」「軍事（軍需品。戦車を作るのに必要）」「市場（国際市場に売る商品）」に割り当てる
//   ・区画の工業都市の数 × （そのラインの割合） が、その用途の生産量になる。初期状態は全ライン民需
//   ・軍需品と市場の商品は在庫に貯まる（countriesData[国].stock）

const PRODUCTION_TYPES = ['civilian', 'military', 'market'];
const PRODUCTION_NAMES = { civilian: '', military: '', market: '' };   // 名前は出さず、ロゴだけで表す
const PRODUCTION_ICONS = { civilian: '🏠', military: '🪖', market: '🏪' };

function productionCfg() { return GAME_CONFIG.production; }

function getCityLines(city) {
    const n = productionCfg().lines;
    if (!Array.isArray(city.lines)) city.lines = [];
    while (city.lines.length < n) city.lines.push('civilian');
    if (city.lines.length > n) city.lines.length = n;
    return city.lines;
}

// type に割り当てているラインの割合（0〜1）
function lineShare(city, type) {
    const lines = getCityLines(city);
    return lines.filter(l => l === type).length / lines.length;
}

// 物資供給に回る工業力（工業都市の数 × 民需ラインの割合 × 生産性）。economy.js が使う
function civilianIndustrial(c) {
    return getCityCount(c, 'industrial') * lineShare(c, 'civilian') * (typeof cityProductivity === 'function' ? cityProductivity(c) : 1);
}

function getStock(tag) {
    const c = countriesData && countriesData[tag];
    if (!c) return { military: 0, market: 0 };
    if (!c.stock) c.stock = { military: 0, market: 0 };
    return c.stock;
}

// 国全体の1日の生産量 {civilian: 工業力, military: 軍需品/日, market: 商品/日}
function getProductionRates(tag) {
    const per = productionCfg().perIndustrialPerDay;
    const r = { civilian: 0, military: 0, market: 0 };
    (citys || []).forEach(c => {
        if (c.owner !== tag) return;
        const ind = getCityCount(c, 'industrial') * (typeof cityProductivity === 'function' ? cityProductivity(c) : 1);
        if (!ind) return;
        r.civilian += ind * lineShare(c, 'civilian');
        r.military += ind * lineShare(c, 'military') * per;
        r.market += ind * lineShare(c, 'market') * per;
    });
    r.military = Math.round(r.military * 10) / 10;
    r.market = Math.round(r.market * 10) / 10;
    return r;
}

GameClock.onDay(() => {
    if (!countriesData || !citys || !citys.length) return;
    new Set(citys.map(c => c.owner)).forEach(tag => {
        if (!countriesData[tag] || surrenderedCountries.includes(tag)) return;
        const r = getProductionRates(tag), s = getStock(tag);
        const bonus = (typeof cpuBonus === 'function') ? cpuBonus(tag, 'production') : 1;
        const share = (typeof tributeShareOf === 'function') ? tributeShareOf(tag) : 0;   // 朝貢: 一部は宗主国へ
        s.military += r.military * bonus * (1 - share);
        s.market += r.market * bonus * (1 - share);
        if (share > 0) {
            const ms = getStock(tributeMaster(tag));
            ms.military += r.military * bonus * share;
            ms.market += r.market * bonus * share;
        }
    });
});

// 戦車を want 部隊にする。軍需品を使う（増やすと消費、減らすと返ってくる）。実際の部隊数を返す
function setCityTanks(tag, city, want) {
    const cost = productionCfg().tankMilitaryCost, s = getStock(tag);
    const cur = Math.floor(city.tank || 0);
    want = Math.max(0, Math.floor(want));
    if (want > cur) {
        const can = cost > 0 ? Math.floor(s.military / cost) : want - cur;
        want = cur + Math.min(want - cur, can);
    }
    s.military -= (want - cur) * cost;
    city.tank = want;
    return want;
}

// 生産ラインを1本変える（サイドパネルの選択から）
function setCityLine(i, type) {
    const layer = infoPanelLayer;
    if (!layer || !layer.cityRef || PRODUCTION_TYPES.indexOf(type) < 0) return;
    const city = layer.cityRef;
    if (city.owner !== playerCountry) return;
    getCityLines(city)[i] = type;
    const box = document.getElementById('productionBox');
    if (box) box.innerHTML = buildProductionInner(city);
}

function buildProductionInner(city) {
    const lines = getCityLines(city), ind = getCityCount(city, 'industrial');
    const per = productionCfg().perIndustrialPerDay;
    const sel = lines.map((l, i) => `
        <select onchange="setCityLine(${i}, this.value)" style="flex:1; min-width:0; padding:4px 2px; background:#222; color:#fff; border:1px solid #666; border-radius:4px; font-size:12px;">
            ${PRODUCTION_TYPES.map(t => `<option value="${t}" ${t === l ? 'selected' : ''}>${PRODUCTION_ICONS[t]}</option>`).join('')}
        </select>`).join('');
    const mil = (ind * lineShare(city, 'military') * per).toFixed(1), mk = (ind * lineShare(city, 'market') * per).toFixed(1);
    return `
        <div style="font-size:12px; color:#ffcc80; font-weight:bold; margin-bottom:6px;">🏭 生産ライン（工業都市 ×${ind}）</div>
        <div style="display:flex; gap:4px;">${sel}</div>
        <div style="font-size:11px; color:#bbb; margin-top:5px;">
            🏠 ${Math.round(lineShare(city, 'civilian') * 100)}% / 🪖 +${mil}/日 / 🏪 +${mk}/日</div>`;
}

function buildProductionHTML(city) {
    if (getCityCount(city, 'industrial') <= 0) return '';
    return `<div id="productionBox" style="padding:8px; background:#2a2118; border:1px solid #8d6e3f; border-radius:4px; margin-bottom:12px;">${buildProductionInner(city)}</div>`;
}

// CPU: 戦車を解放したら、軍事ラインを増やす（戦車に軍需品が要るため）。市場ラインも少し置く
function cpuSetLines(tag) {
    const cfg = GAME_CONFIG.cpu;
    const nMil = (typeof hasTech === 'function' && hasTech(tag, 'tank')) ? cfg.militaryLines : 0;
    const nMarket = cfg.marketLines || 0;
    (citys || []).forEach(c => {
        if (c.owner !== tag || getCityCount(c, 'industrial') <= 0) return;
        const lines = getCityLines(c);
        for (let i = 0; i < lines.length; i++) lines[i] = i < nMil ? 'military' : (i < nMil + nMarket ? 'market' : 'civilian');
    });
}
