const FINGER_BASES = [
  { name: 'index', x: 46 },
  { name: 'middle', x: 58 },
  { name: 'ring', x: 70 },
  { name: 'pinky', x: 82 },
];

export const LETTER_POSES = Object.freeze({
  A: { thumb: 'side', fingers: ['fold', 'fold', 'fold', 'fold'] },
  B: { thumb: 'fold', fingers: ['up', 'up', 'up', 'up'] },
  C: { thumb: 'out', fingers: ['curl', 'curl', 'curl', 'curl'] },
  D: { thumb: 'side', fingers: ['up', 'fold', 'fold', 'fold'], movement: 'up' },
  E: { thumb: 'fold', fingers: ['curl', 'curl', 'curl', 'curl'] },
  F: { thumb: 'out', fingers: ['curl', 'up', 'up', 'up'] },
  G: { thumb: 'side', fingers: ['up', 'fold', 'fold', 'fold'], movement: 'side' },
  H: { thumb: 'side', fingers: ['up', 'up', 'fold', 'fold'], movement: 'side' },
  I: { thumb: 'fold', fingers: ['fold', 'fold', 'fold', 'up'] },
  J: { thumb: 'fold', fingers: ['fold', 'fold', 'fold', 'up'], movement: 'j' },
  K: { thumb: 'between', fingers: ['up', 'up', 'fold', 'fold'], movement: 'up' },
  L: { thumb: 'out', fingers: ['up', 'fold', 'fold', 'fold'] },
  M: { thumb: 'fold', fingers: ['fold', 'fold', 'fold', 'fold'], movement: 'm' },
  N: { thumb: 'fold', fingers: ['fold', 'fold', 'fold', 'fold'], movement: 'n' },
  O: { thumb: 'out', fingers: ['curl', 'curl', 'curl', 'curl'] },
  P: { thumb: 'between', fingers: ['up', 'up', 'fold', 'fold'], movement: 'down' },
  Q: { thumb: 'side', fingers: ['up', 'fold', 'fold', 'fold'], movement: 'down' },
  R: { thumb: 'fold', fingers: ['up', 'fold', 'up', 'fold'], movement: 'cross' },
  S: { thumb: 'fold', fingers: ['fold', 'fold', 'fold', 'fold'], movement: 'over' },
  T: { thumb: 'between', fingers: ['fold', 'fold', 'fold', 'fold'] },
  U: { thumb: 'fold', fingers: ['up', 'up', 'fold', 'fold'] },
  V: { thumb: 'fold', fingers: ['up', 'up', 'fold', 'fold'], movement: 'open' },
  W: { thumb: 'fold', fingers: ['up', 'up', 'up', 'fold'] },
  X: { thumb: 'fold', fingers: ['curl', 'fold', 'fold', 'fold'] },
  Y: { thumb: 'out', fingers: ['fold', 'fold', 'fold', 'up'] },
  Z: { thumb: 'side', fingers: ['up', 'fold', 'fold', 'fold'], movement: 'z' },
});

export function poseForLetter(letter) {
  if (typeof letter !== 'string' || letter.length !== 1) return null;
  return LETTER_POSES[letter.toUpperCase()] || null;
}

export function lettersForText(text) {
  return Array.from(String(text).toUpperCase())
    .filter((char) => /[A-Z ]/.test(char))
    .map((char) => (char === ' ' ? null : char));
}

function fingerMarkup(index, state) {
  const base = FINGER_BASES[index];
  if (state === 'up') {
    return `<line class="finger" x1="${base.x}" y1="84" x2="${base.x}" y2="24" />`;
  }
  if (state === 'curl') {
    return `<polyline class="finger" points="${base.x},84 ${base.x},54 ${base.x + 10},74" />`;
  }
  return `<polyline class="finger" points="${base.x},84 ${base.x},70 ${base.x - 3},80" />`;
}

function thumbMarkup(state) {
  const paths = {
    side: 'M36 104 L18 94 L14 76',
    out: 'M36 104 L14 112 L8 94',
    up: 'M36 104 L16 72',
    between: 'M36 104 L27 90',
    fold: 'M36 104 L24 98 L30 88',
  };
  return `<polyline class="thumb" points="${(paths[state] || paths.fold).replace(/[ML]/g, '').trim()}" />`;
}

export function poseSvg(letter) {
  const pose = poseForLetter(letter);
  if (!pose) return '';
  const upper = letter.toUpperCase();
  const fingers = pose.fingers.map((state, index) => fingerMarkup(index, state)).join('');
  const movement = pose.movement
    ? `<text class="movement" x="102" y="38" text-anchor="middle">${pose.movement === 'cross' ? '×' : '↻'}</text>`
    : '';

  return `<svg viewBox="0 0 120 160" role="img" aria-label="ASL fingerspelling ${upper}">
    <line class="wrist" x1="60" y1="130" x2="60" y2="152" />
    <rect class="palm" x="34" y="80" width="52" height="50" rx="18" />
    ${thumbMarkup(pose.thumb)}
    ${fingers}
    ${movement}
    <text class="letter" x="60" y="150" text-anchor="middle">${upper}</text>
  </svg>`;
}

if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const app = window.OpenHandsAccess;
  let tokens = [];
  let index = 0;
  let timer = null;
  let lastText = '';

  function speed() {
    const value = Number.parseInt($('signSpeed').value, 10);
    return Number.isFinite(value) ? value : 600;
  }

  function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function setStatus(text) {
    $('signOutputStatus').textContent = text;
  }

  function renderToken(token) {
    if (token === null) {
      $('signAvatar').innerHTML = '<div class="sign-space">space</div>';
      return;
    }
    $('signAvatar').innerHTML = poseSvg(token);
  }

  function step() {
    if (index >= tokens.length) {
      stop();
      $('playSignOutput').disabled = false;
      setStatus('Finished. Press replay to show it again.');
      return;
    }
    const token = tokens[index];
    renderToken(token);
    index += 1;
    setStatus(`Showing ${index} of ${tokens.length}`);
    timer = setTimeout(step, token === null ? Math.max(200, speed() / 2) : speed());
  }

  function play(text) {
    stop();
    lastText = text || lastText;
    tokens = lettersForText(lastText);
    index = 0;
    $('playSignOutput').disabled = true;
    if (tokens.length === 0) {
      $('signAvatar').innerHTML = '<div class="sign-space">—</div>';
      setStatus('No letters to show.');
      $('playSignOutput').disabled = false;
      return;
    }
    $('signOutputText').textContent = lastText;
    step();
  }

  document.addEventListener('openhands-caption', (event) => {
    if (!app || app.state.role !== 'deaf') return;
    const text = event.detail && event.detail.text;
    if (!text) return;
    play(text);
  });

  $('playSignOutput').addEventListener('click', () => play(lastText));
  $('signSpeed').addEventListener('input', () => {
    $('signSpeedValue').textContent = `${speed()} ms`;
  });
}
