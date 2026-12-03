// units.js - 兵種（歩兵・精鋭歩兵・戦車）の割り振りと、兵種ごとの強さ
// （game.js を分割したファイル。読み込み順は index.html を参照）
//
// 考え方
//   ・city.troops は「兵力（歩兵何人分か）」のまま。精鋭歩兵は消費2なので、精鋭歩兵1部隊 = 兵力2名分。
//   ・city.elite に「精鋭歩兵の部隊数」だけを持つ。歩兵 = 兵力 - 精鋭歩兵×2 は計算で出す。
//   ・兵力1名あたりの強さ（攻撃力・体力）は、兵種の構成比と、技術（歩兵強化）の倍率で決まる。

function getUnitsCfg() { return GAME_CONFIG.units; }

// 特殊兵種（歩兵以外）。city[key] = その部隊数。1部隊 = cost 名ぶんの兵力。
//   elite=精鋭歩兵 / rifle=自動小銃歩兵 / scout=斥候 / tank=戦車
const SPECIAL_UNITS = ['elite', 'rifle', 'scout', 'tank'];
// 兵種を解放する技術
const UNIT_TECH = { elite: 'elite_infantry', rifle: 'auto_rifle', scout: 'scout', tank: 'tank' };

// 兵種の数値（攻撃・体力・消費）。自動小銃歩兵は、選んだ火器（AK-47 / M4A1）で変わる
function getUnitDef(key, tag) {
    const base = getUnitsCfg()[key];
    if (key === 'rifle' && base && base.firearms && tag && typeof hasTech === 'function') {
        for (const id in base.firearms) {
            if (hasTech(tag, 'fw_' + id)) return Object.assign({}, base, base.firearms[id]);
        }
    }
    return base;
}

function emptyMen() { return { inf: 0, elite: 0, rifle: 0, scout: 0, tank: 0 }; }
function menTotal(men) { return (men.inf || 0) + SPECIAL_UNITS.reduce((s, k) => s + (men[k] || 0), 0); }

// 都市の兵種の内訳（歩兵は兵力名数、特殊兵種は部隊数）
function getCityUnits(city) {
    const cfg = getUnitsCfg();
    let left = Math.max(0, Math.floor(city.troops || 0));
    const u = { infantry: 0, elite: 0, rifle: 0, scout: 0, tank: 0 };
    SPECIAL_UNITS.forEach(k => {
        const n = Math.min(Math.max(0, Math.floor(city[k] || 0)), Math.floor(left / cfg[k].cost));
        u[k] = n; left -= n * cfg[k].cost;
    });
    u.infantry = left;
    return u;
}

// 兵力の構成比（各兵種の兵力名数の割合。合計1）
function cityMix(city) {
    const cfg = getUnitsCfg();
    const troops = Math.max(0, Math.floor(city.troops || 0));
    const mix = { inf: 1, elite: 0, rifle: 0, scout: 0, tank: 0 };
    if (troops <= 0) return mix;
    const u = getCityUnits(city);
    mix.inf = u.infantry / troops;
    SPECIAL_UNITS.forEach(k => { mix[k] = (u[k] * cfg[k].cost) / troops; });
    return mix;
}

// 兵力の名数の内訳 {inf, elite, ...}（名）→ 構成比
function mixFromMen(men) {
    const total = menTotal(men);
    const mix = { inf: 1, elite: 0, rifle: 0, scout: 0, tank: 0 };
    if (total <= 0) return mix;
    mix.inf = (men.inf || 0) / total;
    SPECIAL_UNITS.forEach(k => { mix[k] = (men[k] || 0) / total; });
    return mix;
}

// 構成比 mix の n 名を、名数の内訳にする
function menFromMix(mix, n) {
    const men = emptyMen();
    let used = 0;
    SPECIAL_UNITS.forEach(k => { men[k] = Math.floor(n * ((mix && mix[k]) || 0)); used += men[k]; });
    men.inf = n - used;
    return men;
}

