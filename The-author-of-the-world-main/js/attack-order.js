// attack-order.js - 攻撃命令（出撃UI・確定）
// （game.js を分割したファイル。読み込み順は index.html を参照）

// ==========================================
// 侵攻時の表示: 「選べる行政区画」だけを明るくし、それ以外は暗くする
//   ・攻撃先をロックしたあと: 出撃できる自国の区画 = 明るい白枠 / 選択済み = 黄色の太枠 / 攻撃先 = 赤枠 / ほか = 暗く
//   ・出撃都市を先に選んだあと: 出撃できる自国の区画 + 攻撃できる敵の区画 = 明るく / 自国のそれ以外 = 暗く
// ==========================================
function isSelectableSourceLayer(layer) {
    if (!layer || !layer.feature) return false;
    const city = layer.cityRef;
    return layer.feature.properties.owner === playerCountry &&
        !!city && isDispatchCity(city) && (city.troops || 0) > 0;
}

function refreshSelectableHighlight() {
    if (!isAttackSelecting && !isChoosingTarget) return;

    const selectedCities = new Set(attackSourceCities.map(entry => entry.city));
    const layers = allWorldLayers && allWorldLayers.length ? allWorldLayers : [];

    layers.forEach(layer => {
        if (!layer.feature || typeof layer.setStyle !== 'function') return;
        const owner = layer.feature.properties.owner;
        const isMine = owner === playerCountry;
        let style;

        if (isMine && isSelectableSourceLayer(layer)) {
            style = selectedCities.has(layer.cityRef)
                ? { fillOpacity: 0.9, weight: 3.5, color: '#ffcc00' }   // 選択済みの出撃元
                : { fillOpacity: 0.85, weight: 2, color: '#ffffff' };   // 選べる出撃元
        } else if (isAttackSelecting) {
            // 攻撃先をロックしたあと: 攻撃先だけ明るく、あとは暗く
            // 攻撃先（複数可）は赤枠、ほかの攻撃先候補（敵の区画）は少し明るく、それ以外は暗く
            if (attackTargets.includes(layer)) style = { fillOpacity: 0.85, weight: 3.5, color: '#ff3b3b' };
            else if (!isMine && owner) style = { fillOpacity: 0.4, weight: 1, color: '#d98080' };
            else style = { fillOpacity: 0.08, weight: 0.5, color: 'gray' };
        } else if (!isMine) {
            // 出撃都市を先に選んだあと: 敵の区画は攻撃先として選べる
            style = { fillOpacity: 0.7, weight: 1, color: 'gray' };
        } else {
            style = { fillOpacity: 0.08, weight: 0.5, color: 'gray' };
        }
        layer.setStyle(style);
    });
}

// 以前の呼び出し元（攻撃先ロック時）もそのまま新しい表示になる
function highlightWarringCountries() {
    refreshSelectableHighlight();
}

function resetMapHighlight() {
    map.eachLayer(layer => {
        if (layer.feature && layer.feature.properties) {
            const owner = layer.feature.properties.owner;
            const country = countriesData[owner];
            const baseColor = country ? country.color : "gray";
            layer.setStyle({ fillColor: baseColor, fillOpacity: 0.5, weight: 1, color: 'gray', dashArray: null });
        }
    });
}

