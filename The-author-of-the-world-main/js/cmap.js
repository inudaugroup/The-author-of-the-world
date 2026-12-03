// cmap.js - Canvas 地図エンジン（Leaflet 互換 API）
// ----------------------------------------------------------------------------------
//  Leaflet をやめて、メルカトル投影の canvas に GeoJSON の陸地を自前で描く。
//  既存のゲームコード（L.map / L.geoJSON / L.marker / L.circle / map.on など）をそのまま動かせるよう、
//  使っている Leaflet の機能だけを同じ名前・同じ形で再現している（グローバル L を定義する）。
//
//  速さの理由
//   ・頂点はキャッシュした世界座標（0〜1）で持ち、ズーム・移動のたびに再投影しない
//   ・ズームごとに頂点を間引いた版（LOD）を使う（画面上で 0.7px 以内の点は捨てる）
//   ・画面外・1px未満の区画は描かない
//   ・マーカー（divIcon）は DOM の重ね合わせ。画面外のものは非表示（手順3で canvas 描画に置き換える予定）
// ----------------------------------------------------------------------------------
(function (global) {
    'use strict';

    const TILE = 256;
    const MAX_LAT = 85.0511287798;
    const DEG = Math.PI / 180;

    // ---------- 投影（Web Mercator。世界は x,y とも 0〜1） ----------
    function lngToX(lng) { return (lng + 180) / 360; }
    function latToY(lat) {
        lat = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
        const s = Math.sin(lat * DEG);
        return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    }
    function xToLng(x) { return x * 360 - 180; }
    function yToLat(y) {
        const n = Math.PI - 2 * Math.PI * y;
        return Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))) / DEG;
    }

    // ---------- 基本の型 ----------
    function LatLng(lat, lng) { this.lat = +lat; this.lng = +lng; }
    LatLng.prototype.distanceTo = function (o) {
        o = toLatLng(o);
        const R = 6371000, dLat = (o.lat - this.lat) * DEG, dLng = (o.lng - this.lng) * DEG;
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(this.lat * DEG) * Math.cos(o.lat * DEG) * Math.sin(dLng / 2) ** 2;
        return 2 * R * Math.asin(Math.sqrt(a));
    };
    function toLatLng(a, b) {
        if (a instanceof LatLng) return a;
        if (Array.isArray(a)) return new LatLng(a[0], a[1]);
        if (a && typeof a === 'object' && 'lat' in a) return new LatLng(a.lat, 'lng' in a ? a.lng : a.lon);
        if (a === undefined || a === null) return a;
        return new LatLng(a, b);
    }

    function Point(x, y) { this.x = x; this.y = y; }
    Point.prototype.distanceTo = function (o) { return Math.hypot(this.x - o.x, this.y - o.y); };

    function LatLngBounds(a, b) {
        this._s = Infinity; this._w = Infinity; this._n = -Infinity; this._e = -Infinity;
        if (a) {
            const list = (b !== undefined) ? [a, b] : (Array.isArray(a) && !(typeof a[0] === 'number') ? a : [a]);
            list.forEach(p => this.extend(p));
        }
    }
    LatLngBounds.prototype.extend = function (p) {
        if (p instanceof LatLngBounds) { this.extend([p._s, p._w]); this.extend([p._n, p._e]); return this; }
        p = toLatLng(p);
        if (p.lat < this._s) this._s = p.lat;
        if (p.lat > this._n) this._n = p.lat;
        if (p.lng < this._w) this._w = p.lng;
        if (p.lng > this._e) this._e = p.lng;
        return this;
    };
    LatLngBounds.prototype.isValid = function () { return this._s <= this._n; };
    LatLngBounds.prototype.getSouth = function () { return this._s; };
    LatLngBounds.prototype.getNorth = function () { return this._n; };
    LatLngBounds.prototype.getWest = function () { return this._w; };
    LatLngBounds.prototype.getEast = function () { return this._e; };
    LatLngBounds.prototype.getSouthWest = function () { return new LatLng(this._s, this._w); };
    LatLngBounds.prototype.getNorthEast = function () { return new LatLng(this._n, this._e); };
    LatLngBounds.prototype.getCenter = function () { return new LatLng((this._s + this._n) / 2, (this._w + this._e) / 2); };
    LatLngBounds.prototype.contains = function (o) {
        if (o instanceof LatLngBounds) return this.contains([o._s, o._w]) && this.contains([o._n, o._e]);
        o = toLatLng(o);
        return o.lat >= this._s && o.lat <= this._n && o.lng >= this._w && o.lng <= this._e;
    };
    LatLngBounds.prototype.intersects = function (o) {
        return o._s <= this._n && o._n >= this._s && o._w <= this._e && o._e >= this._w;
    };

    // ---------- イベント ----------
    function Evented() { this._ev = {}; }
    Evented.prototype.on = function (types, fn, ctx) {
        String(types).split(/\s+/).forEach(t => { (this._ev[t] = this._ev[t] || []).push({ fn: fn, ctx: ctx }); });
        return this;
    };
    Evented.prototype.off = function (types, fn) {
        String(types).split(/\s+/).forEach(t => {
            if (!this._ev[t]) return;
            this._ev[t] = fn ? this._ev[t].filter(h => h.fn !== fn) : [];
        });
        return this;
    };
    Evented.prototype.fire = function (type, data) {
        const list = this._ev[type];
        if (!list || !list.length) return this;
        const e = Object.assign({ type: type, target: this }, data || {});
        list.slice().forEach(h => h.fn.call(h.ctx || this, e));
        return this;
    };

    function inherit(Child, Parent) {
        Child.prototype = Object.create(Parent.prototype);
        Child.prototype.constructor = Child;
    }

    // ---------- Layer 基底 ----------
    function Layer(options) {
        Evented.call(this);
        this.options = Object.assign({}, options || {});
        this._map = null;
        this._popupContent = null;
    }
    inherit(Layer, Evented);
    Layer.prototype.addTo = function (target) { target.addLayer(this); return this; };
    Layer.prototype.remove = function () { if (this._map) this._map.removeLayer(this); return this; };
    Layer.prototype.bindPopup = function (content) {
        this._popupContent = content;
        if (this._map && this._map._popupLayer === this) this._map._refreshPopup();
        return this;
    };
    Layer.prototype.unbindPopup = function () { this._popupContent = null; return this; };
    Layer.prototype.openPopup = function (latlng) { if (this._map) this._map._openPopup(this, latlng ? toLatLng(latlng) : this._popupLatLng()); return this; };
    Layer.prototype.closePopup = function () { if (this._map && this._map._popupLayer === this) this._map._closePopup(); return this; };
    Layer.prototype._popupLatLng = function () { return this.getLatLng ? this.getLatLng() : (this.getBounds ? this.getBounds().getCenter() : null); };
    Layer.prototype._invalidate = function () { if (this._map) this._map._invalidate(); };

    // ---------- LayerGroup / FeatureGroup ----------
    function LayerGroup(layers) {
        Layer.call(this);
        this._layers = [];
        (layers || []).forEach(l => this.addLayer(l));
    }
    inherit(LayerGroup, Layer);
    LayerGroup.prototype.addLayer = function (layer) {
        if (this._layers.indexOf(layer) < 0) this._layers.push(layer);
        layer._group = this;
        if (this._map) this._map.addLayer(layer);
        return this;
    };
    LayerGroup.prototype.removeLayer = function (layer) {
        const i = this._layers.indexOf(layer);
        if (i >= 0) this._layers.splice(i, 1);
        if (this._map) this._map.removeLayer(layer);
        return this;
    };
    LayerGroup.prototype.clearLayers = function () { this._layers.slice().forEach(l => this.removeLayer(l)); return this; };
    LayerGroup.prototype.eachLayer = function (fn, ctx) { this._layers.slice().forEach(l => fn.call(ctx, l)); return this; };
    LayerGroup.prototype.getLayers = function () { return this._layers.slice(); };
    LayerGroup.prototype.hasLayer = function (l) { return this._layers.indexOf(l) >= 0; };
    LayerGroup.prototype.getBounds = function () {
        const b = new LatLngBounds();
        this._layers.forEach(l => { if (l.getBounds) b.extend(l.getBounds()); else if (l.getLatLng) b.extend(l.getLatLng()); });
        return b;
    };
    LayerGroup.prototype.setStyle = function (style) { this._layers.forEach(l => l.setStyle && l.setStyle(style)); return this; };

    // ---------- Path 共通（スタイル） ----------
    const PATH_DEFAULTS = { stroke: true, color: '#3388ff', weight: 3, opacity: 1, fill: true, fillOpacity: 0.2, dashArray: null, interactive: true };

    function PathLayer(options) { Layer.call(this, Object.assign({}, PATH_DEFAULTS, options || {})); }
    inherit(PathLayer, Layer);
    PathLayer.prototype.setStyle = function (style) { Object.assign(this.options, style || {}); this._invalidate(); return this; };
    PathLayer.prototype._fillColor = function () { return this.options.fillColor || this.options.color; };
    PathLayer.prototype._applyStyle = function (ctx, fillDefault) {
        const o = this.options;
        if ((o.fill !== false) && fillDefault !== false) {
            ctx.globalAlpha = o.fillOpacity;
            ctx.fillStyle = this._fillColor();
        }
        ctx.lineWidth = o.weight;
        ctx.strokeStyle = o.color;
        ctx.lineCap = o.lineCap || 'round';
        ctx.lineJoin = o.lineJoin || 'round';
        ctx.setLineDash(o.dashArray ? String(o.dashArray).split(/[\s,]+/).map(Number).filter(n => !isNaN(n)) : []);
    };

    // ---------- Polygon（GeoJSON の区画。頂点は世界座標で保持し、LOD を作る） ----------
    function Ring(coords) {   // coords: [[lng,lat], ...]
        const n = coords.length;
        const a = new Float64Array(n * 2);
        let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
        for (let i = 0; i < n; i++) {
            const x = lngToX(coords[i][0]), y = latToY(coords[i][1]);
            a[2 * i] = x; a[2 * i + 1] = y;
            if (x < minx) minx = x; if (x > maxx) maxx = x;
            if (y < miny) miny = y; if (y > maxy) maxy = y;
        }
        this.full = a;
        this.bbox = [minx, miny, maxx, maxy];
        this.lod = {};
        this.latlngs = null;
        this._coords = coords;
    }

    // 画面上で tol 以内の点を捨てる（O(n)）。始点と終点は残す
    function simplifyRing(src, tol) {
        const n = src.length / 2;
        if (n <= 5) return src;
        const out = [src[0], src[1]];
        let lx = src[0], ly = src[1];
        const t2 = tol * tol;
        for (let i = 1; i < n - 1; i++) {
            const x = src[2 * i], y = src[2 * i + 1];
            const dx = x - lx, dy = y - ly;
            if (dx * dx + dy * dy >= t2) { out.push(x, y); lx = x; ly = y; }
        }
        out.push(src[2 * (n - 1)], src[2 * (n - 1) + 1]);
        return out.length >= 8 ? Float64Array.from(out) : src;
    }

    Ring.prototype.getLOD = function (level) {
        let a = this.lod[level];
        if (a) return a;
        const tol = 0.7 / (TILE * Math.pow(2, level));     // 世界座標での許容誤差（画面で約0.7px）
        a = simplifyRing(this.full, tol);
        this.lod[level] = a;
        return a;
    };

    Ring.prototype.getLatLngs = function () {
        if (!this.latlngs) this.latlngs = this._coords.map(c => new LatLng(c[1], c[0]));
        return this.latlngs;
    };

    function Polygon(feature, options) {
        PathLayer.call(this, options);
        this.feature = feature;
        this.polys = [];    // [{ rings: [Ring...], bbox }]
        this._bounds = new LatLngBounds();
        const g = feature.geometry;
        const polys = !g ? [] : (g.type === 'Polygon' ? [g.coordinates] : (g.type === 'MultiPolygon' ? g.coordinates : []));
        polys.forEach(pc => {
            const rings = pc.map(r => new Ring(r));
            if (!rings.length) return;
            this.polys.push({ rings: rings, bbox: rings[0].bbox });
            pc.forEach(r => r.forEach(c => this._bounds.extend([c[1], c[0]])));
        });
        this._geomType = g ? g.type : null;
    }
    inherit(Polygon, PathLayer);
    Polygon.prototype.getBounds = function () { return this._bounds; };
    Polygon.prototype.toGeoJSON = function () { return { type: 'Feature', properties: this.feature.properties, geometry: this.feature.geometry }; };
    Polygon.prototype.getLatLngs = function () {
        const f = p => p.rings.map(r => r.getLatLngs());
        return this._geomType === 'Polygon' ? f(this.polys[0]) : this.polys.map(f);
    };

    Polygon.prototype._draw = function (ctx, v) {
        const level = v.level, cx = v.cx, cy = v.cy, S = v.S, hw = v.hw, hh = v.hh;
        const W = v.W, H = v.H;
        let any = false;
        ctx.beginPath();
        for (let pi = 0; pi < this.polys.length; pi++) {
            const poly = this.polys[pi], b = poly.bbox;
            // 画面外は描かない
            const sx0 = (b[0] - cx) * S + hw, sx1 = (b[2] - cx) * S + hw;
            const sy0 = (b[1] - cy) * S + hh, sy1 = (b[3] - cy) * S + hh;
            if (sx1 < -4 || sx0 > W + 4 || sy1 < -4 || sy0 > H + 4) continue;
            if (sx1 - sx0 < 0.4 && sy1 - sy0 < 0.4) continue;      // 1px未満の島は描かない
            for (let ri = 0; ri < poly.rings.length; ri++) {
                const arr = poly.rings[ri].getLOD(level);
                const n = arr.length;
                let X = (arr[0] - cx) * S + hw, Y = (arr[1] - cy) * S + hh;
                ctx.moveTo(X, Y);
                for (let i = 2; i < n; i += 2) {
                    ctx.lineTo((arr[i] - cx) * S + hw, (arr[i + 1] - cy) * S + hh);
                }
                ctx.closePath();
                any = true;
            }
        }
        if (!any) return;
        const o = this.options;
        if (o.fill !== false) {
            ctx.globalAlpha = o.fillOpacity;
            ctx.fillStyle = this._fillColor();
            ctx.fill('evenodd');
        }
        if (o.stroke !== false && o.weight > 0) {
            ctx.globalAlpha = o.opacity;
            ctx.lineWidth = o.weight;
            ctx.strokeStyle = o.color;
            ctx.lineJoin = 'round';
            ctx.setLineDash(o.dashArray ? String(o.dashArray).split(/[\s,]+/).map(Number).filter(n => !isNaN(n)) : []);
            ctx.stroke();
        }
    };

    // 画面上の点（世界座標 wx,wy）が区画の中か（偶奇規則）
    Polygon.prototype._contains = function (wx, wy, level) {
        for (let pi = 0; pi < this.polys.length; pi++) {
            const poly = this.polys[pi], b = poly.bbox;
            if (wx < b[0] || wx > b[2] || wy < b[1] || wy > b[3]) continue;
            let inside = false;
            for (let ri = 0; ri < poly.rings.length; ri++) {
                const a = poly.rings[ri].getLOD(level), n = a.length / 2;
                for (let i = 0, j = n - 1; i < n; j = i++) {
                    const xi = a[2 * i], yi = a[2 * i + 1], xj = a[2 * j], yj = a[2 * j + 1];
                    if (((yi > wy) !== (yj > wy)) && (wx < (xj - xi) * (wy - yi) / (yj - yi) + xi)) inside = !inside;
                }
            }
            if (inside) return true;
        }
        return false;
    };

    // ---------- GeoJSON ----------
    function GeoJSON(data, options) {
        LayerGroup.call(this);
        options = options || {};
        this._gjOptions = options;
        const feats = !data ? [] : (data.type === 'FeatureCollection' ? data.features : (data.type === 'Feature' ? [data] : []));
        feats.forEach(f => {
            if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) return;
            const st = typeof options.style === 'function' ? options.style(f) : options.style;
            const layer = new Polygon(f, st);
            if (options.onEachFeature) options.onEachFeature(f, layer);
            this._layers.push(layer);
            layer._group = this;
        });
    }
    inherit(GeoJSON, LayerGroup);

    // ---------- Circle / CircleMarker ----------
    function CircleMarker(latlng, options) {
        PathLayer.call(this, Object.assign({ radius: 10 }, options || {}));
        this._ll = toLatLng(latlng);
    }
    inherit(CircleMarker, PathLayer);
    CircleMarker.prototype.getLatLng = function () { return this._ll; };
    CircleMarker.prototype.setLatLng = function (ll) { this._ll = toLatLng(ll); this._invalidate(); return this; };
    CircleMarker.prototype.setRadius = function (r) { this.options.radius = r; this._invalidate(); return this; };
    CircleMarker.prototype.getRadius = function () { return this.options.radius; };
    CircleMarker.prototype._pxRadius = function (v) { return this.options.radius; };
    CircleMarker.prototype._draw = function (ctx, v) {
        const p = v.project(this._ll);
        const r = this._pxRadius(v);
        if (p.x < -r - 10 || p.x > v.W + r + 10 || p.y < -r - 10 || p.y > v.H + r + 10) return;
        const o = this.options;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.5, r), 0, Math.PI * 2);
        if (o.fill !== false) { ctx.globalAlpha = o.fillOpacity; ctx.fillStyle = this._fillColor(); ctx.fill(); }
        if (o.stroke !== false && o.weight > 0) {
            ctx.globalAlpha = o.opacity; ctx.lineWidth = o.weight; ctx.strokeStyle = o.color;
            ctx.setLineDash(o.dashArray ? String(o.dashArray).split(/[\s,]+/).map(Number).filter(n => !isNaN(n)) : []);
            ctx.stroke();
        }
    };
    CircleMarker.prototype._hit = function (px, py, v) {
        const p = v.project(this._ll), r = this._pxRadius(v) + this.options.weight / 2 + 1;
        return (px - p.x) * (px - p.x) + (py - p.y) * (py - p.y) <= r * r;
    };

    function Circle(latlng, options) {          // radius はメートル
        CircleMarker.call(this, latlng, Object.assign({ radius: 10 }, options || {}));
    }
    inherit(Circle, CircleMarker);
    Circle.prototype._pxRadius = function (v) {
        const mpp = 40075016.686 * Math.cos(this._ll.lat * DEG) / (TILE * Math.pow(2, v.zoom));
        return this.options.radius / mpp;
    };

    // ---------- Polyline / Rectangle ----------
    function Polyline(latlngs, options) {
        PathLayer.call(this, Object.assign({ fill: false }, options || {}));
        this._lls = (latlngs || []).map(toLatLng);
    }
    inherit(Polyline, PathLayer);
    Polyline.prototype.setLatLngs = function (l) { this._lls = (l || []).map(toLatLng); this._invalidate(); return this; };
    Polyline.prototype.getLatLngs = function () { return this._lls; };
    Polyline.prototype.getBounds = function () { return new LatLngBounds(this._lls); };
    Polyline.prototype._draw = function (ctx, v) {
        if (this._lls.length < 2) return;
        const o = this.options;
        ctx.beginPath();
        this._lls.forEach((ll, i) => { const p = v.project(ll); if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); });
        if (this._closed) ctx.closePath();
        if (this._closed && o.fill !== false) { ctx.globalAlpha = o.fillOpacity; ctx.fillStyle = this._fillColor(); ctx.fill(); }
        if (o.stroke !== false && o.weight > 0) {
            ctx.globalAlpha = o.opacity; ctx.lineWidth = o.weight; ctx.strokeStyle = o.color;
            ctx.lineJoin = 'round'; ctx.lineCap = 'round';
            ctx.setLineDash(o.dashArray ? String(o.dashArray).split(/[\s,]+/).map(Number).filter(n => !isNaN(n)) : []);
            ctx.stroke();
        }
    };
    Polyline.prototype._hit = function () { return false; };

    function Rectangle(bounds, options) {
        Polyline.call(this, [], Object.assign({ fill: true }, options || {}));
        this._closed = true;
        this.setBounds(bounds);
    }
    inherit(Rectangle, Polyline);
    Rectangle.prototype.setBounds = function (b) {
        b = b instanceof LatLngBounds ? b : new LatLngBounds(b);
        this._b = b;
        this._lls = [b.getSouthWest(), new LatLng(b._n, b._w), b.getNorthEast(), new LatLng(b._s, b._e)];
        this._invalidate();
        return this;
    };
    Rectangle.prototype.getBounds = function () { return this._b; };

    // ---------- Icon / Marker（DOM の重ね合わせ） ----------
    function DivIcon(options) {
        this.options = Object.assign({ iconSize: [12, 12], className: 'leaflet-div-icon', html: '' }, options || {});
    }
    function Icon(options) { this.options = Object.assign({}, options || {}); }

    function Marker(latlng, options) {
        Layer.call(this, Object.assign({ icon: new DivIcon(), interactive: true, zIndexOffset: 0 }, options || {}));
        this._ll = toLatLng(latlng);
        this._el = null;
    }
    inherit(Marker, Layer);
    Marker.prototype.getLatLng = function () { return this._ll; };
    Marker.prototype.setLatLng = function (ll) { this._ll = toLatLng(ll); this._posDirty = true; this._invalidate(); return this; };
    Marker.prototype.getElement = function () { return this._el; };
    Marker.prototype.setIcon = function (icon) { this.options.icon = icon; if (this._el) this._buildIcon(); this._posDirty = true; this._invalidate(); return this; };
    Marker.prototype.setZIndexOffset = function (z) { this.options.zIndexOffset = z; this._posDirty = true; this._invalidate(); return this; };
    Marker.prototype._buildIcon = function () {
        const o = this.options.icon.options;
        const el = this._el;
        el.className = 'cm-marker leaflet-marker-icon ' + (o.className || '') + (this.options.interactive ? ' cm-interactive leaflet-interactive' : '');
        el.innerHTML = o.html || '';
        const size = o.iconSize ? toPoint(o.iconSize) : null;
        const anchor = o.iconAnchor ? toPoint(o.iconAnchor) : (size ? new Point(size.x / 2, size.y / 2) : null);
        el.style.marginLeft = anchor ? (-anchor.x) + 'px' : '';
        el.style.marginTop = anchor ? (-anchor.y) + 'px' : '';
        el.style.width = size ? size.x + 'px' : '';
        el.style.height = size ? size.y + 'px' : '';
        el.style.pointerEvents = this.options.interactive ? 'auto' : 'none';
    };
    function toPoint(a) { return Array.isArray(a) ? new Point(a[0], a[1]) : a; }

    // ---------- 地図本体 ----------
    const CSS = `
        .cm-container { position: relative; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab; }
        .cm-container.cm-dragging { cursor: grabbing; }
        .cm-canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: block; }
        .cm-pane { position: absolute; left: 0; top: 0; width: 100%; height: 100%; overflow: hidden; pointer-events: none; }
        .cm-marker { position: absolute; left: 0; top: 0; display: block; will-change: transform; }
        .cm-marker.cm-interactive { cursor: pointer; }
        .cm-popup { position: absolute; left: 0; top: 0; pointer-events: auto; background: #fff; color: #222; padding: 10px 26px 10px 12px;
            border-radius: 8px; box-shadow: 0 3px 14px rgba(0,0,0,0.4); font: 13px/1.4 sans-serif; min-width: 80px; max-width: 280px; transform-origin: 0 0; }
        .cm-popup::after { content: ''; position: absolute; left: 50%; bottom: -8px; margin-left: -8px; border: 8px solid transparent; border-bottom: 0; border-top-color: #fff; }
        .cm-popup-close { position: absolute; right: 6px; top: 4px; border: 0; background: none; font-size: 16px; line-height: 1; cursor: pointer; color: #777; }
    `;
    function injectCSS() {
        if (document.getElementById('cmapStyle')) return;
        const st = document.createElement('style');
        st.id = 'cmapStyle';
        st.textContent = CSS;
        document.head.appendChild(st);
    }

    function CMap(el, options) {
        Evented.call(this);
        injectCSS();
        this.options = Object.assign({ minZoom: 3, maxZoom: 18, seaColor: '#0b2a45', landColor: '#3a3a35' }, options || {});
        const c = typeof el === 'string' ? document.getElementById(el) : el;
        this._container = c;
        c.classList.add('cm-container', 'leaflet-container');
        c.style.isolation = 'isolate';   // マーカーの重なり順を地図の中に閉じ込める（外交画面などの上に出てこないように）
        this._canvas = document.createElement('canvas');
        this._canvas.className = 'cm-canvas';
        c.appendChild(this._canvas);
        this._ctx = this._canvas.getContext('2d');
        this._markerPane = document.createElement('div'); this._markerPane.className = 'cm-pane';
        this._popupPane = document.createElement('div'); this._popupPane.className = 'cm-pane';
        c.appendChild(this._markerPane);
        c.appendChild(this._popupPane);

        this._layers = new Set();       // 追加済みのレイヤー（追加順）
        this._polys = [];               // 描画・判定する区画（追加順）
        this._vectors = [];             // 円・線・長方形（追加順）
        this._markers = [];
        this._backdrop = [];            // 背景（海など。判定しない）
        this._seaImg = null;
        if (this.options.seaImage) { const im = new Image(); im.onload = () => { this._seaImg = im; this._invalidate(); }; im.src = this.options.seaImage; }
        this._center = { x: 0.5, y: 0.3 };
        this._zoom = 3;
        this._zoomAnim = null;
        this._moveAnim = null;
        this._W = 1; this._H = 1;
        this._dragEnabled = true;
        this._dirty = true;
        this._raf = 0;
        this._viewVersion = 0;
        this._markerVersion = 0;
        this._popupLayer = null;
        this._popupEl = null;
        this._popupLL = null;

        const self = this;
        this.dragging = {
            enable() { self._dragEnabled = true; return self; },
            disable() { self._dragEnabled = false; return self; },
            enabled() { return self._dragEnabled; }
        };

        this._bindEvents();
        this._resize();
        if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => this._resize()).observe(c);
        else window.addEventListener('resize', () => this._resize());
    }
    inherit(CMap, Evented);

    // --- レイヤー管理 ---
    CMap.prototype.addLayer = function (layer) {
        if (this._layers.has(layer)) return this;
        this._layers.add(layer);
        layer._map = this;
        if (layer instanceof Polygon) this._polys.push(layer);
        else if (layer instanceof PathLayer) this._vectors.push(layer);
        else if (layer instanceof Marker) {
            layer._el = document.createElement('div');
            layer._el._cmLayer = layer;
            layer._buildIcon();
            this._markerPane.appendChild(layer._el);
            layer._posDirty = true;
            this._markers.push(layer);
        }
        if (layer instanceof LayerGroup) layer._layers.forEach(l => this.addLayer(l));
        this._invalidate();
        return this;
    };
    CMap.prototype.removeLayer = function (layer) {
        if (!this._layers.has(layer)) return this;
        this._layers.delete(layer);
        if (layer instanceof LayerGroup) layer._layers.forEach(l => this.removeLayer(l));
        if (layer instanceof Polygon) { const i = this._polys.indexOf(layer); if (i >= 0) this._polys.splice(i, 1); }
        else if (layer instanceof PathLayer) { const i = this._vectors.indexOf(layer); if (i >= 0) this._vectors.splice(i, 1); }
        else if (layer instanceof Marker) {
            const i = this._markers.indexOf(layer); if (i >= 0) this._markers.splice(i, 1);
            if (layer._el && layer._el.parentNode) layer._el.parentNode.removeChild(layer._el);
            layer._el = null;
        }
        if (this._popupLayer === layer) this._closePopup();
        layer._map = null;
        this._invalidate();
        return this;
    };
    CMap.prototype.hasLayer = function (l) { return this._layers.has(l); };
    CMap.prototype.eachLayer = function (fn, ctx) { Array.from(this._layers).forEach(l => fn.call(ctx, l)); return this; };

    // 背景（海のポリゴンなど）。判定はしない
    CMap.prototype.setBackdrop = function (geojson, style) {
        this._backdrop = [];
        const g = new GeoJSON(geojson, { style: style });
        g._layers.forEach(l => this._backdrop.push(l));
        this._invalidate();
        return this;
    };

    // --- ビュー ---
    CMap.prototype._S = function (z) { return TILE * Math.pow(2, z === undefined ? this._zoom : z); };
    CMap.prototype.getZoom = function () { return this._zoom; };
    CMap.prototype.getSize = function () { return new Point(this._W, this._H); };
    CMap.prototype.getContainer = function () { return this._container; };
    CMap.prototype.getCenter = function () { return new LatLng(yToLat(this._center.y), xToLng(this._center.x)); };
    CMap.prototype.getBounds = function () {
        return new LatLngBounds(this.containerPointToLatLng([0, this._H]), this.containerPointToLatLng([this._W, 0]));
    };
    CMap.prototype.setMaxBounds = function (b) { this._maxBounds = b; return this; };
    CMap.prototype.invalidateSize = function () { this._resize(); return this; };

    CMap.prototype._clampView = function () {
        const S = this._S();
        const c = this._center;
        const halfW = this._W / 2 / S, halfH = this._H / 2 / S;
        c.x = (halfW * 2 >= 1) ? 0.5 : Math.max(halfW, Math.min(1 - halfW, c.x));
        c.y = (halfH * 2 >= 1) ? 0.5 : Math.max(halfH, Math.min(1 - halfH, c.y));
    };
    CMap.prototype._setView = function (cx, cy, z) {
        this._center.x = cx; this._center.y = cy;
        const zoomChanged = z !== this._zoom;
        this._zoom = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, z));
        this._clampView();
        this._viewVersion++;
        this._invalidate();
        return zoomChanged;
    };
    CMap.prototype.setView = function (latlng, zoom, opts) {
        const ll = toLatLng(latlng);
        this._moveAnim = null; this._zoomAnim = null;
        this._setView(lngToX(ll.lng), latToY(ll.lat), zoom === undefined ? this._zoom : zoom);
        this.fire('zoomend'); this.fire('moveend');
        return this;
    };
    CMap.prototype._animateTo = function (cx, cy, z, ms) {
        z = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, z));
        if (!ms || ms <= 0) { this._moveAnim = null; this._setView(cx, cy, z); this.fire('zoomend'); this.fire('moveend'); return; }
        this._zoomAnim = null;
        this._moveAnim = { t0: performance.now(), ms: ms, cx0: this._center.x, cy0: this._center.y, z0: this._zoom, cx1: cx, cy1: cy, z1: z };
        this._invalidate();
    };
    CMap.prototype.flyTo = function (latlng, zoom, opts) {
        const ll = toLatLng(latlng); opts = opts || {};
        const ms = opts.animate === false ? 0 : (opts.duration !== undefined ? opts.duration * 1000 : 1000);
        this._animateTo(lngToX(ll.lng), latToY(ll.lat), zoom === undefined ? this._zoom : zoom, ms);
        return this;
    };
    CMap.prototype.panTo = function (latlng, opts) { return this.flyTo(latlng, this._zoom, opts); };
    CMap.prototype.getBoundsZoom = function (bounds, padding) {
        const sw = bounds.getSouthWest(), ne = bounds.getNorthEast();
        const wx = Math.abs(lngToX(ne.lng) - lngToX(sw.lng)) || 1e-9, wy = Math.abs(latToY(sw.lat) - latToY(ne.lat)) || 1e-9;
        const pad = padding || 0;
        const zx = Math.log2(Math.max(10, this._W - pad * 2) / (TILE * wx)), zy = Math.log2(Math.max(10, this._H - pad * 2) / (TILE * wy));
        return Math.min(zx, zy);
    };
    CMap.prototype.fitBounds = function (bounds, opts) {
        opts = opts || {};
        const b = bounds instanceof LatLngBounds ? bounds : new LatLngBounds(bounds);
        if (!b.isValid()) return this;
        let z = this.getBoundsZoom(b, opts.padding || 0);
        if (opts.maxZoom !== undefined) z = Math.min(z, opts.maxZoom);
        z = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, z));
        const sw = b.getSouthWest(), ne = b.getNorthEast();
        const cx = (lngToX(sw.lng) + lngToX(ne.lng)) / 2, cy = (latToY(sw.lat) + latToY(ne.lat)) / 2;
        const ms = opts.animate === false ? 0 : (opts.duration !== undefined ? opts.duration * 1000 : 800);
        this._animateTo(cx, cy, z, ms);
        return this;
    };

    // 画面座標（コンテナ内）⇔ 緯度経度
    CMap.prototype.latLngToContainerPoint = function (ll) {
        ll = toLatLng(ll);
        const S = this._S();
        return new Point((lngToX(ll.lng) - this._center.x) * S + this._W / 2, (latToY(ll.lat) - this._center.y) * S + this._H / 2);
    };
    CMap.prototype.containerPointToLatLng = function (p) {
        p = toPoint(p);
        const S = this._S();
        return new LatLng(yToLat((p.y - this._H / 2) / S + this._center.y), xToLng((p.x - this._W / 2) / S + this._center.x));
    };

    CMap.prototype._resize = function () {
        const r = this._container.getBoundingClientRect();
        const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
        const dpr = Math.min(2, global.devicePixelRatio || 1);
        if (W === this._W && H === this._H && dpr === this._dpr) return;
        this._W = W; this._H = H; this._dpr = dpr;
        this._canvas.width = Math.round(W * dpr);
        this._canvas.height = Math.round(H * dpr);
        this._clampView();
        this._viewVersion++;
        this._invalidate();
    };

    // --- 描画 ---
    CMap.prototype._invalidate = function () {
        this._dirty = true;
        if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this._frame(); });
    };

    CMap.prototype._stepAnimations = function (now) {
        let animating = false;
        if (this._moveAnim) {
            const a = this._moveAnim;
            let t = Math.min(1, (now - a.t0) / a.ms);
            const e = 1 - Math.pow(1 - t, 3);
            this._setViewQuiet(a.cx0 + (a.cx1 - a.cx0) * e, a.cy0 + (a.cy1 - a.cy0) * e, a.z0 + (a.z1 - a.z0) * e);
            if (t >= 1) { this._moveAnim = null; this._viewVersion++; this.fire('zoomend'); this.fire('moveend'); } else animating = true;
        }
        if (this._zoomAnim) {
            const a = this._zoomAnim;
            const k = 1 - Math.pow(0.001, (now - (a.last || now)) / 1000 + 1e-9);   // フレーム時間に依存しない追従
            a.last = now;
            let z = this._zoom + (a.target - this._zoom) * Math.min(1, Math.max(0.15, k));
            if (Math.abs(a.target - z) < 0.002) z = a.target;
            const S = this._S(z);
            // カーソル下の世界座標を動かさない
            this._setViewQuiet(a.wx - (a.sx - this._W / 2) / S, a.wy - (a.sy - this._H / 2) / S, z);
            if (z === a.target) { this._zoomAnim = null; this.fire('zoomend'); } else animating = true;
        }
        return animating;
    };
    CMap.prototype._setViewQuiet = function (cx, cy, z) {
        this._center.x = cx; this._center.y = cy;
        this._zoom = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, z));
        this._clampView();
        this._viewVersion++;
    };

    CMap.prototype._viewState = function () {
        const S = this._S(), self = this;
        return {
            W: this._W, H: this._H, hw: this._W / 2, hh: this._H / 2,
            cx: this._center.x, cy: this._center.y, S: S, zoom: this._zoom,
            level: Math.max(0, Math.min(16, Math.round(this._zoom))),
            project: function (ll) {
                return { x: (lngToX(ll.lng) - this.cx) * this.S + this.hw, y: (latToY(ll.lat) - this.cy) * this.S + this.hh };
            }
        };
    };

    CMap.prototype._frame = function () {
        const now = performance.now();
        const animating = this._stepAnimations(now);
        const ctx = this._ctx, v = this._viewState();
        const dpr = this._dpr || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = this.options.landColor;
        ctx.fillRect(0, 0, v.W, v.H);
        // 背景: 海のイラスト（世界全体に敷く）があればそれを、無ければ海のポリゴンを描く
        if (this._seaImg) {
            ctx.drawImage(this._seaImg, (0 - v.cx) * v.S + v.hw, (0 - v.cy) * v.S + v.hh, v.S, v.S);
        } else if (this._backdrop.length) {
            for (const l of this._backdrop) { ctx.save(); l._draw(ctx, v); ctx.restore(); }
        }
        for (let i = 0; i < this._polys.length; i++) this._polys[i]._draw(ctx, v);
        for (let i = 0; i < this._vectors.length; i++) { ctx.save(); this._vectors[i]._draw(ctx, v); ctx.restore(); }
        ctx.globalAlpha = 1;
        this._updateMarkers(v);
        this._updatePopup(v);
        this._dirty = false;
        if (animating) this._invalidate();
    };

    CMap.prototype._updateMarkers = function (v) {
        const W = v.W, H = v.H;
        const viewChanged = this._markerVersionDrawn !== this._viewVersion;
        this._markerVersionDrawn = this._viewVersion;
        for (let i = 0; i < this._markers.length; i++) {
            const m = this._markers[i];
            if (!viewChanged && !m._posDirty) continue;
            m._posDirty = false;
            const p = v.project(m._ll);
            const el = m._el;
            if (!el) continue;
            if (p.x < -300 || p.x > W + 300 || p.y < -300 || p.y > H + 300) {
                if (el.style.display !== 'none') el.style.display = 'none';
                continue;
            }
            if (el.style.display === 'none') el.style.display = '';
            el.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px)';
            el.style.zIndex = String(Math.round(p.y) + (m.options.zIndexOffset || 0) + 10000);
        }
    };

    // --- ポップアップ ---
    CMap.prototype._openPopup = function (layer, ll) {
        if (!layer._popupContent || !ll) return;
        this._closePopup();
        this._popupLayer = layer;
        this._popupLL = ll;
        const el = document.createElement('div');
        el.className = 'cm-popup';
        this._popupEl = el;
        this._popupPane.appendChild(el);
        this._refreshPopup();
        this._viewVersionPopup = -1;
        this._invalidate();
    };
    CMap.prototype._refreshPopup = function () {
        const el = this._popupEl, layer = this._popupLayer;
        if (!el || !layer) return;
        el.innerHTML = '<button class="cm-popup-close" title="閉じる">×</button>' + (layer._popupContent || '');
        el.querySelector('.cm-popup-close').addEventListener('click', e => { e.stopPropagation(); this._closePopup(); });
        this._viewVersionPopup = -1;
    };
    CMap.prototype._closePopup = function () {
        if (this._popupEl && this._popupEl.parentNode) this._popupEl.parentNode.removeChild(this._popupEl);
        this._popupEl = null; this._popupLayer = null; this._popupLL = null;
    };
    CMap.prototype._updatePopup = function (v) {
        if (!this._popupEl) return;
        const p = v.project(this._popupLL);
        const el = this._popupEl;
        const w = el.offsetWidth, h = el.offsetHeight;
        el.style.transform = 'translate(' + (p.x - w / 2).toFixed(1) + 'px,' + (p.y - h - 14).toFixed(1) + 'px)';
        el.style.zIndex = '999999';
    };

    // --- 入力 ---
    CMap.prototype._eventData = function (e) {
        const r = this._container.getBoundingClientRect();
        const cp = new Point(e.clientX - r.left, e.clientY - r.top);
        return { containerPoint: cp, layerPoint: cp, latlng: this.containerPointToLatLng(cp), originalEvent: e };
    };

    CMap.prototype._hitTest = function (cp) {
        const v = this._viewState();
        // 円など（手前に描かれるもの）が先
        for (let i = this._vectors.length - 1; i >= 0; i--) {
            const l = this._vectors[i];
            if (l.options.interactive !== false && l._hit && l._hit(cp.x, cp.y, v)) return l;
        }
        const S = v.S;
        const wx = (cp.x - v.hw) / S + v.cx, wy = (cp.y - v.hh) / S + v.cy;
        const level = Math.max(0, Math.min(16, Math.ceil(this._zoom)));
        for (let i = this._polys.length - 1; i >= 0; i--) {
            const l = this._polys[i];
            if (l.options.interactive === false) continue;
            if (l._contains(wx, wy, level)) return l;
        }
        return null;
    };

    CMap.prototype._bindEvents = function () {
        const self = this, c = this._container;
        const pointers = new Map();
        let drag = null, pinch = null;
        const DRAG_PX = 4;

        // 地図の上に重なっているUI（サイドパネル・ボタン・スライダーなど）の操作は、地図のドラッグ/ズームとして扱わない
        const fromUI = e => !!(e.target.closest && e.target.closest('.cm-popup, input, select, textarea, button, label, #sideInfoPanel, .side-panel, #sideMenu, #statusHudBar'));

        c.addEventListener('pointerdown', e => {
            if (fromUI(e)) return;
            pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            try { c.setPointerCapture(e.pointerId); } catch (err) { /* 無視 */ }
            self.fire('mousedown', self._eventData(e));
            if (pointers.size === 2) {
                const [a, b] = Array.from(pointers.values());
                pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: self._zoom };
                drag = null;
                return;
            }
            if (e.button === 0 || e.pointerType === 'touch') {
                self._moveAnim = null;
                drag = { x0: e.clientX, y0: e.clientY, cx: self._center.x, cy: self._center.y, moved: false, exceeded: false, target: e.target };
            }
        });

        c.addEventListener('pointermove', e => {
            if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            self.fire('mousemove', self._eventData(e));
            if (pinch && pointers.size >= 2) {
                const [a, b] = Array.from(pointers.values());
                const d = Math.hypot(a.x - b.x, a.y - b.y);
                const r = c.getBoundingClientRect();
                const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top;
                self._zoomAround(pinch.z + Math.log2(d / pinch.d), mx, my, true);
                return;
            }
            if (!drag) return;
            const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
            if (!drag.exceeded && Math.hypot(dx, dy) < DRAG_PX) return;
            drag.exceeded = true;                       // 動かしたらクリックとは見なさない（範囲選択のときも）
            if (!self._dragEnabled) return;
            if (!drag.moved) { drag.moved = true; c.classList.add('cm-dragging'); }
            const S = self._S();
            self._center.x = drag.cx - dx / S;
            self._center.y = drag.cy - dy / S;
            self._clampView();
            self._viewVersion++;
            self._invalidate();
        });

        const end = e => {
            const wasPointer = pointers.delete(e.pointerId);
            if (pointers.size < 2) pinch = null;
            if (!wasPointer) return;
            const d = self._eventData(e);
            self.fire('mouseup', d);
            c.classList.remove('cm-dragging');
            const dr = drag;
            if (pointers.size === 0) drag = null;
            if (e.type === 'pointercancel') return;
            // クリック判定（ドラッグしていないとき）
            if (dr && !dr.exceeded && e.button === 0) self._click(e, d, dr.target);
            else if (dr && dr.moved) self.fire('moveend');
        };
        c.addEventListener('pointerup', end);
        c.addEventListener('pointercancel', end);

        c.addEventListener('wheel', e => {
            if (fromUI(e)) return;   // パネルの上のホイールは、パネル自身のスクロールに任せる
            e.preventDefault();
            const r = c.getBoundingClientRect();
            const unit = e.deltaMode === 1 ? 16 : (e.deltaMode === 2 ? 400 : 1);
            const dz = -(e.deltaY * unit) / 150;
            const base = self._zoomAnim ? self._zoomAnim.target : self._zoom;
            const target = Math.max(self.options.minZoom, Math.min(self.options.maxZoom, base + dz));
            self._moveAnim = null;
            const sx = e.clientX - r.left, sy = e.clientY - r.top;
            const S = self._S();
            self._zoomAnim = { target: target, sx: sx, sy: sy, wx: (sx - self._W / 2) / S + self._center.x, wy: (sy - self._H / 2) / S + self._center.y, last: performance.now() };
            self._invalidate();
        }, { passive: false });
    };

    CMap.prototype._zoomAround = function (z, sx, sy, quiet) {
        z = Math.max(this.options.minZoom, Math.min(this.options.maxZoom, z));
        const S0 = this._S();
        const wx = (sx - this._W / 2) / S0 + this._center.x, wy = (sy - this._H / 2) / S0 + this._center.y;
        const S = this._S(z);
        this._setViewQuiet(wx - (sx - this._W / 2) / S, wy - (sy - this._H / 2) / S, z);
        this._invalidate();
    };

    CMap.prototype._click = function (e, d, target) {
        // マーカー（DOM）のクリック
        const mEl = target && target.closest ? target.closest('.cm-marker') : null;
        if (mEl && mEl._cmLayer && mEl._cmLayer.options.interactive !== false) {
            const m = mEl._cmLayer;
            m.fire('click', Object.assign({}, d, { latlng: m.getLatLng() }));
            if (m._popupContent) this._openPopup(m, m.getLatLng());
            this.fire('click', d);
            return;
        }
        const layer = this._hitTest(d.containerPoint);
        if (layer) {
            layer.fire('click', d);
            if (layer._popupContent) this._openPopup(layer, layer instanceof CircleMarker ? layer.getLatLng() : d.latlng);
            else this._closePopup();
        } else {
            this._closePopup();
        }
        this.fire('click', d);
    };

    // ---------- 公開（グローバル L） ----------
    const L = {
        version: 'cmap-1.0',
        map: (el, o) => new CMap(el, o),
        Map: CMap,
        latLng: (a, b) => toLatLng(a, b),
        LatLng: LatLng,
        point: (x, y) => new Point(x, y),
        Point: Point,
        latLngBounds: (a, b) => new LatLngBounds(a, b),
        LatLngBounds: LatLngBounds,
        geoJSON: (d, o) => new GeoJSON(d, o),
        GeoJSON: GeoJSON,
        layerGroup: l => new LayerGroup(l),
        featureGroup: l => new LayerGroup(l),
        LayerGroup: LayerGroup,
        FeatureGroup: LayerGroup,
        Layer: Layer,
        Path: PathLayer,
        Polygon: Polygon,
        polyline: (l, o) => new Polyline(l, o),
        Polyline: Polyline,
        rectangle: (b, o) => new Rectangle(b, o),
        Rectangle: Rectangle,
        circle: (ll, o) => new Circle(ll, o),
        Circle: Circle,
        circleMarker: (ll, o) => new CircleMarker(ll, o),
        CircleMarker: CircleMarker,
        marker: (ll, o) => new Marker(ll, o),
        Marker: Marker,
        divIcon: o => new DivIcon(o),
        DivIcon: DivIcon,
        icon: o => new Icon(o),
        Icon: Icon,
        // タイル地図は使わない（互換のための空の層）
        TileLayer: function TileLayer() { Layer.call(this); },
        tileLayer: function () { return new L.TileLayer(); },
        // 投影（テスト・補助用）
        _proj: { lngToX: lngToX, latToY: latToY, xToLng: xToLng, yToLat: yToLat }
    };
    inherit(L.TileLayer, Layer);
    L.TileLayer.prototype.addTo = function () { return this; };
    global.L = L;
})(window);
