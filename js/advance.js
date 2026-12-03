// advance.js - 進軍・戦闘・上陸
// （game.js を分割したファイル。読み込み順は index.html を参照）

// ==========================================
// Phase2: 段階的な消耗戦つき進軍システム
//   - 進軍部隊(advance)は経路を1区画ずつ進む
//   - 駐屯兵力の無い区画は瞬時に通過・制圧
//   - 駐屯兵力のある区画では1秒ごとに双方の兵力が削り合う
//   - 防衛側の兵力が全滅してから、都市HPを削り始める
//   - 攻撃側が先に尽きたら進軍停止（部隊消滅）
//   - 進軍中の部隊は境界線沿いにマーカーで表示される
// ==========================================
const COMBAT_ATTACKER_LOSS_RATE = GAME_CONFIG.combat.attackerLossRate; // 毎秒、攻撃側が受ける損害の係数
const COMBAT_DEFENDER_LOSS_RATE = GAME_CONFIG.combat.defenderLossRate; // 毎秒、防衛側が受ける損害の係数
const COMBAT_HP_DAMAGE_PER_TICK = GAME_CONFIG.combat.hpDamagePerTick; // 防衛兵力が尽きた後、毎秒削る都市HP量

// ==========================================
// 侵攻システム改修
//   ① 戦線の表示: 攻撃先と、軍が来た方向で隣接する自国領の区画の間に部隊を出す
//   ② 援軍: すでに交戦中の区画への攻撃は、その戦線に合流させる
//   ③ 経路: 自国領を優先して通る（遠回りでも敵領を通る区画数が最小のルート）。Sキーで直進に切替
// ==========================================

// 経路探索のコスト。敵領を自国領より圧倒的に高くして「遠回りでも自国領を通る」を優先させる
const ROUTE_COST_OWN = GAME_CONFIG.route.costOwn;
const ROUTE_COST_ENEMY = GAME_CONFIG.route.costEnemy;

function getStraightModeHTML() {
    return straightAdvanceMode
        ? "➡️ 進軍ルート: <b style='color:#ffcc00;'>直進（最短・敵領内を突破）</b>　[Sキーで切替]"
        : "🛡️ 進軍ルート: <b style='color:#00ffcc;'>自国領優先（遠回りでも自国領を通る）</b>　[Sキーで切替]";
}

function setStraightAdvanceMode(on) {
    straightAdvanceMode = !!on;
    const el = document.getElementById("straightModeIndicator");
    if (el) el.innerHTML = getStraightModeHTML();
}

// 攻撃選択中に S キーで直進モードを切り替える
document.addEventListener('keydown', function (e) {
    if (e.repeat || !isAttackSelecting) return;
    if (e.key !== 's' && e.key !== 'S') return;
    const t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type !== 'range'))) return;
    setStraightAdvanceMode(!straightAdvanceMode);
    showBattleToast(straightAdvanceMode ? "➡️ 直進モード ON（最短ルートで進軍）" : "🛡️ 直進モード OFF（自国領優先ルート）");
});

// クリック不要で数秒後に消える通知（alert は戦闘の進行を止めてしまうため、戦況の知らせにはこちらを使う）
// 戦況の通知。プレイヤーが関わる戦闘だけ画面に出す（CPU同士の戦いはコンソールのログだけ）
//   プレイヤーが攻撃側 … myMsg（alert=true なら確認ダイアログ）
//   プレイヤーが守備側 … theirMsg（通知バーだけ。ダイアログで止めない）
function notifyWar(attackerTag, defenderTag, myMsg, theirMsg, asAlert) {
    if (playerCountry && attackerTag === playerCountry) {
        if (asAlert) gameFeed(myMsg, { flags: [defenderTag] }); else showBattleToast(myMsg);   // 重要な知らせは左下に出す
    } else if (playerCountry && defenderTag === playerCountry) {
        showBattleToast(theirMsg || myMsg);
    } else {
        console.log('[war] ' + (theirMsg || myMsg));
    }
}

