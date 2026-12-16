from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
from unittest.mock import Mock

from fastapi.testclient import TestClient


def test_only_scheduled_requests_can_trigger_hosted_sweep(monkeypatch):
    path = Path(__file__).resolve().parents[2] / "api" / "index.py"
    spec = spec_from_file_location("hosted", path)
    hosted = module_from_spec(spec)
    spec.loader.exec_module(hosted)
    sweep = Mock()
    monkeypatch.setattr(hosted, "sweep_receipts", sweep)
    client = TestClient(hosted.app)
    url = "/api/cron/reminders"
    monkeypatch.delenv("CRON_SECRET", raising=False)
    assert client.get(url).status_code == 401
    monkeypatch.setenv("CRON_SECRET", "test-only")
    assert client.get(url, headers={"Authorization": "Bearer wrong"}).status_code == 401
    sweep.assert_not_called()
    assert client.get(url, headers={"Authorization": "Bearer test-only"}).json() == {"ok": True}
    sweep.assert_called_once_with()
