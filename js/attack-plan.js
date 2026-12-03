// attack-plan.js - 複数の攻撃先（行政区画）の選択と、攻撃元から伸びる矢印（HOI4風の作戦矢印）
// （game.js を分割したファイル。読み込み順は index.html を参照）

// 攻撃先は複数選べる。attackTargetLayer は「先頭の攻撃先」として従来どおり残す。
let attackTargets = [];                 // 攻撃先の区画（layer）の配列
let attackTargetWeights = new Map();    // 区画 -> 兵力の配分比（1以上の整数・初期値は均等）
const MAX_ATTACK_TARGETS = 8;

function setAttackTargets(layers) {
    attackTargets = layers.filter(Boolean);
    attackTargetWeights = new Map();
    attackTargetLayer = attackTargets[0] || null;
}

function getTargetDisplayName(layer) {
    const p = layer.feature.properties;
    return layer.cityRef ? layer.cityRef.name : (p.name || p.NAME || p.nam || p.name_latin || '行政区画');
}

// 攻撃先をクリックで追加・解除する（攻撃先ロック後の画面で、敵の区画をクリックしたとき）
function toggleAttackTarget(layer) {
    const owner = layer.feature.properties.owner;
    if (!owner || owner === playerCountry) return;
    const idx = attackTargets.indexOf(layer);
    if (idx !== -1) {
        if (attackTargets.length === 1) {
            showBattleToast('攻撃先は最低1つ必要です。');
            return;
        }
        attackTargets.splice(idx, 1);
        attackTargetWeights.delete(layer);
    } else {
        if (attackTargets.length >= MAX_ATTACK_TARGETS) {
            showBattleToast(`攻撃先は最大${MAX_ATTACK_TARGETS}区画までです。`);
            return;
        }
        attackTargets.push(layer);
    }
    attackTargetLayer = attackTargets[0];
    refreshSelectableHighlight();
    if (attackSourceCities.length > 0) {
        showDispatchUI();   // 矢印もここで描き直される
    } else {
        drawPlanArrows();
    }
}

// 配分比 → 各攻撃先の割合（合計1）
function getTargetShares() {
    const ws = attackTargets.map(l => Math.max(0, attackTargetWeights.has(l) ? attackTargetWeights.get(l) : 1));
    let sum = ws.reduce((a, b) => a + b, 0);
    if (sum <= 0) return ws.map(() => 1 / ws.length);
    return ws.map(w => w / sum);
}

// 派遣画面に出す「攻撃先リスト」（2区画以上なら兵力の配分スライダー付き）
function buildTargetListHTML() {
    if (attackTargets.length === 0) return '';
    const multi = attackTargets.length > 1;
    const shares = getTargetShares();
    const rows = attackTargets.map((l, i) => {
        const w = attackTargetWeights.has(l) ? attackTargetWeights.get(l) : 1;
        const ownerName = (countriesData[l.feature.properties.owner] || {}).name || l.feature.properties.owner;
        return `
            <div style="padding:4px 0; border-bottom:1px solid #3a2a2a;">
                <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px;">
                    <span style="color:#ff8a8a;">🎯 ${getTargetDisplayName(l)} <span style="color:#999;">(${ownerName})</span></span>
                    ${multi ? `<button onclick="removeAttackTarget(${i})" style="background:#444; color:#ccc; border:none; border-radius:3px; font-size:11px; padding:2px 6px; cursor:pointer;">解除</button>` : ''}
                </div>
                ${multi ? `
                <div style="display:flex; align-items:center; gap:6px; margin-top:3px;">
                    <input type="range" id="targetWeight-${i}" min="0" max="10" step="1" value="${w}" style="flex:1;"
                        oninput="setTargetWeight(${i}, this.value)">
                    <span id="targetShare-${i}" style="color:#00ffcc; font-size:11px; min-width:38px; text-align:right;">${Math.round(shares[i] * 100)}%</span>
                </div>` : ''}
            </div>`;
    }).join('');
    return `
        <div style="margin-bottom:10px; padding:8px; background:#2a1a1a; border:1px solid #d9534f; border-radius:4px;">
            <div style="color:#ff9800; font-size:13px; font-weight:bold; margin-bottom:4px;">🎯 攻撃先 ${attackTargets.length}区画</div>
            ${rows}
            <div style="color:#888; font-size:11px; margin-top:6px;">地図上の<b>別の敵区画をクリック</b>で攻撃先を追加、攻撃先をクリックで解除できます。${multi ? '<br>スライダーで、攻撃先ごとの兵力の配分を決めます。' : ''}</div>
        </div>`;
}

