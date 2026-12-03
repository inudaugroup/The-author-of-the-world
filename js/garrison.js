// garrison.js - 駐屯（都市のない区画に置いた軍）と、放浪混乱
// （読み込み順は index.html を参照。diplomacy.js の後）
//
//   ・軍は、都市がなくても、自国（または基地権のある同盟国）の区画に「駐屯」できる。
//   ・猶予時間（garrison.graceSec）を過ぎると「放浪混乱」: 軍が市民を襲い、その区画の工業・民需の生産が落ちる。
//   ・さらに放置（starveAfterSec）すると餓死: starveIntervalSec ごとに starveLoss 名ずつ減っていく。
//   ・同盟国の軍事都市がある区画に置いた同盟国軍は、自国の軍と同じ扱い（放浪混乱なし）。
//   ・駐屯軍も、その区画が攻められたら守備兵として戦う。
//   駐屯軍 g は { owner, troops, elite, age, starveClock }。troops/elite を持つので、都市と同じ関数で数えられる。

const garrisonLayers = new Set();
let chaosCities = new Set();   // 放浪混乱中の区画にある都市（生産量が落ちる）

function garrisonCfg() { return GAME_CONFIG.garrison; }

function garrisonCenter(layer) {
    const c = layer.getBounds().getCenter();
    return { lat: c.lat, lng: c.lng };
}

// 駐屯させる。置けたら true（敵領土や、基地権のない他国の領土には置けない）
function placeGarrison(layer, owner, men) {
    const total = menTotal(men);
    if (!layer || total <= 0) return false;
    const host = layer.feature.properties.owner;
    if (!hasBasing(host, owner)) return false;
    layer.garrisons = layer.garrisons || {};
    const g = layer.garrisons[owner] || (layer.garrisons[owner] = { owner: owner, troops: 0, elite: 0, age: 0, starveClock: 0, warned: 0 });
    addUnitsToCity(g, men);
    garrisonLayers.add(layer);
    refreshGarrisonMarker(layer);
    return true;
}

// 区画の持ち主が変わったとき、新しい持ち主と無関係の駐屯軍は壊滅する
function purgeGarrisonsOnCapture(layer, newOwner) {
    if (!layer.garrisons) return;
    Object.keys(layer.garrisons).forEach(o => {
        if (o !== newOwner && !hasBasing(newOwner, o)) delete layer.garrisons[o];
    });
    refreshGarrisonMarker(layer);
}

// 放浪混乱を起こさない駐屯か（自国の軍事都市、または基地権のある同盟国の軍事都市の区画）
function isGarrisonSafe(layer, g) {
    // 防衛同盟・攻守同盟の国の領土なら、どこに置いても放浪混乱にならない
    const host = layer.feature.properties.owner;
    if (host && host !== g.owner && hasBasing(host, g.owner)) return true;
    const c = layer.cityRef;
    return !!c && cityHasType(c, 'military') && (c.owner === g.owner || hasBasing(c.owner, g.owner));
}

function garrisonPhase(layer, g) {
    if (isGarrisonSafe(layer, g)) return 'safe';
    const cfg = garrisonCfg();
    if (g.age < cfg.graceSec) return 'grace';
    if (g.age < cfg.graceSec + cfg.starveAfterSec) return 'chaos';
    return 'starve';
}

function cityProductivity(city) {
    return chaosCities.has(city) ? garrisonCfg().chaosProductionMult : 1;
}

// ---- 防衛: 駐屯軍も守備兵として数える ----
function districtDefense(layer) {
    const lo = layer.feature.properties.owner;
    const parts = [];
    const city = layer.cityRef;
    if (city && (city.troops || 0) > 0) parts.push({ obj: city, owner: city.owner || lo });
    Object.values(layer.garrisons || {}).forEach(g => {
        if (g.troops > 0 && hasBasing(lo, g.owner)) parts.push({ obj: g, owner: g.owner });
    });
    let total = 0, atk = 0, hp = 0;
    parts.forEach(p => {
        const t = p.obj.troops, s = getMixStats(cityMix(p.obj), p.owner);
        total += t; atk += s.atk * t; hp += s.hp * t;
    });
    return { total: total, atk: total ? atk / total : 1, hp: total ? hp / total : 1, parts: parts };
}