function showBattleToast(message) {
    let box = document.getElementById("battleToastBox");
    if (!box) {
        box = document.createElement("div");
        box.id = "battleToastBox";
        box.style.cssText = "position:fixed; top:110px; left:50%; transform:translateX(-50%); z-index:3500; " +
            "display:flex; flex-direction:column; gap:6px; align-items:center; pointer-events:none;";
        document.body.appendChild(box);
    }
    const item = document.createElement("div");
    item.style.cssText = "background:rgba(20,20,20,0.92); color:#fff; padding:8px 16px; border-radius:20px; " +
        "font-size:13px; font-weight:bold; box-shadow:0 2px 10px rgba(0,0,0,0.5); transition:opacity 0.5s;";
    item.textContent = message;
    box.appendChild(item);
    setTimeout(() => {
        item.style.opacity = "0";
        setTimeout(() => item.remove(), 500);
    }, 3500);
}

// 優先度付きキュー（最小ヒープ）。経路探索用
function createMinHeap() {
    const heap = [];
    return {
        size: () => heap.length,
        push(item) {
            heap.push(item);
            let i = heap.length - 1;
            while (i > 0) {
                const p = (i - 1) >> 1;
                if (heap[p][0] <= heap[i][0]) break;
                [heap[p], heap[i]] = [heap[i], heap[p]];
                i = p;
            }
        },
        pop() {
            const top = heap[0];
            const last = heap.pop();
            if (heap.length > 0) {
                heap[0] = last;
                let i = 0;
                for (;;) {
                    const l = 2 * i + 1, r = l + 1;
                    let m = i;
                    if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
                    if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
                    if (m === i) break;
                    [heap[m], heap[i]] = [heap[i], heap[m]];
                    i = m;
                }
            }
            return top;
        }
    };
}

// 進軍ルートを求める。戻り値: { path: 敵領の区画の並び, entryLayer: 最初の敵領に突入する元の自国領区画 } / 陸路なしは null
//   - 通常: 出撃元の区画から、自国領を安く・敵領を高いコストにしたダイクストラ法で探索
//           → 遠回りでも自国領を通り、敵領を通る区画数が最小になる
//   - 直進モード(straight)・出撃元が不明・出撃元から陸路で届かない場合: 従来どおり最短（findLandPathToTarget）
function findAdvanceRoute(attackerTag, targetLayer, originLayers, straight) {
    if (targetLayer.feature.properties.owner === attackerTag) {
        return { path: [], entryLayer: null };
    }

    const legacy = () => {
        const p = findLandPathToTarget(attackerTag, targetLayer);
        return p === null ? null : { path: p, entryLayer: null };
    };

    if (straight || !originLayers || originLayers.length === 0) return legacy();

    const dist = new Map();
    const parent = new Map();
    const heap = createMinHeap();
    originLayers.forEach(l => { dist.set(l, 0); heap.push([0, l]); });

    const costOf = layer => (layer.feature.properties.owner === attackerTag ? ROUTE_COST_OWN : ROUTE_COST_ENEMY);

    let found = false;
    while (heap.size() > 0) {
        const [d, cur] = heap.pop();
        if (d > dist.get(cur)) continue;
        if (cur === targetLayer) { found = true; break; }
        for (const nb of (cur._adjacentLayers || [])) {
            const nd = d + costOf(nb);
            if (!dist.has(nb) || nd < dist.get(nb)) {
                dist.set(nb, nd);
                parent.set(nb, cur);
                heap.push([nd, nb]);
            }
        }
    }
    if (!found) return legacy();

    const chain = [];
    for (let node = targetLayer; node; node = parent.get(node)) chain.unshift(node);

    const firstEnemy = chain.findIndex(l => l.feature.properties.owner !== attackerTag);
    if (firstEnemy === -1) return { path: [], entryLayer: null };

    return {
        path: chain.slice(firstEnemy),
        entryLayer: firstEnemy > 0 ? chain[firstEnemy - 1] : null
    };
}

// 攻撃先に隣接する自国領のうち、軍が来た方向（originPoint側）に最も近い区画を選ぶ
function pickDirectionalSourceLayer(currentLayer, attackerTag, originPoint) {
    const own = (currentLayer._adjacentLayers || []).filter(n => n.feature.properties.owner === attackerTag);
    if (own.length === 0) return null;
    if (!originPoint) return own[0];

    const c = currentLayer.getBounds().getCenter();
    const vx = originPoint.lng - c.lng;
    const vy = originPoint.lat - c.lat;
    const vLen = Math.hypot(vx, vy) || 1;

    let best = null;
    let bestScore = -Infinity;
    own.forEach(n => {
        const nc = n.getBounds().getCenter();
        const dx = nc.lng - c.lng;
        const dy = nc.lat - c.lat;
        const len = Math.hypot(dx, dy) || 1;
        const score = (dx * vx + dy * vy) / (len * vLen); // 来た方向との向きの近さ(cos)
        if (score > bestScore) { bestScore = score; best = n; }
    });
    return best;
}

