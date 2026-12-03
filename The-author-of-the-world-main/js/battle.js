// battle.js - 帰還・都市戦闘・進軍アニメ
// （game.js を分割したファイル。読み込み順は index.html を参照）

// 進軍完了後、残存兵力を制圧した目標地の都市へ配備する
function returnTroopsToNearestCity(advance) {
    const remaining = Math.floor(advance.troops);
    if (remaining <= 0) return;

    const city = advance.targetLayer.cityRef;
    const mix = advance.mix || { inf: 1, elite: 0, tank: 0 };
    const men = menFromMix(mix, remaining);
    if (city && city.owner === advance.attackerTag) {
        addUnitsToCity(city, men);
    } else if (advance.targetLayer.feature.properties.owner === advance.attackerTag) {
        placeGarrison(advance.targetLayer, advance.attackerTag, men);   // 都市のない土地は、その場に駐屯する
    }
}

// ★ 現在は confirmAttack から直接呼ばれなくなり、resolveOverlandAdvance が経路上の
//   各区画の戦闘を個別に処理している。Phase2（段階的な消耗戦）で、この関数のロジックを
//   ベースに時間経過型の戦闘へ置き換える予定なので、参考として残している。
function startCityBattle(targetLayer, attackingTroops, attackerTag) {
    if (!targetLayer || !targetLayer.feature) return;

    // ★ FIX(要望①): 都市が存在しない（cityRefが無い）ただの行政区画には
    //   もうHP付きの都市データを勝手に作らない。都市の無い土地は防衛戦力が無いものとして
    //   即座に占領する（HPバー表示もしない）。
    if (!targetLayer.cityRef) {
        const areaName = targetLayer.feature.properties.name || "行政区画";
        const oldOwnerTag = targetLayer.feature.properties.owner;
        const oldOwnerName = countriesData[oldOwnerTag] ? countriesData[oldOwnerTag].name : oldOwnerTag;
        notifyWar(attackerTag, oldOwnerTag, `【進駐】${areaName} には敵の防衛拠点が無く、我が軍はそのまま${oldOwnerName}領を占領しました！`, null, true);
        occupyArea(targetLayer, attackerTag);
        return;
    }

    const targetCity = targetLayer.cityRef;

    const enemyName = countriesData[targetCity.owner] ? countriesData[targetCity.owner].name : targetCity.owner;
    const baseDamage = Math.floor(attackingTroops / 35);
    const damage = Math.max(baseDamage, 15);

    targetCity.hp = Math.max(0, targetCity.hp - damage);

    if (targetCity.hp <= 0) {
        notifyWar(attackerTag, targetCity.owner, `【朗報】我が軍の猛攻により ${enemyName} の ${targetCity.name} は防衛線を突破され、防衛軍は降伏しました！`, null, true);
        targetCity.hp = cityMaxHp(targetCity);
        occupyArea(targetLayer, attackerTag);
    } else {
        notifyWar(attackerTag, targetCity.owner, `【戦報】${targetCity.name} への攻撃が完了しました。\n敵の抵抗により都市HPを ${damage} 削りましたが、占領には至りませんでした！（残りHP: ${targetCity.hp}/${cityMaxHp(targetCity)}）`, null, true);
        
        const hpBar = document.getElementById("panelHpBar");
        const hpText = document.getElementById("panelHpText");
        if (hpBar) hpBar.style.width = Math.round(targetCity.hp / cityMaxHp(targetCity) * 100) + "%";
        if (hpText) hpText.innerText = `${targetCity.hp} / ${cityMaxHp(targetCity)}`;
    }
}

