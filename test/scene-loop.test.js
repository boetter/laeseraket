import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameLoop } from '../src/scene/scene.js';

// En falsk requestAnimationFrame: kaldene venter i en kø, til testen selv "tegner" et billede.
function fakeFrames() {
  const queue = new Map();
  let next = 0;
  return {
    schedule: (callback) => {
      next += 1;
      queue.set(next, callback);
      return next;
    },
    unschedule: (handle) => queue.delete(handle),
    pending: () => queue.size,
    run(now) {
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(now);
    }
  };
}

test('billedløkken: en bøn om et billede inde fra et billede giver aldrig en løkke mere', () => {
  const frames = fakeFrames();
  let drawn = 0;
  let loop;
  loop = createFrameLoop({
    schedule: frames.schedule,
    unschedule: frames.unschedule,
    // Som en billedtekst under "Flyv med": den beder om et billede midt i et billede.
    draw: () => {
      drawn += 1;
      loop.request();
      loop.request();
    },
    keepGoing: () => true
  });
  loop.request();
  loop.request();
  assert.equal(frames.pending(), 1);
  for (let i = 1; i <= 5; i += 1) {
    frames.run(i * 16);
    assert.equal(frames.pending(), 1, `efter billede ${i} venter der stadig kun ét`);
  }
  assert.equal(drawn, 5, 'ét billede ad gangen, aldrig flere pr. omgang');
});

test('billedløkken: står løkken stille, tegnes der kun det ene billede, der blev bedt om', () => {
  const frames = fakeFrames();
  let drawn = 0;
  let asked = false;
  let loop;
  loop = createFrameLoop({
    schedule: frames.schedule,
    unschedule: frames.unschedule,
    draw: () => {
      drawn += 1;
      // Et stillbillede, der beder om at blive tegnet én gang mere (fx efter en label er flyttet).
      if (!asked) {
        asked = true;
        loop.request();
      }
    },
    keepGoing: () => false
  });
  loop.request();
  frames.run(16);
  assert.equal(frames.pending(), 1);
  frames.run(32);
  assert.equal(frames.pending(), 0);
  assert.equal(drawn, 2);
});

test('billedløkken: cancel fjerner det ventende billede, og løkken kan startes igen', () => {
  const frames = fakeFrames();
  let drawn = 0;
  const loop = createFrameLoop({
    schedule: frames.schedule,
    unschedule: frames.unschedule,
    draw: () => {
      drawn += 1;
    },
    keepGoing: () => true
  });
  loop.request();
  assert.equal(loop.pending(), true);
  loop.cancel();
  assert.equal(loop.pending(), false);
  assert.equal(frames.pending(), 0);
  frames.run(16);
  assert.equal(drawn, 0);
  loop.request();
  frames.run(32);
  assert.equal(drawn, 1);
  assert.equal(frames.pending(), 1);
});
