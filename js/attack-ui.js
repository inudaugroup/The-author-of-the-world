// attack-ui.js - 攻撃・移動の選択UI／範囲選択
// （game.js を分割したファイル。読み込み順は index.html を参照）

function startMoveSelection() {
    // ★ FIX: 都市名の文字列一致で再検索していたのを廃止。
    //   行政区画名が重複/未設定なケースで別の都市（首都など）を誤って掴み、
    //   「移動に使っていない都市から謎に兵力が引かれる」バグの直接原因になっていた。
    //   クリック時に確定している selectedLayer.cityRef を直接使う。
    if (!selectedLayer || !selectedLayer.cityRef) {
        alert("移動元の都市が特定できませんでした。もう一度都市をクリックしてやり直してください。");
        return;
    }
    moveSourceCity = selectedLayer.cityRef;

    // ★ 要望対応: スライダーで指定した量だけを移動させる（全兵力ではない）
    const slider = document.getElementById("moveTroopSlider");
    const requestedCount = slider ? parseInt(slider.value) : moveSourceCity.troops;
    moveTroopCount = Math.max(1, Math.min(requestedCount, moveSourceCity.troops || 0));

    if (moveTroopCount <= 0) {
        alert("移動させる兵力がありません！");
        return;
    }

    isMoveSelecting = true;
    closeSidePanel();

    // ★ FIX(バグ1対応): alertだけでなく、攻撃時と同様の常時表示バーで
    //   「今、移動先選択モード中である」ことが分かるようにする
    const noticeBar = document.getElementById("moveNoticeBar");
    if (noticeBar) {
        noticeBar.firstChild.textContent = `🚚 ${moveSourceCity.name} から ${moveTroopCount}名 の移動先となる自国の都市を選択してください　`;
        noticeBar.style.display = "block";
    }
}

// ★ FIX(バグ1対応): 移動選択をキャンセルする処理（攻撃のcancelAttackSelectionに相当）
function cancelMoveSelection() {
    isMoveSelecting = false;
    moveSourceCity = null;
    moveTroopCount = 0;

    const noticeBar = document.getElementById("moveNoticeBar");
    if (noticeBar) {
        noticeBar.style.display = "none";
    }
}

function handleTargetSelectionForMove(targetLayer) {
    const props = targetLayer.feature.properties;
    if (!hasBasing(props.owner, playerCountry)) {
        alert("自国（または基地権のある同盟国）の領土を選択してください！");
        return;
    }

    // ★ FIX(バグ2・3対応): 座標近接によるフォールバックを廃止し、layer.cityRefのみを正とする
    //   都市のない区画・同盟国の領土へ送った部隊は「駐屯」する（猶予を過ぎると放浪混乱）
    const targetCity = (targetLayer.cityRef && targetLayer.cityRef.owner === playerCountry) ? targetLayer.cityRef : null;

    if (!targetCity) {
        const here = targetLayer.getBounds().getCenter();
        if (moveSourceCity.lat === here.lat && moveSourceCity.lng === here.lng) return;
        const cnt = Math.max(1, Math.min(moveTroopCount, moveSourceCity.troops || 0));
        const men = takeUnitsFromCity(moveSourceCity, cnt);
        const col = countriesData[playerCountry] ? countriesData[playerCountry].color : "blue";
        const from = moveSourceCity.name;
        const areaName = props.name || props.NAME || "区画";
        isMoveSelecting = false;
        const nb = document.getElementById("moveNoticeBar");
        if (nb) nb.style.display = "none";
        animateArmyMovement(moveSourceCity.lat, moveSourceCity.lng, here.lat, here.lng, col, cnt, () => {
            if (placeGarrison(targetLayer, playerCountry, men)) {
                gameFeed(`【駐屯】${from} から ${areaName} へ ${cnt} 名が到着し、駐屯しました。\n猶予を過ぎると放浪混乱が起きます。早めに軍事都市へ戻すか、軍事都市のある区画に置いてください。`, { flags: [playerCountry] });
            } else {
                alert(`${areaName} には駐屯できません。部隊は出発元に戻りました。`);
                addUnitsToCity(moveSourceCity, men);
            }
            moveSourceCity = null;
            moveTroopCount = 0;
        });
        return;
    }

    // ★ FIX(バグ2対応): 出発元と同じ都市が選ばれた場合はそのまま処理せず、
    //   移動選択モードを維持したまま別の都市を選び直させる。
    //   （同一都市だと兵力を0にした直後、移動中扱いのまま復帰しない不具合の原因だった）
    if (targetCity === moveSourceCity) {
        alert("移動先は出発元と別の都市を選択してください。");
        return; // isMoveSelectingはtrueのまま維持し、選び直せるようにする
    }

    // ★ 要望対応: 全兵力ではなく、スライダーで指定した分だけを移動する
    const moveCount = Math.max(1, Math.min(moveTroopCount, moveSourceCity.troops || 0));
    const movedMen = takeUnitsFromCity(moveSourceCity, moveCount);   // 精鋭歩兵も一緒に移す

    const countryColor = countriesData[playerCountry] ? countriesData[playerCountry].color : "blue";
    const departedCityName = moveSourceCity.name;
    isMoveSelecting = false;

    // ★ FIX(バグ1対応): 移動選択モードを抜けたら案内バーを隠す
    const noticeBar = document.getElementById("moveNoticeBar");
    if (noticeBar) noticeBar.style.display = "none";

    animateArmyMovement(
        moveSourceCity.lat, moveSourceCity.lng,
        targetCity.lat, targetCity.lng,
        countryColor,
        moveCount,
        () => {
            addUnitsToCity(targetCity, movedMen);
            gameFeed(`【配備完了】${departedCityName} から ${targetCity.name} へ ${moveCount} 名の移動が完了しました！`, { flags: [playerCountry] });
            moveSourceCity = null;
            moveTroopCount = 0;
        }
    );
}

