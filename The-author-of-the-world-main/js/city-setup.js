// city-setup.js - 都市配置・補助関数
// （game.js を分割したファイル。読み込み順は index.html を参照）

// 初期設置都市生成関数
// ★ FIX(要望①②⑤): 以前は「国内の全行政区画」に都市データ(HP・兵力)を機械的に付与していたため、
//   都市のない区画にまでHPが表示される不具合の原因になっていた。
//   仕様変更: 各国は「首都＋ランダムに選んだ4区画」＝計5つだけが実在の都市(HP・兵力あり)を持つ。
//   それ以外の区画は都市データを持たない、ただの領土として扱う。
//   選出はゲームを開始する（国を選ぶ）たびに毎回ランダムに行われる。
function setupAllCitiesAndBases() {
    console.log("初期設置都市（首都＋国の大きさに応じた数のランダム都市）の選出を開始します...");

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (tag === 'DPRK' || surrenderedCountries.includes(tag)) return;

        const rootLayer = countryMapLayers[tag] || country.mapLayer;
        if (!rootLayer) return;

        // ★ 要望対応: countries.json に "cities"（固定都市リスト）がある国は、
        //   ランダム選出をせず、指定された都市だけを配置する（首都は spawnInitialCapitals 側で配置済み）。
        if (Array.isArray(country.cities) && country.cities.length > 0) {
            let placed = 0;
            country.cities.forEach(fc => {
                if (fc.lat == null || fc.lng == null) return;

                // 首都と同じ地点の都市は二重登録しない
                if (country.capital && Math.hypot(fc.lat - country.capital.lat, fc.lng - country.capital.lng) < 0.1) return;

                let layer = findLayerAtPoint(fc.lat, fc.lng, rootLayer);

                // 簡略化や地図データの都合で点が区画からはみ出す場合（香港など）は、
                // 空いている最寄りの区画で代用する
                if (!layer) layer = findNearestFreeLayer(fc.lat, fc.lng, rootLayer, 3.0);

                if (!layer) {
                    console.warn(`[固定都市] ${country.name}: ${fc.name} を置ける区画が見つかりませんでした。`);
                    return;
                }
                if (layer.cityRef) {
                    console.warn(`[固定都市] ${country.name}: ${fc.name} の区画には既に都市があるためスキップしました。`);
                    return;
                }

                registerInitialCity(layer, tag, country, fc.name, fc.lat, fc.lng, placed);
                placed++;
            });
            console.log(`${country.name}: 首都1 + 固定都市${placed} を配置しました。`);
            return;
        }

        const allLayers = [];
        const collectLayers = (layer) => {
            if (!layer) return;
            // ポリゴン単体（Leaflet Layer）を抽出
            if (layer.feature && typeof layer.getBounds === 'function') {
                allLayers.push(layer);
            }
            if (layer.eachLayer && typeof layer.eachLayer === 'function') {
                layer.eachLayer(inner => collectLayers(inner));
            }
        };
        collectLayers(rootLayer);

        // 中国などの遷都専用候補区画を除外対象として特定
        const excludedLayers = new Set();
        if (Array.isArray(country.backupcities)) {
            country.backupcities.forEach(bc => {
                const bcLayer = findLayerAtPoint(bc.lat, bc.lng, rootLayer);
                if (bcLayer) excludedLayers.add(bcLayer);
            });
        }

        // 首都の座標を取得
        const capLat = country.capital ? country.capital.lat : null;
        const capLng = country.capital ? country.capital.lng : null;

        // 候補区画のフィルタリング（首都区画および遷都候補を除外）
        const candidateLayers = allLayers.filter(layer => {
            const props = layer.feature.properties || {};
            props.owner = tag; // 所有権を設定

            // 1. フラグによる首都判定
            if (layer.cityRef || props.isCapitalArea) return false;

            // 2. 座標距離による首都重複防止判定
            const point = getPointInsideLayer(layer);
            if (!point) return false;

            if (capLat !== null && capLng !== null) {
                const distToCapital = Math.hypot(point.lat - capLat, point.lng - capLng);
                if (distToCapital < 0.1) return false; // 首都と極めて近い区画は除外
            }

            // 3. 遷都候補区画の除外
            if (excludedLayers.has(layer)) return false;

            return true;
        });

        // シャッフル（Fisher-Yates）
        for (let i = candidateLayers.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [candidateLayers[i], candidateLayers[j]] = [candidateLayers[j], candidateLayers[i]];
        }

        // ★ 要望対応: 一律4都市ではなく、国の行政区画数（＝国の大きさの目安）に応じて
        //   都市の数をスケールさせる。中国やロシアのような区画数の多い大国ほど多くの初期都市を持ち、
        //   逆にアンドラのような小国は少なくなる。これにより「大国なのに都市が少なく
        //   軍を維持できない」という不公平を解消する。
        //   区画数の6%・最低2・最大15、という目安で計算する。
        const EXTRA_CITY_RATIO = GAME_CONFIG.cities.extraCityRatio;
        const MIN_EXTRA_CITIES = GAME_CONFIG.cities.minExtraCities;
        const MAX_EXTRA_CITIES = GAME_CONFIG.cities.maxExtraCities;
        let extraCityCount = Math.max(
            MIN_EXTRA_CITIES,
            Math.min(MAX_EXTRA_CITIES, Math.round(allLayers.length * EXTRA_CITY_RATIO))
        );

        // ★ 要望対応: countries.json に "cityCount"（首都を含む合計都市数）がある国は、
        //   区画数による自動計算より優先してその数にする（首都1つぶんを引いた数がランダム都市）。
        if (Number.isInteger(country.cityCount) && country.cityCount >= 1) {
            extraCityCount = country.cityCount - 1;
        }

        // 先頭から必要数だけ選出（候補がそれより少ない場合はあるだけ選出）
        const chosenLayers = candidateLayers.slice(0, extraCityCount);

        chosenLayers.forEach((layer, index) => {
            const props = layer.feature.properties;
            const point = getPointInsideLayer(layer);
            if (!point) return;

            const areaName = props.name || props.NAME || props.nam || props.name_latin || `区画_${index + 1}`;

            registerInitialCity(layer, tag, country, areaName, point.lat, point.lng, index);
        });

        console.log(`${country.name}: 首都1 + 初期都市${chosenLayers.length} を配置しました。`);
    });

    console.log(`初期設置都市の配置が完了しました。都市の総数: ${citys.length}`);
}

