/* ═══════════════════════════════════════════════════
   ProxiFind · script.js  v4.0
   All bugs fixed — search · autocomplete · map
═══════════════════════════════════════════════════ */

/* ── State ── */
let map, tileLayer, userCircle, centerMarker;
let markers              = [];
let activeCardEl         = null;
let activeMarkerEl       = null;
let currentOrigin        = null;  // { lat, lon } set after successful search
let activeRoutingControl = null;  // Leaflet Routing Machine instance
let activeRouteLine      = null;  // Fallback polyline route
let isUsingFallbackTiles = false; // Persistent fallback indicator

/*
  FIX #1: selectedCoords is now properly managed.
  When a suggestion is selected we store exact coords and
  clear them only after a successful search, not before.
*/
let selectedCoords = null;   // { lat, lon } set by selectSuggestion()

/* ── Category config ── */
const CATEGORY = {
    restaurant: { emoji: '🍽', color: '#ef4444' },
    hospital:   { emoji: '🏥', color: '#3b82f6' },
    atm:        { emoji: '💳', color: '#8b5cf6' },
    gym:        { emoji: '💪', color: '#f97316' },
    pharmacy:   { emoji: '💊', color: '#10b981' },
    school:     { emoji: '🎓', color: '#eab308' },
    cafe:       { emoji: '☕', color: '#a16207' },
    bank:       { emoji: '🏦', color: '#0ea5e9' },
    default:    { emoji: '📍', color: '#0057FF' },
};

const TILES = {
    light:    'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    dark:     'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    fallback: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
};


/* ════════════════════════════════════════
   MAP INITIALISATION & RESILIENCE
════════════════════════════════════════ */

function createTileLayer(theme) {
    if (isUsingFallbackTiles) {
        return L.tileLayer(TILES.fallback, {
            maxZoom: 19,
            attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
        });
    }

    const url = TILES[theme] || TILES.light;
    const layer = L.tileLayer(url, {
        subdomains: 'abcd',
        maxZoom: 19,
        crossOrigin: true,
        attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>',
    });

    layer.on('tileerror', () => {
        if (!isUsingFallbackTiles) {
            isUsingFallbackTiles = true;
            console.warn('Carto tile error / API key requirement detected, switching to OpenStreetMap fallback tiles.');
            showToast('Map provider switched to OpenStreetMap fallback.', 'info');
            if (map && map.hasLayer(layer)) {
                map.removeLayer(layer);
                tileLayer = L.tileLayer(TILES.fallback, {
                    maxZoom: 19,
                    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>',
                }).addTo(map);
            }
        }
    });

    return layer;
}

