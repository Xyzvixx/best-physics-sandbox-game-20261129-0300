"""SCRAPFORGE shot capture + smoke test (Patchright, local Chromium only).

Re-authored for repo-v2; same behaviour as the prep version.

Usage:
  python3 tools/capture-shots.py [--port 8080] [--shots span,wreck,build,trial12]
                                 [--out repo/screenshots] [--smoke-only]
Serves repo/game over HTTP on 127.0.0.1, loads each ?shot= route, waits for
document.documentElement.dataset.shotReady == 'true', screenshots the
1280x800 canvas to PNG, converts to JPEG <= 245760 bytes.
Run under xvfb-run (Patchright needs a display): xvfb-run -a python3 ...
"""
import argparse
import http.server
import io
import json
import os
import socketserver
import sys
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))


def start_server(directory, port):
    os.chdir(directory)
    handler = http.server.SimpleHTTPRequestHandler
    server = socketserver.TCPServer(("127.0.0.1", port), handler)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    return server


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--shots", default="span,wreck,build,trial12")
    parser.add_argument("--out", default=None)
    parser.add_argument("--smoke-only", action="store_true")
    args = parser.parse_args()

    here = os.path.dirname(os.path.abspath(__file__))
    repo = os.path.dirname(here)
    game_dir = os.path.join(repo, "game")
    out_dir = args.out or os.path.join(repo, "screenshots")
    os.makedirs(out_dir, exist_ok=True)
    server = start_server(game_dir, args.port)

    from patchright.sync_api import sync_playwright
    from PIL import Image

    shot_files = {
        "span": "00-cover-span.jpg",
        "wreck": "01-wreck-collapse.jpg",
        "build": "02-build-toolbar.jpg",
        "trial12": "03-trial12-results.jpg",
    }
    outcomes = {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            headless=False,
            executable_path="/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
            args=["--no-sandbox"],
        )
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        console_notes = []

        def collect_console(message):
            if message.type in ("error", "warning"):
                console_notes.append(f"{message.type}: {message.text}")

        page.on("console", collect_console)
        page.on("pageerror", lambda err: console_notes.append(f"pageerror: {err}"))

        if args.smoke_only:
            page.goto(f"http://127.0.0.1:{args.port}/index.html")
            page.wait_for_timeout(2500)
            print("SMOKE title errors:", json.dumps(console_notes, indent=1))
            page.screenshot(path=os.path.join(out_dir, "_smoke-title.png"))
            print("SMOKE wrote _smoke-title.png")
            browser.close()
            server.shutdown()
            return 0

        for raw_shot in args.shots.split(","):
            shot = raw_shot.strip()
            if not shot:
                continue
            # NOTE: the page CSP forbids eval, so readiness is polled with
            # a CSS selector + attributes, never wait_for_function/evaluate.
            page.goto(f"http://127.0.0.1:{args.port}/index.html?shot={shot}")
            try:
                page.wait_for_selector("html[data-shot-ready='true']", timeout=60000)
            except Exception as exc:
                shot_err = page.get_attribute("html", "data-shot-error") or ""
                meta = page.get_attribute("html", "data-shot-meta") or ""
                print(f"SHOT {shot}: FAILED ready wait: {exc}; shotError={shot_err}; meta={meta}")
                print("console:", json.dumps(console_notes, indent=1))
                outcomes[shot] = {"ok": False, "error": str(shot_err or exc)}
                continue
            meta = page.get_attribute("html", "data-shot-meta") or ""
            png = page.screenshot()
            image = Image.open(io.BytesIO(png)).convert("RGB")
            assert image.size == (1280, 800), f"{shot} shot is {image.size}"
            out_path = os.path.join(out_dir, shot_files[shot])
            quality = 88
            while True:
                image.save(out_path, "JPEG", quality=quality, optimize=True)
                size = os.path.getsize(out_path)
                if size <= 245760 or quality <= 40:
                    break
                quality -= 6
            print(f"SHOT {shot}: {shot_files[shot]} {size} bytes q={quality} meta={json.dumps(meta)}")
            print(f"  console errors: {json.dumps(console_notes, indent=1)}")
            console_notes.clear()
            outcomes[shot] = {"ok": True, "bytes": size, "quality": quality, "meta": meta}
        browser.close()
    server.shutdown()
    print(json.dumps(outcomes, indent=1))
    return 0 if all(v.get("ok") for v in outcomes.values()) else 1


if __name__ == "__main__":
    raise SystemExit(main())