// ★ FIX: 以前ここにあった2つ目の setInterval は上のブロックと完全に重複しており、
//   さらに兵力(troops)を消費せずに出撃させてしまう不具合があった（2重生成の原因）。
//   1つ目の setInterval に統合し、この重複ブロックは削除。

// 区画内の都市を種類ごとに増減させる（delta = +1 で建築 / -1 で撤去）。1区画あたり最大 maxPerArea 個
function adjustCityCount(type, delta) {
    if (!selectedLayer || !CITY_TYPES.includes(type)) return;

    const props = selectedLayer.feature.properties;
    if (props.owner !== playerCountry) {
        alert("自国の領土でのみ建築・撤去が可能です！");
        return;
    }

    const max = GAME_CONFIG.cities.maxPerArea;
    let city = selectedLayer.cityRef;

    if (delta > 0) {
        if (city && cityTotal(ensureCityModel(city)) >= max) {
            showBattleToast(`🏗️ この区画の都市は上限（${max}個）です。`);
            return;
        }
        const cost = getCityBuildCost(type);
        if (!spendMoney(playerCountry, cost)) {
            showBattleToast(`💰 お金が足りません（必要 ${cost} / 所持 ${Math.floor(getMoney(playerCountry))}）`);
            return;
        }
        buildCityAt(selectedLayer, type, playerCountry);
        city = selectedLayer.cityRef;
        showBattleToast(`🏗️ ${getCitySymbol(type)} ${getCityTypeName(type)} を建築しました（この区画 ${cityTotal(city)}/${max}）`);
    } else {
        if (!city || getCityCount(city, type) <= 0) return;
        if (cityTotal(city) === 1 && props.isCapitalArea) {
            showBattleToast("🏛️ 首都の区画の最後の都市は撤去できません。");
            return;
        }
        city.counts[type]--;
        if (cityTotal(city) === 0) {
            // 都市がなくなったら、区画は「都市のない土地」に戻る
            const idx = citys.indexOf(city);
            if (idx !== -1) citys.splice(idx, 1);
            selectedLayer.cityRef = null;
            selectedLayer.hasCity = false;
            props.hasCity = false;
        } else {
            recomputeCity(city);
        }
        showBattleToast(`🧹 ${getCitySymbol(type)} ${getCityTypeName(type)} を撤去しました`);
    }

    refreshCityVisual(selectedLayer);
    openSidePanel(selectedLayer); // パネルを開いたまま表示を更新（続けて増減できる）
}

