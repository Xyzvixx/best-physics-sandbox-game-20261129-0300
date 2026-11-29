"""v1.1 interaction test (re-authored for repo-v2): the J2-round-1 input
fixes, driven live. Reads app state via CDP Runtime.evaluate (this
Patchright's page.evaluate runs in an isolated world and cannot see page
globals).
Usage: xvfb-run -a python3 tools/smoke-v11.py <port>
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
os.chdir(game_dir)
handler = http.server.SimpleHTTPRequestHandler
server = socketserver.TCPServer(("127.0.0.1", port), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()

from patchright.sync_api import sync_playwright

errors = []
results = []

def check(name, cond):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        headless=False,
        executable_path="/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
        args=["--no-sandbox"],
    )
    page = browser.new_page(viewport={"width": 1280, "height": 800})
    page.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    # One CDP session, reused: creating a fresh session per read can
    # steal focus and drop the next keypress.
    cdp = page.context.new_cdp_session(page)

    def evaluate(expr):
        response = cdp.send("Runtime.evaluate", {"expression": expr, "returnByValue": True})
        if "exceptionDetails" in response:
            return ("__EXC__", response["exceptionDetails"].get("text", ""))
        return response.get("result", {}).get("value")

    page.goto(f"http://127.0.0.1:{port}/index.html")
    page.wait_for_timeout(1500)
    APP = "window.__scrapforge"
    check("game booted", evaluate(f"typeof {APP}") == "object")

    # 1. Enter on the title screen -> contracts (lowercase fix).
    page.keyboard.press("Enter")
    page.wait_for_timeout(400)
    check("Enter on title -> contracts", evaluate(f"{APP}.screen") == "contracts")

    # 2. Click trial 1, brief, build.
    page.mouse.click(235, 292)  # TRIAL 1 card (new yard layout)
    page.wait_for_timeout(400)
    check("trial 1 -> brief", evaluate(f"{APP}.screen") == "brief")
    page.mouse.click(640, 544)  # BUILD button
    page.wait_for_timeout(400)
    check("brief -> build", evaluate(f"{APP}.screen") == "build")

    # 2b. Escape leaves BUILD for contracts (v1.2 bug: the BUILD branch
    # returned unconditionally and swallowed Escape).
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    check("Escape leaves BUILD -> contracts", evaluate(f"{APP}.screen") == "contracts")
    page.mouse.click(235, 292)  # TRIAL 1 card again
    page.wait_for_timeout(400)
    page.mouse.click(640, 544)  # BUILD button
    page.wait_for_timeout(400)
    check("back to build", evaluate(f"{APP}.screen") == "build")

    # 3. Truck-mass chip: click the 360 kg (gold) chip.
    # Chips are 144 px wide on a 156 px pitch (v1.3): gold is x 492-636.
    page.mouse.click(564, 114)
    page.wait_for_timeout(200)
    check("truck-mass chip sets 360 kg", evaluate(f"{APP}.run.cartMassKg") == 360)

    # 4. Place a beam, then plain Z undoes it (no Ctrl).
    page.mouse.click(66, 716)  # SCRAP BEAM
    page.wait_for_timeout(150)
    page.mouse.click(500, 500)
    page.wait_for_timeout(150)
    page.mouse.click(596, 500)
    page.wait_for_timeout(300)
    check("beam placed", evaluate(f"{APP}.session.placed.length") == 1)
    page.keyboard.press("z")
    page.wait_for_timeout(300)
    check("plain Z undoes the beam", evaluate(f"{APP}.session.placed.length") == 0)

    # 5. Hover-Delete: place a beam, hover it, press Delete.
    page.mouse.click(500, 500)
    page.wait_for_timeout(150)
    page.mouse.click(596, 500)
    page.wait_for_timeout(300)
    page.mouse.move(548, 500)  # hover the beam's midpoint
    page.wait_for_timeout(150)
    page.keyboard.press("Delete")
    page.wait_for_timeout(300)
    check("hover + Delete removes the beam", evaluate(f"{APP}.session.placed.length") == 0)

    # 6. Shift+1 selects slot 11 (lift-balloon): it is locked on trial 1,
    # so the status must say so (proves the key maps; no crash).
    page.keyboard.press("Shift+1")
    page.wait_for_timeout(300)
    check("Shift+1 maps to slot 11 (locked message)", "Lift Balloon" in str(evaluate(f"{APP}.statusText")))

    # 7. Space runs; Escape pauses (lowercase fix); Escape resumes.
    page.keyboard.press("Space")
    page.wait_for_timeout(800)
    check("Space runs the trial", evaluate(f"{APP}.screen") == "run")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    check("Escape pauses", evaluate(f"{APP}.screen") == "paused")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    # Resumed: the screen leaves PAUSED. (No bridge is built, so the cart
    # falls and the run finishes to RESULTS within the wait — either
    # RUN or RESULTS proves the resume worked.)
    check("Escape resumes", evaluate(f"{APP}.screen") in ("run", "results"))

    # 8. Sandbox (fresh load): title -> sandbox, spawn a ball with 1,
    # pause -> build (the null-trial crash).
    page.goto(f"http://127.0.0.1:{port}/index.html")
    page.wait_for_timeout(1500)
    page.mouse.click(640, 516)  # SANDBOX button on title screen
    page.wait_for_timeout(400)
    check("title -> sandbox", evaluate(f"{APP}.screen") == "sandbox")
    # W in sandbox at Tier 1: wind presets are locked (Tier 6 unlock).
    page.keyboard.press("w")
    page.wait_for_timeout(200)
    check("W in sandbox at Tier 1 is locked", "Tier 6" in evaluate(f"{APP}.statusText"))
    # Escape leaves SANDBOX for the title.
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    check("Escape leaves SANDBOX -> title", evaluate(f"{APP}.screen") == "title")
    page.mouse.click(640, 516)  # SANDBOX button again
    page.wait_for_timeout(400)
    check("back to sandbox", evaluate(f"{APP}.screen") == "sandbox")
    balls_before = evaluate(f"{APP}.world.balls.length")
    page.keyboard.press("1")
    page.wait_for_timeout(300)
    check("sandbox 1 spawns a ball (not a toolbar part)", evaluate(f"{APP}.world.balls.length") == balls_before + 1)
    page.keyboard.press("Space")  # run the sandbox
    page.wait_for_timeout(600)
    check("sandbox runs", evaluate(f"{APP}.screen") == "run")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    check("sandbox pauses", evaluate(f"{APP}.screen") == "paused")
    page.mouse.click(640, 416)  # RETURN TO BUILD (no crash on null trial)
    page.wait_for_timeout(400)
    check(
        "sandbox pause -> build does not crash",
        evaluate(f"{APP}.screen") == "sandbox" and evaluate(f"{APP}.trial") is None,
    )

    browser.close()
server.shutdown()
print("console errors:", json.dumps(errors, indent=1))
num_failed = sum(1 for _, ok in results if not ok)
print(f"{len(results) - num_failed}/{len(results)} interaction checks passed")
sys.exit(1 if num_failed or errors else 0)
