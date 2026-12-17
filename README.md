# CLUTCH PROTOCOL

**Ninety seconds. One arena. Everyone watching. Don't blink.**

CLUTCH PROTOCOL is a fast, accessible, top-down arena game about the most
electric moment in esports: the clutch — one player left standing, the clock
running down, and a crowd holding its breath. You don't need to know
VALORANT, League of Legends, or any esport to play it. If you can move and
aim, you already understand the game: survive the wave, chain your combos,
grab an upgrade, and beat the clock before it beats you.

Built as a fan minigame / booth game for the **Cloud9 × JetBrains "Sky's The
Limit" hackathon**: a round takes about 90 seconds, a new player understands
it in under ten, and the daily seed gives everyone at the booth (or at home)
the exact same challenge to argue about.

> **Honest status:** playable build, in development for the hackathon
> (deadline 12 January 2027, 11:00 PT / 13 January 2027, 02:00 WIB).
> Everything described below is in the current build and was checked
> against it on 15 December 2026 (controls, scoring, accessibility
> toggles, booth mode; 38/38 logic tests passing, balance bot-simulated
> in [`docs/BALANCE.md`](docs/BALANCE.md)). No Cloud9 logos,
> wordmarks, or trademark assets are used anywhere in this project — the
> blue/white look is an original design merely inspired by esports booth
> aesthetics.

![CLUTCH PROTOCOL gameplay: booth mode, wave 1, auto-aim lock-on ring on a chaser](docs/screenshot-game.png)

*Gameplay screenshot from the 13 December 2026 build, earlier than the
current tuning and help wording; the arena and HUD are representative,
but treat the text above as the description of the current build. The
menu screenshot in [`docs/`](docs/) is from that same earlier build and
its on-screen help predates the threat-weighted auto-aim wording — it
is kept for reference, not embedded here for that reason.*

---

## How to play

1. **Survive the round.** Each run is a 90-second arena round. Enemies arrive
   in escalating waves. Clear a wave to advance; get hit too many times and
   the clutch is over.
2. **Chain combos.** Quick successive eliminations build your combo
   multiplier. Let the combo timer expire and the multiplier resets — so the
   game constantly asks: play safe, or push for the highlight reel?
3. **Pick upgrades between waves.** After each wave, choose 1 of 3 upgrades
   (speed, firepower, survivability, crit, regen, and more). Every run
   builds differently.
4. **Beat the daily seed.** The daily challenge uses a date-based seed, so
   every player faces the same waves on the same day. Compare scores fairly,
   then come back tomorrow for a new one.
5. **Climb the leaderboard.** Your best scores are saved locally and ranked,
   so a booth queue can compete on one machine and a solo player can chase
   their own ghost. The game-over screen shows your rank, callsign, date
   and the board with your run highlighted.

Scoring, exactly as implemented: chaser 100, strafer 150, shooter 200,
tank 300 — each multiplied by your combo multiplier (+0.5 per 5 chain,
capped at ×5; getting hit breaks the chain). Clearing a wave pays
150 + 50 × wave number, a repair cross pays +25, and surviving to 0:00
banks a bonus of 10 × remaining HP + 250 × waves reached.

## Controls

| Action | Mouse + keyboard | Booth (mouse only) | Keyboard only | Touch (mobile) |
|---|---|---|---|---|
| Move | `W` `A` `S` `D` (or arrow keys) | Move the mouse — the ship steers toward your cursor | `W` `A` `S` `D` | Left virtual joystick |
| Aim | Mouse pointer | Automatic — threat-weighted, shooters prioritised (gold ring) | Arrow keys (8-way aim) | Automatic — threat-weighted, same as booth |
| Fire | Left mouse button (hold), or `J` | Hold left mouse button | `Space` or `J` (hold) | Hold FIRE button |
| Dash / dodge | `Shift` or right mouse button | Double-click (or right-click) | `Shift` | DASH button |
| Choose upgrade | Click a card, or `1` / `2` / `3` | Click a card | `1` / `2` / `3`, or `←` `→` + `Enter` | Tap a card |
| Pause | `P` or `Esc`, or Pause button | Pause button below the arena | `P` or `Esc` | Pause button below the arena |
| Restart / menu | Buttons, or `Enter` on the game-over screen | Click the buttons | `Enter` (run it back) | Tap the buttons |
| Toggle booth mode | `B` or the Booth button | `B` or the Booth button | — | Booth button |
| Mute | `M` or Sound button | Sound button | `M` | Sound button |

**Booth mode** is the walk-up-and-play mode the category asks for: toggle
it with `B`, the **Booth / mouse-only** button, or `?booth` in the URL, and the entire loop —
menu, briefing, steering, firing, dashing, upgrade picks, pause, restart —
works with nothing but a mouse. The ship eases toward your cursor (with a
deadzone so it settles instead of jittering), aim is threat-weighted
(shooters prioritised — see Accessibility), and a full session (briefing + 90-second round + score screen)
stays well under three minutes, then resets cleanly for the next player.

Keyboard-only play is equally first-class (`K` toggles it): menus,
upgrades, pause and restart are all playable without touching the mouse.
Booth and keyboard-only aim exclude each other; touch controls are
designed for phones and booth tablets alike.

## Features

- **90-second clutch rounds** — short enough for a booth queue, tense enough
  to replay immediately.
- **Escalating waves** with distinct enemy behaviours that force movement,
  not camping.
- **Combo system** — chain eliminations to raise your score multiplier;
  risk/reward is the core decision every few seconds.
- **Between-wave upgrades** — pick 1 of 3, build a different loadout every
  run.
- **Daily seed challenge** — same waves for everyone, every day; built for
  friendly rivalry.
