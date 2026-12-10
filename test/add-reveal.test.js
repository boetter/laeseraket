import test from 'node:test';
import assert from 'node:assert/strict';
import { revealShift } from '../src/ui/home-add.js';

// "Send siderne afsted" på en telefon: linjen om det, der mangler, og feltet, den taler om, skal
// kunne ses efter trykket — uden at siden hopper, når de allerede kan.

const phone = { top: 0, bottom: 760 };   // 844 høj, bundbjælken fra 760

test('revealShift: står boksen allerede synligt, rulles der ikke', () => {
  assert.equal(revealShift({ top: 200, bottom: 400 }, phone), 0);
  assert.equal(revealShift({ top: 20, bottom: 740 }, phone), 0);
});

test('revealShift: ligger boksen over skærmen, rulles der op, så toppen ses med luft til ringen', () => {
  assert.equal(revealShift({ top: -300, bottom: -150 }, phone), -320);
  assert.equal(revealShift({ top: 10, bottom: 120 }, phone), -10);
});

test('revealShift: ligger boksen under skærmen eller bag bundbjælken, rulles der ned til den', () => {
  assert.equal(revealShift({ top: 900, bottom: 1000 }, phone), 260);
  assert.equal(revealShift({ top: 700, bottom: 750 }, phone), 10);
});

test('revealShift: er boksen højere end det synlige stykke, er det toppen, der vises', () => {
  assert.equal(revealShift({ top: 500, bottom: 1500 }, phone), 480);
  assert.equal(revealShift({ top: -500, bottom: 1500 }, phone), -520);
});

test('revealShift: skærmtastaturet flytter det synlige stykke (visualViewport)', () => {
  const keyboard = { top: 120, bottom: 420 };
  assert.equal(revealShift({ top: 300, bottom: 380 }, keyboard), 0);
  assert.equal(revealShift({ top: 380, bottom: 460 }, keyboard), 60);
  assert.equal(revealShift({ top: 0, bottom: 80 }, keyboard, 0), -120);
});
