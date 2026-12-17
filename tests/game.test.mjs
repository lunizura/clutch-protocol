// CLUTCH PROTOCOL — logic tests.
//
// The game is a single index.html with no build step and no modules, so
// these tests read ../index.html, extract its inline <script> contents,
// and evaluate them in a vm context with a fake window/document just
// complete enough that DOM init does not crash. The pure logic under
// test is exposed by the game as:
//
//   window.ClutchLogic = {
//     mulberry32, seedFromString, dailySeed, localDateString,
//     makeRngStreams, comboMultiplier, waveConfig, scoreForKill,
//     boothSteerVector, waveThreat, qualityTier,
//     segmentPointDistance, segmentHitsRect, pickAutoAimTarget,
//     accuracyPercent, BOOTH_* timeouts,
//   }
// A boot throw fails the suite: DOM init must complete against the stubs.
//
// Run from the repo root:  node --test tests/*.test.mjs
// (or just `node --test` for test discovery; note the directory form
// `node --test tests/` fails on modern Node, which treats positional
// arguments as glob patterns and tries to load the directory as a file.)
//
// Assertions target behaviour (determinism, monotonicity, caps,
// escalation, scaling) rather than exact tuned values, so balance
// tweaks should not break this suite — but a broken RNG, an uncapped
// multiplier, a non-escalating wave table, or a score that ignores
// combo all will.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));
const indexPath = join(here, '..', 'index.html');

// ---------------------------------------------------------------------------
// Loading the game script with DOM stubs
// ---------------------------------------------------------------------------

function makeDummyElement() {
  const target = {
    style: {},
    dataset: {},
    classList: {
      add() {}, remove() {}, toggle() { return false; },
      contains() { return false; },
    },
    children: [],
    childNodes: [],
    // The game reads el.firstElementChild at boot (HUD bars); a stub
    // without it used to crash DOM init, and the crash was swallowed.
    get firstElementChild() { return target.children[0] ?? makeDummyElement(); },
    get lastElementChild() { return target.children[target.children.length - 1] ?? null; },
    // Must be genuinely null: game code loops `while (el.firstChild)
    // el.removeChild(el.firstChild)`, so a truthy stub here hangs.
    firstChild: null,
    lastChild: null,
    parentNode: null,
    nextSibling: null,
    previousSibling: null,
    width: 960,
    height: 540,
    clientWidth: 960,
    clientHeight: 540,
    offsetWidth: 960,
    offsetHeight: 540,
    textContent: '',
    innerHTML: '',
    value: '',
    disabled: false,
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    appendChild(child) {
      target.children.push(child);
      target.firstChild = target.children[0] ?? null;
      target.lastChild = child;
      return child;
    },
    removeChild(child) {
      const i = target.children.indexOf(child);
      if (i !== -1) target.children.splice(i, 1);
      target.firstChild = target.children[0] ?? null;
      target.lastChild = target.children[target.children.length - 1] ?? null;
      return child;
    },
    insertBefore(child) { return child; },
    remove() {},
    attrs: Object.create(null),
    setAttribute(k, v) { target.attrs[k] = String(v); },
    getAttribute(k) { return k in target.attrs ? target.attrs[k] : null; },
    hasAttribute(k) { return k in target.attrs; },
    querySelector() { return makeDummyElement(); },
    querySelectorAll() { return []; },
    getBoundingClientRect() {
      return { x: 0, y: 0, top: 0, left: 0, right: 960, bottom: 540, width: 960, height: 540 };
    },
    focus() {},
    blur() {},
    click() {},
    getContext() {
      // Canvas 2D context: every method is a no-op, measureText reports
      // a plausible width, gradients accept colour stops.
      const gradient = { addColorStop() {} };
      return new Proxy({}, {
        get(_t, prop) {
          if (prop === 'measureText') return () => ({ width: 10 });
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
            return () => gradient;
          }
          if (prop === 'canvas') return target;
          if (typeof prop === 'symbol') return undefined;
          return () => {};
        },
        set() { return true; },
      });
    },
  };
  // Unknown properties resolve to a harmless no-op function so that
  // incidental DOM calls during init do not throw.
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (typeof prop === 'symbol') return undefined;
      return () => makeDummyElement();
    },
    set(t, prop, value) { t[prop] = value; return true; },
  });
}