// 守備側の損害を割り振る（駐屯軍が先、都市の兵が後）
function applyDefenseLoss(layer, loss) {
    const d = districtDefense(layer);
    const order = d.parts.slice().sort((a, b) => (a.obj === layer.cityRef ? 1 : 0) - (b.obj === layer.cityRef ? 1 : 0));
    let rest = loss;
    order.forEach(p => {
        if (rest <= 0) return;
        const take = Math.min(rest, p.obj.troops);
        setCityTroops(p.obj, p.obj.troops - take);
        rest -= take;
    });
}

// ---- 兵を戻す ----
function returnGarrisonHome(layer, owner) {
    const g = layer.garrisons && layer.garrisons[owner];
    if (!g || g.troops <= 0) return 0;
    const here = garrisonCenter(layer);
    const home = citys.filter(c => c.owner === owner && isDispatchCity(c))
        .sort((a, b) => Math.hypot(a.lat - here.lat, a.lng - here.lng) - Math.hypot(b.lat - here.lat, b.lng - here.lng))[0];
    if (!home) return 0;
    const men = takeUnitsFromCity(g, g.troops);
    const total = menTotal(men);
    delete layer.garrisons[owner];
    refreshGarrisonMarker(layer);
    const ms = Math.min(20000, 3000 + Math.hypot(home.lat - here.lat, home.lng - here.lng) * 4000);
    GameClock.after(ms, () => { if (home.owner === owner) addUnitsToCity(home, men); });
    return total;
}

function returnGarrisonHomeUI() {
    const layer = infoPanelLayer;
    if (!layer) return;
    const n = returnGarrisonHome(layer, playerCountry);
    showBattleToast(n > 0 ? `🏠 駐屯軍 ${n} 名が最寄りの軍事都市へ帰還します` : '帰還できる軍事都市がありません');
}

// ---- 区画の情報ボックスに出す駐屯の表示 ----
function garrisonStatusText(layer, g) {
    const cfg = garrisonCfg(), ph = garrisonPhase(layer, g);
    if (ph === 'safe') return '<span style="color:#7CFC00;">🛡 軍事都市に駐屯（放浪混乱なし）</span>';
    if (ph === 'grace') {
        const left = Math.max(0, Math.ceil(cfg.graceSec - g.age));
        return `<span style="color:#90caf9;">⏳ 猶予 あと ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</span>`;
    }
    if (ph === 'chaos') return '<span style="color:#ff9800;">💢 放浪混乱中（この区画の生産量が低下）</span>';
    return '<span style="color:#ff5252;">💀 餓死中（兵が減っています）</span>';
}

function buildGarrisonInfoHTML(layer) {
    const list = Object.values(layer.garrisons || {}).filter(g => g.troops > 0);
    if (!list.length) return '';
    return list.map(g => `
        <div style="margin-top:8px; padding:6px; background:#222a33; border-left:3px solid #4a90d9; border-radius:3px; font-size:12px; color:#ddd;">
            🪖 ${countryName(g.owner)} 軍 駐屯: <b style="color:#00ffcc;">${Math.floor(g.troops).toLocaleString()}</b> 名<br>
            ${garrisonStatusText(layer, g)}
            ${g.owner === playerCountry ? `<button onclick="returnGarrisonHomeUI()" style="display:block; width:100%; margin-top:6px; padding:5px; background:#37474f; color:#fff; border:none; border-radius:3px; cursor:pointer;">🏠 最寄りの軍事都市へ帰還</button>` : ''}
        </div>`).join('');
}

