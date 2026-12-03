// country-select.js - 国の選択・初期首都配置
// （game.js を分割したファイル。読み込み順は index.html を参照）


// 国を選択したときに呼び出される関数
function selectCountry(tag) {
    resetTerritories();
    resetGameState();
    playerCountry = tag;
    if (typeof updateCountryPopulations === 'function') updateCountryPopulations();
    console.log("プレイヤーターゲット国家:", playerCountry);
    
    document.getElementById("countrySelectModal").style.display = "none";

    // ★ 要望対応: 国を選んだら常時表示のステータスHUDバーを表示する
    const hudBar = document.getElementById("statusHudBar");
    if (hudBar) { hudBar.dataset.owner = ""; hudBar.style.display = "block"; }

    const country = countriesData[tag];

    if (country && country.capital && country.capital.lat && country.capital.lng) {
        const layerGroup = countryMapLayers[tag] || country.mapLayer;
        if (layerGroup && typeof layerGroup.getBounds === 'function') {
            map.fitBounds(layerGroup.getBounds(), {
                animate: true,
                duration: 1.8,
                maxZoom: 7
            });
        } else {
            let zoomlevel = 7;
            if(tag === "RUS") zoomlevel = 5;

            map.flyTo([country.capital.lat, country.capital.lng], zoomlevel, {
                animate: true,
                duration: 1.8
            });
        }

        // 地図データの読み込み・隣接グラフ構築完了を待ってから首都配置と都市生成を実行
        if (allMapsLoaded && adjacencyGraphReady) {
            spawnInitialCapitals();
        } else {
            pendingCapitalSpawn = true;
        }
        gamePopup(`${country.name} (${tag}) でプレイを開始します。首都 ${country.capital.name} から国土を防衛してください！`, { title: 'ゲーム開始', flags: [tag] });
    } else {
        alert(`${tag}でプレイを開始します`);
    }
}

function findLayerAtPoint(lat, lng, rootLayer = null) {
    // 点がどの行政区画の中にあるかを、自前の多角形判定で調べる（Turf は使わない）。
    // 複数の区画にヒットしたら「面積が一番小さい（＝一番具体的な）区画」を優先する。
    const wx = L._proj.lngToX(lng), wy = L._proj.latToY(lat);
    const matches = [];

    const areaOf = (layer) => {
        if (layer._areaCache === undefined) {
            let sum = 0;
            layer.polys.forEach(poly => {
                poly.rings.forEach((ring, ri) => {
                    const a = ring.full; let s = 0;
                    for (let i = 0, n = a.length / 2, j = n - 1; i < n; j = i++) {
                        s += a[2 * j] * a[2 * i + 1] - a[2 * i] * a[2 * j + 1];
                    }
                    sum += (ri === 0 ? 1 : -1) * Math.abs(s) / 2;
                });
            });
            layer._areaCache = sum;
        }
        return layer._areaCache;
    };

    const inside = (layer) => {
        for (const poly of layer.polys) {
            const bb = poly.bbox;
            if (wx < bb[0] || wx > bb[2] || wy < bb[1] || wy > bb[3]) continue;
            let hit = false;
            for (const ring of poly.rings) {
                const a = ring.full, n = a.length / 2;
                for (let i = 0, j = n - 1; i < n; j = i++) {
                    const xi = a[2 * i], yi = a[2 * i + 1], xj = a[2 * j], yj = a[2 * j + 1];
                    if (((yi > wy) !== (yj > wy)) && (wx < (xj - xi) * (wy - yi) / (yj - yi) + xi)) hit = !hit;
                }
            }
            if (hit) return true;
        }
        return false;
    };

    const visit = (layer) => {
        if (!layer) return;
        if (layer.polys && layer.feature && layer.feature.geometry) {
            if (inside(layer)) matches.push({ layer, area: areaOf(layer) });
        }
        if (layer.eachLayer && typeof layer.eachLayer === 'function') {
            layer.eachLayer(inner => visit(inner));
        }
    };

    if (rootLayer) {
        visit(rootLayer);
    } else {
        map.eachLayer(layer => {
            if (!(layer instanceof L.TileLayer)) visit(layer);
        });
    }

    if (matches.length === 0) return null;
    matches.sort((a, b) => a.area - b.area);
    return matches[0].layer;
}