// 2つの構成比を、兵力 w0 / w1 で重みづけして混ぜる
function blendMix(m0, w0, m1, w1) {
    const wt = (w0 + w1) || 1, out = { inf: 1, elite: 0, rifle: 0, scout: 0, tank: 0 };
    m0 = m0 || out; m1 = m1 || out;
    out.inf = ((m0.inf || 0) * w0 + (m1.inf || 0) * w1) / wt;
    SPECIAL_UNITS.forEach(k => { out[k] = ((m0[k] || 0) * w0 + (m1[k] || 0) * w1) / wt; });
    return out;
}

// 兵力1名あたりの攻撃力・体力（構成比と、その国の技術から）。歩兵強化は歩兵系（歩兵・精鋭・自動小銃・斥候）に効く。戦車には効かない
function getMixStats(mix, tag) {
    const m = (typeof getInfantryMult === 'function') ? getInfantryMult(tag) : 1;
    const cfg = getUnitsCfg();
    mix = mix || { inf: 1 };
    let atk = (mix.inf || 0) * cfg.infantry.attack / cfg.infantry.cost * m;
    let hp = (mix.inf || 0) * cfg.infantry.hp / cfg.infantry.cost * m;
    SPECIAL_UNITS.forEach(k => {
        const share = mix[k] || 0;
        if (!share) return;
        const d = getUnitDef(k, tag), mm = (k === 'tank') ? 1 : m;
        atk += share * d.attack / d.cost * mm;
        hp += share * d.hp / d.cost * mm;
    });
    return { atk: atk, hp: hp };
}

// 都市の兵力を newTroops に変える（兵種の割合は保つ）
function setCityTroops(city, newTroops) {
    const old = city.troops || 0;
    newTroops = Math.max(0, newTroops);
    if (old > 0) SPECIAL_UNITS.forEach(k => { if (city[k]) city[k] = Math.floor(city[k] * newTroops / old); });
    city.troops = newTroops;
}

// 都市から count 名を取り出す。特殊兵種も割合どおりに含めて返す {inf, elite, rifle, scout, tank}（名数）
function takeUnitsFromCity(city, count) {
    const cfg = getUnitsCfg();
    const troops = Math.max(0, Math.floor(city.troops || 0));
    count = Math.max(0, Math.min(Math.floor(count), troops));
    if (count <= 0) return emptyMen();
    const u = getCityUnits(city);
    const taken = {};
    let spMen = 0;
    SPECIAL_UNITS.forEach(k => {
        taken[k] = Math.min(u[k], Math.floor(u[k] * count / troops));
        spMen += taken[k] * cfg[k].cost;
    });
    // 端数で歩兵が足りないときは、特殊兵種を1部隊ずつ増やして合わせる
    let guard = 0;
    while (count - spMen > u.infantry && guard++ < 1000) {
        const k = SPECIAL_UNITS.find(x => taken[x] < u[x]);
        if (!k) break;
        taken[k]++; spMen += cfg[k].cost;
    }
    const men = emptyMen();
    SPECIAL_UNITS.forEach(k => {
        men[k] = taken[k] * cfg[k].cost;
        city[k] = Math.max(0, (city[k] || 0) - taken[k]);
    });
    spMen = SPECIAL_UNITS.reduce((s, k) => s + men[k], 0);
    men.inf = Math.max(0, count - spMen);
    city.troops = troops - count;
    return men;
}

// 都市に兵（兵種つき）を加える
function addUnitsToCity(city, men) {
    const cfg = getUnitsCfg();
    const total = menTotal(men);
    if (total <= 0) return;
    city.troops = (city.troops || 0) + total;
    SPECIAL_UNITS.forEach(k => { city[k] = (city[k] || 0) + Math.floor((men[k] || 0) / cfg[k].cost); });
}

// ==========================================
// 軍事都市のパネルに出す「兵種の割り振り」
// ==========================================
const UNIT_UI = {
    elite: { icon: '🎖', name: '精鋭歩兵' },
    rifle: { icon: '🔫', name: '自動小銃歩兵' },
    scout: { icon: '🔭', name: '斥候' },
    tank:  { icon: '🚜', name: '戦車' }
};

function unitUnlocked(key, tag) { return typeof hasTech === 'function' && hasTech(tag, UNIT_TECH[key]); }

