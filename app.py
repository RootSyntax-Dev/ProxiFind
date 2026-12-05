import logging
import math
import os
import threading
import time
from typing import Any

import requests
from dotenv import load_dotenv
from flask import Flask, Response, jsonify, render_template, request
from requests.adapters import HTTPAdapter

load_dotenv()

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("proxifind")

app = Flask(__name__)

# ---------------------------------------------------------------------------
# Configuration & Constants
# ---------------------------------------------------------------------------

OVERPASS_MIRRORS: list[str] = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
APP_USER_AGENT = "ProxiFind-App/1.0"

OVERPASS_QL_TIMEOUT_SECONDS = 10
OVERPASS_HTTP_TIMEOUT_SECONDS = 12
NOMINATIM_TIMEOUT_SECONDS = 10

CACHE_TTL_SECONDS = 300  # 5 minutes
CACHE_MAX_ENTRIES = 500
DEFAULT_RADIUS_METERS = 3000
MIN_RADIUS_METERS = 100
MAX_RADIUS_METERS = 50000

FAVICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="36" height="36" fill="none">
  <defs>
    <linearGradient id="pf-brand-grad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#3B82F6"/>
      <stop offset="100%" stop-color="#2563EB"/>
    </linearGradient>
  </defs>
  <rect width="36" height="36" rx="8" fill="url(#pf-brand-grad)"/>
  <path d="M18 6.5C13.306 6.5 9.5 10.306 9.5 15C9.5 21.15 18 29.5 18 29.5C18 29.5 26.5 21.15 26.5 15C26.5 10.306 22.694 6.5 18 6.5Z" fill="#FFFFFF"/>
  <circle cx="18" cy="15" r="3.4" fill="#2563EB"/>
</svg>"""

# Map supported category names (and aliases) to Overpass nwr tag filters: list of (key, regex_value)
CATEGORY_FILTERS: dict[str, list[tuple[str, str]]] = {
    "all": [
        (
            "amenity",
            "^(hospital|clinic|pharmacy|bank|atm|fuel|cafe|restaurant|police|bus_station|charging_station|school|college|university|parking)$",
        ),
        ("shop", "^supermarket$"),
        ("tourism", "^(hotel|guest_house|hostel|motel)$"),
        ("leisure", "^(fitness_centre|sports_centre|park|garden)$"),
        ("railway", "^(station|subway_entrance|tram_stop)$"),
        ("highway", "^bus_stop$"),
    ],
    "hospital": [("amenity", "^(hospital|clinic)$")],
    "pharmacy": [("amenity", "^pharmacy$")],
    "bank/atm": [("amenity", "^(bank|atm)$")],
    "bank": [("amenity", "^bank$")],
    "atm": [("amenity", "^atm$")],
    "fuel": [("amenity", "^fuel$")],
    "cafe/restaurant": [("amenity", "^(cafe|restaurant)$")],
    "cafe": [("amenity", "^cafe$")],
    "restaurant": [("amenity", "^restaurant$")],
    "police": [("amenity", "^police$")],
    "supermarket": [("shop", "^supermarket$")],
    "transit": [
        ("railway", "^(station|subway_entrance|tram_stop)$"),
        ("highway", "^bus_stop$"),
        ("amenity", "^bus_station$"),
    ],
    "metro/bus": [
        ("railway", "^(station|subway_entrance|tram_stop)$"),
        ("highway", "^bus_stop$"),
        ("amenity", "^bus_station$"),
    ],
    "gym": [("leisure", "^(fitness_centre|sports_centre)$"), ("amenity", "^gym$")],
    "hotel": [("tourism", "^(hotel|guest_house|hostel|motel)$")],
    "ev_charging": [("amenity", "^charging_station$")],
    "park": [("leisure", "^(park|garden)$")],
    "education": [("amenity", "^(school|college|university)$")],
    "school/college": [("amenity", "^(school|college|university)$")],
    "parking": [("amenity", "^parking$")],
}

# Fallback Nominatim keywords per category
CATEGORY_NOMINATIM_KEYWORDS: dict[str, list[str]] = {
    "all": ["hospital", "pharmacy", "bank", "restaurant", "supermarket", "fuel", "metro station"],
    "hospital": ["hospital"],
    "pharmacy": ["pharmacy"],
    "bank/atm": ["bank", "atm"],
    "bank": ["bank"],
    "atm": ["atm"],
    "fuel": ["fuel", "petrol pump"],
    "cafe/restaurant": ["cafe", "restaurant"],
    "cafe": ["cafe"],
    "restaurant": ["restaurant"],
    "police": ["police station"],
    "supermarket": ["supermarket"],
    "transit": ["metro station", "bus stop"],
    "metro/bus": ["metro station", "bus stop"],
    "gym": ["gym", "fitness centre"],
    "hotel": ["hotel"],
    "ev_charging": ["ev charging station", "charging station"],
    "park": ["park"],
    "education": ["school", "college"],
    "school/college": ["school", "college"],
    "parking": ["parking"],
}

# In-memory 5-minute TTL cache: key -> (timestamp, source_label, parsed_places)
_cache_lock = threading.Lock()
_nearby_cache: dict[tuple[float, float, str, int], tuple[float, str, list[dict[str, Any]]]] = {}


def _create_http_session() -> requests.Session:
    """Create a persistent requests.Session with connection pooling and gzip compression."""
    session = requests.Session()
    adapter = HTTPAdapter(pool_connections=10, pool_maxsize=20)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update(
        {
            "User-Agent": APP_USER_AGENT,
            "Accept-Encoding": "gzip, deflate",
        }
    )
    return session


_http_session = _create_http_session()


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Return great-circle distance in kilometers between two WGS84 points."""
    earth_radius_km = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return round(earth_radius_km * c, 3)


