# WIND-LAYER FERRY: 552 routes, 6 wind bands

![License: MIT](https://img.shields.io/badge/license-MIT-green)
![Node 22+](https://img.shields.io/badge/node-22%2B-brightgreen)
![Offline, no dependencies](https://img.shields.io/badge/offline-no%20dependencies-blue)

Fly an island cargo ferry and climb or descend between 6 coloured wind layers, each with its own tailwind or headwind on every route, to save fuel and land before the cargo spoils.

![Cover: riding the best wind layer toward the destination ring](screenshots/1-cover.jpg)

![Route map: 24 airfields, the selected route and its 6-layer wind profile](screenshots/2-route-map-552.jpg)

## 552, proved not claimed

The chart holds **24 island airfields**. Every ordered pair of different airfields is a flyable route, so the network holds 24 x 23 = **552 directed routes**. That number is not typed into a menu: `game/src/world-data.js` generates all 552 routes from the 24 airfields, derives each route's distance, bearing, 6-band wind profile, cargo type (mail, medicine, passengers or fragile glass), fuel budget, cargo deadline and 3 checkpoint rings from the data, and asserts the counts at load. If the data ever stopped matching the title, the game would throw instead of lying.

`node test/playtest.mjs` proves it again from outside the game: 24 airfields, 552 unique route ids, 6 wind bands, every route finite and valid, a measured ground-speed and fuel-per-kilometre advantage for the best wind band over the worst, stall and wind-shear damage, and an autopilot that flies a full route, spends real time in the best band, and lands at the destination with a grade.

## How to play

1. On the route map, click a destination island (or use Left/Right; Shift+Left/Right changes the origin). The card shows the route's cargo, distance, bearing, fuel, deadline and the wind in each of the 6 layers, with the best layer flagged.
2. Press Enter to fly. The sky is stacked in 6 coloured wind layers — SURFACE, LOW, MID, UPPER, HIGH and JET. Coloured ribbons show the layer above you, the layer you are in and the layer below, each labelled TAIL or HEAD with its knots; the tape on the right shows all 6. Climb or descend into the best layer: a tailwind shortens the trip and cuts fuel per kilometre, a headwind stretches both. Crossing a sharp layer boundary shakes the airframe and fragile cargo.
3. Thread the 3 checkpoint rings for bonus, watch fuel and the cargo clock, then land on the lit runway at the destination. Score comes from time, fuel left, rings, cargo condition and landing grade. Running dry means gliding; ditching, terrain strikes and spoiled cargo end the flight.

Controls: W/S or Up/Down pitch, A/D or Left/Right bank, mouse steers too, Shift/Ctrl or mouse wheel throttle, Q/E rudder, Space air brake, G gear, C cockpit/chase view, P pause, H help, M route map, R restart.

## Run it

The game is static files with no network requests and no dependencies. Serve the `game/` folder with any static server and open it in a desktop browser:

```sh
python3 -m http.server 8080 --directory game
# then open the local address it prints
```

Hand-in program (Node 22+):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

That copies `game/` and `screenshots/` into `out/` and writes `out/dossier.json` via `buildDossier` from `vendor/makefun-game.ts`.

Playtest:

```sh
node test/playtest.mjs
```

## Structure

- `game/index.html` — page shell and canvas.
- `game/src/world-data.js` — 24 airfields, all 552 generated routes, 6 wind bands, count assertions.
- `game/src/sim.js` — pure flight simulation: throttle, stall, turns, wind-band fuel burn, shear, rings, landing grade, score. Imported by the playtest.
- `game/src/render.js` — canvas drawing: sea and islands, the ferry plane, wind ribbons, altimeter tape, lit instruments, route map, debrief.
- `game/src/audio.js` — procedural WebAudio engine, wind, chimes and warnings; no audio files.
- `game/src/main.js` — screens, keyboard and mouse input, deterministic screenshot staging (`?shot=cover|map|cockpit|approach`).
- `main.ts` — hand-in program; `vendor/makefun-game.ts` is the kit library, unchanged.
- `test/playtest.mjs` — count assertions and autopilot flight proof.
- `screenshots/` — 4 real renders of the game at 1280x720.

## License

MIT. See `LICENSE`.