// 現在の戦線で「攻撃を仕掛けている側」の自国領区画を決める
function resolveAdvanceSourceLayer(advance, currentLayer) {
    const tag = advance.attackerTag;
    const neighbors = currentLayer._adjacentLayers || [];
    const usable = l => l && l.feature.properties.owner === tag && neighbors.includes(l);

    // 1) 直前に制圧した区画（そこから次の区画へ攻め込む）
    const prev = advance.pathIndex > 0 ? advance.path[advance.pathIndex - 1] : null;
    if (usable(prev)) return prev;
    // 2) 経路探索で決まった突入元
    if (usable(advance.entryLayer)) return advance.entryLayer;
    // 3) 軍が来た方向に最も近い自国領
    return pickDirectionalSourceLayer(currentLayer, tag, advance.originPoint);
}

// 戦線の自国側の区画を「攻撃中」として太い実線で強調する
function updateSourceHighlight(advance, sourceLayer, color) {
    if (advance.sourceHighlightLayer && advance.sourceHighlightLayer !== sourceLayer) {
        clearSourceHighlight(advance);
    }
    advance.sourceHighlightLayer = sourceLayer || null;
    if (!sourceLayer) return;
    try {
        sourceLayer.setStyle({ weight: 4, color: color, dashArray: null, fillOpacity: 0.5 });
    } catch (e) {}
}

function clearSourceHighlight(advance) {
    const layer = advance.sourceHighlightLayer;
    if (!layer) return;
    try {
        const props = layer.feature.properties;
        const ownerColor = countriesData[props.owner] ? countriesData[props.owner].color : "gray";
        layer.setStyle({ weight: 1, color: "gray", dashArray: null, fillColor: ownerColor, fillOpacity: 0.5 });
    } catch (e) {}
    advance.sourceHighlightLayer = null;
}

function resolveOverlandAdvance(targetLayer, totalTroops, attackerTag, originPoint, originLayers, straight, mix) {
    const targetName = targetLayer.feature.properties.name || targetLayer.feature.properties.NAME || "目標地";

    // ★ 援軍: すでに味方が交戦中の区画への攻撃は、新しい進軍にせず、その戦線に兵力を合流させる
    const ongoing = activeAdvances.find(a =>
        a.attackerTag === attackerTag && a.path[a.pathIndex] === targetLayer
    );
    if (ongoing) {
        // 援軍の兵種の構成比を、人数で重みづけして混ぜる
        const w0 = ongoing.troops, w1 = totalTroops, m0 = ongoing.mix || { inf: 1, elite: 0, tank: 0 }, m1 = mix || { inf: 1, elite: 0, tank: 0 };
        const wt = Math.max(1, w0 + w1);
        ongoing.mix = blendMix(m0, w0, m1, w1);
        ongoing.troops += totalTroops;
        updateAdvanceMarker(ongoing);
        notifyWar(attackerTag, ongoing.defenderTag, `🛡️ 援軍 ${totalTroops}名 が ${targetName} の戦線に合流しました！（現在 ${Math.floor(ongoing.troops)}名）`, null, false);
        return;
    }

    const route = findAdvanceRoute(attackerTag, targetLayer, originLayers, straight);

    if (route === null) {
        // ★ Phase3対応: 陸路で到達できない場合は上陸作戦を試みる
        resolveAmphibiousLanding(targetLayer, totalTroops, attackerTag, originPoint);
        return;
    }

    const path = route.path;
    if (path.length === 0) {
        if (attackerTag === playerCountry) alert("既に自国の領土です。");
        return;
    }

    const advance = {
        id: ++advanceIdCounter,
        attackerTag: attackerTag,
        defenderTag: targetLayer.feature.properties.owner,   // 通知の出し分けに使う（攻められた国）
        troops: totalTroops,
        mix: mix || { inf: 1, elite: 0, tank: 0 },   // 兵種の構成比（歩兵・精鋭歩兵）
        path: path,
        pathIndex: 0,
        targetLayer: targetLayer,
        marker: null,
        originPoint: originPoint || null, // ★ 矢印の起点（出撃元都市群の重心）
        arrowLine: null,
        arrowHead: null,
        contestedLayer: null,            // ★ 現在交戦中の区画（色分け表示用）
        entryLayer: route.entryLayer,    // ★ 最初の敵領に突入する元の自国領区画
        sourceLayer: null,               // ★ 現在の戦線で攻撃を仕掛けている自国領区画
        sourceHighlightLayer: null
    };

    activeAdvances.push(advance);
    updateAdvanceMarker(advance);
}