// 進軍アニメーション描画関数
function animateArmyMovement(startLat, startLng, targetLat, targetLng, countryColor, troopCount, onArrival) {
    const armyGroup = L.layerGroup().addTo(map);
    const dotsCount = Math.min(Math.max(Math.floor(troopCount / 500), 3), 10);
    const dots = [];

    const panel = document.getElementById("activeArmyPanel");
    const armyId = "army-" + Date.now() + "-" + (animateArmyMovement._seq = (animateArmyMovement._seq || 0) + 1);
    
    if (panel) {
        const cardHTML = `
            <div id="${armyId}" class="army-card" style="border-left: 4px solid ${countryColor}; background: #222; padding: 8px; margin-bottom: 5px; border-radius: 4px; color: #fff;">
                <div style="display:flex; justify-content:space-between; font-size:12px;">
                    <span>⚔️ 行軍部隊 (${troopCount}名)</span>
                    <span id="${armyId}-percent">0%</span>
                </div>
                <div style="width:100%; background:#444; height:6px; border-radius:3px; margin-top:4px; overflow:hidden;">
                    <div id="${armyId}-fill" style="width:0%; height:100%; background:${countryColor}; transition: width 0.1s;"></div>
                </div>
            </div>
        `;
        panel.insertAdjacentHTML('beforeend', cardHTML);
    }

    for (let i = 0; i < dotsCount; i++) {
        const offsetX = (Math.random() - 0.5) * 0.02;
        const offsetY = (Math.random() - 0.5) * 0.02;

        const dot = L.circleMarker([startLat + offsetX, startLng + offsetY], {
            radius: 4,
            fillColor: countryColor,
            color: "#ffffff",
            weight: 1,
            opacity: 0.9,
            fillOpacity: 0.9
        }).addTo(armyGroup);

        dots.push({ marker: dot, offsetX: offsetX, offsetY: offsetY });
    }

    const speed = 0.2;   // 1ゲーム秒あたりの進み（5ゲーム秒で到着）
    let progress = 0;

    const interval = GameClock.frame((dt) => {
        progress += speed * dt;

        const percentVal = Math.min(Math.floor(progress * 100), 100);
        const fillEl = document.getElementById(`${armyId}-fill`);
        const percentEl = document.getElementById(`${armyId}-percent`);
        
        if (fillEl) fillEl.style.width = percentVal + "%";
        if (percentEl) percentEl.innerText = percentVal + "%";

        if (progress >= 1.0) {
            GameClock.cancel(interval);
            map.removeLayer(armyGroup);

            const cardEl = document.getElementById(armyId);
            if (cardEl) cardEl.remove();

            if (typeof onArrival === 'function') onArrival();
            return;
        }

        const currentLat = startLat + (targetLat - startLat) * progress;
        const currentLng = startLng + (targetLng - startLng) * progress;

        dots.forEach(d => {
            d.marker.setLatLng([currentLat + d.offsetX, currentLng + d.offsetY]);
        });
    });
}

// 攻撃選択をキャンセルする処理
function cancelAttackSelection() {
    isAttackSelecting = false;
    straightAdvanceMode = false; // ★ 直進モードも解除
    isChoosingTarget = false;    // ★ 「攻撃先を選ぶ」状態も解除
    hideTargetNoticeBar();
    attackTargetLayer = null;
    attackTargets = [];
    attackTargetWeights = new Map();
    clearPlanArrows();
    attackSourceCities = []; // ★ FIX(要望③): 複数選択リストもリセット

    // ★ Phase4対応: 地図のパン操作を元に戻し、範囲選択の矩形が残っていれば消す
    map.dragging.enable();
    if (dragSelectRectangleLayer) {
        map.removeLayer(dragSelectRectangleLayer);
        dragSelectRectangleLayer = null;
    }
    dragSelectStartPoint = null;
    dragSelectMoved = false;

    // 1. 画面上部の黒い案内バーを非表示にする
    const noticeBar = document.getElementById("attackNoticeBar");
    if (noticeBar) {
        noticeBar.style.display = "none";
    }

    // 2. マップの暗転（ハイライト）を解除して元の表示に戻す
    resetMapHighlight();

    // 3. サイドパネルも閉じる＆中身をリセット
    closeSidePanel();
    const actionArea = document.getElementById("panelActionArea");
    if (actionArea) {
        actionArea.innerHTML = "";
    }

    console.log("攻撃選択をキャンセルしました。");
}
