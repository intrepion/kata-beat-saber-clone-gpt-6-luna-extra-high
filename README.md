# NEON CUT

## Play online

[Play NEON CUT](https://intrepion.github.io/kata-beat-saber-clone-gpt-6-luna-extra-high/) â€” free, playable in your browser.

A self-contained, browser-playable mouse rhythm game. Follow the original synthesized synthwave loop and hover, click, or drag over a block as it reaches the glowing beat ring. Blocks only pop inside a small timing window around the beat; they cannot be cleared early.

## Play

Open `index.html` in a modern browser, or serve this folder locally:

```sh
python3 -m http.server 8000
```

Then visit [http://localhost:8000](http://localhost:8000). The soundtrack is synthesized in the browser, so there are no downloads or external assets.

## Controls

- **Mouse:** hover, click, or drag through blocks as they reach the beat ring
- **Touch:** tap or swipe through blocks as they reach the beat ring
- **Pause and mute:** use the buttons in the top right

The music and block arrivals share a 90 BPM clock. A bright green outline marks a block's hit window. Your score, streak, and best run are saved in this browser.

## Arcade metadata

See [docs/arcade-metadata.md](docs/arcade-metadata.md) for the game-owned manifest and screenshot provenance.

## Development

The game logic is authored in `src/game.ts`. With Node.js and npm:

```sh
npm ci
npm run build
npm run check:generated
```

The build type-checks the game and embeds the emitted classic script into the marked section of `index.html`. Commit both files when changing the game. Edit the surrounding HTML/CSS directly, not the generated script. The committed page is standalone: GitHub Pages and opening `index.html` directly do not require npm or a build step.

### Browser coverage (report only)

From a checkout with the pinned npm development dependencies installed:

```sh
npx playwright install --only-shell chromium
npm run coverage
```

If a compatible Chromium headless shell is already staged, set `NEON_CUT_CHROMIUM` to its executable path instead of installing it. The test needs no internet access. It serves a temporary instrumented version of the standalone page over loopback and checks early, on-time and late hits, pause and resume, mute and unmute, score persistence, replay and restart, touch release and cancellation, viewport resizing, and completing a run when browser storage is denied. It verifies that the shipped HTML matches the strict TypeScript build before instrumenting the original source, and never modifies the shipped page.

The JSON report uses Istanbul's standard TypeScript-source line, statement, function, and branch metrics. Lines are unique statement-start lines, not every physical line of text; branch coverage counts Istanbul's instrumented alternatives (including conditional arms and short-circuit operand evaluation), not all possible condition combinations. The only counted file is `src/game.ts`. There are no coverage thresholds.