// 進軍部隊のマーカーを「現在攻撃中の区画の境界線沿い」に配置する
function updateAdvanceMarker(advance) {
    const currentLayer = advance.path[advance.pathIndex];
    if (!currentLayer) return;

    // ★ 要望対応: 軍が来た方向で隣接する自国領の区画を、攻撃を仕掛けている側として決める
    advance.sourceLayer = resolveAdvanceSourceLayer(advance, currentLayer);

    const position = getBorderPointBetween(advance, currentLayer);
    if (!position) return;

    const color = countriesData[advance.attackerTag] ? countriesData[advance.attackerTag].color : "blue";

    if (!advance.marker) {
        advance.marker = L.marker(position, {
            icon: L.divIcon({
                className: 'advance-army-marker',
                html: `<div style="background:${color}; color:#fff; border:2px solid #fff; border-radius:4px;
                    padding:1px 5px; font-size:11px; font-weight:bold; white-space:nowrap;
                    box-shadow:0 1px 4px rgba(0,0,0,0.6);">⚔️ <span class="advance-troops">${Math.floor(advance.troops)}</span></div>`,
                iconSize: null
            }),
            interactive: false
        }).addTo(map);
    } else {
        advance.marker.setLatLng(position);
        const el = advance.marker.getElement();
        if (el) {
            const span = el.querySelector('.advance-troops');
            if (span) span.innerText = Math.floor(advance.troops);
        }
    }

    // ★ 要望対応: 出撃元から前線までの矢印を、攻撃中はずっと表示する
    updateAdvanceArrow(advance, position, color);

    // ★ 要望対応: 現在交戦中の区画を色分け表示する（占領済みの区画は occupyArea 側で既に色が変わる）
    updateContestedHighlight(advance, currentLayer, color);
    updateSourceHighlight(advance, advance.sourceLayer, color);
}

// 出撃元 → 現在の前線 への矢印（線＋矢じり）を描画・更新する
function updateAdvanceArrow(advance, frontPosition, color) {
    if (!advance.originPoint) return;

    if (!advance.arrowLine) {
        advance.arrowLine = L.polyline([advance.originPoint, frontPosition], {
            color: color,
            weight: 3,
            opacity: 0.85,
            dashArray: "6, 6",
            interactive: false
        }).addTo(map);
    } else {
        advance.arrowLine.setLatLngs([advance.originPoint, frontPosition]);
    }

    // 矢じり（進行方向を向いた三角形）を前線側の先端に表示
    const angleDeg = getBearingDeg(advance.originPoint, frontPosition);
    const arrowHtml = `<div style="transform: rotate(${angleDeg}deg); font-size:18px; color:${color};
        text-shadow: 0 0 2px #fff, 0 0 2px #fff;">➤</div>`;

    if (!advance.arrowHead) {
        advance.arrowHead = L.marker(frontPosition, {
            icon: L.divIcon({ className: 'advance-arrow-head', html: arrowHtml, iconSize: [20, 20], iconAnchor: [10, 10] }),
            interactive: false
        }).addTo(map);
    } else {
        advance.arrowHead.setLatLng(frontPosition);
        const el = advance.arrowHead.getElement();
        if (el) el.innerHTML = arrowHtml;
    }
}

// 2点間の方角（度数、北=0度・時計回り）を計算する（矢じりの向き用）
function getBearingDeg(from, to) {
    const dLng = to.lng - from.lng;
    const dLat = to.lat - from.lat;
    // 画面座標(スクリーン上での角度)に近づけるため atan2(dLng, dLat) を使用し、北を0度として時計回りにする
    const angle = Math.atan2(dLng, dLat) * (180 / Math.PI);
    return angle;
}