- **Local leaderboard** — best scores persist on the device (no account, no
  server, works offline at a booth).
- **Booth / mouse-only mode** — one-click quick start, cursor steering,
  threat-weighted auto-aim lock-on (shooters prioritised, partial
  target lead), hold-to-fire, double-click
  dash; the whole loop needs no keyboard. An idle booth resets itself
  (upgrade auto-pick, game-over returns to menu) for the next player.
- **Game juice** — screen shake, hit flashes, particles, hit-stop
  slow-motion on big kills, and synthesised sound effects (no audio
  files), all calmed by the reduced-motion toggle.
- **Accessibility options** — see below.
- **Mobile touch support** — virtual joystick to move, hold FIRE and
  the ship auto-aims threat-weighted, shooters prioritised (same
  targeting as booth mode);
  DASH button for dodging. There is no separate touch aim stick.
- **Zero install** — one HTML file. Double-click it, or open the hosted
  version. No build step, no dependencies, no tracking.

## Accessibility

A booth game has to work for whoever walks up to it, so accessibility is a
feature, not a patch:

- **Booth / mouse-only mode** (`B`) and **keyboard-only mode** (`K`) — pick
  whichever input you have; both cover the full game loop.
- **Reduced motion toggle** (honours `prefers-reduced-motion` by default)
  to calm screen shake, particles, hit-stop and flashing.
- **Colourblind palette toggle** — and even without it, enemies differ by
  shape (triangle / diamond / pentagon / hexagon) as well as colour,
  never colour alone.
- **Threat-weighted auto-aim** in booth and touch modes, so first-time
  players can focus on positioning and combos while veterans chase the
  daily seed. Exactly as implemented: spawn-telegraphing enemies are
  skipped, a shooter's distance counts ×0.55 (so shooters are
  prioritised over somewhat nearer enemies, but a very close chaser
  still wins), other enemies count at face value, and the aim leads
  the target by 0.9 × bullet travel time.
- **Readable text** — large type, clear contrast, no information conveyed by
  sound alone; mute is always one key away.
- **No time pressure in menus** — upgrade choices wait for you (booth
  mode excepted: it auto-picks after 15 s so an abandoned booth resets);
  only the arena is on the clock.
- **Spawn telegraphs** — enemies ring in for 0.45 s before they can hurt
  or be hurt, so nothing ever appears on top of you unfairly.

## Tech

- **Single-file web game**: HTML + CSS + JavaScript in one file, rendered on
  `<canvas>`. No frameworks, no build tools, no external assets to load.
- **Runs from `file://`** — double-click and play, fully offline — and is
  equally at home hosted on **GitHub Pages**.
- **Seeded RNG streams** (wave / upgrade / combat / FX, derived from one
  run seed) drive the daily challenge: players on the same local date share the same seed and RNG streams, so wave composition and upgrade offers follow the same sequence (exact spawn positions can differ with player position), and firing, crits or
  particle effects can never shift them.
- **Local storage** keeps the leaderboard (top 10, validated on load) and
  settings on-device; nothing is sent anywhere. The game makes no network
  requests and loads no external assets.
- **Performance governor** — frame-time EMA trims particles and canvas
  DPR on weak booth hardware; arena background is prerendered, entities
  are pooled, HUD writes are cached.
- **Tests**: `node --test tests/*.test.mjs` — 38 logic tests (seeded RNG
  streams, daily seed, combo/scoring, wave escalation/threat, booth
  steering, swept bullet collision, auto-aim targeting, quality tiers,
  callsign/leaderboard validation, `?booth` param, viewport mapping,
  and boot regression tests that fail if DOM init throws), no
  dependencies. Balance is bot-simulated headlessly:
  `node tools/playtest-sim.mjs --runs 200` (see
  [`docs/BALANCE.md`](docs/BALANCE.md)). Screenshots (13 December 2026
  build, see the caption under the gameplay shot above) live in
  [`docs/`](docs/).
- Designed and built with AI assistance and directed by a human; balance is bot-simulated and a human booth playtest is still pending (see docs/BALANCE.md).
- **JetBrains project files**: `.idea/runConfigurations/` (logic tests,
  playtest sim, local server) and `.junie/guidelines.md` are committed so
  the project opens ready to run in WebStorm / IntelliJ IDEA. Honest
  note: these files were prepared for that workflow; claims about
  day-to-day JetBrains tool use belong in the submission write-up only
  where they actually happened, and nothing here fabricates them.

## Run it

**Option 1 — just open it (offline):**

1. Download or clone this repository.
2. Open `index.html` in any modern browser. That's it.

**Option 2 — hosted version:**

Play at: https://lunizura.github.io/clutch-protocol/

**Option 3 — local server (optional, for development):**

```bash
# from the project folder, any static server works, e.g.:
python3 -m http.server 8000
# then visit http://localhost:8000
```

No installation, no dependencies, no account required in any mode.

## About the builder

Made by Muhammad Izzul Islam (Izu), a first-semester Computer Science student at Universitas
Sebelas Maret (UNS), Indonesia — who, full disclosure, came into this
hackathon knowing neither VALORANT nor League of Legends. That's exactly why
CLUTCH PROTOCOL is built the way it is: the clutch moment is universal even
if you've never watched a match, and a great booth game should welcome the
curious passer-by, not just the hardcore fan.

## Licence & trademarks

MIT — see [`LICENSE`](LICENSE). Original code and art. This is an
unofficial fan-made hackathon entry; it is
not affiliated with or endorsed by Cloud9, JetBrains, Riot Games, or any
esports organisation, and it contains no third-party logos or trademark
assets. The blue/white visual identity is an original design inspired by
esports stage lighting.