function handleMilitaryBaseSelectionForAttack(selectedMilitaryLayer) {
    // ★ Phase4対応: 直前にドラッグ範囲選択が行われた場合、同じマウス操作による
    //   誤クリックとしてこの処理をスキップする
    if (suppressNextCityClick) return;

    const props = selectedMilitaryLayer.feature.properties;

    // ★ 敵の区画をクリックした場合は、攻撃先の追加・解除
    if (props.owner && props.owner !== playerCountry) {
        toggleAttackTarget(selectedMilitaryLayer);
        return;
    }

    // ★ FIX(バグ2・3・5対応): 座標近接によるフォールバック検索を廃止。
    //   都市同士が近接していると別の都市（兵力0など）を誤って掴み、
    //   「兵力があるはずなのに出撃できる兵力がない」と表示される原因になっていた。
    const city = selectedMilitaryLayer.cityRef;

    // ★ FIX(バグ6対応): 「軍事都市」だけでなく初期設置都市(isInitialCity)からも出撃可能にする
    if (props.owner !== playerCountry || !city || !isDispatchCity(city)) {
        alert("攻撃に使用する『自国の軍事都市（または初期設置都市）』を選択してください！");
        return;
    }

    if ((city.troops || 0) <= 0) {
        alert("この都市には出撃できる兵力がいません！");
        return;
    }

    // ★ FIX(要望③): 複数の軍事都市を選択できるようにする。
    //   すでに選択済みの都市を再クリックした場合は選択解除（トグル）する。
    const existingIndex = attackSourceCities.findIndex(entry => entry.city === city);
    if (existingIndex !== -1) {
        attackSourceCities.splice(existingIndex, 1);
    } else {
        attackSourceCities.push({ city: city, layer: selectedMilitaryLayer });
    }
    refreshSelectableHighlight(); // ★ 選択済みの区画を黄色の太枠で示す

    if (attackSourceCities.length === 0) {
        // 全部解除された場合は案内メッセージへ戻す
        const actionArea = document.getElementById("panelActionArea");
        if (actionArea) {
            actionArea.innerHTML = `
                <div style="padding:10px; background:#222; border-left:4px solid #ffcc00; margin-top:10px;">
                    <p style="color:#ffcc00; font-size:13px; font-weight:bold; margin:0 0 5px 0;">🎯 攻撃対象をロックしました</p>
                    <p style="color:#ccc; font-size:12px; margin:0 0 10px 0;">マップ上から出撃させる<b>「自国の軍事都市」</b>をクリックしてください。<br>複数の都市をクリックすると合同で出撃できます。</p>
                    <button onclick="cancelAttackSelection()" style="width:100%; padding:6px; background:#555; color:white; border:none; border-radius:3px; cursor:pointer;">キャンセル</button>
                </div>
            `;
        }
        return;
    }

    showDispatchUI();
}

