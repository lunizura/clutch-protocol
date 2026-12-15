# CLUTCH PROTOCOL — project guidelines

Single-file browser game (`index.html`, no build step, no dependencies,
no external assets, no network requests). It must keep working from
`file://` and on GitHub Pages exactly as-is.

## Hard rules

- **One file.** Game code, styles and markup live in `index.html`.
  Do not add frameworks, bundlers, CDNs or external fonts/images.
- **Determinism.** All gameplay randomness goes through the seeded RNG
  streams from `makeRngStreams(seed)` (`wave`, `upgrade`, `combat`,
  `fx`). Same seed must mean same spawns and same upgrade offers for
  every player; player actions and particle effects must never consume
  the `wave` or `upgrade` streams. No `Math.random()` in gameplay paths.
- **Pure logic first.** Testable logic (RNG, seeds, wave config, scoring,
  collision helpers, auto-aim targeting) lives above the DOM game and is
  exported as `window.ClutchLogic`. Keep it DOM-free.
- **Accessibility is a feature.** Booth/mouse-only, keyboard-only and
  touch modes must each cover the full loop (menu → briefing → round →
  upgrade → pause → game over → restart). Colourblind palette and
  reduced-motion toggles must keep working; enemies differ by shape,
  never colour alone.
- **No tracking, no accounts.** Scores/settings stay in `localStorage`,
  validated on load. Render user text with `textContent`, never markup.
- **Honesty.** Do not claim tool usage, playtest results or features
  that are not in the build. Balance numbers in docs come from the sim.

## Verify before committing

```sh
node --test tests/*.test.mjs          # logic + boot regression tests
node tools/playtest-sim.mjs --runs 200 --seed 1   # balance simulation
```

If you retune combat constants in `index.html`, update the mirrored
constants in `tools/playtest-sim.mjs` (each cites the identifier to
search for) and the numbers in `docs/BALANCE.md`, or the sim silently
measures the old game.

## Balance targets (bot sim, 400 runs/policy)

- Clutch (survive 90 s): skilled and booth bots 45–75%, novice lower.
- Skilled median score above average; every upgrade picked sometimes.
- Dash is necessary at higher waves, but the game must stay winnable
  by a human — bots kite near-optimally, people do not.