function startAttackSelection() {
    if (!selectedLayer) return;

    setAttackTargets([selectedLayer]);
    const targetOwner = attackTargetLayer.feature.properties.owner;

    isAttackSelecting = true;
    attackSourceCities = []; // ★ FIX(要望③): 新しい攻撃選択の開始時にリストをリセット

    // ★ 要望対応: 侵攻時のドラッグ範囲選択は廃止。地図のパン操作は止めない（Ctrl押下で止めていた場合だけ戻す）
    if (draggingDisabledByCtrl) { draggingDisabledByCtrl = false; map.dragging.enable(); }

    const actionArea = document.getElementById("panelActionArea");
    if (actionArea) {
        actionArea.innerHTML = `
            <div style="padding:10px; background:#222; border-left:4px solid #ffcc00; margin-top:10px;">
                <p style="color:#ffcc00; font-size:13px; font-weight:bold; margin:0 0 5px 0;">🎯 攻撃対象をロックしました</p>
                <p style="color:#ccc; font-size:12px; margin:0 0 10px 0;">明るく表示されている区画から、出撃させる<b>「自国の軍事都市」</b>をクリックしてください。<br>複数の都市をクリックすると合同で出撃できます。</p>
                <button onclick="cancelAttackSelection()" style="width:100%; padding:6px; background:#555; color:white; border:none; border-radius:3px; cursor:pointer;">キャンセル</button>
            </div>
        `;
    }

    highlightWarringCountries(targetOwner);
}

// ==========================================
// 都市を先に選ぶ攻撃フロー
//   ① 自国の都市を選ぶ（Ctrl+ドラッグで範囲選択 / Ctrl+クリック / 都市パネルの「この都市から攻撃」）
//   ② 攻撃先の敵領土をクリック → 派遣画面（出撃数スライダー）
//   従来の「敵領土をクリック → 出撃都市を選ぶ」流れも、そのまま使える
// ==========================================
function showTargetNoticeBar() {
    let bar = document.getElementById("targetNoticeBar");
    if (!bar) {
        bar = document.createElement("div");
        bar.id = "targetNoticeBar";
        bar.className = "attack-notice-bar";
        bar.style.background = "rgba(200, 110, 0, 0.92)";
        bar.innerHTML = `<span id="targetNoticeText"></span><button onclick="cancelTargetChoosing()" class="attack-cancel-btn">❌ キャンセル</button>`;
        document.body.appendChild(bar);
    }
    const text = document.getElementById("targetNoticeText");
    if (text) text.textContent = `🎯 ${attackSourceCities.length}都市を選択中 ― 攻撃先の敵領土をクリックしてください（自国の都市をクリックで追加・解除）　`;
    bar.style.display = "block";
}