function spawnInitialCapitals() {
    console.time("首都配置(spawnInitialCapitals)");
    console.log("初期首都の配置を開始します...");

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (tag === 'DPRK') return;
        if (!country.capital || !country.capital.lat || !country.capital.lng) return;

        const lat = country.capital.lat;
        const lng = country.capital.lng;
        const cityName = country.capital.name + "(首都)";

        const rootLayer = countryMapLayers[tag] || country.mapLayer;
        let targetLayer = findLayerAtPoint(lat, lng, rootLayer);

        if (!targetLayer) {
            let bestLayer = null;
            let bestDistance = Infinity;
            const collectCandidates = (layer) => {
                if (!layer) return;
                if (layer.feature && typeof layer.getBounds === 'function') {
                    const center = layer.getBounds().getCenter();
                    const dx = center.lat - lat;
                    const dy = center.lng - lng;
                    const distance = Math.sqrt(dx * dx + dy * dy);
                    if (distance < bestDistance) {
                        bestDistance = distance;
                        bestLayer = layer;
                    }
                }
                if (layer.eachLayer && typeof layer.eachLayer === 'function') {
                    layer.eachLayer(inner => collectCandidates(inner));
                }
            };
            collectCandidates(rootLayer);
            if (bestLayer && bestDistance < 5.0) {
                targetLayer = bestLayer;
            }
        }

        if (targetLayer) {
            const baseColor = country.color || "blue";
            
            // 区画のプロパティを初期化＆所有権を書き込み
            if (!targetLayer.feature) targetLayer.feature = {};
            if (!targetLayer.feature.properties) targetLayer.feature.properties = {};
            
            targetLayer.feature.properties.owner = tag;
            targetLayer.feature.properties.originalOwner = tag;
            targetLayer.feature.properties.isCapitalArea = true;
            targetLayer.feature.properties.capitalCountry = tag;
            targetLayer.feature.properties.capitalName = country.capital.name;

            // マーカー配置
            if (targetLayer.cityMarker) {
                map.removeLayer(targetLayer.cityMarker);
            }

            const marker = L.circle([lat, lng], { color: baseColor, radius: 600, fillOpacity: 0.8 }).addTo(map);
            marker.bindPopup(`<b>${cityName}</b><br><span>所有国: ${tag}</span>`);

            targetLayer.hasCity = true;
            targetLayer.cityMarker = marker;

            // 都市リストへの登録
            const existingIndex = citys.findIndex(c => c.name === cityName);
            const capitalData = { 
                name: cityName, 
                lat: lat, 
                lng: lng, 
                hp: GAME_CONFIG.cities.hpPerCity,
                owner: tag, 
                type: "military", 
                isMilitaryBase: true,
                isInitialCity: true, // ★ FIX(バグ6対応): 初期設置都市の目印
                troops: GAME_CONFIG.cities.capital.troops,
                capacity: GAME_CONFIG.cities.capital.capacity, // ★ FIX(バグ1対応): 兵力回復の上限
                rate: GAME_CONFIG.cities.capital.rate          // ★ FIX(バグ1対応): 兵力回復速度（/分）
            };

            if (existingIndex !== -1) {
                citys[existingIndex] = capitalData;
            } else {
                citys.push(capitalData);
            }

            // ★ FIX: layer側からも直接 city データを参照できるようにする
            //   （首都は独自座標で登録されるため、bounds中心からの座標検索だとズレて
            //    「軍事都市として認識されない」バグの原因になっていた）
            targetLayer.cityRef = capitalData;

            // ★ 要望対応: 首都の区画は config.js の capitalStart に従って都市を複数持つ（HPは都市数ぶん硬くなる）
            applyCityComposition(capitalData, GAME_CONFIG.cities.capitalStart);
            refreshCityVisual(targetLayer);
        }
    });

    // 首都配置完了後に全都市生成へ進む
    console.timeEnd("首都配置(spawnInitialCapitals)");
    console.time("初期都市選出(setupAllCitiesAndBases)");
    setupAllCitiesAndBases();
    console.timeEnd("初期都市選出(setupAllCitiesAndBases)");
}
