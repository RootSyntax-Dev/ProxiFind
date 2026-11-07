import unittest
from unittest.mock import patch, MagicMock
import requests
import json
import app
import main


class TestPhase2Backend(unittest.TestCase):
    def setUp(self):
        self.client = app.app.test_client()

    def test_overpass_query_building(self):
        """Verify queries include nodes, ways, relations and proper tags."""
        # Test Gym
        q_gym = main._build_overpass_query(28.6139, 77.2090, 2000, "gym")
        self.assertIn("fitness_centre", q_gym)
        self.assertIn("sports_centre", q_gym)
        self.assertIn("amenity\"=\"gym", q_gym)
        self.assertIn("relation(around", q_gym)
        self.assertIn("out center;", q_gym)

        # Test Hospital / Clinic
        q_hosp = main._build_overpass_query(28.6139, 77.2090, 2000, "hospital")
        self.assertIn("hospital", q_hosp)
        self.assertIn("clinic", q_hosp)
        self.assertIn("doctors", q_hosp)
        self.assertIn("relation(around", q_hosp)

        # Test Restaurant
        q_rest = main._build_overpass_query(28.6139, 77.2090, 2000, "restaurant")
        self.assertIn("restaurant", q_rest)
        self.assertIn("fast_food", q_rest)

        # Test ATM
        q_atm = main._build_overpass_query(28.6139, 77.2090, 2000, "atm")
        self.assertIn("amenity\"=\"atm", q_atm)
        self.assertIn("atm\"=\"yes", q_atm)

        # Test All
        q_all = main._build_overpass_query(28.6139, 77.2090, 2000, "All")
        self.assertIn("restaurant", q_all)
        self.assertIn("hospital", q_all)
        self.assertIn("fitness_centre", q_all)

    def test_normalize_place_type(self):
        """Verify OSM tag combinations are mapped to frontend category keys."""
        self.assertEqual(main._normalize_place_type({"leisure": "fitness_centre"}), "gym")
        self.assertEqual(main._normalize_place_type({"leisure": "sports_centre"}), "gym")
        self.assertEqual(main._normalize_place_type({"amenity": "gym"}), "gym")
        self.assertEqual(main._normalize_place_type({"amenity": "clinic"}), "hospital")
        self.assertEqual(main._normalize_place_type({"amenity": "doctors"}), "hospital")
        self.assertEqual(main._normalize_place_type({"amenity": "fast_food"}), "restaurant")
        self.assertEqual(main._normalize_place_type({"amenity": "bank"}), "bank")
        self.assertEqual(main._normalize_place_type({"amenity": "atm"}), "atm")
        self.assertEqual(main._normalize_place_type({"atm": "yes"}), "atm")
        self.assertEqual(main._normalize_place_type({"amenity": "pharmacy"}), "pharmacy")
        self.assertEqual(main._normalize_place_type({"healthcare": "pharmacy"}), "pharmacy")
        self.assertEqual(main._normalize_place_type({"amenity": "college"}), "school")
        self.assertEqual(main._normalize_place_type({"amenity": "cafe"}), "cafe")

    def test_haversine_distance(self):
        """Verify Haversine distance accuracy."""
        # Connaught Place (28.6315, 77.2167) to India Gate (28.6129, 77.2295) is approx 2.3 - 2.5 km
        d = main.calculate_distance(28.6315, 77.2167, 28.6129, 77.2295)
        self.assertAlmostEqual(d, 2.41, delta=0.2)

    @patch("main.requests.post")
    def test_overpass_failover_success(self, mock_post):
        """Verify fallback from first failing mirror to second mirror."""
        # First call fails with 429 Rate Limit
        resp_fail = MagicMock()
        resp_fail.status_code = 429

        # Second call succeeds
        resp_success = MagicMock()
        resp_success.status_code = 200
        resp_success.json.return_value = {
            "elements": [
                {
                    "type": "node",
                    "id": 12345,
                    "lat": 28.632,
                    "lon": 77.217,
                    "tags": {"name": "Test Gym Fitness", "leisure": "fitness_centre"},
                }
            ]
        }

        mock_post.side_effect = [resp_fail, resp_success]

        places = main.get_nearby_places_api(28.6315, 77.2167, 1000, "gym")
        self.assertEqual(len(places), 1)
        self.assertEqual(places[0]["name"], "Test Gym Fitness")
        self.assertEqual(places[0]["type"], "gym")
        self.assertEqual(mock_post.call_count, 2)

    @patch("main.requests.post")
    def test_overpass_all_mirrors_fail(self, mock_post):
        """Verify OverpassAPIError is raised when all mirrors fail."""
        mock_post.side_effect = requests.exceptions.Timeout("Timeout")

        with self.assertRaises(main.OverpassAPIError):
            main.get_nearby_places_api(28.6315, 77.2167, 1000, "gym")

    @patch("app.get_nearby_places_api")
    def test_search_route_handles_overpass_error(self, mock_get_places):
        """Verify /search returns 503 upstream_error when Overpass fails."""
        mock_get_places.side_effect = main.OverpassAPIError("Location service busy")

        resp = self.client.post(
            "/search",
            data=json.dumps({"lat": 28.6315, "lon": 77.2167, "radius": 2, "category": "All"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 503)
        data = resp.get_json()
        self.assertEqual(data["status"], "upstream_error")
        self.assertIn("error", data)

    @patch("app.get_nearby_places_api")
    def test_search_route_success_empty_and_sorted(self, mock_get_places):
        """Verify /search returns 200 with sorted distances on success."""
        mock_get_places.return_value = [
            {"id": "node_1", "name": "Far Place", "lat": 28.64, "lon": 77.22, "type": "restaurant"},
            {"id": "node_2", "name": "Near Place", "lat": 28.632, "lon": 77.217, "type": "cafe"},
        ]

        resp = self.client.post(
            "/search",
            data=json.dumps({"lat": 28.6315, "lon": 77.2167, "radius": 5, "category": "All"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.get_json()
        self.assertEqual(data["status"], "success")
        self.assertEqual(len(data["results"]), 2)
        # Near place must be first
        self.assertEqual(data["results"][0]["name"], "Near Place")
        self.assertLess(data["results"][0]["distance"], data["results"][1]["distance"])

    def test_search_route_validation(self):
        """Verify invalid payload validation."""
        # Empty body
        resp = self.client.post("/search", data="", content_type="application/json")
        self.assertEqual(resp.status_code, 400)

        # Invalid radius
        resp = self.client.post(
            "/search",
            data=json.dumps({"lat": 28.6, "lon": 77.2, "radius": "invalid"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)

        # Invalid coordinates
        resp = self.client.post(
            "/search",
            data=json.dumps({"lat": "bad", "lon": "coord"}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 400)


if __name__ == "__main__":
    unittest.main()