function showDispatchUI() {
    const actionArea = document.getElementById("panelActionArea");
    if (!actionArea) return;

    // ★ 攻撃先の情報（都市の内訳・HP・駐屯兵力・人口）を派遣画面の上に出して、敵の戦力を見ながら出撃数を決められるようにする
    infoPanelLayer = attackTargetLayer || null;
    const targetInfoHTML = attackTargetLayer
        ? `<div id="districtInfoBox" style="margin-bottom:10px; padding:8px; background:#2a1a1a; border:1px solid #d9534f; border-radius:4px;">${buildDistrictInfoInner(attackTargetLayer)}</div>`
        : "";
    const targetListHTML = buildTargetListHTML();

    // ★ FIX(要望③): 選択済みの全軍事都市を一覧表示し、それぞれに出撃数スライダーを用意する
    const rowsHTML = attackSourceCities.map((entry, idx) => {
        const c = entry.city;
        const currentTroops = c.troops || 0;
        const defaultVal = Math.min(1000, currentTroops);
        const minVal = Math.min(100, currentTroops);
        return `
            <div style="margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid #333;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="color:#fff; font-size:12px; font-weight:bold;">⚔️ ${c.name}</span>
                    <span>
                        <button onclick="setAllTroops(${idx})" style="background:#0a6; color:#fff; border:none; border-radius:3px; font-size:11px; font-weight:bold; padding:2px 8px; cursor:pointer; margin-right:4px;">ALL</button>
                        <button onclick="removeAttackSourceCity(${idx})" style="background:#444; color:#ccc; border:none; border-radius:3px; font-size:11px; padding:2px 6px; cursor:pointer;">解除</button>
                    </span>
                </div>
                <input type="range" id="troopSlider-${idx}" min="${minVal}" max="${currentTroops}" step="1" value="${defaultVal}"
                    style="width:100%;" oninput="document.getElementById('troopCountDisplay-${idx}').innerText = this.value; updateAttackTotal();">
                <div style="display:flex; justify-content:space-between; color:#aaa; font-size:11px; margin-top:3px;">
                    <span>出撃数: <b id="troopCountDisplay-${idx}" style="color:#00ffcc;">${defaultVal}</b> 人</span>
                    <span>最大: ${currentTroops} 人</span>
                </div>
            </div>
        `;
    }).join("");

    actionArea.innerHTML = `
        ${targetInfoHTML}
        ${targetListHTML}
        <div style="margin-top:10px; padding:10px; background:#1a1a1a; border-radius:5px; border:1px solid #444;">
            <label style="color:#fff; font-size:13px; font-weight:bold; display:block; margin-bottom:8px;">
                ⚔️ 出撃部隊の設定（${attackSourceCities.length}都市選択中）
            </label>
            <p style="color:#888; font-size:11px; margin:0 0 8px 0;">マップ上の別の自国軍事都市をクリックすると追加、選択済みの都市をクリックすると解除できます。</p>

            ${rowsHTML}

            <div style="display:flex; justify-content:space-between; color:#fff; font-size:13px; font-weight:bold; margin:10px 0;">
                <span>合計出撃兵力</span>
                <span><button onclick="setAllTroops()" style="background:#0a6; color:#fff; border:none; border-radius:3px; font-size:11px; font-weight:bold; padding:2px 8px; cursor:pointer; margin-right:8px;">全都市 ALL</button><span id="attackTotalDisplay" style="color:#00ffcc;">0</span></span>
            </div>

            <div id="straightModeIndicator" onclick="setStraightAdvanceMode(!straightAdvanceMode)"
                style="margin-top:8px; padding:6px 8px; background:#222; border:1px solid #555; border-radius:4px; color:#ddd; font-size:11px; cursor:pointer;">
                ${getStraightModeHTML()}
            </div>

            <button onclick="confirmAttack()" style="width:100%; padding:10px; background:#e60000; color:white; font-size:14px; font-weight:bold; border:none; border-radius:5px; cursor:pointer; margin-top:5px;">
                🔴 侵攻命令を発令
            </button>
        </div>
    `;

    document.getElementById("sideInfoPanel").classList.add("open");
    updateAttackTotal();
    drawPlanArrows();   // 出撃元 → 攻撃先 の矢印
}

// 出撃数を最大（その都市の全兵力）にする。idx を省略すると、選択中の全都市を最大にする
function setAllTroops(idx) {
    attackSourceCities.forEach((entry, i) => {
        if (idx !== undefined && i !== idx) return;
        const slider = document.getElementById(`troopSlider-${i}`);
        if (!slider) return;
        slider.value = slider.max;
        const disp = document.getElementById(`troopCountDisplay-${i}`);
        if (disp) disp.innerText = slider.value;
    });
    updateAttackTotal();
}

// 選択済み軍事都市の合計出撃兵力を再計算して表示
function updateAttackTotal() {
    let total = 0;
    attackSourceCities.forEach((entry, idx) => {
        const slider = document.getElementById(`troopSlider-${idx}`);
        if (slider) total += parseInt(slider.value) || 0;
    });
    const totalEl = document.getElementById("attackTotalDisplay");
    if (totalEl) totalEl.innerText = total;
}

// 選択済みリストから特定の都市を解除する
function removeAttackSourceCity(idx) {
    attackSourceCities.splice(idx, 1);
    if (attackSourceCities.length === 0) {
        cancelAttackSelection();
        // 対象ロックだけは維持したいので再度攻撃選択状態に戻す
        if (attackTargetLayer) startAttackSelectionKeepTarget();
        return;
    }
    showDispatchUI();
}

