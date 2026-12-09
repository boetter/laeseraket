import test from 'node:test';
import assert from 'node:assert/strict';
import { marksUnderRocket } from '../src/ui/journey.js';

// Banen på en bred skærm: starter ved 70 px og er 1.000 px lang; mærketeksterne er ca. 44 px brede.
const wide = (share) => marksUnderRocket({
  share,
  left: 70,
  span: 1000,
  marks: [0.25, 0.5, 0.75].map((at) => ({ share: at, width: 44 }))
});

test('2D-banen: ved 48,4 % står raketten på "10.000 / 50 %" — den tekst flyttes væk', () => {
  assert.deepEqual(wide(0.484), [false, true, false]);
});

test('2D-banen: raketten flytter kun den tekst, den står på', () => {
  assert.deepEqual(wide(0), [false, false, false]);
  assert.deepEqual(wide(0.1), [false, false, false], 'raketten er endnu ikke nået hen til 25 %');
  assert.deepEqual(wide(0.2), [true, false, false], 'næsen er allerede over 25 %');
  assert.deepEqual(wide(0.25), [true, false, false]);
  assert.deepEqual(wide(0.6), [false, false, false], 'raketten er fløjet forbi 50 %');
  assert.deepEqual(wide(0.7), [false, false, true]);
  assert.deepEqual(wide(1), [false, false, false]);
});

test('2D-banen: næsen tæller med, halen kun lidt — og et mærke uden bredde flyttes kun under raketten', () => {
  // Næsen når 89 px frem: mærket 80 px foran raketten er dækket, 140 px foran er det ikke.
  const ahead = (gap) => marksUnderRocket({ share: 0.4, left: 0, span: 1000, marks: [{ share: 0.4 + gap / 1000, width: 0 }] })[0];
  assert.equal(ahead(80), true);
  assert.equal(ahead(140), false);
  assert.equal(ahead(-20), false, 'et mærke 20 px bag raketten er fri');
});

test('2D-banen: andele uden for 0–1 klemmes ind på banen', () => {
  assert.deepEqual(marksUnderRocket({ share: 2, left: 0, span: 100, marks: [{ share: 1, width: 10 }] }), [true]);
  assert.deepEqual(marksUnderRocket({ share: Number.NaN, left: 0, span: 1000, marks: [{ share: 0.5, width: 10 }] }), [false]);
});
