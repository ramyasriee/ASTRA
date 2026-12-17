"""Zero-dependency Python 3.15 server with real-time SSE stream for Dunder Mifflin Shipment Tracker."""

from __future__ import annotations

import json
import mimetypes
import os
import queue
import threading
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import db

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"

_SUBSCRIBERS_LOCK = threading.Lock()
_SUBSCRIBERS: set[queue.Queue[str]] = set()


def broadcast_update(reason: str = "update") -> None:
    payload = json.dumps({"type": reason})
    with _SUBSCRIBERS_LOCK:
        dead = []
        for q in _SUBSCRIBERS:
            try:
                q.put_nowait(payload)
            except queue.Full:
                dead.append(q)
        for q in dead:
            _SUBSCRIBERS.discard(q)


class LogisticsHandler(BaseHTTPRequestHandler):
    """Serves static frontend assets, JSON REST APIs, and real-time SSE updates."""

    server_version = "ChainPulseHTTP/2.0"

    def log_message(self, format: str, *args: Any) -> None:
        print(f"[ShipmentTracker] {self.address_string()} - {format % args}")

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
        clean_path = req_path.split("?", 1)[0]
        if clean_path in ("", "/"):
            rel_path = "index.html"
        elif clean_path == "/dashboard":
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/dashboard/")
            self.end_headers()
            return
        elif clean_path == "/dashboard/":
            rel_path = "dashboard/index.html"
        else:
            rel_path = clean_path.lstrip("/")
        target = (PUBLIC_DIR / rel_path).resolve()
        if not str(target).startswith(str(PUBLIC_DIR.resolve())) or not target.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return

        mime_type, _ = mimetypes.guess_type(str(target))
        ext_fallbacks = {
            ".js": "application/javascript",
            ".mjs": "application/javascript",
            ".css": "text/css",
            ".svg": "image/svg+xml",
            ".html": "text/html",
            ".json": "application/json",
            ".map": "application/json",
        }
        resolved_mime = ext_fallbacks.get(target.suffix.lower()) or mime_type or "application/octet-stream"
        content = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{resolved_mime}; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(content)

    def _handle_sse(self) -> None:
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.end_headers()

        q: queue.Queue[str] = queue.Queue(maxsize=32)
        with _SUBSCRIBERS_LOCK:
            _SUBSCRIBERS.add(q)
        try:
            self.wfile.write(b'data: {"type":"connected"}\n\n')
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=15)
                    self.wfile.write(f"data: {msg}\n\n".encode("utf-8"))
                    self.wfile.flush()
                except queue.Empty:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            with _SUBSCRIBERS_LOCK:
                _SUBSCRIBERS.discard(q)

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/health":
            self._send_json(HTTPStatus.OK, {"status": "ok", "engine": "sqlite3", "realtime": "sse"})
            return
        if path == "/api/dashboard":
            self._send_json(HTTPStatus.OK, db.fetch_dashboard())
            return
        if path == "/api/stream":
            self._handle_sse()
            return
        self._serve_static(path)

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        try:
            payload = self._read_json_body()
            if path == "/api/shipments":
                res = db.create_shipment(payload)
                broadcast_update("shipment_created")
                self._send_json(HTTPStatus.CREATED, res)
                return
            if path == "/api/transfers":
                res = db.create_transfer(payload)
                broadcast_update("transfer_created")
                self._send_json(HTTPStatus.CREATED, res)
                return
            if path == "/api/simulate-disruption":
                res = db.simulate_disruption()
                broadcast_update("disruption")
                self._send_json(HTTPStatus.OK, res)
                return
            if path == "/api/pulse":
                res = db.pulse_live_telemetry()
                broadcast_update("telemetry_pulse")
                self._send_json(HTTPStatus.OK, res)
                return
            if path == "/api/reset-demo":
                db.init_db(force_reset=True)
                broadcast_update("reset")
                self._send_json(HTTPStatus.OK, {"reset": True})
                return
            if path.startswith("/api/alerts/") and path.endswith("/resolve"):
                alert_id = int(path.split("/")[3])
                with db.get_connection() as conn:
                    conn.execute("UPDATE alerts SET resolved = 1 WHERE id = ?", (alert_id,))
                    conn.commit()
                broadcast_update("alert_resolved")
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
                broadcast_update("shipment_updated")
                self._send_json(HTTPStatus.OK, res)
                return
            if path.startswith("/api/transfers/"):
                transfer_id = path.split("/")[3]
                res = db.advance_transfer(transfer_id)
                broadcast_update("transfer_updated")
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
    print(f"The Shipment Tracker (Path 04) running at http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()


if __name__ == "__main__":
    port_env = int(os.environ.get("PORT", "8080"))
    run_server(port=port_env)