// 現在交戦中の区画を、通常の占領色とは違う縞模様風の枠でハイライトする
function updateContestedHighlight(advance, currentLayer, color) {
    if (advance.contestedLayer && advance.contestedLayer !== currentLayer) {
        clearContestedHighlight(advance);
    }
    advance.contestedLayer = currentLayer;
    try {
        currentLayer.setStyle({
            weight: 4,
            color: color,
            dashArray: "4, 4",
            fillOpacity: 0.35
        });
    } catch (e) {}
}

function clearContestedHighlight(advance) {
    if (!advance.contestedLayer) return;
    try {
        const props = advance.contestedLayer.feature.properties;
        const ownerColor = countriesData[props.owner] ? countriesData[props.owner].color : "gray";
        advance.contestedLayer.setStyle({
            weight: 1,
            color: "gray",
            dashArray: null,
            fillColor: ownerColor,
            fillOpacity: 0.5
        });
    } catch (e) {}
    advance.contestedLayer = null;
}

// 進軍元(1つ前の区画 or 自国領)と、攻撃中の区画との境界付近の座標を求める
function getBorderPointBetween(advance, currentLayer) {
    try {
        const targetCenter = currentLayer.getBounds().getCenter();

        // 1つ前の区画（無ければ進軍元の自国領を探す）
        let prevLayer = advance.sourceLayer || (advance.pathIndex > 0 ? advance.path[advance.pathIndex - 1] : null);
        if (!prevLayer) {
            const neighbors = currentLayer._adjacentLayers || [];
            prevLayer = neighbors.find(n => n.feature.properties.owner === advance.attackerTag) || null;
        }

        if (!prevLayer) return targetCenter;

        const prevCenter = prevLayer.getBounds().getCenter();
        // 境界線上に近づけるため、2つの区画の中心の中点付近に置く
        return L.latLng(
            (prevCenter.lat + targetCenter.lat) / 2,
            (prevCenter.lng + targetCenter.lng) / 2
        );
    } catch (e) {
        return null;
    }
}

