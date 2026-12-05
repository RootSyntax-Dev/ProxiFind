(() => {
  "use strict";

  const THEME_STORAGE_KEY = "proxifind-theme";
  const DEFAULT_CENTER = [20.5937, 78.9629]; // India overview fallback before GPS/search
  const DEFAULT_ZOOM = 5;
  const ACTIVE_ZOOM = 14;

  const OSM_TILE_CONFIG = {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  };

  const CATEGORY_COLORS = {
    all: "#06b6d4",
    hospital: "#ef4444",
    clinic: "#ef4444",
    pharmacy: "#10b981",
    bank: "#3b82f6",
    atm: "#3b82f6",
    "bank/atm": "#3b82f6",
    fuel: "#f59e0b",
    cafe: "#ec4899",
    restaurant: "#f97316",
    "cafe/restaurant": "#ec4899",
    police: "#6366f1",
    supermarket: "#14b8a6",
    transit: "#0ea5e9",
    "metro/bus": "#0ea5e9",
    station: "#0ea5e9",
    subway_entrance: "#0ea5e9",
    tram_stop: "#0ea5e9",
    bus_stop: "#0ea5e9",
    bus_station: "#0ea5e9",
    gym: "#8b5cf6",
    fitness_centre: "#8b5cf6",
    sports_centre: "#8b5cf6",
    hotel: "#d946ef",
    guest_house: "#d946ef",
    hostel: "#d946ef",
    motel: "#d946ef",
    ev_charging: "#22c55e",
    charging_station: "#22c55e",
    park: "#84cc16",
    garden: "#84cc16",
    education: "#eab308",
    "school/college": "#eab308",
    school: "#eab308",
    college: "#eab308",
    university: "#eab308",
    parking: "#64748b",
  };

  const state = {
    theme: document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark",
    lat: null,
    lon: null,
    locationLabel: "",
    category: "all",
    radius: 3000,
    results: [],
    filterQuery: "",
    selectedId: null,
    activeDestination: null,
    activeRoute: null,
    watchId: null,
    isTracking: false,
    currentStepIndex: 0,
  };

  // DOM References
  const dom = {
    sidebar: document.getElementById("sidebar"),
    drawerHandle: document.getElementById("drawer-handle"),
    themeToggle: document.getElementById("theme-toggle"),
    searchForm: document.getElementById("search-form"),
    searchInput: document.getElementById("search-input"),
    clearSearchBtn: document.getElementById("clear-search-btn"),
    searchSuggestions: document.getElementById("search-suggestions"),
    gpsBtn: document.getElementById("gps-btn"),
    radiusButtons: Array.from(document.querySelectorAll(".radius-btn")),
    categoryBarWrapper: document.getElementById("category-bar-wrapper"),
    categoryStrip: document.getElementById("category-pills"),
    catScrollLeft: document.getElementById("cat-scroll-left"),
    catScrollRight: document.getElementById("cat-scroll-right"),
    categoryPills: Array.from(document.querySelectorAll(".category-pill")),
    statusText: document.getElementById("status-text"),
    resultsCount: document.getElementById("results-count"),
    resultsFilterInput: document.getElementById("results-filter-input"),
    clearFilterBtn: document.getElementById("clear-filter-btn"),
    skeletonLoader: document.getElementById("skeleton-loader"),
    resultsList: document.getElementById("results-list"),
    cardTemplate: document.getElementById("result-card-template"),
    routePanel: document.getElementById("route-panel"),
    routeDestName: document.getElementById("route-dest-name"),
    liveTrackingBtn: document.getElementById("live-tracking-btn"),
    liveTrackingLabel: document.getElementById("live-tracking-label"),
    clearRouteBtn: document.getElementById("clear-route-btn"),
    routeDistance: document.getElementById("route-distance"),
    routeDuration: document.getElementById("route-duration"),
    routeSteps: document.getElementById("route-steps"),
    routeGmapsLink: document.getElementById("route-gmaps-link"),
  };

  // Leaflet Map & Layers
  let map = null;
  let currentTileLayer = null;
  let userMarker = null;
  let radiusCircle = null;
  let placesLayer = null;
  let routeLayer = null;
  const markerById = new Map();
  let placesById = Object.create(null);

  // Client-side instant cache (5-minute TTL)
  const CLIENT_CACHE_TTL_MS = 300000;
  const nearbyCache = new Map();

  // In-flight request controllers & timers
  let nearbyAbortController = null;
  let geocodeAbortController = null;
  let routeAbortController = null;
  let suggestTimer = null;
  let filterTimer = null;

  // -------------------------------------------------------------------------
  // Map Initialization & Dynamic Tile Switching
  // -------------------------------------------------------------------------

  function initMap() {
    map = L.map("map", {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
    });

    L.control.zoom({ position: "bottomright" }).addTo(map);
    placesLayer = L.layerGroup().addTo(map);
    routeLayer = L.layerGroup().addTo(map);
    applyMapTiles();
  }

  function applyMapTiles() {
    if (!map || currentTileLayer) return;

    currentTileLayer = L.tileLayer(OSM_TILE_CONFIG.url, {
      attribution: OSM_TILE_CONFIG.attribution,
      maxZoom: 19,
    }).addTo(map);
  }

  // -------------------------------------------------------------------------
  // Theme Toggle (Icon-Only, Persisted in localStorage)
  // -------------------------------------------------------------------------

  function updateThemeToggleA11y(theme) {
    if (!dom.themeToggle) return;
    const label = theme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode";
    dom.themeToggle.setAttribute("aria-label", label);
    dom.themeToggle.setAttribute("title", label);
  }

  function setTheme(nextTheme) {
    state.theme = nextTheme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, state.theme);
    } catch (_) {
      // Ignore storage errors in private browsing
    }
    updateThemeToggleA11y(state.theme);
  }

  // -------------------------------------------------------------------------
  // User Marker & Radius Circle
  // -------------------------------------------------------------------------

  function updateUserLocationOnMap(lat, lon, label) {
    if (!map) return;

    const pulseIcon = L.divIcon({
      className: "user-pulse-wrapper",
      html: '<div class="user-pulse-marker"><div class="user-pulse-ring"></div><div class="user-pulse-dot"></div></div>',
      iconSize: [24, 24],
      iconAnchor: [12, 12],
    });

    if (userMarker) {
      userMarker.setLatLng([lat, lon]);
    } else {
      userMarker = L.marker([lat, lon], { icon: pulseIcon, zIndexOffset: 1000 }).addTo(map);
    }
    userMarker.bindPopup(
      `<div class="map-popup"><div class="map-popup-title">${escapeHtml(label || "Your Location")}</div><div class="map-popup-addr">${lat.toFixed(4)}, ${lon.toFixed(4)}</div></div>`
    );

    if (radiusCircle) {
      radiusCircle.setLatLng([lat, lon]);
      radiusCircle.setRadius(state.radius);
    } else {
      radiusCircle = L.circle([lat, lon], {
        radius: state.radius,
        color: "#06b6d4",
        weight: 1.5,
        opacity: 0.55,
        fillColor: "#06b6d4",
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(map);
    }

    const zoomForRadius =
      state.radius <= 1000 ? 15 : state.radius <= 3000 ? ACTIVE_ZOOM : state.radius <= 5000 ? 13 : 12;
    map.flyTo([lat, lon], zoomForRadius, { duration: 0.75 });
  }

  // -------------------------------------------------------------------------
  // Geolocation (GPS)
  // -------------------------------------------------------------------------

  function detectUserLocation(silentOnDenied = false) {
    if (!navigator.geolocation) {
      if (!silentOnDenied) {
        setStatus("Geolocation is not supported by your browser.");
      }
      return;
    }

    dom.gpsBtn?.classList.add("is-loading");
    setStatus("Detecting your GPS location...");

    navigator.geolocation.getCurrentPosition(
      (position) => {
        dom.gpsBtn?.classList.remove("is-loading");
        const lat = position.coords.latitude;
        const lon = position.coords.longitude;
        setActiveLocation(lat, lon, "Current GPS Location");
      },
      (err) => {
        dom.gpsBtn?.classList.remove("is-loading");
        if (silentOnDenied && err.code === err.PERMISSION_DENIED) {
          setStatus("Search a city or tap Use My GPS");
          return;
        }
        const messages = {
          1: "Location permission denied. Search a city manually instead.",
          2: "Location unavailable. Try searching a city manually.",
          3: "GPS request timed out. Try again or search manually.",
        };
        setStatus(messages[err.code] || "Could not detect GPS location.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  // -------------------------------------------------------------------------
  // Manual Search via OpenStreetMap Nominatim
  // -------------------------------------------------------------------------

  async function queryNominatim(query) {
    if (geocodeAbortController) {
      geocodeAbortController.abort();
    }
    geocodeAbortController = new AbortController();

    const center = map
      ? map.getCenter()
      : { lat: state.lat ?? DEFAULT_CENTER[0], lng: state.lon ?? DEFAULT_CENTER[1] };
    const refLat = Number(center.lat);
    const refLon = Number(center.lng);
    const west = Math.max(-180, refLon - 0.5).toFixed(4);
    const north = Math.min(90, refLat + 0.5).toFixed(4);
    const east = Math.min(180, refLon + 0.5).toFixed(4);
    const south = Math.max(-90, refLat - 0.5).toFixed(4);

    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&addressdetails=1&accept-language=en&viewbox=${west},${north},${east},${south}&bounded=0&q=${encodeURIComponent(
      query
    )}`;
    const response = await fetch(url, {
      signal: geocodeAbortController.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Geocoding failed (${response.status})`);
    }
    return response.json();
  }

  function renderSuggestions(items) {
    if (!dom.searchSuggestions) return;
    dom.searchSuggestions.innerHTML = "";

    if (!Array.isArray(items) || items.length === 0) {
      dom.searchSuggestions.hidden = true;
      return;
    }

    items.forEach((item) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";

      const parts = String(item.display_name || "").split(",");
      const mainTitle = parts[0]?.trim() || item.display_name;
      const subTitle = parts.slice(1).join(",").trim();

      btn.innerHTML = `
        <span class="suggestion-main">${escapeHtml(mainTitle)}</span>
        ${subTitle ? `<span class="suggestion-sub">${escapeHtml(subTitle)}</span>` : ""}
      `;

      btn.addEventListener("click", () => {
        dom.searchInput.value = mainTitle;
        dom.clearSearchBtn.hidden = false;
        hideSuggestions();
        setActiveLocation(parseFloat(item.lat), parseFloat(item.lon), mainTitle);
      });

      li.appendChild(btn);
      dom.searchSuggestions.appendChild(li);
    });

    dom.searchSuggestions.hidden = false;
  }

  function hideSuggestions() {
    if (dom.searchSuggestions) {
      dom.searchSuggestions.hidden = true;
      dom.searchSuggestions.innerHTML = "";
    }
  }

  async function handleManualSearchSubmit(event) {
    event.preventDefault();
    const query = dom.searchInput.value.trim();
    if (!query) return;

    hideSuggestions();
    setStatus(`Searching "${query}"...`);
    showLoadingState(true);

    try {
      const results = await queryNominatim(query);
      if (!Array.isArray(results) || results.length === 0) {
        showLoadingState(false);
        renderMessageState(
          "error",
          "Location not found",
          `No matching city or area found for "${query}". Try a broader name.`
        );
        setStatus("Location not found");
        return;
      }

      const best = results[0];
      const label = String(best.display_name || query).split(",")[0].trim();
      setActiveLocation(parseFloat(best.lat), parseFloat(best.lon), label);
    } catch (err) {
      if (err.name === "AbortError") return;
      showLoadingState(false);
      renderMessageState(
        "error",
        "Geocoding error",
        "Could not reach OpenStreetMap Nominatim. Please try again."
      );
      setStatus("Search failed");
    }
  }

  // -------------------------------------------------------------------------
  // Nearby Places Fetch (/api/nearby) & Rendering
  // -------------------------------------------------------------------------

  function setActiveLocation(lat, lon, label) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    state.lat = lat;
    state.lon = lon;
    state.locationLabel = label || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
    state.selectedId = null;

    clearRoute();
    updateUserLocationOnMap(lat, lon, state.locationLabel);
    fetchNearbyPlaces();
  }

  function hydratePlacesLookup(places) {
    placesById = Object.create(null);
    if (!Array.isArray(places)) return;
    places.forEach((place) => {
      if (place && place.id) {
        placesById[place.id] = place;
      }
    });
  }

  async function fetchNearbyPlaces() {
    if (state.lat === null || state.lon === null) return;

    if (nearbyAbortController) {
      nearbyAbortController.abort();
      nearbyAbortController = null;
    }

    const cacheKey = `${state.lat.toFixed(3)}_${state.lon.toFixed(3)}_${state.category}_${state.radius}`;
    const cachedEntry = nearbyCache.get(cacheKey);
    const radiusKm = (state.radius / 1000).toFixed(0);

    if (cachedEntry && Date.now() - cachedEntry.ts < CLIENT_CACHE_TTL_MS) {
      state.results = cachedEntry.results;
      hydratePlacesLookup(state.results);
      showLoadingState(false);
      applyResultsFilter();
      setStatus(`${state.locationLabel} · within ${radiusKm}km`);
      return;
    }

    if (cachedEntry) {
      nearbyCache.delete(cacheKey);
    }

    nearbyAbortController = new AbortController();

    showLoadingState(true);
    setStatus(`Finding ${formatCategoryLabel(state.category)} near ${state.locationLabel}...`);

    try {
      const params = new URLSearchParams({
        lat: String(state.lat),
        lon: String(state.lon),
        category: state.category,
        radius: String(state.radius),
      });

      const response = await fetch(`/api/nearby?${params.toString()}`, {
        signal: nearbyAbortController.signal,
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error || `Server error (${response.status})`);
      }

      state.results = Array.isArray(payload.results) ? payload.results : [];
      nearbyCache.set(cacheKey, { ts: Date.now(), results: state.results });
      hydratePlacesLookup(state.results);
      showLoadingState(false);
      applyResultsFilter();

      setStatus(`${state.locationLabel} · within ${radiusKm}km`);
    } catch (err) {
      if (err.name === "AbortError") return;
      showLoadingState(false);
      clearMarkers();
      updateResultsCount(0, true);
      setStatus("Unable to load nearby services");
      renderMessageState(
        "error",
        "Service lookup failed",
        err.message || "Overpass mirrors did not respond in time. Please try again."
      );
    }
  }

  function getFilteredResults() {
    const q = state.filterQuery.trim().toLowerCase();
    if (!q) return state.results;
    return state.results.filter((place) => {
      const name = String(place.name || "").toLowerCase();
      const cat = formatCategoryLabel(place.category).toLowerCase();
      const addr = String(place.address || "").toLowerCase();
      return name.includes(q) || cat.includes(q) || addr.includes(q);
    });
  }

  function applyResultsFilter() {
    const filtered = getFilteredResults();
    renderMarkers(filtered);
    renderResultCards(filtered);
    updateResultsCount(filtered.length, false, state.results.length);
  }

  function clearMarkers() {
    if (map && placesLayer) {
      map.removeLayer(placesLayer);
    }
    placesLayer = map ? L.layerGroup().addTo(map) : null;
    markerById.clear();
  }

  function getCategoryColor(category) {
    const key = String(category || "").toLowerCase();
    return CATEGORY_COLORS[key] || "#06b6d4";
  }

  function buildGoogleMapsUrl(place) {
    return `https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}`;
  }

  function renderMarkers(places) {
    if (!map) return;
    if (placesLayer) {
      map.removeLayer(placesLayer);
    }
    markerById.clear();

    const batchMarkers = [];
    places.forEach((place) => {
      const color = getCategoryColor(place.category || state.category);
      const markerIcon = L.divIcon({
        className: "place-marker-wrapper",
        html: `<div class="place-marker-pin" style="background:${color}"><div class="place-marker-pin-inner"></div></div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 30],
        popupAnchor: [0, -28],
      });

      const marker = L.marker([place.lat, place.lon], { icon: markerIcon });
      const gmapsUrl = buildGoogleMapsUrl(place);

      const popupHtml = `
        <div class="map-popup">
          <div class="map-popup-header">
            <div class="map-popup-title">${escapeHtml(place.name)}</div>
            <span class="map-popup-dist">${formatDistance(place.distance_km)}</span>
          </div>
          <div class="map-popup-cat">${escapeHtml(formatCategoryLabel(place.category))}</div>
          ${place.address ? `<div class="map-popup-addr">${escapeHtml(place.address)}</div>` : ""}
          ${place.opening_hours ? `<div class="map-popup-meta">Hours: ${escapeHtml(place.opening_hours)}</div>` : ""}
          ${place.phone ? `<div class="map-popup-meta">Phone: ${escapeHtml(place.phone)}</div>` : ""}
          <div class="map-popup-actions">
            <button type="button" class="popup-guide-btn" data-place-id="${escapeHtml(place.id)}">
              Guide Route
            </button>
            <a class="map-popup-gmaps-link" href="${gmapsUrl}" target="_blank" rel="noopener noreferrer">
              Google Maps
            </a>
          </div>
        </div>
      `;

      marker.bindPopup(popupHtml);
      marker.on("click", () => selectPlace(place.id, false, true));
      batchMarkers.push(marker);
      markerById.set(place.id, marker);
    });

    placesLayer = L.layerGroup(batchMarkers).addTo(map);
  }

  function renderResultCards(places) {
    if (!dom.resultsList) return;
    dom.resultsList.innerHTML = "";

    if (!places || places.length === 0) {
      if (state.results.length > 0 && state.filterQuery.trim()) {
        renderMessageState(
          "empty",
          "No matching results",
          `No loaded places match "${state.filterQuery.trim()}". Clear the filter to see all ${state.results.length} results.`
        );
      } else {
        renderMessageState(
          "empty",
          "No matching places found",
          `No ${formatCategoryLabel(state.category)} results found within ${(state.radius / 1000).toFixed(0)}km. Try increasing the radius or picking another category.`
        );
      }
      return;
    }

    const fragment = document.createDocumentFragment();

    places.forEach((place) => {
      const clone = dom.cardTemplate.content.cloneNode(true);
      const card = clone.querySelector(".result-card");
      card.dataset.placeId = place.id;

      card.querySelector(".result-name").textContent = place.name;
      card.querySelector(".result-category-tag").textContent = formatCategoryLabel(place.category);
      card.querySelector(".distance-badge").textContent = formatDistance(place.distance_km);

      const addrEl = card.querySelector(".result-address");
      addrEl.textContent =
        place.address || `${place.lat.toFixed(4)}, ${place.lon.toFixed(4)}`;

      const hoursEl = card.querySelector(".result-hours");
      if (place.opening_hours) {
        hoursEl.textContent = `Hours: ${place.opening_hours}`;
        hoursEl.hidden = false;
      }

      const phoneEl = card.querySelector(".result-phone");
      if (place.phone) {
        phoneEl.textContent = `Tel: ${place.phone}`;
        phoneEl.hidden = false;
      }

      const guideBtn = card.querySelector(".guide-route-btn");
      guideBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        requestDirections(place);
      });

      const gmapsLink = card.querySelector(".gmaps-btn");
      gmapsLink.href = buildGoogleMapsUrl(place);
      gmapsLink.addEventListener("click", (event) => {
        event.stopPropagation();
      });

      card.addEventListener("click", () => selectPlace(place.id, true));
      fragment.appendChild(clone);
    });

    dom.resultsList.appendChild(fragment);
  }

  function selectPlace(placeId, panMap, openPopup = true) {
    state.selectedId = placeId;

    // Update card selection highlight
    const cards = dom.resultsList?.querySelectorAll(".result-card") || [];
    cards.forEach((card) => {
      const isMatch = card.dataset.placeId === placeId;
      card.classList.toggle("is-selected", isMatch);
      if (isMatch && !panMap) {
        card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });

    // Update marker active state and optionally open popup
    markerById.forEach((marker, id) => {
      const el = marker.getElement();
      if (el) {
        el.classList.toggle("is-active", id === placeId);
      }
      if (id === placeId) {
        if (panMap && map) {
          map.flyTo(marker.getLatLng(), Math.max(map.getZoom(), 15), { duration: 0.55 });
        }
        if (openPopup) {
          marker.openPopup();
        }
      }
    });
  }

  // -------------------------------------------------------------------------
  // OSRM Turn-by-Turn Navigation & Live GPS Tracking
  // -------------------------------------------------------------------------

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const earthRadiusM = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * earthRadiusM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function stopLiveTracking() {
    if (state.watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(state.watchId);
      state.watchId = null;
    }
    state.isTracking = false;
    if (dom.liveTrackingBtn) {
      dom.liveTrackingBtn.classList.remove("is-tracking");
      dom.liveTrackingBtn.setAttribute("aria-pressed", "false");
    }
    if (dom.liveTrackingLabel) {
      dom.liveTrackingLabel.textContent = "Start Live Tracking";
    }
  }

  function highlightRouteStep(stepIndex) {
    const stepEls = dom.routeSteps?.querySelectorAll(".route-step-item") || [];
    if (!stepEls.length) return;

    const clamped = Math.max(0, Math.min(stepIndex, stepEls.length - 1));
    state.currentStepIndex = clamped;

    stepEls.forEach((el, idx) => {
      const isCurrent = idx === clamped;
      el.classList.toggle("is-current-step", isCurrent);
      if (isCurrent) {
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    });
  }

  function handleLivePositionUpdate(position) {
    if (!state.activeDestination) return;

    const liveLat = position.coords.latitude;
    const liveLon = position.coords.longitude;
    state.lat = liveLat;
    state.lon = liveLon;

    if (userMarker) {
      userMarker.setLatLng([liveLat, liveLon]);
    } else if (map) {
      updateUserLocationOnMap(liveLat, liveLon, "Live GPS Location");
    }

    if (radiusCircle) {
      radiusCircle.setLatLng([liveLat, liveLon]);
    }

    if (map) {
      map.panTo([liveLat, liveLon], { animate: true, duration: 0.6 });
    }

    const remainingM = haversineMeters(
      liveLat,
      liveLon,
      state.activeDestination.lat,
      state.activeDestination.lon
    );

    if (remainingM <= 35) {
      dom.routeDistance.textContent = "0.0 km left";
      dom.routeDuration.textContent = "Arrived";
      if (state.activeRoute?.steps?.length) {
        highlightRouteStep(state.activeRoute.steps.length - 1);
      }
      return;
    }

    dom.routeDistance.textContent = `${(remainingM / 1000).toFixed(2)} km left`;
    const speedMps = state.activeRoute?.avgSpeedMps || 8.33; // ~30 km/h fallback
    const estSeconds = remainingM / speedMps;
    dom.routeDuration.textContent = `${formatRouteDuration(estSeconds)} ETA`;

    // Advance upcoming turn step based on proximity to maneuver coordinates
    const steps = state.activeRoute?.steps || [];
    if (steps.length > 1) {
      let nextStepIdx = state.currentStepIndex;
      for (let i = state.currentStepIndex; i < steps.length - 1; i += 1) {
        const stepLoc = steps[i].location;
        if (!stepLoc) continue;
        const distToManeuver = haversineMeters(liveLat, liveLon, stepLoc[0], stepLoc[1]);
        if (distToManeuver <= 35) {
          nextStepIdx = i + 1;
        }
      }
      if (nextStepIdx !== state.currentStepIndex) {
        highlightRouteStep(nextStepIdx);
      }
    }
  }

  function startLiveTracking() {
    if (!navigator.geolocation) {
      setStatus("Live GPS tracking is not supported by your browser.");
      return;
    }
    if (!state.activeDestination) return;

    stopLiveTracking();
    state.isTracking = true;
    if (dom.liveTrackingBtn) {
      dom.liveTrackingBtn.classList.add("is-tracking");
      dom.liveTrackingBtn.setAttribute("aria-pressed", "true");
    }
    if (dom.liveTrackingLabel) {
      dom.liveTrackingLabel.textContent = "Stop Live Tracking";
    }

    state.watchId = navigator.geolocation.watchPosition(
      handleLivePositionUpdate,
      (err) => {
        stopLiveTracking();
        setStatus(
          err.code === 1
            ? "Live tracking denied by browser permission."
            : "Unable to read live GPS updates."
        );
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  }

  function toggleLiveTracking() {
    if (state.isTracking) {
      stopLiveTracking();
    } else {
      startLiveTracking();
    }
  }

  function clearRoute() {
    stopLiveTracking();
    if (routeAbortController) {
      routeAbortController.abort();
      routeAbortController = null;
    }
    state.activeDestination = null;
    state.activeRoute = null;
    state.currentStepIndex = 0;
    routeLayer?.clearLayers();
    if (dom.routePanel) {
      dom.routePanel.hidden = true;
    }
    if (dom.routeSteps) {
      dom.routeSteps.innerHTML = "";
    }
  }

  function formatRouteDistance(meters) {
    const val = Number(meters);
    if (!Number.isFinite(val)) return "—";
    if (val < 1000) return `${Math.round(val)} m`;
    return `${(val / 1000).toFixed(2)} km`;
  }

  function formatRouteDuration(seconds) {
    const val = Number(seconds);
    if (!Number.isFinite(val)) return "—";
    const mins = Math.max(1, Math.round(val / 60));
    if (mins < 60) return `${mins} min`;
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem ? `${hrs}h ${rem}m` : `${hrs}h`;
  }

  function getManeuverArrow(step) {
    const maneuver = step.maneuver || {};
    const type = maneuver.type || "";
    const modifier = String(maneuver.modifier || "").toLowerCase();

    if (type === "arrive") return "🏁";
    if (type === "roundabout" || type === "rotary") return "↺";
    if (modifier.includes("sharp left") || modifier === "left") return "↰";
    if (modifier.includes("sharp right") || modifier === "right") return "↱";
    if (modifier.includes("slight left")) return "↖";
    if (modifier.includes("slight right")) return "↗";
    if (modifier.includes("uturn")) return "↶";
    return "↑";
  }

  function formatOsrmStep(step) {
    const maneuver = step.maneuver || {};
    const type = maneuver.type || "continue";
    const modifier = maneuver.modifier ? maneuver.modifier.replace(/-/g, " ") : "";
    const street = step.name ? ` onto ${step.name}` : "";

    if (type === "depart") {
      return `Head ${modifier || "forward"}${street}`;
    }
    if (type === "arrive") {
      return "Arrive at your destination";
    }
    if (type === "roundabout" || type === "rotary") {
      const exitNum = maneuver.exit ? `take exit ${maneuver.exit}` : "continue";
      return `At the roundabout, ${exitNum}${street}`;
    }
    if (type === "turn" || type === "end of road" || type === "fork" || type === "merge") {
      const prefix =
        type === "fork"
          ? "Keep"
          : type === "merge"
          ? "Merge"
          : "Turn";
      return `${prefix} ${modifier || "ahead"}${street}`;
    }
    if (type === "new name" || type === "continue") {
      return `Continue ${modifier ? `${modifier} ` : ""}${street}`.trim();
    }
    return `${type.replace(/_/g, " ")}${modifier ? ` ${modifier}` : ""}${street}`;
  }

  function drawGlowingPolyline(latLngs, startPoint, destPoint, destName) {
    if (!map || !routeLayer || !latLngs.length) return;
    routeLayer.clearLayers();

    // High-contrast glowing multi-stroke route polyline
    L.polyline(latLngs, {
      color: "#06b6d4",
      weight: 14,
      opacity: 0.22,
      lineCap: "round",
      lineJoin: "round",
      interactive: false,
    }).addTo(routeLayer);

    L.polyline(latLngs, {
      color: "#0ea5e9",
      weight: 8,
      opacity: 0.5,
      lineCap: "round",
      lineJoin: "round",
      interactive: false,
    }).addTo(routeLayer);

    const coreLine = L.polyline(latLngs, {
      color: "#38bdf8",
      weight: 4.5,
      opacity: 0.98,
      lineCap: "round",
      lineJoin: "round",
    }).addTo(routeLayer);

    // Start & Destination Pins
    if (startPoint) {
      const startIcon = L.divIcon({
        className: "route-endpoint-wrapper",
        html: '<div class="route-endpoint-pin is-start" title="Start">A</div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker(startPoint, { icon: startIcon, zIndexOffset: 900 })
        .bindPopup(`<div class="map-popup"><div class="map-popup-title">Start Point</div></div>`)
        .addTo(routeLayer);
    }

    if (destPoint) {
      const destIcon = L.divIcon({
        className: "route-endpoint-wrapper",
        html: '<div class="route-endpoint-pin is-dest" title="Destination">🏁</div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker(destPoint, { icon: destIcon, zIndexOffset: 950 })
        .bindPopup(
          `<div class="map-popup"><div class="map-popup-title">${escapeHtml(destName || "Destination")}</div></div>`
        )
        .addTo(routeLayer);
    }

    const isMobile = window.innerWidth <= 768;
    map.fitBounds(coreLine.getBounds(), {
      paddingTopLeft: isMobile ? [20, 175] : [410, 140],
      paddingBottomRight: isMobile ? [20, 320] : [48, 48],
      maxZoom: 16,
    });
  }

  async function requestDirections(place) {
    if (!place || state.lat === null || state.lon === null) return;

    stopLiveTracking();
    selectPlace(place.id, false, false);
    if (routeAbortController) {
      routeAbortController.abort();
    }
    routeAbortController = new AbortController();

    state.activeDestination = {
      id: place.id,
      name: place.name,
      lat: place.lat,
      lon: place.lon,
    };
    state.currentStepIndex = 0;

    const gmapsUrl = buildGoogleMapsUrl(place);
    if (dom.routePanel) {
      dom.routePanel.hidden = false;
      dom.routeDestName.textContent = place.name;
      dom.routeDistance.textContent = "Calculating...";
      dom.routeDuration.textContent = "—";
      dom.routeGmapsLink.href = gmapsUrl;
      dom.routeSteps.innerHTML = "";
    }

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${state.lon},${state.lat};${place.lon},${place.lat}?overview=full&geometries=geojson&steps=true`;

    try {
      const response = await fetch(osrmUrl, { signal: routeAbortController.signal });
      if (!response.ok) {
        throw new Error(`OSRM returned HTTP ${response.status}`);
      }

      const data = await response.json();
      const route = data?.routes?.[0];
      if (data?.code !== "Ok" || !route?.geometry?.coordinates?.length) {
        throw new Error("No drivable route found between these coordinates.");
      }

      const latLngs = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      drawGlowingPolyline(latLngs, [state.lat, state.lon], [place.lat, place.lon], place.name);

      dom.routeDistance.textContent = formatRouteDistance(route.distance);
      dom.routeDuration.textContent = `${formatRouteDuration(route.duration)} ETA`;

      const rawSteps = route.legs?.[0]?.steps || [];
      const parsedSteps = rawSteps.map((step) => {
        const loc = step.maneuver?.location;
        return {
          arrow: getManeuverArrow(step),
          instruction: formatOsrmStep(step),
          distance: step.distance,
          location: Array.isArray(loc) && loc.length === 2 ? [loc[1], loc[0]] : null,
        };
      });

      const avgSpeedMps =
        route.duration > 0 && route.distance > 0
          ? Math.max(2.0, route.distance / route.duration)
          : 8.33;

      state.activeRoute = {
        totalDistanceM: route.distance,
        totalDurationS: route.duration,
        avgSpeedMps,
        steps: parsedSteps,
      };

      dom.routeSteps.innerHTML = "";
      if (parsedSteps.length === 0) {
        const li = document.createElement("li");
        li.className = "route-step-item is-current-step";
        li.textContent = "Follow the highlighted route on the map.";
        dom.routeSteps.appendChild(li);
      } else {
        parsedSteps.forEach((step, idx) => {
          const li = document.createElement("li");
          li.className = `route-step-item${idx === 0 ? " is-current-step" : ""}`;
          li.innerHTML = `
            <span class="route-step-left">
              <span class="route-step-arrow" aria-hidden="true">${step.arrow}</span>
              <span class="route-step-text">${escapeHtml(step.instruction)}</span>
            </span>
            <span class="route-step-dist">${formatRouteDistance(step.distance)}</span>
          `;
          dom.routeSteps.appendChild(li);
        });
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      routeLayer?.clearLayers();
      state.activeRoute = null;
      if (dom.routeDistance) {
        dom.routeDistance.textContent = formatDistance(place.distance_km);
      }
      if (dom.routeDuration) {
        dom.routeDuration.textContent = "OSRM unavailable";
      }
      if (dom.routeSteps) {
        dom.routeSteps.innerHTML = `
          <li class="route-step-fallback">
            Turn-by-turn preview unavailable (${escapeHtml(err.message || "routing error")}). Use Google Maps below for navigation.
          </li>
        `;
      }
    }
  }

  // -------------------------------------------------------------------------
  // UI State Helpers
  // -------------------------------------------------------------------------

  function showLoadingState(isLoading) {
    if (dom.skeletonLoader) {
      dom.skeletonLoader.hidden = !isLoading;
    }
    if (dom.resultsList) {
      dom.resultsList.hidden = isLoading;
    }
  }

  function renderMessageState(kind, title, description) {
    if (!dom.resultsList) return;
    const cssClass = kind === "error" ? "error-state" : "empty-state";
    dom.resultsList.innerHTML = `
      <div class="${cssClass}">
        <h2 class="empty-title">${escapeHtml(title)}</h2>
        <p class="empty-desc">${escapeHtml(description)}</p>
      </div>
    `;
  }

  function setStatus(text) {
    if (dom.statusText) {
      dom.statusText.textContent = text;
    }
  }

  function updateResultsCount(count, hide = false, totalCount = count) {
    if (!dom.resultsCount) return;
    if (hide) {
      dom.resultsCount.hidden = true;
      return;
    }
    dom.resultsCount.textContent =
      state.filterQuery.trim() && totalCount !== count
        ? `${count} / ${totalCount} shown`
        : `${count} found`;
    dom.resultsCount.hidden = false;
  }

  function formatDistance(km) {
    const val = Number(km);
    if (!Number.isFinite(val)) return "—";
    if (val < 1) {
      return `${Math.round(val * 1000)} m`;
    }
    return `${val.toFixed(2)} km`;
  }

  function formatCategoryLabel(category) {
    const key = String(category || "").toLowerCase();
    if (key === "all") return "essential services";
    if (key === "ev_charging" || key === "charging_station") return "EV Charging";
    if (key === "transit" || key === "metro/bus") return "Metro / Bus Stop";
    if (key === "education" || key === "school/college") return "School / College";
    return String(category || "")
      .replace(/\//g, " / ")
      .replace(/_/g, " ");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // -------------------------------------------------------------------------
  // Event Wiring
  // -------------------------------------------------------------------------

  function bindEvents() {
    // Theme toggle
    updateThemeToggleA11y(state.theme);
    dom.themeToggle?.addEventListener("click", () => {
      setTheme(state.theme === "dark" ? "light" : "dark");
    });

    // Live tracking & End Route buttons
    dom.liveTrackingBtn?.addEventListener("click", toggleLiveTracking);
    dom.clearRouteBtn?.addEventListener("click", clearRoute);

    // Mobile drawer collapse/expand
    dom.drawerHandle?.addEventListener("click", () => {
      const collapsed = dom.sidebar.classList.toggle("is-collapsed");
      dom.drawerHandle.setAttribute("aria-expanded", String(!collapsed));
    });

    // Manual search form & live Nominatim suggestions
    dom.searchForm?.addEventListener("submit", handleManualSearchSubmit);

    dom.searchInput?.addEventListener("input", () => {
      const val = dom.searchInput.value.trim();
      if (dom.clearSearchBtn) {
        dom.clearSearchBtn.hidden = val.length === 0;
      }

      clearTimeout(suggestTimer);
      if (val.length < 2) {
        hideSuggestions();
        return;
      }

      suggestTimer = setTimeout(async () => {
        try {
          const items = await queryNominatim(val);
          renderSuggestions(items);
        } catch (err) {
          if (err.name !== "AbortError") {
            hideSuggestions();
          }
        }
      }, 350);
    });

    dom.clearSearchBtn?.addEventListener("click", () => {
      dom.searchInput.value = "";
      dom.clearSearchBtn.hidden = true;
      hideSuggestions();
      dom.searchInput.focus();
    });

    // Quick keyword filter inside results drawer (150ms debounce)
    dom.resultsFilterInput?.addEventListener("input", () => {
      state.filterQuery = dom.resultsFilterInput.value;
      if (dom.clearFilterBtn) {
        dom.clearFilterBtn.hidden = state.filterQuery.trim().length === 0;
      }
      clearTimeout(filterTimer);
      filterTimer = setTimeout(() => {
        if (state.results.length > 0) {
          applyResultsFilter();
        }
      }, 150);
    });

    dom.clearFilterBtn?.addEventListener("click", () => {
      if (!dom.resultsFilterInput) return;
      clearTimeout(filterTimer);
      dom.resultsFilterInput.value = "";
      state.filterQuery = "";
      dom.clearFilterBtn.hidden = true;
      if (state.results.length > 0) {
        applyResultsFilter();
      }
      dom.resultsFilterInput.focus();
    });

    // Delegated handler for Leaflet popup "Guide Route" button & outside suggestion click
    document.addEventListener("click", (event) => {
      const popupGuideBtn = event.target.closest?.(".popup-guide-btn");
      if (popupGuideBtn) {
        event.preventDefault();
        event.stopPropagation();
        const placeId = popupGuideBtn.getAttribute("data-place-id");
        const place = placeId ? placesById[placeId] : null;
        if (place) {
          map?.closePopup();
          requestDirections(place);
        }
        return;
      }

      if (!dom.searchForm?.contains(event.target)) {
        hideSuggestions();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        hideSuggestions();
      }
    });

    // Use My GPS button
    dom.gpsBtn?.addEventListener("click", () => detectUserLocation(false));

    // Radius selector
    dom.radiusButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextRadius = Number(btn.dataset.radius);
        if (!Number.isFinite(nextRadius) || nextRadius === state.radius) return;

        state.radius = nextRadius;
        dom.radiusButtons.forEach((b) => {
          const active = b === btn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", String(active));
        });

        if (radiusCircle) {
          radiusCircle.setRadius(state.radius);
        }
        if (state.lat !== null && state.lon !== null) {
          updateUserLocationOnMap(state.lat, state.lon, state.locationLabel);
          fetchNearbyPlaces();
        }
      });
    });

    // Category horizontal scroll: wheel, drag, arrows & pill centering
    let skipNextPillClick = false;
    const categoryStrip = dom.categoryStrip;

    function updateCategoryScrollControls() {
      if (!categoryStrip) return;
      const canLeft = categoryStrip.scrollLeft > 4;
      const canRight =
        categoryStrip.scrollLeft + categoryStrip.clientWidth < categoryStrip.scrollWidth - 4;

      if (dom.catScrollLeft) {
        dom.catScrollLeft.hidden = !canLeft;
      }
      if (dom.catScrollRight) {
        dom.catScrollRight.hidden = !canRight;
      }
      if (dom.categoryBarWrapper) {
        dom.categoryBarWrapper.classList.toggle("has-left-fade", canLeft);
        dom.categoryBarWrapper.classList.toggle("has-right-fade", canRight);
      }
    }

    if (categoryStrip) {
      categoryStrip.addEventListener(
        "wheel",
        (e) => {
          if (e.deltaY !== 0) {
            e.preventDefault();
            categoryStrip.scrollLeft += e.deltaY;
          }
        },
        { passive: false }
      );

      let isPointerDown = false;
      let startX = 0;
      let startScrollLeft = 0;

      categoryStrip.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        isPointerDown = true;
        skipNextPillClick = false;
        startX = e.pageX;
        startScrollLeft = categoryStrip.scrollLeft;
      });

      window.addEventListener("mousemove", (e) => {
        if (!isPointerDown) return;
        const deltaX = e.pageX - startX;
        if (Math.abs(deltaX) > 5) {
          skipNextPillClick = true;
          categoryStrip.classList.add("is-dragging");
          categoryStrip.scrollLeft = startScrollLeft - deltaX;
        }
      });

      window.addEventListener("mouseup", () => {
        if (!isPointerDown) return;
        isPointerDown = false;
        categoryStrip.classList.remove("is-dragging");
      });

      categoryStrip.addEventListener("scroll", updateCategoryScrollControls, { passive: true });
      window.addEventListener("resize", updateCategoryScrollControls);
      requestAnimationFrame(updateCategoryScrollControls);
    }

    dom.catScrollLeft?.addEventListener("click", () => {
      categoryStrip?.scrollBy({ left: -240, behavior: "smooth" });
    });

    dom.catScrollRight?.addEventListener("click", () => {
      categoryStrip?.scrollBy({ left: 240, behavior: "smooth" });
    });

    // Category filter pills
    dom.categoryPills.forEach((pill) => {
      pill.addEventListener("click", () => {
        if (skipNextPillClick) {
          skipNextPillClick = false;
          return;
        }

        pill.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });

        const nextCat = pill.dataset.category;
        if (!nextCat || nextCat === state.category) return;

        state.category = nextCat;
        dom.categoryPills.forEach((p) => {
          const active = p === pill;
          p.classList.toggle("active", active);
          p.setAttribute("aria-pressed", String(active));
        });

        if (state.lat !== null && state.lon !== null) {
          fetchNearbyPlaces();
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // Bootstrap
  // -------------------------------------------------------------------------

  document.addEventListener("DOMContentLoaded", () => {
    initMap();
    bindEvents();
    detectUserLocation(true);
  });
})();
