"""Put src/market on the import path, as the market scripts import their siblings by name."""

import sys
from pathlib import Path

MARKET_SOURCES = Path(__file__).resolve().parents[2] / "src" / "market"

sys.path.insert(0, str(MARKET_SOURCES))