function initMap() {
    map = L.map('map', {
        zoomControl:         false,
        attributionControl:  false,
        zoomSnap:            0.5,
        zoomDelta:           0.5,
        wheelPxPerZoomLevel: 80,
    }).setView([20.5937, 78.9629], 5);

    tileLayer = createTileLayer(getTheme()).addTo(map);

    L.control.zoom({ position: 'bottomright' }).addTo(map);
    L.control.attribution({ position: 'bottomleft', prefix: false })
        .addAttribution('© <a href="https://openstreetmap.org" target="_blank">OSM</a> · © <a href="https://carto.com" target="_blank">CARTO</a>')
        .addTo(map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

    addMapToolbar();

    /* Automatically invalidate map size on container resize */
    const mapEl = document.getElementById('map');
    if (window.ResizeObserver && mapEl) {
        const ro = new ResizeObserver(() => {
            if (map) map.invalidateSize();
        });
        ro.observe(mapEl);
    }
    window.addEventListener('resize', () => {
        if (map) map.invalidateSize();
    }, { passive: true });
}

function refreshTiles() {
    if (tileLayer) map.removeLayer(tileLayer);
    tileLayer = createTileLayer(getTheme()).addTo(map);
}

function addMapToolbar() {
    const Toolbar = L.Control.extend({
        options: { position: 'topright' },
        onAdd() {
            const wrap = L.DomUtil.create('div', 'map-toolbar');
            wrap.innerHTML = `
                <button class="map-tb-btn" id="tb-fit" title="Fit all markers">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/>
                        <line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>
                    </svg>
                </button>
                <button class="map-tb-btn" id="tb-recenter" title="Recenter to search origin">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="12" cy="12" r="8"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/>
                        <line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>
                    </svg>
                </button>
                <button class="map-tb-btn" id="tb-gps" title="Use my location">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
                    </svg>
                </button>
                <button class="map-tb-btn" id="tb-clear-route" title="Clear route" style="display:none;">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                </button>
            `;
            L.DomEvent.disableClickPropagation(wrap);
            return wrap;
        },
    });
    new Toolbar().addTo(map);
    setTimeout(() => {
        document.getElementById('tb-fit')?.addEventListener('click', fitAllMarkers);
        document.getElementById('tb-recenter')?.addEventListener('click', recenterMap);
        document.getElementById('tb-gps')?.addEventListener('click', getLocation);
        document.getElementById('tb-clear-route')?.addEventListener('click', clearRoute);
    }, 100);
}


/* ════════════════════════════════════════
   SEARCH  (FIX #2 — correct payload logic)
════════════════════════════════════════ */

async function search(externalPayload = null) {
    let body;

    if (externalPayload) {
        /*
         * Called from GPS button: { lat, lon }
         * or from suggestion (via selectSuggestion → search())
         */
        body = {
            ...externalPayload,
            radius:   document.getElementById('radius').value,
            category: document.getElementById('category').value,
        };

    } else if (selectedCoords) {
        /*
         * FIX: User selected a suggestion (coords stored),
         * then clicked Search or pressed Enter.
         * Send exact coords — skip geocoding entirely.
         */
        body = {
            lat:      selectedCoords.lat,
            lon:      selectedCoords.lon,
            radius:   document.getElementById('radius').value,
            category: document.getElementById('category').value,
        };

    } else {
        /* Plain text search */
        const place = document.getElementById('place').value.trim();
        if (!place) {
            showToast('Please enter a location to search.', 'warning');
            document.getElementById('place').focus();
            return;
        }
        body = {
            place,
            radius:   document.getElementById('radius').value,
            category: document.getElementById('category').value,
        };
    }

    hideSuggestions();
    showLoader(true);

    try {
        const res  = await fetch('/search', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || 'Search failed.');

        /* Preserve resolved coordinates for subsequent category & radius changes */
        selectedCoords = { lat: data.lat, lon: data.lon };
        currentOrigin  = { lat: data.lat, lon: data.lon };

        renderResults(data);

    } catch (err) {
        showToast(err.message || 'Something went wrong. Please try again.', 'error');
        setResultsEmpty(err.message || 'Search failed. Check your location and try again.', true);
    } finally {
        showLoader(false);
    }
}


/* ════════════════════════════════════════
   AUTOCOMPLETE & FILTER INTERACTION
════════════════════════════════════════ */

let _debounceTimer = null;

document.addEventListener('DOMContentLoaded', () => {
    const input    = document.getElementById('place');
    const category = document.getElementById('category');

    input.addEventListener('input', function () {
        const q = this.value.trim();

        /* Reset stored coords only when user types manually */
        selectedCoords = null;

        clearTimeout(_debounceTimer);

        if (q.length < 2) {
            hideSuggestions();
            return;
        }

        /* Show subtle loading state in dropdown */
        showSuggestionsLoading();

        _debounceTimer = setTimeout(() => fetchSuggestions(q), 350);
    });

    /* Keyboard navigation: Enter, Escape, Tab, Arrows */
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
            e.preventDefault();
            const active = document.querySelector('.suggestion-item--active');
            if (active) {
                selectSuggestion(
                    active.dataset.name,
                    parseFloat(active.dataset.lat),
                    parseFloat(active.dataset.lon)
                );
            } else {
                search();
            }
        }
        if (e.key === 'Escape' || e.key === 'Tab') {
            hideSuggestions();
        }

        /* Arrow-key navigation */
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            navigateSuggestions(e.key === 'ArrowDown' ? 1 : -1);
        }
    });

    /* Auto-filter when category dropdown changes */
    category.addEventListener('change', () => {
        if (selectedCoords || currentOrigin) {
            search();
        }
    });

    /* Close dropdown when clicking outside */
    document.addEventListener('click', e => {
        const box   = document.getElementById('suggestions');
        const input = document.getElementById('place');
        if (!box.contains(e.target) && e.target !== input) {
            hideSuggestions();
        }
    });
});


