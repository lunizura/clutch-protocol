#!/usr/bin/env node
// CLUTCH PROTOCOL — headless balance playtest simulation.
//
//   node tools/playtest-sim.mjs [--runs 200] [--seed 1] [--policies novice,average,skilled,booth]
//                               [--dt 0.0333333] [--json] [--upgrade-impact]
//                               [--force-upgrade multi] [--set tankHp=165,boothLead=1]
//
// What this is: four bot policies play full 90-second rounds against a
// headless re-implementation of the combat in ../index.html, so balance
// questions (is it too easy/hard, where does pacing sag, is the tank a
// sponge, can anyone hold a combo) can be answered with numbers instead
// of vibes. Deterministic: same flags => same output, always.
//
// Fidelity strategy / sync risk
// ------------------------------
// * IMPORTED from index.html at runtime (extracted <script>, run in a vm
//   with no document, exactly like tests/game.test.mjs): mulberry32,
//   makeRngStreams, waveConfig, scoreForKill, comboMultiplier,
//   boothSteerVector, pickAutoAimTarget. Wave composition/scaling,
//   scoring, combo maths, RNG stream separation and booth/touch
//   auto-aim targeting therefore cannot drift.
// * PARSED from index.html at runtime (regex, hard-fail if not found):
//   arena W/H, ROUND_SECONDS, COMBO_WINDOW, ENEMY_TYPES (r/hp/speed/
//   damage), OBSTACLES, and the player base stats in resetPlayer().
// * MIRRORED by hand below (the DOM game keeps these inside closures, so
//   they cannot be imported): enemy steering formulas, shooter cadence /
//   bullet speed / lead, contact damage + cooldown, hurt invulnerability,
//   dash timing, bullet life/spread, pickup drop/heal, wave-clear and
//   survival bonuses, and the 10-upgrade pool (ids, caps, effects).
//   >>> If you retune any of those in index.html, update MIRRORED here
//   >>> or the sim silently measures the old game. Each constant cites
//   >>> where it lives in index.html (search the quoted identifier).
// * SIMPLIFIED on purpose: fixed dt (default 1/30) with segment-vs-circle
//   bullet collision (so dt does not cause tunnelling), no particles /
//   hit-stop / screen shake (cosmetic; hit-stop does freeze the real
//   clock for 0.045-0.07s per hit/kill, so real rounds are a hair
//   longer in wall-clock than simulated ones), upgrade choice is
//   instantaneous (the real clock is frozen on that screen anyway).
//
// Bots are skill models, not optimal solvers: reaction interval, aim
// error (gaussian, radians), target-leading, fire discipline, kiting
// quality, dash use and upgrade choice all vary by policy. Absolute
// numbers are therefore "a player roughly like this", while paired-seed
// comparisons between policies / tunings are the robust output.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const args = {
    runs: 200, seed: 1, policies: ['novice', 'average', 'skilled', 'booth'],
    dt: 1 / 30, json: false, upgradeImpact: false, forceUpgrade: null,
    set: {}, index: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`);
      return argv[++i];
    };
    if (a === '--runs') args.runs = Number(next());
    else if (a === '--seed') args.seed = Number(next()) >>> 0;
    else if (a === '--policies') args.policies = next().split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--dt') args.dt = Number(next());
    else if (a === '--json') args.json = true;
    else if (a === '--upgrade-impact') args.upgradeImpact = true;
    else if (a === '--force-upgrade') args.forceUpgrade = next();
    else if (a === '--index') args.index = next();
    else if (a === '--set') {
      for (const pair of next().split(',')) {
        const [k, v] = pair.split('=');
        if (!k || v === undefined || Number.isNaN(Number(v))) throw new Error(`bad --set pair: ${pair}`);
        args.set[k.trim()] = Number(v);
      }
    } else if (a === '--help' || a === '-h') {
      console.log(`Usage: node tools/playtest-sim.mjs [options]
  --runs N            rounds per policy (default 200)
  --seed N            base seed; run i uses seed+i, paired across policies (default 1)
  --policies a,b      subset of novice,average,skilled,booth
  --dt S              fixed timestep seconds (default 1/30)
  --json              machine-readable output instead of tables
  --upgrade-impact    paired experiment: average bot forced to prefer each
                      upgrade whenever offered, vs sensible-choice baseline
  --force-upgrade ID  force this upgrade id whenever offered (all policies)
  --set k=v,...       hypothetical tuning overrides (does NOT edit index.html):
                      playerHp playerSpeed playerDamage fireRate bulletSpeed
                      chaserHp straferHp shooterHp tankHp contactDamageScale
                      hpScalePerWave speedScalePerWave damageScalePerWave
                      spawnIntervalScale comboWindow shooterBulletDamage
                      shooterIntervalScale boothLead (0..1, fraction of full lead) multiSpread`);
      process.exit(0);
    } else throw new Error(`unknown argument: ${a} (try --help)`);
  }
  if (!Number.isInteger(args.runs) || args.runs < 1) throw new Error('--runs must be a positive integer');
  if (!(args.dt > 0 && args.dt <= 0.1)) throw new Error('--dt must be in (0, 0.1]');
  return args;
}

// ---------------------------------------------------------------------------
// Load ClutchLogic + parse constants out of index.html
// ---------------------------------------------------------------------------

const here = dirname(fileURLToPath(import.meta.url));

function loadGame(indexPath) {
  const html = readFileSync(indexPath, 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  if (!scripts.length) throw new Error(`no inline <script> found in ${indexPath}`);
  const sandbox = { console };
  vm.createContext(sandbox);
  for (const src of scripts) vm.runInContext(src, sandbox, { filename: 'index.html<script>' });
  const Logic = sandbox.ClutchLogic;
  if (!Logic || typeof Logic.waveConfig !== 'function') {
    throw new Error('ClutchLogic not exported by index.html script');
  }

  const must = (re, what) => {
    const m = html.match(re);
    if (!m) throw new Error(`could not parse ${what} from index.html — sim constants out of sync?`);
    return m;
  };
  const num = (re, what) => Number(must(re, what)[1]);

  const enemyTypes = {};
  for (const type of ['chaser', 'strafer', 'shooter', 'tank']) {
    const m = must(new RegExp(
      `${type}:\\s*\\{\\s*r:\\s*([\\d.]+),\\s*hp:\\s*([\\d.]+),\\s*speed:\\s*([\\d.]+),\\s*damage:\\s*([\\d.]+)`),
      `ENEMY_TYPES.${type}`);
    enemyTypes[type] = { r: +m[1], hp: +m[2], speed: +m[3], damage: +m[4] };
  }
  const obstacles = [...must(/var OBSTACLES = \[([\s\S]*?)\];/, 'OBSTACLES')[1]
    .matchAll(/\{\s*x:\s*([\d.]+),\s*y:\s*([\d.]+),\s*w:\s*([\d.]+),\s*h:\s*([\d.]+)\s*\}/g)]
    .map(m => ({ x: +m[1], y: +m[2], w: +m[3], h: +m[4] }));
  if (!obstacles.length) throw new Error('OBSTACLES parsed as empty');

  // resetPlayer() assignments are the authoritative base stats.
  const reset = must(/function resetPlayer\(\) \{([\s\S]*?)\n  \}/, 'resetPlayer')[1];
  const pnum = (field) => {
    const m = reset.match(new RegExp(`player\\.${field} = ([\\d.]+)`));
    if (!m) throw new Error(`could not parse player.${field} from resetPlayer()`);
    return Number(m[1]);
  };

  return {
    Logic,
    W: num(/var W = (\d+), H = \d+/, 'arena W'),
    H: num(/var W = \d+, H = (\d+)/, 'arena H'),
    roundSeconds: num(/var ROUND_SECONDS = ([\d.]+)/, 'ROUND_SECONDS'),
    comboWindow: num(/var COMBO_WINDOW = ([\d.]+)/, 'COMBO_WINDOW'),
    enemyTypes,
    obstacles,
    playerBase: {
      maxHp: pnum('maxHp'), hp: pnum('hp'), speed: pnum('speed'),
      fireRate: pnum('fireRate'), damage: pnum('damage'),
      bulletSpeed: pnum('bulletSpeed'), multishot: pnum('multishot'),
      pierce: pnum('pierce'), critChance: pnum('critChance'),
      regen: pnum('regen'), magnet: pnum('magnet'),
      r: 15,                       // MIRRORED: `r: 15` in the player object literal
      startX: 0.5, startYOffset: 120, // MIRRORED: x = W/2, y = H/2 + 120 in resetPlayer()
    },
  };
}

// MIRRORED constants — search index.html for the quoted identifier to verify.
const MIRRORED = {
  wall: 26,                 // clampToArena: 26 + r .. W-26-r
  spawnEdgeInset: 44,       // spawnEnemy edge positions
  spawnMinPlayerDist: 230,  // spawnEnemy rejection sampling (10 tries)
  spawnIn: 0.45,            // spawnEnemy telegraph: harmless + unhittable
  firstSpawnDelay: 0.35,    // nextWave: G.spawnTimer = 0.35
  enemySpeedJitter: 0.1,    // spawnEnemy: speed * (0.9 + rng*0.2)
  shooterFirstShot: [1.1, 2.3],   // spawnEnemy: shootCd = 1.1 + rng*1.2
  shooterInterval: [1.705, 2.585], // updateEnemies: (1.55 + rng*0.8) * 1.1
  shooterRange: 460,              // updateEnemies: d < 460
  shooterKeepBand: [230, 300],    // updateEnemies: keep = d>300 ? 1 : d<230 ? -1 : 0
  shooterStrafe: 0.45,
  straferBand: [150, 210],        // updateEnemies: want = d>210 ? 1 : d<150 ? -0.8 : 0
  straferWobble: 0.55,            // sin(elapsed*3.2 + phase) * 0.55
  straferFlipRate: 0.25,          // rng() < dt*0.25 flips strafeDir
  enemySteerRate: 4.5, tankSteerRate: 2.2,  // 1-exp(-rate*dt)
  ebulletSpeed: 315, ebulletLife: 2.4, ebulletR: 5,
  ebulletDamage: 15,             // * waveCfg.damageScale (NOT ENEMY_TYPES.shooter.damage)
  ebulletLead: 0.55,             // lead = clamp(d/340,0,0.8)*0.55
  ebulletSpread: 0.07,           // +/- 0.035 rad
  contactCooldown: 0.6,          // per-enemy contactCd
  contactKnockback: 160,
  hurtInvuln: 0.7,              // hurtPlayer: invuln = 0.55, combo reset
  playerAccelRate: 14,           // 1-exp(-14*dt)
  dashTime: 0.16, dashCooldown: 1.35, dashSpeedMult: 3.1,
  bulletLife: 1.15, bulletR: 4,
  bulletJitter: 0.012,           // firePlayer: (rng-0.5)*0.012 rad
  multiSpread: 0.30,             // total fan across multishot projectiles
  bulletKnockback: 90, tankBulletKnockback: 14,
  knockbackDecayRate: 8,
  pickupDropChance: 0.09, tankPickupDropChance: 0.85,
  pickupLife: 9, pickupHeal: 16, pickupScore: 25, pickupPullSpeed: 320,
  waveClearBonus: (wave) => 150 + wave * 50,
  survivalBonus: (hp, wave) => Math.round(hp) * 10 + wave * 250,
};

// MIRRORED upgrade pool — ids/caps/effects from `var UPGRADES` in index.html.
// Servo Legs also cuts dash cooldown (mirrored via p.dashCdMax if present).
const UPGRADES = [
  { id: 'damage',   ok: p => true,                    apply: p => { p.damage *= 1.3; } },
  { id: 'rate',     ok: p => p.fireRate < 16,         apply: p => { p.fireRate *= 1.22; } },
  { id: 'multi',    ok: p => p.multishot < 5,         apply: p => { p.multishot += 1; } },
  { id: 'pierce',   ok: p => p.pierce < 4,            apply: p => { p.pierce += 1; p.damage *= 1.08; } },
  { id: 'speed',    ok: p => p.speed < 430,           apply: p => { p.speed *= 1.14; p.dashCdMax = Math.max(0.85, (p.dashCdMax||1.35) * 0.75); p.maxHp += 15; p.hp = Math.min(p.maxHp, p.hp + 15); } },
  { id: 'hull',     ok: p => true,                    apply: p => { p.maxHp += 30; p.hp = Math.min(p.maxHp, p.hp + 50); } },
  { id: 'crit',     ok: p => p.critChance < 0.7,      apply: p => { p.critChance += 0.22; } },
  { id: 'regen',    ok: p => p.regen < 5.8,           apply: p => { p.regen += 1.9; p.magnet += 80; } },
  { id: 'velocity', ok: p => p.bulletSpeed < 1150,    apply: p => { p.bulletSpeed *= 1.30; p.damage *= 1.18; } },
  { id: 'repair',   ok: p => p.hp < p.maxHp,          apply: p => { p.hp = Math.min(p.maxHp, p.hp + 70); } },
];

// ---------------------------------------------------------------------------
// Bot policies
// ---------------------------------------------------------------------------

const POLICIES = {
  novice: {
    label: 'Novice (first rounds, WASD+mouse)',
    reaction: 0.35,        // s between movement/target decisions
    aimSigma: 0.09,        // gaussian aim error, rad
    lead: 0,               // aims at where the target is, not will be
    staleAim: true,        // aim point only refreshes on decision ticks
    fireRange: Infinity,   // holds fire whenever anything is alive
    losCheck: false,
    fleeRadius: 240, preferredRange: null, orbit: 0.15, fleeCount: 1,
    wallAwareness: 0.35, speedUse: 0.78, moveNoise: 0.35, quantize8Way: true,
    dashRadius: 84, dashProb: 0.32, dashDelay: 0,
    pickupHpBelow: 0,      // never detours for repair crosses
    targetMode: 'nearest', upgradeMode: 'random',
  },
  average: {
    label: 'Average (kiting, decent aim)',
    reaction: 0.18, aimSigma: 0.055, lead: 0.45, staleAim: false,
    fireRange: 640, losCheck: true,
    fleeRadius: 270, preferredRange: 255, orbit: 0.55, fleeCount: Infinity,
    wallAwareness: 0.8, speedUse: 0.95, moveNoise: 0.12, quantize8Way: true,
    dashRadius: 100, dashProb: 0.75, dashDelay: 0,
    pickupHpBelow: 55,
    targetMode: 'threat', upgradeMode: 'sensible', targetStickiness: 0.35,
  },
  skilled: {
    label: 'Skilled (optimal kiting/priority)',
    reaction: 0.14, aimSigma: 0.045, lead: 0.5, staleAim: false,
    fireRange: 680, losCheck: true,
    fleeRadius: 270, preferredRange: 255, orbit: 0.55, fleeCount: Infinity,
    wallAwareness: 0.9, speedUse: 0.96, moveNoise: 0.06, quantize8Way: true,
    dashRadius: 112, dashProb: 0.95, dashDelay: 0,
    pickupHpBelow: 60,
    targetMode: 'threat', upgradeMode: 'best', targetStickiness: 0.5,
  },
  booth: {
    label: 'Booth mouse-only (auto-aim, cursor steering)',
    reaction: 0.25,        // cursor re-aim interval; cursor also speed-capped
    aimSigma: 0,           // game auto-aims (threat-weighted, 0.8 lead)
    lead: 0, staleAim: false,
    fireRange: Infinity,   // visitor holds click
    losCheck: false,
    fleeRadius: 270, preferredRange: 255, orbit: 0.5, fleeCount: 4,
    wallAwareness: 0.7, speedUse: 1.0, moveNoise: 0.1, quantize8Way: false,
    dashRadius: 88, dashProb: 0.3, dashDelay: 0.35, // double-click dash, if known
    pickupHpBelow: 50,
    targetMode: 'nearest', upgradeMode: 'booth', // mostly sensible, sometimes random
    cursorSpeed: 800,      // px/s the visitor's cursor travels
    cursorReach: 205,      // cursor placed this far along desired direction
    cursorError: 42,       // gaussian cursor placement error, px per axis
  },
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const clamp = (v, lo, hi) => v < lo ? lo : (v > hi ? hi : v);
function compact(arr) { // remove .dead in place, no allocation
  let w = 0;
  for (let i = 0; i < arr.length; i++) if (!arr[i].dead) arr[w++] = arr[i];
  arr.length = w;
  return arr;
}
const dist = (ax, ay, bx, by) => { const dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); };

function gauss(rng) { // Box-Muller, deterministic given rng
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

// Distance from point to segment (bullet tunnelling guard at coarse dt).
function segPointDist(x1, y1, x2, y2, px, py) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
  return dist(x1 + dx * t, y1 + dy * t, px, py);
}

function segmentBlocked(game, x1, y1, x2, y2) {
  // Sampled LOS vs obstacles (bot fire discipline only; bullets use exact test).
  const steps = Math.max(2, Math.ceil(dist(x1, y1, x2, y2) / 24));
  for (let i = 1; i < steps; i++) {
    const x = x1 + (x2 - x1) * i / steps, y = y1 + (y2 - y1) * i / steps;
    for (const r of game.obstacles) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Upgrade choice heuristics
// ---------------------------------------------------------------------------

function upgradeValue(id, p, wave, timeLeft, mode) {
  const hpFrac = p.hp / p.maxHp;
  switch (id) {
    case 'multi': // raw +100%/+50% DPS; fan spread wastes some side shots
      return 88 / p.multishot;
    case 'damage': return 30;
    case 'rate': return 22;
    case 'pierce': return (wave >= 3 ? 19 : 13);     // pierce + 8% damage; crowds make it pay
    case 'crit': return 20 / (1 + p.critChance);      // expected-DPS gain
    case 'hull': return hpFrac < 0.55 ? 50 : 19;
    case 'repair': return hpFrac < 0.35 ? 78 : (p.maxHp - p.hp) * 0.6;
    case 'regen': return hpFrac < 0.8 ? 24 : 13; // 1.9 HP/s is real sustain now
    case 'speed': return 19;                          // +14% speed, dash CD cut, +15 HP
    case 'velocity': return 19;                       // +18% damage is the point; speed is bonus
    default: return 0;
  }
}

function chooseUpgrade(policy, offers, p, wave, timeLeft, botRng, forceUpgrade) {
  if (forceUpgrade && offers.some(u => u.id === forceUpgrade)) {
    return offers.find(u => u.id === forceUpgrade);
  }
  const mode = policy.upgradeMode;
  if (mode === 'random') return offers[Math.floor(botRng() * offers.length)];
  if (mode === 'booth' && botRng() < 0.35) return offers[Math.floor(botRng() * offers.length)];
  // 'sensible' / 'best' / booth-sensible: highest heuristic value.
  let best = offers[0], bestV = -Infinity;
  for (const u of offers) {
    const v = upgradeValue(u.id, p, wave, timeLeft, mode);
    if (v > bestV) { bestV = v; best = u; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// One simulated round
// ---------------------------------------------------------------------------

function simulateRound(game, policyName, seed, opts) {
  const { Logic } = game;
  const policy = POLICIES[policyName];
  const tune = opts.set;
  const dt = opts.dt;
  const rngs = Logic.makeRngStreams(seed);               // game streams, as in index.html
  const rng = rngs.combat;                               // combat rolls (fire/crit/drops/behaviour)
  const botRng = Logic.mulberry32((seed ^ 0x9e3779b9) >>> 0); // bot decisions/aim

  const base = { ...game.playerBase };
  if (tune.playerHp !== undefined) { base.maxHp = tune.playerHp; base.hp = tune.playerHp; }
  if (tune.playerSpeed !== undefined) base.speed = tune.playerSpeed;
  if (tune.playerDamage !== undefined) base.damage = tune.playerDamage;
  if (tune.fireRate !== undefined) base.fireRate = tune.fireRate;
  if (tune.bulletSpeed !== undefined) base.bulletSpeed = tune.bulletSpeed;
  const comboWindow = tune.comboWindow !== undefined ? tune.comboWindow : game.comboWindow;

  const p = {
    ...base, x: game.W * base.startX, y: game.H / 2 + base.startYOffset,
    vx: 0, vy: 0, angle: -Math.PI / 2, fireCd: 0, dashCd: 0, dashCdMax: 1.35, dashTime: 0, invuln: 0,
  };

  const S = {
    policy: policyName, seed, won: false, survival: 0, wave: 0, score: 0,
    kills: 0, shots: 0, hits: 0, bestCombo: 0, damageTaken: 0,
    damageBySource: {}, damageDealtByType: {}, killsByType: {}, spawnedByType: {},
    tankKillTimes: [], shooterShots: 0, ebulletHits: 0, contactHits: 0,
    dashes: 0, pickupsTaken: 0, fireDistSum: 0, volleys: 0, upgradesPicked: [], hpLeft: 0, maxHpEnd: 0,
    waveDurations: {}, wavesCleared: 0, noAliveTime: 0, noTargetTime: 0,
    spawnBlockedTime: 0, timeMult2Plus: 0, firstDamageAt: null,
  };
  let combo = 0, comboTimer = 0, elapsed = 0;
  let enemies = [], bullets = [], ebullets = [], pickups = [];
  let spawnQueue = [], spawnTimer = 0, waveCfg = null, waveStart = 0;
  let nextId = 1;

  const steerNormal = 1 - Math.exp(-MIRRORED.enemySteerRate * dt);
  const steerTank = 1 - Math.exp(-MIRRORED.tankSteerRate * dt);
  const knockDecay = Math.exp(-MIRRORED.knockbackDecayRate * dt);
  const playerAccel = 1 - Math.exp(-MIRRORED.playerAccelRate * dt);
  const bot = {
    moveX: 0, moveY: 0, targetId: null, targetRef: null, aimX: p.x, aimY: p.y - 200,
    nextDecision: 0, orbitDir: botRng() < 0.5 ? -1 : 1,
    dashArmed: true, dashAt: null, cursorX: p.x, cursorY: p.y - 200,
    desiredCursorX: p.x, desiredCursorY: p.y - 200,
  };

  function effectiveWaveConfig(w) {
    const cfg = { ...Logic.waveConfig(w) };
    if (tune.hpScalePerWave !== undefined) cfg.hpScale = 1 + (w - 1) * tune.hpScalePerWave;
    if (tune.speedScalePerWave !== undefined) cfg.speedScale = Math.min(1.8, 1 + Math.max(0, w - 2) * tune.speedScalePerWave);
    if (tune.damageScalePerWave !== undefined) cfg.damageScale = 1 + Math.max(0, w - 2) * tune.damageScalePerWave;
    if (tune.spawnIntervalScale !== undefined) cfg.spawnInterval *= tune.spawnIntervalScale;
    return cfg;
  }

  function nextWave() {
    S.wave += 1;
    waveCfg = effectiveWaveConfig(S.wave);
    spawnQueue = [
      ...Array(waveCfg.chasers).fill('chaser'),
      ...Array(waveCfg.strafers).fill('strafer'),
      ...Array(waveCfg.shooters).fill('shooter'),
      ...Array(waveCfg.tanks).fill('tank'),
    ];
    for (let i = spawnQueue.length - 1; i > 0; i--) {  // Fisher-Yates, wave stream (as game)
      const j = Math.floor(rngs.wave() * (i + 1));
      [spawnQueue[i], spawnQueue[j]] = [spawnQueue[j], spawnQueue[i]];
    }
    spawnTimer = MIRRORED.firstSpawnDelay;
    waveStart = elapsed;
  }

  function spawnEnemy(type) {
    const t = { ...game.enemyTypes[type] };
    if (tune[`${type}Hp`] !== undefined) t.hp = tune[`${type}Hp`];
    let x = game.W / 2, y = 60, tries = 0;
    do {
      const edge = Math.floor(rngs.wave() * 4), inset = MIRRORED.spawnEdgeInset;
      if (edge === 0) { x = 40 + rngs.wave() * (game.W - 80); y = inset; }
      else if (edge === 1) { x = 40 + rngs.wave() * (game.W - 80); y = game.H - inset; }
      else if (edge === 2) { x = inset; y = 40 + rngs.wave() * (game.H - 80); }
      else { x = game.W - inset; y = 40 + rngs.wave() * (game.H - 80); }
      tries++;
    } while (dist(x, y, p.x, p.y) < MIRRORED.spawnMinPlayerDist && tries < 10);
    const e = {
      id: nextId++, type, x, y, vx: 0, vy: 0, r: t.r,
      hp: Math.round(t.hp * waveCfg.hpScale),
      speed: t.speed * waveCfg.speedScale * (1 - MIRRORED.enemySpeedJitter + rngs.wave() * 2 * MIRRORED.enemySpeedJitter),
      damage: t.damage * waveCfg.damageScale * (tune.contactDamageScale ?? 1),
      shootCd: MIRRORED.shooterFirstShot[0] + rngs.wave() * (MIRRORED.shooterFirstShot[1] - MIRRORED.shooterFirstShot[0]),
      strafeDir: rngs.wave() < 0.5 ? -1 : 1, phase: rngs.wave() * Math.PI * 2,
      contactCd: 0, kx: 0, ky: 0, spawnT: elapsed, spawnIn: MIRRORED.spawnIn, alive: true,
    };
    e.maxHp = e.hp;
    enemies.push(e);
    S.spawnedByType[type] = (S.spawnedByType[type] || 0) + 1;
  }

  function hurtPlayer(amount, source) {
    if (p.invuln > 0 || p.dashTime > 0) return false;
    p.hp -= amount;
    p.invuln = MIRRORED.hurtInvuln;
    combo = 0; comboTimer = 0;                          // hit breaks the chain (game rule)
    S.damageTaken += amount;
    S.damageBySource[source] = (S.damageBySource[source] || 0) + amount;
    if (S.firstDamageAt === null) S.firstDamageAt = elapsed;
    return true;
  }

  function killEnemy(e) {
    e.dead = true;
    S.kills++;
    S.killsByType[e.type] = (S.killsByType[e.type] || 0) + 1;
    if (e.type === 'tank') S.tankKillTimes.push(elapsed - e.spawnT);
    combo++; comboTimer = comboWindow;
    S.bestCombo = Math.max(S.bestCombo, combo);
    S.score += Logic.scoreForKill(e.type, combo);
    const dropChance = e.type === 'tank' ? MIRRORED.tankPickupDropChance : MIRRORED.pickupDropChance;
    if (rng() < dropChance) pickups.push({ x: e.x, y: e.y, life: MIRRORED.pickupLife });
  }

  function collideObstacles(o) {
    for (const r of game.obstacles) {
      const cx = clamp(o.x, r.x, r.x + r.w), cy = clamp(o.y, r.y, r.y + r.h);
      const dx = o.x - cx, dy = o.y - cy, d2 = dx * dx + dy * dy;
      if (d2 < o.r * o.r) {
        if (d2 < 0.0001) { o.y = r.y - o.r; continue; }
        const d = Math.sqrt(d2);
        o.x = cx + dx / d * o.r; o.y = cy + dy / d * o.r;
      }
    }
  }
  const clampArena = (o) => {
    o.x = clamp(o.x, MIRRORED.wall + o.r, game.W - MIRRORED.wall - o.r);
    o.y = clamp(o.y, MIRRORED.wall + o.r, game.H - MIRRORED.wall - o.r);
  };
  const pointInObstacle = (x, y) => game.obstacles.some(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);

  // --- bot brain ------------------------------------------------------------
  function pickTarget() {
    const live = enemies.filter(e => !(e.spawnIn > 0));
    if (!live.length) return null;
    if (policy.targetMode === 'nearest') {
      return live.reduce((a, e) => dist(p.x, p.y, e.x, e.y) < dist(p.x, p.y, a.x, a.y) ? e : a);
    }
    // threat/priority: shooters and fast closers first, tank last unless
    // alone or on top of the player; low-hp targets preferred (combo tempo).
    const weight = { shooter: 3.2, strafer: 1.7, chaser: 1.4, tank: 0.55 };
    let best = null, bestScore = -Infinity;
    for (const e of live) {
      const d = dist(p.x, p.y, e.x, e.y);
      let score = (weight[e.type] * 260) / (d + 90) + 140 / (e.hp + 30);
      if (policy.targetMode === 'priority') {
        // Score-optimal = average's tempo formula, tuned: a bit more
        // low-hp/shooter weight, finish-kill and imminent-contact bonuses,
        // tank deferred (not ignored) while others live.
        score = 320 / (d + 60) + (e.type === 'shooter' ? 0.7 : 0) + 60 / (e.hp + 30)
          + (e.hp <= p.damage ? 0.7 : 0)                  // finish kills, keep combo
          + (d < 130 && e.type !== 'tank' ? 1.2 : 0);     // imminent contact first
      } else { // average: mostly nearest, mild type awareness
        score = 320 / (d + 60) + (e.type === 'shooter' ? 0.7 : 0) + 60 / (e.hp + 30);
      }
      // Focus fire: switching targets spreads damage and delays kills,
      // so the current target gets a stickiness bonus (skilled > average).
      if (bot.targetRef && e.id === bot.targetRef.id && !e.dead) {
        score += policy.targetStickiness || 0;
      }
      if (score > bestScore) { bestScore = score; best = e; }
    }
    return best;
  }

  function decide() {
    const target = pickTarget();
    bot.targetId = target ? target.id : null;
    bot.targetRef = target;
    bot.losOk = !target || !policy.losCheck || !segmentBlocked(game, p.x, p.y, target.x, target.y);
    if (target) { bot.aimX = target.x; bot.aimY = target.y; }

    // Potential-field movement: flee weighted by proximity/threat, orbit
    // tangentially, respect walls, hold preferred range to the target.
    let mx = 0, my = 0;
    const threatW = { chaser: 1, strafer: 0.9, shooter: 0.45, tank: 1.5 };
    // Novice only reacts to the single nearest threat; booth visitor
    // tracks a few; average/skilled read the whole field.
    const active = enemies.filter(e => !(e.spawnIn > 0));
    const fleeFrom = policy.fleeCount === Infinity ? active
      : [...active].sort((a, b) => dist(p.x, p.y, a.x, a.y) - dist(p.x, p.y, b.x, b.y))
          .slice(0, policy.fleeCount);
    for (const e of fleeFrom) {
      // Skilled/average anticipate where a closer will be shortly.
      const look = policyName === 'skilled' ? 0.25 : policyName === 'average' ? 0.2 : 0;
      const ex = e.x + e.vx * look, ey = e.y + e.vy * look;
      const d = dist(p.x, p.y, ex, ey) || 1;
      if (d < policy.fleeRadius) {
        const w = threatW[e.type] * Math.pow(1 - d / policy.fleeRadius, 1.6) * 2.4;
        mx += (p.x - ex) / d * w; my += (p.y - ey) / d * w;
      }
    }
    if (target && policy.preferredRange) {
      const d = dist(p.x, p.y, target.x, target.y) || 1;
      const ux = (target.x - p.x) / d, uy = (target.y - p.y) / d;
      if (d > policy.preferredRange + 45) { mx += ux * 0.55; my += uy * 0.55; } // close to DPS range
      if (d < policy.preferredRange - 45) { mx -= ux * 0.4; my -= uy * 0.4; }
      mx += -uy * bot.orbitDir * policy.orbit;   // tangential kiting orbit
      my += ux * bot.orbitDir * policy.orbit;
    }
    // Dodge incoming enemy bullets (average/skilled read the telegraphs).
    if (policyName === 'skilled' || policyName === 'average') {
      for (const b of ebullets) {
        const rx = p.x - b.x, ry = p.y - b.y;
        const vv = b.vx * b.vx + b.vy * b.vy;
        const tHit = vv ? (rx * b.vx + ry * b.vy) / vv : -1;
        if (tHit > 0 && tHit < 0.5) {
          const cx = b.x + b.vx * tHit, cy = b.y + b.vy * tHit;
          const miss = dist(cx, cy, p.x, p.y);
          if (miss < 52) {
            const side = (b.vx * ry - b.vy * rx) >= 0 ? 1 : -1;
            const bl = Math.hypot(b.vx, b.vy) || 1;
            const w = (policyName === 'skilled' ? 1.5 : 0.9) * (1 - miss / 52);
            mx += (-b.vy / bl) * side * w; my += (b.vx / bl) * side * w;
          }
        }
      }
    }
    // Repair-cross detour when hurt and not about to be swarmed.
    if (policy.pickupHpBelow && p.hp < policy.pickupHpBelow && pickups.length) {
      const nearestEnemy = active.length
        ? Math.min(...active.map(e => dist(p.x, p.y, e.x, e.y))) : Infinity;
      if (nearestEnemy > 130) {
        const pk = pickups.reduce((a, q) => dist(p.x, p.y, q.x, q.y) < dist(p.x, p.y, a.x, a.y) ? q : a);
        const d = dist(p.x, p.y, pk.x, pk.y) || 1;
        mx += (pk.x - p.x) / d * 1.1; my += (pk.y - p.y) / d * 1.1;
      }
    }
    // Walls + gentle centre pull, scaled by how much the bot notices them.
    const margin = 150;
    const wallPush = (v, lo, hi) => (v < lo + margin ? (lo + margin - v) / margin
      : v > hi - margin ? -(v - (hi - margin)) / margin : 0);
    mx += wallPush(p.x, MIRRORED.wall, game.W - MIRRORED.wall) * 1.3 * policy.wallAwareness;
    my += wallPush(p.y, MIRRORED.wall, game.H - MIRRORED.wall) * 1.3 * policy.wallAwareness;
    mx += (game.W / 2 - p.x) / game.W * 0.35 * policy.wallAwareness;
    my += (game.H / 2 - p.y) / game.H * 0.35 * policy.wallAwareness;
    // Human slop.
    mx += gauss(botRng) * policy.moveNoise;
    my += gauss(botRng) * policy.moveNoise;

    if (policyName === 'novice' && target) {
      // Novices run at what they are shooting and sometimes just stand
      // and aim — both are how contact damage actually happens.
      const d = dist(p.x, p.y, target.x, target.y) || 1;
      if (d > 270) { mx += (target.x - p.x) / d * 0.5; my += (target.y - p.y) / d * 0.5; }
      if (d > 320 && botRng() < 0.3) { mx *= 0.25; my *= 0.25; }
    }
    const len = Math.hypot(mx, my);
    if (len > 0.001) { mx /= Math.max(1, len); my /= Math.max(1, len); }
    else { mx = 0; my = 0; }
    if (policy.quantize8Way && (mx || my)) {
      // WASD is 8-way: snap heading to the nearest 45 degrees.
      const snapped = Math.round(Math.atan2(my, mx) / (Math.PI / 4)) * (Math.PI / 4);
      const mag = Math.min(1, Math.hypot(mx, my));
      mx = Math.cos(snapped) * mag; my = Math.sin(snapped) * mag;
    }
    bot.moveX = mx * policy.speedUse;
    bot.moveY = my * policy.speedUse;
    if (policyName === 'booth') {
      // Visitor parks the cursor along the desired heading; the ship then
      // chases it via the game's own boothSteerVector (deadzone + easing).
      bot.desiredCursorX = clamp(p.x + bot.moveX * policy.cursorReach
        + gauss(botRng) * policy.cursorError, 30, game.W - 30);
      bot.desiredCursorY = clamp(p.y + bot.moveY * policy.cursorReach
        + gauss(botRng) * policy.cursorError, 30, game.H - 30);
    }

    // Dash: one probability roll per danger episode (not per tick).
    const nearest = active.length
      ? Math.min(...active.map(e => dist(p.x, p.y, e.x, e.y))) : Infinity;
    const danger = nearest < policy.dashRadius;
    if (danger && bot.dashArmed && p.dashCd <= 0 && bot.dashAt === null) {
      bot.dashArmed = false;
      if (botRng() < policy.dashProb) bot.dashAt = elapsed + policy.dashDelay;
    }
    if (!danger) bot.dashArmed = true;
  }

  function offerAndChooseUpgrade() {
    const pool = UPGRADES.filter(u => u.ok(p));
    const offers = [];
    while (offers.length < 3 && pool.length) {
      offers.push(pool.splice(Math.floor(rngs.upgrade() * pool.length), 1)[0]);
    }
    while (offers.length < 3) offers.push(UPGRADES.find(u => u.id === 'repair'));
    const chosen = chooseUpgrade(policy, offers, p, S.wave, game.roundSeconds - elapsed, botRng, opts.forceUpgrade);
    chosen.apply(p);
    S.upgradesPicked.push(chosen.id);
  }

  // --- main loop --------------------------------------------------------------
  nextWave();
  const maxSteps = Math.ceil(game.roundSeconds / dt) + 2;
  for (let step = 0; step < maxSteps; step++) {
    elapsed = Math.min(game.roundSeconds, step * dt);
    if (elapsed >= game.roundSeconds) { S.won = p.hp > 0; break; }
    if (p.hp <= 0) break;

    if (combo > 0) {
      comboTimer -= dt;
      if (comboTimer <= 0) { combo = 0; comboTimer = 0; }
      if (Logic.comboMultiplier(combo) >= 2) S.timeMult2Plus += dt;
    }
    if (!enemies.length) S.noAliveTime += dt;
    const bulletRange2 = (p.bulletSpeed * MIRRORED.bulletLife) ** 2;
    let anyInRange = false;
    for (const e of enemies) {
      const dx = e.x - p.x, dy = e.y - p.y;
      if (dx * dx + dy * dy < bulletRange2) { anyInRange = true; break; }
    }
    if (!anyInRange) S.noTargetTime += dt;
    if (spawnQueue.length && enemies.length >= waveCfg.maxAlive) S.spawnBlockedTime += dt;

    // Spawning (game: timer only counts down while a slot is free... in
    // fact update() decrements then checks maxAlive; mirrored as-is).
    if (spawnQueue.length) {
      spawnTimer -= dt;
      if (spawnTimer <= 0 && enemies.length < waveCfg.maxAlive) {
        spawnEnemy(spawnQueue.shift());
        spawnTimer = waveCfg.spawnInterval;
      }
    }

    if (elapsed >= bot.nextDecision) {
      decide();
      bot.nextDecision = elapsed + policy.reaction;
    }

    // Player movement + dash.
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    let mx = bot.moveX, my = bot.moveY;
    if (policyName === 'booth') {
      // Cursor travels at finite speed toward where the visitor wants it.
      const dx = bot.desiredCursorX - bot.cursorX, dy = bot.desiredCursorY - bot.cursorY;
      const d = Math.hypot(dx, dy), maxStep = policy.cursorSpeed * dt;
      if (d > 0.001) {
        const s = Math.min(1, maxStep / d);
        bot.cursorX += dx * s; bot.cursorY += dy * s;
      }
      const steer = Logic.boothSteerVector(p.x, p.y, bot.cursorX, bot.cursorY);
      mx = steer.x; my = steer.y;
    }
    const moveLen = Math.hypot(mx, my);
    if (bot.dashAt !== null && elapsed >= bot.dashAt) {
      bot.dashAt = null;
      if (p.dashCd <= 0 && (moveLen > 0.1 || policyName === 'booth')) {
        p.dashTime = MIRRORED.dashTime;
        p.dashCd = p.dashCdMax || MIRRORED.dashCooldown;
        const dashX = moveLen > 0.1 ? mx / moveLen : Math.cos(p.angle);
        const dashY = moveLen > 0.1 ? my / moveLen : Math.sin(p.angle);
        p.vx = dashX * p.speed * MIRRORED.dashSpeedMult;
        p.vy = dashY * p.speed * MIRRORED.dashSpeedMult;
        S.dashes++;
      }
    }
    if (p.dashTime > 0) {
      p.dashTime -= dt;
    } else {
      p.vx += (mx * p.speed - p.vx) * playerAccel;
      p.vy += (my * p.speed - p.vy) * playerAccel;
    }
    p.x += p.vx * dt; p.y += p.vy * dt;
    collideObstacles(p); clampArena(p);
    if (p.regen > 0) p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);

    // Aim + fire.
    let target = (bot.targetRef && !bot.targetRef.dead) ? bot.targetRef : null;
    if (policyName === 'booth') {
      // Game auto-aim: imported pickAutoAimTarget (threat-weighted,
      // skips spawn telegraphs) with 0.8 partial lead;
      // --set boothLead=0 reproduces the pre-tuning game.
      target = Logic.pickAutoAimTarget(enemies, p.x, p.y);
      if (target) {
        const leadT = (tune.boothLead !== undefined ? tune.boothLead : 0.9) * dist(p.x, p.y, target.x, target.y) / p.bulletSpeed;
        p.angle = Math.atan2(target.y + target.vy * leadT - p.y, target.x + target.vx * leadT - p.x);
      }
    } else if (target) {
      if (policy.staleAim) {
        p.angle = Math.atan2(bot.aimY - p.y, bot.aimX - p.x);
      } else {
        const leadT = policy.lead * dist(p.x, p.y, target.x, target.y) / p.bulletSpeed;
        p.angle = Math.atan2(target.y + target.vy * leadT - p.y, target.x + target.vx * leadT - p.x);
      }
    } else if (!policy.staleAim && enemies.length) {
      target = pickTarget();           // avg/skilled retarget on kill immediately
      bot.targetId = target ? target.id : null;
      bot.targetRef = target;
    }
    // Line of sight is re-checked live (a human sees the obstacle now,
    // not at the last decision tick); if the target is blocked, switch
    // to a visible enemy instead of holding fire for a whole interval.
    if (policy.losCheck && target && segmentBlocked(game, p.x, p.y, target.x, target.y)) {
      const visible = enemies.filter(e => !(e.spawnIn > 0) && !e.dead
        && !segmentBlocked(game, p.x, p.y, e.x, e.y));
      if (visible.length) {
        target = visible.reduce((a, e) => dist(p.x, p.y, e.x, e.y) < dist(p.x, p.y, a.x, a.y) ? e : a);
        bot.targetRef = target; bot.targetId = target.id;
        const leadT = policy.lead * dist(p.x, p.y, target.x, target.y) / p.bulletSpeed;
        p.angle = Math.atan2(target.y + target.vy * leadT - p.y, target.x + target.vx * leadT - p.x);
      }
    }
    p.fireCd -= dt;
    const wantFire = policyName === 'booth'
      ? target !== null
      : target !== null && dist(p.x, p.y, target.x, target.y) <= policy.fireRange
        && !(policy.losCheck && segmentBlocked(game, p.x, p.y, target.x, target.y));
    if (wantFire && p.fireCd <= 0) {
      if (target) { S.fireDistSum += dist(p.x, p.y, target.x, target.y); S.volleys++; }
      const spreadTotal = tune.multiSpread !== undefined ? tune.multiSpread : MIRRORED.multiSpread;
      for (let i = 0; i < p.multishot; i++) {
        const spread = p.multishot === 1 ? 0 : (i / (p.multishot - 1) - 0.5) * spreadTotal;
        const a = p.angle + spread + (rng() - 0.5) * MIRRORED.bulletJitter
          + gauss(botRng) * policy.aimSigma;
        const crit = rng() < p.critChance;
        bullets.push({
          x: p.x + Math.cos(p.angle) * (p.r + 6), y: p.y + Math.sin(p.angle) * (p.r + 6),
          vx: Math.cos(a) * p.bulletSpeed, vy: Math.sin(a) * p.bulletSpeed,
          r: MIRRORED.bulletR, life: MIRRORED.bulletLife,
          dmg: p.damage * (crit ? 2 : 1), pierce: p.pierce, hitIds: new Set(),
        });
        S.shots++;
      }
      p.fireCd = Math.max(p.fireCd + 1 / p.fireRate, 0);
    }

    // Enemies (steering formulas mirrored from updateEnemies).
    for (const e of enemies) {
      e.contactCd = Math.max(0, e.contactCd - dt);
      if (e.spawnIn > 0) { e.spawnIn -= dt; continue; }
      const dx = p.x - e.x, dy = p.y - e.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / d, uy = dy / d;
      let tx = 0, ty = 0;
      if (e.type === 'chaser' || e.type === 'tank') {
        tx = ux * e.speed; ty = uy * e.speed;
      } else if (e.type === 'strafer') {
        const want = d > MIRRORED.straferBand[1] ? 1 : (d < MIRRORED.straferBand[0] ? -0.8 : 0);
        const wobble = Math.sin(elapsed * 3.2 + e.phase) * MIRRORED.straferWobble;
        tx = (ux * want + -uy * (e.strafeDir + wobble)) * e.speed;
        ty = (uy * want + ux * (e.strafeDir + wobble)) * e.speed;
        if (rng() < dt * MIRRORED.straferFlipRate) e.strafeDir *= -1;
      } else if (e.type === 'shooter') {
        const keep = d > MIRRORED.shooterKeepBand[1] ? 1 : (d < MIRRORED.shooterKeepBand[0] ? -1 : 0);
        tx = (ux * keep + -uy * e.strafeDir * MIRRORED.shooterStrafe) * e.speed;
        ty = (uy * keep + ux * e.strafeDir * MIRRORED.shooterStrafe) * e.speed;
        e.shootCd -= dt;
        if (e.shootCd <= 0 && d < MIRRORED.shooterRange) {
          const [lo, hi] = MIRRORED.shooterInterval;
          e.shootCd = (lo + rng() * (hi - lo)) * (tune.shooterIntervalScale ?? 1);
          const lead = clamp(d / MIRRORED.ebulletSpeed, 0, 0.8) * MIRRORED.ebulletLead;
          const px = p.x + p.vx * lead, py = p.y + p.vy * lead;
          const a = Math.atan2(py - e.y, px - e.x) + (rng() - 0.5) * MIRRORED.ebulletSpread;
          ebullets.push({
            x: e.x + Math.cos(a) * (e.r + 4), y: e.y + Math.sin(a) * (e.r + 4),
            vx: Math.cos(a) * MIRRORED.ebulletSpeed, vy: Math.sin(a) * MIRRORED.ebulletSpeed,
            r: MIRRORED.ebulletR, life: MIRRORED.ebulletLife,
            dmg: (tune.shooterBulletDamage !== undefined ? tune.shooterBulletDamage : MIRRORED.ebulletDamage)
              * waveCfg.damageScale,
          });
          S.shooterShots++;
        }
      }
      const steer = e.type === 'tank' ? steerTank : steerNormal;
      e.vx += (tx - e.vx) * steer;
      e.vy += (ty - e.vy) * steer;
      e.x += (e.vx + e.kx) * dt;
      e.y += (e.vy + e.ky) * dt;
      e.kx *= knockDecay;
      e.ky *= knockDecay;
      collideObstacles(e); clampArena(e);

      if (d < e.r + p.r && e.contactCd <= 0) {  // game also tests pre-move distance
        e.contactCd = MIRRORED.contactCooldown;
        if (hurtPlayer(Math.round(e.damage), `contact:${e.type}`)) S.contactHits++;
        e.kx -= ux * MIRRORED.contactKnockback;
        e.ky -= uy * MIRRORED.contactKnockback;
      }
    }
    // Separation (game's O(n^2) push-apart).
    for (let i = 0; i < enemies.length; i++) {
      for (let j = i + 1; j < enemies.length; j++) {
        const a = enemies[i], b = enemies[j];
        if (a.spawnIn > 0 || b.spawnIn > 0) continue;
        const sx = b.x - a.x, min = a.r + b.r;
        if (sx > min || sx < -min) continue;
        const sy = b.y - a.y;
        if (sy > min || sy < -min) continue;
        let d2 = sx * sx + sy * sy;
        if (d2 < min * min) {
          let px = sx, py = sy;
          if (d2 <= 0.01) {
            const ang = ((a.id * 31 + b.id * 17) % 360) * Math.PI / 180;
            px = Math.cos(ang); py = Math.sin(ang); d2 = 1;
          }
          const dd = Math.sqrt(d2), push = (min - dd) / dd * 0.5;
          a.x -= px * push; a.y -= py * push;
          b.x += px * push; b.y += py * push;
        }
      }
    }

    for (const e of enemies) { collideObstacles(e); clampArena(e); }

    // Player bullets.
    for (const b of bullets) {
      const ox = b.x, oy = b.y;
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (b.life <= 0 || b.x < 20 || b.x > game.W - 20 || b.y < 20 || b.y > game.H - 20
        || pointInObstacle(b.x, b.y)) { b.dead = true; continue; }
      for (const e of enemies) {
        if (e.dead || e.spawnIn > 0 || b.hitIds.has(e.id)) continue;
        const rr = e.r + b.r;
        if (Math.abs(e.x - b.x) > rr + 24 || Math.abs(e.y - b.y) > rr + 24) continue;
        if (segPointDist(ox, oy, b.x, b.y, e.x, e.y) < rr) {
          b.hitIds.add(e.id);
          S.hits++;
          S.damageDealtByType[e.type] = (S.damageDealtByType[e.type] || 0) + Math.min(b.dmg, e.hp);
          e.hp -= b.dmg;
          const kb = e.type === 'tank' ? MIRRORED.tankBulletKnockback : MIRRORED.bulletKnockback;
          const bl = Math.hypot(b.vx, b.vy) || 1;
          e.kx += b.vx / bl * kb; e.ky += b.vy / bl * kb;
          if (e.hp <= 0) killEnemy(e);
          if (b.pierce > 0) b.pierce--; else b.dead = true;
          break;
        }
      }
    }
    compact(bullets); compact(enemies);

    // Enemy bullets.
    for (const b of ebullets) {
      const ox = b.x, oy = b.y;
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (b.life <= 0 || b.x < 20 || b.x > game.W - 20 || b.y < 20 || b.y > game.H - 20
        || pointInObstacle(b.x, b.y)) { b.dead = true; continue; }
      if (segPointDist(ox, oy, b.x, b.y, p.x, p.y) < p.r + b.r) {
        b.dead = true;
        if (hurtPlayer(Math.round(b.dmg), 'shooterBullet')) S.ebulletHits++;
      }
    }
    compact(ebullets);

    // Pickups (magnet pull + heal/score, as updatePickups).
    for (const pk of pickups) {
      pk.life -= dt;
      if (pk.life <= 0) { pk.dead = true; continue; }
      const d = dist(pk.x, pk.y, p.x, p.y);
      if (d < p.magnet && d > 0.001) {
        const pull = MIRRORED.pickupPullSpeed * dt;
        pk.x += (p.x - pk.x) / d * pull;
        pk.y += (p.y - pk.y) / d * pull;
      }
      if (dist(pk.x, pk.y, p.x, p.y) < p.r + 14) {
        pk.dead = true;
        p.hp = Math.min(p.maxHp, p.hp + MIRRORED.pickupHeal);
        S.score += MIRRORED.pickupScore;
        S.pickupsTaken++;
      }
    }
    compact(pickups);

    if (p.hp <= 0) { p.hp = 0; break; }

    // Wave cleared -> bonus, upgrade (clock frozen), next wave.
    if (!spawnQueue.length && !enemies.length) {
      S.score += MIRRORED.waveClearBonus(S.wave);
      S.waveDurations[S.wave] = elapsed - waveStart;
      S.wavesCleared++;
      offerAndChooseUpgrade();
      bot.nextDecision = elapsed; // re-decide immediately for the new wave
      nextWave();
    }
  }

  S.survival = S.won ? game.roundSeconds : elapsed;
  if (S.won) S.score += MIRRORED.survivalBonus(p.hp, S.wave);
  S.hpLeft = Math.max(0, p.hp);
  S.maxHpEnd = p.maxHp;
  S.accuracy = S.shots ? S.hits / S.shots : 0;
  S.meanFireDistance = S.volleys ? S.fireDistSum / S.volleys : 0;
  return S;
}

// ---------------------------------------------------------------------------
// Aggregation + reporting
// ---------------------------------------------------------------------------

function percentile(sorted, q) {
  if (!sorted.length) return 0;
  const i = clamp(Math.floor(q * sorted.length), 0, sorted.length - 1);
  return sorted[i];
}
function stats(values) {
  const s = [...values].sort((a, b) => a - b);
  const mean = s.reduce((a, v) => a + v, 0) / (s.length || 1);
  return {
    mean, p10: percentile(s, 0.1), p25: percentile(s, 0.25),
    median: percentile(s, 0.5), p75: percentile(s, 0.75), p90: percentile(s, 0.9),
  };
}
const r1 = v => Math.round(v * 10) / 10;
const r0 = v => Math.round(v);
const pct = v => `${Math.round(v * 100)}%`;

function aggregate(runs) {
  const agg = {
    runs: runs.length,
    clutchRate: runs.filter(r => r.won).length / runs.length,
    survival: stats(runs.map(r => r.survival)),
    wave: stats(runs.map(r => r.wave)),
    wavesCleared: stats(runs.map(r => r.wavesCleared)),
    score: stats(runs.map(r => r.score)),
    kills: stats(runs.map(r => r.kills)),
    damageTaken: stats(runs.map(r => r.damageTaken)),
    bestCombo: stats(runs.map(r => r.bestCombo)),
    accuracy: stats(runs.map(r => r.accuracy)),
    shots: stats(runs.map(r => r.shots)),
    meanFireDistance: stats(runs.map(r => r.meanFireDistance)),
    hpLeftOnWin: stats(runs.filter(r => r.won).map(r => r.hpLeft)),
    combo10Rate: runs.filter(r => r.bestCombo >= 10).length / runs.length,
    combo20Rate: runs.filter(r => r.bestCombo >= 20).length / runs.length,
    combo40Rate: runs.filter(r => r.bestCombo >= 40).length / runs.length,
    noAliveTime: stats(runs.map(r => r.noAliveTime)),
    noTargetTime: stats(runs.map(r => r.noTargetTime)),
    spawnBlockedTime: stats(runs.map(r => r.spawnBlockedTime)),
    timeMult2Plus: stats(runs.map(r => r.timeMult2Plus)),
    dashes: stats(runs.map(r => r.dashes)),
    pickupsTaken: stats(runs.map(r => r.pickupsTaken)),
  };
  // Damage taken by source (share of total across runs).
  const dmg = {}, dealt = {}, kills = {}, spawned = {}, picks = {};
  let tankTimes = [], shooterShots = 0, ebulletHits = 0, contactHits = 0;
  for (const r of runs) {
    for (const [k, v] of Object.entries(r.damageBySource)) dmg[k] = (dmg[k] || 0) + v;
    for (const [k, v] of Object.entries(r.damageDealtByType)) dealt[k] = (dealt[k] || 0) + v;
    for (const [k, v] of Object.entries(r.killsByType)) kills[k] = (kills[k] || 0) + v;
    for (const [k, v] of Object.entries(r.spawnedByType)) spawned[k] = (spawned[k] || 0) + v;
    for (const id of r.upgradesPicked) picks[id] = (picks[id] || 0) + 1;
    tankTimes = tankTimes.concat(r.tankKillTimes);
    shooterShots += r.shooterShots; ebulletHits += r.ebulletHits; contactHits += r.contactHits;
  }
  const totalDmg = Object.values(dmg).reduce((a, v) => a + v, 0) || 1;
  const totalDealt = Object.values(dealt).reduce((a, v) => a + v, 0) || 1;
  agg.damageBySourceShare = Object.fromEntries(
    Object.entries(dmg).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v / totalDmg]));
  agg.damageDealtShare = Object.fromEntries(
    Object.entries(dealt).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v / totalDealt]));
  agg.killsByTypePerRun = Object.fromEntries(Object.entries(kills).map(([k, v]) => [k, v / runs.length]));
  agg.spawnedByTypePerRun = Object.fromEntries(Object.entries(spawned).map(([k, v]) => [k, v / runs.length]));
  agg.upgradePicksPerRun = Object.fromEntries(
    UPGRADES.map(u => [u.id, (picks[u.id] || 0) / runs.length]));
  agg.tankKillTime = stats(tankTimes);
  agg.tanksKilledPerRun = tankTimes.length / runs.length;
  agg.shooterShotsPerRun = shooterShots / runs.length;
  agg.ebulletHitRate = shooterShots ? ebulletHits / shooterShots : 0;
  agg.contactHitsPerRun = contactHits / runs.length;
  // Per-wave pacing: reached / cleared / median clear duration.
  agg.waves = {};
  const maxWave = Math.max(...runs.map(r => r.wave));
  for (let w = 1; w <= maxWave; w++) {
    const reached = runs.filter(r => r.wave >= w).length;
    const durations = runs.map(r => r.waveDurations[w]).filter(v => v !== undefined);
    agg.waves[w] = {
      reachedRate: reached / runs.length,
      clearedRate: durations.length / runs.length,
      clearTime: durations.length ? stats(durations) : null,
    };
  }
  return agg;
}

function runPolicies(game, args, overrides = {}) {
  const out = {};
  for (const name of args.policies) {
    if (!POLICIES[name]) throw new Error(`unknown policy: ${name}`);
    const runs = [];
    for (let i = 0; i < args.runs; i++) {
      runs.push(simulateRound(game, name, (args.seed + i) >>> 0, { ...args, ...overrides }));
    }
    out[name] = { aggregate: aggregate(runs), runs };
  }
  return out;
}

function printTables(results, args) {
  const names = Object.keys(results);
  console.log(`\nCLUTCH PROTOCOL balance sim — ${args.runs} rounds/policy, seeds ${args.seed}..${args.seed + args.runs - 1}, dt=${r1(args.dt * 1000)}ms`
    + (Object.keys(args.set).length ? `, overrides ${JSON.stringify(args.set)}` : '')
    + (args.forceUpgrade ? `, force-upgrade=${args.forceUpgrade}` : ''));
  const row = (label, fn) => console.log(
    label.padEnd(26) + names.map(n => String(fn(results[n].aggregate)).padStart(18)).join(''));
  console.log(''.padEnd(26) + names.map(n => n.padStart(18)).join(''));
  row('clutch (survive 90s)', a => pct(a.clutchRate));
  row('survival median (s)', a => r1(a.survival.median));
  row('survival p10/p90 (s)', a => `${r1(a.survival.p10)}/${r1(a.survival.p90)}`);
  row('wave reached median', a => a.wave.median);
  row('waves cleared median', a => a.wavesCleared.median);
  row('score p10/med/p90', a => `${r0(a.score.p10)}/${r0(a.score.median)}/${r0(a.score.p90)}`);
  row('kills median', a => a.kills.median);
  row('damage taken median', a => r0(a.damageTaken.median));
  row('hp left on win median', a => a.clutchRate ? r0(a.hpLeftOnWin.median) : '—');
  row('accuracy median', a => pct(a.accuracy.median));
  row('shots fired median', a => a.shots.median);
  row('mean fire distance px', a => r0(a.meanFireDistance.median));
  row('best combo median', a => a.bestCombo.median);
  row('runs combo>=10/20/40', a => `${pct(a.combo10Rate)}/${pct(a.combo20Rate)}/${pct(a.combo40Rate)}`);
  row('time at combo x2+ med s', a => r1(a.timeMult2Plus.median));
  row('dead time no-alive med s', a => r1(a.noAliveTime.median));
  row('no target in range med s', a => r1(a.noTargetTime.median));
  row('spawn-blocked med s', a => r1(a.spawnBlockedTime.median));
  row('dashes median', a => a.dashes.median);
  row('pickups taken median', a => a.pickupsTaken.median);
  row('tank kill time med s', a => a.tanksKilledPerRun ? r1(a.tankKillTime.median) : '—');
  row('tanks killed/run', a => r1(a.tanksKilledPerRun));
  row('shooter shots/run', a => r1(a.shooterShotsPerRun));
  row('ebullet hit rate', a => pct(a.ebulletHitRate));
  row('contact hits/run', a => r1(a.contactHitsPerRun));

  console.log('\nDamage taken by source (share):');
  for (const n of names) {
    const shares = Object.entries(results[n].aggregate.damageBySourceShare)
      .map(([k, v]) => `${k} ${pct(v)}`).join(', ') || 'none';
    console.log(`  ${n.padEnd(9)} ${shares}`);
  }
  console.log('Player damage dealt by target type (share):');
  for (const n of names) {
    const shares = Object.entries(results[n].aggregate.damageDealtShare)
      .map(([k, v]) => `${k} ${pct(v)}`).join(', ') || 'none';
    console.log(`  ${n.padEnd(9)} ${shares}`);
  }
  console.log('\nWave pacing (reached% / cleared% / median clear s):');
  const maxWave = Math.max(...names.map(n => Math.max(...Object.keys(results[n].aggregate.waves).map(Number))));
  console.log('wave'.padEnd(26) + names.map(n => n.padStart(18)).join(''));
  for (let w = 1; w <= maxWave; w++) {
    console.log(String(w).padEnd(26) + names.map(n => {
      const info = results[n].aggregate.waves[w];
      if (!info) return '—'.padStart(18);
      const t = info.clearTime ? r1(info.clearTime.median) : '—';
      return `${pct(info.reachedRate)}/${pct(info.clearedRate)}/${t}`.padStart(18);
    }).join(''));
  }
  console.log('\nUpgrade picks per run:');
  for (const u of UPGRADES) {
    console.log(u.id.padEnd(26) + names.map(n => String(r1(results[n].aggregate.upgradePicksPerRun[u.id])).padStart(18)).join(''));
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  const args = parseArgs(process.argv.slice(2));
  const indexPath = args.index || join(here, '..', 'index.html');
  const game = loadGame(indexPath);

  if (args.upgradeImpact) {
    // Paired experiment on the average bot: baseline sensible choice vs
    // "prefer X whenever offered" for each upgrade. Same seeds throughout.
    const sub = { ...args, policies: ['average'] };
    const baseline = runPolicies(game, sub).average.aggregate;
    const rows = [{ id: '(baseline sensible)', agg: baseline }];
    for (const u of UPGRADES) {
      rows.push({ id: u.id, agg: runPolicies(game, sub, { forceUpgrade: u.id }).average.aggregate });
    }
    if (args.json) {
      console.log(JSON.stringify({ mode: 'upgrade-impact', runs: args.runs, seed: args.seed,
        rows: rows.map(r => ({ id: r.id, clutchRate: r.agg.clutchRate, scoreMedian: r.agg.score.median,
          survivalMedian: r.agg.survival.median, waveMedian: r.agg.wave.median,
          damageTakenMedian: r.agg.damageTaken.median })) }, null, 2));
      return;
    }
    console.log(`\nUpgrade impact — average bot, ${args.runs} paired seeds each, prefer-X-whenever-offered vs sensible baseline`);
    console.log('prefer'.padEnd(24) + 'clutch'.padStart(9) + 'score med'.padStart(12)
      + 'survival med'.padStart(14) + 'wave med'.padStart(10) + 'dmg taken med'.padStart(15));
    for (const r of rows) {
      console.log(r.id.padEnd(24) + pct(r.agg.clutchRate).padStart(9)
        + String(r0(r.agg.score.median)).padStart(12)
        + String(r1(r.agg.survival.median)).padStart(14)
        + String(r.agg.wave.median).padStart(10)
        + String(r0(r.agg.damageTaken.median)).padStart(15));
    }
    return;
  }

  const results = runPolicies(game, args);
  if (args.json) {
    console.log(JSON.stringify({
      runs: args.runs, seed: args.seed, dt: args.dt, set: args.set,
      forceUpgrade: args.forceUpgrade,
      constants: {
        arena: [game.W, game.H], roundSeconds: game.roundSeconds,
        comboWindow: game.comboWindow, enemyTypes: game.enemyTypes,
        playerBase: game.playerBase,
      },
      policies: Object.fromEntries(Object.entries(results).map(([n, r]) => [n, r.aggregate])),
    }, null, 2));
    return;
  }
  printTables(results, args);
}

main();
