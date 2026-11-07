import unittest
import app


class TestPhase3MapIntegration(unittest.TestCase):
    def setUp(self):
        self.client = app.app.test_client()

    def test_template_leaflet_and_routing_assets(self):
        """Verify Leaflet, Leaflet Routing Machine, and CSS links are present in index.html."""
        res = self.client.get("/")
        self.assertEqual(res.status_code, 200)
        html = res.data.decode("utf-8")

        # Leaflet Core
        self.assertIn("leaflet@1.9.4/dist/leaflet.css", html)
        self.assertIn("leaflet@1.9.4/dist/leaflet.js", html)

        # Leaflet Routing Machine
        self.assertIn("leaflet-routing-machine", html)
        self.assertIn("leaflet-routing-machine.css", html)
        self.assertIn("leaflet-routing-machine.min.js", html)

        # Custom stylesheets
        self.assertIn("map-upgrades.css", html)
        self.assertIn("style.css", html)

    def test_script_map_resilience_and_routing_features(self):
        """Verify JavaScript contains resilient tile fallback, resize observer, and routing logic."""
        with open("static/script.js", "r", encoding="utf-8") as f:
            js = f.read()

        # Tile resilience and fallback
        self.assertIn("createTileLayer", js)
        self.assertIn("tile.openstreetmap.org", js)
        self.assertIn("tileerror", js)

        # Resize observer for preventing grey/unloaded tiles
        self.assertIn("ResizeObserver", js)
        self.assertIn("invalidateSize", js)

        # Directions and Routing
        self.assertIn("drawRoute", js)
        self.assertIn("fallbackDirectRoute", js)
        self.assertIn("clearRoute", js)
        self.assertIn("recenterMap", js)
        self.assertIn("calculateHaversine", js)
        self.assertIn("currentOrigin", js)

        # Floating Toolbar buttons
        self.assertIn("tb-clear-route", js)
        self.assertIn("tb-recenter", js)

    def test_map_css_routing_and_popup_upgrades(self):
        """Verify map-upgrades.css contains styles for routing container and action buttons."""
        with open("static/map-upgrades.css", "r", encoding="utf-8") as f:
            css = f.read()

        self.assertIn(".leaflet-routing-container", css)
        self.assertIn(".popup-btn-route", css)
        self.assertIn(".popup-btn-external", css)
        self.assertIn(".card-btn-route", css)
        self.assertIn(".card-right", css)


if __name__ == "__main__":
    unittest.main()

