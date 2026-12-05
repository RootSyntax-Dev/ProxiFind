# ProxiFind

[![Live Demo](https://img.shields.io/badge/Live_Demo-Render-10B981?style=for-the-badge&logo=render&logoColor=white)](https://proxifind.onrender.com)

**Live Application:** [https://proxifind.onrender.com](https://proxifind.onrender.com)

A full-stack, mobile-responsive proximity search and live turn-by-turn navigation web application built with **Flask**, **Leaflet.js**, **OpenStreetMap Overpass API**, **Nominatim**, and **OSRM**.

## Features

- **Frosted Glassmorphism Dual-Theme UI**: Full-viewport (`100vh`) Leaflet map overlaid with a floating top glass control bar, horizontally scrollable category strip (with arrow buttons, wheel/drag scroll, and edge fades), and a compact results drawer on desktop (collapsible bottom drawer on mobile) with an icon-only Sun/Moon theme toggle persisted in `localStorage`.
- **100% Keyless OpenStreetMap Tiles**: Uses standard `tile.openstreetmap.org` tiles with a smooth CSS `.leaflet-tile-pane` filter for Dark Mode (`invert(100%) hue-rotate(180deg)`) and zero API keys required.
- **GPS & Locally Biased City Search**: Auto-detects user coordinates via `navigator.geolocation` (with a pulsing user marker) and biases **OpenStreetMap Nominatim** autocomplete/search toward the active map viewport.
- **14+ Essential Categories & Instant Filtering**: Browse **All** mixed services or filter across **Hospital**, **Pharmacy**, **Bank / ATM**, **Fuel**, **Cafe & Dining**, **Police**, **Supermarket**, **Metro / Bus Stop**, **Gym & Fitness**, **Hotel / Stay**, **EV Charging**, **Park**, **School / College**, and **Parking** across `1km`, `3km`, `5km`, and `10km` radii—plus a debounced keyword filter inside the results drawer.
- **Resilient & Pooled Backend**: `/api/nearby` uses a persistent `requests.Session()` with connection pooling and gzip compression, queries a 3-mirror Overpass `nwr` fallback list (`overpass-api.de`, `overpass.kumi.systems`, `maps.mail.ru`) with automatic bounded **Nominatim** fallback, caches responses for 5 minutes (both server-side and client-side), and sorts results by Haversine distance (`km`).
- **Dual-Action Navigation & Live GPS Tracking**: Every place card and map popup offers **Guide Route** (in-app OSRM turn-by-turn route polyline, start/destination pins, maneuver arrows, and live `navigator.geolocation.watchPosition` tracking with dynamic distance/ETA updates) alongside a direct **Google Maps** link.

## Project Structure

```text
ProxiFind/
├── app.py                  # Flask backend, session pooling, Overpass + Nominatim fallback, 5-min cache
├── requirements.txt        # flask, gunicorn, requests, python-dotenv
├── templates/
│   └── index.html          # Floating HUD glassmorphism UI, unified SVG brand/favicon, Leaflet shell
├── static/
│   ├── css/
│   │   └── style.css       # Dual-theme CSS variables, dark map filter, shimmer skeletons, responsive drawer
│   └── js/
│       └── app.js          # Leaflet map, client cache, Nominatim search, OSRM routing & live GPS tracking
├── .gitignore
└── README.md
```

## API Endpoints

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/` | `GET` | Serves `templates/index.html` |
| `/api/health` | `GET` | Returns `{"status": "ok"}` |
| `/favicon.ico` | `GET` | Serves the inline SVG brand favicon |
| `/api/nearby` | `GET` / `POST` | Accepts `lat`, `lon`, `category`, and `radius` (meters); returns places sorted by Haversine distance (`km`) |

## Local Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/RootSyntax-Dev/ProxiFind.git
   cd ProxiFind
   ```

2. **Create and activate a virtual environment:**
   ```bash
   python -m venv .venv
   # Windows PowerShell:
   .\.venv\Scripts\Activate.ps1
   # macOS / Linux:
   source .venv/bin/activate
   ```

3. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

4. **Run the development server:**
   ```bash
   python app.py
   ```
   Open `http://localhost:5000` in your browser.

## Deployment (Render)

Live at [https://proxifind.onrender.com](https://proxifind.onrender.com). `app.py` binds to `0.0.0.0` and `int(os.getenv("PORT", 5000))` and exposes `app` at module level:

- **Build Command:** `pip install -r requirements.txt`
- **Start Command:** `gunicorn app:app`
