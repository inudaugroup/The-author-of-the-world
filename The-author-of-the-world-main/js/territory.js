// territory.js - 占領・降伏・首都移転
// （game.js を分割したファイル。読み込み順は index.html を参照）


function closeSidePanel() {
    infoPanelLayer = null;
    const panel = document.getElementById("sideInfoPanel");
    if (panel) {
        panel.classList.remove("open");
    }
}

// 占領時に都市を消さず所有権を書き換える関数
// 領土占領 ＆ 所有権移転処理
function occupyArea(targetLayer, newOwnerTag) {
    if (!targetLayer || !targetLayer.feature) return;

    const props = targetLayer.feature.properties;
    const oldOwner = props.owner;

    // 1. 土地（GeoJSON）の所有者を書き換え
    props.owner = newOwnerTag;

    // 2. 土地の見た目（色）をプレイヤー国に変更
    const newCountry = countriesData[newOwnerTag];
    if (newCountry) {
        props.ownerColor = newCountry.color;
        targetLayer.setStyle({
            fillColor: newCountry.color,
            fillOpacity: 0.5
        });
    }

    // 3. この区画内にある「都市データ」も自国へ寝返り
    const bounds = targetLayer.getBounds();
    citys.forEach(city => {
        if (bounds.contains([city.lat, city.lng])) {
            city.owner = newOwnerTag;
        }
    });

    // 4. マップ上に残っている「敵ユニット・マーカー」も自国へ寝返り
    map.eachLayer(layer => {
        if (layer instanceof L.Marker || layer instanceof L.CircleMarker) {
            // ★ 軍隊データを持つマーカーだけを対象にする（都市の円やラベルのポップアップを軍隊表示に上書きしない）
            if (!layer.armyData) return;
            const latLng = layer.getLatLng();
            if (bounds.contains(latLng)) {
                if (layer.armyData) {
                    layer.armyData.owner = newOwnerTag;
                }
                const newOwnerName = newCountry ? newCountry.name : newOwnerTag;
                layer.bindPopup(`
                    <b>⚔️ ${newOwnerName} 師団</b><br>
                    <span>兵力: ${layer.armyData ? layer.armyData.count : '1,000'} 人</span>
                `);
            }
        }
    });

    if (typeof purgeGarrisonsOnCapture === 'function') purgeGarrisonsOnCapture(targetLayer, newOwnerTag);   // 無関係の駐屯軍は壊滅
    refreshCityVisual(targetLayer); // 占領したら都市マーカーの色とラベルも新しい持ち主に合わせる

    // ★ 5. 首都占領判定 → 正しい引数で surrenderCountry を実行！
    if (props.isCapitalArea && oldOwner !== newOwnerTag) {
        surrenderCountry(oldOwner, newOwnerTag); // 降伏する国と、占領した国（プレイヤーでもCPUでも）を渡す
    }
}

function countTerritories(tag){
    let count = 0;
    map.eachLayer(layer => {
        if(layer.feature && layer.feature.properties && layer.feature.properties.owner === tag){
            count++;
        }
    });
    return count;
}

function checkAllcountries(){
    const countryTags = Object.keys(countriesData).filter(tag => tag !== 'DPRK');
    countryTags.forEach(tag => {
        if(countTerritories(tag) === 0 && !surrenderedCountries.includes(tag)){
            surrenderCountry(tag);
            surrenderedCountries.push(tag);
        }
    });
}

function surrenderCountry(tag, conquerorTag, mode){
    if (surrenderedCountries.includes(tag)) return; // すでに降伏済みならスキップ
    
    if (countriesData[tag]) countriesData[tag].isSurrendered = true;
    surrenderedCountries.push(tag);

    const enemyName = countriesData[tag] ? countriesData[tag].name : tag;
    const playerTag = conquerorTag || playerCountry || "SNL";   // 全土を引き取る国（CPUが占領したときはそのCPU国）
    if (mode === 'annex') {
        gameFeed(`🏴 ${enemyName} は ${(countriesData[playerTag] || {}).name || playerTag} に併合されました`, { flags: [tag, playerTag] });
    } else if (playerTag === playerCountry || !conquerorTag) {
        gamePopup(`首都が陥落したため、${enemyName} は我が国に完全降伏しました！全土を占領します！`, { title: '無条件降伏', flags: [tag] });
    } else {
        gameFeed(`🏳️ ${enemyName} は ${(countriesData[playerTag] || {}).name || playerTag} に降伏しました`, { flags: [tag, playerTag] });
    }
    const playerColor = countriesData[playerTag] ? countriesData[playerTag].color : "blue";

    // 1. マップ上のポリゴン（領土）を一括で自国色に更新
    map.eachLayer(layer => {
        if (layer.feature && layer.feature.properties && layer.feature.properties.owner === tag) {
            layer.feature.properties.owner = playerTag;
            if (layer.setStyle) {
                layer.setStyle({
                    fillColor: playerColor,
                    fillOpacity: 0.5,
                    color: "gray"
                });
            }
        }
    });

    // 2. その国の全都市データもプレイヤー国へ一括寝返り！
    citys.forEach(c => {
        if (c.owner === tag) {
            c.owner = playerTag;
        }
    });
}

let capitalMoves = { "CHN": 0 };

function tryMoveCapital(tag){
    if (capitalRelocationLock) return;
    const country = countriesData[tag];
    if(!country || tag !== "CHN" || surrenderedCountries.includes(tag)) return;

    capitalRelocationLock = true;
    try {
        const currentCapital = country.capital.name;
        let chance = 0;

        if(currentCapital === "北京市") chance = 1.00;
        else if(currentCapital === "上海市") chance = 0.95;
        else if(currentCapital === "南京市") chance = 0.70;
        else if(currentCapital === "重庆市") chance = 0.30;
        else if(currentCapital === "天津市") chance = 0.05;

        if (Math.random() > chance){
            (tag === playerCountry ? alert : showBattleToast)(country.name + " は政府崩壊により降伏しました！");
            if (!surrenderedCountries.includes(tag)) {
                surrenderCountry(tag);
                surrenderedCountries.push(tag);
            }
            return;
        }

        // ★ FIX: 遷都先候補が既に敵軍に占領されている場合はスキップして
        //   次の候補都市を選ぶようにする（以前あったはずの処理が失われていた）。
        let moveIndex = capitalMoves[tag] || 0;
        let newCapital = null;

        while (moveIndex < (country.backupcities ? country.backupcities.length : 0)) {
            const candidate = country.backupcities[moveIndex];
            moveIndex++;

            // 候補地点が今どの国の領土か判定する
            const candidateLayer = findLayerAtPoint(candidate.lat, candidate.lng);
            const candidateOwner = candidateLayer && candidateLayer.feature && candidateLayer.feature.properties
                ? candidateLayer.feature.properties.owner
                : tag; // 判定できない場合は占領されていない扱い

            if (candidateOwner === tag) {
                newCapital = candidate;
                break; // 自国領のままの候補が見つかったので採用
            }
            // 占領済みならこのまま次の候補へ（moveIndexは進んだまま継続）
        }

        capitalMoves[tag] = moveIndex;

        if (!newCapital) {
            if (!surrenderedCountries.includes(tag)) {
                surrenderCountry(tag);
                surrenderedCountries.push(tag);
            }
            return;
        }

        country.capital = newCapital;
        (tag === playerCountry ? alert : showBattleToast)(country.name + " は " + newCapital.name + " に遷都しました！");
    } finally {
        capitalRelocationLock = false;
    }
}

// リアルタイム軍隊生成
