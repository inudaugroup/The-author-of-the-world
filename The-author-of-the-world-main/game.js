let selectedLayer = null;
let selectedLat = null;
let selectedLng = null;
let countriesData = {};
let initialCountriesData = {};
let countryMapLayers = {};
let surrenderedCountries = [];
let playerCountry = null;
let allMapsLoaded = false;
let adjacencyGraphReady = false; // ★ 隣接グラフ構築（分割実行）の完了フラグ
let pendingCapitalSpawn = false;
let capitalsSpawned = false;
let capitalRelocationLock = false;
let industrialCityCounts = {}; // 工業都市カウント用
let isAttackSelecting = false; // 攻撃モードフラグ
let attackTargetLayer = null;  // 攻撃対象の区画
let warDeclaredCountries = []; // すでに宣戦布告（戦争中）の国リスト
let activeArmies = [];
let isMoveSelecting = false; // 移動選択フラグ
let moveSourceCity = null;   // 移動元の都市
let attackSourceCities = []; // ★ FIX(要望③): 攻撃に使う複数の軍事都市を保持するリスト
let moveTroopCount = 0; // ★ 要望対応: 移動時にスライダーで指定した兵力数を保持
let activeAdvances = []; // ★ Phase2: 進軍中の部隊リスト
let advanceIdCounter = 0;
let isChoosingTarget = false;   // ★ 都市を先に選んだあと、攻撃先の敵領土を選んでいる状態
let ctrlHeld = false;           // ★ Ctrl(Cmd)キーが押されている間は範囲選択モード
let draggingDisabledByCtrl = false;
const cityVisualLayers = new Set(); // ★ 地図上に「アイコン＋数」のラベルを出している区画
let infoPanelLayer = null;      // ★ サイドパネルに都市情報を表示中の区画（1秒ごとに更新）
let straightAdvanceMode = false; // ★ 要望対応: Sキーで切り替える「直進モード」（OFF=自国領優先ルート）

// 国を選択したときに呼び出される関数
function selectCountry(tag) {
    resetTerritories();
    resetGameState();
    playerCountry = tag;
    console.log("プレイヤーターゲット国家:", playerCountry);
    
    document.getElementById("countrySelectModal").style.display = "none";

    // ★ 要望対応: 国を選んだら常時表示のステータスHUDバーを表示する
    const hudBar = document.getElementById("statusHudBar");
    if (hudBar) hudBar.style.display = "block";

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
        alert(`${country.name} (${tag}) でプレイを開始します。首都 ${country.capital.name} から国土を防衛してください！`);
    } else {
        alert(`${tag}でプレイを開始します`);
    }
}