function loadClutchLogic(opts = {}) {
  const html = readFileSync(indexPath, 'utf8');

  const scripts = [];
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = scriptRe.exec(html)) !== null) {
    const attrs = match[1] || '';
    if (/\bsrc\s*=/.test(attrs)) continue; // external scripts are not game logic
    if (match[2].trim()) scripts.push(match[2]);
  }
  assert.ok(scripts.length > 0, 'index.html contains no inline <script> to test');

  const elementsById = new Map();
  const storage = () => {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(String(k), String(v)); },
      removeItem: (k) => { map.delete(k); },
      clear: () => { map.clear(); },
    };
  };

  const documentStub = {
    body: makeDummyElement(),
    head: makeDummyElement(),
    documentElement: makeDummyElement(),
    hidden: false,
    visibilityState: 'visible',
    readyState: 'complete',
    title: '',
    addEventListener() {},
    removeEventListener() {},
    getElementById(id) {
      if (!elementsById.has(id)) elementsById.set(id, makeDummyElement());
      return elementsById.get(id);
    },
    querySelector() { return makeDummyElement(); },
    querySelectorAll() { return []; },
    getElementsByClassName() { return []; },
    getElementsByTagName() { return []; },
    createElement() { return makeDummyElement(); },
    createTextNode() { return makeDummyElement(); },
  };

  const sandbox = {
    console,
    document: documentStub,
    localStorage: opts.localStorage !== undefined ? opts.localStorage : storage(),
    sessionStorage: storage(),
    navigator: {
      userAgent: 'node-test',
      language: 'en',
      maxTouchPoints: 0,
      vibrate: () => true,
    },
    location: { href: 'http://localhost/', search: opts.search || '', hash: '', pathname: '/' },
    history: { pushState() {}, replaceState() {} },
    innerWidth: 960,
    innerHeight: 540,
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
    // Never invoke the callback: the game loop must not run in tests.
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    matchMedia: () => ({
      matches: false,
      media: '',
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    performance,
    setTimeout,
    clearTimeout,
    setInterval: (...args) => {
      const id = setInterval(...args);
      if (id && typeof id.unref === 'function') id.unref();
      return id;
    },
    clearInterval,
    URL,
    Blob: class Blob {},
    Image: class Image { constructor() { this.width = 0; this.height = 0; } },
    Audio: class Audio { play() { return Promise.resolve(); } pause() {} },
    AudioContext: class AudioContext {
      constructor() { this.currentTime = 0; this.destination = {}; }
      createOscillator() {
        return { connect() {}, start() {}, stop() {}, frequency: { value: 0 } };
      }
      createGain() {
        return { connect() {}, gain: { value: 0, setValueAtTime() {} } };
      }
      resume() { return Promise.resolve(); }
    },
  };
  sandbox.window = sandbox;
  sandbox.localStorage = sandbox.localStorage || storage();
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  let evalError = null;
  try {
    vm.runInContext(scripts.join('\n;\n'), sandbox, { filename: 'index.html<script>' });
  } catch (err) {
    evalError = err;
  }
  // A boot crash is a failure, full stop. This used to be swallowed when
  // ClutchLogic happened to be defined first, which hid a real DOM-init
  // crash (missing firstElementChild in the stub) behind a green suite.
  if (evalError) {
    throw new Error(`index.html script threw during boot: ${evalError.stack || evalError.message}`);
  }

  const logic = sandbox.ClutchLogic || (sandbox.window && sandbox.window.ClutchLogic);
  if (!logic) {
    throw new Error('window.ClutchLogic was not defined after evaluating index.html scripts');
  }
  if (opts.returnSandbox) return { logic, sandbox, elementsById };
  return logic;
}

const ClutchLogic = loadClutchLogic();
const {
  mulberry32,
  seedFromString,
  dailySeed,
  comboMultiplier,
  waveConfig,
  scoreForKill,
} = ClutchLogic;

// ---------------------------------------------------------------------------
// Helpers for signature-tolerant assertions
// ---------------------------------------------------------------------------

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function sequence(rng, n) {
  return Array.from({ length: n }, () => rng());
}

/** Find a numeric field on a config object by name patterns (one level deep). */
function pickMetric(obj, patterns) {
  if (!obj || typeof obj !== 'object') return undefined;
  const search = (o) => {
    const keys = Object.keys(o);
    for (const pattern of patterns) {
      for (const key of keys) {
        if (pattern.test(key) && isFiniteNumber(o[key])) return o[key];
      }
    }
    return undefined;
  };
  const direct = search(obj);
  if (direct !== undefined) return direct;
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = search(value);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

const waveMetrics = (cfg) => {
  let count = pickMetric(cfg, [
    /^(enemyCount|enemies|count|totalEnemies|spawnCount|numEnemies|enemyTotal|total)$/i,
    /count|enemies|total/i,
  ]);
  if (count === undefined && cfg && typeof cfg === 'object') {
    // Composition-only configs (e.g. {chasers, strafers, shooters, tanks}):
    // the enemy count is the sum of the per-type counts.
    const typeKeys = Object.keys(cfg).filter(
      (k) => /^(chasers?|strafers?|shooters?|tanks?|grunts?|runners?|brutes?)$/i.test(k)
        && isFiniteNumber(cfg[k]),
    );
    if (typeKeys.length > 0) {
      count = typeKeys.reduce((sum, k) => sum + cfg[k], 0);
    }
  }
  return {
    count,
    hp: pickMetric(cfg, [
      /^(enemyHp|enemyHP|hp|health|enemyHealth|maxHp|maxHealth)$/i,
      /hp|health/i,
    ]),
    speed: pickMetric(cfg, [
      /^(enemySpeed|speed|moveSpeed|movementSpeed)$/i,
      /speed/i,
    ]),
  };
};

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

test('ClutchLogic exposes the six logic functions', () => {
  for (const name of [
    'mulberry32', 'seedFromString', 'dailySeed',
    'comboMultiplier', 'waveConfig', 'scoreForKill',
  ]) {
    assert.equal(typeof ClutchLogic[name], 'function', `ClutchLogic.${name} should be a function`);
  }
});

// ---------------------------------------------------------------------------
// mulberry32 RNG
// ---------------------------------------------------------------------------

test('mulberry32 returns a function producing values in [0, 1)', () => {
  const rng = mulberry32(12345);
  assert.equal(typeof rng, 'function', 'mulberry32(seed) should return an RNG function');
  for (const value of sequence(rng, 1000)) {
    assert.ok(isFiniteNumber(value), `RNG produced a non-finite value: ${value}`);
    assert.ok(value >= 0 && value < 1, `RNG value out of [0, 1): ${value}`);
  }
});

test('mulberry32 is deterministic for the same seed', () => {
  const a = sequence(mulberry32(42), 100);
  const b = sequence(mulberry32(42), 100);
  assert.deepEqual(a, b, 'same seed must reproduce the exact same sequence');
  // Edge seeds, including 0, must also be reproducible.
  for (const seed of [0, 1, 2 ** 31 - 1, 2 ** 32 - 1]) {
    assert.deepEqual(
      sequence(mulberry32(seed), 20),
      sequence(mulberry32(seed), 20),
      `seed ${seed} must be deterministic`,
    );
  }
});

test('mulberry32 gives different sequences for different seeds', () => {
  const a = sequence(mulberry32(1), 20);
  const b = sequence(mulberry32(2), 20);
  assert.notDeepEqual(a, b, 'adjacent seeds should not produce identical sequences');
  const c = sequence(mulberry32(987654321), 20);
  assert.notDeepEqual(a, c);
});

test('mulberry32 output is not constant and is roughly uniform', () => {
  const values = sequence(mulberry32(20261212), 10000);
  assert.ok(new Set(values).size > 9000, 'RNG should not repeat a small set of values');
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  assert.ok(mean > 0.45 && mean < 0.55, `RNG mean should be near 0.5, got ${mean}`);
  const belowHalf = values.filter((v) => v < 0.5).length / values.length;
  assert.ok(
    belowHalf > 0.45 && belowHalf < 0.55,
    `about half the values should fall below 0.5, got ${belowHalf}`,
  );
});

// ---------------------------------------------------------------------------
// seedFromString
// ---------------------------------------------------------------------------

test('seedFromString is stable for the same input', () => {
  for (const s of ['clutch', 'daily-2026-12-12', '', 'a', 'CLUTCH PROTOCOL']) {
    assert.equal(seedFromString(s), seedFromString(s), `seed for ${JSON.stringify(s)} changed between calls`);
  }
});

test('seedFromString distinguishes different inputs', () => {
  const inputs = ['clutch', 'clutcg', 'Clutch', 'daily-2026-12-12', 'daily-2026-12-13', 'a', 'b', ''];
  const seeds = inputs.map((s) => seedFromString(s));
  assert.equal(
    new Set(seeds).size,
    inputs.length,
    `different strings should hash to different seeds, got ${JSON.stringify(seeds)}`,
  );
});

test('seedFromString returns a usable numeric seed', () => {
  for (const s of ['clutch', '', '🔥 clutch', 'x'.repeat(500)]) {
    const seed = seedFromString(s);
    assert.ok(isFiniteNumber(seed), `seed for ${JSON.stringify(s.slice(0, 20))} should be a finite number, got ${seed}`);
    assert.ok(Number.isInteger(seed), `seed should be an integer, got ${seed}`);
  }
});

test('seedFromString feeds mulberry32 deterministically', () => {
  const run = () => sequence(mulberry32(seedFromString('clutch-protocol')), 50);
  assert.deepEqual(run(), run());
  const other = sequence(mulberry32(seedFromString('other-string')), 50);
  assert.notDeepEqual(run(), other);
});

// ---------------------------------------------------------------------------
// dailySeed
// ---------------------------------------------------------------------------

test('dailySeed is stable within a day and changes across days', () => {
  // Accept the plausible signatures — dailySeed(Date), dailySeed('YYYY-MM-DD'),
  // or dailySeed() for today — but whichever form the game uses, the seed
  // must be stable for a given day and (when a day can be supplied)
  // different for a different day.
  const dayA = new Date(2026, 11, 12, 12, 0, 0); // local noon, 12 Dec 2026
  const dayB = new Date(2026, 11, 13, 12, 0, 0);

  const attempts = [
    { label: 'dailySeed(Date)', a: () => dailySeed(dayA), b: () => dailySeed(dayB) },
    { label: "dailySeed('YYYY-MM-DD')", a: () => dailySeed('2026-12-12'), b: () => dailySeed('2026-12-13') },
  ];

  let checked = null;
  const failures = [];
  for (const attempt of attempts) {
    try {
      const a1 = attempt.a();
      const a2 = attempt.a();
      const b = attempt.b();
      const usable = (v) =>
        (typeof v === 'string' && v.length > 0) || isFiniteNumber(v);
      if (usable(a1) && a1 === a2 && a1 !== b) {
        checked = { ...attempt, a1, b };
        break;
      }
      failures.push(`${attempt.label}: a=${JSON.stringify(a1)} repeat=${JSON.stringify(a2)} nextDay=${JSON.stringify(b)}`);
    } catch (err) {
      failures.push(`${attempt.label} threw: ${err.message}`);
    }
  }

  if (!checked) {
    // Fall back to a no-argument dailySeed() (today's seed): it must at
    // least be stable across calls and well-formed. If even that fails,
    // the daily seed is genuinely broken.
    let today1;
    let today2;
    try {
      today1 = dailySeed();
      today2 = dailySeed();
    } catch (err) {
      assert.fail(`dailySeed failed under every signature: ${failures.join('; ')}; dailySeed() threw: ${err.message}`);
    }
    assert.ok(
      (typeof today1 === 'string' && today1.length > 0) || isFiniteNumber(today1),
      `dailySeed() should return a non-empty string or finite number, got ${JSON.stringify(today1)} ` +
        `(dated forms also failed: ${failures.join('; ')})`,
    );
    assert.equal(today1, today2, 'dailySeed() must be stable within the same day');
    return;
  }

  // Format: an ISO-like date string must name the requested day (allowing
  // a one-day timezone shift); a numeric seed must be a finite integer;
  // any other string must at least be a non-trivial token.
  const { a1 } = checked;
  if (typeof a1 === 'string') {
    const iso = a1.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
      assert.equal(iso[1], '2026', `dailySeed date string has wrong year: ${a1}`);
      assert.equal(iso[2], '12', `dailySeed date string has wrong month: ${a1}`);
      assert.ok(
        ['11', '12'].includes(iso[3]),
        `dailySeed date string should name 12 Dec 2026 (allowing timezone shift), got ${a1}`,
      );
    } else {
      assert.ok(a1.length >= 4, `dailySeed string looks too short to encode a day: ${JSON.stringify(a1)}`);
    }
  } else {
    assert.ok(Number.isInteger(a1), `numeric dailySeed should be an integer, got ${a1}`);
  }
});

// ---------------------------------------------------------------------------
// comboMultiplier
// ---------------------------------------------------------------------------

test('comboMultiplier is finite, positive, and non-decreasing in combo', () => {
  const combos = [0, 1, 2, 3, 4, 5, 8, 10, 15, 20, 30, 50, 100];
  const values = combos.map((c) => comboMultiplier(c));
  values.forEach((v, i) => {
    assert.ok(isFiniteNumber(v), `comboMultiplier(${combos[i]}) should be finite, got ${v}`);
    assert.ok(v > 0, `comboMultiplier(${combos[i]}) should be positive, got ${v}`);
  });
  for (let i = 1; i < values.length; i++) {
    assert.ok(
      values[i] >= values[i - 1],
      `multiplier must not drop as combo grows: combo ${combos[i - 1]} -> ${values[i - 1]}, combo ${combos[i]} -> ${values[i]}`,
    );
  }
  // Baseline: no/small combo should be around x1, never a penalty.
  assert.ok(
    Math.max(values[0], values[1]) >= 1,
    `baseline multiplier should be at least 1, got combo0=${values[0]} combo1=${values[1]}`,
  );
});

test('comboMultiplier actually rewards a growing combo', () => {
  assert.ok(
    comboMultiplier(10) > comboMultiplier(1),
    `a 10-combo should beat a 1-combo: x${comboMultiplier(10)} vs x${comboMultiplier(1)}`,
  );
  assert.ok(
    comboMultiplier(25) > comboMultiplier(2),
    `a 25-combo should beat a 2-combo: x${comboMultiplier(25)} vs x${comboMultiplier(2)}`,
  );
});

test('comboMultiplier caps instead of growing without bound', () => {
  const large = comboMultiplier(100000);
  const huge = comboMultiplier(1000000);
  assert.ok(isFiniteNumber(large) && isFiniteNumber(huge));
  assert.ok(
    Math.abs(huge - large) < 1e-9,
    `multiplier should plateau at its cap: combo 100000 -> x${large}, combo 1000000 -> x${huge}`,
  );
  assert.ok(huge <= 100, `capped multiplier should stay sane, got x${huge}`);
  assert.ok(huge >= comboMultiplier(10), 'cap must not sit below the mid-combo multiplier');
});

// ---------------------------------------------------------------------------
// waveConfig
// ---------------------------------------------------------------------------

test('waveConfig(1) is sane', () => {
  const cfg = waveConfig(1);
  assert.ok(cfg && typeof cfg === 'object', `waveConfig(1) should return an object, got ${cfg}`);
  const { count, hp, speed } = waveMetrics(cfg);
  assert.ok(
    isFiniteNumber(count),
    `waveConfig(1) should expose an enemy count, got keys: ${Object.keys(cfg).join(', ')}`,
  );
  assert.ok(count >= 1 && count <= 200, `wave 1 enemy count should be playable, got ${count}`);
  if (hp !== undefined) assert.ok(hp > 0, `wave 1 enemy hp should be positive, got ${hp}`);
  if (speed !== undefined) assert.ok(speed > 0, `wave 1 enemy speed should be positive, got ${speed}`);
  assert.ok(
    hp !== undefined || speed !== undefined,
    `waveConfig(1) should expose enemy hp and/or speed, got keys: ${Object.keys(cfg).join(', ')}`,
  );
});

test('waveConfig escalates: count, hp, and speed never decrease', () => {
  const waves = Array.from({ length: 15 }, (_, i) => i + 1);
  const metrics = waves.map((w) => waveMetrics(waveConfig(w)));

  for (const metric of ['count', 'hp', 'speed']) {
    const present = metrics.map((m) => m[metric]).filter((v) => v !== undefined);
    if (present.length === 0) continue; // field absent; covered by wave-1 sanity test
    assert.equal(
      present.length,
      waves.length,
      `${metric} should be present for every wave, present in ${present.length}/${waves.length}`,
    );
    for (let i = 1; i < present.length; i++) {
      assert.ok(
        present[i] >= present[i - 1],
        `${metric} must not decrease: wave ${waves[i - 1]} -> ${present[i - 1]}, wave ${waves[i]} -> ${present[i]}`,
      );
    }
  }

  // Escalation must be real, not a flat table: by wave 10 the player
  // faces more enemies or tougher enemies than on wave 1.
  const first = metrics[0];
  const tenth = metrics[9];
  const escalated =
    (tenth.count !== undefined && first.count !== undefined && tenth.count > first.count) ||
    (tenth.hp !== undefined && first.hp !== undefined && tenth.hp > first.hp) ||
    (tenth.speed !== undefined && first.speed !== undefined && tenth.speed > first.speed);
  assert.ok(
    escalated,
    `wave 10 should be harder than wave 1: wave1=${JSON.stringify(first)} wave10=${JSON.stringify(tenth)}`,
  );
});

test('waveConfig is deterministic and stays finite for large waves', () => {
  assert.deepEqual(waveMetrics(waveConfig(3)), waveMetrics(waveConfig(3)));
  const late = waveMetrics(waveConfig(100));
  for (const [metric, value] of Object.entries(late)) {
    if (value !== undefined) {
      assert.ok(isFiniteNumber(value) && value > 0, `wave 100 ${metric} should be positive and finite, got ${value}`);
    }
  }
  assert.ok(late.count !== undefined && late.count >= waveMetrics(waveConfig(1)).count,
    'wave 100 should field at least as many enemies as wave 1');
});

// ---------------------------------------------------------------------------
// scoreForKill
// ---------------------------------------------------------------------------

test('scoreForKill is positive and scales with combo', () => {
  // Plausible signatures: scoreForKill(combo), scoreForKill(base, combo),
  // scoreForKill(enemyType, combo), scoreForKill({combo}), etc. Probe
  // each convention and require one under which the score is positive,
  // non-decreasing in combo, and strictly higher at high combo. A
  // signature whose first argument is a base value is discriminated by
  // the combo=0 case (base 0 must not masquerade as combo scaling).
  const combos = [0, 1, 2, 5, 10, 25];
  const conventions = [
    { label: 'scoreForKill(combo)', call: (combo) => scoreForKill(combo) },
    { label: 'scoreForKill(enemyType, combo)', call: (combo) => scoreForKill('chaser', combo) },
    { label: 'scoreForKill(base, combo)', call: (combo) => scoreForKill(100, combo) },
    { label: 'scoreForKill({combo})', call: (combo) => scoreForKill({ combo }) },
    {
      label: 'scoreForKill(enemy, combo)',
      call: (combo) => scoreForKill({ type: 'grunt', points: 100, score: 100, value: 100 }, combo),
    },
    {
      label: 'scoreForKill(base, multiplier)',
      call: (combo) => scoreForKill(100, comboMultiplier(combo)),
    },
  ];

  const failures = [];
  for (const convention of conventions) {
    let values;
    try {
      values = combos.map((c) => convention.call(c));
    } catch (err) {
      failures.push(`${convention.label} threw: ${err.message}`);
      continue;
    }
    const positive = values.every((v) => isFiniteNumber(v) && v > 0);
    const nonDecreasing = values.every((v, i) => i === 0 || v >= values[i - 1]);
    const scales = values[values.length - 1] > values[1];
    if (positive && nonDecreasing && scales) {
      // Found the game's convention; the behaviour checks above are the test.
      return;
    }
    failures.push(
      `${convention.label}: values=${JSON.stringify(values)} ` +
        `(positive=${positive}, nonDecreasing=${nonDecreasing}, scales=${scales})`,
    );
  }

  assert.fail(
    'scoreForKill was not positive and combo-scaling under any known signature:\n  ' +
      failures.join('\n  '),
  );
});

test('scoreForKill stays finite at extreme combo', () => {
  // Use whichever simple form yields a number; extreme combo must not
  // produce NaN/Infinity (the multiplier cap should see to that).
  const candidates = [
    () => scoreForKill(1000000),
    () => scoreForKill(100, 1000000),
    () => scoreForKill('grunt', 1000000),
  ];
  const results = [];
  for (const candidate of candidates) {
    try {
      results.push(candidate());
    } catch {
      results.push(undefined);
    }
  }
  assert.ok(
    results.some((v) => isFiniteNumber(v) && v > 0),
    `scoreForKill at extreme combo should stay positive and finite, got ${JSON.stringify(results)}`,
  );
});

// ---------------------------------------------------------------------------
// boothSteerVector (mouse-only booth mode steering)
// ---------------------------------------------------------------------------

test('boothSteerVector is zero inside the deadzone and for bad input', () => {
  const { boothSteerVector } = ClutchLogic;
  assert.equal(typeof boothSteerVector, 'function');
  for (const v of [boothSteerVector(100, 100, 100, 100),
                   boothSteerVector(100, 100, 120, 110), // ~22px < deadzone
                   boothSteerVector(0, 0, NaN, NaN)]) {
    assert.equal(v.x, 0); assert.equal(v.y, 0);
  }
});

test('boothSteerVector points at the cursor, capped at magnitude 1', () => {
  const { boothSteerVector } = ClutchLogic;
  const far = boothSteerVector(0, 0, 1000, 0);
  assert.ok(Math.abs(far.x - 1) < 1e-9 && Math.abs(far.y) < 1e-9, `far right should be full speed, got ${JSON.stringify(far)}`);
  const diag = boothSteerVector(0, 0, 500, 500);
  assert.ok(Math.abs(Math.hypot(diag.x, diag.y) - 1) < 1e-9);
  assert.ok(diag.x > 0 && diag.y > 0);
  const up = boothSteerVector(300, 300, 300, -500);
  assert.ok(up.y < -0.99 && Math.abs(up.x) < 1e-9);
});

test('boothSteerVector eases in proportionally near the cursor', () => {
  const { boothSteerVector } = ClutchLogic;
  const near = Math.hypot(...Object.values(boothSteerVector(0, 0, 70, 0)));
  const mid = Math.hypot(...Object.values(boothSteerVector(0, 0, 130, 0)));
  const far = Math.hypot(...Object.values(boothSteerVector(0, 0, 400, 0)));
  assert.ok(near > 0 && near < mid && mid < far && far <= 1,
    `magnitude should grow with distance: near=${near} mid=${mid} far=${far}`);
});

// ---------------------------------------------------------------------------
// waveThreat / qualityTier / booth timeouts (polish pass)
// ---------------------------------------------------------------------------

test('waveThreat escalates and stays finite', () => {
  const { waveThreat } = ClutchLogic;
  assert.equal(typeof waveThreat, 'function');
  let prev = null;
  for (let w = 1; w <= 12; w++) {
    const t = waveThreat(w);
    assert.ok(t.totalHp > 0 && t.threat > 0 && t.baseDpsSeconds > 0);
    assert.equal(t.total, waveConfig(w).total);
    if (prev) {
      assert.ok(t.totalHp > prev.totalHp, `wave ${w} HP pool should grow`);
      assert.ok(t.threat > prev.threat, `wave ${w} threat should grow`);
    }
    prev = t;
  }
  const late = waveThreat(100);
  assert.ok(Number.isFinite(late.totalHp) && Number.isFinite(late.threat));
  // Wave 1 is all chasers: 7 x 30 HP at hpScale 1.
  assert.equal(waveThreat(1).totalHp, 210);
});

test('qualityTier trims particles and DPR as frame time grows', () => {
  const { qualityTier } = ClutchLogic;
  const full = qualityTier(16.7);
  assert.equal(full.tier, 0); assert.equal(full.particleScale, 1); assert.equal(full.dprCap, 2);
  assert.equal(qualityTier(20).tier, 1);
  assert.equal(qualityTier(33).tier, 2);
  assert.ok(qualityTier(33).particleScale < qualityTier(20).particleScale);
  assert.ok(qualityTier(33).dprCap < qualityTier(16.7).dprCap);
  // Bad input must never degrade quality.
  assert.equal(qualityTier(NaN).tier, 0);
  assert.equal(qualityTier(undefined).tier, 0);
});

test('booth self-service timeouts are booth-friendly', () => {
  // Long enough to read/choose, short enough to reset an idle booth.
  assert.ok(ClutchLogic.BOOTH_UPGRADE_AUTO_PICK >= 15);
  assert.ok(ClutchLogic.BOOTH_UPGRADE_AUTO_PICK <= 40);
  assert.ok(ClutchLogic.BOOTH_GAMEOVER_RESET >= 30);
  assert.ok(ClutchLogic.BOOTH_GAMEOVER_RESET <= 90);
});

// ---------------------------------------------------------------------------
// Regression tests (15 Dec 2026 audit pass)
// ---------------------------------------------------------------------------

test('boot: evaluating index.html with DOM stubs does not throw', () => {
  // loadClutchLogic() now rethrows any boot error; reaching here with a
  // defined ClutchLogic proves DOM init completed. Re-load to be explicit.
  const logic = loadClutchLogic();
  assert.equal(typeof logic.makeRngStreams, 'function');
});

test('makeRngStreams: streams are independent and deterministic', () => {
  const { makeRngStreams } = ClutchLogic;
  const a = makeRngStreams(1234);
  const waveFirst = [a.wave(), a.wave(), a.wave()];
  // Burning combat/fx/upgrade rolls must not shift the wave stream:
  // same seed => same spawns regardless of player actions or particles.
  const b = makeRngStreams(1234);
  for (let i = 0; i < 50; i++) { b.combat(); b.fx(); b.upgrade(); }
  assert.deepEqual([b.wave(), b.wave(), b.wave()], waveFirst);
  // Upgrade offers likewise survive combat/fx consumption.
  const c = makeRngStreams(99);
  const offers = [c.upgrade(), c.upgrade()];
  const d = makeRngStreams(99);
  for (let i = 0; i < 50; i++) { d.combat(); d.fx(); d.wave(); }
  assert.deepEqual([d.upgrade(), d.upgrade()], offers);
  // Different seeds diverge; streams differ from each other.
  assert.notEqual(makeRngStreams(1).wave(), makeRngStreams(2).wave());
  const e = makeRngStreams(7);
  assert.notEqual(e.wave(), e.combat());
});

test('segmentPointDistance: swept bullet cannot tunnel', () => {
  const { segmentPointDistance } = ClutchLogic;
  // Bullet crosses the enemy centre between frames: endpoints are both
  // far, the segment passes through.
  assert.ok(segmentPointDistance(0, 0, 100, 0, 50, 0) < 0.001);
  assert.ok(segmentPointDistance(0, 0, 100, 0, 50, 10) - 10 < 0.001);
  // Beyond the segment end, distance is to the endpoint.
  assert.ok(Math.abs(segmentPointDistance(0, 0, 10, 0, 30, 0) - 20) < 0.001);
  // Degenerate segment behaves like a point.
  assert.ok(Math.abs(segmentPointDistance(5, 5, 5, 5, 5, 9) - 4) < 0.001);
});

test('segmentHitsRect: obstacle blocking along the swept path', () => {
  const { segmentHitsRect } = ClutchLogic;
  const r = { x: 40, y: 40, w: 20, h: 20 };
  assert.equal(segmentHitsRect(0, 50, 100, 50, r), true);   // through
  assert.equal(segmentHitsRect(0, 10, 100, 10, r), false);  // above
  assert.equal(segmentHitsRect(50, 50, 200, 50, r), true);  // starts inside
  assert.equal(segmentHitsRect(0, 0, 39, 39, r), false);    // stops short
  assert.equal(segmentHitsRect(50, 0, 50, 100, r), true);   // vertical through
});

test('pickAutoAimTarget: skips spawn telegraphs, prioritises shooters', () => {
  const { pickAutoAimTarget } = ClutchLogic;
  const telegraphing = { type: 'chaser', x: 10, y: 0, alive: true, spawnIn: 0.3 };
  const hittable = { type: 'chaser', x: 100, y: 0, alive: true, spawnIn: 0 };
  assert.equal(pickAutoAimTarget([telegraphing, hittable], 0, 0), hittable);
  assert.equal(pickAutoAimTarget([telegraphing], 0, 0), null);
  assert.equal(pickAutoAimTarget([], 0, 0), null);
  // A shooter somewhat farther away outranks a nearer chaser.
  const chaser = { type: 'chaser', x: 100, y: 0, alive: true, spawnIn: 0 };
  const shooter = { type: 'shooter', x: 150, y: 0, alive: true, spawnIn: 0 };
  assert.equal(pickAutoAimTarget([chaser, shooter], 0, 0), shooter);
  // But a point-blank chaser still wins over a distant shooter.
  const farShooter = { type: 'shooter', x: 400, y: 0, alive: true, spawnIn: 0 };
  assert.equal(pickAutoAimTarget([chaser, farShooter], 0, 0), chaser);
});

test('accuracyPercent: piercing hits never display above 100%', () => {
  const { accuracyPercent } = ClutchLogic;
  assert.equal(accuracyPercent(150, 100), 100);
  assert.equal(accuracyPercent(50, 100), 50);
  assert.equal(accuracyPercent(0, 100), 0);
  assert.equal(accuracyPercent(10, 0), null);
});

test('dailySeed rejects impossible calendar dates', () => {
  // 2026-02-31 does not exist; it must not seed a phantom day distinct
  // from a real one. It falls back to today, like other bad input.
  assert.equal(dailySeed('2026-02-31'), dailySeed());
  assert.equal(dailySeed('2026-13-01'), dailySeed());
  assert.notEqual(dailySeed('2026-02-28'), dailySeed('2026-03-01'));
});

test('localDateString uses the local calendar day', () => {
  const { localDateString } = ClutchLogic;
  assert.equal(localDateString(new Date(2026, 11, 15, 23, 59)), '2026-12-15');
  assert.equal(localDateString(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
  assert.match(localDateString(), /^\d{4}-\d{2}-\d{2}$/);
});

test('booth pause reset timeout is booth-friendly', () => {
  assert.ok(ClutchLogic.BOOTH_PAUSE_RESET >= 30);
  assert.ok(ClutchLogic.BOOTH_PAUSE_RESET <= 120);
});

// ---------------------------------------------------------------------------
// Regression tests (17 Dec 2026 audit pass)
// ---------------------------------------------------------------------------

test('sanitizeCallsign strips control/bidi chars, caps length, falls back to ACE', () => {
  const { sanitizeCallsign } = ClutchLogic;
  assert.equal(sanitizeCallsign(''), 'ACE');
  assert.equal(sanitizeCallsign('   \t\n  '), 'ACE');
  assert.equal(sanitizeCallsign(null), 'ACE');
  assert.equal(sanitizeCallsign('A\x00B\u202eC\nD'), 'ABCD');
  assert.equal(sanitizeCallsign('  Pro   Player  '), 'Pro Player');
  assert.equal(sanitizeCallsign('12345678901234567890'), '1234567890123456');
});

test('sanitizeLeaderboard rejects coerced non-numbers, bad dates, and breaks ties', () => {
  const { sanitizeLeaderboard } = ClutchLogic;
  const board = sanitizeLeaderboard([
    null,
    'corrupt',
    { name: 'NullScore', score: null, wave: 2 },
    { name: 'EmptyScore', score: '', wave: 2 },
    { name: 'NaNScore', score: NaN, wave: 2 },
    { name: 'InfScore', score: Infinity, wave: 2 },
    { name: 'NegScore', score: -5, wave: 2 },
    { name: 'HugeScore', score: 99999999, wave: 2 },
    { name: 'LostTie', score: 1000, wave: 5, won: false, date: 'bad-date' },
    { name: 'WonTie', score: 1000, wave: 4, won: true, date: '2026-12-17' },
    { name: 'High\x00Name', score: 2500.4, wave: 3, mode: 'daily', won: false, date: '2026-12-17' },
  ]);
  assert.equal(board.length, 3);
  assert.equal(board[0].name, 'HighName');
  assert.equal(board[0].score, 2500);
  assert.equal(board[0].mode, 'daily');
  assert.equal(board[1].name, 'WonTie');
  assert.equal(board[1].date, '2026-12-17');
  assert.equal(board[2].name, 'LostTie');
  assert.equal(board[2].date, '');
});

test('parseBoothParam handles ?booth flag variants cleanly', () => {
  const { parseBoothParam } = ClutchLogic;
  assert.equal(parseBoothParam(''), null);
  assert.equal(parseBoothParam('?foo=1'), null);
  assert.equal(parseBoothParam('?booth'), true);
  assert.equal(parseBoothParam('?foo=1&booth'), true);
  assert.equal(parseBoothParam('?booth=1'), true);
  assert.equal(parseBoothParam('?booth=true'), true);
  assert.equal(parseBoothParam('?booth=0'), false);
  assert.equal(parseBoothParam('?booth=false'), false);
});

test('screenToArena maps DPR-scaled and letterboxed coordinates accurately', () => {
  const { canvasViewport, screenToArena } = ClutchLogic;
  const vp = canvasViewport(1000, 600, 960, 600);
  assert.equal(vp.scale, 1);
  assert.equal(vp.offsetX, 20);
  assert.equal(vp.offsetY, 0);
  const pt = screenToArena(500, 300, { left: 0, top: 0, width: 1000, height: 600 }, 1000, 600, 960, 600);
  assert.ok(Math.abs(pt.x - 480) < 1e-9);
  assert.ok(Math.abs(pt.y - 300) < 1e-9);
  assert.equal(screenToArena(0, 0, { left: 0, top: 0, width: 0, height: 0 }, 960, 600, 960, 600), null);
});

test('boot: ?booth param and SecurityError / corrupted localStorage do not crash', () => {
  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  assert.doesNotThrow(() => loadClutchLogic({ search: '?booth', localStorage: throwingStorage }));

  const corruptStorage = {
    getItem() { return '{not valid json'; },
    setItem() {},
  };
  const { elementsById } = loadClutchLogic({ search: '?booth=1', localStorage: corruptStorage, returnSandbox: true });
  assert.equal(elementsById.get('boothToggle').getAttribute('aria-pressed'), 'true');
});
