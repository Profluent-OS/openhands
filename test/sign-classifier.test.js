import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyAsl, fingerRatios, SUPPORTED_ASL_LABELS } from '../public/sign-classifier.js';

function makeLandmarks(state = {}) {
  const landmarks = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  landmarks[0] = { x: 0, y: 0, z: 0 };

  const fingers = [
    { key: 'thumb', mcp: 1, pip: 3, tip: 4, x: 0.05, y: 0.08 },
    { key: 'index', mcp: 5, pip: 6, tip: 8, x: 0.12, y: 0.16 },
    { key: 'middle', mcp: 9, pip: 10, tip: 12, x: 0.17, y: 0.16 },
    { key: 'ring', mcp: 13, pip: 14, tip: 16, x: 0.22, y: 0.16 },
    { key: 'pinky', mcp: 17, pip: 18, tip: 20, x: 0.27, y: 0.16 },
  ];

  for (const finger of fingers) {
    const extended = Boolean(state[finger.key]);
    landmarks[finger.mcp] = { x: finger.x, y: finger.y * 0.4, z: 0 };
    landmarks[finger.pip] = { x: finger.x, y: finger.y, z: 0 };
    landmarks[finger.tip] = extended
      ? { x: finger.x, y: finger.y * 2.2, z: 0 }
      : { x: finger.x + (finger.key === 'thumb' ? 0.01 : 0), y: finger.y * 0.55, z: 0 };
  }

  return landmarks;
}

test('finger ratios are computed for all five fingers', () => {
  const ratios = fingerRatios(makeLandmarks());
  assert.deepEqual(Object.keys(ratios).sort(), ['index', 'middle', 'pinky', 'ring', 'thumb']);
});

test('classifies constrained ASL letters', () => {
  const cases = [
    ['A', {}],
    ['B', { index: true, middle: true, ring: true, pinky: true }],
    ['D', { index: true }],
    ['I', { pinky: true }],
    ['L', { thumb: true, index: true }],
    ['U', { index: true, middle: true }],
    ['W', { index: true, middle: true, ring: true }],
  ];

  for (const [label, state] of cases) {
    const result = classifyAsl(makeLandmarks(state));
    assert.equal(result.label, label, `expected ${label}`);
    assert.ok(result.confidence >= 0.7, `${label} confidence too low: ${result.confidence}`);
  }
});

test('all supported labels are emitted by the fixture set', () => {
  const emitted = new Set();
  for (const label of SUPPORTED_ASL_LABELS) {
    const cases = {
      A: {},
      B: { index: true, middle: true, ring: true, pinky: true },
      D: { index: true },
      I: { pinky: true },
      L: { thumb: true, index: true },
      U: { index: true, middle: true },
      W: { index: true, middle: true, ring: true },
    };
    emitted.add(classifyAsl(makeLandmarks(cases[label])).label);
  }
  assert.deepEqual([...emitted].sort(), [...SUPPORTED_ASL_LABELS].sort());
});

test('open hand is reported but not emitted as an ASL letter', () => {
  const result = classifyAsl(makeLandmarks({ thumb: true, index: true, middle: true, ring: true, pinky: true }));
  assert.equal(result.label, 'OPEN');
  assert.ok(!SUPPORTED_ASL_LABELS.includes(result.label));
});

test('unmapped hand shapes return no label', () => {
  const result = classifyAsl(makeLandmarks({ index: true, ring: true }));
  assert.equal(result.label, null);
  assert.equal(result.reason, 'unmapped');
});

test('missing landmarks fail safely', () => {
  const result = classifyAsl([]);
  assert.equal(result.label, null);
  assert.equal(result.confidence, 0);
  assert.equal(result.reason, 'no-hand');
});
