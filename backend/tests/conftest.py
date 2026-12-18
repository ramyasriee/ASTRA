"""Keep the existing suite deterministic; OSRM has dedicated mocked tests."""

import pytest

from app.services.routing import OsrmRouter


@pytest.fixture(autouse=True)
def disable_external_road_routing(request, monkeypatch):
    if request.node.fspath.basename == "test_routing.py" or request.node.name in {
        "test_phone_connection_uses_valhalla_roads_when_osrm_is_unreachable",
        "test_slow_road_providers_use_direct_fallback_within_request_budget",
    }:
        return
    original_init = OsrmRouter.__init__

    def offline_init(self, settings, transport=None):
        original_init(self, settings, transport)
        settings.routing_provider = "straight"

    monkeypatch.setattr(OsrmRouter, "__init__", offline_init)