function removeAttackTarget(i) {
    const l = attackTargets[i];
    if (l) toggleAttackTarget(l);
}

function setTargetWeight(i, v) {
    const l = attackTargets[i];
    if (!l) return;
    attackTargetWeights.set(l, parseInt(v) || 0);
    const shares = getTargetShares();
    shares.forEach((s, k) => {
        const el = document.getElementById(`targetShare-${k}`);
        if (el) el.innerText = Math.round(s * 100) + '%';
    });
}

// ==========================================
// 作戦矢印（攻撃元の都市 → 攻撃先の区画）
//   ・攻撃先を選んだあと：選んだ全部の出撃元から全部の攻撃先へ矢印
//   ・攻撃先を選ぶ前（出撃都市を先に選んだあと）：出撃元からマウスカーソルへ矢印
// ==========================================
let planArrows = [];   // { line, head }
let planCursorLatLng = null;

function getPlanArrowColor() {
    const c = countriesData[playerCountry];
    return (c && c.color) || '#ffcc00';
}

function planArrowHeadIcon(deg, color) {
    const svg = `<svg width="24" height="24" viewBox="-12 -12 24 24" style="transform:rotate(${deg}deg); overflow:visible;">
        <path d="M0,-10 L8,8 L0,3 L-8,8 Z" fill="${color}" stroke="#ffffff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
    return L.divIcon({ className: 'plan-arrow-head', html: svg, iconSize: [24, 24], iconAnchor: [12, 12] });
}

// 画面上での向き（北=0度・時計回り）。地図の投影をそのまま使うので、緯度が高くてもずれない
function screenBearingDeg(from, to) {
    if (typeof map.latLngToContainerPoint === 'function') {
        const a = map.latLngToContainerPoint(from);
        const b = map.latLngToContainerPoint(to);
        return Math.atan2(b.x - a.x, -(b.y - a.y)) * 180 / Math.PI;
    }
    return getBearingDeg(from, to);
}

function setPlanArrow(i, from, to, color) {
    let a = planArrows[i];
    if (!a) {
        a = {
            line: L.polyline([from, to], { color: color, weight: 4, opacity: 0.9, dashArray: '10, 6', interactive: false }).addTo(map),
            head: L.marker(to, { icon: planArrowHeadIcon(0, color), interactive: false, keyboard: false }).addTo(map)
        };
        planArrows[i] = a;
    }
    a.line.setLatLngs([from, to]);
    a.head.setLatLng(to);
    a.head.setIcon(planArrowHeadIcon(screenBearingDeg(from, to), color));
}

function trimPlanArrows(n) {
    while (planArrows.length > n) {
        const a = planArrows.pop();
        if (a) { map.removeLayer(a.line); map.removeLayer(a.head); }
    }
}

function clearPlanArrows() {
    trimPlanArrows(0);
    planCursorLatLng = null;
}

function drawPlanArrows() {
    const color = getPlanArrowColor();
    let n = 0;
    if (attackTargets.length > 0 && attackSourceCities.length > 0) {
        attackSourceCities.forEach(entry => {
            const from = L.latLng(entry.city.lat, entry.city.lng);
            attackTargets.forEach(t => {
                setPlanArrow(n++, from, t.getBounds().getCenter(), color);
            });
        });
    } else if (isChoosingTarget && planCursorLatLng && attackSourceCities.length > 0) {
        attackSourceCities.forEach(entry => {
            setPlanArrow(n++, L.latLng(entry.city.lat, entry.city.lng), planCursorLatLng, color);
        });
    }
    trimPlanArrows(n);
}

// 出撃都市を先に選んだあと、カーソルに向かって矢印を伸ばす
let _planMoveQueued = false;
map.on('mousemove', function (e) {
    if (!isChoosingTarget || attackSourceCities.length === 0) return;
    planCursorLatLng = e.latlng;
    if (_planMoveQueued) return;
    _planMoveQueued = true;
    requestAnimationFrame(() => { _planMoveQueued = false; if (isChoosingTarget) drawPlanArrows(); });
});

// ==========================================
// 複数の攻撃先への進軍開始
//   ・陸路で行ける攻撃先は、それぞれ従来どおり経路上の区画を制圧しながら進軍する
//   ・陸路で行けない攻撃先（海の向こう）が2つ以上あるときは、飛び地を作らないよう、
//     出撃元にいちばん近い1か所にだけ上陸し、そこ（橋頭堡）から残りへ陸路で進軍する
// ==========================================
function launchMultiTargetAttack(targets, totalsByTarget, attackerTag, originPoint, originLayers, straight, mixByTarget) {
    const items = targets.map((layer, i) => ({ layer: layer, troops: totalsByTarget[i] || 0, mix: (mixByTarget || [])[i] || null })).filter(it => it.troops > 0);
    const land = [], sea = [];
    // 攻撃した相手とは戦争状態にする（宣戦布告のボタンができるまでのつなぎ）
    items.forEach(it => {
        const o = it.layer.feature.properties.owner;
        if (o && o !== attackerTag && !isAtWar(attackerTag, o)) declareWar(attackerTag, o);
        if (o && o !== attackerTag && attackerTag === playerCountry) thawRelatedWars(o);   // 凍結戦線に手を出したら動き出す
    });
    items.forEach(it => {
        if (it.layer.feature.properties.owner === attackerTag) return;   // すでに自国領
        (findAdvanceRoute(attackerTag, it.layer, originLayers, straight) === null ? sea : land).push(it);
    });

    console.log(`[attack] 攻撃先 ${items.length} 区画: 陸路 ${land.length} / 海路 ${sea.length}`);
    land.forEach(it => resolveOverlandAdvance(it.layer, it.troops, attackerTag, originPoint, originLayers, straight, it.mix));

    if (sea.length === 0) return;
    if (sea.length === 1) {
        resolveAmphibiousLanding(sea[0].layer, sea[0].troops, attackerTag, originPoint);
        return;
    }

    // 上陸地点 = 出撃元にいちばん近い「海岸の」攻撃先。海岸の攻撃先が無ければ、敵国の海岸（出撃元に最も近い所）。
    // 全部隊でまとまって上陸する
    const dist = it => {
        const c = it.layer.getBounds().getCenter();
        return Math.hypot(c.lat - originPoint.lat, c.lng - originPoint.lng);
    };
    sea.sort((a, b) => dist(a) - dist(b));
    const coastalTarget = sea.find(it => isCoastalLayer(it.layer));
    let beachLayer = coastalTarget ? coastalTarget.layer : pickBeachLayer(sea[0].layer.feature.properties.owner, originPoint);
    if (!beachLayer) {
        if (attackerTag === playerCountry) alert('【上陸不可】上陸できる海岸が見つかりませんでした。');
        return;
    }
    const beachItem = sea.find(it => it.layer === beachLayer) || null;   // 橋頭堡が攻撃先そのものか
    const others = sea.filter(it => it !== beachItem);
    const landingTotal = sea.reduce((s, it) => s + it.troops, 0);
    const keep = 1 - GAME_CONFIG.combat.landingGarrisonRatio;   // 上陸後に陸路で進める兵力の割合

    resolveAmphibiousLanding(beachLayer, landingTotal, attackerTag, originPoint, (landed) => {
        const beachCenter = landed.getBounds().getCenter();
        others.forEach((it, i) => {
            // 橋頭堡が攻撃先だった場合、その分の兵力は最初の攻撃先への増援に回す
            const troops = Math.floor(it.troops * keep) + (i === 0 && beachItem ? Math.floor(beachItem.troops * keep) : 0);
            if (troops <= 0) return;
            resolveOverlandAdvance(it.layer, troops, attackerTag, beachCenter, [landed], false, it.mix);
        });
    });
}
