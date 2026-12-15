# Tests

Logic tests for CLUTCH PROTOCOL, using Node's built-in test runner —
no dependencies to install.

## Running

From the repo root:

```sh
node --test tests/*.test.mjs
```

Or let Node discover the tests itself:

```sh
node --test
```

Requires a modern Node.js (18+).

> Note: `node --test tests/` does **not** work on modern Node
> (verified on Node 24): positional arguments are treated as glob
> patterns, so the directory itself gets loaded as a file and fails
> with `Cannot find module '.../tests'`. Use one of the forms above.

## What is covered

`game.test.mjs` reads `../index.html`, extracts its inline `<script>`
contents, and evaluates them in a `vm` context with a fake
`window`/`document` (plus `localStorage`, `requestAnimationFrame`,
`matchMedia`, etc.) so DOM init does not crash. It then tests the pure
logic the game exposes as `window.ClutchLogic`:

- `mulberry32` — determinism (same seed, same sequence), output range
  `[0, 1)`, different seeds diverging, rough uniformity.
- `seedFromString` — stability, distinct inputs hashing distinctly,
  integer seeds, deterministic composition with `mulberry32`.
- `dailySeed` — stable within a day, changes across days, sane format.
- `comboMultiplier` — finite, positive, non-decreasing, actually
  rewarding combo, and capped at extreme combo.
- `waveConfig` — wave 1 is sane; enemy count / hp / speed never
  decrease across waves and genuinely escalate by wave 10; large waves
  stay finite.
- `scoreForKill` — positive and scaling with combo, finite at extreme
  combo.
- `boothSteerVector` — mouse-only booth steering: deadzone, direction,
  magnitude cap, proportional ease-in, bad-input safety.

21 tests total.

Assertions check behaviour rather than exact tuned values, so balance
changes should not break the suite.
