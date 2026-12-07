# ProxiFind — Real-Time Proximity Service Finder

ProxiFind is a full-stack proximity search and live turn-by-turn navigation web application built with Flask, Leaflet.js, OpenStreetMap, OSRM Routing, HTML5, CSS3, and Vanilla JavaScript. It enables users to locate essential services near their current GPS position or any searched city, filter results across 14+ categories, and follow live in-app driving directions without requiring third-party map API keys.

> **Live Demo:** [https://proxifind.onrender.com](https://proxifind.onrender.com)

---

## Key Features

- **Multi-Mirror OpenStreetMap Resilience & Caching**
  - Queries a 3-mirror Overpass API fallback list (`overpass-api.de`, `overpass.kumi.systems`, `maps.mail.ru`) using compact `nwr` queries over a persistent `requests.Session()` with HTTP connection pooling and gzip compression.
  - Automatically falls back to bounded OpenStreetMap Nominatim search when Overpass mirrors fail or time out.
  - Caches responses in a thread-safe 5-minute server-side TTL dictionary and a 5-minute client-side `Map` cache, with results sorted ascending by Haversine distance (km).

- **Live GPS Detection & Locally Biased Search**
  - Detects user coordinates via `navigator.geolocation` and displays a pulsing radar marker alongside a configurable `1km`, `3km`, `5km`, or `10km` search radius overlay.
  - Powers manual city and neighborhood autocomplete using OpenStreetMap Nominatim weighted by the active map `viewbox` (`bounded=0`, `accept-language=en`) to prioritize local matches.

- **14+ Scrollable Service Categories & Instant Filtering**
  - Defaults to an **All** mixed-services view followed by 14 horizontal-scrollable categories (`Hospital`, `Pharmacy`, `Bank / ATM`, `Fuel`, `Cafe & Dining`, `Police`, `Supermarket`, `Metro / Bus Stop`, `Gym & Fitness`, `Hotel / Stay`, `EV Charging`, `Park`, `School / College`, and `Parking`).
  - Supports mouse-wheel horizontal scrolling, click-and-drag scrolling, edge arrow buttons, and a `150ms`-debounced keyword filter inside the results drawer.

- **Light & Dark Mode Toggle (Keyless Map Tiles)**
  - Uses keyless `tile.openstreetmap.org` map tiles paired with a CSS `.leaflet-tile-pane` filter (`invert(100%) hue-rotate(180deg) brightness(92%) contrast(92%)`) in Dark Mode.
  - Persists the user's preference in `localStorage` via an icon-only Sun/Moon toggle button.

- **In-App Live GPS Navigation & Google Maps Integration**
  - Provides dual **Guide Route** and **Google Maps** action buttons on every result card and delegated marker popup.
  - Renders an OSRM glowing route polyline with Start and Destination markers, remaining distance, ETA, and step-by-step maneuvers, plus real-time `navigator.geolocation.watchPosition` tracking that updates remaining distance, ETA, and the active turn step.

## Tech Stack

- **Backend:** Python, Flask, Gunicorn, Requests, python-dotenv
- **Frontend:** HTML5, CSS3 (Frosted Glassmorphism & Dual Themes), Vanilla JavaScript (ES6+), Leaflet.js
- **Geospatial APIs:** OpenStreetMap Overpass API, OpenStreetMap Nominatim, OpenStreetMap Tile Server, OSRM Routing API

## Project Structure

```text
ProxiFind/
├── app.py
├── requirements.txt
├── .gitignore
├── README.md
├── templates/
│   └── index.html
└── static/
    ├── css/
    │   └── style.css
    └── js/
        └── app.js
```

## Local Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/RootSyntax-Dev/ProxiFind.git
   cd ProxiFind
   ```

2. **Create and activate a virtual environment:**
   - **Windows PowerShell:**
     ```powershell
     python -m venv .venv
     .\.venv\Scripts\Activate.ps1
     ```
   - **macOS / Linux:**
     ```bash
     python3 -m venv .venv
     source .venv/bin/activate
     ```

3. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

4. **Run the application:**
   ```bash
   python app.py
   ```
   Open `http://localhost:5000` in your browser.

## Production Deployment on Render

`app.py` binds to `0.0.0.0` and `int(os.getenv("PORT", 5000))` and exposes the module-level `app` object for WSGI servers.

- **Build Command:** `pip install -r requirements.txt`
- **Start Command:** `gunicorn app:app`
- **Health Check Path:** `/api/health`

## API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Serves `templates/index.html` for the interactive map interface. |
| `GET` | `/api/health` | Returns `{"status": "ok"}` (`200`) for Render health checks. |
| `GET` / `POST` | `/api/nearby` | Accepts `lat`, `lon`, `category`, and `radius` (meters) and returns nearby places sorted by Haversine distance (`km`). |

---

<p align="center">Developed with ❤️ by <strong>RootSyntax-Dev</strong></p>
