import unittest
import app


class TestPhase4Frontend(unittest.TestCase):
    def setUp(self):
        self.client = app.app.test_client()

    def test_html_autocomplete_wrap_and_labels(self):
        """Verify .autocomplete-wrap and accessible input label in index.html."""
        res = self.client.get("/")
        self.assertEqual(res.status_code, 200)
        html = res.data.decode("utf-8")

        self.assertIn('class="autocomplete-wrap"', html)
        self.assertIn('label for="place"', html)
        self.assertIn('id="place"', html)
        self.assertIn('id="suggestions"', html)

    def test_script_coords_persistence_and_interactions(self):
        """Verify script.js preserves selectedCoords and handles keyboard & filter interactions."""
        with open("static/script.js", "r", encoding="utf-8") as f:
            js = f.read()

        # Coordinate persistence
        self.assertIn("selectedCoords = { lat: data.lat, lon: data.lon };", js)
        self.assertIn("currentOrigin  = { lat: data.lat, lon: data.lon };", js)

        # Category dropdown auto-refresh
        self.assertIn("category.addEventListener('change'", js)

        # Keyboard & Accessibility: Enter on active item, Escape, Tab
        self.assertIn("suggestion-item--active", js)
        self.assertIn("e.key === 'Tab'", js)
        self.assertIn("e.key === 'Escape'", js)

        # GPS updates coordinates and input display
        self.assertIn("📍 Current Location (GPS)", js)

        # Empty & Error UI retry
        self.assertIn("btn-empty-retry", js)
        self.assertIn("Retry Search", js)

    def test_css_glassmorphism_and_components(self):
        """Verify style.css includes Glassmorphism tokens, backdrop filters, and retry button."""
        with open("static/style.css", "r", encoding="utf-8") as f:
            css = f.read()

        self.assertIn("--surface-glass", css)
        self.assertIn("backdrop-filter: blur", css)
        self.assertIn(".autocomplete-wrap", css)
        self.assertIn(".btn-empty-retry", css)


if __name__ == "__main__":
    unittest.main()

