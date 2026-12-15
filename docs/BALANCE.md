# CLUTCH PROTOCOL — balance playtest (headless bot simulation)

## 15 December 2026 pass (current build)

The 13 Dec build was far too easy: bot clutch (survive 90 s) rates were
novice 92% / average 100% / skilled 100% / booth 100% (200 runs/policy),
the skilled bot scored *below* the average bot, dashes were nearly
unused (median 0–2), and several upgrades (regen, velocity, repair,
speed) were near-dead picks for sensible players.

This pass retuned for a real fail state while protecting booth/novice
players, and fixed two sim-fidelity bugs found along the way (stale
line-of-sight checks made bots hold fire for whole decision intervals;
near-zero aim error is worse than moderate error against strafing
targets with imperfect lead, so the skilled policy keeps a realistic
aim sigma). Game changes: denser late waves (7/9/11/15/19/23/27…),
faster spawns, stronger per-wave speed/damage scaling with a gentle
first two waves, faster/tougher contact enemies, earlier second tank,
shooter bullets 15 dmg at 315 px/s, player speed 278 and dash cooldown
1.35 s, post-hit invulnerability 0.7 s, booth/touch auto-aim now
threat-weighted (a shooter's distance counts ×0.55, other enemies at
face value) with 0.9 target lead and spawn telegraphs skipped, and buffs to the dead upgrades (pierce +8% damage,
servo legs +15 HP, crit 22%, regen 1.9 HP/s, rail coils +18% damage,
repair 70, hull +30/+50). RNG is split into wave/upgrade/combat/FX
streams, mirrored in the sim, so spawns and offers are seed-identical
for every player.

Result (`node tools/playtest-sim.mjs --runs 400 --seed 1`):

| Policy | Clutch | Score median | Kills | Damage taken | Dashes |
|---|---|---|---|---|---|
| Novice | 10% | 9,525 | 53 | 181 | 2 |
| Average | 67% | 41,500 | 116 | 118 | 6 |
| Skilled | 73% | 41,970 | 115 | 98 | 9 |
| Booth (mouse-only) | 45% | 21,775 | 83 | 159 | 1 |

Skilled and booth land in the 45–75% target band, novice is lower
(median survival 66 s, wave 5 — a first-timer still gets a full-feeling
round), skilled out-scores average, every upgrade is picked by every
policy (0.1–1.9 picks/run), and dashing is genuinely necessary at
higher waves for keyboard play. Bots kite near-optimally, so human
clutch rates will be lower than these numbers; a human playtest is
still needed before calling difficulty final.

<details>
<summary><strong>13 December 2026 pass (superseded — history only).</strong>
Its constants, auto-aim description (nearest target, no/partial lead)
and conclusions are superseded by the 15 December section above; do
not read numbers below as describing the current build. Kept collapsed
so the tuning trail stays auditable without competing with the current
results. Click to expand.</summary>

---

Bot-simulated balance pass over `index.html`, run 2026-12-13. The baseline
below is the pre-tuning game; recommendations were proposals with simulated
expected effects, reproducible via `--set` overrides.

> **Applied 13 Dec 2026 (polish pass):** booth/touch auto-aim partial lead
> 0.6, tank HP 210→175, hpScale 0.18→0.15/wave, spawn intervals ~×0.9,
> combo window 3.5→2.8 s, shooter interval ×1.15 (accessibility offset),
> dead-upgrade rebalance (Rail Coils +10% damage, crit 12→16%, regen
> 0.9→1.4 HP/s, repair 45→60, Servo Legs really cuts dash cooldown).
> Sim mirrored constants updated to match. Post-tuning re-run
> (`--runs 100 --seed 1`): clutch novice 93% / average 100% / skilled 100% /
> booth 100% (pre-tuning 100-seed: 82/100/100/96%), score median
> 12,975 / 28,300 / 25,975 / 23,385 (was 12,740 / 27,550 / 27,275 / 18,795),
> kills median 61/86/85/86, best combo 14/33/34/27, tank kill time
> 9.2/8.2/9.0/5.6 s. Booth is now near keyboard-competitive and novice
> survival improved despite denser spawns, thanks to the shooter offset.