async function fetchSuggestions(query) {
    try {
        const res  = await fetch(`/autocomplete?q=${encodeURIComponent(query)}`);
        const data = await res.json();

        /* Backend returns { suggestions: [...] } */
        const list = data.suggestions ?? data;   // handle both shapes
        renderSuggestions(list);
    } catch {
        hideSuggestions();
    }
}


function renderSuggestions(list) {
    const box = document.getElementById('suggestions');

    if (!list || list.length === 0) {
        hideSuggestions();
        return;
    }

    /*
     * FIX #4: Never use inline onclick with string interpolation —
     * apostrophes in names (e.g. "St. Mary's") break it.
     * Use data attributes + event delegation instead.
     */
    box.innerHTML = list.map((item, i) => `
        <div class="suggestion-item" role="option"
             data-idx="${i}"
             data-name="${escAttr(item.display || item.name)}"
             data-lat="${item.lat}"
             data-lon="${item.lon}"
             data-type="${escAttr(item.type || 'Place')}">
            <span class="sug-icon">${categoryIconFor(item.type)}</span>
            <span class="sug-text">
                <span class="sug-main">${escHTML(item.display || item.name)}</span>
                <span class="sug-type">${escHTML(item.type || 'Place')}</span>
            </span>
        </div>
    `).join('');

    box.style.display = 'block';

    /* Single delegated click handler */
    box.onclick = (e) => {
        const item = e.target.closest('.suggestion-item');
        if (!item) return;
        selectSuggestion(
            item.dataset.name,
            parseFloat(item.dataset.lat),
            parseFloat(item.dataset.lon),
        );
    };
}


function showSuggestionsLoading() {
    const box = document.getElementById('suggestions');
    box.style.display = 'block';
    box.innerHTML = `<div class="sug-loading">
        <div class="sug-spinner"></div>
        <span>Searching…</span>
    </div>`;
}


/*
 * FIX #2 + #6: selectSuggestion stores coords AND triggers search.
 * Coords are exact — no geocoding needed.
 */
function selectSuggestion(name, lat, lon) {
    document.getElementById('place').value = name;
    selectedCoords = { lat, lon };
    hideSuggestions();
    search();   /* ← THIS WAS MISSING — the root cause of "map never moves" */
}


function hideSuggestions() {
    const box = document.getElementById('suggestions');
    box.style.display = 'none';
    box.innerHTML     = '';
    /* Remove active state from all items */
    _activeIdx = -1;
}


/* ── Arrow-key navigation ── */
let _activeIdx = -1;

function navigateSuggestions(direction) {
    const items = document.querySelectorAll('.suggestion-item');
    if (!items.length) return;

    items[_activeIdx]?.classList.remove('suggestion-item--active');
    _activeIdx = Math.max(0, Math.min(items.length - 1, _activeIdx + direction));
    const active = items[_activeIdx];
    active?.classList.add('suggestion-item--active');
    active?.scrollIntoView({ block: 'nearest' });

    /* Pre-fill input with highlighted item */
    if (active) {
        document.getElementById('place').value = active.dataset.name;
        selectedCoords = {
            lat: parseFloat(active.dataset.lat),
            lon: parseFloat(active.dataset.lon),
        };
    }
}


