#!/usr/bin/env python3
"""Trade Compass local web server and security metadata proxy."""

from __future__ import annotations

import json
import re
import http.client
import urllib.error
import urllib.parse
import urllib.request
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


HOST = "127.0.0.1"
PORT = 8080


def security_id(raw_symbol: str) -> str | None:
    code = re.sub(r"\.(SH|SZ|BJ|HK)$", "", raw_symbol.strip(), flags=re.I)
    if re.fullmatch(r"\d{5}", code):
        return f"116.{code}"
    if re.fullmatch(r"\d{6}", code):
        market = 1 if code[0] in "569" else 0
        return f"{market}.{code}"
    return None


def security_query(raw_symbol: str) -> str | None:
    code = re.sub(r"\.(SH|SZ|BJ|HK)$", "", raw_symbol.strip(), flags=re.I)
    suffix = raw_symbol.strip().upper()
    if re.fullmatch(r"\d{5}", code):
        return f"hk{code}"
    if re.fullmatch(r"\d{6}", code):
        if suffix.endswith(".BJ") or code[0] in "48":
            return f"bj{code}"
        return f"sh{code}" if code[0] in "569" else f"sz{code}"
    return None


class TradeCompassHandler(SimpleHTTPRequestHandler):
    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/security":
            self.handle_security_lookup(parsed.query)
            return
        super().do_GET()

    def send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def handle_security_lookup(self, query: str) -> None:
        params = urllib.parse.parse_qs(query)
        symbol = params.get("symbol", [""])[0]
        query_code = security_query(symbol)
        if not query_code:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": "暂不支持该证券代码格式"})
            return

        url = "https://qt.gtimg.cn/q=" + urllib.parse.quote(query_code)
        request = urllib.request.Request(
            url,
            headers={"User-Agent": "Mozilla/5.0 TradeCompass/1.0", "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=8) as response:
                content = response.read().decode("gb18030", errors="replace")
            match = re.search(r'="([^\"]*)"', content)
            fields = match.group(1).split("~") if match else []
            name = fields[1].strip() if len(fields) > 1 else ""
            code = fields[2].strip() if len(fields) > 2 else symbol
            if not name:
                self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "未找到该证券资料"})
                return
            self.send_json(
                HTTPStatus.OK,
                {"ok": True, "code": code, "name": name},
            )
        except (urllib.error.URLError, http.client.HTTPException, OSError, TimeoutError) as error:
            self.send_json(
                HTTPStatus.BAD_GATEWAY,
                {"ok": False, "error": "证券资料服务暂时不可用", "detail": str(error)},
            )


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), TradeCompassHandler)
    print(f"Trade Compass is running at http://{HOST}:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
