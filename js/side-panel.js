// side-panel.js - 行政区画情報パネル
// （game.js を分割したファイル。読み込み順は index.html を参照）

// 区画の情報ボックス（都市の内訳・HP・駐屯兵力・人口）。敵領でも自国領でも同じ形式で表示する
function buildDistrictInfoInner(layer) {
    if (!layer || !layer.feature) return "";
    const props = layer.feature.properties;
    const owner = props.owner;
    const isEnemy = owner !== playerCountry;
    const country = countriesData[owner];
    const city = layer.cityRef ? ensureCityModel(layer.cityRef) : null;

    let html = "";
    if (!city) {
        html += `<div style="color:#aaa; font-size:12px; margin-bottom:6px;">この区画には都市がありません（⚔️ 0 / 👥 0）。</div>`;
    } else {
        const total = cityTotal(city);
        const rows = CITY_TYPES.filter(t => (city.counts[t] || 0) > 0)
            .map(t => `<div>${getCitySymbol(t)} ${getCityTypeName(t)} <b style="color:#fff;">×${city.counts[t]}</b></div>`).join("");
        const hp = Math.max(0, Math.floor(city.hp || 0));
        const pct = Math.max(0, Math.min(100, Math.round(hp / city.maxHp * 100)));
        const pop = getDistrictPopulation(layer);
        html += `
            <div style="font-size:12px; color:#ccc; line-height:1.6; margin-bottom:6px;">${rows}</div>
            <div style="font-size:11px; color:#aaa;">都市 ${total}/${GAME_CONFIG.cities.maxPerArea}　HP <span id="panelHpText">${hp} / ${city.maxHp}</span></div>
            <div style="width:100%; background:#444; height:6px; border-radius:3px; margin:3px 0 8px 0; overflow:hidden;">
                <div id="panelHpBar" style="width:${pct}%; height:100%; background:${pct > 50 ? '#4caf50' : (pct > 25 ? '#ffb300' : '#e53935')};"></div>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:12px; color:#ddd;">
                <span>⚔️ <b style="color:#00ffcc;">${Math.floor(city.troops || 0).toLocaleString()}</b></span>
                <span>👥 <b style="color:#ffd54f;">${pop.toLocaleString()}</b></span>
            </div>`;
    }

    html += buildGarrisonInfoHTML(layer);   // 駐屯軍（都市のない区画の軍・同盟国軍）

    if (country) html += buildCountryInfoHTML(owner);
    return html;
}