/* ── Icon for suggestion type ── */
function categoryIconFor(type) {
    const map = {
        Restaurant: '🍽', Health: '🏥', Hospital: '🏥',
        ATM: '💳',       Gym: '💪',    Pharmacy: '💊',
        School: '🎓',    Café: '☕',   Bank: '🏦',
        City: '🏙',      Town: '🏘',   Village: '🏡',
        Suburb: '📍',    Road: '🛣',   District: '🗺',
    };
    return map[type] || '📍';
}


/* ════════════════════════════════════════
   RENDER RESULTS + MARKERS
════════════════════════════════════════ */

function renderResults(data) {
    clearMap();
    currentOrigin = { lat: data.lat, lon: data.lon };

    const radiusKm = parseFloat(document.getElementById('radius').value);

    map.flyTo([data.lat, data.lon], 14, { duration: 1.4, easeLinearity: 0.2 });

    /* Dashed radius ring */
    userCircle = L.circle([data.lat, data.lon], {
        color:       '#0057FF',
        fillColor:   '#0057FF',
        fillOpacity: 0.04,
        weight:      1.5,
        dashArray:   '6 5',
        radius:      radiusKm * 1000,
    }).addTo(map);

    /* Center "You are here" marker */
    centerMarker = L.marker([data.lat, data.lon], {
        icon: buildCenterIcon(),
        zIndexOffset: 2000,
    }).addTo(map).bindPopup('<div class="popup-center">📍 Search origin</div>', {
        closeButton: false, offset: [0, -10],
    });

    const list   = document.getElementById('results-list');
    const header = document.getElementById('results-header');
    list.innerHTML = '';
    header.innerHTML = `
        <h3>${data.results.length} Location${data.results.length !== 1 ? 's' : ''} Found</h3>
        <p class="count-sub">Sorted by distance · ${radiusKm} km radius</p>
    `;

    if (data.results.length === 0) {
        list.innerHTML = emptyHTML('No services found. Try a larger radius or different category.');
        if (map) map.invalidateSize();
        return;
    }

    data.results.forEach((place, i) => {
        const cfg    = CATEGORY[place.type] || CATEGORY.default;
        const marker = buildPlaceMarker(place, cfg);

        /* Staggered pop-in */
        setTimeout(() => {
            marker.addTo(map);
            requestAnimationFrame(() => {
                const el = marker.getElement();
                if (!el) return;
                el.style.cssText += 'opacity:0;transform:scale(0.3) translateY(6px);' +
                    'transition:opacity 0.25s ease,transform 0.3s cubic-bezier(0.34,1.56,0.64,1)';
                requestAnimationFrame(() => {
                    el.style.opacity   = '1';
                    el.style.transform = 'scale(1) translateY(0)';
                });
            });
        }, i * 50);

        marker.bindPopup(buildPopupHTML(place, cfg), {
            closeButton: false,
            offset:      [0, -16],
            maxWidth:    260,
            className:   'proxifind-popup',
        });

        markers.push({ marker, place, cfg });

        const card = buildCard(place, cfg, i);
        card.addEventListener('click', () => selectPlace(place, marker, card));
        list.appendChild(card);
    });

    // Invalidate map size after rendering to ensure complete tile coverage
    setTimeout(() => { if (map) map.invalidateSize(); }, 200);
}


/* ════════════════════════════════════════
   MARKER BUILDERS
════════════════════════════════════════ */

function buildCenterIcon() {
    return L.divIcon({
        className:  '',
        iconAnchor: [10, 10],
        html: `<div class="marker-center">
                   <div class="marker-center__dot"></div>
                   <div class="marker-center__ring"></div>
               </div>`,
    });
}