// 対象は維持したまま出撃都市の選択だけをやり直す（全解除された場合用）
function startAttackSelectionKeepTarget() {
    isAttackSelecting = true;
    const targetOwner = attackTargetLayer.feature.properties.owner;
    const actionArea = document.getElementById("panelActionArea");
    if (actionArea) {
        actionArea.innerHTML = `
            <div style="padding:10px; background:#222; border-left:4px solid #ffcc00; margin-top:10px;">
                <p style="color:#ffcc00; font-size:13px; font-weight:bold; margin:0 0 5px 0;">🎯 攻撃対象をロックしました</p>
                <p style="color:#ccc; font-size:12px; margin:0 0 10px 0;">マップ上から出撃させる<b>「自国の軍事都市」</b>をクリックしてください。<br>複数の都市をクリックすると合同で出撃できます。</p>
                <button onclick="cancelAttackSelection()" style="width:100%; padding:6px; background:#555; color:white; border:none; border-radius:3px; cursor:pointer;">キャンセル</button>
            </div>
        `;
    }
    highlightWarringCountries(targetOwner);
}

// ==========================================
// 2. 攻撃確定＆進軍アニメーション（完全修正版）
// ==========================================

// 攻撃確定処理（兵力が0になっても都市の属性・参照を維持する）
//   攻撃先が複数のときは、各出撃元の兵力を配分比（attackTargetWeights）で分けて、それぞれの攻撃先へ送る
function confirmAttack() {
    if (attackTargets.length === 0 && attackTargetLayer) attackTargets = [attackTargetLayer];
    if (attackTargets.length === 0 || attackSourceCities.length === 0) return;

    const targets = attackTargets.slice();
    const shares = getTargetShares();

    const dispatches = attackSourceCities.map((entry, idx) => {
        const slider = document.getElementById(`troopSlider-${idx}`);
        const troopCount = slider ? parseInt(slider.value) : Math.min(1000, entry.city.troops || 0);

        // ★ 兵力を消費しても 0 未満にせず、都市の type (military) や参照は破壊しない
        // ★ 兵種（精鋭歩兵など）も割合どおりに一緒に出撃する
        const men = takeUnitsFromCity(entry.city, troopCount);
        const originLayer = entry.layer || allWorldLayers.find(l => l.cityRef === entry.city) || null;
        return { city: entry.city, troopCount: troopCount, layer: originLayer, mix: mixFromMen(men) };
    }).filter(d => d.troopCount > 0);

    if (dispatches.length === 0) return;

    // 宣戦布告（攻撃先の国ごとに1回）
    targets.forEach(t => {
        const owner = t.feature.properties.owner;
        if (!warDeclaredCountries.includes(owner)) {
            warDeclaredCountries.push(owner);
            const enemyName = countriesData[owner] ? countriesData[owner].name : owner;
            gamePopup(`我が国は ${enemyName} に対して正式に宣戦布告し、進軍を開始しました！`, { title: '宣戦布告', flags: [owner] });
        }
    });

    const countryColor = countriesData[playerCountry] ? countriesData[playerCountry].color : "blue";

    // ★ 矢印の起点として、出撃元都市群の重心座標を計算しておく
    const originLat = dispatches.reduce((sum, d) => sum + d.city.lat, 0) / dispatches.length;
    const originLng = dispatches.reduce((sum, d) => sum + d.city.lng, 0) / dispatches.length;
    const originPoint = L.latLng(originLat, originLng);

    // ★ 経路探索の出発点にする出撃元の区画と、直進モード(Sキー)の指定を確定時点で控える
    const originLayers = dispatches.map(d => d.layer).filter(Boolean);
    const useStraight = straightAdvanceMode;
    setStraightAdvanceMode(false); // 次の侵攻には持ち越さない

    // 各出撃元の兵力を攻撃先へ振り分ける（端数は最初の攻撃先に足す）
    const legs = []; // { d, targetIndex, troops }
    dispatches.forEach(d => {
        let rest = d.troopCount;
        const parts = shares.map(s => Math.floor(d.troopCount * s));
        rest -= parts.reduce((a, b) => a + b, 0);
        const firstIdx = shares.findIndex(s => s > 0);
        parts[firstIdx < 0 ? 0 : firstIdx] += rest;
        parts.forEach((troops, ti) => { if (troops > 0) legs.push({ d: d, targetIndex: ti, troops: troops }); });
    });
    const totalByTarget = targets.map((t, ti) => legs.filter(l => l.targetIndex === ti).reduce((s, l) => s + l.troops, 0));
    let arrivedLegs = 0;
    // 攻撃先ごとの兵種の構成比（出撃元の構成比を、送る兵力で重みづけして混ぜる）
    const mixByTarget = targets.map((t, ti) => {
        const acc = emptyMen();
        legs.filter(l => l.targetIndex === ti).forEach(l => {
            Object.keys(acc).forEach(k => { acc[k] += l.troops * (l.d.mix[k] || 0); });
        });
        return mixFromMen(acc);
    });

    closeSidePanel();
    const actionArea = document.getElementById("panelActionArea");
    if (actionArea) actionArea.innerHTML = "";

    isAttackSelecting = false;
    attackSourceCities = [];
    const noticeBar = document.getElementById("attackNoticeBar");
    if (noticeBar) noticeBar.style.display = "none";
    resetMapHighlight();
    clearPlanArrows();

    // ★ Phase4対応: 地図のパン操作を元に戻す
    map.dragging.enable();
    if (dragSelectRectangleLayer) {
        map.removeLayer(dragSelectRectangleLayer);
        dragSelectRectangleLayer = null;
    }

    attackTargetLayer = null;
    attackTargets = [];
    attackTargetWeights = new Map();

    legs.forEach(leg => {
        const ti = leg.targetIndex;
        const targetLayer = targets[ti];
        const targetCenter = targetLayer.getBounds().getCenter();
        animateArmyMovement(
            leg.d.city.lat, leg.d.city.lng,
            targetCenter.lat, targetCenter.lng,
            countryColor,
            leg.troops,
            () => {
                arrivedLegs++;
                // ★ 全部隊が到着してから、攻撃先ごとの進軍（陸路／上陸）をまとめて開始する
                if (arrivedLegs === legs.length) {
                    launchMultiTargetAttack(targets, totalByTarget, playerCountry, originPoint, originLayers, useStraight, mixByTarget);
                }
            }
        );
    });
}