function unitLabel(key, tag) {
    if (key === 'rifle') {
        const d = getUnitDef('rifle', tag);
        if (d && d.name) return `自動小銃歩兵（${d.name}）`;
    }
    return UNIT_UI[key].name;
}

function buildUnitAllocHTML(city) {
    const cfg = getUnitsCfg();
    const u = getCityUnits(city);
    const rows = SPECIAL_UNITS.map(k => {
        const ui = UNIT_UI[k];
        if (!unitUnlocked(k, playerCountry)) {
            return `<div style="font-size:11px; color:#ff9800; margin-top:5px;">🔒 ${ui.icon} ${ui.name}: 技術「${ui.name}」を研究すると割り振れます（上の 🔬 技術）</div>`;
        }
        const d = getUnitDef(k, playerCountry);
        const otherMen = SPECIAL_UNITS.reduce((s, x) => s + (x === k ? 0 : u[x] * cfg[x].cost), 0);
        const max = Math.max(0, Math.floor(((city.troops || 0) - otherMen) / d.cost));
        return `<div style="font-size:12px; color:#ddd; margin-top:6px;">${ui.icon} ${unitLabel(k, playerCountry)}: <b id="unitCount_${k}" style="color:#ffd54f;">${u[k].toLocaleString()}</b> 部隊
                <span style="color:#888;">（兵力${d.cost}名分 / 攻撃${d.attack}・体力${d.hp}）</span></div>
            <input type="range" id="allocSlider_${k}" min="0" max="${max}" step="1" value="${u[k]}" style="width:100%;"
                oninput="setCityUnit('${k}', this.value)">`;
    }).join('');
    return `
        <div id="unitAllocInner" style="padding:8px; background:#1d2a1d; border:1px solid #3d6b3d; border-radius:4px; margin-bottom:12px;">
            <div style="font-size:12px; color:#9f9; font-weight:bold; margin-bottom:6px;">🪖 兵種の割り振り（駐屯 ${Math.floor(city.troops || 0).toLocaleString()} 名）</div>
            <div style="font-size:12px; color:#ddd;">歩兵: <b id="unitInfantryCount" style="color:#00ffcc;">${u.infantry.toLocaleString()}</b> 名</div>
            ${rows}
        </div>`;
}

// 兵種 key の部隊数を決める（他の兵種に割り振った分を引いた残りが上限）
function setCityUnit(key, v) {
    const layer = infoPanelLayer;
    if (!layer || !layer.cityRef || SPECIAL_UNITS.indexOf(key) < 0) return;
    const city = layer.cityRef;
    if (city.owner !== playerCountry || !unitUnlocked(key, playerCountry)) return;
    const cfg = getUnitsCfg();
    const u = getCityUnits(city);
    const otherMen = SPECIAL_UNITS.reduce((s, x) => s + (x === key ? 0 : u[x] * cfg[x].cost), 0);
    const want = Math.max(0, Math.min(parseInt(v) || 0, Math.floor(((city.troops || 0) - otherMen) / cfg[key].cost)));
    if (key === 'tank') {
        const got = setCityTanks(playerCountry, city, want);   // 戦車は軍需品を使う
        if (got < want) showBattleToast(`🪖 が足りません（戦車1部隊に 🪖×${GAME_CONFIG.production.tankMilitaryCost}）。工業都市の生産ラインを 🪖 にしてください`);
    } else {
        city[key] = want;
    }
    const n = getCityUnits(city);
    const a = document.getElementById('unitInfantryCount'); if (a) a.innerText = n.infantry.toLocaleString();
    const b = document.getElementById('unitCount_' + key); if (b) b.innerText = n[key].toLocaleString();
}
function setCityElite(v) { setCityUnit('elite', v); }   // 以前の名前（互換）

// 兵力が増減するので、割り振りパネルを1秒ごとに更新（スライダーを動かしている間は触らない）
setInterval(() => {
    const box = document.getElementById('unitAllocBox');
    if (!box || !infoPanelLayer || !infoPanelLayer.cityRef) return;
    if (document.activeElement && String(document.activeElement.id).indexOf('allocSlider_') === 0) return;
    box.innerHTML = buildUnitAllocHTML(infoPanelLayer.cityRef);
}, 1000);