## TL;DR

- **Survival is too easy; score is the real game.** Average and skilled bots
  clutch (survive 90 s) ~100% of rounds and take a median 13–14 damage all
  round. Even the novice bot clutches 85% and the booth mouse-only bot 95%.
  For a walk-up booth demo that feel-good curve is arguably right; for
  repeat keyboard play there is almost no fail state to learn against.
- **Shooter bullets are the only real threat** (63–99% of all damage taken,
  depending on policy). Contact damage is nearly irrelevant (0.1–0.8 hits per
  round) because the player (262 px/s) is ~2× faster than every chaser.
- **The tank is a sponge:** 22–25% of all player damage goes into tanks,
  each tank lives a median 7–10 s from spawn, and wave 4's HP pool doubles
  vs wave 3 (447 → 875) mostly because of the first 323 HP tank.
- **Combo is very attainable:** average/skilled median best chain is 39–40
  (×5 cap is 40), reached in ~half of rounds; they spend ~51–54 s of the
  round at ×2 or better. The 3.5 s window plus the combo timer freezing on
  the upgrade screen makes chains hard to drop except by getting hit.
- **Pacing:** waves 1–3 are spawn-bound (9–16 s), waves 4–6 are DPS-bound
  (~16–21 s), wave 7 is rarely cleared before the clock ends and wave 8 is
  essentially never seen (≤4% of rounds). Dead time is small (~3 s/round
  with nothing alive); `maxAlive` never binds (spawn-blocked time = 0).
- **Upgrades:** Split Barrel (multi) and Heavy Rounds (damage) dominate;
  Rail Coils (velocity), Nanobot Weave (regen) and Emergency Repair are
  near-dead picks for sensible players. Forcing pierce/speed/regen/velocity
  whenever offered costs ~12–15% score vs sensible choice.
- **Booth auto-aim has no target lead**, which is the single biggest booth
  handicap: adding 0.6× bullet-travel-time lead in simulation raised booth
  median score 18,795 → 22,705 (+21%), kills 71 → 76, median wave 6 → 7.

## How to run

```sh
node tools/playtest-sim.mjs --runs 200 --seed 1        # baseline table below (~20 s)
node tools/playtest-sim.mjs --upgrade-impact --runs 100 --seed 1
node tools/playtest-sim.mjs --runs 100 --seed 1 --set tankHp=175,comboWindow=2.8
node tools/playtest-sim.mjs --help                     # all flags / --set keys
node tools/playtest-sim.mjs --runs 200 --seed 1 --json # machine-readable
```

Deterministic: same flags ⇒ identical output (verified by diffing two runs).
Run *i* uses seed `base+i`, paired across policies. Default dt = 1/30 with
segment-vs-circle bullet collision (no tunnelling artefacts).

## Method and fidelity

`tools/playtest-sim.mjs` re-implements combat headlessly, with three tiers
of fidelity to `index.html`:

