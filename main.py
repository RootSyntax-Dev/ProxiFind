# ════════════════════════════════════════════════════
#  ProxiFind · main.py
#  Geocoding, autocomplete, place fetching, distance
# ════════════════════════════════════════════════════

import math
import logging
import requests
from functools import lru_cache
from geopy.geocoders import Nominatim

log = logging.getLogger(__name__)

# ── API endpoints & Configuration ──
USER_AGENT    = "ProxiFind/4.0 (https://github.com/RootSyntax-Dev/ProxiFind)"
PHOTON_URL    = "https://photon.komoot.io/api/"

# Multi-mirror Overpass servers with failover
OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.openstreetmap.fr/api/interpreter",
]

TIMEOUT_FAST        = 6   # seconds for geocoding / autocomplete
TIMEOUT_PER_SERVER  = 12  # seconds per Overpass mirror attempt


class OverpassAPIError(Exception):
    """Raised when all Overpass API mirrors fail or timeout."""
    pass


# ── OSM value → readable label ──
OSM_LABELS = {
    "city": "City", "town": "Town", "village": "Village",
    "suburb": "Suburb", "neighbourhood": "Neighbourhood",
    "state": "State",   "county": "District",
    "road":  "Road",    "street": "Street",
    "restaurant": "Restaurant", "hospital": "Hospital",
    "clinic": "Clinic", "doctors": "Clinic",
    "cafe": "Café",    "bank": "Bank",
    "pharmacy": "Pharmacy",     "school": "School",
    "college": "College",       "university": "University",
    "atm": "ATM",      "gym": "Gym",
    "fitness_centre": "Fitness Centre", "sports_centre": "Sports Complex",
}


# ════════════════════════════════════════
#  AUTOCOMPLETE
# ════════════════════════════════════════

def get_autocomplete_suggestions(query: str, limit: int = 7) -> list:
    """
    Return up to `limit` location suggestions.
    Uses Photon as primary, Nominatim as fallback.
    No country bias — works globally.
    """
    query = query.strip()
    if not query:
        return []

    results = _photon_suggest(query, limit)

    # Top-up from Nominatim if Photon returned very few
    if len(results) < 3:
        fallback = _nominatim_suggest(query, limit)
        seen = {(_r3(r["lat"]), _r3(r["lon"])) for r in results}
        for r in fallback:
            key = (_r3(r["lat"]), _r3(r["lon"]))
            if key not in seen:
                results.append(r)
                seen.add(key)

    return results[:limit]


def _photon_suggest(query: str, limit: int) -> list:
    """Photon (Komoot) — fast, OSM-backed."""
    try:
        resp = requests.get(
            PHOTON_URL,
            params={"q": query, "limit": limit, "lang": "en"},
            timeout=TIMEOUT_FAST,
            headers={"User-Agent": USER_AGENT},
        )
        resp.raise_for_status()
        features = resp.json().get("features", [])

        suggestions = []
        for f in features:
            props  = f.get("properties", {})
            coords = f["geometry"]["coordinates"]

            name    = (props.get("name") or props.get("city") or
                       props.get("town") or props.get("state") or "Unknown")
            city    = props.get("city", "")
            state   = props.get("state", "")
            country = props.get("country", "")

            # Build display string: "Name, City, Country"
            parts   = [p for p in [city, state, country] if p and p != name]
            display = f"{name}, {', '.join(parts[:2])}" if parts else name

            osm_val    = props.get("osm_value", "") or props.get("type", "")
            type_label = OSM_LABELS.get(osm_val, "Place")

            suggestions.append({
                "name":    name,
                "display": display,
                "lat":     float(coords[1]),
                "lon":     float(coords[0]),
                "type":    type_label,
            })

        return suggestions

    except Exception as exc:
        log.warning("Photon autocomplete error: %s", exc)
        return []


def _nominatim_suggest(query: str, limit: int) -> list:
    """Nominatim — broader coverage fallback."""
    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={
                "q":               query,
                "format":          "jsonv2",
                "limit":           limit,
                "addressdetails":  1,
                "accept-language": "en",
            },
            timeout=TIMEOUT_FAST,
            headers={"User-Agent": USER_AGENT},
        )
        resp.raise_for_status()

        suggestions = []
        for item in resp.json():
            addr  = item.get("address", {})
            name  = (item.get("name") or addr.get("city") or
                     addr.get("town") or addr.get("village") or
                     item.get("display_name", "").split(",")[0])
            state   = addr.get("state", "")
            country = addr.get("country", "")
            parts   = [p for p in [state, country] if p]
            display = f"{name}, {', '.join(parts[:2])}" if parts else name
            osm_val = item.get("type", "place")

            suggestions.append({
                "name":    name,
                "display": display,
                "lat":     float(item["lat"]),
                "lon":     float(item["lon"]),
                "type":    OSM_LABELS.get(osm_val, "Place"),
            })

        return suggestions

    except Exception as exc:
        log.warning("Nominatim autocomplete error: %s", exc)
        return []