function findLayerAtPoint(lat, lng, rootLayer = null) {
    // ★ FIX: 以前は layer.getBounds().contains() というバウンディングボックス
    //   （外接矩形）の判定だけを使っていたため、面積の大きい隣接区画（内モンゴル等）の
    //   矩形が小さい区画（北京）の座標を偶然含んでしまい、誤って先にマッチする
    //   バグの原因になっていた。turf.booleanPointInPolygon で正確な多角形の内外判定に変更し、
    //   複数の区画にヒットした場合は「一番面積が小さい（＝一番具体的な）区画」を優先する。
    const point = turf.point([lng, lat]);
    let matches = [];

    const visit = (layer) => {
        if (!layer) return;
        if (layer.feature && layer.feature.geometry) {
            try {
                // ★ 軽量化: この関数は初期配置時に同じ区画に対して何度も呼ばれるため、
                //   toGeoJSON() や面積計算の結果を都度使い回してGeoJSON変換のやり直しを防ぐ
                if (!layer._geoJsonCache) {
                    layer._geoJsonCache = layer.toGeoJSON();
                }
                const geo = layer._geoJsonCache;
                const geomType = geo.geometry && geo.geometry.type;
                if (geomType === 'Polygon' || geomType === 'MultiPolygon') {
                    if (turf.booleanPointInPolygon(point, geo)) {
                        if (layer._areaCache === undefined) {
                            layer._areaCache = turf.area(geo);
                        }
                        matches.push({ layer, area: layer._areaCache });
                    }
                }
            } catch (e) {}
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

const map = L.map('map', {
    worldCopyJump: false,
    minZoom: 3,
    preferCanvas: true // ★ 軽量化: SVGではなくCanvas描画にし、ズーム時の再描画負荷を大幅に下げる
}).setView([46.97, 142.73], 7);

map.setMaxBounds([
    [-90, -180],
    [90, 180]
]);

L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors Leaflet.com'
}).addTo(map);

function resetMapLayer(layer) {
    if (!layer.feature || !layer.feature.properties) return;
    const props = layer.feature.properties;
    if (props.originalOwner) {
        props.owner = props.originalOwner;
    }
    if (props.ownerColor) {
        layer.setStyle && layer.setStyle({ fillColor: props.ownerColor, fillOpacity: 0.5, color: 'gray' });
    } else {
        layer.setStyle && layer.setStyle({ fillColor: 'gray', fillOpacity: 0.5, color: 'gray' });
    }
    delete props.isCapitalArea;
    delete props.capitalCountry;
    delete props.capitalName;
    delete layer.hasCity;
    delete layer.cityRef; // ★ FIX: リセット時に古い都市データへの参照が残らないようにする
    if (layer.cityMarker) {
        map.removeLayer(layer.cityMarker);
        layer.cityMarker = null;
    }
    if (layer.cityLabel) {
        map.removeLayer(layer.cityLabel);
        layer.cityLabel = null;
    }
    layer._labelHtml = null;
    layer._popupHtml = null;
    cityVisualLayers.delete(layer);
}

function filterSnlPolygons(geojson) {
    if (!geojson || !Array.isArray(geojson.features)) return geojson;

    const sakhalinBounds = {
        minLon: 141.0,
        maxLon: 145.5,
        minLat: 45.8,
        maxLat: 54.6
    };

    const polygonIsValid = polygon => {
        const coords = polygon.flat();
        if (!coords.length) return false;

        const lons = coords.map(pt => pt[0]);
        const lats = coords.map(pt => pt[1]);
        const minLon = Math.min(...lons);
        const maxLon = Math.max(...lons);
        const minLat = Math.min(...lats);
        const maxLat = Math.max(...lats);

        const overlapsBox = minLon <= sakhalinBounds.maxLon && maxLon >= sakhalinBounds.minLon && minLat <= sakhalinBounds.maxLat && maxLat >= sakhalinBounds.minLat;
        if (!overlapsBox) return false;

        const centroidLon = lons.reduce((sum, v) => sum + v, 0) / lons.length;
        const centroidLat = lats.reduce((sum, v) => sum + v, 0) / lats.length;
        return centroidLon >= sakhalinBounds.minLon && centroidLon <= sakhalinBounds.maxLon && centroidLat >= sakhalinBounds.minLat && centroidLat <= sakhalinBounds.maxLat;
    };

    const normalizeFeature = feature => {
        if (!feature.geometry) return null;
        const geom = feature.geometry;
        if (geom.type === 'MultiPolygon') {
            const filtered = geom.coordinates
                .map(polygon => polygon.filter(ring => ring && ring.length > 0))
                .filter(polygon => polygonIsValid(polygon));
            if (filtered.length === 0) return null;
            return {
                ...feature,
                geometry: {
                    ...geom,
                    coordinates: filtered
                }
            };
        }
        if (geom.type === 'Polygon') {
            if (!polygonIsValid(geom.coordinates)) return null;
            return feature;
        }
        return null;
    };

    return {
        ...geojson,
        features: geojson.features
            .map(normalizeFeature)
            .filter(Boolean)
    };
}

function resetTerritories() {
    map.eachLayer(layer => {
        if (layer instanceof L.TileLayer) return;
        if (layer.eachLayer && typeof layer.eachLayer === 'function') {
            layer.eachLayer(inner => resetMapLayer(inner));
            return;
        }
        if (layer.feature && layer.feature.properties) {
            resetMapLayer(layer);
        }
    });
}

function resetGameState() {
    selectedLayer = null;
    selectedLat = null;
    selectedLng = null;
    surrenderedCountries = [];
    capitalRelocationLock = false;
    capitalMoves = { "CHN": 0 };
    industrialCityCounts = {};
    citys = [];
    isAttackSelecting = false;
    isChoosingTarget = false;
    hideTargetNoticeBar();
    infoPanelLayer = null;
    attackTargetLayer = null;
    attackSourceCities = []; // ★ FIX(要望③): ゲームリセット時に複数選択リストもクリア
    // ★ Phase4対応: 地図のパン操作を元に戻し、範囲選択の矩形も消す
    if (typeof map !== 'undefined' && map.dragging) map.dragging.enable();
    if (typeof dragSelectRectangleLayer !== 'undefined' && dragSelectRectangleLayer) {
        map.removeLayer(dragSelectRectangleLayer);
        dragSelectRectangleLayer = null;
    }
    isMoveSelecting = false;
    moveSourceCity = null; // ★ FIX(バグ1・2対応): 移動選択の状態もリセット
    moveTroopCount = 0;
    // ★ Phase2: 進軍中の部隊とそのマーカーもクリア
    if (typeof activeAdvances !== 'undefined') {
        activeAdvances.forEach(a => {
            if (a.marker) map.removeLayer(a.marker);
            if (a.arrowLine) map.removeLayer(a.arrowLine);
            if (a.arrowHead) map.removeLayer(a.arrowHead);
        });
        activeAdvances = [];
    }
    const moveNoticeBar = document.getElementById("moveNoticeBar");
    if (moveNoticeBar) moveNoticeBar.style.display = "none";
    countriesData = JSON.parse(JSON.stringify(initialCountriesData));

    map.eachLayer(layer => {
        if (layer instanceof L.TileLayer) return;
        if (layer.eachLayer && typeof layer.eachLayer === 'function') {
            layer.eachLayer(inner => resetMapLayer(inner));
            return;
        }
        if (layer.feature && layer.feature.properties) {
            resetMapLayer(layer);
        }
    });
}

let citys = [];

// ==========================================
// 読み込み進行バー（debuglog.js の LoadProgress に進み具合を伝える。debuglog.js が無くてもゲームは動く）
//   0〜5%: 国データ / 5〜70%: 各国の地図 / 70〜97%: 隣接グラフ / 100%: 完了
// ==========================================
function loadProgress(percent, label) {
    try {
        if (typeof window !== 'undefined' && window.LoadProgress) window.LoadProgress.set(percent, label);
    } catch (e) {}
}
function loadProgressDone() {
    try {
        if (typeof window !== 'undefined' && window.LoadProgress) window.LoadProgress.done();
    } catch (e) {}
}
function loadProgressFail(message) {
    try {
        if (typeof window !== 'undefined' && window.LoadProgress) window.LoadProgress.fail(message);
    } catch (e) {}
}
// 隣接グラフ構築の中での進み具合（0〜1）を、全体の 70〜97% に割り当てる
function graphProgress(ratio, label) {
    loadProgress(70 + 27 * Math.max(0, Math.min(1, ratio)), label);
}

const loadStartedAt = (typeof performance !== 'undefined') ? performance.now() : Date.now();
function loadElapsedMs() {
    return Math.round(((typeof performance !== 'undefined') ? performance.now() : Date.now()) - loadStartedAt);
}

// GeoJSONデータ読み込み
loadProgress(1, '国データを取得中…');
fetch('data/countries.json')
    .then(res => res.json())
    .then(countries => {
        initialCountriesData = JSON.parse(JSON.stringify(countries));
        delete initialCountriesData['DPRK'];
        countriesData = JSON.parse(JSON.stringify(initialCountriesData));

        const totalMaps = Object.keys(countriesData).length;
        let mapsDone = 0;
        console.log(`[load] countries.json: ${totalMaps} countries (${loadElapsedMs()} ms)`);
        loadProgress(5, `地図を読み込み中 0/${totalMaps}`);

        const loadPromises = Object.entries(countriesData).map(([tag, country]) => {
            return fetch(country.map)
                .then(res => res.ok ? res.json() : null)
                .then(data => {
                    if (!data || !data.features) return;
                    const tCountry = (typeof performance !== 'undefined') ? performance.now() : Date.now();
                    
                    if (tag === 'SNL') {
                        data = filterSnlPolygons(data);
                    }

                    // ★ 軽量化: 海岸線などの精密すぎる頂点を間引く。
                    //   表示にも隣接判定にも効くので、読み込み直後の1回だけ実行しておく。
                    try {
                        data = turf.simplify(data, { tolerance: 0.005, highQuality: false, mutate: true });
                    } catch (e) {
                        console.warn(`${tag} の簡略化に失敗しました。元データのまま使用します。`, e);
                    }

                    data.features.forEach(feature => {
                        if (!feature.properties) feature.properties = {};
                        feature.properties.owner = tag;
                        feature.properties.originalOwner = tag;
                        feature.properties.ownerColor = country.color;
                    });

                    try {
                        const layerGroup = L.geoJSON(data, {
                            style: {
                                color: "gray",
                                weight: 1,
                                fillColor: country.color,
                                fillOpacity: 0.5
                            },
                            onEachFeature: function(feature, layer){
                                const props = feature.properties || {};
                                if (country.capital && country.capital.lat && country.capital.lng) {
                                    try {
                                        if (layer.getBounds && layer.getBounds().contains([country.capital.lat, country.capital.lng])) {
                                            props.isCapitalArea = true;
                                            props.capitalCountry = tag;
                                            props.capitalName = country.capital.name;
                                        }
                                    } catch (e) {}
                                }

                                // ★ クリック時にサイドパネルを開く
                                layer.on('click', function(e){
                                    selectedLayer = layer;
                                    selectedLat = e.latlng.lat;
                                    selectedLng = e.latlng.lng;

                                    const menu = document.getElementById("actionMenu");
                                    if (menu) menu.style.display = "none";

                                    openSidePanel(layer);
                                });
                            } // ← onEachFeature はここで正しく閉じる！
                        }).addTo(map);
                        country.mapLayer = layerGroup;
                        countryMapLayers[tag] = layerGroup;
                    } catch (err) {
                        console.error('L.geoJSON エラー:', tag, err);
                    }

                    const tNow = (typeof performance !== 'undefined') ? performance.now() : Date.now();
                    console.log(`[load] map ${tag}: ${data.features.length} features, simplify+render ${Math.round(tNow - tCountry)} ms`);
                })
                .catch(err => {
                    console.error(`[load] map ${tag} failed:`, err);
                })
                .finally(() => {
                    mapsDone++;
                    loadProgress(5 + 65 * mapsDone / totalMaps, `地図を読み込み中 ${mapsDone}/${totalMaps}（${country.name || tag}）`);
                });
        });

        Promise.all(loadPromises).then(() => {
            allMapsLoaded = true;
            console.log(`[load] all maps loaded (${loadElapsedMs()} ms since start)`);
            graphProgress(0, '隣接関係を調べています…');
            // ★ 変更: 隣接グラフ構築は重いので、途中でブラウザに制御を返しながら
            //   分割実行する（完全に固まって見えるのを防ぐ）。完了後にPromiseが解決する。
            buildAdjacencyGraph().then(() => {
                adjacencyGraphReady = true;
                console.log(`[load] adjacency graph ready (${loadElapsedMs()} ms since start)`);

                // ★ 要望対応: 隣接グラフ構築ログが出て準備が整うまで、
                //   国選択ボタンを表示せず読み込み中表示のままにする
                const loadingIndicator = document.getElementById("worldLoadingIndicator");
                const btnContainer = document.getElementById("countryBtnContainer");
                loadProgress(100, '準備完了');
                loadProgressDone();
                if (loadingIndicator) loadingIndicator.style.display = "none";
                if (btnContainer) btnContainer.style.display = "";

                if (pendingCapitalSpawn) {
                    spawnInitialCapitals();
                    pendingCapitalSpawn = false;
                }
            }).catch(err => {
                console.error('[load] adjacency graph failed:', err);
                loadProgressFail('隣接グラフの作成に失敗しました。「ログを見る」で原因を確認してください。');
            });
        });
    })
    .catch(err => {
        console.error('[load] failed to load world data:', err);
        loadProgressFail('国データの読み込みに失敗しました。「ログを見る」で原因を確認してください。');
    });

// ==========================================
// 隣接グラフの構築（HOI4風：隣接ベースの占領・経路自動攻撃の土台）
//    Turf.js を使って、全ての行政区画ポリゴンのうち「境界を共有している」
//    もの同士を隣接とみなし、layer._adjacentLayers に相互参照を持たせる。
//    バウンディングボックスでの事前フィルタで計算量を抑える。
// ==========================================
let allWorldLayers = [];

function yieldToBrowser() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

async function buildAdjacencyGraph() {
    console.time("隣接グラフ構築");
    allWorldLayers = [];

    Object.values(countryMapLayers).forEach(rootLayer => {
        const collect = (layer) => {
            if (!layer) return;
            if (layer.feature) allWorldLayers.push(layer);
            if (layer.eachLayer && typeof layer.eachLayer === 'function') {
                layer.eachLayer(inner => collect(inner));
            }
        };
        collect(rootLayer);
    });

    allWorldLayers.forEach(layer => { layer._adjacentLayers = []; });

    // ==========================================
    // ★ 軽量化: 以前は全ペアを総当たりし、各ペアで toGeoJSON() と
    //   turf.booleanIntersects() を呼んでいたため区画数が増えるとページが固まっていた。
    //   代わりに「境界の頂点を格子状に量子化して共有しているか」で隣接を判定する。
    //   計算量が O(N^2) から実質 O(総頂点数) に下がり、Turfの重い幾何演算も不要になる。
    //   ★ さらに、重いループの合間に await yieldToBrowser() を挟み、タブが完全に
    //   固まって見える（DevToolsすら反応しなくなる）のを防ぐ。
    // ==========================================
    const PRECISION = 1000; // 座標の量子化精度（小数第3位＝約100m単位で一致とみなす）
    const cellToLayers = new Map();

    const addVertexKey = (key, index) => {
        let arr = cellToLayers.get(key);
        if (!arr) {
            arr = [];
            cellToLayers.set(key, arr);
        }
        if (arr[arr.length - 1] !== index) arr.push(index);
    };

    const rawVertexLists = []; // レイヤーごとの全頂点（第2段階のサンプリング用に一時保持）

    const collectLatLngs = (latlngs, index) => {
        for (let k = 0; k < latlngs.length; k++) {
            const item = latlngs[k];
            if (Array.isArray(item)) {
                collectLatLngs(item, index);
            } else if (item && typeof item.lat === 'number') {
                const qLat = Math.round(item.lat * PRECISION);
                const qLng = Math.round(item.lng * PRECISION);
                // 量子化の境目で取りこぼさないよう、周囲1マスも登録する
                for (let dx = -1; dx <= 1; dx++) {
                    for (let dy = -1; dy <= 1; dy++) {
                        addVertexKey((qLat + dx) + "_" + (qLng + dy), index);
                    }
                }
                rawVertexLists[index].push(item);
            }
        }
    };

    for (let i = 0; i < allWorldLayers.length; i++) {
        const layer = allWorldLayers[i];
        rawVertexLists[i] = [];
        if (typeof layer.getLatLngs === 'function') {
            try {
                collectLatLngs(layer.getLatLngs(), i);
            } catch (e) {
                // 座標を取得できない図形は隣接判定の対象外
            }
        }

        // ★ 第2段階で使う「間引いた頂点リスト」を作っておく（最大150点程度に抑える）
        const MAX_SAMPLE = 150;
        const verts = rawVertexLists[i];
        if (verts.length <= MAX_SAMPLE) {
            layer._sampledVertices = verts;
        } else {
            const step = verts.length / MAX_SAMPLE;
            const sampled = [];
            for (let s = 0; s < MAX_SAMPLE; s++) {
                sampled.push(verts[Math.floor(s * step)]);
            }
            layer._sampledVertices = sampled;
        }
        rawVertexLists[i] = null; // 不要になったので解放

        if (i % 10 === 9) {
            graphProgress(0.40 * i / allWorldLayers.length, `隣接関係を調べています… ${i + 1}/${allWorldLayers.length}`);
            await yieldToBrowser();
        }
    }
    console.log(`[graph] vertices collected for ${allWorldLayers.length} districts (${loadElapsedMs()} ms since start)`);
    graphProgress(0.40, '隣接関係を計算しています…');

    // 同じ格子を共有している区画同士を隣接として登録する
    const linked = new Set();
    {
        let count = 0;
        for (const indices of cellToLayers.values()) {
            if (indices.length >= 2) {
                for (let a = 0; a < indices.length; a++) {
                    for (let b = a + 1; b < indices.length; b++) {
                        const i = indices[a], j = indices[b];
                        const key = i < j ? i + "_" + j : j + "_" + i;
                        if (linked.has(key)) continue;
                        linked.add(key);
                        allWorldLayers[i]._adjacentLayers.push(allWorldLayers[j]);
                        allWorldLayers[j]._adjacentLayers.push(allWorldLayers[i]);
                    }
                }
            }
            count++;
            if (count % 200 === 0) await yieldToBrowser();
        }
    }

    console.log(`隣接グラフの構築（第1段階・高速判定）: 区画数=${allWorldLayers.length}, 隣接ペア=${linked.size}`);

    // ==========================================
    // ★ 第2段階（精度補完）: 実際の地図データは国境を挟んで頂点がぴったり
    //   重ならないことが多く、頂点ハッシュだけでは隣接が抜け落ちることがあった
    //  （内陸なのに「陸路が無い」と誤判定される原因）。
    //   そこで、バウンディングボックスが近い「まだ隣接と判定されていない」ペアだけに絞り、
    //   多少のズレ（数km）を許容するバッファ付きの正確な判定で補完する。
    //   対象ペアを絞り込んでいるので、全ペアにTurfを使うより大幅に軽い。
    // ==========================================
    const boundsCache = allWorldLayers.map(layer => {
        try { return layer.getBounds(); } catch (e) { return null; }
    });
    const BUFFER_KM = 3; // 境界のズレとして許容する距離（km）
    const BBOX_PAD_DEG = 0.08; // ざっくりとした事前フィルタ（これより離れていれば確実に隣接ではない）
    let secondPassLinks = 0;

    // ★ 軽量化: 全ペアを総当たり(O(N^2))で比較するのではなく、空間グリッドに区画を
    //   振り分けて「近いセルにいる区画同士」だけを候補にする（実質O(N)に近づく）。
    //   区画数が多い国（ロシア・中国・インド等）が増えても破綻しにくくなる。
    const CELL_DEG = 2; // グリッドセルのサイズ（度）
    const grid = new Map();
    const addToGrid = (index, bounds) => {
        const minLat = Math.floor(bounds.getSouth() / CELL_DEG);
        const maxLat = Math.floor(bounds.getNorth() / CELL_DEG);
        const minLng = Math.floor(bounds.getWest() / CELL_DEG);
        const maxLng = Math.floor(bounds.getEast() / CELL_DEG);
        for (let la = minLat; la <= maxLat; la++) {
            for (let lo = minLng; lo <= maxLng; lo++) {
                const key = la + "_" + lo;
                let arr = grid.get(key);
                if (!arr) { arr = []; grid.set(key, arr); }
                arr.push(index);
            }
        }
    };
    for (let i = 0; i < allWorldLayers.length; i++) {
        if (boundsCache[i]) addToGrid(i, boundsCache[i]);
    }
    graphProgress(0.50, '国境のズレを補正しています…');
    await yieldToBrowser();

    const candidatePairs = new Set();
    {
        let count = 0;
        for (const indices of grid.values()) {
            for (let a = 0; a < indices.length; a++) {
                for (let b = a + 1; b < indices.length; b++) {
                    const i = indices[a], j = indices[b];
                    candidatePairs.add(i < j ? i + "_" + j : j + "_" + i);
                }
            }
            count++;
            if (count % 200 === 0) await yieldToBrowser();
        }
    }

    // ★ 最終安全策: 何らかの理由で候補ペアが異常に膨れ上がった場合、フリーズを避けるため
    //   第2段階（ズレ補完）そのものをスキップする。多少の隣接漏れより固まる方が致命的なため。
    const MAX_CANDIDATE_PAIRS = 20000;
    if (candidatePairs.size > MAX_CANDIDATE_PAIRS) {
        console.warn(`隣接グラフ第2段階: 候補ペアが${candidatePairs.size}件と多すぎるためスキップします（フリーズ防止）`);
        console.log(`隣接グラフの構築が完了しました（区画数: ${allWorldLayers.length}, 隣接ペア合計: ${linked.size}）`);
        console.timeEnd("隣接グラフ構築");
        return;
    }

    // ★ 致命的な軽量化: 以前はここで候補ペアごとに turf.buffer + turf.booleanIntersects
    //   （Turfの中でも特に重い幾何演算）を毎回実行しており、これが62秒という
    //   フリーズの直接原因だった。Turfを使わず、間引いた頂点同士の単純な距離計算
    //   （ハバーサイン公式）に置き換える。頂点数を最大150点に抑えてあるので、
    //   1ペアあたりの計算量も小さく、しかも早期終了（1つでも近い頂点が見つかれば打ち切り）する。
    const EARTH_RADIUS_KM = 6371;
    const haversineKm = (lat1, lng1, lat2, lng2) => {
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLng = (lng2 - lng1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
        return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };

    const isWithinBuffer = (layerA, layerB) => {
        const vertsA = layerA._sampledVertices || [];
        const vertsB = layerB._sampledVertices || [];
        for (let a = 0; a < vertsA.length; a++) {
            const va = vertsA[a];
            for (let b = 0; b < vertsB.length; b++) {
                const vb = vertsB[b];
                // ざっくり緯度経度差で足切りしてから正確な距離を計算する（haversine呼び出し回数を減らす）
                if (Math.abs(va.lat - vb.lat) > 0.1 || Math.abs(va.lng - vb.lng) > 0.1) continue;
                if (haversineKm(va.lat, va.lng, vb.lat, vb.lng) <= BUFFER_KM) return true;
            }
        }
        return false;
    };

    const candidateArray = Array.from(candidatePairs);
    for (let idx = 0; idx < candidateArray.length; idx++) {
        const key = candidateArray[idx];

        if (!linked.has(key)) {
            const parts = key.split("_");
            const i = parseInt(parts[0], 10);
            const j = parseInt(parts[1], 10);
            const boundsA = boundsCache[i];
            const boundsB = boundsCache[j];

            if (boundsA && boundsB && boundsA.pad(BBOX_PAD_DEG).intersects(boundsB)) {
                if (isWithinBuffer(allWorldLayers[i], allWorldLayers[j])) {
                    linked.add(key);
                    allWorldLayers[i]._adjacentLayers.push(allWorldLayers[j]);
                    allWorldLayers[j]._adjacentLayers.push(allWorldLayers[i]);
                    secondPassLinks++;
                }
            }
        }

        if (idx % 200 === 199) {
            graphProgress(0.55 + 0.45 * idx / candidateArray.length, `国境のズレを補正しています… ${idx + 1}/${candidateArray.length}`);
            await yieldToBrowser();
        }
    }
    graphProgress(1, '隣接グラフの仕上げ中…');

    console.log(`隣接グラフの構築（第2段階・補完）: 候補ペア=${candidatePairs.size}, 追加された隣接ペア=${secondPassLinks}`);
    console.log(`隣接グラフの構築が完了しました（区画数: ${allWorldLayers.length}, 隣接ペア合計: ${linked.size}）`);
    console.timeEnd("隣接グラフ構築");
}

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

    refreshCityVisual(targetLayer); // 占領したら都市マーカーの色とラベルも新しい持ち主に合わせる

    // ★ 5. 首都占領判定 → 正しい引数で surrenderCountry を実行！
    if (props.isCapitalArea && oldOwner !== newOwnerTag) {
        surrenderCountry(oldOwner); // 敵国タグ（oldOwner）だけを渡して発動！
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

function surrenderCountry(tag){
    if (surrenderedCountries.includes(tag)) return; // すでに降伏済みならスキップ
    
    if (countriesData[tag]) countriesData[tag].isSurrendered = true;
    surrenderedCountries.push(tag);

    const enemyName = countriesData[tag] ? countriesData[tag].name : tag;
    alert(`【無条件降伏】\n首都が陥落したため、${enemyName} は我が国に完全降伏しました！全土を占領します！`);

    const playerTag = playerCountry || "SNL";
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
            alert(country.name + " は政府崩壊により降伏しました！");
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
        alert(country.name + " は " + newCapital.name + " に遷都しました！");
    } finally {
        capitalRelocationLock = false;
    }
}

// リアルタイム軍隊生成

// ==========================================
// 1. リアルタイム軍隊生成（軍事都市のみから生成）
// ==========================================
const ARMY_COST_MANPOWER = GAME_CONFIG.army.costManpower;
const TRAINING_SPEED = GAME_CONFIG.army.trainingSpeed;

setInterval(() => {
    if (!countriesData || Object.keys(countriesData).length === 0) return;

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (surrenderedCountries.includes(tag)) return;

        // ★ type === 'military' または専用軍事都市（isDedicatedMilitary）の都市のみを抽出
        const myMilitaryCities = citys.filter(c => c.owner === tag && (cityHasType(c, 'military') || c.isDedicatedMilitary));
        if (myMilitaryCities.length === 0) return; 

        // ★ 要望対応: 民需都市が無く人口が0の国は、そもそも軍を生成できないようにする
        if ((country.population || 0) <= 0) return;

        if (!country.manpower) country.manpower = 0;
        country.manpower += myMilitaryCities.reduce((sum, c) => sum + Math.max(1, getCityCount(c, 'military')), 0) * GAME_CONFIG.army.manpowerPerMilitaryCity; 

        if (!country.trainingProgress) country.trainingProgress = 0;
        country.trainingProgress += TRAINING_SPEED;

        if (country.manpower >= ARMY_COST_MANPOWER && country.trainingProgress >= 100) {
            country.manpower -= ARMY_COST_MANPOWER;
            country.trainingProgress = 0; 

            const spawnCity = myMilitaryCities[Math.floor(Math.random() * myMilitaryCities.length)];
            
            if (spawnCity.troops >= 1000) {
                spawnCity.troops -= 1000; // 兵力を正しく消費
                if (typeof createArmy === 'function') {
                    createArmy(spawnCity.lat, spawnCity.lng, tag, ARMY_COST_MANPOWER);
                }
            }
        }
    });
}, 1000);