// 区画の持ち主の国の情報（外交状態・兵力・人口・嫌われ度・友好度）
function buildCountryInfoHTML(tag) {
    const c = countriesData[tag];
    if (!c) return '';
    const me = playerCountry, own = tag === me;
    let status = '🏠 自国';
    const tags = [];
    if (!own) {
        const rel = getRelation(me, tag), at = getAllianceType(me, tag);
        status = rel.state === 'war' ? (rel.frozen ? '⚔ 戦争（戦線凍結）' : '⚔ 戦争中') : at ? '🤝 ' + ALLIANCE_TYPES[at].name : rel.state === 'tension' ? '⚠ 緊張' : '🕊 平和';
        if (isVassal(tag)) tags.push(vassalMaster(tag) === me ? '👑 自国の属国' : '👑 属国');
        if (tributeMaster(tag) === me) tags.push('💰 朝貢国');
        if (isOccupiedBy(tag, me)) tags.push('🪖 進駐中');
        if (hasCasusBelli(me, tag)) tags.push('📜 開戦の口実');
    }
    const color = own ? '#aaa' : status.startsWith('⚔') ? '#ef5350' : status.startsWith('🤝') ? '#66bb6a' : status.startsWith('⚠') ? '#ffb74d' : '#bbb';
    const inf = Math.round(getInfamy(tag));
    const fr = Math.round(getFriendship(tag));
    return `<div style="margin-top:8px; padding-top:6px; border-top:1px solid #444; font-size:12px; color:#ccc; line-height:1.7;">
        <div>${flagImg(tag, 16)}<b style="color:#fff;">${escHtmlUI(c.name)}</b> <span style="float:right; color:${color};">${status}</span></div>
        ${tags.length ? `<div style="font-size:11px; color:#ce93d8;">${tags.join(' ')}</div>` : ''}
        <div>⚔️ <b style="color:#00ffcc;">${Math.floor(c.militaryPower || 0).toLocaleString()}</b>　👥 <b style="color:#ffd54f;">${Math.floor(c.population || 0).toLocaleString()}</b>　😠 <b style="color:${inf >= 40 ? '#ff8a65' : '#ddd'};">${inf}</b></div>
        ${(() => {
            const al = getAllies(tag).filter(a => countriesData[a] && !surrenderedCountries.includes(a));
            return al.length ? `<div style="font-size:11px; color:#a5d6a7;">🤝 ${al.slice(0, 8).map(a => `${flagImg(a, 12)}${escHtmlUI(countriesData[a].name)}<span style="color:#888;">（${ALLIANCE_TYPES[getAllianceType(tag, a)].name.replace('パートナーシップ協定', '協定').replace('攻守同盟', '攻守').replace('防衛同盟', '防衛')}）</span>`).join('、')}${al.length > 8 ? ` ほか${al.length - 8}国` : ''}</div>` : '';
        })()}
        ${own ? '' : `<div>🤝 友好度 <b style="color:${fr >= 30 ? '#81c784' : fr <= -30 ? '#e57373' : '#ddd'};">${fr > 0 ? '+' : ''}${fr}</b> <span style="color:#999;">（${friendshipLabel(fr)}）</span></div>`}
    </div>`;
}

// 領土取引のブロック（開いたときに1回だけ作る。毎秒作り直す情報ボックスには入れない）
function buildTradeHTML(layer) {
    const me = playerCountry, props = layer.feature.properties, owner = props.owner;
    const btn = (label, fn, bg, on) => `<button ${on ? `onclick="${fn}"` : 'disabled'} style="width:100%; padding:7px; margin-top:6px; background:${on ? bg : '#333'}; color:${on ? '#fff' : '#777'}; border:1px solid #666; border-radius:4px; cursor:${on ? 'pointer' : 'default'}; font-weight:bold;">${label}</button>`;
    if (owner !== me) {
        const why = tradeBlockReason(layer, owner);
        const price = districtPrice(layer);
        return `<div style="margin-top:10px; padding:8px; background:#1d2a1d; border:1px solid #4a6; border-radius:5px; font-size:12px; color:#cfc;">
            🗺️ 領土取引　<span style="color:#ffd54f;">💰${price.toLocaleString()}</span>
            ${why ? `<div style="color:#999; font-size:11px; margin-top:3px;">${why}</div>` : ''}
            ${btn('🗺️ この区画を買い取る', 'buyDistrictUI()', '#2e7d32', !why)}</div>`;
    }
    const partners = Object.keys(countriesData).filter(t => t !== me && !surrenderedCountries.includes(t) && !tradeBlockReason(layer, t));
    const price = Math.round(districtPrice(layer) * tradeCfg().sellRatio);
    if (props.isCapitalArea) return '';
    return `<div style="margin-top:10px; padding:8px; background:#1a2230; border:1px solid #58a; border-radius:5px; font-size:12px; color:#cde;">
        🗺️ 領土取引（売る）　<span style="color:#ffd54f;">💰${price.toLocaleString()}</span>
        ${partners.length ? `<select id="tradeBuyer" style="width:100%; margin-top:6px; padding:4px; background:#222; color:#fff; border:1px solid #666;">${partners.map(t => `<option value="${t}">${escHtmlUI(countryName(t))}</option>`).join('')}</select>` : '<div style="color:#999; font-size:11px; margin-top:3px;">売れる相手がいません（友好度の高い同盟国だけ）</div>'}
        ${btn('売る', 'sellDistrictUI()', '#1565c0', partners.length > 0)}</div>`;
}
function buyDistrictUI() { if (infoPanelLayer) buyDistrict(infoPanelLayer); }
function sellDistrictUI() { const s = document.getElementById('tradeBuyer'); if (infoPanelLayer && s) sellDistrict(infoPanelLayer, s.value); }