function buildPlaceMarker(place, cfg) {
    return L.marker([place.lat, place.lon], {
        icon: L.divIcon({
            className:  '',
            iconAnchor: [16, 36],
            html: `<div class="marker-pin" style="--mc:${cfg.color}">
                       <span class="marker-pin__emoji">${cfg.emoji}</span>
                   </div>`,
        }),
        riseOnHover: true,
        riseOffset:  400,
    });
}

function buildPopupHTML(place, cfg) {
    const gmapsUrl = currentOrigin
        ? `https://www.google.com/maps/dir/?api=1&origin=${currentOrigin.lat},${currentOrigin.lon}&destination=${place.lat},${place.lon}`
        : `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lon}`;

    return `<div class="popup-card">
        <div class="popup-header">
            <div class="popup-icon" style="background:${cfg.color}20;color:${cfg.color}">${cfg.emoji}</div>
            <div class="popup-body">
                <strong class="popup-name">${escHTML(place.name)}</strong>
                <span class="popup-meta">${capitalize(place.type)} · <b>${place.distance} km</b></span>
            </div>
        </div>
        <div class="popup-actions">
            <button class="popup-btn-route" onclick="event.stopPropagation(); drawRoute(${place.lat}, ${place.lon}, '${escAttr(place.name)}')">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                </svg>
                Directions
            </button>
            <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" class="popup-btn-external" title="Open in Google Maps">
                Maps ↗
            </a>
        </div>
    </div>`;
}

function buildCard(place, cfg, i) {
    const card = document.createElement('div');
    card.className = 'card';
    card.style.animationDelay = `${i * 0.04}s`;
    card.innerHTML = `
        <div class="card-icon" style="background:${cfg.color}18;color:${cfg.color}">${cfg.emoji}</div>
        <div class="card-left">
            <div class="card-name">${escHTML(place.name)}</div>
            <div class="card-type">${capitalize(place.type)}</div>
        </div>
        <div class="card-right">
            <span class="dist-badge">${place.distance} km</span>
            <button class="card-btn-route" title="Directions" onclick="event.stopPropagation(); drawRoute(${place.lat}, ${place.lon}, '${escAttr(place.name)}')">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
                </svg>
            </button>
        </div>
    `;
    return card;
}


/* ════════════════════════════════════════
   DIRECTIONS & ROUTING
════════════════════════════════════════ */

function drawRoute(destLat, destLon, destName) {
    if (!currentOrigin) {
        showToast('Please search for a location first.', 'warning');
        return;
    }

    clearRoute();

    const clearBtn = document.getElementById('tb-clear-route');
    if (clearBtn) clearBtn.style.display = 'grid';

    showToast(`Calculating route to ${destName}…`, 'info');

    // Attempt routing with Leaflet Routing Machine
    if (typeof L.Routing !== 'undefined' && L.Routing.control) {
        try {
            activeRoutingControl = L.Routing.control({
                waypoints: [
                    L.latLng(currentOrigin.lat, currentOrigin.lon),
                    L.latLng(destLat, destLon),
                ],
                routeWhileDragging: false,
                addWaypoints: false,
                show: true,
                collapsible: true,
                lineOptions: {
                    styles: [
                        { color: '#0057FF', opacity: 0.85, weight: 5 },
                        { color: '#ffffff', opacity: 0.4, weight: 2, dashArray: '5, 8' },
                    ],
                },
                createMarker: () => null,
            }).addTo(map);

            activeRoutingControl.on('routesfound', (e) => {
                const route = e.routes[0];
                const km = (route.summary.totalDistance / 1000).toFixed(1);
                const mins = Math.round(route.summary.totalTime / 60);
                showToast(`Route: ${km} km · ~${mins} mins`, 'success');
            });

            activeRoutingControl.on('routingerror', () => {
                fallbackDirectRoute(currentOrigin, { lat: destLat, lon: destLon }, destName);
            });

            return;
        } catch (err) {
            console.warn('Routing control error:', err);
        }
    }

    fallbackDirectRoute(currentOrigin, { lat: destLat, lon: destLon }, destName);
}