// ==========================================
// Phase3: 上陸作戦（渡洋侵攻）
//   - 陸路で繋がっていない目標地への攻撃は、上陸作戦として扱う
//   - 防衛側兵力の3倍の兵力を持っていないと上陸失敗（部隊は壊滅）
//   - 防衛側に駐屯兵力が無ければ無条件で上陸成功
//   - 成功したら、上陸部隊の一部（20%）を新たな駐屯兵力としてその都市に残す
// ==========================================
function resolveAmphibiousLanding(targetLayer, totalTroops, attackerTag, originPoint, onSuccess) {
    const landingDefender = targetLayer.feature.properties.owner;
    console.log(`[landing] 上陸作戦: 目標=${targetLayer.feature.properties.name || targetLayer.feature.properties.NAME || '?'} 兵力=${totalTroops}`);
    // ★ 内陸の区画には上陸できない。海岸の区画（出撃元にいちばん近いもの）に上陸し、そこから陸路で目標へ進軍する
    if (!isCoastalLayer(targetLayer)) {
        const owner = targetLayer.feature.properties.owner;
        const beach = pickBeachLayer(owner, originPoint || targetLayer.getBounds().getCenter());
        const name = targetLayer.feature.properties.name || targetLayer.feature.properties.NAME || "目標地";
        if (!beach) {
            notifyWar(attackerTag, landingDefender, `【上陸不可】${name} は内陸で、上陸できる海岸が見つかりませんでした。`, null, true);
            return;
        }
        const beachName = beach.feature.properties.name || beach.feature.properties.NAME || "海岸";
        notifyWar(attackerTag, landingDefender, `🚢 ${name} は内陸のため、海岸の ${beachName} に上陸してから陸路で進軍します。`, null, false);
        const keepRatio = 1 - GAME_CONFIG.combat.landingGarrisonRatio;
        resolveAmphibiousLanding(beach, totalTroops, attackerTag, originPoint, (b) => {
            const rest = Math.floor(totalTroops * keepRatio);
            if (rest > 0) resolveOverlandAdvance(targetLayer, rest, attackerTag, b.getBounds().getCenter(), [b], false);
            if (typeof onSuccess === 'function') onSuccess(b);
        });
        return;
    }
    const targetName = targetLayer.feature.properties.name || targetLayer.feature.properties.NAME || "目標地";
    const city = targetLayer.cityRef;
    const defenderTroops = city ? (city.troops || 0) : 0;
    const requiredTroops = defenderTroops * GAME_CONFIG.combat.amphibiousTroopMultiplier;

    // 上陸地点（目標地の中心）に一時的な上陸マーカーを出す
    const landingPos = targetLayer.getBounds().getCenter();
    const color = countriesData[attackerTag] ? countriesData[attackerTag].color : "blue";
    const landingMarker = L.marker(landingPos, {
        icon: L.divIcon({
            className: 'landing-marker',
            html: `<div style="background:${color}; color:#fff; border:2px solid #fff; border-radius:4px;
                padding:2px 6px; font-size:12px; font-weight:bold; white-space:nowrap;
                box-shadow:0 1px 4px rgba(0,0,0,0.6);">🚢 上陸作戦中...</div>`,
            iconSize: null
        }),
        interactive: false
    }).addTo(map);

    // 上陸には少し時間がかかる演出（2秒後に成否判定）
    GameClock.after(2000, () => {
        map.removeLayer(landingMarker);

        // 上陸までの間に停戦していたら、作戦は中止（部隊は最寄りの軍事都市へ戻る）
        if (landingDefender && landingDefender !== attackerTag && !isAtWar(attackerTag, landingDefender)) {
            sendMenHome(attackerTag, originPoint, menFromMix({ inf: 1 }, Math.floor(totalTroops)));
            return;
        }

        if (defenderTroops > 0 && totalTroops < requiredTroops) {
            notifyWar(attackerTag, landingDefender, `【上陸作戦失敗】${targetName} には防衛兵力 ${defenderTroops}名 がおり、上陸には3倍の ${requiredTroops}名 が必要でした。上陸部隊(${totalTroops}名)は撃退され、壊滅しました…。`, `🛡️ ${targetName} への上陸を撃退しました（敵 ${totalTroops}名）`, true);
            return;
        }

        // 上陸成功：防衛側は上陸により壊滅し、そのまま占領
        if (city) {
            city.hp = cityMaxHp(city);
        }
        occupyArea(targetLayer, attackerTag);

        // ★ 要望対応: 成功したら上陸部隊の一部を小さく駐留させる
        const garrison = Math.max(1, Math.floor(totalTroops * GAME_CONFIG.combat.landingGarrisonRatio));
        const newCity = targetLayer.cityRef;
        if (newCity) {
            newCity.troops = garrison;
        } else {
            placeGarrison(targetLayer, attackerTag, { inf: garrison, elite: 0, tank: 0 });   // 都市のない土地は、駐屯軍として残る
        }

        notifyWar(attackerTag, landingDefender, `【上陸作戦成功】${targetName} への上陸作戦に成功しました！ 兵力の一部(${garrison}名)を現地に駐留させました。`, `⚠️ ${targetName} に ${countryName(attackerTag)} が上陸し、占領されました！`, true);

        // ★ 複数の攻撃先があるときは、上陸地点（橋頭堡）から残りの攻撃先へ陸路で進軍する
        if (typeof onSuccess === 'function') onSuccess(targetLayer);
    });
}

function removeAdvance(advance) {
    if (advance.marker) {
        map.removeLayer(advance.marker);
        advance.marker = null;
    }
    if (advance.arrowLine) {
        map.removeLayer(advance.arrowLine);
        advance.arrowLine = null;
    }
    if (advance.arrowHead) {
        map.removeLayer(advance.arrowHead);
        advance.arrowHead = null;
    }
    clearContestedHighlight(advance);
    clearSourceHighlight(advance);
    activeAdvances = activeAdvances.filter(a => a.id !== advance.id);
}