// ==========================================
// 2. 都市の兵力自動回復（バグ1対応）
//    以前は capacity / rate というデータだけ存在し、実際に兵力を回復させる
//    処理が一切無かったため「一度0になった軍事都市は二度と兵力を持てない」
//    状態になっていた。ここで毎秒 rate(名/分) 分だけ troops を capacity まで回復させる。
// ==========================================
setInterval(() => {
    if (!citys || citys.length === 0) return;

    citys.forEach(city => {
        if (surrenderedCountries.includes(city.owner)) return;
        const capacity = city.capacity || 1000;
        const ratePerMinute = city.rate || 100;
        const ratePerSecond = ratePerMinute / 60;

        if ((city.troops || 0) < capacity) {
            city.troops = Math.min(capacity, Math.floor((city.troops || 0) + ratePerSecond));
        }
    });
}, 1000);

// ==========================================
// 3. 人口・物資供給システム（要望対応）
//    - 人口 = 民需都市の数 × 固定値（即時反映、時間経過での自然増加なし）
//    - 物資 = 工業都市1つにつき毎秒+5生産
//    - 必要物資 = 人口 × 1
//    - 供給率(%) = 生産 ÷ 必要量 × 100（上限100%）
//    - 供給率が100%未満だと経済不況：都市HPが減少し、人口の実効値（生産効率）も落ちる
// ==========================================
const POP_PER_CIVILIAN_CITY = GAME_CONFIG.economy.popPerCivilianCity; // 民需都市1つあたりの人口
const SUPPLY_PER_INDUSTRIAL_CITY = GAME_CONFIG.economy.supplyPerIndustrialCity; // 工業都市1つあたりの毎秒物資生産量
const SUPPLY_PER_POPULATION = GAME_CONFIG.economy.supplyPerPopulation; // 人口1人あたりに必要な物資量

