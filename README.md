# Ubacus

Real sunlight hours anywhere on Earth, mountains included.

Weather apps give sunrise for a flat horizon. In a valley the sun can arrive hours later. Ubacus measures the skyline around any point and tells you when the sun actually gets there, every day of the year.

An *ubac* is the shaded side of a valley (the sunny side is the *adret*); an *abacus* counts. It is a from-scratch successor to [Peakylight](https://github.com/tonym128/peakylight), written in Rust and compiled to WebAssembly. It is a static site with no server of its own.

## What it does

- **Day**: sunrise and sunset here against an open horizon, time lost to terrain, golden hour as it reaches the pin, when the moon clears the skyline, and the skyline with the sun's path across it. For the next few days, how much of that sun the forecast cloud leaves.
- **Year**: every day at a glance, monthly hours, and a full report as a table, PDF or CSV.
- **Sun map**: the land coloured by hours of direct sun, for a day, a solstice, the year or any months and hours you choose, and the sunniest spots near the pin.
- **Compare**: up to four pins side by side. Which bank of the river gets the sun? Choose any pin and every tab and export describes it.
- **Solar**: monthly yield from three years of hourly radiation with the terrain applied, the best tilt and direction, and panel and battery sizes for the leanest month.
- **Stand here**: drop to ground level and look around.
- **Share**: a link that brings back the same view.
- **Export**: pictures, 1080p video (a day, or a year of first and last sun side by side), PDF, CSV, and a calendar file with the dates the sun leaves and returns.

Old Peakylight links work: `lat`, `lon`, `time`, `tz`, `layer` and `zoom` mean the same thing.

Keys: `/` search, space play, `,` and `.` previous and next day, arrows turn the view when it has focus, `+` and `-` zoom.

## Build

    rustup target add wasm32-unknown-unknown
    cargo install wasm-bindgen-cli --version 0.2.130 --locked
    ./build.sh            # writes dist/
    npx serve dist

The about page (`web/about.html`) uses footage and figures recorded from the app itself. `node tools/film.mjs` remakes the videos, or name one, as in `node tools/film.mjs hero`. It needs a build, ffmpeg and Chromium.

`wasm-opt` (binaryen) is used when present. Host `dist/` anywhere that serves static files. `.github/workflows/pages.yml` publishes to GitHub Pages once Pages is set to deploy from Actions.

    cargo test            # astronomy, terrain, skyline, file formats
    npm i && npm test     # the same, plus the built site in Chromium (uses the live data services)
    node tests/e2e.mjs map   # one group of browser tests; see the top of the file for the names

Browser tests record what the data services send in `tests/out/fixtures` and replay it afterwards. Delete that folder to fetch afresh.

## How it works

**Terrain without seams.** Elevation tiles hold 256 samples at pixel *centres*, so adjacent tiles share no edge values. Peakylight stretched each tile to its full width, and the edges could never meet. Here tiles are only a transport format. They are copied into three nested 1536 x 1536 grids (each 4x wider than the last) and interpolated as one surface. `dem.rs`

**Skyline once, then lookups.** For each pin the app marches 1,440 great circles out to the edge of the data, roughly 190 km at standard detail, allowing for Earth's curvature and refraction, and keeps the highest angle in each direction. "Is the sun up here?" is then a table lookup, so a whole year at five-minute steps, refined to the second, takes a moment. `horizon.rs`

**Shadows by doubling.** A fragment shader computes, for every texel, the height below which the sun is hidden. Each pass doubles the distance covered, so about 11 passes replace a 2,000-step ray march. Solving for both the upper and lower limb of the sun gives true penumbrae. The sun map adds up a few hundred of these. `shadow_*.glsl`

**Drawing.** Continuous level-of-detail terrain (CDLOD) in one instanced draw call, a single-scattering sky with ozone, aerial perspective, ray-marched clouds, 4x MSAA. Nothing is drawn while nothing changes. Resolution drops only if the GPU falls behind.

**Main thread budget.** Tiles are fetched and decoded in workers. Skyline and year calculations run in slices of a few milliseconds per frame.

| File | Role |
|---|---|
| `src/sun.rs` | Sun and moon position, refraction |
| `src/dem.rs` | Elevation grids, tile decoding, void and spike repair |
| `src/horizon.rs` | Skyline, daily sun windows, year |
| `src/solar.rs` | Photovoltaic yield |
| `src/spots.rs` | The sunniest spots on the sun map |
| `src/render.rs`, `src/shaders/` | WebGL2 renderer |
| `src/engine.rs` | State, scheduling, the JavaScript API |
| `src/pdf.rs`, `src/mp4.rs` | File writers |
| `web/js/app.js`, `web/js/state.js` | Start-up, and the state every other module shares |
| `web/js/` | Interface, tiles, weather, export |

## Accuracy

- Rjukan, Norway is reported to lose direct sun from 28 September to 12 March. Ubacus computes 1 October to 11 March.
- In two very narrow valleys, the skyline was compared in seven directions each with national survey terrain models (swisstopo and Kartverket, nearest 6 km). Mean difference: 0.4 degrees in Lauterbrunnen, 0.3 degrees in Rjukan.
- In Zermatt and Chamonix the skyline matches the EU's PVGIS horizon service to 0.5 to 0.7 degrees on average. PVGIS is a poor reference in very narrow valleys: it was 5 to 7 degrees off the survey data in the two above.
- The elevation model describes ground, not trees or buildings, at about 30 m in most places. Times are less certain beside a steep bank.

## Data

Elevation from [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/). Imagery from Esri. Maps from OpenStreetMap contributors and OpenTopoMap. Search by [Photon](https://photon.komoot.io). Climate and forecast from [Open-Meteo](https://open-meteo.com) (climate is ERA5, CC-BY 4.0; free for non-commercial use). These are shared services with fair-use limits: tiles are cached on the device, and each place is fetched once, apart from the forecast, which is refreshed at most once an hour.

## License

Apache 2.0. The Barlow font is under the SIL Open Font License, in `web/fonts/OFL.txt`.