// 1秒（ゲーム時間）ごとに全ての進軍部隊を処理する
GameClock.every(1000, () => {
    if (activeAdvances.length === 0) return;

    [...activeAdvances].forEach(advance => {
        // ★ 経路の途中に自国領（他の部隊が先に制圧した区画など）があれば、同じ1秒の中でまとめて飛ばす
        const indexBeforeSkip = advance.pathIndex;
        while (advance.pathIndex < advance.path.length &&
               advance.path[advance.pathIndex].feature.properties.owner === advance.attackerTag) {
            advance.pathIndex++;
        }

        // 経路を全て踏破した場合
        if (advance.pathIndex >= advance.path.length) {
            const targetName = advance.targetLayer.feature.properties.name || "目標地";
            notifyWar(advance.attackerTag, advance.defenderTag, `【進軍完了】${targetName} までの経路を制圧しました！（残存兵力: ${Math.floor(advance.troops)}名）`, `⚠️ ${countryName(advance.attackerTag)} が ${targetName} までを制圧しました`, true);
            returnTroopsToNearestCity(advance);
            removeAdvance(advance);
            return;
        }

        const currentLayer = advance.path[advance.pathIndex];
        const props = currentLayer.feature.properties;

        // ★ 停戦・同盟などで、もう戦争状態ではない相手の領土なら、戦闘をやめて撤退する
        if (props.owner && props.owner !== advance.attackerTag && !isAtWar(advance.attackerTag, props.owner)) {
            retreatAdvance(advance, false, '停戦');
            return;
        }

        // 自国領を読み飛ばして位置が進んだ場合は、表示だけ更新して次の1秒で戦闘へ
        if (advance.pathIndex !== indexBeforeSkip) {
            updateAdvanceMarker(advance);
            return;
        }

        const city = currentLayer.cityRef;
        const dpool = districtDefense(currentLayer);   // 都市の兵 + 駐屯軍（同盟国軍を含む）
        const defenderTroops = dpool.total;

        // ★ 駐屯兵力が無い区画は瞬時に通過・制圧
        if (defenderTroops <= 0 && (!city || city.hp === undefined)) {
            occupyArea(currentLayer, advance.attackerTag);
            advance.pathIndex++;
            updateAdvanceMarker(advance);
            return;
        }

        if (defenderTroops > 0) {
            if (city) city._atkAt = GameClock.nowMs();   // 戦闘中の都市は、兵力が回復しない（回復で守備兵が毎秒湧いて、HPを削れず落ちない不具合の対策）
            // ★ 消耗戦: 攻撃側・防衛側の兵力が削り合う
            // ★ 兵種と技術（歩兵強化）による、兵力1名あたりの攻撃力・体力を掛ける
            const attStats = getMixStats(advance.mix, advance.attackerTag);
            const defStats = { atk: dpool.atk, hp: dpool.hp };
            const attackerLoss = Math.max(1, Math.floor(defenderTroops * defStats.atk * COMBAT_ATTACKER_LOSS_RATE / attStats.hp));
            const defenderLoss = Math.max(1, Math.floor(advance.troops * attStats.atk * COMBAT_DEFENDER_LOSS_RATE / defStats.hp));

            advance.troops -= attackerLoss;
            applyDefenseLoss(currentLayer, defenderLoss);

            // 攻撃側が先に尽きたら進軍失敗
            if (advance.troops <= 0) {
                const areaName = props.name || "行政区画";
                notifyWar(advance.attackerTag, advance.defenderTag, `💀 ${areaName} の戦線で部隊が兵力を使い果たしました（敵の残存兵力: ${districtDefense(currentLayer).total}名）。再度侵攻すれば続きから戦えます。`, `🛡️ ${areaName} で ${countryName(advance.attackerTag)} の侵攻を食い止めました`, false);
                removeAdvance(advance);
                return;
            }

            // 守備兵がこの1秒で全滅したら、同じ1秒のうちに都市HPを削り始める
            if (districtDefense(currentLayer).total > 0) {
                updateAdvanceMarker(advance);
                return; // まだ防衛兵力が残っているのでこの区画に留まる
            }
        }

        // ★ 防衛兵力が全滅したので、ここから都市HPを削る
        if (city && typeof city.hp === 'number' && city.hp > 0) {
            city.hp = Math.max(0, city.hp - COMBAT_HP_DAMAGE_PER_TICK);
            if (city.hp <= 0) {
                city.hp = cityMaxHp(city);
                occupyArea(currentLayer, advance.attackerTag);
                advance.pathIndex++;
            }
            updateAdvanceMarker(advance);
            return;
        }

        // 念のためのフォールバック（都市データはあるがHPが無い等）
        occupyArea(currentLayer, advance.attackerTag);
        advance.pathIndex++;
        updateAdvanceMarker(advance);
    });
});