setInterval(() => {
    if (!countriesData || Object.keys(countriesData).length === 0) return;

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (surrenderedCountries.includes(tag)) return;

        const myCities = citys.filter(c => c.owner === tag);
        // ★ 区画ごとに種類別の都市数を持つので、その合計を数える
        const civilianCount = myCities.reduce((sum, c) => sum + getCityCount(c, 'civilian'), 0);
        const industrialCount = myCities.reduce((sum, c) => sum + getCityCount(c, 'industrial'), 0);

        if (country.populationEfficiency === undefined) country.populationEfficiency = 1.0;

        // 人口は民需都市の数×固定値（生産効率を掛けたものが実際の人口）
        country.population = Math.floor(civilianCount * POP_PER_CIVILIAN_CITY * country.populationEfficiency);

        const production = industrialCount * SUPPLY_PER_INDUSTRIAL_CITY;
        const required = country.population * SUPPLY_PER_POPULATION;
        const supplyRatio = required > 0 ? Math.min(100, (production / required) * 100) : 100;

        country.supplyRatio = supplyRatio;
        country.militaryPower = myCities.reduce((sum, c) => sum + (c.troops || 0), 0);

        if (supplyRatio < 100) {
            // 経済不況：生産効率が徐々に低下（人口の生産が減る）
            country.populationEfficiency = Math.max(0.3, country.populationEfficiency - 0.01);
            // 経済不況：都市HPが徐々に低下（最低10で下げ止まり、都市消滅は起きない）
            myCities.forEach(c => {
                if (typeof c.hp === 'number') {
                    c.hp = Math.min(c.hp, Math.max(10, c.hp - 1)); // ★ 不況では10まで下がるが、戦闘で10未満になったHPを10に戻してしまわない
                }
            });
        } else {
            // 供給が足りていれば徐々に生産効率が回復
            country.populationEfficiency = Math.min(1.0, country.populationEfficiency + 0.02);
        }
    });

    updateStatusHudBar();
}, 1000);

// 世界の全国家の中での自国の順位を計算し、画面上部のHUDバーを更新する
function updateStatusHudBar() {
    if (!playerCountry || !countriesData[playerCountry]) return;

    const hudBar = document.getElementById("statusHudBar");
    if (!hudBar) return;

    const activeTags = Object.keys(countriesData).filter(t => !surrenderedCountries.includes(t));

    const popRanking = [...activeTags].sort((a, b) => (countriesData[b].population || 0) - (countriesData[a].population || 0));
    const milRanking = [...activeTags].sort((a, b) => (countriesData[b].militaryPower || 0) - (countriesData[a].militaryPower || 0));

    const popRank = popRanking.indexOf(playerCountry) + 1;
    const milRank = milRanking.indexOf(playerCountry) + 1;
    const totalCountries = activeTags.length;

    const myCountry = countriesData[playerCountry];
    const population = myCountry.population || 0;
    const militaryPower = myCountry.militaryPower || 0;
    const supplyRatio = myCountry.supplyRatio !== undefined ? Math.round(myCountry.supplyRatio) : 100;

    hudBar.innerHTML = `
        <span style="font-weight:bold;">${myCountry.name}</span>
        <span style="margin-left:16px;">👥 人口: ${population.toLocaleString()} 人（世界${popRank}/${totalCountries}位）</span>
        <span style="margin-left:16px;">⚔️ 兵力: ${militaryPower.toLocaleString()} 名（世界${milRank}/${totalCountries}位）</span>
        <span style="margin-left:16px; color:${supplyRatio < 100 ? '#ff6b6b' : '#7CFC00'};">📦 物資供給率: ${supplyRatio}%</span>
    `;
}

// ==========================================
// 区画ごとの都市モデル
//   1つの行政区画に最大 GAME_CONFIG.cities.maxPerArea 個まで都市を置ける。
//   city.counts = { military, industrial, civilian } で種類ごとの数を持つ。
//   HP は「都市1つのHP × 都市の数」（20個なら20倍の硬さ）。
// ==========================================
const CITY_TYPES = ['military', 'industrial', 'civilian'];