| Tier | What | Sync risk |
|---|---|---|
| **Imported** at runtime (script extracted, run in a `vm` with no DOM, like `tests/game.test.mjs`) | `mulberry32`, `waveConfig`, `scoreForKill`, `comboMultiplier`, `boothSteerVector` | none — wave composition/scaling, scoring, combo and booth steering cannot drift |
| **Parsed** at runtime (regex, hard-fail if missing) | arena 960×600, `ROUND_SECONDS` 90, `COMBO_WINDOW` 3.5, `ENEMY_TYPES` (chaser 30 HP/128 spd/12 dmg, strafer 26/152/10, shooter 36/104/8, tank 210/56/24), `OBSTACLES`, player base stats from `resetPlayer()` (100 HP, 262 spd, 12 dmg, 6 shots/s, 640 bullet speed) | low — a rename breaks the sim loudly, not silently |
| **Mirrored** by hand in `MIRRORED` / `UPGRADES` (closures in the DOM game can't be imported) | enemy steering bands, shooter cadence 1.7–2.6 s / bullet 340 px/s / lead 0.55, contact cooldown 0.8 s, hurt invulnerability 0.55 s + combo reset, dash 0.16 s / 1.6 s CD / ×3.1 speed, bullet life 1.15 s, multishot fan 0.24 rad, pickup drops 9%/85% tank, heal 14, wave-clear bonus 150+50·wave, survival bonus 10·HP+250·wave, all 10 upgrades (ids/caps/effects) | **real** — retuning any of these in `index.html` without updating the sim silently measures the old game. Each constant in the sim cites the identifier to search for. |

Simplifications: no particles/hit-stop/screen-shake (hit-stop freezes the
real clock 0.045–0.07 s per hit/tank-kill, so real rounds run a hair longer
in wall-clock); upgrade choice is instantaneous (the real clock is frozen on
that screen anyway, including the combo timer — see findings).

### Bot policies

Skill models, not solvers. Keyboard bots move 8-way (WASD) via a
potential-field kite (flee + orbit + wall awareness + preferred range),
with per-policy reaction interval, gaussian aim error, target leading,
fire discipline, dash use and upgrade choice:

| Policy | Reaction | Aim σ | Lead | Movement | Dash | Upgrades |
|---|---|---|---|---|---|---|
| novice | 0.35 s | 0.09 rad, stale aim point | none | flees nearest enemy only, runs at target, sometimes stands and aims, 72% speed use | 18% per danger episode | random |
| average | 0.18 s | 0.05 rad | 0.5× travel | full-field kite, ~255 px preferred range, ebullet dodging | 75% | sensible heuristic |
| skilled | 0.12 s | 0.012 rad | 0.65× travel | same kite, predictive flee, focus-fire stickiness | 92% | value-optimised heuristic |
| booth | 0.25 s cursor re-aim | game auto-aim (nearest, **no lead**) | none | cursor placed along desired heading (800 px/s cursor, 42 px placement error), ship chases it via the real `boothSteerVector` | 30%, +0.35 s double-click delay | 65% sensible / 35% random |

**Caveats.** Potential-field kiting is stronger and more tireless than a
typical human's pathing, so clutch rates are best read as upper bounds and
paired comparisons (policy vs policy, tuning vs tuning, same seeds) as the
robust output. Average and skilled bots end up close on score (skilled
takes less damage and dodges more ebullets, 7% vs 12% hit rate, but does
not out-score average by much) — partly bot calibration, partly a real
signal that score expression saturates once kiting is competent and the
remaining variance is upgrade luck. A 60 Hz spot-check
(`--dt 0.0166667`, 50 runs) gave the same picture (98% clutch both).

## Baseline results — 200 rounds/policy, seeds 1–200

Exact command: `node tools/playtest-sim.mjs --runs 200 --seed 1`

| Metric (median unless noted) | novice | average | skilled | booth |
|---|---:|---:|---:|---:|
| Clutch (survive 90 s) | 85% | ~100% | ~100% | 95% |
| Survival p10 | 85.7 s | 90 s | 90 s | 90 s |
| Wave reached / cleared | 6 / 5 | 7 / 6 | 7 / 6 | 6 / 5 |
| Score p10 / median / p90 | 8,925 / 12,675 / 17,220 | 19,995 / 29,725 / 49,350 | 18,235 / 27,195 / 42,700 | 12,050 / 18,960 / 29,545 |
| Kills | 55 | 77 | 75 | 71 |
| Damage taken | 108 | 14 | 13 | 62 |
| HP left on win | 66 | 100 | 100 | 91 |
| Accuracy (all projectiles) | 38% | 37% | 37% | 33% |
| Best combo | 16 | 40 | 39 | 24 |
| Rounds with combo ≥10 / ≥20 / ≥40 | 91% / 27% / 1% | 100% / 97% / 52% | 99% / 92% / 46% | 100% / 68% / 10% |
| Time at combo ×2+ | 12.2 s | 53.5 s | 50.9 s | 29.4 s |
| Dead time (nothing alive) | 2.2 s | 3.0 s | 3.3 s | 3.5 s |
| Dashes per round | 0 | 2 | 2 | 0 |
| Tank spawn→death | 9.9 s | 9.3 s | 10.3 s | 7.1 s |
| Shooter shots / round, ebullet hit rate | 25.6, 29% | 8.8, 12% | 11.8, 7% | 20.4, 26% |
| Contact hits / round | 0.8 | 0.4 | 0.3 | 0.1 |

Damage taken by source: shooter bullets are 87% (novice), 64% (average),
63% (skilled) and **99% (booth)** of all damage; tank contact is most of
the rest for keyboard bots. Player damage dealt: chasers ~50%, **tanks
22–25%**, strafers 14%, shooters 9–12%.

### Wave pacing (reached % / cleared % / median clear seconds)

| Wave | Composition (C/St/Sh/T) | Wave HP | Spawn span | novice | average | skilled | booth |
|---|---|---:|---:|---|---|---|---|
| 1 | 7/0/0/0 | 210 | 6.7 s | 100/100/9.3 | 100/100/9.0 | 100/99/8.7 | 100/100/8.7 |
| 2 | 7/2/0/0 | 307 | 8.1 s | 100/100/14.2 | 100/100/11.3 | 99/99/11.1 | 100/100/12.5 |
| 3 | 8/2/1/0 | 447 | 9.3 s | 100/100/16.3 | 100/100/13.3 | 99/99/13.1 | 100/99/14.0 |
| 4 | 7/3/2/1 | 875 | 10.1 s | 100/97/20.8 | 100/100/16.0 | 99/97/16.5 | 99/95/16.5 |
| 5 | 9/3/2/1 | 1,088 | 10.6 s | 97/59/19.8 | 100/100/16.3 | 97/97/16.9 | 95/86/16.7 |
| 6 | 9/4/3/1 | 1,312 | 10.8 s | 59/6/17.1 | 100/81/15.9 | 97/68/16.3 | 86/48/16.3 |
| 7 | 10/4/3/2 | 1,935 | 10.6 s | 6/0/— | 81/4/14.4 | 68/2/13.9 | 48/3/14.5 |
| 8 | 10/5/4/2 | 2,249 | 10.2 s | — | 4/0/— | 2/0/— | 3/0/— |

(Wave HP / spawn span computed from the imported `waveConfig` + parsed
enemy HP; spawn span = 0.35 s first-spawn delay + (total−1)·spawnInterval.)

## Findings

1. **Too easy to survive, at every skill level.** Median damage taken by
   average/skilled bots is 13–14 HP *per 90 s round* against 100 HP plus
   heals (median 3–4 repair crosses taken, hull/repair upgrades, regen).
   The HP economy is so forgiving that HP-left-on-win median is a full
   100 for both. Novice deaths (15%) happen late (p10 survival 85.7 s).
   If the design goal is a booth feel-good round, this is fine; if it is
   a clutch fantasy with tension, survival needs pressure that kiting
   alone doesn't erase.
2. **Shooter threat is the whole threat model — and it is skill-gated.**
   Ebullet hit rate falls 29% → 26% → 12% → 7% (novice/booth/average/
   skilled), and competent bots kill shooters fast enough that only
   ~9–12 shots are fired at them per round (vs ~21–26 at novice/booth).
   Buffing shooter bullet damage would mostly punish novices/booth;
   buffing contact damage would do almost nothing (≤0.8 hits/round).
3. **Tank sponge.** First tank (wave 4) is 323 HP — 37% of that wave's
   HP pool — when player DPS is still ~90–140. Tanks absorb ~a quarter
   of all damage dealt and live 7–10 s, during which they are mostly a
   slow area-denial object (56 px/s) rather than a threat. Booth bots
   actually kill tanks fastest (7.1 s) because auto-aim picks the
   nearest target and the tank closes; keyboard bots deprioritise it.
4. **Combo attainability is high and low-variance for competent play.**
   ×2 (chain 10) is reached in ~100% of average/skilled rounds, ×5
   (chain 40) in ~half. Two structural reasons: kill tempo (~0.85/s)
   vs the 3.5 s window, and the combo timer **freezing during the
   upgrade screen** (state `upgrade` skips the decay), so chains carry
   across waves. Getting hit is the only real chain-breaker, and
   competent bots are hit ~once a round. Score spread (p10→p90 ≈
   20k→49k for average) is therefore driven more by upgrade offers and
   chain luck than by survival.
5. **Pacing sags early, walls late.** Wave 1 takes ~9 s to clear 7
   chasers because spawns trickle over 6.7 s; wave 2 is the novice
   wall (14.2 s, first strafers). From wave 4 each wave is a ~16 s DPS
   check, so the round ends mid-wave-7 for most competent runs and
   wave 8+ content (2 tanks, 4 shooters) is decorative. `maxAlive`
   (12→26) exceeds wave totals until wave ~11, so it never binds —
   spawn-blocked time is 0.0 s for every policy.
6. **Dash is nearly vestigial.** Median 0–2 dashes/round; kiting at
   262 px/s already outruns everything, so dash is a panic button
   novices/booth visitors don't press. Relatedly, the Servo Legs
   upgrade *description* promises "faster dash recharge" but its
   `apply()` only raises move speed — description/effect mismatch.
7. **Upgrade pool has clear tiers and dead picks.** Sensible bots pick
   multi 1.6–1.8×/run and damage 1.6×/run, rate ~1×, hull ~0.6×, and
   velocity/regen/repair ~0× (repair is only offered when hurt, and
   hull usually dominates it). See the impact experiment below.
8. **Booth mode is playable but aim-handicapped.** 95% clutch and
   median wave 6 is a good walk-up result, but 99% of booth damage is
   shooter bullets (cursor steering + no dash + auto-aim that shoots
   where strafers/shooters *were*), and booth score/combo lag keyboard
   by ~35%. The handicap is aim, not steering.

### Upgrade impact experiment (average bot, 100 paired seeds)

`node tools/playtest-sim.mjs --upgrade-impact --runs 100 --seed 1` —
"prefer X whenever offered" vs sensible-choice baseline (score median
27,550, clutch 100%, damage taken median 14):

| Prefer | Score median | Δ vs baseline | Damage taken | Clutch |
|---|---:|---:|---:|---:|
| multi | 27,400 | −1% | 14 | 100% |
| damage | 26,925 | −2% | 14 | 100% |
| repair | 27,160 | −1% | 14 | 99% |
| rate | 26,800 | −3% | 22 | 100% |
| crit | 24,425 | −11% | 25 | 100% |
| velocity | 24,220 | −12% | 25 | 97% |
| hull | 23,935 | −13% | 25 | 100% |
| pierce | 23,765 | −14% | 25 | 97% |
| speed | 23,385 | −15% | 27 | 99% |
| regen | 23,375 | −15% | 26 | 99% |

Reading: the top tier (multi/damage/repair-when-hurt/rate) is roughly
interchangeable; everything else is a ~11–15% score tax when forced.
Note forcing any single upgrade can't beat sensible choice by
construction — the table measures the *cost of preferring* each one.

## Tuning experiments (100 rounds/policy, seeds 1–100, paired)

Baseline at 100 seeds for comparison: clutch 82/100/100/96%
(novice/average/skilled/booth), score median 12,740 / 27,550 / 27,275 /
18,795, kills 55 / 78 / 74 / 71, damage taken 109 / 14 / 13 / 65.

| Override (`--set …`) | Headline effect vs baseline |
|---|---|
| `tankHp=165` | Tank kill time 9.1→8.6 s (avg), score +12% avg / +5% skilled, booth clutch 96→99% and median wave 7, novice clutch 82→88%. Pure quality-of-life; slightly easier. |
| `hpScalePerWave=0.14,spawnIntervalScale=0.85` | Kills 78→87 avg / 74→85 skilled, score +20%, skilled out-scores average, damage taken avg 14→25 (skill expression appears). But novice clutch 82→74% (denser spawns), booth damage 65→85. |
| `comboWindow=2.6` | Best combo median 39→25 avg / 39→27 skilled, time at ×2+ 52→32 s, score −24%; skilled edges ahead of average. Novice combo 15→11. |
| `boothLead=0.6` (booth only) | Score 18,795→22,705 (+21%), kills 71→76, wave 6→7, combo 23→29, clutch 96→97%, damage unchanged. Full lead (`=1`) overshoots: score 19,230. |
| `playerSpeed=240` | Almost nothing for keyboard bots: clutch −0–2 pts, damage taken unchanged (booth damage rises, steering is harder). Player speed is not the lever. |
| `multiSpread=0.34` | Overshoots as a multi nerf: avg score −22%, skilled kills 74→59. Don't. |
| **Combined package** `tankHp=175,hpScalePerWave=0.15,spawnIntervalScale=0.9,comboWindow=2.8,boothLead=0.6` | Kills 59/85/84/82, score 12,355 / 26,325 / 26,850 / 21,660, clutch 78/100/100/99%, combo 14/32/36/26, tank kill 8.8/8.0/9.0/5.9 s, dead time ↓. Skilled > average on score/combo; booth nearly keyboard-competitive; novice clutch −4 pts is the cost. |
| Combined + `shooterIntervalScale=1.15` | Novice clutch back up (~90% in the earlier variant run), booth ~98%, at a small score/pressure cost for competent bots. The accessibility offset if novice/booth success matters more than keyboard tension. |

## Recommendations (not applied)

Priority order, each with its simulated expected effect:

1. **Booth auto-aim: add partial lead** — aim at
   `pos + vel · 0.6 · dist/bulletSpeed` in booth/touch auto-aim.
   Expected: booth score +~20%, +1 wave median, combo 23→29, no
   survival change. Biggest single booth improvement available.
2. **Tank HP 210 → 175** (keep damage/speed). Expected: tank
   spawn→death ~9–10 s → ~8–9 s, wave 4 stops doubling the HP pool,
   booth/novice clutch +~3 pts, small score lift. If tanks should
   threaten rather than soak, pair with a speed bump instead of HP —
   untested, would need a `tankSpeed` override added to the sim.
3. **Flatten HP scaling, densify spawns:** `hpScale` 0.18→0.15/wave
   and spawn intervals ×0.9 (e.g. base 1.05→0.95 s). Expected: waves
   clear faster, wave 7 becomes reachable-and-clearable, kills +~10%,
   competent bots take more damage (more skill expression), novice
   clutch −~4 pts unless offset by (6).
4. **Combo window 3.5 → 2.8 s**, and consider letting the combo timer
   decay (or halve) during the upgrade screen. Expected: best-chain
   median ~39→~32–36, ×5 becomes an achievement instead of a coin
   flip, score spread widens by skill rather than offer luck.
5. **Rebalance dead upgrades** (untested in sim — no overrides for
   these yet; add `--set` keys before/while implementing):
   Rail Coils also +10% damage; Weakpoint Scanner 12%→16% crit (or
   crits ×2.2); Nanobot Weave 0.9→1.4 HP/s; Emergency Repair 45→60 HP
   or +5 max HP; Servo Legs actually cut dash CD 1.6→1.25 s to match
   its description. Goal: every offer is a real choice; currently
   ~3 of 10 upgrades are filler.
6. **Optional accessibility offset:** shooter fire interval
   1.7–2.6 s → ×1.15. Expected: novice/booth clutch +~8–12 pts
   (shooter bullets are 87–99% of their damage), minor cost to
   keyboard tension. Use if (3)'s novice cost is unacceptable.
7. **Don't** buff contact damage or nerf player speed to create
   tension — simulation says both are near-no-ops (contact hits are
   too rare; `playerSpeed=240` changed almost nothing). Pressure has
   to come from density, shooter uptime, or arena denial.
8. **Decide what wave 7–8 are for.** Currently the clock, not the
   player, ends most competent rounds mid-wave-7. Either accept
   "survive to wave 7" as the clutch definition, or apply (2)+(3) so
   wave 7 clears and wave 8 is the finale. Also `maxAlive` can be
   deleted or lowered to ~14–18 if a real on-screen cap is wanted —
   today it never binds.

If the booth demo is the priority and keyboard tension is secondary,
ship only (1) + (2) + (5): booth gets markedly better, nothing gets
harder for walk-up players. The full package (1)–(4) is the
"repeat-play score chase" version.

</details>