// ==========================================
// 撤退・停止（停戦したとき／プレイヤーが「停止」を押したとき）
// ==========================================
// 兵を、point にいちばん近い自国の出撃可能都市へ戻す
function sendMenHome(tag, point, men) {
    const homes = (citys || []).filter(c => c.owner === tag && isDispatchCity(c));
    if (!homes.length || menTotal(men) <= 0) return false;
    let best = homes[0];
    if (point) {
        const d = c => Math.hypot(c.lat - point.lat, c.lng - point.lng);
        best = homes.reduce((a, c) => d(c) < d(a) ? c : a, homes[0]);
    }
    addUnitsToCity(best, men);
    return true;
}

function retreatAdvance(advance, silent, why) {
    const n = Math.floor(advance.troops);
    sendMenHome(advance.attackerTag, advance.originPoint, menFromMix(advance.mix || { inf: 1 }, Math.max(0, n)));
    const name = advance.targetLayer.feature.properties.name || '目標地';
    removeAdvance(advance);
    if (!silent && advance.attackerTag === playerCountry && typeof gameFeed === 'function') {
        gameFeed(`↩️ ${name} への進軍を${why || '停止'}し、${n.toLocaleString()}名が帰還しました`, { flags: [advance.defenderTag] });
    }
}

// 2国の間の進軍をすべて引き揚げる（停戦したときに呼ぶ）
function cancelAdvancesBetween(a, b) {
    activeAdvances.filter(v => (v.attackerTag === a && v.defenderTag === b) || (v.attackerTag === b && v.defenderTag === a))
        .forEach(v => retreatAdvance(v, false, '停戦のため中止'));
}

function retreatAdvanceById(id) {
    const v = activeAdvances.find(a => a.id === id && a.attackerTag === playerCountry);
    if (v) retreatAdvance(v, false, '停止');
}
function retreatAllPlayerAdvances() {
    activeAdvances.filter(a => a.attackerTag === playerCountry).forEach(v => retreatAdvance(v, false, '停止'));
}

// 左メニューの下に、進軍中の自軍の一覧と「停止」ボタンを出す（変化があったときだけ作り直す）
let _advCtlHtml = '';
GameClock.every(1000, () => {
    const m = document.getElementById('sideMenu');
    if (!m || !playerCountry) return;
    let box = document.getElementById('advanceCtl');
    if (!box) { box = document.createElement('div'); box.id = 'advanceCtl'; box.style.cssText = 'width:170px;'; m.appendChild(box); }
    const mine = activeAdvances.filter(a => a.attackerTag === playerCountry);
    const html = !mine.length ? '' : `<div style="background:rgba(20,24,28,0.92); border:1px solid #b71c1c; border-radius:6px; padding:5px 6px; color:#eee; font-size:11px;">
        <div style="font-weight:bold; margin-bottom:3px;">⚔️ 進軍中 ${mine.length}</div>
        ${mine.slice(0, 5).map(a => `<div style="display:flex; justify-content:space-between; align-items:center; gap:4px; margin:2px 0;">
            <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${Math.floor(a.troops).toLocaleString()}名</span>
            <button onclick="retreatAdvanceById(${a.id})" style="padding:1px 6px; background:#7f1d1d; color:#fff; border:1px solid #c55; border-radius:3px; cursor:pointer; font-size:11px;">停止</button></div>`).join('')}
        <button onclick="retreatAllPlayerAdvances()" style="width:100%; margin-top:3px; padding:3px; background:#b71c1c; color:#fff; border:1px solid #e57373; border-radius:4px; cursor:pointer; font-weight:bold; font-size:12px;">⏹ 全部隊を停止</button></div>`;
    // 兵力の数字は毎秒変わるので、部隊の増減だけで作り直しの要否を決める
    const sig = mine.map(a => a.id).join(',') + '|' + mine.map(a => Math.floor(a.troops / 100)).join(',');
    if (sig !== _advCtlHtml) { _advCtlHtml = sig; box.innerHTML = html; }
});