function fallbackDirectRoute(origin, dest, destName) {
    if (activeRoutingControl) {
        map.removeControl(activeRoutingControl);
        activeRoutingControl = null;
    }

    activeRouteLine = L.polyline([[origin.lat, origin.lon], [dest.lat, dest.lon]], {
        color:     '#f59e0b',
        weight:    3.5,
        dashArray: '6, 8',
        opacity:   0.9,
    }).addTo(map);

    const dist = calculateHaversine(origin.lat, origin.lon, dest.lat, dest.lon);

    // Bind explanatory popup to the straight line
    activeRouteLine.bindPopup(`
        <div class="popup-card">
            <div class="popup-header">
                <div class="popup-icon" style="background:rgba(245,158,11,0.15);color:#f59e0b;">⚠️</div>
                <div class="popup-body">
                    <strong class="popup-name">Approximate Straight-Line Path</strong>
                    <span class="popup-meta">Direct distance: <b>${dist} km</b></span>
                </div>
            </div>
            <p style="margin:4px 0 0 0;font-size:0.75rem;color:var(--text-2);line-height:1.35;">
                Road routing is unavailable. Actual driving route, distance, and travel time will vary.
            </p>
            <div class="popup-actions" style="margin-top:6px;">
                <a href="https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lon}&destination=${dest.lat},${dest.lon}"
                   target="_blank" rel="noopener noreferrer" class="popup-btn-external" style="width:100%;text-align:center;">
                    Open in Google Maps ↗
                </a>
            </div>
        </div>
    `, { offset: [0, -5] });

    map.fitBounds(activeRouteLine.getBounds().pad(0.25), { duration: 0.8 });
    showToast(`Approximate straight-line distance: ~${dist} km (Road directions unavailable)`, 'warning');
}

function clearRoute() {
    if (activeRoutingControl) {
        map.removeControl(activeRoutingControl);
        activeRoutingControl = null;
    }
    if (activeRouteLine) {
        map.removeLayer(activeRouteLine);
        activeRouteLine = null;
    }
    const clearBtn = document.getElementById('tb-clear-route');
    if (clearBtn) clearBtn.style.display = 'none';
}

function recenterMap() {
    if (currentOrigin) {
        map.flyTo([currentOrigin.lat, currentOrigin.lon], 14, { duration: 0.8 });
    } else {
        fitAllMarkers();
    }
}

function calculateHaversine(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return (R * c).toFixed(2);
}


/* ════════════════════════════════════════
   SELECTION — card ↔ marker ↔ map sync
════════════════════════════════════════ */

function selectPlace(place, marker, cardEl) {
    activeCardEl?.classList.remove('card--active');
    activeMarkerEl?.classList.remove('marker-pin--active');

    cardEl.classList.add('card--active');
    activeCardEl = cardEl;

    const pin = marker.getElement()?.querySelector('.marker-pin');
    if (pin) { pin.classList.add('marker-pin--active'); activeMarkerEl = pin; }

    map.flyTo([place.lat, place.lon], 17, { duration: 0.75, easeLinearity: 0.3 });
    setTimeout(() => marker.openPopup(), 550);

    cardEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function fitAllMarkers() {
    if (!markers.length) return;
    const group = L.featureGroup(markers.map(m => m.marker));
    map.flyToBounds(group.getBounds().pad(0.18), { duration: 0.9, maxZoom: 15 });
}


/* ════════════════════════════════════════
   GPS
════════════════════════════════════════ */

function getLocation() {
    if (!navigator.geolocation) {
        showToast('Geolocation is not supported by this browser.', 'error');
        return;
    }
    showLoader(true, 'Acquiring GPS location…');
    navigator.geolocation.getCurrentPosition(
        pos => {
            showLoader(false);
            const lat = pos.coords.latitude;
            const lon = pos.coords.longitude;
            selectedCoords = { lat, lon };
            currentOrigin  = { lat, lon };
            document.getElementById('place').value = '📍 Current Location (GPS)';
            search({ lat, lon });
        },
        () => {
            showLoader(false);
            showToast('Location access denied. Please enable GPS permissions.', 'error');
        },
        { timeout: 10000 }
    );
}


/* ════════════════════════════════════════
   THEME
════════════════════════════════════════ */

document.getElementById('theme-toggle').addEventListener('click', () => {
    const next = getTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('proxifind-theme', next);
    if (map) refreshTiles();
});

function getTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}


