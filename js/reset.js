// reset.js - 地図・領土・ゲーム状態のリセット
// （game.js を分割したファイル。読み込み順は index.html を参照）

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
    if (layer.capitalMarker) {
        map.removeLayer(layer.capitalMarker);
        layer.capitalMarker = null;
    }
    layer._labelHtml = null;
    layer._popupHtml = null;
    cityVisualLayers.delete(layer);
    if (layer.garrisonMarker) { map.removeLayer(layer.garrisonMarker); layer.garrisonMarker = null; }
    layer.garrisons = null;
    layer._garrisonHtml = null;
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
    if (typeof resetDiplomacy === 'function') resetDiplomacy();   // 戦争・緊張の関係を初期に戻す
    if (typeof resetCpu === 'function') resetCpu();
    if (typeof resetGarrisons === 'function') resetGarrisons();
    isAttackSelecting = false;
    isChoosingTarget = false;
    hideTargetNoticeBar();
    infoPanelLayer = null;
    attackTargetLayer = null;
    attackTargets = [];
    attackTargetWeights = new Map();
    clearPlanArrows();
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
    if (typeof applyFrontline === 'function') applyFrontline();   // 開始時の戦線に合わせて領土を入れ替える
}

let citys = [];
