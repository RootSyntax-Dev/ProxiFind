<div align="center">

<a href="https://proxifind.onrender.com">
  <img src="https://proxifind.onrender.com/favicon.ico" width="68" height="68" alt="ProxiFind Logo" />
</a>

# 📍 ProxiFind

**Real-Time Proximity Service Finder with Multi-Mirror OpenStreetMap Resilience, Dual Map Themes & Live Turn-by-Turn Navigation**

[![Live Demo](https://img.shields.io/badge/🚀_Live_Demo-proxifind.onrender.com-10B981?style=for-the-badge)](https://proxifind.onrender.com)

<p>
  <img src="https://img.shields.io/badge/Python-3.11-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.11" />
  <img src="https://img.shields.io/badge/Flask-3.0+-000000?style=flat-square&logo=flask&logoColor=white" alt="Flask" />
  <img src="https://img.shields.io/badge/Leaflet.js-1.9.4-199900?style=flat-square&logo=leaflet&logoColor=white" alt="Leaflet.js" />
  <img src="https://img.shields.io/badge/OpenStreetMap-Overpass_%26_Nominatim-7EBC6F?style=flat-square&logo=openstreetmap&logoColor=white" alt="OpenStreetMap" />
  <img src="https://img.shields.io/badge/OSRM-Turn--by--Turn_Routing-06B6D4?style=flat-square" alt="OSRM Routing" />
  <img src="https://img.shields.io/badge/Hosted_on-Render-46E3B7?style=flat-square&logo=render&logoColor=0F172A" alt="Render" />
</p>

</div>

---

## ✨ Key Capabilities

| Capability | Architecture & Experience |
| :--- | :--- |
| **Zero-Key Map Tiles (Dark & Light Themes)** | Full-viewport (`100vh`) Leaflet map powered by keyless `tile.openstreetmap.org` tiles. Dark Mode applies a smooth CSS `.leaflet-tile-pane` filter (`invert(100%) hue-rotate(180deg)`) with zero tile reloads and `localStorage` persistence. |
| **3-Mirror Overpass API + Nominatim Fallback** | `/api/nearby` queries 3 Overpass mirrors (`overpass-api.de`, `overpass.kumi.systems`, `maps.mail.ru`) using compact `nwr` queries over a pooled, gzip-enabled `requests.Session()`. If mirrors fail or time out, it automatically falls back to bounded OpenStreetMap Nominatim search and caches results for 5 minutes on both server and client. |
| **14+ Scrollable Categories + Instant Keyword Filter** | Browse **All** mixed services or filter across **Hospital**, **Pharmacy**, **Bank / ATM**, **Fuel**, **Cafe & Dining**, **Police**, **Supermarket**, **Metro / Bus Stop**, **Gym & Fitness**, **Hotel / Stay**, **EV Charging**, **Park**, **School / College**, and **Parking** (`1km`–`10km`) with mouse-wheel/drag/arrow scrolling and a `150ms`-debounced drawer keyword filter. |
| **In-App Live GPS Tracking + OSRM Turn-by-Turn Routing** | Dual **Guide Route** and **Google Maps** buttons on every card and marker popup. **Guide Route** draws a glowing polyline with Start/Destination pins, maneuver arrows (`↑`, `↰`, `↱`, `🏁`), and **Start Live Tracking** (`navigator.geolocation.watchPosition`) to update live position, remaining distance, ETA, and active turn step in real time. |

---

## 🏗️ System Architecture

```text
+-------------------------------------------------------------------------+
|                       Browser / Leaflet HUD UI                          |
|  • Floating Top Glass Bar + Horizontal Category Strip                   |
|  • Compact Left Results Drawer (Bottom Drawer on Mobile)                |
|  • Client 5-Min Map Cache + Delegated Popup Actions                     |
+-----------------------+-----------------------------------+-------------+
                        |                                   |
                        | GET /api/nearby                   | Direct HTTPS
                        v                                   v
+-----------------------------------------------+   +---------------------+
|        Flask API (app.py + Gunicorn)          |   |   OSRM Routing      |
|  • Persistent requests.Session (Pool + Gzip)  |   |   Engine            |
|  • 5-Min Thread-Safe In-Memory TTL Cache      |   |  (GeoJSON + Steps)  |
|  • Haversine Distance Sorting (km)            |   +---------------------+
+-----------------------+-----------------------+
                        |
                        | [out:json][timeout:10]; nwr(...)
                        v
+-------------------------------------------------------------------------+
|                   3 Overpass API Mirrors (12s Timeout)                  |
|   1. overpass-api.de  -->  2. overpass.kumi.systems  -->  3. maps.mail.ru
+-----------------------+-------------------------------------------------+
                        |
                        | Automatic Fallback (if mirrors fail/timeout)
                        v
+-------------------------------------------------------------------------+
|             OpenStreetMap Nominatim (Bounded Search Fallback)           |
|   • Viewbox-bounded local POI lookup + City/Neighborhood Autocomplete   |
+-------------------------------------------------------------------------+
```

---

## 📡 API Reference

| Endpoint | Method | Query / Body Parameters | Response |
| :--- | :--- | :--- | :--- |
| `/` | `GET` | — | Serves `templates/index.html` |
| `/api/health` | `GET` | — | `{"status": "ok"}` (`200`) |
| `/api/nearby` | `GET` / `POST` | `lat`, `lon`, `category`, `radius` (meters, `100`–`50000`) | JSON payload with `count`, `cached`, `mirror`, and `results[]` sorted by `distance_km` |
| `/favicon.ico` | `GET` | — | Inline SVG brand badge (`image/svg+xml`) |

---

## 📂 Project Structure

```text
ProxiFind/
├── app.py                  # Flask server, Overpass 3-mirror + Nominatim fallback, TTL cache
├── requirements.txt        # flask, gunicorn, requests, python-dotenv
├── templates/
│   └── index.html          # Floating glass HUD, 15 category pills, live navigation guide
├── static/
│   ├── css/
│   │   └── style.css       # Dual-theme variables, dark map filter, shimmer skeletons, drawer
│   └── js/
│       └── app.js          # Leaflet map, client cache, Nominatim bias, OSRM live tracking
├── .gitignore
└── README.md
```

---

## 🚀 Quick Start

### Local Development

```bash
# 1. Clone the repository
git clone https://github.com/RootSyntax-Dev/ProxiFind.git
cd ProxiFind

# 2. Create and activate a virtual environment
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

# 3. Install dependencies
pip install -r requirements.txt

# 4. Start the Flask development server
python app.py
```

Open `http://localhost:5000` in your browser.

### Render Deployment

`app.py` binds to `0.0.0.0` and `int(os.getenv("PORT", 5000))` and exposes `app` at module level:

```bash
# Build Command
pip install -r requirements.txt

# Start Command
gunicorn app:app
```

Live deployment: **[https://proxifind.onrender.com](https://proxifind.onrender.com)**