// ---- 地図上の表示 ----
function garrisonMarkerHTML(layer) {
    const list = Object.values(layer.garrisons || {}).filter(g => g.troops > 0);
    if (!list.length) return null;
    const rows = list.map(g => {
        const ph = garrisonPhase(layer, g);
        const col = { safe: '#2e7d32', grace: '#1565c0', chaos: '#ef6c00', starve: '#c62828' }[ph];
        const icon = { safe: '🛡', grace: '⏳', chaos: '💢', starve: '💀' }[ph];
        const flag = (countriesData[g.owner] && countriesData[g.owner].color) || '#888';
        return `<div style="background:${col}; color:#fff; border:2px solid ${flag}; border-radius:10px; padding:0 6px; font-size:11px; white-space:nowrap; margin-top:1px;">${icon} 🪖${Math.floor(g.troops).toLocaleString()}</div>`;
    }).join('');
    return `<div style="transform:translate(-50%,-50%);">${rows}</div>`;
}

function refreshGarrisonMarker(layer) {
    const html = garrisonMarkerHTML(layer);
    if (!html) {
        if (layer.garrisonMarker) { map.removeLayer(layer.garrisonMarker); layer.garrisonMarker = null; layer._garrisonHtml = null; }
        garrisonLayers.delete(layer);
        return;
    }
    if (layer._garrisonHtml === html) return;
    layer._garrisonHtml = html;
    const icon = L.divIcon({ className: 'garrison-marker', html: html, iconSize: [0, 0] });
    if (!layer.garrisonMarker) {
        const c = garrisonCenter(layer);
        layer.garrisonMarker = L.marker([c.lat + 0.0, c.lng + 0.0], { icon: icon, interactive: false, keyboard: false, zIndexOffset: 700 }).addTo(map);
    } else {
        layer.garrisonMarker.setIcon(icon);
    }
}

// 全ての駐屯軍を消す（ゲームのリセット用）
function resetGarrisons() {
    garrisonLayers.forEach(l => {
        l.garrisons = null;
        if (l.garrisonMarker) { map.removeLayer(l.garrisonMarker); l.garrisonMarker = null; }
        l._garrisonHtml = null;
    });
    garrisonLayers.clear();
    chaosCities = new Set();
}

// ---- 毎秒: 経過時間・放浪混乱・餓死 ----
GameClock.every(1000, () => {
    if (garrisonLayers.size === 0) { if (chaosCities.size) chaosCities = new Set(); return; }
    const cfg = garrisonCfg();
    const nextChaos = new Set();
    [...garrisonLayers].forEach(layer => {
        Object.keys(layer.garrisons || {}).forEach(o => {
            const g = layer.garrisons[o];
            if (g.troops <= 0) { delete layer.garrisons[o]; return; }
            if (isGarrisonSafe(layer, g)) { g.age = 0; g.starveClock = 0; g.warned = 0; return; }
            g.age += 1;
            const ph = garrisonPhase(layer, g);
            const mine = (g.owner === playerCountry);
            const name = layer.feature.properties.name || '区画';
            if (ph === 'chaos' || ph === 'starve') { if (layer.cityRef) nextChaos.add(layer.cityRef); }
            if (ph === 'chaos' && g.warned < 1) { g.warned = 1; if (mine) showBattleToast(`💢 ${name} の駐屯軍が放浪混乱を起こしました！生産量が低下します。都市へ帰還させてください`); else console.log(`[garrison] ${g.owner} の駐屯軍が ${name} で放浪混乱`); }
            if (ph === 'starve') {
                if (g.warned < 2) { g.warned = 2; if (mine) showBattleToast(`💀 ${name} の駐屯軍が餓死しはじめました！`); }
                g.starveClock += 1;
                if (g.starveClock >= cfg.starveIntervalSec) {
                    g.starveClock = 0;
                    setCityTroops(g, g.troops - cfg.starveLoss);
                }
            }
        });
        if (!Object.values(layer.garrisons || {}).some(g => g.troops > 0)) layer.garrisons = {};
        refreshGarrisonMarker(layer);
    });
    chaosCities = nextChaos;
});
