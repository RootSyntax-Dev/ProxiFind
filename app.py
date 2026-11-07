# ════════════════════════════════════════════════════
#  ProxiFind · app.py
#  Flask routes — home · /search · /autocomplete
# ════════════════════════════════════════════════════

import os
import sys
import time
import math
import logging
import threading
from flask import Flask, render_template, request, jsonify
from main import (
    get_autocomplete_suggestions,
    get_coordinates,
    get_nearby_places_api,
    calculate_distance,
    OverpassAPIError,
)

# ── App setup ──
def resource_path(rel: str) -> str:
    base = getattr(sys, "_MEIPASS", os.path.abspath("."))
    return os.path.join(base, rel)

app = Flask(__name__)
app.template_folder = resource_path("templates")
app.static_folder   = resource_path("static")

logging.basicConfig(level=logging.INFO)
log = logging.getLogger(__name__)

# ── Thread-safe in-process TTL cache for autocomplete ──
_ac_lock        = threading.Lock()
_ac_cache: dict = {}
_AC_TTL         = 120   # seconds
_AC_MAX         = 500   # max entries before eviction

VALID_CATEGORIES = {
    "All", "restaurant", "hospital", "atm", "gym",
    "pharmacy", "school", "cafe", "bank"
}


def _ac_get(key: str):
    with _ac_lock:
        entry = _ac_cache.get(key)
        if entry and (time.time() - entry[0]) < _AC_TTL:
            return entry[1]
    return None


def _ac_set(key: str, value):
    with _ac_lock:
        if len(_ac_cache) >= _AC_MAX:
            oldest = sorted(_ac_cache, key=lambda k: _ac_cache[k][0])
            for k in oldest[: _AC_MAX // 5]:
                _ac_cache.pop(k, None)
        _ac_cache[key] = (time.time(), value)


# ════════════════════════════════════════
#  ROUTES
# ════════════════════════════════════════

@app.route("/")
def home():
    return render_template("index.html")


# ── GET /autocomplete?q=<query> ──
@app.route("/autocomplete")
def autocomplete():
    """
    Returns structured suggestion objects:
      { suggestions: [{name, display, lat, lon, type}, …] }
    Minimum 2 chars required to trigger a lookup.
    """
    query = request.args.get("q", "").strip()

    if len(query) < 2:
        return jsonify({"suggestions": []})

    cache_key = query.lower()
    cached    = _ac_get(cache_key)
    if cached is not None:
        return jsonify({"suggestions": cached, "cached": True})

    try:
        suggestions = get_autocomplete_suggestions(query, limit=7)
        _ac_set(cache_key, suggestions)
        return jsonify({"suggestions": suggestions})
    except Exception:
        log.exception("Error in /autocomplete for query '%s'", query)
        return jsonify({"suggestions": []}), 500


# ── POST /search ──
@app.route("/search", methods=["POST"])
def search():
    """
    Accepts two mutually-exclusive payloads:
      A) { lat, lon, radius, category }          ← GPS / suggestion-selected
      B) { place, radius, category }             ← typed text search
    Returns: { lat, lon, results[], count, status }
    """
    try:
        data = request.get_json(force=True, silent=True)
        if not data or not isinstance(data, dict):
            return jsonify({"error": "Invalid request body."}), 400

        # ── Radius ──
        try:
            r_val = float(data.get("radius", 2))
            if math.isnan(r_val) or math.isinf(r_val):
                return jsonify({"error": "Invalid radius value."}), 400
            radius_km = max(0.5, min(20.0, r_val))
        except (ValueError, TypeError):
            return jsonify({"error": "Invalid radius value."}), 400

        raw_cat  = str(data.get("category", "All")).strip()
        category = raw_cat if raw_cat in VALID_CATEGORIES else "All"
        lat = lon = None

        # ── Path A: explicit coordinates (GPS or suggestion) ──
        raw_lat = data.get("lat")
        raw_lon = data.get("lon")

        if raw_lat is not None and raw_lon is not None:
            try:
                lat, lon = float(raw_lat), float(raw_lon)
                if math.isnan(lat) or math.isnan(lon) or math.isinf(lat) or math.isinf(lon):
                    return jsonify({"error": "Invalid coordinates."}), 400
                if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
                    return jsonify({"error": "Coordinates out of bounds (-90..90, -180..180)."}), 400
            except (ValueError, TypeError):
                return jsonify({"error": "Invalid coordinates."}), 400

        # ── Path B: place name ──
        elif data.get("place"):
            place_str = str(data["place"]).strip()
            if not place_str:
                return jsonify({"error": "Provide a place name or coordinates."}), 400
            lat, lon = get_coordinates(place_str[:200])
            if lat is None or lon is None:
                return jsonify({
                    "error": "Location not found. Try a more specific name or use GPS."
                }), 404
        else:
            return jsonify({
                "error": "Provide a place name or coordinates."
            }), 400

        # ── Fetch & filter nearby places ──
        radius_m = int(radius_km * 1000)
        try:
            raw = get_nearby_places_api(lat, lon, radius_m, category)
        except OverpassAPIError as exc:
            log.warning("Overpass failure: %s", exc)
            return jsonify({
                "error": str(exc),
                "status": "upstream_error",
                "lat": lat,
                "lon": lon,
            }), 503

        results = []
        for place in raw:
            if not (place.get("lat") and place.get("lon")):
                continue
            dist = calculate_distance(lat, lon, place["lat"], place["lon"])
            if dist <= radius_km:
                place["distance"] = dist
                results.append(place)

        results.sort(key=lambda x: x["distance"])

        log.info(
            "Search: place='%s' lat=%s lon=%s | cat=%s | r=%.1fkm → %d results",
            data.get("place", "—"), lat, lon, category, radius_km, len(results),
        )

        return jsonify({
            "lat":     lat,
            "lon":     lon,
            "results": results[:25],
            "count":   len(results),
            "status":  "success",
        })

    except Exception:
        log.exception("Unhandled error in /search")
        return jsonify({"error": "An unexpected error occurred."}), 500


# ── Dev server ──
if __name__ == "__main__":
    app.run(debug=True, port=5000, host="0.0.0.0")
