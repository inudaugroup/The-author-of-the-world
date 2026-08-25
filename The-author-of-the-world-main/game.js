let selectedLayer = null;
let selectedLat = null;
let selectedLng = null;
let countriesData = {};
let initialCountriesData = {};
let countryMapLayers = {};
let surrenderedCountries = [];
let playerCountry = null;
let allMapsLoaded = false;
let pendingCapitalSpawn = false;
let capitalsSpawned = false;
let capitalRelocationLock = false;
let industrialCityCounts = {}; // 工業都市カウント用
let isAttackSelecting = false; // 攻撃モードフラグ
let attackTargetLayer = null;  // 攻撃対象の区画
let warDeclaredCountries = []; // すでに宣戦布告（戦争中）の国リスト
let activeArmies = [];

// 国を選択したときに呼び出される関数
function selectCountry(tag) {
    resetTerritories();
    resetGameState();
    playerCountry = tag;
    console.log("プレイヤーターゲット国家:", playerCountry);
    
    // 国家選択画面を非表示にする
    document.getElementById("countrySelectModal").style.display = "none";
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
        if (allMapsLoaded) {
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
    const visit = (layer) => {
        if (!layer) return null;
        if (layer.feature && typeof layer.getBounds === 'function') {
            try {
                if (layer.getBounds().contains([lat, lng])) {
                    return layer;
                }
            } catch (e) {}
        }
        if (layer.eachLayer && typeof layer.eachLayer === 'function') {
            let found = null;
            layer.eachLayer(inner => {
                if (!found) {
                    found = visit(inner);
                }
            });
            return found;
        }
        return null;
    };

    if (rootLayer) {
        return visit(rootLayer);
    }

    let found = null;
    map.eachLayer(layer => {
        if (!found && !(layer instanceof L.TileLayer)) {
            found = visit(layer);
        }
    });
    return found;
}

function spawnInitialCapitals() {
    console.log("初期首都の配置を開始します...");

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (tag === 'DPRK') return;
        const lat = country.capital.lat;
        const lng = country.capital.lng;
        const cityName = country.capital.name + "(首都)";

        const rootLayer = countryMapLayers[tag] || country.mapLayer;
        let targetLayer = findLayerAtPoint(lat, lng, rootLayer);

        if (!targetLayer) {
            const capitalName = country.capital.name;
            const searchByName = (layer) => {
                if (!layer) return null;
                if (layer.feature && layer.feature.properties) {
                    const areaName = layer.feature.properties.name || layer.feature.properties.name_latin;
                    if (areaName && areaName === capitalName) {
                        return layer;
                    }
                }
                if (layer.eachLayer && typeof layer.eachLayer === 'function') {
                    let found = null;
                    layer.eachLayer(inner => {
                        if (!found) {
                            found = searchByName(inner);
                        }
                    });
                    return found;
                }
                return null;
            };
            targetLayer = searchByName(rootLayer);
        }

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
            if (bestLayer && bestDistance < 3.0) {
                targetLayer = bestLayer;
            }
        }

        if (targetLayer) {
            if (targetLayer.hasCity) return;

            const baseColor = country.color || "blue";
            const marker = L.circle([lat, lng], { color: baseColor, radius: 600, fillOpacity: 0.7 }).addTo(map);
            
            marker.bindPopup(`
                <b>${cityName}</b><br>
                <div class="hp-container">
                    <div id="bar-${cityName}" class="hp-bar" style="background: ${baseColor}; width: 100%;"></div>
                </div>
                <span>建設完了（初期首都）</span>
            `);

            targetLayer.hasCity = true;
            targetLayer.cityMarker = marker;
            targetLayer.feature.properties.owner = tag;
            targetLayer.feature.properties.isCapitalArea = true;
            targetLayer.feature.properties.capitalCountry = tag;
            targetLayer.feature.properties.capitalName = country.capital.name;
            targetLayer.setStyle({
                fillColor: baseColor,
                fillOpacity: 0.5,
                color: 'gray'
            });

            citys.push({ name: cityName, lat: lat, lng: lng, hp: 100, owner: tag, type: "military", isMilitaryBase: true });
            console.log(`${country.name}の首都 ${cityName} を配置しました。`);
        }
    });

    setupAllCitiesAndBases();
    console.log("初期首都の配置が完了しました！現在の全都市データ:", citys);
}

