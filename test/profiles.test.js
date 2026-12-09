import test from 'node:test';
import assert from 'node:assert/strict';
import { AVATARS, READERS } from '../src/config.js';
import { applyOperation, mergeOperations, mergeStates, sanitizeState, stableUuid, validProfile, validateOperation, validateProfile } from '../src/state.js';
import { validateOperation as serverValidateOperation } from '../netlify/functions/validation.mjs';

const T0 = '2026-12-01T10:00:00.000Z';
const T1 = '2026-12-02T10:00:00.000Z';
let counter = 0;
const profileOp = (reader, avatar, updatedAt = T0) => ({ operationId: stableUuid(`profil-${++counter}`), type: 'profile', createdAt: updatedAt, updatedAt, reader, avatar });

const assertClean = () => {
  assert.equal({}.avatar, undefined, 'Object.prototype må ikke være forurenet');
  assert.equal({}.updatedAt, undefined, 'Object.prototype må ikke være forurenet');
  assert.equal(Object.prototype.hasOwnProperty.call(Object.prototype, 'avatar'), false);
};

test('konstanter: 16 avatarer og fire læsere', () => {
  assert.equal(AVATARS.length, 16);
  assert.equal(new Set(AVATARS).size, 16);
  assert.deepEqual(READERS.map(reader => reader.id), ['marie', 'jacob', 'alfred', 'hugo']);
});

test('gyldige profiler accepteres og flettes med sidste skriver vinder', () => {
  for (const { id } of READERS) {
    for (const avatar of AVATARS) {
      assert.deepEqual(validateOperation(profileOp(id, avatar)), { ok: true });
    }
  }
  assert.equal(validProfile({ avatar: '🦊', updatedAt: T0 }), true);
  let state = applyOperation({}, profileOp('hugo', '🦖', T0));
  assert.deepEqual(state.profiles, { hugo: { avatar: '🦖', updatedAt: T0 } });
  state = applyOperation(state, profileOp('hugo', '🐲', T1));
  assert.equal(state.profiles.hugo.avatar, '🐲');
  state = applyOperation(state, profileOp('hugo', '🐱', T0));
  assert.equal(state.profiles.hugo.avatar, '🐲', 'en ældre ændring må ikke vinde');
  state = applyOperation(state, profileOp('hugo', '🐶', T1));
  assert.equal(state.profiles.hugo.avatar, '🐲', 'uafgjort beholder den eksisterende');
  const merged = mergeStates({ profiles: { marie: { avatar: '🦄', updatedAt: T1 } } }, state);
  assert.deepEqual(merged.profiles, { marie: { avatar: '🦄', updatedAt: T1 }, hugo: { avatar: '🐲', updatedAt: T1 } });
  const folded = mergeOperations([profileOp('alfred', '🐸', T1), profileOp('alfred', '🐧', T0), profileOp('alfred', '🤖', T1)]);
  assert.deepEqual(folded.profiles, { alfred: { avatar: '🐸', updatedAt: T1 } });
});

test('ukendte læsere, avatarer og datoer afvises med danske fejl', () => {
  const cases = [
    [profileOp('mormor', '🦊'), 'Ukendt læser'],
    [profileOp(undefined, '🦊'), 'Ukendt læser'],
    [profileOp('hugo', '💩'), 'Ukendt avatar'],
    [profileOp('hugo', '<img src=x onerror=alert(1)>'), 'Ukendt avatar'],
    [profileOp('hugo', undefined), 'Ukendt avatar'],
    [{ ...profileOp('hugo', '🦊'), updatedAt: 'i går' }, 'Versionsdatoen er ugyldig']
  ];
  for (const [operation, error] of cases) {
    assert.deepEqual(validateOperation(operation), { ok: false, error });
    assert.deepEqual(serverValidateOperation(operation), { ok: false, error });
    assert.deepEqual(applyOperation({}, operation).profiles, {});
    assert.deepEqual(mergeOperations([operation]).profiles, {});
  }
  // Ligesom for bøger tjekker klientens applyOperation ikke operation-id — det gør serveren.
  const badId = { ...profileOp('hugo', '🦊'), operationId: 'x' };
  assert.deepEqual(validateOperation(badId), { ok: false, error: 'Operation-id skal være et UUID' });
  assert.deepEqual(mergeOperations([badId]).profiles, {});
  assert.equal(validateProfile({ avatar: '🦊' }), 'Versionsdatoen er ugyldig');
  assert.equal(validateProfile(null), 'Ukendt avatar');
});

test('prototype-forurening via profiler er umulig', () => {
  const evil = ['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', 'valueOf'];
  for (const reader of evil) {
    const operation = profileOp(reader, '🦊');
    assert.deepEqual(validateOperation(operation), { ok: false, error: 'Ukendt læser' });
    const applied = applyOperation({}, operation);
    assert.deepEqual(Object.keys(applied.profiles), []);
    const folded = mergeOperations([operation]);
    assert.deepEqual(Object.keys(folded.profiles), []);
    assertClean();
  }
  // Rå JSON med __proto__ som rigtig nøgle (sådan ser det ud efter JSON.parse fra netværket).
  const hostile = JSON.parse('{"profiles":{"__proto__":{"avatar":"🦊","updatedAt":"2026-12-01T10:00:00.000Z"},"constructor":{"avatar":"🦊","updatedAt":"2026-12-01T10:00:00.000Z"},"hugo":{"avatar":"🦖","updatedAt":"2026-12-01T10:00:00.000Z","polluted":true}}}');
  const state = sanitizeState(hostile);
  assert.deepEqual(state.profiles, { hugo: { avatar: '🦖', updatedAt: T0 } }, 'kun kendte læsere og kendte felter overlever');
  assert.equal(Object.getPrototypeOf(state.profiles), Object.prototype);
  const merged = mergeStates({}, hostile);
  assert.deepEqual(merged.profiles, { hugo: { avatar: '🦖', updatedAt: T0 } });
  const folded = mergeOperations([], hostile);
  assert.deepEqual(folded.profiles, { hugo: { avatar: '🦖', updatedAt: T0 } });
  // Arvede egenskaber tæller ikke som profiler.
  const inherited = Object.create({ hugo: { avatar: '🦊', updatedAt: T0 } });
  assert.deepEqual(sanitizeState({ profiles: inherited }).profiles, {});
  assertClean();
});

test('profiler med skrald som indhold ignoreres', () => {
  for (const profiles of [null, 5, 'hugo', [], [{ avatar: '🦊' }], { hugo: null }, { hugo: 'x' }, { hugo: { avatar: '🦊', updatedAt: 5 } }]) {
    assert.deepEqual(sanitizeState({ profiles }).profiles, {});
  }
});

test('en figur kræver et tidspunkt i den præcise form, appen selv skriver', () => {
  for (const stamp of ['Wed, 09 Dec 2026 10:00:00 GMT', '2026-12-09T10:00:00Z']) {
    const operation = profileOp('hugo', '🦊', stamp);
    assert.deepEqual(validateOperation(operation), { ok: false, error: 'Versionsdatoen er ugyldig' });
    assert.deepEqual(serverValidateOperation(operation), { ok: false, error: 'Versionsdatoen er ugyldig' });
    assert.equal(validProfile({ avatar: '🦊', updatedAt: stamp }), false);
    assert.deepEqual(sanitizeState({ profiles: { hugo: { avatar: '🦊', updatedAt: stamp } } }).profiles, {});
  }
  assert.deepEqual(validateOperation(profileOp('hugo', '🦊', '2026-12-09T10:00:00.000Z')), { ok: true });
});