function cityTotal(c) {
    if (!c || !c.counts) return 0;
    return CITY_TYPES.reduce((sum, t) => sum + (c.counts[t] || 0), 0);
}

// 古い形式の都市データ（counts を持たないもの）も、ここで種類別カウント方式に揃える
function ensureCityModel(c) {
    if (!c) return c;
    if (!c.counts) {
        c.counts = { military: 0, industrial: 0, civilian: 0 };
        const t = CITY_TYPES.includes(c.type) ? c.type : 'civilian';
        c.counts[t] = 1;
    }
    if (!c.maxHp) c.maxHp = GAME_CONFIG.cities.hpPerCity * Math.max(1, cityTotal(c));
    return c;
}

function getCityCount(c, type) {
    ensureCityModel(c);
    return c.counts[type] || 0;
}

function cityHasType(c, type) {
    return getCityCount(c, type) > 0;
}

function cityMaxHp(c) {
    ensureCityModel(c);
    return c.maxHp;
}

// 兵を出撃・移動させられる都市か（軍事都市を含む区画、または初期設置都市）
function isDispatchCity(c) {
    return !!c && (cityHasType(c, 'military') || !!c.isInitialCity);
}

// 数が変わったあとに、合計・HP上限・代表タイプ・軍事拠点フラグを計算し直す
function recomputeCity(city) {
    ensureCityModel(city);
    const total = Math.max(1, cityTotal(city));
    const prevMax = city.maxHp || 0;
    const newMax = GAME_CONFIG.cities.hpPerCity * total;
    // 増えた分は満タンで加わり、減った分は上限に丸める
    if (newMax > prevMax) city.hp = (typeof city.hp === 'number' ? city.hp : prevMax) + (newMax - prevMax);
    city.maxHp = newMax;
    city.hp = Math.min(typeof city.hp === 'number' ? city.hp : newMax, newMax);
    // 代表タイプ = いちばん数が多い種類（同数なら 軍事 > 工業 > 民需）
    city.type = CITY_TYPES.slice().sort((a, b) =>
        ((city.counts[b] || 0) - (city.counts[a] || 0)) || (CITY_TYPES.indexOf(a) - CITY_TYPES.indexOf(b)))[0];
    city.isMilitaryBase = (city.counts.military || 0) > 0;
}

// 構成を丸ごと指定する（首都の初期構成用）。上限を超える分は切り捨て、HPは満タンにする
function applyCityComposition(city, comp) {
    city.counts = { military: 0, industrial: 0, civilian: 0 };
    let left = GAME_CONFIG.cities.maxPerArea;
    CITY_TYPES.forEach(t => {
        const n = Math.min(left, Math.max(0, parseInt(comp && comp[t], 10) || 0));
        city.counts[t] = n;
        left -= n;
    });
    if (cityTotal(city) === 0) city.counts.civilian = 1;
    city.maxHp = 0;
    city.hp = 0;
    recomputeCity(city);
    city.hp = city.maxHp;
}

// 初期都市の種類（config.js の initialCityPattern を順番に割り当てる）
function pickInitialCityType(index) {
    const pattern = GAME_CONFIG.cities.initialCityPattern;
    if (!Array.isArray(pattern) || pattern.length === 0) return 'civilian';
    const t = pattern[index % pattern.length];
    return CITY_TYPES.includes(t) ? t : 'civilian';
}

// 区画の人口（民需都市の数 × 1つあたりの人口 × その国の生産効率）
function getDistrictPopulation(layer) {
    const city = layer && layer.cityRef;
    if (!city) return 0;
    const owner = layer.feature.properties.owner;
    const eff = countriesData[owner] && countriesData[owner].populationEfficiency !== undefined
        ? countriesData[owner].populationEfficiency : 1;
    return Math.floor(getCityCount(city, 'civilian') * POP_PER_CIVILIAN_CITY * eff);
}

// 都市データ生成関数（type: 'military' | 'industrial' | 'civilian'。1つ目の都市として作る）
function createCityData(areaName, lat, lng, ownerTag, isDedicatedMilitary = false, type = 'civilian') {
    if (isDedicatedMilitary) type = 'military';
    if (!CITY_TYPES.includes(type)) type = 'civilian';
    const base = GAME_CONFIG.cities[type];
    const city = {
        name: isDedicatedMilitary ? areaName + " [軍事要塞]" : areaName,
        lat: lat,
        lng: lng,
        hp: GAME_CONFIG.cities.hpPerCity,
        maxHp: GAME_CONFIG.cities.hpPerCity,
        owner: ownerTag,
        type: type,
        isDedicatedMilitary: !!isDedicatedMilitary,
        isMilitaryBase: type === 'military',
        troops: base.troops,
        capacity: base.capacity,
        rate: base.rate,
        counts: { military: 0, industrial: 0, civilian: 0 }
    };
    city.counts[type] = 1;
    return city;
}

// ==========================================
// 地図上の都市表示（円マーカー＋「種類アイコンと数」のラベル）
// ==========================================
function buildCityLabelHTML(layer) {
    const city = ensureCityModel(layer.cityRef);
    const owner = layer.feature.properties.owner;
    const color = countriesData[owner] ? countriesData[owner].color : "#888";
    const icons = CITY_TYPES.filter(t => (city.counts[t] || 0) > 0)
        .map(t => `<span class="cl-item">${getCitySymbol(t)}<b>${city.counts[t]}</b></span>`).join("");
    const pop = getDistrictPopulation(layer);
    const sub = `兵 ${Math.floor(city.troops || 0).toLocaleString()}` + (pop > 0 ? ` / 人 ${pop.toLocaleString()}` : "");
    return `<div class="city-label-inner" style="border-color:${color};">
        <div class="cl-icons">${icons}</div>
        <div class="cl-sub">${sub}</div>
    </div>`;
}

// 区画の円マーカーとラベルを、今の都市データに合わせて作成・更新する（毎秒呼ばれても軽い作りにしてある）
function refreshCityVisual(layer) {
    if (!layer || !layer.feature) return;
    const city = layer.cityRef;

    if (!city) {
        if (layer.cityMarker) { map.removeLayer(layer.cityMarker); layer.cityMarker = null; }
        if (layer.cityLabel) { map.removeLayer(layer.cityLabel); layer.cityLabel = null; }
        layer._labelHtml = null;
        layer._popupHtml = null;
        cityVisualLayers.delete(layer);
        return;
    }

    ensureCityModel(city);
    const owner = layer.feature.properties.owner;
    const color = countriesData[owner] ? countriesData[owner].color : "blue";
    const radius = city.type === 'military' ? 600 : (city.type === 'industrial' ? 450 : 350);

    if (!layer.cityMarker) {
        layer.cityMarker = L.circle([city.lat, city.lng], {
            color: color, radius: radius, weight: 2,
            fillOpacity: city.type === 'civilian' ? 0.5 : 0.8
        }).addTo(map);
    } else {
        layer.cityMarker.setStyle({ color: color });
        layer.cityMarker.setRadius(radius);
    }

    const ownerName = countriesData[owner] ? countriesData[owner].name : owner;
    const popupHtml = `<b>${city.name}</b><br>` +
        CITY_TYPES.filter(t => (city.counts[t] || 0) > 0).map(t => `${getCitySymbol(t)} ${getCityTypeName(t)} ×${city.counts[t]}`).join("<br>") +
        `<br><span>所有国: ${ownerName}</span>`;
    if (layer._popupHtml !== popupHtml) {
        layer.cityMarker.bindPopup(popupHtml);
        layer._popupHtml = popupHtml;
    }

    const labelHtml = buildCityLabelHTML(layer);
    const icon = () => L.divIcon({ className: 'city-label', html: labelHtml, iconSize: null, iconAnchor: [-8, 14] });
    if (!layer.cityLabel) {
        layer.cityLabel = L.marker([city.lat, city.lng], {
            icon: icon(), interactive: false, keyboard: false, zIndexOffset: -500
        }).addTo(map);
        layer._labelHtml = labelHtml;
    } else if (layer._labelHtml !== labelHtml) {
        layer.cityLabel.setIcon(icon());
        layer._labelHtml = labelHtml;
    }
    cityVisualLayers.add(layer);
}

function refreshAllCityVisuals() {
    if (cityVisualLayers.size === 0) return;
    cityVisualLayers.forEach(layer => refreshCityVisual(layer));
}

// 初期都市を区画に登録し、データ(citys)とマーカーを作る共通処理
//   ランダム選出・固定都市リストのどちらからも使う
function registerInitialCity(layer, tag, country, areaName, lat, lng, typeIndex = 0) {
    const props = layer.feature.properties;

    // ★ 要望対応: 初期都市は 工業→民需→軍事 の順に種類を割り当てる（工業 ≧ 民需 なので物資供給率100%で始まる）
    const cityData = createCityData(areaName, lat, lng, tag, false, pickInitialCityType(typeIndex));
    cityData.isInitialCity = true; // ★ FIX(バグ6対応): 初期設置都市の目印。軍事都市指定なしでも部隊運用可能にする
    citys.push(cityData);

    layer.cityRef = cityData;
    layer.hasCity = true;
    props.hasCity = true;

    // 地図上のマーカーとラベル（種類アイコン＋数）を作る
    if (layer.cityMarker) {
        map.removeLayer(layer.cityMarker);
        layer.cityMarker = null;
    }
    refreshCityVisual(layer);

    return cityData;
}