const map = L.map('map', {
    worldCopyJump: false,
    minZoom: 3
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
    if (layer.cityMarker) {
        map.removeLayer(layer.cityMarker);
        layer.cityMarker = null;
    }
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

// GeoJSONデータ読み込み
// GeoJSONデータ読み込み
fetch('data/countries.json')
    .then(res => res.json())
    .then(countries => {
        initialCountriesData = JSON.parse(JSON.stringify(countries));
        delete initialCountriesData['DPRK'];
        countriesData = JSON.parse(JSON.stringify(initialCountriesData));
        
        const loadPromises = Object.entries(countriesData).map(([tag, country]) => {
            return fetch(country.map)
                .then(res => res.ok ? res.json() : null)
                .then(data => {
                    if (!data || !data.features) return;
                    
                    if (tag === 'SNL') {
                        data = filterSnlPolygons(data);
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
                });
        });

        Promise.all(loadPromises).then(() => {
            allMapsLoaded = true;
            if (pendingCapitalSpawn) {
                spawnInitialCapitals();
                pendingCapitalSpawn = false;
            }
        });
    });

function closeSidePanel() {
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

        const moveIndex = capitalMoves[tag] || 0;
        if(!country.backupcities || moveIndex >= country.backupcities.length){
            if (!surrenderedCountries.includes(tag)) {
                surrenderCountry(tag);
                surrenderedCountries.push(tag);
            }
            return;
        }

        const newCapital = country.backupcities[moveIndex];
        country.capital = newCapital;
        capitalMoves[tag]++;
        alert(country.name + " は " + newCapital.name + " に遷都しました！");
    } finally {
        capitalRelocationLock = false;
    }
}

// リアルタイム軍隊生成
const ARMY_COST_MANPOWER = 1000;
const TRAINING_SPEED = 10;

setInterval(() => {
    if (!countriesData || Object.keys(countriesData).length === 0) return;

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (surrenderedCountries.includes(tag)) return;

        const myCities = citys.filter(c => c.owner === tag && c.isMilitaryBase);
        if (myCities.length === 0) return; 

        if (!country.manpower) country.manpower = 0;
        country.manpower += myCities.length * 20; 

        if (!country.trainingProgress) country.trainingProgress = 0;
        country.trainingProgress += TRAINING_SPEED;

        if (country.manpower >= ARMY_COST_MANPOWER && country.trainingProgress >= 100) {
            country.manpower -= ARMY_COST_MANPOWER;
            country.trainingProgress = 0; 

            const spawnCity = myCities[Math.floor(Math.random() * myCities.length)];
            if (typeof createArmy === 'function') {
                createArmy(spawnCity.lat, spawnCity.lng, tag, ARMY_COST_MANPOWER);
            }
        }
    });
}, 1000);

