// 頂点の間引き（Turf 不要）。tolerance(度)より近い連続頂点を捨てる。リングは4点以上を保つ。
function simplifyGeoJSON(data, tolerance) {
    const t2 = tolerance * tolerance;
    const ring = (r) => {
        if (r.length <= 8) return r;
        const out = [r[0]];
        let last = r[0];
        for (let i = 1; i < r.length - 1; i++) {
            const dx = r[i][0] - last[0], dy = r[i][1] - last[1];
            if (dx * dx + dy * dy >= t2) { out.push(r[i]); last = r[i]; }
        }
        out.push(r[r.length - 1]);
        return out.length >= 4 ? out : r;
    };
    data.features.forEach(f => {
        const g = f.geometry;
        if (!g) return;
        if (g.type === 'Polygon') g.coordinates = g.coordinates.map(ring);
        else if (g.type === 'MultiPolygon') g.coordinates = g.coordinates.map(p => p.map(ring));
    });
    return data;
}

// main.js - 起動処理（国データ読込→各国の地図読込→隣接グラフ）
// 他の全ファイルの定義が揃ってから実行するため、必ず最後に読み込む。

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
                        data = simplifyGeoJSON(data, 0.005);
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
                initDistrictPopulations();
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