# ════════════════════════════════════════
#  SINGLE GEOCODE  (for /search via text)
# ════════════════════════════════════════

@lru_cache(maxsize=512)
def get_coordinates(place_name: str):
    """
    Resolve a place name → (lat, lon).
    Primary: Photon. Fallback: geopy Nominatim.
    NO country bias so any global city works.
    """
    query = place_name.strip()

    # Primary — Photon
    try:
        res = requests.get(
            PHOTON_URL,
            params={"q": query, "limit": 1, "lang": "en"},
            timeout=TIMEOUT_FAST,
            headers={"User-Agent": USER_AGENT},
        ).json()
        features = res.get("features", [])
        if features:
            coords = features[0]["geometry"]["coordinates"]
            log.info("Photon resolved '%s' → %s, %s", query, coords[1], coords[0])
            return float(coords[1]), float(coords[0])
    except Exception:
        log.warning("Photon single-geocode failed for '%s'", place_name)

    # Fallback — geopy Nominatim
    try:
        geo      = Nominatim(user_agent=USER_AGENT)
        location = geo.geocode(query, timeout=10)
        if location:
            log.info("Nominatim resolved '%s' → %s, %s", query,
                     location.latitude, location.longitude)
            return float(location.latitude), float(location.longitude)
    except Exception:
        log.warning("Nominatim single-geocode failed for '%s'", place_name)

    return None, None


# ════════════════════════════════════════
#  PLACE FETCHING  (Overpass API with Failover)
# ════════════════════════════════════════

def _normalize_place_type(tags: dict) -> str:
    """Map OSM tags to frontend category keys."""
    amenity = tags.get("amenity", "")
    leisure = tags.get("leisure", "")

    if amenity in ("restaurant", "fast_food", "food_court"):
        return "restaurant"
    if amenity == "cafe":
        return "cafe"
    if amenity in ("hospital", "clinic", "doctors", "health_post"):
        return "hospital"
    if amenity == "atm" or tags.get("atm") == "yes":
        return "atm"
    if amenity == "bank":
        return "bank"
    if amenity == "pharmacy" or tags.get("healthcare") == "pharmacy":
        return "pharmacy"
    if amenity in ("school", "college", "university", "kindergarten"):
        return "school"
    if leisure in ("fitness_centre", "sports_centre", "fitness_station") or amenity == "gym":
        return "gym"

    return amenity or leisure or "point"


def _build_overpass_query(lat: float, lon: float, radius: int, category: str, timeout: int = 12) -> str:
    """Build optimized Overpass QL query covering nodes, ways, and relations."""
    cat = (category or "All").lower().strip()

    if cat == "restaurant":
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"~"restaurant|fast_food|food_court"];
          way(around:{radius},{lat},{lon})["amenity"~"restaurant|fast_food|food_court"];
          relation(around:{radius},{lat},{lon})["amenity"~"restaurant|fast_food|food_court"];
        """
    elif cat == "hospital":
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"~"hospital|clinic|doctors|health_post"];
          way(around:{radius},{lat},{lon})["amenity"~"hospital|clinic|doctors|health_post"];
          relation(around:{radius},{lat},{lon})["amenity"~"hospital|clinic|doctors|health_post"];
        """
    elif cat == "atm":
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"="atm"];
          way(around:{radius},{lat},{lon})["amenity"="atm"];
          node(around:{radius},{lat},{lon})["atm"="yes"];
          way(around:{radius},{lat},{lon})["atm"="yes"];
        """
    elif cat == "bank":
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"="bank"];
          way(around:{radius},{lat},{lon})["amenity"="bank"];
          relation(around:{radius},{lat},{lon})["amenity"="bank"];
        """
    elif cat == "pharmacy":
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"="pharmacy"];
          way(around:{radius},{lat},{lon})["amenity"="pharmacy"];
          node(around:{radius},{lat},{lon})["healthcare"="pharmacy"];
          way(around:{radius},{lat},{lon})["healthcare"="pharmacy"];
        """
    elif cat == "school":
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"~"school|college|university|kindergarten"];
          way(around:{radius},{lat},{lon})["amenity"~"school|college|university|kindergarten"];
          relation(around:{radius},{lat},{lon})["amenity"~"school|college|university|kindergarten"];
        """
    elif cat == "gym":
        selectors = f"""
          node(around:{radius},{lat},{lon})["leisure"~"fitness_centre|sports_centre|fitness_station"];
          way(around:{radius},{lat},{lon})["leisure"~"fitness_centre|sports_centre|fitness_station"];
          relation(around:{radius},{lat},{lon})["leisure"~"fitness_centre|sports_centre|fitness_station"];
          node(around:{radius},{lat},{lon})["amenity"="gym"];
          way(around:{radius},{lat},{lon})["amenity"="gym"];
        """
    elif cat == "cafe":
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"="cafe"];
          way(around:{radius},{lat},{lon})["amenity"="cafe"];
          relation(around:{radius},{lat},{lon})["amenity"="cafe"];
        """
    else:  # "All" or unrecognized category
        selectors = f"""
          node(around:{radius},{lat},{lon})["amenity"~"restaurant|cafe|fast_food|food_court|hospital|clinic|doctors|health_post|atm|bank|pharmacy|school|college|university"];
          way(around:{radius},{lat},{lon})["amenity"~"restaurant|cafe|fast_food|food_court|hospital|clinic|doctors|health_post|atm|bank|pharmacy|school|college|university"];
          relation(around:{radius},{lat},{lon})["amenity"~"restaurant|cafe|fast_food|food_court|hospital|clinic|doctors|health_post|atm|bank|pharmacy|school|college|university"];
          node(around:{radius},{lat},{lon})["leisure"~"fitness_centre|sports_centre|fitness_station"];
          way(around:{radius},{lat},{lon})["leisure"~"fitness_centre|sports_centre|fitness_station"];
          relation(around:{radius},{lat},{lon})["leisure"~"fitness_centre|sports_centre|fitness_station"];
          node(around:{radius},{lat},{lon})["atm"="yes"];
          way(around:{radius},{lat},{lon})["atm"="yes"];
          node(around:{radius},{lat},{lon})["healthcare"="pharmacy"];
          way(around:{radius},{lat},{lon})["healthcare"="pharmacy"];
        """

    return f"""[out:json][timeout:{timeout}];
