# SCRAPFORGE — Verlet-Beam Physics: 12 Trials, 36 Medals, 14 Parts, 9 Foundry Tiers

[![make.fun bounty](https://make.fun/badge/best-physics-sandbox-game-20261129-0300.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300)
[![rank](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/Xyzvixx/best-physics-sandbox-game-20261129-0300/rank.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300)
[![reward](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/Xyzvixx/best-physics-sandbox-game-20261129-0300/reward.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300)

Repository: [github.com/Xyzvixx/best-physics-sandbox-game-20261129-0300](https://github.com/Xyzvixx/best-physics-sandbox-game-20261129-0300)

A 2D physics sandbox set in a sunlit scrapyard foundry. Weld beams,
wheels, pistons, rockets and balloons into structures and vehicles built
from scrap, then put them through 12 trial contracts: span a gap, raise a
tower, launch a payload, survive the wrecking ball. Every beam is a real
verlet point-mass + distance constraint with a breaking strain, so
structures sag, creak, snap and collapse for real. Nothing is scripted.

**Built, not scripted — every beam you see is simulated.**

## Play

Serve `game/` and open it in desktop Chrome. No network needed, no build
step:

```sh
node serve.ts
# open http://localhost:8080
```

Or with plain Python: `python3 -m http.server 8080 --directory game`.

## Controls

- **Build:** pick a part in the toolbar (keys 1–9, 0, Shift+1–4), click
  to set the first end of a beam, click again to weld it. Ends snap
  together.
- **Q / E** rotate 15°, **R** rotates 90°. **Z** undo, **C** copy,
  **V** mirror, **Delete** removes a part (refunded).
- **Space** runs the trial / pauses. **F** ignites rockets. **Esc** pauses.
- **H** help, **M** mute. Right-click cancels a placement.
- **Span trials:** choose the truck mass (360 / 720 / 1440 kg) with the
  chips at the top of the build screen — heavier trucks score more.
- **Loaners:** some trials lend you parts for free (a rocket on Trial 8,
  balloons on Trial 9) — they show as LOANER in the toolbar.
- **Sandbox keys:** 1 spawn ball, 2 spawn crate, 3 toggle wrecking ball.

## Progression (all real, all counted)

- **12 Trial Contracts** across 4 yards (Span, Tower, Launch, Wreck),
  with bronze/silver/gold medals = **36 medals**.
- **14 build parts** in 4 tiers, researched with bank bolts earned from
  medals (1,240 earnable = 1,240 research cost of all ten paid licenses).
- **9 Foundry Tiers** (Apprentice → Master Forger) plus 5 career ranks,
  ending at **LEGEND OF THE YARD**.
- Score = 30,000Q + 10,000I + 5,000E + 5,000T (max 57,500); S-rank needs
  gold + 45,000 + 90% integrity.

## Screenshots

Four real renders of the game's own code (`?shot=` staging, deterministic
seeds): the 24 m span under a 720 kg truck, a tower mid-collapse, the build
toolbar with a half-built launcher, and the Trial 12 S-rank results.

## Verify

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Tech

Vanilla JS + canvas, no libraries, no assets, no network. Deterministic
seeded physics (fixed 1/60 s step). WebAudio synth for sound.
Art direction: **Sunlit Foundry Enamel** — cream blueprint sky,
safety-orange girders, teal scaffolding, brass bolts.

Entry for make.fun's "Make the best physics sandbox game" bounty
(best-physics-sandbox-game-20261129-0300, $100, closes 30 Nov 2026 10:00 WIB).
