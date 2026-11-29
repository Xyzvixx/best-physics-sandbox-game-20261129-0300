"""Interactive UI smoke test (re-authored for repo-v2): title -> contracts
-> brief -> build, place a beam, run it. Screenshots each step; reports
console errors.
Usage: xvfb-run -a python3 tools/smoke-ui.py <port>
"""
import http.server
import json
import os
import socketserver
import sys
import threading

port = int(sys.argv[1])
here = os.path.dirname(os.path.abspath(__file__))
repo = os.path.dirname(here)
game_dir = os.path.join(repo, "game")
out_dir = os.path.join(repo, "screenshots")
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
    page.goto(f"http://127.0.0.1:{port}/index.html")
    page.wait_for_timeout(1500)
    page.screenshot(path=os.path.join(out_dir, "_ui-1-title.png"))
    page.mouse.click(640, 412)  # CONTRACT BOARD
    page.wait_for_timeout(600)
    page.screenshot(path=os.path.join(out_dir, "_ui-2-contracts.png"))
    page.mouse.click(235, 302)  # TRIAL 1 card
    page.wait_for_timeout(600)
    page.screenshot(path=os.path.join(out_dir, "_ui-3-brief.png"))
    page.mouse.click(640, 544)  # START BUILD
    page.wait_for_timeout(600)
    page.screenshot(path=os.path.join(out_dir, "_ui-4-build-empty.png"))
    page.mouse.click(66, 716)  # SCRAP BEAM in toolbar
    page.wait_for_timeout(200)
    page.mouse.click(500, 500)
    page.wait_for_timeout(200)
    page.mouse.click(600, 500)
    page.wait_for_timeout(600)
    page.screenshot(path=os.path.join(out_dir, "_ui-5-build-beam.png"))
    page.keyboard.press("Space")  # run
    page.wait_for_timeout(1500)
    page.screenshot(path=os.path.join(out_dir, "_ui-6-run.png"))
    browser.close()
server.shutdown()
print("console errors:", json.dumps(errors, indent=1))
print("done")