(
{selectors}
);
out center;
"""


def get_nearby_places_api(lat: float, lon: float, radius: int,
                          category: str = "All") -> list:
    """
    Fetch nearby amenities via Overpass API with multi-mirror fallback.
    Returns list of places or raises OverpassAPIError if all mirrors fail.
    """
    query = _build_overpass_query(lat, lon, radius, category, timeout=TIMEOUT_PER_SERVER)
    headers = {"User-Agent": USER_AGENT}

    last_error = None

    for endpoint in OVERPASS_ENDPOINTS:
        try:
            log.info("Querying Overpass mirror '%s' (r=%dm, cat=%s)", endpoint, radius, category)
            resp = requests.post(
                endpoint,
                data={"data": query},
                timeout=TIMEOUT_PER_SERVER + 3,
                headers=headers,
            )

            if resp.status_code == 200:
                data = resp.json()
                places = []
                seen_ids = set()

                for el in data.get("elements", []):
                    el_id = f"{el.get('type')}_{el.get('id')}"
                    if el_id in seen_ids:
                        continue
                    seen_ids.add(el_id)

                    tags  = el.get("tags", {})
                    name  = tags.get("name", "").strip() or "Unnamed Facility"
                    p_lat = el["lat"] if "lat" in el else el.get("center", {}).get("lat")
                    p_lon = el["lon"] if "lon" in el else el.get("center", {}).get("lon")

                    if p_lat is None or p_lon is None:
                        continue

                    places.append({
                        "id":   el_id,
                        "name": name,
                        "lat":  float(p_lat),
                        "lon":  float(p_lon),
                        "type": _normalize_place_type(tags),
                    })

                log.info("Overpass mirror '%s' succeeded: %d places returned", endpoint, len(places))
                return places

            elif resp.status_code == 429:
                log.warning("Overpass mirror '%s' rate limited (HTTP 429), trying next...", endpoint)
                last_error = f"Rate limited on {endpoint}"
            else:
                log.warning("Overpass mirror '%s' returned HTTP %s, trying next...", endpoint, resp.status_code)
                last_error = f"HTTP {resp.status_code} on {endpoint}"

        except requests.exceptions.Timeout:
            log.warning("Overpass mirror '%s' timed out after %ds, trying next...", endpoint, TIMEOUT_PER_SERVER)
            last_error = f"Timeout on {endpoint}"
        except requests.exceptions.RequestException as exc:
            log.warning("Overpass mirror '%s' network error: %s, trying next...", endpoint, exc)
            last_error = str(exc)
        except Exception as exc:
            log.warning("Unexpected error querying Overpass mirror '%s': %s", endpoint, exc)
            last_error = str(exc)

    log.error("All Overpass mirrors failed. Last error: %s", last_error)
    raise OverpassAPIError("Location service is currently experiencing high load. Please try again shortly.")


# ════════════════════════════════════════
#  DISTANCE
# ════════════════════════════════════════

def calculate_distance(lat1: float, lon1: float,
                       lat2: float, lon2: float) -> float:
    """Haversine distance in km, rounded to 2dp."""
    R    = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlam = math.radians(lon2 - lon1)
    a    = (math.sin(dphi / 2) ** 2
            + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2) ** 2)
    a    = min(1.0, max(0.0, a))
    return round(R * 2 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a)), 2)


def _r3(v: float) -> float:
    return round(v, 3)
