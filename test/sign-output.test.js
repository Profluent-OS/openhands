import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LETTER_POSES,
  lettersForText,
  poseForLetter,
  poseSvg,
} from '../public/sign-output.js';

test('all A-Z letters have a pose', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  for (const letter of alphabet) {
    const pose = poseForLetter(letter);
    assert.ok(pose, `missing pose for ${letter}`);
    assert.equal(pose.fingers.length, 4);
  }
  assert.equal(Object.keys(LETTER_POSES).length, 26);
});

test('pose lookup is case-insensitive and rejects non-letters', () => {
  assert.deepEqual(poseForLetter('a'), poseForLetter('A'));
  assert.equal(poseForLetter('1'), null);
  assert.equal(poseForLetter('AB'), null);
  assert.equal(poseForLetter(''), null);
});

test('text is converted to letters with space pauses', () => {
  assert.deepEqual(lettersForText('Hi, deaf!'), ['H', 'I', null, 'D', 'E', 'A', 'F']);
  assert.deepEqual(lettersForText('123'), []);
});

test('pose SVG labels the letter safely', () => {
  const svg = poseSvg('l');
  assert.match(svg, /aria-label="ASL fingerspelling L"/);
  assert.match(svg, />L<\/text>/);
  assert.equal(poseSvg('1'), '');
});