function hideTargetNoticeBar() {
    const bar = document.getElementById("targetNoticeBar");
    if (bar) bar.style.display = "none";
}

// 出撃元の候補にできる都市か確認し、選択リストに追加/解除する。戻り値: リストが空でないか
function toggleAttackSourceCity(layer) {
    const city = layer && layer.cityRef;
    const props = layer && layer.feature ? layer.feature.properties : null;
    if (!props || props.owner !== playerCountry || !city || !isDispatchCity(city)) {
        showBattleToast("⚔️ 出撃できる自国の都市（軍事都市・初期設置都市）を選んでください。");
        return attackSourceCities.length > 0;
    }
    if ((city.troops || 0) <= 0) {
        showBattleToast("この都市には出撃できる兵力がいません。");
        return attackSourceCities.length > 0;
    }
    const idx = attackSourceCities.findIndex(entry => entry.city === city);
    if (idx !== -1) {
        attackSourceCities.splice(idx, 1);
    } else {
        attackSourceCities.push({ city: city, layer: layer });
    }
    refreshSelectableHighlight(); // ★ 選択済みの区画を黄色の太枠で示す
    return attackSourceCities.length > 0;
}

// 都市パネルの「この都市から攻撃」ボタン
function selectCityForAttack() {
    if (!selectedLayer) return;
    if (toggleAttackSourceCity(selectedLayer)) enterTargetChoosing();
}

// 出撃都市を選び終えて「攻撃先を選ぶ」状態に入る（すでに入っていれば表示を更新するだけ）
function enterTargetChoosing() {
    if (attackSourceCities.length === 0) {
        cancelTargetChoosing();
        return;
    }
    isChoosingTarget = true;
    showTargetNoticeBar();
    showSelectionPanel();
    refreshSelectableHighlight(); // ★ 選べる区画だけ明るく
}

function showSelectionPanel() {
    const actionArea = document.getElementById("panelActionArea");
    if (!actionArea) return;
    const titleEl = document.getElementById("panelTitle");
    if (titleEl) titleEl.innerText = "出撃都市を選択中";
    infoPanelLayer = null;

    const totalTroops = attackSourceCities.reduce((sum, e) => sum + (e.city.troops || 0), 0);
    const rows = attackSourceCities.map(e => `
        <div style="display:flex; justify-content:space-between; font-size:12px; color:#ddd; padding:2px 0;">
            <span>⚔️ ${e.city.name}</span><span style="color:#00ffcc;">${Math.floor(e.city.troops || 0).toLocaleString()}名</span>
        </div>`).join("");

    actionArea.innerHTML = `
        <div style="padding:10px; background:#222; border-left:4px solid #ff9800; margin-top:10px;">
            <p style="color:#ff9800; font-size:13px; font-weight:bold; margin:0 0 6px 0;">🎯 ${attackSourceCities.length}都市を選択中（合計 ${totalTroops.toLocaleString()}名）</p>
            ${rows}
            <p style="color:#ccc; font-size:12px; margin:8px 0 10px 0;"><b>攻撃先の敵領土</b>をクリックすると出撃数を決める画面に進みます。<br>自国の都市をクリックすると追加・解除、Ctrl+ドラッグでまとめて追加できます。</p>
            <button onclick="cancelTargetChoosing()" style="width:100%; padding:6px; background:#555; color:white; border:none; border-radius:3px; cursor:pointer;">キャンセル</button>
        </div>
    `;
    document.getElementById("sideInfoPanel").classList.add("open");
}