// 指定座標に最も近い「まだ都市のない」区画を探す（maxDist は度単位）
function findNearestFreeLayer(lat, lng, rootLayer, maxDist) {
    let best = null;
    let bestDist = Infinity;
    const visit = (layer) => {
        if (!layer) return;
        if (layer.feature && typeof layer.getBounds === 'function' && !layer.cityRef) {
            const c = layer.getBounds().getCenter();
            const d = Math.hypot(c.lat - lat, c.lng - lng);
            if (d < bestDist) { bestDist = d; best = layer; }
        }
        if (layer.eachLayer && typeof layer.eachLayer === 'function') {
            layer.eachLayer(inner => visit(inner));
        }
    };
    visit(rootLayer);
    return (best && bestDist <= maxDist) ? best : null;
}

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
        if (!city) {
            // もともと都市がない行政区画: 新規に作る
            const center = selectedLayer.getBounds().getCenter();
            const areaName = props.name || props.NAME || props.nam || props.name_latin || "新規開発地区";
            city = createCityData(areaName, center.lat, center.lng, playerCountry, false, type);
            citys.push(city);
            selectedLayer.cityRef = city;
            selectedLayer.hasCity = true;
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
        html += `<div style="color:#aaa; font-size:12px; margin-bottom:6px;">この区画には都市がありません（駐屯兵力 0 / 人口 0）。</div>`;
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
                <span>🪖 駐屯兵力: <b style="color:#00ffcc;">${Math.floor(city.troops || 0).toLocaleString()}</b> 名</span>
                <span>👥 人口: <b style="color:#ffd54f;">${pop.toLocaleString()}</b> 人</span>
            </div>`;
    }

    if (isEnemy && country) {
        html += `
            <div style="margin-top:8px; padding-top:6px; border-top:1px solid #444; font-size:11px; color:#aaa;">
                ${country.name} 全体 ― 人口 <b style="color:#ffd54f;">${Math.floor(country.population || 0).toLocaleString()}</b> 人 /
                総兵力 <b style="color:#00ffcc;">${Math.floor(country.militaryPower || 0).toLocaleString()}</b> 名
            </div>`;
    }
    return html;
}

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
                    <label style="font-size:12px; color:#aaa;">駐屯兵力: <b style="color:#00ffcc; font-size:14px;">${city.troops || 0}</b> 名</label>

                    <input type="range" id="moveTroopSlider" min="1" max="${city.troops}" step="1" value="${defaultVal}"
                        style="width:100%; margin-top:8px;" oninput="document.getElementById('moveTroopDisplay').innerText = this.value">
                    <div style="display:flex; justify-content:space-between; color:#aaa; font-size:11px; margin-top:3px;">
                        <span>移動させる兵力: <b id="moveTroopDisplay" style="color:#00ffcc;">${defaultVal}</b> 名</span>
                        <span>最大: ${city.troops} 名</span>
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

        // ★ 区画内の都市を種類ごとに増減（1区画あたり最大20個）
        const total = city ? cityTotal(ensureCityModel(city)) : 0;
        const max = GAME_CONFIG.cities.maxPerArea;
        const btnStyle = "width:30px; padding:4px 0; background:#333; color:white; border:1px solid #666; border-radius:4px; cursor:pointer;";
        const buildRows = CITY_TYPES.map(t => {
            const n = city ? getCityCount(city, t) : 0;
            return `
                <div style="display:flex; align-items:center; justify-content:space-between; padding:4px 6px; background:#2a2a2a; border-radius:4px;">
                    <span style="color:#fff; font-size:13px;">${getCitySymbol(t)} ${getCityTypeName(t)} <b style="color:#00ffcc;">×${n}</b></span>
                    <span style="display:flex; gap:4px;">
                        <button onclick="adjustCityCount('${t}', -1)" ${n <= 0 ? "disabled" : ""} style="${btnStyle} ${n <= 0 ? 'opacity:0.4;' : ''}">－</button>
                        <button onclick="adjustCityCount('${t}', 1)" ${total >= max ? "disabled" : ""} style="${btnStyle} ${total >= max ? 'opacity:0.4;' : ''}">＋</button>
                    </span>
                </div>`;
        }).join("");

        actionArea.innerHTML = `
            ${infoBoxHTML}
            ${moveBtnHTML}
            <label style="font-size:12px; color:#aaa; display:block; margin-bottom:5px; font-weight:bold;">都市の建築・撤去（この区画 ${total}/${max}）</label>
            <div style="display:flex; flex-direction:column; gap:5px;">${buildRows}</div>
        `;
    } else {
        const enemyName = countriesData[ownerTag] ? countriesData[ownerTag].name : ownerTag;
        actionArea.innerHTML = `
            <div style="margin-top: 10px; padding: 10px; background: rgba(255,0,0,0.1); border: 1px solid #d9534f; border-radius: 5px;">
                <p style="color: #ff6b6b; font-weight: bold; margin: 0 0 10px 0; font-size: 14px;">領有国: ${enemyName}</p>
                ${infoBoxHTML}
                <button onclick="startAttackSelection()" style="width:100%; padding:12px; background:#e60000; color:white; font-size:15px; font-weight:bold; border:none; border-radius:5px; cursor:pointer; box-shadow:0 3px 6px rgba(0,0,0,0.3);">
                    ⚔️ 攻撃開始（この区画へ侵攻）
                </button>
            </div>
        `;
    }

    document.getElementById("sideInfoPanel").classList.add("open");
}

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
    if (props.owner !== playerCountry) {
        alert("自国の領土・都市を選択してください！");
        return;
    }

    // ★ FIX(バグ2・3対応): 座標近接によるフォールバックを廃止し、layer.cityRefのみを正とする
    const targetCity = targetLayer.cityRef;

    if (!targetCity) {
        alert("有効な移動先の都市を選択してください！");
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
    moveSourceCity.troops = Math.max(0, (moveSourceCity.troops || 0) - moveCount);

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
            targetCity.troops = (targetCity.troops || 0) + moveCount;
            alert(`【配備完了】${departedCityName} から ${targetCity.name} へ ${moveCount} 名の移動が完了しました！`);
            moveSourceCity = null;
            moveTroopCount = 0;
        }
    );
}

function startAttackSelection() {
    if (!selectedLayer) return;

    attackTargetLayer = selectedLayer;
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
    attackTargetLayer = layer;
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

document.addEventListener('keydown', function (e) {
    if (e.key === 'Control' || e.key === 'Meta') setCtrlHeld(true);
    if (e.key === 'Escape' && isChoosingTarget) cancelTargetChoosing();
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
            style = (layer === attackTargetLayer)
                ? { fillOpacity: 0.85, weight: 3.5, color: '#ff3b3b' }
                : { fillOpacity: 0.08, weight: 0.5, color: 'gray' };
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

    // ★ FIX(要望③): 選択済みの全軍事都市を一覧表示し、それぞれに出撃数スライダーを用意する
    const rowsHTML = attackSourceCities.map((entry, idx) => {
        const c = entry.city;
        const currentTroops = c.troops || 0;
        const defaultVal = Math.min(1000, currentTroops);
        return `
            <div style="margin-bottom:10px; padding-bottom:8px; border-bottom:1px solid #333;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="color:#fff; font-size:12px; font-weight:bold;">⚔️ ${c.name}</span>
                    <button onclick="removeAttackSourceCity(${idx})" style="background:#444; color:#ccc; border:none; border-radius:3px; font-size:11px; padding:2px 6px; cursor:pointer;">解除</button>
                </div>
                <input type="range" id="troopSlider-${idx}" min="100" max="${currentTroops}" step="100" value="${defaultVal}"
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
        <div style="margin-top:10px; padding:10px; background:#1a1a1a; border-radius:5px; border:1px solid #444;">
            <label style="color:#fff; font-size:13px; font-weight:bold; display:block; margin-bottom:8px;">
                ⚔️ 出撃部隊の設定（${attackSourceCities.length}都市選択中）
            </label>
            <p style="color:#888; font-size:11px; margin:0 0 8px 0;">マップ上の別の自国軍事都市をクリックすると追加、選択済みの都市をクリックすると解除できます。</p>

            ${rowsHTML}

            <div style="display:flex; justify-content:space-between; color:#fff; font-size:13px; font-weight:bold; margin:10px 0;">
                <span>合計出撃兵力</span>
                <span id="attackTotalDisplay" style="color:#00ffcc;">0</span>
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
function confirmAttack() {
    if (!attackTargetLayer || attackSourceCities.length === 0) return;

    const targetProps = attackTargetLayer.feature.properties;
    const targetOwner = targetProps.owner;

    const dispatches = attackSourceCities.map((entry, idx) => {
        const slider = document.getElementById(`troopSlider-${idx}`);
        const troopCount = slider ? parseInt(slider.value) : Math.min(1000, entry.city.troops || 0);
        
        // ★ 兵力を消費しても 0 未満にせず、都市の type (military) や参照は破壊しない
        entry.city.troops = Math.max(0, (entry.city.troops || 0) - troopCount);
        const originLayer = entry.layer || allWorldLayers.find(l => l.cityRef === entry.city) || null;
        return { city: entry.city, troopCount: troopCount, layer: originLayer };
    }).filter(d => d.troopCount > 0);

    if (dispatches.length === 0) return;

    const totalTroops = dispatches.reduce((sum, d) => sum + d.troopCount, 0);

    if (!warDeclaredCountries.includes(targetOwner)) {
        warDeclaredCountries.push(targetOwner);
        const enemyName = countriesData[targetOwner] ? countriesData[targetOwner].name : targetOwner;
        alert(`【宣戦布告】我が国は ${enemyName} に対して正式に宣戦布告し、進軍を開始しました！`);
    }

    const targetCenter = attackTargetLayer.getBounds().getCenter();
    const countryColor = countriesData[playerCountry] ? countriesData[playerCountry].color : "blue";
    const finalTargetLayer = attackTargetLayer;

    // ★ 要望対応: 矢印の起点として、出撃元都市群の重心座標を計算しておく
    const originLat = dispatches.reduce((sum, d) => sum + d.city.lat, 0) / dispatches.length;
    const originLng = dispatches.reduce((sum, d) => sum + d.city.lng, 0) / dispatches.length;
    const originPoint = L.latLng(originLat, originLng);

    // ★ 要望対応: 経路探索の出発点にする出撃元の区画と、直進モード(Sキー)の指定を確定時点で控える
    const originLayers = dispatches.map(d => d.layer).filter(Boolean);
    const useStraight = straightAdvanceMode;
    setStraightAdvanceMode(false); // 次の侵攻には持ち越さない

    closeSidePanel();
    const actionArea = document.getElementById("panelActionArea");
    if (actionArea) actionArea.innerHTML = "";

    isAttackSelecting = false;
    attackSourceCities = [];
    const noticeBar = document.getElementById("attackNoticeBar");
    if (noticeBar) noticeBar.style.display = "none";
    resetMapHighlight();

    // ★ Phase4対応: 地図のパン操作を元に戻す
    map.dragging.enable();
    if (dragSelectRectangleLayer) {
        map.removeLayer(dragSelectRectangleLayer);
        dragSelectRectangleLayer = null;
    }

    let arrivedCount = 0;
    dispatches.forEach(d => {
        animateArmyMovement(
            d.city.lat, d.city.lng,
            targetCenter.lat, targetCenter.lng,
            countryColor,
            d.troopCount,
            () => {
                arrivedCount++;
                if (arrivedCount === dispatches.length) {
                    // ★ 要望対応: 目標地を直接攻撃するのではなく、自国領から目標地までの
                    //   経路上にある行政区画も自動的に攻撃・制圧しながら進軍する
                    resolveOverlandAdvance(finalTargetLayer, totalTroops, playerCountry, originPoint, originLayers, useStraight);
                    attackTargetLayer = null;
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

function resolveOverlandAdvance(targetLayer, totalTroops, attackerTag, originPoint, originLayers, straight) {
    const targetName = targetLayer.feature.properties.name || targetLayer.feature.properties.NAME || "目標地";

    // ★ 援軍: すでに味方が交戦中の区画への攻撃は、新しい進軍にせず、その戦線に兵力を合流させる
    const ongoing = activeAdvances.find(a =>
        a.attackerTag === attackerTag && a.path[a.pathIndex] === targetLayer
    );
    if (ongoing) {
        ongoing.troops += totalTroops;
        updateAdvanceMarker(ongoing);
        showBattleToast(`🛡️ 援軍 ${totalTroops}名 が ${targetName} の戦線に合流しました！（現在 ${Math.floor(ongoing.troops)}名）`);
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
        alert("既に自国の領土です。");
        return;
    }

    const advance = {
        id: ++advanceIdCounter,
        attackerTag: attackerTag,
        troops: totalTroops,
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
function resolveAmphibiousLanding(targetLayer, totalTroops, attackerTag, originPoint) {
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
    setTimeout(() => {
        map.removeLayer(landingMarker);

        if (defenderTroops > 0 && totalTroops < requiredTroops) {
            alert(`【上陸作戦失敗】${targetName} には防衛兵力 ${defenderTroops}名 がおり、上陸には3倍の ${requiredTroops}名 が必要でした。上陸部隊(${totalTroops}名)は撃退され、壊滅しました…。`);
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
        }

        alert(`【上陸作戦成功】${targetName} への上陸作戦に成功しました！ 兵力の一部(${garrison}名)を現地に駐留させました。`);
    }, 2000);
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

// 1秒ごとに全ての進軍部隊を処理する
setInterval(() => {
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
            alert(`【進軍完了】${targetName} までの経路を制圧しました！（残存兵力: ${Math.floor(advance.troops)}名）`);
            returnTroopsToNearestCity(advance);
            removeAdvance(advance);
            return;
        }

        const currentLayer = advance.path[advance.pathIndex];
        const props = currentLayer.feature.properties;

        // 自国領を読み飛ばして位置が進んだ場合は、表示だけ更新して次の1秒で戦闘へ
        if (advance.pathIndex !== indexBeforeSkip) {
            updateAdvanceMarker(advance);
            return;
        }

        const city = currentLayer.cityRef;
        const defenderTroops = city ? (city.troops || 0) : 0;

        // ★ 駐屯兵力が無い区画は瞬時に通過・制圧
        if (defenderTroops <= 0 && (!city || city.hp === undefined)) {
            occupyArea(currentLayer, advance.attackerTag);
            advance.pathIndex++;
            updateAdvanceMarker(advance);
            return;
        }

        if (defenderTroops > 0) {
            // ★ 消耗戦: 攻撃側・防衛側の兵力が削り合う
            const attackerLoss = Math.max(1, Math.floor(defenderTroops * COMBAT_ATTACKER_LOSS_RATE));
            const defenderLoss = Math.max(1, Math.floor(advance.troops * COMBAT_DEFENDER_LOSS_RATE));

            advance.troops -= attackerLoss;
            city.troops = Math.max(0, defenderTroops - defenderLoss);

            // 攻撃側が先に尽きたら進軍失敗
            if (advance.troops <= 0) {
                const areaName = props.name || "行政区画";
                showBattleToast(`💀 ${areaName} の戦線で部隊が兵力を使い果たしました（敵の残存兵力: ${city.troops}名）。再度侵攻すれば続きから戦えます。`);
                removeAdvance(advance);
                return;
            }

            updateAdvanceMarker(advance);
            return; // まだ防衛兵力が残っているのでこの区画に留まる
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
}, 1000);

// 進軍完了後、残存兵力を制圧した目標地の都市へ配備する
function returnTroopsToNearestCity(advance) {
    const remaining = Math.floor(advance.troops);
    if (remaining <= 0) return;

    const city = advance.targetLayer.cityRef;
    if (city && city.owner === advance.attackerTag) {
        city.troops = (city.troops || 0) + remaining;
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
        alert(`【進駐】${areaName} には敵の防衛拠点が無く、我が軍はそのまま${oldOwnerName}領を占領しました！`);
        occupyArea(targetLayer, attackerTag);
        return;
    }

    const targetCity = targetLayer.cityRef;

    const enemyName = countriesData[targetCity.owner] ? countriesData[targetCity.owner].name : targetCity.owner;
    const baseDamage = Math.floor(attackingTroops / 35);
    const damage = Math.max(baseDamage, 15);

    targetCity.hp = Math.max(0, targetCity.hp - damage);

    if (targetCity.hp <= 0) {
        alert(`【朗報】我が軍の猛攻により ${enemyName} の ${targetCity.name} は防衛線を突破され、防衛軍は降伏しました！`);
        targetCity.hp = cityMaxHp(targetCity);
        occupyArea(targetLayer, attackerTag);
    } else {
        alert(`【戦報】${targetCity.name} への攻撃が完了しました。\n敵の抵抗により都市HPを ${damage} 削りましたが、占領には至りませんでした！（残りHP: ${targetCity.hp}/${cityMaxHp(targetCity)}）`);
        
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
    const armyId = "army-" + Date.now();
    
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

    const speed = 0.01;
    let progress = 0;

    const interval = setInterval(() => {
        progress += speed;

        const percentVal = Math.min(Math.floor(progress * 100), 100);
        const fillEl = document.getElementById(`${armyId}-fill`);
        const percentEl = document.getElementById(`${armyId}-percent`);
        
        if (fillEl) fillEl.style.width = percentVal + "%";
        if (percentEl) percentEl.innerText = percentVal + "%";

        if (progress >= 1.0) {
            clearInterval(interval);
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
    }, 50);
}

// 攻撃選択をキャンセルする処理
function cancelAttackSelection() {
    isAttackSelecting = false;
    straightAdvanceMode = false; // ★ 直進モードも解除
    isChoosingTarget = false;    // ★ 「攻撃先を選ぶ」状態も解除
    hideTargetNoticeBar();
    attackTargetLayer = null;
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

// ==========================================
// チートコード（プレイテスト用コンソール）
//   F2 キー（または半角/全角キー）で開閉。Enter で実行、↑↓ で履歴、Esc で閉じる。
//   完成版では config.js の debug.cheatEnabled を false にすると無効になる。
// ==========================================
const CHEAT_ENABLED = GAME_CONFIG.debug.cheatEnabled;
let cheatHistory = [];
let cheatHistoryIndex = -1;

// プレイヤー国の都市一覧（ここだけを対象にするコマンドが多い）
function cheatMyCities() {
    return citys.filter(c => c.owner === playerCountry);
}

const CHEAT_COMMANDS = {
    help: {
        usage: "help",
        desc: "コマンド一覧を表示",
        run: () => Object.values(CHEAT_COMMANDS).map(c => `${c.usage} … ${c.desc}`).join("\n")
    },
    tags: {
        usage: "tags",
        desc: "国タグの一覧を表示",
        run: () => Object.entries(countriesData).map(([t, c]) =>
            `${t}: ${c.name}${surrenderedCountries.includes(t) ? "（降伏済）" : ""}`).join("\n")
    },
    troops: {
        usage: "troops [数]",
        desc: "自国の全都市の兵力を +数 する（既定 5000）",
        run: (args) => {
            const n = parseInt(args[0], 10) || 5000;
            const mine = cheatMyCities();
            mine.forEach(c => { c.troops = (c.troops || 0) + n; });
            return `自国の ${mine.length} 都市に兵力 +${n} しました。`;
        }
    },
    fill: {
        usage: "fill",
        desc: "自国の全都市の兵力を上限まで満タンにする",
        run: () => {
            const mine = cheatMyCities();
            mine.forEach(c => { c.troops = Math.max(c.troops || 0, c.capacity || 1000); });
            return `自国の ${mine.length} 都市の兵力を満タンにしました。`;
        }
    },
    heal: {
        usage: "heal",
        desc: "自国の全都市のHPを最大値（都市1つ100 × 区画内の都市数）に回復",
        run: () => {
            const mine = cheatMyCities();
            mine.forEach(c => { c.hp = cityMaxHp(c); });
            return `自国の ${mine.length} 都市のHPを回復しました。`;
        }
    },
    manpower: {
        usage: "manpower [数]",
        desc: "自国の人的資源を +数 する（既定 10000）",
        run: (args) => {
            const n = parseInt(args[0], 10) || 10000;
            const c = countriesData[playerCountry];
            c.manpower = (c.manpower || 0) + n;
            return `人的資源 +${n}（現在 ${c.manpower}）`;
        }
    },
    train: {
        usage: "train",
        desc: "自国の訓練度を100%にする",
        run: () => {
            countriesData[playerCountry].trainingProgress = 100;
            return "訓練度を100%にしました。";
        }
    },
    war: {
        usage: "war <国タグ>",
        desc: "指定国に宣戦布告した状態にする",
        run: (args) => {
            const tag = (args[0] || "").toUpperCase();
            if (!countriesData[tag] || tag === playerCountry) return "有効な他国のタグを指定してください（tags で一覧）。";
            if (!warDeclaredCountries.includes(tag)) warDeclaredCountries.push(tag);
            return `${countriesData[tag].name} と交戦状態にしました。`;
        }
    },
    peace: {
        usage: "peace <国タグ>",
        desc: "指定国との交戦状態を解除する",
        run: (args) => {
            const tag = (args[0] || "").toUpperCase();
            warDeclaredCountries = warDeclaredCountries.filter(t => t !== tag);
            return `${tag} との交戦状態を解除しました。`;
        }
    },
    surrender: {
        usage: "surrender <国タグ>",
        desc: "指定国を即座に降伏させ、全土を自国領にする",
        run: (args) => {
            const tag = (args[0] || "").toUpperCase();
            if (!countriesData[tag] || tag === playerCountry) return "有効な他国のタグを指定してください（tags で一覧）。";
            if (surrenderedCountries.includes(tag)) return `${tag} はすでに降伏済みです。`;
            surrenderCountry(tag);
            return `${countriesData[tag].name} を降伏させました。`;
        }
    }
};

// チートコードを1行ぶん実行して結果の文字列を返す
function runCheatCommand(line) {
    const parts = line.trim().split(/\s+/);
    const name = (parts.shift() || "").toLowerCase();
    if (!name) return "";
    if (!playerCountry || !countriesData[playerCountry]) return "先に国を選んでゲームを開始してください。";
    const cmd = CHEAT_COMMANDS[name];
    if (!cmd) return `不明なコマンド: ${name}（help で一覧）`;
    try {
        const result = cmd.run(parts);
        if (typeof updateStatusHudBar === 'function') updateStatusHudBar();
        return result;
    } catch (e) {
        return `エラー: ${e.message}`;
    }
}

function cheatPrint(text) {
    const log = document.getElementById("cheatLog");
    if (!log) return;
    const row = document.createElement("div");
    row.style.whiteSpace = "pre-wrap";
    row.textContent = text;
    log.appendChild(row);
    while (log.children.length > 40) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
}

function ensureCheatConsole() {
    let box = document.getElementById("cheatConsole");
    if (box) return box;

    box = document.createElement("div");
    box.id = "cheatConsole";
    box.style.cssText = "display:none; position:fixed; left:50%; bottom:20px; transform:translateX(-50%); " +
        "width:min(560px, 92vw); z-index:4000; background:rgba(10,10,10,0.94); border:1px solid #ffcc00; " +
        "border-radius:6px; padding:8px; color:#ddd; font-family:monospace; font-size:12px;";
    box.innerHTML = `
        <div style="color:#ffcc00; font-weight:bold; margin-bottom:4px;">🛠 チートコンソール（F2で閉じる / help で一覧）</div>
        <div id="cheatLog" style="max-height:160px; overflow-y:auto; margin-bottom:6px;"></div>
        <input id="cheatInput" type="text" autocomplete="off" spellcheck="false"
            style="width:100%; box-sizing:border-box; background:#000; color:#0f0; border:1px solid #555; padding:6px; font-family:monospace;">
    `;
    document.body.appendChild(box);

    const input = box.querySelector("#cheatInput");
    input.addEventListener("keydown", function (e) {
        e.stopPropagation(); // 地図やSキー等のショートカットに入力を渡さない
        if (e.key === "Enter") {
            const line = input.value.trim();
            if (!line) return;
            cheatHistory.push(line);
            cheatHistoryIndex = cheatHistory.length;
            cheatPrint("> " + line);
            const out = runCheatCommand(line);
            if (out) cheatPrint(out);
            input.value = "";
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (cheatHistoryIndex > 0) input.value = cheatHistory[--cheatHistoryIndex];
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            if (cheatHistoryIndex < cheatHistory.length - 1) input.value = cheatHistory[++cheatHistoryIndex];
            else { cheatHistoryIndex = cheatHistory.length; input.value = ""; }
        } else if (e.key === "Escape" || e.key === "F2") {
            e.preventDefault();
            toggleCheatConsole(false);
        }
    });
    return box;
}

function toggleCheatConsole(forceOpen) {
    const box = ensureCheatConsole();
    const open = typeof forceOpen === 'boolean' ? forceOpen : box.style.display === "none";
    box.style.display = open ? "block" : "none";
    if (open) box.querySelector("#cheatInput").focus();
}

document.addEventListener('keydown', function (e) {
    if (!CHEAT_ENABLED) return;
    if (e.key === "F2" || e.code === "Backquote") {
        e.preventDefault();
        toggleCheatConsole();
    }
});

// ==========================================
// 都市ラベル（種類アイコン＋数）の見た目と更新
// ==========================================
(function injectCityLabelStyle() {
    const st = document.createElement('style');
    st.textContent = `
        .city-label { pointer-events: none; }
        .city-label-inner { background: rgba(15,15,15,0.82); color: #fff; border: 1.5px solid #888; border-radius: 5px;
            padding: 1px 5px; font-size: 11px; line-height: 1.25; white-space: nowrap; box-shadow: 0 1px 3px rgba(0,0,0,0.5); }
        .city-label-inner .cl-item { margin-right: 5px; }
        .city-label-inner .cl-item b { margin-left: 1px; }
        .city-label-inner .cl-sub { color: #bde; font-size: 10px; }
        .city-zoom-far .city-label-inner .cl-sub { display: none; }
        .city-zoom-far .city-label-inner { font-size: 10px; padding: 0 3px; }
    `;
    document.head.appendChild(st);
})();

function updateCityLabelZoomClass() {
    const el = map.getContainer();
    if (map.getZoom() < 6) el.classList.add('city-zoom-far'); else el.classList.remove('city-zoom-far');
}
map.on('zoomend', updateCityLabelZoomClass);
updateCityLabelZoomClass();

// 兵力の回復・戦闘・占領で変わる表示を、1秒ごとに反映する（内容が変わったラベルだけ作り直す）
setInterval(refreshAllCityVisuals, 1000);