def _get_cached_places(
    cache_key: tuple[float, float, str, int],
) -> tuple[str, list[dict[str, Any]]] | None:
    now = time.monotonic()
    with _cache_lock:
        entry = _nearby_cache.get(cache_key)
        if entry is None:
            return None
        cached_at, source_used, places = entry
        if (now - cached_at) >= CACHE_TTL_SECONDS:
            _nearby_cache.pop(cache_key, None)
            return None
        return source_used, places


def _set_cached_places(
    cache_key: tuple[float, float, str, int],
    source_used: str,
    places: list[dict[str, Any]],
) -> None:
    now = time.monotonic()
    with _cache_lock:
        expired_keys = [
            k for k, (ts, _, _) in _nearby_cache.items() if (now - ts) >= CACHE_TTL_SECONDS
        ]
        for k in expired_keys:
            _nearby_cache.pop(k, None)

        if len(_nearby_cache) >= CACHE_MAX_ENTRIES:
            oldest = sorted(_nearby_cache.items(), key=lambda item: item[1][0])
            for k, _ in oldest[: max(1, CACHE_MAX_ENTRIES // 5)]:
                _nearby_cache.pop(k, None)

        _nearby_cache[cache_key] = (now, source_used, places)


def _build_overpass_query(lat: float, lon: float, radius_m: int, category: str) -> str:
    """Build a compact Overpass QL union query using nwr (node/way/relation)."""
    tag_filters = CATEGORY_FILTERS[category]
    statements = [
        f'  nwr["{key}"~"{pattern}"](around:{radius_m},{lat},{lon});'
        for key, pattern in tag_filters
    ]
    body = "\n".join(statements)
    return f"[out:json][timeout:{OVERPASS_QL_TIMEOUT_SECONDS}];\n(\n{body}\n);\nout center;"


def _format_address(tags: dict[str, Any]) -> str:
    if tags.get("addr:full"):
        return str(tags["addr:full"]).strip()

    street_parts = [tags.get("addr:housenumber"), tags.get("addr:street")]
    street = " ".join(str(p).strip() for p in street_parts if p)

    parts = [
        street,
        tags.get("addr:suburb"),
        tags.get("addr:city") or tags.get("addr:town") or tags.get("addr:village"),
        tags.get("addr:postcode"),
    ]
    return ", ".join(str(p).strip() for p in parts if p)


def _resolve_osm_category(tags: dict[str, Any], requested_category: str) -> str:
    for key in ("amenity", "shop", "tourism", "leisure", "railway", "highway"):
        val = tags.get(key)
        if val:
            return str(val)
    return requested_category


def _parse_overpass_elements(
    elements: list[dict[str, Any]],
    requested_category: str,
) -> list[dict[str, Any]]:
    seen_ids: set[str] = set()
    places: list[dict[str, Any]] = []

    for el in elements:
        el_type = el.get("type", "node")
        el_id = el.get("id")
        uid = f"{el_type}/{el_id}"
        if uid in seen_ids:
            continue

        center = el.get("center") or {}
        lat = el.get("lat") if el.get("lat") is not None else center.get("lat")
        lon = el.get("lon") if el.get("lon") is not None else center.get("lon")
        if lat is None or lon is None:
            continue

        try:
            p_lat = float(lat)
            p_lon = float(lon)
        except (TypeError, ValueError):
            continue

        seen_ids.add(uid)
        tags = el.get("tags") or {}
        resolved_cat = _resolve_osm_category(tags, requested_category)
        name = (
            tags.get("name")
            or tags.get("brand")
            or tags.get("operator")
            or f"Unnamed {str(resolved_cat).replace('_', ' ').title()}"
        )

        places.append(
            {
                "id": uid,
                "name": str(name).strip(),
                "category": str(resolved_cat),
                "lat": p_lat,
                "lon": p_lon,
                "address": _format_address(tags),
                "phone": str(tags.get("phone") or tags.get("contact:phone") or "").strip(),
                "opening_hours": str(tags.get("opening_hours") or "").strip(),
                "website": str(tags.get("website") or tags.get("contact:website") or "").strip(),
            }
        )

    return places


def _fetch_from_overpass(query: str) -> tuple[str, list[dict[str, Any]]]:
    """Query Overpass mirrors in order until one succeeds."""
    last_error: Exception | None = None

    for mirror_url in OVERPASS_MIRRORS:
        try:
            resp = _http_session.post(
                mirror_url,
                data={"data": query},
                timeout=OVERPASS_HTTP_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict) or "elements" not in payload:
                raise ValueError(f"Malformed Overpass response from {mirror_url}")
            return mirror_url, payload["elements"]
        except (requests.RequestException, ValueError) as exc:
            logger.warning("Overpass mirror failed (%s): %s", mirror_url, exc)
            last_error = exc

    raise RuntimeError(f"All Overpass mirrors failed. Last error: {last_error}")


def _compute_viewbox(lat: float, lon: float, radius_m: int) -> str:
    """Compute Nominatim viewbox string (west,north,east,south) around (lat, lon)."""
    lat_delta = radius_m / 111320.0
    cos_lat = max(0.01, math.cos(math.radians(lat)))
    lon_delta = radius_m / (111320.0 * cos_lat)

    west = max(-180.0, lon - lon_delta)
    east = min(180.0, lon + lon_delta)
    south = max(-90.0, lat - lat_delta)
    north = min(90.0, lat + lat_delta)
    return f"{west:.6f},{north:.6f},{east:.6f},{south:.6f}"


def _fetch_from_nominatim_fallback(
    lat: float,
    lon: float,
    radius_m: int,
    category: str,
) -> list[dict[str, Any]]:
    """Fallback to bounded OpenStreetMap Nominatim search when Overpass mirrors fail."""
    keywords = CATEGORY_NOMINATIM_KEYWORDS.get(category, [category])
    viewbox = _compute_viewbox(lat, lon, radius_m)
    headers = {"Accept": "application/json"}

    seen_ids: set[str] = set()
    places: list[dict[str, Any]] = []

    for keyword in keywords:
        try:
            resp = _http_session.get(
                NOMINATIM_SEARCH_URL,
                params={
                    "format": "json",
                    "limit": 20,
                    "q": keyword,
                    "viewbox": viewbox,
                    "bounded": 1,
                    "addressdetails": 1,
                    "accept-language": "en",
                },
                headers=headers,
                timeout=NOMINATIM_TIMEOUT_SECONDS,
            )
            resp.raise_for_status()
            items = resp.json()
            if not isinstance(items, list):
                continue
        except (requests.RequestException, ValueError) as exc:
            logger.warning("Nominatim fallback failed for '%s': %s", keyword, exc)
            continue

        for item in items:
            osm_type = item.get("osm_type", "node")
            osm_id = item.get("osm_id") or item.get("place_id")
            uid = f"{osm_type}/{osm_id}"
            if uid in seen_ids:
                continue

            try:
                p_lat = float(item["lat"])
                p_lon = float(item["lon"])
            except (KeyError, TypeError, ValueError):
                continue

            seen_ids.add(uid)
            display_name = str(item.get("display_name") or "").strip()
            parts = [p.strip() for p in display_name.split(",") if p.strip()]
            name = str(item.get("name") or "").strip() or (parts[0] if parts else keyword.title())
            address = ", ".join(parts[1:4]) if len(parts) > 1 else display_name
            resolved_cat = str(item.get("type") or keyword)

            places.append(
                {
                    "id": uid,
                    "name": name,
                    "category": resolved_cat,
                    "lat": p_lat,
                    "lon": p_lon,
                    "address": address,
                    "phone": "",
                    "opening_hours": "",
                    "website": "",
                }
            )

    return places


def _extract_nearby_params() -> dict[str, Any]:
    if request.method == "POST":
        json_data = request.get_json(silent=True)
        if isinstance(json_data, dict):
            return json_data
        if request.form:
            return request.form.to_dict()
    return request.args.to_dict()


def _parse_float(value: Any, name: str) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid '{name}' value.") from exc
    if math.isnan(parsed) or math.isinf(parsed):
        raise ValueError(f"Invalid '{name}' value.")
    return parsed


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.route("/", methods=["GET"])
def index():
    return render_template("index.html")


@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"}), 200


@app.route("/favicon.ico", methods=["GET"])
def favicon():
    return Response(
        FAVICON_SVG,
        status=200,
        mimetype="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.route("/api/nearby", methods=["GET", "POST"])
def nearby():
    params = _extract_nearby_params()

    raw_lat = params.get("lat")
    raw_lon = params.get("lon")
    if raw_lat is None or raw_lon is None:
        return jsonify({"error": "Both 'lat' and 'lon' parameters are required."}), 400

    try:
        lat = _parse_float(raw_lat, "lat")
        lon = _parse_float(raw_lon, "lon")
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        return jsonify({"error": "'lat' must be in [-90, 90] and 'lon' in [-180, 180]."}), 400

    raw_category = str(params.get("category", "all")).strip().lower() or "all"
    if raw_category not in CATEGORY_FILTERS:
        return jsonify(
            {
                "error": f"Unsupported category '{raw_category}'.",
                "supported_categories": [
                    "all",
                    "hospital",
                    "pharmacy",
                    "bank/atm",
                    "fuel",
                    "cafe/restaurant",
                    "police",
                    "supermarket",
                    "transit",
                    "gym",
                    "hotel",
                    "ev_charging",
                    "park",
                    "education",
                    "parking",
                ],
            }
        ), 400

    raw_radius = params.get("radius", DEFAULT_RADIUS_METERS)
    try:
        radius_val = _parse_float(raw_radius, "radius")
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    if radius_val <= 0:
        return jsonify({"error": "'radius' must be greater than 0 meters."}), 400

    radius_m = max(MIN_RADIUS_METERS, min(MAX_RADIUS_METERS, int(round(radius_val))))
    cache_key = (round(lat, 4), round(lon, 4), raw_category, radius_m)

    cached = _get_cached_places(cache_key)
    is_cached = cached is not None
    if cached is not None:
        source_used, base_places = cached
    else:
        query = _build_overpass_query(lat, lon, radius_m, raw_category)
        try:
            source_used, elements = _fetch_from_overpass(query)
            base_places = _parse_overpass_elements(elements, raw_category)
        except RuntimeError as exc:
            logger.warning("Overpass unavailable (%s); falling back to Nominatim.", exc)
            source_used = NOMINATIM_SEARCH_URL
            base_places = _fetch_from_nominatim_fallback(lat, lon, radius_m, raw_category)

        if base_places:
            _set_cached_places(cache_key, source_used, base_places)

    results: list[dict[str, Any]] = []
    for place in base_places:
        item = dict(place)
        item["distance_km"] = haversine_km(lat, lon, item["lat"], item["lon"])
        results.append(item)

    results.sort(key=lambda item: item["distance_km"])

    return jsonify(
        {
            "status": "ok",
            "center": {"lat": lat, "lon": lon},
            "category": raw_category,
            "radius_m": radius_m,
            "count": len(results),
            "cached": is_cached,
            "mirror": source_used,
            "results": results,
        }
    ), 200


if __name__ == "__main__":
    port = int(os.getenv("PORT", 5000))
    debug = os.getenv("FLASK_DEBUG", "false").lower() in {"1", "true", "yes"}
    app.run(host="0.0.0.0", port=port, debug=debug)