// ==========================================
// 経路の自動攻撃（Phase1）
//    - 自国領土から目標地までの最短経路を隣接グラフ上で探索する
//    - 経路上の駐屯兵力が無い区画は瞬時に制圧
//    - 駐屯兵力がある区画では戦闘が発生し、突破できなければそこで進軍停止
//    - 陸路で到達できない場合（海を挟んでいる等）は null を返す（上陸作戦はPhase3で対応）
// ==========================================
function findLandPathToTarget(attackerTag, targetLayer) {
    if (!allWorldLayers || allWorldLayers.length === 0) return null;

    const visited = new Set();
    const parent = new Map();
    const queue = [];

    allWorldLayers.forEach(layer => {
        if (layer.feature.properties.owner === attackerTag) {
            visited.add(layer);
            queue.push(layer);
        }
    });

    if (visited.has(targetLayer)) return []; // すでに自国領（経路不要）

    let qi = 0;
    while (qi < queue.length) {
        const current = queue[qi++];
        const neighbors = current._adjacentLayers || [];
        for (const neighbor of neighbors) {
            if (visited.has(neighbor)) continue;
            visited.add(neighbor);
            parent.set(neighbor, current);
            queue.push(neighbor);
        }
    }

    if (!visited.has(targetLayer)) return null; // 陸路で到達不可能

    const path = [];
    let node = targetLayer;
    while (node && parent.has(node)) {
        path.unshift(node);
        node = parent.get(node);
    }
    return path;
}
