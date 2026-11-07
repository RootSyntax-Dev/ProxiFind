import sys
import os

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
import app

if __name__ == "__main__":
    app.app.run(port=5055, host="127.0.0.1", debug=False)
