export const GOAL = 20_000;
export const PERSON_GOAL = 5_000;
export const CHALLENGE = { start: '2026-08-01', end: '2027-08-01' };
export const READERS = [
  { id: 'marie', name: 'Marie', color: '#FF7AC3' },
  { id: 'jacob', name: 'Jacob', color: '#6FB4FF' },
  { id: 'alfred', name: 'Alfred', color: '#FFC94D' },
  { id: 'hugo', name: 'Hugo', color: '#5CE08A' }
];
export const EMOJIS = ['🤩', '😍', '😂', '😭', '😱', '🥱'];
export const STORAGE_KEY = 'familielaeseraket-v2';
export const OUTBOX_KEY = 'familielaeseraket-outbox-v2';
export const SHELF_STATUSES = ['reading', 'wish'];
export const AVATARS = ['🦊', '🐼', '🦄', '🐯', '🐸', '🐙', '🦖', '🐧', '🤖', '👽', '🧙', '🦸', '🐱', '🐶', '🦁', '🐲'];
export const REJECTED_KEY = 'familielaeseraket-rejected-v2';
export const BACKUP_KEY = 'familielaeseraket-v2-backup-foer-boghylde';
export const UI_KEY = 'familielaeseraket-ui-v1';
// Den største operation serveren tager imod (bytes som UTF-8 JSON). Klienten bruger samme grænse,
// så den aldrig gemmer en ændring, som serveren altid vil afvise.
export const MAX_OPERATION_BYTES = 16_384;
// Et nyt versionsstempel skal ligge før denne dato. Grænsen følger bevidst ikke uret: enheder med
// forkert dato (børn stiller den frem i spil) skal blive ved med at virke. Den holder kun absurde
// stempler ude, som ellers ville gøre en post umulig at rette eller slette.
export const STAMP_LIMIT = '2100-01-01T00:00:00.000Z';

// Rangstigen går efter færdiglæste sider, så der altid er et næste trin inden for rækkevidde.
export const RANKS = [
  { level: 1, id: 'rumkadet', min: 0, title: 'Rumkadet' },
  { level: 2, id: 'stjernespejder', min: 250, title: 'Stjernespejder' },
  { level: 3, id: 'maanepilot', min: 500, title: 'Månepilot' },
  { level: 4, id: 'raketfoerer', min: 1000, title: 'Raketfører' },
  { level: 5, id: 'kometjaeger', min: 1750, title: 'Kometjæger' },
  { level: 6, id: 'planetforsker', min: 2500, title: 'Planetforsker' },
  { level: 7, id: 'galaksekaptajn', min: 3500, title: 'Galaksekaptajn' },
  { level: 8, id: 'rumhelt', min: 5000, title: 'Rumhelt' },
  { level: 9, id: 'stjerneadmiral', min: 7500, title: 'Stjerneadmiral' },
  { level: 10, id: 'univers-legende', min: 10000, title: 'Univers-legende' }
];

// Medaljerne i visningsrækkefølge. Reglerne bag dem bor i src/derive.js.
export const BADGES = [
  { id: 'first', emoji: '🚀', title: 'Første bog', description: 'Læs din første bog' },
  { id: 'books5', emoji: '📚', title: '5 bøger', description: 'Læs fem bøger' },
  { id: 'books10', emoji: '🦉', title: 'Læseugle', description: 'Læs ti bøger' },
  { id: 'pages1000', emoji: '🌙', title: '1.000 sider', description: 'Læs 1.000 sider' },
  { id: 'pages2500', emoji: '⭐', title: '2.500 sider', description: 'Læs 2.500 sider' },
  { id: 'goal', emoji: '🏆', title: 'Personligt mål', description: 'Nå dit mål på 5.000 sider' },
  { id: 'big300', emoji: '🐘', title: 'Tyk bog', description: 'Læs en bog på 300 sider eller mere' },
  { id: 'big500', emoji: '🦕', title: 'Kæmpebog', description: 'Læs en bog på 500 sider eller mere' },
  { id: 'bookworm', emoji: '🐛', title: 'Bogorm', description: 'Læs tre bøger på én måned' },
  { id: 'shelf3', emoji: '🔭', title: 'Stjernekigger', description: 'Hav tre bøger på din boghylde' },
  { id: 'finisher', emoji: '🎯', title: 'Fuldtræffer', description: 'Læs en bog færdig fra din boghylde' },
  { id: 'bonus', emoji: '💫', title: 'Bonusrunde', description: 'Læs 7.500 sider' }
];