function cancelTargetChoosing() {
    isChoosingTarget = false;
    clearPlanArrows();
    attackSourceCities = [];
    hideTargetNoticeBar();
    resetMapHighlight(); // ★ 明るさを元に戻す
    closeSidePanel();
    const actionArea = document.getElementById("panelActionArea");
    if (actionArea) actionArea.innerHTML = "";
}

// 攻撃先を選ぶ状態でクリックされたとき
function handleTargetChoosingClick(layer) {
    const owner = layer.feature.properties.owner;
    if (owner === playerCountry) {
        // 自国領: 出撃都市の追加・解除
        if (toggleAttackSourceCity(layer)) {
            showTargetNoticeBar();
            showSelectionPanel();
        } else {
            cancelTargetChoosing();
        }
        return;
    }
    lockAttackTarget(layer);
}

// 攻撃先を確定して、派遣画面へ進む
function lockAttackTarget(layer) {
    setAttackTargets([layer]);
    clearPlanArrows();
    selectedLayer = layer;
    isChoosingTarget = false;
    hideTargetNoticeBar();
    isAttackSelecting = true;
    if (draggingDisabledByCtrl) { draggingDisabledByCtrl = false; map.dragging.enable(); } // ★ 侵攻時は範囲選択なし。地図は動かせるまま

    const titleEl = document.getElementById("panelTitle");
    if (titleEl) {
        const targetName = layer.cityRef ? layer.cityRef.name : (layer.feature.properties.name || layer.feature.properties.NAME || "行政区画");
        titleEl.innerText = `🎯 目標: ${targetName}`;
    }
    highlightWarringCountries(layer.feature.properties.owner);

    if (attackSourceCities.length > 0) {
        showDispatchUI();
    } else {
        startAttackSelectionKeepTarget();
    }
}

// Ctrl(Cmd)が押されている間は、どの場面でもドラッグで範囲選択できるようにする
function setCtrlHeld(on) {
    if (ctrlHeld === on) return;
    ctrlHeld = on;
    if (on) {
        // ★ 侵攻時（攻撃先ロック後）は範囲選択しないので、Ctrlを押しても地図は止めない
        if (!isMoveSelecting && !isAttackSelecting) {
            map.dragging.disable();
            draggingDisabledByCtrl = true;
        }
    } else if (draggingDisabledByCtrl) {
        draggingDisabledByCtrl = false;
        map.dragging.enable();
    }
}

// Aキー: 出撃できる自国の都市をすべて選択する（そのあと攻撃先の敵領土をクリック。攻撃先を先に決めていれば、そのまま出撃画面へ）
document.addEventListener('keydown', function (e) {
    if (e.key !== 'a' && e.key !== 'A') return;
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || !playerCountry || isMoveSelecting) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const modal = document.getElementById('countrySelectModal');
    if (modal && modal.style.display !== 'none') return;
    if (typeof isPauseMenuOpen === 'function' && isPauseMenuOpen()) return;
    const mine = citys.filter(c => c.owner === playerCountry && isDispatchCity(c) && (c.troops || 0) > 0);
    if (!mine.length) { showBattleToast('出撃できる都市がありません'); return; }
    attackSourceCities = mine.map(c => ({ city: c, layer: allWorldLayers.find(l => l.cityRef === c) || null }));
    showBattleToast(`🎯 出撃できる ${mine.length} 都市をすべて選択しました`);
    if (isAttackSelecting) { refreshSelectableHighlight(); showDispatchUI(); } else enterTargetChoosing();
});

document.addEventListener('keydown', function (e) {
    if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(true);
    if (e.key === 'Escape') {
        // 選択中の操作があれば、まずそれをキャンセル（メニューは開かない）
        if (isChoosingTarget) { cancelTargetChoosing(); e._escHandled = true; }
        else if (isAttackSelecting) { cancelAttackSelection(); e._escHandled = true; }
        else if (isMoveSelecting) { cancelMoveSelection(); e._escHandled = true; }
    }
});
document.addEventListener('keyup', function (e) {
    if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(false);
});
window.addEventListener('blur', function () { setCtrlHeld(false); });

let dragSelectStartPoint = null;
let dragSelectRectangleLayer = null;
let dragSelectMoved = false;
let suppressNextCityClick = false;
const DRAG_SELECT_THRESHOLD_PX = GAME_CONFIG.ui.dragSelectThresholdPx;