// 初期設置都市生成関数
// 初期設置都市生成関数（該当箇所を修正）
function setupAllCitiesAndBases() {
    console.log("全区画の都市化および初期設定を開始します...");

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (tag === 'DPRK' || surrenderedCountries.includes(tag)) return;

        const baseColor = country.color || "blue";
        const rootLayer = countryMapLayers[tag] || country.mapLayer;
        const allLayers = [];

        const collectLayers = (layer) => {
            if (!layer) return;
            if (layer.feature && layer.feature.properties) allLayers.push(layer);
            if (layer.eachLayer && typeof layer.eachLayer === 'function') {
                layer.eachLayer(inner => collectLayers(inner));
            }
        };
        collectLayers(rootLayer);

        const nonCapitalLayers = [];

        allLayers.forEach((layer, index) => {
            const props = layer.feature.properties;
            
            // ★ ここを修正：単なるBoundsの中心ではなく、GeoJSON内部にある点を安全に取得する
            let centerLatLng = getPointInsideLayer(layer);
            if (!centerLatLng) return;

            const areaName = props.name || props.NAME || props.nam || props.name_latin || `区画_${index + 1}`;
            const isCapital = props.isCapitalArea || false;

            layer.hasCity = true;
            props.hasCity = true;
            props.owner = tag;

            const cityData = {
                name: areaName,
                lat: centerLatLng.lat,
                lng: centerLatLng.lng,
                hp: 100,
                owner: tag,
                type: isCapital ? "military" : "civilian",
                isMilitaryBase: isCapital
            };

            citys.push(cityData);
            if (!isCapital) nonCapitalLayers.push({ layer, cityData });
        });

        // 5箇所を初期の軍事拠点に指定
        nonCapitalLayers.sort(() => Math.random() - 0.5);
        nonCapitalLayers.slice(0, 5).forEach(({ cityData }) => {
            cityData.type = "military";
            cityData.isMilitaryBase = true;
        });

        citys.filter(c => c.owner === tag && c.isMilitaryBase).forEach(baseCity => {
            const marker = L.circle([baseCity.lat, baseCity.lng], {
                color: baseColor,
                radius: 600,
                weight: 2,
                fillOpacity: 0.8
            }).addTo(map);

            marker.bindPopup(`
                <b>⚔️ 軍事都市: ${baseCity.name}</b><br>
                <span>所有国: ${tag}</span>
            `);
        });
    });
}

