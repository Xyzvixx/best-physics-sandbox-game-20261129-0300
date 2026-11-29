"""Diagnose one ?shot= route (re-authored for repo-v2): load it, wait up
to 25 s, dump dataset attrs and console errors to a JSON file. Usage:
  xvfb-run -a python3 tools/diag-shot.py <shot> <port> <outfile>
"""
import http.server
import json
import os
import socketserver
import sys
import threading

shot = sys.argv[1]
port = int(sys.argv[2])
outfile = sys.argv[3]
here = os.path.dirname(os.path.abspath(__file__))
repo = os.path.dirname(here)
game_dir = os.path.join(repo, "game")
os.chdir(game_dir)
handler = http.server.SimpleHTTPRequestHandler
server = socketserver.TCPServer(("127.0.0.1", port), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()

from patchright.sync_api import sync_playwright

errors = []
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        headless=False,
        executable_path="/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
        args=["--no-sandbox"],
    )
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(f"http://127.0.0.1:{port}/index.html?shot={shot}")
    try:
        page.wait_for_selector("html[data-shot-ready='true']", timeout=25000)
        ready = True
    except Exception:
        ready = False
    result = {
        "shot": shot,
        "ready": ready,
        "shotError": page.get_attribute("html", "data-shot-error") or "",
        "shotMeta": page.get_attribute("html", "data-shot-meta") or "",
        "phase": page.evaluate("window.__scrapforge ? window.__scrapforge.phase : 'n/a'") if False else "",
        "errors": errors[:30],
        "errorCount": len(errors),
    }
    browser.close()
server.shutdown()
with open(outfile, "w") as f:
    json.dump(result, f, indent=1)
print("wrote", outfile, "ready=", ready)
