// Realistisk stand-in for familiens rigtige data pr. 9. december 2026.
// Antal bøger og sidetal pr. læser svarer til produktion: 9.673 sider i alt.
// Formatet er det gamle v2-format — uden `shelf` og `profiles` — præcis som det ligger på enhederne og i operationsloggen i dag.
const hex = number => number.toString(16).padStart(12, '0');
const bookId = number => `10000000-0000-4000-8000-${hex(number)}`;
const operationId = number => `20000000-0000-4000-8000-${hex(number)}`;

const rows = [
  ['hugo', 'Harry Potter og De Vises Sten', 'J.K. Rowling', 303, '2026-08-09', '🤩', 'Vildt god!'],
  ['hugo', 'Harry Potter og Hemmelighedernes Kammer', 'J.K. Rowling', 336, '2026-08-21', '😍', ''],
  ['hugo', 'Harry Potter og Fangen fra Azkaban', 'J.K. Rowling', 414, '2026-09-03', '😱', 'Dementorerne er uhyggelige'],
  ['hugo', 'Harry Potter og Flammernes Pokal', 'J.K. Rowling', 662, '2026-09-24', '🤩', ''],
  ['hugo', 'Harry Potter og Føniksordenen', 'J.K. Rowling', 870, '2026-10-19', '😭', 'Sirius :('],
  ['hugo', 'Harry Potter og Halvblodsprinsen', 'J.K. Rowling', 608, '2026-11-02', '😱', ''],
  ['hugo', 'Skammerens datter', 'Lene Kaaberbøl', 460, '2026-11-12', '😍', ''],
  ['hugo', 'Skammertegnet', 'Lene Kaaberbøl', 398, '2026-11-20', '🤩', ''],
  ['hugo', 'Slangens gave', 'Lene Kaaberbøl', 420, '2026-11-29', '😍', ''],
  ['hugo', 'Skammerkrigen', 'Lene Kaaberbøl', 380, '2026-12-06', '🤩', 'Sidste bog i serien'],
  ['jacob', 'Projekt Hail Mary', 'Andy Weir', 180, '2026-08-05', '🤩', ''],
  ['jacob', 'Atomvaner', 'James Clear', 250, '2026-08-14', '😍', ''],
  ['jacob', 'Sapiens', 'Yuval Noah Harari', 310, '2026-08-29', '🤩', ''],
  ['jacob', 'Den der lever stille', 'Leonora Christina Skov', 224, '2026-09-08', '😭', ''],
  ['jacob', 'Meter i sekundet', 'Stine Pilgaard', 198, '2026-09-17', '😂', 'Sjov!'],
  ['jacob', 'Tænke hurtigt og langsomt', 'Daniel Kahneman', 265, '2026-10-01', '🥱', ''],
  ['jacob', 'Kongens fald', 'Johannes V. Jensen', 301, '2026-10-15', '😍', ''],
  ['jacob', 'Hvis det er', 'Helle Helle', 276, '2026-10-28', '😍', ''],
  ['jacob', 'Marsmanden', 'Andy Weir', 242, '2026-11-08', '🤩', ''],
  ['jacob', 'Dune', 'Frank Herbert', 287, '2026-11-22', '😱', ''],
  ['jacob', 'Klara og solen', 'Kazuo Ishiguro', 216, '2026-12-04', '😍', ''],
  ['marie', 'Hvor flodkrebsene synger', 'Delia Owens', 412, '2026-08-18', '😍', ''],
  ['marie', 'De syv søstre', 'Lucinda Riley', 356, '2026-09-12', '🤩', ''],
  ['marie', 'Lektioner i kemi', 'Bonnie Garmus', 298, '2026-10-06', '😂', ''],
  ['marie', 'Pigen med nålene', 'Dea Trier Mørch', 334, '2026-11-01', '😭', ''],
  ['marie', 'Barndommens gade', 'Tove Ditlevsen', 344, '2026-11-27', '😍', 'Smuk'],
  ['alfred', 'Vitello vil have en far', 'Kim Fupz Aakeson', 147, '2026-09-20', '😂', 'Sjov bog'],
  ['alfred', 'Kaptajn Underhyler', 'Dav Pilkey', 182, '2026-11-15', '😂', '']
];

const live = rows.map(([reader, title, author, pages, date, emoji, comment], index) => ({
  id: bookId(index + 1), title, author, pages, reader, emoji, comment, date,
  createdAt: `${date}T18:00:00.000Z`, updatedAt: `${date}T18:00:00.000Z`, deletedAt: null
}));

// "Dune" blev først tastet med forkert sidetal og rettet bagefter.
const dune = live.find(book => book.title === 'Dune');
const duneFirstVersion = { ...dune, pages: 278 };
dune.updatedAt = '2026-11-23T07:30:00.000Z';

// En bog der blev tastet ved en fejl og slettet igen (ligger i papirkurven som tombstone).
const mistakeCreated = { id: bookId(99), title: 'Tastet forkert', author: '', pages: 999, reader: 'jacob', emoji: '🤩', comment: '', date: '2026-10-10',
  createdAt: '2026-10-10T18:00:00.000Z', updatedAt: '2026-10-10T18:00:00.000Z', deletedAt: null };
const mistakeDeleted = { ...mistakeCreated, updatedAt: '2026-10-10T18:05:00.000Z', deletedAt: '2026-10-10T18:05:00.000Z' };

export const familyBooks = [...live, mistakeDeleted];

// Sådan ser en enheds localStorage-kopi (nøglen familielaeseraket-v2) ud i dag.
export const familyState = { books: familyBooks, prize: 'Jubiii!', prizeUpdatedAt: '2026-08-02T10:00:00.000Z', celebrated: [25], muted: false };

// Sådan ser serverens operationslog ud i dag: én upsert pr. bogversion plus præmien.
let counter = 0;
const upsert = book => ({ operationId: operationId(++counter), type: 'upsert', createdAt: book.updatedAt, book });
export const familyOperations = [
  { operationId: operationId(++counter), type: 'settings', createdAt: '2026-08-02T10:00:00.000Z', updatedAt: '2026-08-02T10:00:00.000Z', prize: 'Jubiii!' },
  ...live.map(book => upsert(book === dune ? duneFirstVersion : book)),
  upsert(dune),
  upsert(mistakeCreated),
  upsert(mistakeDeleted)
];

export const expected = {
  total: 9673,
  bookCount: 28,
  readers: { marie: { books: 5, pages: 1744 }, jacob: { books: 11, pages: 2749 }, alfred: { books: 2, pages: 329 }, hugo: { books: 10, pages: 4851 } }
};
