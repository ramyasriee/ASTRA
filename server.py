"""Zero-dependency Python 3.15 server for ChainPulse Logistics."""

from __future__ import annotations

import json
import mimetypes
import os
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import db

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"


class LogisticsHandler(BaseHTTPRequestHandler):
    """Serves static frontend assets and JSON REST APIs backed by SQLite."""

    server_version = "ChainPulseHTTP/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep console output concise and readable during hackathon demos
        print(f"[ChainPulse] {self.address_string()} - {format % args}")

    def _send_json(self, status: int, data: Any) -> None:
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw) if raw.strip() else {}

    def _serve_static(self, req_path: str) -> None:
        rel_path = "index.html" if req_path in ("", "/") else req_path.lstrip("/")
        target = (PUBLIC_DIR / rel_path).resolve()
        if not str(target).startswith(str(PUBLIC_DIR.resolve())) or not target.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return

        mime_type, _ = mimetypes.guess_type(str(target))
        content = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{mime_type or 'application/octet-stream'}; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/health":
            self._send_json(HTTPStatus.OK, {"status": "ok", "engine": "sqlite3"})
            return
        if path == "/api/dashboard":
            self._send_json(HTTPStatus.OK, db.fetch_dashboard())
            return
        self._serve_static(path)

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        try:
            payload = self._read_json_body()
            if path == "/api/shipments":
                res = db.create_shipment(payload)
                self._send_json(HTTPStatus.CREATED, res)
                return
            if path == "/api/transfers":
                res = db.create_transfer(payload)
                self._send_json(HTTPStatus.CREATED, res)
                return
            if path == "/api/simulate-disruption":
                res = db.simulate_disruption()
                self._send_json(HTTPStatus.OK, res)
                return
            if path == "/api/reset-demo":
                db.init_db(force_reset=True)
                self._send_json(HTTPStatus.OK, {"reset": True})
                return
            if path.startswith("/api/alerts/") and path.endswith("/resolve"):
                alert_id = int(path.split("/")[3])
                with db.get_connection() as conn:
                    conn.execute("UPDATE alerts SET resolved = 1 WHERE id = ?", (alert_id,))
                    conn.commit()
                self._send_json(HTTPStatus.OK, {"resolved": alert_id})
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})

    def do_PATCH(self) -> None:
        path = urlparse(self.path).path
        try:
            payload = self._read_json_body()
            if path.startswith("/api/shipments/"):
                shipment_id = path.split("/")[3]
                res = db.update_shipment(shipment_id, payload)
                self._send_json(HTTPStatus.OK, res)
                return
            if path.startswith("/api/transfers/"):
                transfer_id = path.split("/")[3]
                res = db.advance_transfer(transfer_id)
                self._send_json(HTTPStatus.OK, res)
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})
        except ValueError as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
        except Exception as exc:
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})


def run_server(host: str = "127.0.0.1", port: int = 8080) -> None:
    db.init_db(force_reset=False)
    server = ThreadingHTTPServer((host, port), LogisticsHandler)
    print(f"ChainPulse Logistics running at http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down ChainPulse Logistics server...")
        server.server_close()


if __name__ == "__main__":
    port_env = int(os.environ.get("PORT", "8080"))
    run_server(port=port_env)
