// Demo-data til udvikling og test: familiens fixture-bøger (fixtures/family.js) suppleret med
// boghylder og figurer, så alle visninger har noget at vise. Kun til udvikling — ikke en del af appen.
//   node scripts/dev-server.mjs --seed   +   POST /__dev/seed med demoOperations
import { createShelfItem, stableUuid } from '../src/state.js';

const at = '2026-12-05T16:00:00.000Z';

function shelf(reader, status, title, author, pages = 0, progress = 0, note = '') {
  const item = createShelfItem({ reader, status, title, author, pages, progress, note }, at, stableUuid(`demo:shelf:${reader}:${title}`));
  return { operationId: stableUuid(`demo:op:shelf:${reader}:${title}`), type: 'shelf', createdAt: at, item };
}

const profile = (reader, avatar) => ({ operationId: stableUuid(`demo:op:profile:${reader}`), type: 'profile', createdAt: at, updatedAt: at, reader, avatar });

export const demoOperations = [
  profile('hugo', '🐲'),
  profile('marie', '🦊'),
  profile('jacob', '🤖'),
  // Alfred har ikke valgt figur endnu: så ses forbogstavet.
  shelf('hugo', 'reading', 'Harry Potter og Dødsregalierne', 'J.K. Rowling', 607, 109),
  shelf('hugo', 'reading', 'Vildheks: Ildprøven', 'Lene Kaaberbøl', 160, 121, 'Læser den sammen med far'),
  shelf('hugo', 'wish', 'Ringenes Herre', 'J.R.R. Tolkien', 1077),
  shelf('hugo', 'wish', 'Percy Jackson og lyntyven', 'Rick Riordan', 352),
  shelf('hugo', 'wish', 'Hobbitten', 'J.R.R. Tolkien', 310),
  shelf('hugo', 'wish', 'Den uendelige historie', 'Michael Ende'),
  shelf('hugo', 'wish', 'Eragon', 'Christopher Paolini', 592),
  shelf('marie', 'reading', 'Tante Ulrikkes vej', 'Rolf Sparre Johansson', 254, 157),
  shelf('marie', 'wish', 'Meter i sekundet', 'Stine Pilgaard', 264),
  shelf('jacob', 'wish', 'Sapiens', 'Yuval Noah Harari', 512),
  shelf('jacob', 'wish', 'Projekt Hail Mary', 'Andy Weir', 476),
  shelf('alfred', 'reading', 'Gummi-Tarzan', 'Ole Lund Kirkegaard', 96, 34)
];