/* ════════════════════════════════════════
   UTILS
════════════════════════════════════════ */

function clearMap() {
    clearRoute();
    markers.forEach(({ marker }) => map.removeLayer(marker));
    if (userCircle)   map.removeLayer(userCircle);
    if (centerMarker) map.removeLayer(centerMarker);
    markers = []; activeCardEl = null; activeMarkerEl = null;
}

function capitalize(str) {
    return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function setResultsEmpty(msg = '', isError = false) {
    document.getElementById('results-header').innerHTML = '';
    document.getElementById('results-list').innerHTML   = emptyHTML(msg, isError);
}

function emptyHTML(msg, isError = false) {
    return `<div class="empty-state">
        <div class="empty-icon" style="${isError ? 'color:#ef4444;background:rgba(239,68,68,0.1);' : ''}">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" stroke-width="1.5">
                ${isError
                    ? '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'
                    : '<circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>'}
            </svg>
        </div>
        <p class="empty-msg">${escHTML(msg)}</p>
        ${isError ? '<button onclick="search()" class="btn-empty-retry">Retry Search</button>' : ''}
    </div>`;
}

/* Escape HTML to prevent XSS in place names */
function escHTML(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/* Escape for HTML attribute values (data-name etc.) */
function escAttr(str) {
    return String(str).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ── Toast ── */
function showToast(message, type = 'info') {
    document.querySelector('.toast')?.remove();
    const colors = { info: '#0057FF', warning: '#f59e0b', error: '#ef4444', success: '#22c55e' };
    const t = document.createElement('div');
    t.className = 'toast';
    Object.assign(t.style, {
        position: 'fixed', bottom: '2rem', left: '50%',
        transform: 'translateX(-50%) translateY(10px)',
        background: 'var(--surface)', color: 'var(--text)',
        padding: '12px 22px', borderRadius: '12px',
        fontSize: '0.875rem', fontWeight: '500',
        border: '1px solid var(--border)',
        boxShadow: '0 8px 30px rgba(0,0,0,0.15)',
        zIndex: '10000', maxWidth: '380px', textAlign: 'center',
        borderLeft: `3px solid ${colors[type] || colors.info}`,
        opacity: '0', transition: 'all 0.25s cubic-bezier(0.4,0,0.2,1)',
        fontFamily: "'DM Sans',sans-serif", pointerEvents: 'none',
    });
    t.textContent = message;
    document.body.appendChild(t);
    requestAnimationFrame(() => {
        t.style.opacity = '1';
        t.style.transform = 'translateX(-50%) translateY(0)';
    });
    setTimeout(() => {
        t.style.opacity = '0';
        t.style.transform = 'translateX(-50%) translateY(10px)';
        setTimeout(() => t.remove(), 300);
    }, 3500);
}

/* ── Loader ── */
function showLoader(show, text = 'Searching nearby…') {
    document.getElementById('loader-text').textContent = text;
    document.getElementById('loading-overlay').classList.toggle('active', show);
}

/* ── Navbar shadow on scroll ── */
window.addEventListener('scroll', () => {
    document.getElementById('navbar').classList.toggle('scrolled', window.scrollY > 10);
}, { passive: true });

/* ── Boot ── */
window.addEventListener('DOMContentLoaded', () => {
    const saved = localStorage.getItem('proxifind-theme');
    if (saved) document.documentElement.setAttribute('data-theme', saved);
    initMap();
});