// ★ 要望対応: 右クリックでブラウザの既定コンテキストメニューが出てしまうのを防ぐ
map.getContainer().addEventListener('contextmenu', function (e) {
    e.preventDefault();
});

map.on('mousedown', function (e) {
    if (isMoveSelecting || isAttackSelecting) return; // ★ 要望対応: 侵攻時（攻撃先ロック後）は範囲選択しない
    if (!ctrlHeld) return;                            // 範囲選択は Ctrl を押している間だけ（出撃都市を先に選ぶとき）
    // ★ 要望対応: 範囲選択は左クリックのみ（右クリックのドラッグでは発動しない）
    if (e.originalEvent && e.originalEvent.button !== 0) return;
    dragSelectStartPoint = e.containerPoint;
    dragSelectMoved = false;
    if (dragSelectRectangleLayer) {
        map.removeLayer(dragSelectRectangleLayer);
        dragSelectRectangleLayer = null;
    }
});

map.on('mousemove', function (e) {
    if (isAttackSelecting || !ctrlHeld || !dragSelectStartPoint) return;

    const dx = Math.abs(e.containerPoint.x - dragSelectStartPoint.x);
    const dy = Math.abs(e.containerPoint.y - dragSelectStartPoint.y);
    if (dx > DRAG_SELECT_THRESHOLD_PX || dy > DRAG_SELECT_THRESHOLD_PX) {
        dragSelectMoved = true;
    }
    if (!dragSelectMoved) return;

    const startLatLng = map.containerPointToLatLng(dragSelectStartPoint);
    const bounds = L.latLngBounds(startLatLng, e.latlng);

    if (!dragSelectRectangleLayer) {
        dragSelectRectangleLayer = L.rectangle(bounds, {
            color: "#ffcc00",
            weight: 2,
            fillOpacity: 0.1,
            dashArray: "4,4",
            interactive: false
        }).addTo(map);
    } else {
        dragSelectRectangleLayer.setBounds(bounds);
    }
});

map.on('mouseup', function (e) {
    if (isAttackSelecting || !ctrlHeld || !dragSelectStartPoint) {
        dragSelectStartPoint = null;
        if (dragSelectRectangleLayer) {
            map.removeLayer(dragSelectRectangleLayer);
            dragSelectRectangleLayer = null;
        }
        return;
    }

    if (dragSelectMoved) {
        const startLatLng = map.containerPointToLatLng(dragSelectStartPoint);
        const bounds = L.latLngBounds(startLatLng, e.latlng);

        // ★ 範囲内にある自国の出撃可能都市（軍事都市・初期設置都市）をまとめて選択に追加
        const eligibleCities = citys.filter(c =>
            c.owner === playerCountry &&
            isDispatchCity(c) &&
            (c.troops || 0) > 0 &&
            bounds.contains([c.lat, c.lng])
        );

        let addedCount = 0;
        eligibleCities.forEach(city => {
            const already = attackSourceCities.some(entry => entry.city === city);
            if (!already) {
                const layer = allWorldLayers.find(l => l.cityRef === city) || null;
                attackSourceCities.push({ city: city, layer: layer });
                addedCount++;
            }
        });

        if (addedCount > 0) {
            // 攻撃先が決まっていれば派遣画面へ、まだなら「攻撃先を選ぶ」状態へ
            if (isAttackSelecting) showDispatchUI(); else enterTargetChoosing();
        } else if (attackSourceCities.length === 0) {
            alert("範囲内に出撃可能な自国都市が見つかりませんでした。");
        }

        // ドラッグ直後、同じマウス操作で地図区画のクリックが誤発火するのを一瞬だけ抑止する
        suppressNextCityClick = true;
        setTimeout(() => { suppressNextCityClick = false; }, 50);
    }

    if (dragSelectRectangleLayer) {
        map.removeLayer(dragSelectRectangleLayer);
        dragSelectRectangleLayer = null;
    }
    dragSelectStartPoint = null;
    dragSelectMoved = false;
});
