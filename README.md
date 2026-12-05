# ProxiFind

A full-stack, mobile-responsive proximity search and turn-by-turn routing web application built with **Flask**, **Leaflet.js**, **OpenStreetMap Overpass API**, **Nominatim**, and **OSRM**.

## Features

- **Frosted Glassmorphism Dual-Theme UI**: Full-viewport (`100vh`) Leaflet map overlaid with a floating glass sidebar on desktop and a collapsible bottom drawer on mobile, featuring an icon-only Sun/Moon toggle persisted in `localStorage`.
- **Dynamic Map Tiles**: Automatically switches between **CartoDB Dark Matter** in Dark Mode and **CartoDB Voyager** in Light Mode.
- **GPS & Manual City Search**: Auto-detects user coordinates via `navigator.geolocation` (with a pulsing user marker) and supports manual city/area search + autocomplete via **OpenStreetMap Nominatim**.
- **Resilient Overpass Backend**: `/api/nearby` queries a 3-mirror OpenStreetMap Overpass API fallback list (`overpass-api.de`, `overpass.kumi.systems`, `maps.mail.ru`) with an 8-second per-mirror timeout and a thread-safe 5-minute in-memory cache, sorted ascending by Haversine distance (`km`).
- **7 Essential Categories & Radius Filters**: Filter `hospital`, `pharmacy`, `bank/atm`, `fuel`, `cafe/restaurant`, `police`, and `supermarket` across `1km`, `3km`, `5km`, and `10km` radii.
- **Turn-by-Turn OSRM Routing**: Clicking **Get Directions** on any result card or map marker popup draws a glowing route polyline via OSRM and displays distance, ETA, step-by-step instructions, a **Clear Route** control, and an **Open in Google Maps** fallback link.

## Project Structure

```text
ProxiFind/
├── app.py                  # Flask backend, Overpass 3-mirror fallback, 5-min cache, Haversine sorting
├── requirements.txt        # flask, gunicorn, requests, python-dotenv
├── templates/
│   └── index.html          # Full-viewport glassmorphism UI & Leaflet shell
├── static/
│   ├── css/
│   │   └── style.css       # Dual-theme CSS variables, shimmer skeletons, responsive drawer
│   └── js/
│       └── app.js          # Leaflet map, tile switching, Nominatim search, OSRM routing
├── .gitignore
└── README.md
```

## API Endpoints

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/` | `GET` | Serves `templates/index.html` |
| `/api/health` | `GET` | Returns `{"status": "ok"}` |
| `/favicon.ico` | `GET` | Serves the inline SVG radar-pin favicon |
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

`app.py` binds to `0.0.0.0` and `int(os.getenv("PORT", 5000))` and exposes `app` at module level:

- **Build Command:** `pip install -r requirements.txt`
- **Start Command:** `gunicorn app:app`