// 区画に都市を1つ建てる（プレイヤーの建築ボタンも、CPUの建設も、これを使う）。建てられたら true
function buildCityAt(layer, type, ownerTag) {
    if (!layer || !CITY_TYPES.includes(type)) return false;
    const props = layer.feature.properties;
    const max = GAME_CONFIG.cities.maxPerArea;
    let city = layer.cityRef;
    if (city && cityTotal(ensureCityModel(city)) >= max) return false;
    if (!city) {
        // もともと都市がない行政区画: 新規に作る
        const center = layer.getBounds().getCenter();
        const areaName = props.name || props.NAME || props.nam || props.name_latin || "新規開発地区";
        city = createCityData(areaName, center.lat, center.lng, ownerTag, false, type);
        citys.push(city);
        layer.cityRef = city;
        layer.hasCity = true;
        props.hasCity = true;
    } else {
        ensureCityModel(city);
        const hadMilitary = city.counts.military > 0;
        city.counts[type] = (city.counts[type] || 0) + 1;
        if (type === 'military' && !hadMilitary) {
            // 軍事都市を新設したときは、生成ループの対象になるよう初期駐屯兵力などを設定
            const base = GAME_CONFIG.cities.military;
            city.troops = Math.max(city.troops || 0, base.troops);
            city.capacity = Math.max(city.capacity || 0, base.capacity);
            city.rate = Math.max(city.rate || 0, base.rate);
        }
        recomputeCity(city);
    }
    refreshCityVisual(layer);
    return true;
}

function getCitySymbol(type) {
    switch(type) {
        case "military": return "⚔️";
        case "industrial": return "🏭";
        case "civilian": return "🏙️";
        case "research": return "🧪";
        default: return "🏙️";
    }
}

function getCityTypeName(type) {
    switch(type) {
        case "military": return "軍事都市";
        case "industrial": return "工業都市";
        case "civilian": return "民需都市";
        case "research": return "高度研究都市";
        default: return "都市";
    }
}

function isPointInPolygon(point, vs) {
    const x = point[0], y = point[1];
    let inside = false;
    for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
        const xi = vs[i][0], yi = vs[i][1];
        const xj = vs[j][0], yj = vs[j][1];
        const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

function getPointInsideLayer(layer) {
    if (!layer || !layer.feature || !layer.feature.geometry) return null;

    const bounds = layer.getBounds();
    const center = bounds.getCenter();
    const geom = layer.feature.geometry;

    let polygons = [];
    if (geom.type === 'Polygon') {
        polygons.push(geom.coordinates[0]);
    } else if (geom.type === 'MultiPolygon') {
        geom.coordinates.forEach(poly => polygons.push(poly[0]));
    }

    const isInside = polygons.some(poly => isPointInPolygon([center.lng, center.lat], poly));
    if (isInside) return center;

    if (polygons.length > 0 && polygons[0].length > 0) {
        const firstPoint = polygons[0][0];
        return L.latLng(firstPoint[1], firstPoint[0]);
    }

    return center;
}

// ==========================================
// サイドパネル UI 制御
// ==========================================