// ★ 開いているパネルの情報ボックスを1秒ごとに更新（戦闘中の兵力・HPの減りが見える）
setInterval(() => {
    if (!infoPanelLayer) return;
    const box = document.getElementById("districtInfoBox");
    if (!box) return;
    box.innerHTML = buildDistrictInfoInner(infoPanelLayer);
}, 1000);

// サイドパネル UI 制御（修正版）
function openSidePanel(layer) {
    if (!layer || !layer.feature) return;

    // ★ ドラッグ範囲選択の直後に出る誤クリックは無視する
    if (suppressNextCityClick) return;

    const oldMenu = document.getElementById("actionMenu");
    if (oldMenu) oldMenu.style.display = "none";

    if (isMoveSelecting && moveSourceCity) {
        handleTargetSelectionForMove(layer);
        return;
    }

    if (isAttackSelecting) {
        handleMilitaryBaseSelectionForAttack(layer);
        return;
    }

    // ★ 要望対応: 都市を先に選んだあとは、敵領土のクリックで攻撃先を確定する
    if (isChoosingTarget) {
        handleTargetChoosingClick(layer);
        return;
    }

    const props = layer.feature.properties;
    const ownerTag = props.owner || "SNL";

    // ★ 要望対応: Ctrl(Cmd)を押しながら自国の都市をクリックすると、出撃都市として選択/解除する
    if (ctrlHeld && ownerTag === playerCountry) {
        if (toggleAttackSourceCity(layer)) enterTargetChoosing();
        return;
    }

    // ★ FIX(バグ2・3・5対応): 座標近接によるフォールバック検索は、都市同士が
    //   近接している場合に別の都市を誤って掴む原因になっていたため廃止。
    //   layer.cityRef のみを正とする（無ければ「都市の無い土地」として扱う）。
    const city = layer.cityRef || null;

    // ★ FIX(バグ4対応): パネルのタイトルを、実際にクリックした都市/行政区画名に更新する
    const displayName = city ? city.name : (props.name || props.NAME || props.nam || props.name_latin || "行政区画");
    const panelTitleEl = document.getElementById("panelTitle");
    if (panelTitleEl) panelTitleEl.innerText = displayName;

    const actionArea = document.getElementById("panelActionArea");
    if (!actionArea) return;

    infoPanelLayer = layer;
    const infoBoxHTML = `<div id="districtInfoBox" style="margin-bottom:10px; padding:8px; background:#1a1a1a; border:1px solid #444; border-radius:4px;">${buildDistrictInfoInner(layer)}</div>`;

    // 自国領土をクリックした場合
    if (ownerTag === playerCountry) {
        let moveBtnHTML = "";
        // ★ FIX(バグ6対応): 「軍事都市」だけでなく、初期設置都市(isInitialCity)も
        //   首都と同様に部隊を移動・出撃させられるようにする
        if (city && isDispatchCity(city) && (city.troops || 0) > 0) {
            const defaultVal = Math.min(500, city.troops);
            moveBtnHTML = `
                <div style="margin-bottom: 12px; padding: 8px; background: #222; border-radius: 4px;">
                    <label style="font-size:12px; color:#aaa;">⚔️ <b style="color:#00ffcc; font-size:14px;">${city.troops || 0}</b></label>

                    <input type="range" id="moveTroopSlider" min="1" max="${city.troops}" step="1" value="${defaultVal}"
                        style="width:100%; margin-top:8px;" oninput="document.getElementById('moveTroopDisplay').innerText = this.value">
                    <div style="display:flex; justify-content:space-between; color:#aaa; font-size:11px; margin-top:3px;">
                        <span>移動 ⚔️ <b id="moveTroopDisplay" style="color:#00ffcc;">${defaultVal}</b></span>
                        <span>最大: ${city.troops}</span>
                    </div>

                    <button onclick="startMoveSelection()" style="width:100%; padding:8px; background:#007bff; color:white; font-weight:bold; border:none; border-radius:4px; cursor:pointer; margin-top:8px;">
                        🚚 他都市へ部隊を移動
                    </button>
                    <button onclick="selectCityForAttack()" style="width:100%; padding:8px; background:#e60000; color:white; font-weight:bold; border:none; border-radius:4px; cursor:pointer; margin-top:6px;">
                        ⚔️ この都市から攻撃（攻撃先を選ぶ）
                    </button>
                </div>
            `;
        }

        // ★ 軍事都市：駐屯兵を兵種（歩兵・精鋭歩兵・戦車）に割り振る
        const unitAllocHTML = (city && isDispatchCity(city)) ? `<div id="unitAllocBox">${buildUnitAllocHTML(city)}</div>` : "";

        // ★ 区画内の都市を種類ごとに増減（1区画あたり最大20個）
        const total = city ? cityTotal(ensureCityModel(city)) : 0;
        const max = GAME_CONFIG.cities.maxPerArea;
        const btnStyle = "width:30px; padding:4px 0; background:#333; color:white; border:1px solid #666; border-radius:4px; cursor:pointer;";
        const buildRows = CITY_TYPES.map(t => {
            const n = city ? getCityCount(city, t) : 0;
            return `
                <div style="display:flex; align-items:center; justify-content:space-between; padding:4px 6px; background:#2a2a2a; border-radius:4px;">
                    <span style="color:#fff; font-size:13px;">${getCitySymbol(t)} ${getCityTypeName(t)} <b style="color:#00ffcc;">×${n}</b> <span style="color:#ffd54f; font-size:11px;">💰${getCityBuildCost(t)}</span></span>
                    <span style="display:flex; gap:4px;">
                        <button onclick="adjustCityCount('${t}', -1)" ${n <= 0 ? "disabled" : ""} style="${btnStyle} ${n <= 0 ? 'opacity:0.4;' : ''}">－</button>
                        <button onclick="adjustCityCount('${t}', 1)" ${total >= max ? "disabled" : ""} style="${btnStyle} ${total >= max ? 'opacity:0.4;' : ''}">＋</button>
                    </span>
                </div>`;
        }).join("");

        actionArea.innerHTML = `
            ${infoBoxHTML}
            ${moveBtnHTML}
            ${unitAllocHTML}
            ${city ? buildProductionHTML(city) : ''}
            ${buildTradeHTML(layer)}
            <label style="font-size:12px; color:#aaa; display:block; margin-bottom:5px; font-weight:bold;">都市の建築・撤去（この区画 ${total}/${max}）</label>
            <div style="display:flex; flex-direction:column; gap:5px;">${buildRows}</div>
        `;
    } else {
        const enemyName = countriesData[ownerTag] ? countriesData[ownerTag].name : ownerTag;
        actionArea.innerHTML = `
            <div style="margin-top: 10px; padding: 10px; background: rgba(255,0,0,0.1); border: 1px solid #d9534f; border-radius: 5px;">
                <p style="color: #ff6b6b; font-weight: bold; margin: 0 0 10px 0; font-size: 14px;">領有国: ${enemyName}</p>
                ${infoBoxHTML}
                ${buildTradeHTML(layer)}
                <button onclick="startAttackSelection()" style="width:100%; padding:12px; background:#e60000; color:white; font-size:15px; font-weight:bold; border:none; border-radius:5px; cursor:pointer; box-shadow:0 3px 6px rgba(0,0,0,0.3);">
                    ⚔️ 攻撃開始（この区画へ侵攻）
                </button>
            </div>
        `;
    }

    document.getElementById("sideInfoPanel").classList.add("open");
}
