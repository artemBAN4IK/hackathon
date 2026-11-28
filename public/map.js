const mapPosition = point => [point.lng, point.lat];
const mapCoordinates = point => Number.isFinite(point.lat) && Math.abs(point.lat) <= 90 &&
    Number.isFinite(point.lng) && Math.abs(point.lng) <= 180;

function createTransportMap() {
    const container = document.getElementById("map");
    if (!window.maplibregl) {
        container.textContent = "Не удалось загрузить библиотеку карты.";
        return null;
    }
    const routes = { type: "FeatureCollection", features: [] };
    let map;
    try {
        map = new maplibregl.Map({
            container,
            center: [73.405, 61.254],
            zoom: 12,
            locale: {
                "FullscreenControl.Enter": "Развернуть карту",
                "FullscreenControl.Exit": "Свернуть карту"
            },
            style: {
                version: 8,
                sources: {
                    osm: {
                        type: "raster",
                        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
                        tileSize: 256,
                        maxzoom: 19,
                        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                    },
                    routes: { type: "geojson", data: routes }
                },
                layers: [
                    { id: "osm", type: "raster", source: "osm" },
                    { id: "routes", type: "line", source: "routes", paint: { "line-color": "#067650", "line-width": 4 } }
                ]
            }
        });
    } catch {
        container.textContent = "Карта недоступна. Проверьте поддержку WebGL в браузере.";
        return null;
    }
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }));
    map.addControl(new maplibregl.FullscreenControl(), "top-right");
    map.once("load", () => map.getSource("routes").setData(routes));
    let pendingBounds;
    let activePopup;
    window.addEventListener("hashchange", () => activePopup?.remove());
    new ResizeObserver(() => {
        if (!container.clientWidth || !container.clientHeight) return;
        map.resize();
        if (pendingBounds) {
            map.fitBounds(pendingBounds, { padding: 28, maxZoom: 16, duration: 0 });
            pendingBounds = undefined;
        }
    }).observe(container);

    return {
        setRoutes(lines) {
            routes.features = lines.map(coordinates => ({
                type: "Feature",
                properties: {},
                geometry: { type: "LineString", coordinates }
            }));
            map.getSource("routes")?.setData(routes);
        },
        fit(positions) {
            pendingBounds = undefined;
            if (!positions.length) return;
            const bounds = new maplibregl.LngLatBounds();
            positions.forEach(position => bounds.extend(position));
            if (!container.clientWidth || !container.clientHeight) {
                pendingBounds = bounds;
                return;
            }
            map.fitBounds(bounds, { padding: 28, maxZoom: 16, duration: 0 });
        },
        marker(point, content, { label, color, onOpen, routeNumber } = {}) {
            const element = document.createElement("button");
            element.type = "button";
            element.setAttribute("aria-label", label);
            element.className = color ? "stopmarker" : "busmarker";
            if (color) element.style.color = color;
            else element.textContent = routeNumber ?? "—";
            const popup = new maplibregl.Popup({ offset: 15 }).setDOMContent(content);
            popup.on("open", () => {
                const previous = activePopup;
                activePopup = popup;
                if (previous !== popup) previous?.remove();
                onOpen?.();
            });
            popup.on("close", () => {
                if (activePopup === popup) activePopup = undefined;
            });
            return new maplibregl.Marker({ element })
                .setLngLat(mapPosition(point))
                .setPopup(popup)
                .addTo(map);
        }
    };
}