// 既存都市の再構築関数
function rebuildSelectedCity(newType) {
    if (!selectedLayer) return;

    const props = selectedLayer.feature.properties;
    if (props.owner !== playerCountry) {
        alert("自国の都市しか再構築できません！");
        return;
    }

    const centerLatLng = selectedLayer.getBounds().getCenter();
    const targetCity = citys.find(c => 
        Math.abs(c.lat - centerLatLng.lat) < 0.001 && 
        Math.abs(c.lng - centerLatLng.lng) < 0.001
    );

    if (!targetCity) {
        alert("この区画には再構築可能な都市が存在しません。");
        return;
    }

    if (newType === "industrial") {
        if (!industrialCityCounts[playerCountry]) industrialCityCounts[playerCountry] = 0;
        industrialCityCounts[playerCountry]++;
    } else if (targetCity.type === "industrial") {
        industrialCityCounts[playerCountry]--;
    }

    targetCity.type = newType;
    targetCity.isMilitaryBase = (newType === "military");

    const country = countriesData[playerCountry];
    const baseColor = country ? country.color : "blue";
    const symbol = getCitySymbol(newType);

    if (selectedLayer.cityMarker) {
        map.removeLayer(selectedLayer.cityMarker);
    }

    const markerRadius = newType === "military" ? 600 : (newType === "industrial" ? 450 : 300);
    const markerOpacity = newType === "civilian" ? 0.4 : 0.8;

    const newMarker = L.circle([targetCity.lat, targetCity.lng], {
        color: baseColor,
        radius: markerRadius,
        weight: 2,
        fillOpacity: markerOpacity
    }).addTo(map);

    newMarker.bindPopup(`
        <b>${symbol} ${targetCity.name} (${getCityTypeName(newType)})</b><br>
        <span>所有国: ${playerCountry}</span>
    `);

    selectedLayer.cityMarker = newMarker;

    alert(`【都市再構築】${targetCity.name} を「${getCityTypeName(newType)}」に再構築しました！`);
    document.getElementById("actionMenu").style.display = "none";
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
// 座標(lat, lng)がGeoJSONのポリゴン内部にあるか判定する関数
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

// レイヤー（Polygon / MultiPolygon）の内側に収まる最適な点を取得する関数
function getPointInsideLayer(layer) {
    if (!layer || !layer.feature || !layer.feature.geometry) return null;

    const bounds = layer.getBounds();
    const center = bounds.getCenter();
    const geom = layer.feature.geometry;

    // 多角形の頂点リストを取得
    let polygons = [];
    if (geom.type === 'Polygon') {
        polygons.push(geom.coordinates[0]);
    } else if (geom.type === 'MultiPolygon') {
        geom.coordinates.forEach(poly => polygons.push(poly[0]));
    }

    // まず中心点が内部にあるかチェック（GeoJSON座標系は [lng, lat]）
    const isInside = polygons.some(poly => isPointInPolygon([center.lng, center.lat], poly));
    if (isInside) {
        return center; // 中心点がポリゴン内ならそのまま採用
    }

    // 中心点が外側に出てしまった場合、ポリゴン内の最初の頂点付近を採用する
    if (polygons.length > 0 && polygons[0].length > 0) {
        const firstPoint = polygons[0][0];
        return L.latLng(firstPoint[1], firstPoint[0]);
    }

    return center;
}
function openSidePanel(layer) {
    if (!layer || !layer.feature) return;
    
    // 攻撃選択中の場合は、自国の軍事都市をクリックしたかを判定する
    if (isAttackSelecting) {
        handleMilitaryBaseSelectionForAttack(layer);
        return;
    }

    const props = layer.feature.properties;
    const ownerTag = props.owner || "SNL";
    const country = countriesData[ownerTag];
    const countryName = country ? country.name : ownerTag;

    const center = layer.getBounds ? layer.getBounds().getCenter() : null;
    const city = center && citys.find(item =>
        Math.abs(item.lat - center.lat) < 0.001 &&
        Math.abs(item.lng - center.lng) < 0.001
    );

    document.getElementById("panelCountryName").innerText = `${countryName} (${ownerTag})`;
    document.getElementById("panelAreaName").innerText = props.name || props.NAME || props.name_latin || "行政区画";

    const relationBadge = document.getElementById("panelRelation");
    if (relationBadge) {
        relationBadge.innerText = ownerTag === playerCountry ? "自国" : "敵対 / 交戦中";
        relationBadge.style.background = ownerTag === playerCountry ? "#007bff" : "#dc3545";
    }

    const hpBar = document.getElementById("panelHpBar");
    const hpText = document.getElementById("panelHpText");
    const cityType = document.getElementById("panelCityType");
    if (city) {
        const hp = city.hp || 100;
        if (hpBar) hpBar.style.width = `${hp}%`;
        if (hpText) hpText.innerText = `${hp} / 100`;
        if (cityType) cityType.innerText = `${getCitySymbol(city.type)} ${getCityTypeName(city.type)}`;
    } else {
        if (hpBar) hpBar.style.width = "0%";
        if (hpText) hpText.innerText = "0 / 0";
        if (cityType) cityType.innerText = "都市なし（進軍可能）";
    }

    const actionArea = document.getElementById("panelActionArea");

    // 自国領の場合：都市再構築メニューを表示
    if (ownerTag === playerCountry) {
        actionArea.innerHTML = `
            <label>都市の再構築</label>
            <div class="rebuild-buttons">
                <button onclick="rebuildSelectedCity('military')">⚔️ 軍事都市</button>
                <button onclick="rebuildSelectedCity('industrial')">🏭 工業都市</button>
                <button onclick="rebuildSelectedCity('civilian')">🏙️ 民需都市</button>
            </div>
        `;
    } 
    // 他国領の場合：攻撃ボタンを表示！
    else {
        actionArea.innerHTML = `
            <button onclick="startAttackSelection()" style="width:100%; padding:12px; background:#b40000; color:white; font-weight:bold; border:none; border-radius:5px; cursor:pointer;">
                ⚔️ 攻撃を開始する
            </button>
        `;
    }

    document.getElementById("sideInfoPanel").classList.add("open");
}

// 1. 「攻撃」ボタンを押したときの処理
function startAttackSelection() {
    if (!selectedLayer) return;

    attackTargetLayer = selectedLayer;
    const targetOwner = attackTargetLayer.feature.properties.owner;

    isAttackSelecting = true;
    closeSidePanel();

    // 画面上部にメッセージ表示
    document.getElementById("attackNoticeBar").style.display = "block";

    // 自国と攻撃対象国だけをハイライト（他は暗くする）
    highlightWarringCountries(targetOwner);
}

// マップ上のハイライト処理
function highlightWarringCountries(targetOwnerTag) {
    map.eachLayer(layer => {
        if (layer.feature && layer.feature.properties) {
            const owner = layer.feature.properties.owner;
            if (owner === playerCountry || owner === targetOwnerTag) {
                layer.setStyle({ fillOpacity: 0.8, weight: 2 }); // 強調
            } else {
                layer.setStyle({ fillOpacity: 0.1, weight: 1 }); // 暗く減光
            }
        }
    });
}

// ハイライト解除処理
function resetMapHighlight() {
    map.eachLayer(layer => {
        if (layer.feature && layer.feature.properties) {
            const owner = layer.feature.properties.owner;
            const country = countriesData[owner];
            const baseColor = country ? country.color : "gray";
            layer.setStyle({ fillColor: baseColor, fillOpacity: 0.5, weight: 1 });
        }
    });
}

// 2. 攻撃選択中にプレイヤーが自国の軍事都市をクリックした時の処理
function handleMilitaryBaseSelectionForAttack(selectedMilitaryLayer) {
    const props = selectedMilitaryLayer.feature.properties;
    
    // 自領かつ軍事都市かチェック
    const center = selectedMilitaryLayer.getBounds().getCenter();
    const city = citys.find(c => c.owner === playerCountry && c.type === 'military' && Math.abs(c.lat - center.lat) < 0.001);

    if (props.owner !== playerCountry || !city) {
        alert("攻撃に使用する『自国の軍事都市』を選択してください！");
        return;
    }

    // 選択された軍事都市から出撃準備UIを表示
    showDispatchUI(city);
}

// 3. 人数選択バー（スライダー）のダイアログを出撃都市のサイドパネルに表示
function showDispatchUI(militaryCity) {
    document.getElementById("attackNoticeBar").style.display = "none";
    const actionArea = document.getElementById("panelActionArea");

    const maxTroops = 10000; // 仮の保有最大兵力（リソース変数と連動可能）

    actionArea.innerHTML = `
        <label><b>⚔️ 出撃兵力の選択 (${militaryCity.name})</b></label>
        <div style="margin: 15px 0;">
            <input type="range" id="troopSlider" min="100" max="${maxTroops}" step="100" value="1000" style="width:100%;" oninput="document.getElementById('troopCountDisplay').innerText = this.value">
            <div style="text-align:right; font-size:14px; font-weight:bold; margin-top:5px;">
                出撃数: <span id="troopCountDisplay">1000</span> 人
            </div>
        </div>
        <button onclick="confirmAttack('${militaryCity.name}')" style="width:100%; padding:12px; background:#e60000; color:white; font-size:16px; font-weight:bold; border:none; border-radius:5px; cursor:pointer;">
            🔴 攻撃決定
        </button>
    `;

    document.getElementById("sideInfoPanel").classList.add("open");
}

// 4. 「🔴 攻撃決定」を押したときの最終処理（宣戦布告＆進軍）
// 「🔴 攻撃決定」を押したときの最終処理（アニメーション発動）
function confirmAttack(sourceCityName) {
    if (!attackTargetLayer) return;

    const targetProps = attackTargetLayer.feature.properties;
    const targetOwner = targetProps.owner;
    const troopCount = parseInt(document.getElementById("troopSlider").value);

    // 1. 初めての進行だった場合、宣戦布告
    if (!warDeclaredCountries.includes(targetOwner)) {
        warDeclaredCountries.push(targetOwner);
        const enemyName = countriesData[targetOwner] ? countriesData[targetOwner].name : targetOwner;
        alert(`【宣戦布告】我が国は ${enemyName} に対して正式に宣戦布告し、進軍を開始しました！`);
    }

    // 2. 出発地と目的地座標の取得
    const targetCenter = attackTargetLayer.getBounds().getCenter();
    const sourceCity = citys.find(c => c.name === sourceCityName);
    if (!sourceCity) return;

    const countryColor = countriesData[playerCountry] ? countriesData[playerCountry].color : "blue";

    // ★ ここでしっかりパネルを閉じて中身をクリア！
    closeSidePanel();
    document.getElementById("panelActionArea").innerHTML = "";

    // モード解除＆案内バー・ハイライトリセット
    isAttackSelecting = false;
    document.getElementById("attackNoticeBar").style.display = "none";
    resetMapHighlight();

    // 3. 進軍アニメーションの開始
    animateArmyMovement(
        sourceCity.lat, sourceCity.lng,
        targetCenter.lat, targetCenter.lng,
        countryColor,
        troopCount,
        () => {
            alert(`【戦報】${sourceCityName} からの部隊が ${targetProps.name || '敵領土'} に到達しました！`);
            occupyArea(attackTargetLayer, playerCountry);
            attackTargetLayer = null;
        }
    );
}
// 進軍アニメーション実行関数（左下パネル連動版）
function animateArmyMovement(startLat, startLng, targetLat, targetLng, countryColor, troopCount, onArrival) {
    const armyGroup = L.layerGroup().addTo(map);
    const dotsCount = Math.min(Math.max(Math.floor(troopCount / 500), 3), 10);
    const dots = [];

    // 1. 左下UIに部隊カードを追加
    const panel = document.getElementById("activeArmyPanel");
    const armyId = "army-" + Date.now();
    
    if (panel) {
        const cardHTML = `
            <div id="${armyId}" class="army-card" style="border-left-color: ${countryColor};">
                <div class="army-card-title">
                    <span>⚔️ 行軍部隊 (${troopCount}名)</span>
                    <span id="${armyId}-percent">0%</span>
                </div>
                <div class="army-progress-bar">
                    <div id="${armyId}-fill" class="army-progress-fill" style="background:${countryColor};"></div>
                </div>
            </div>
        `;
        panel.insertAdjacentHTML('beforeend', cardHTML);
    }

    // 2. マップ上の点々を生成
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

    const speed = 0.005;
    let progress = 0;

    const interval = setInterval(() => {
        progress += speed;

        // 左下カードのゲージ＆%をリアルタイム更新
        const percentVal = Math.min(Math.floor(progress * 100), 100);
        const fillEl = document.getElementById(`${armyId}-fill`);
        const percentEl = document.getElementById(`${armyId}-percent`);
        
        if (fillEl) fillEl.style.width = percentVal + "%";
        if (percentEl) percentEl.innerText = percentVal + "%";

        if (progress >= 1.0) {
            // 到着時：マップアイコンと左下カードを消去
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
            const currentDotLat = currentLat + d.offsetX + (Math.random() - 0.5) * 0.002;
            const currentDotLng = currentLng + d.offsetY + (Math.random() - 0.5) * 0.002;
            d.marker.setLatLng([currentDotLat, currentDotLng]);
        });
    }, 50);
}
// 攻撃選択をキャンセルする処理
function cancelAttackSelection() {
    isAttackSelecting = false;
    attackTargetLayer = null;

    // 案内バーを隠す
    const noticeBar = document.getElementById("attackNoticeBar");
    if (noticeBar) noticeBar.style.display = "none";

    // マップの暗転（ハイライト）を解除して元の見た目に戻す
    resetMapHighlight();

    // サイドパネルも閉じる
    closeSidePanel();

    console.log("攻撃選択をキャンセルしました。");
}