// The players' portraits, drawn as SVG: a head for a person, a robot for a bot.
// A person can choose one of CHOICES, by its number; the server passes that on,
// so everyone sees the same face for the same player. For whoever has not
// chosen, and for the bots, the name decides what it looks like.
//
// `portrait({ name, bot, face })` gives { id, markup }: the markup of a <symbol>
// with that id, to be put on the page once and then shown with <use> as often as
// needed. It holds only numbers and colours picked below, never the name itself.

// The same name always gives the same numbers (FNV-1a, then stirred).
export function seedOf(text) {
  let h = 0x811c9dc5;
  for (const ch of String(text)) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

// One choice after another out of a seed, each independent of the others.
function chooser(seed) {
  let state = seed || 1;
  return (list) => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return list[state % list.length];
  };
}

// Light, middle and shade of a skin; the blush on cheeks and nose; the lips.
const SKINS = [
  ['#ffe9dc', '#f6cdb6', '#d99f84', '#ee8a74', '#b9604f'],
  ['#ffe2cf', '#f0c0a2', '#cf9073', '#e87f66', '#ad5745'],
  ['#fbd8bb', '#e6b08a', '#c08059', '#dd7657', '#9f4f3b'],
  ['#efc49b', '#d09a6b', '#a66f45', '#c96a48', '#8c4631'],
  ['#c99468', '#a87146', '#7d4e2c', '#ad5637', '#6d3222'],
  ['#9c6b4a', '#7a4d31', '#57341f', '#8f4630', '#4e2418'],
];
// Light, middle and dark of a head of hair.
const BROWN = ['#6b5a4f', '#3b2e27', '#1f1713'], BLACK = ['#5b5452', '#2c2726', '#141111'],
      CHESTNUT = ['#8a6348', '#573a28', '#332015'], RED = ['#b06a45', '#7c4326', '#4b2412'],
      BLOND = ['#e3bd84', '#bb8d50', '#80592a'], GREY = ['#c9c7c6', '#93908f', '#5f5c5b'];
const DARK_HAIR = [BROWN, BLACK, BROWN, BLACK, CHESTNUT, BROWN, BLACK, GREY];
const ANY_HAIR = [BROWN, BLACK, BROWN, BLACK, CHESTNUT, BROWN, BLACK, CHESTNUT, RED, BLOND, BROWN, BLACK, GREY];
const TOPS = [['#ffffff', '#dcdde1'], ['#ffffff', '#dcdde1'], ['#f3f3f4', '#c5c7cc'], ['#5a5b60', '#232326']];

// --- hair: what is behind the head, and what is in front of it. `h` is the
// fill of a lock lit from the upper left, `d` the dark of the partings.
const lock = (cx, cy, rx, ry, turn = 0) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"${turn ? ` transform="rotate(${turn} ${cx} ${cy})"` : ''} fill="url(#H)"/>`;
const strand = (d, width = 0.9) => `<path d="${d}" fill="none" stroke="url(#D)" stroke-width="${width}" stroke-linecap="round" opacity=".55"/>`;
const shine = (d, width = 1.6) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${width}" stroke-linecap="round" opacity=".16"/>`;

const STYLES = {
  // Short and curly
  curls: {
    back: lock(24, 42, 6.5, 11) + lock(76, 42, 6.5, 11),
    front: lock(26, 36, 7.5, 9, 10) + lock(74.5, 34, 7.5, 10, -12) + lock(30, 27, 10, 9, -25) + lock(70, 23.5, 10.5, 9.5, 25)
      + lock(41, 17.5, 12.5, 9.5, -14) + lock(58, 14.5, 13, 9.5, 8)
      + '<path d="M66 17c4 9-3 16-13 19-7 2-14 2-19 5 1-8 5-13 11-17 8-5 14-8 21-7z" fill="url(#H)"/>'
      + strand('M62 19c-3 7-12 11-21 15') + strand('M37 14c-6 3-9 7-11 12') + strand('M70 18c4 4 5 8 5 12')
      + shine('M42 13c5-3 11-4 17-3') + shine('M27 24c2-3 4-5 7-6', 1.3),
  },
  // Neat, parted at the side
  parted: {
    back: lock(25, 41, 5, 10) + lock(75, 41, 5, 10),
    front: '<path d="M22 47C17 29 25 13 45 10c18-4 34 5 35 21 0 6-1 11-3 15-1-6-3-10-6-13-13 1-28-1-38-8-4 6-8 12-11 22z" fill="url(#H)"/>'
      + '<path d="M33 25c10 7 25 9 38 8 4-1 7-3 8-7-2-10-13-17-27-17-9 1-16 7-19 16z" fill="url(#H)"/>'
      + strand('M35 24c10 5 23 7 37 5') + strand('M41 15c10 1 23 4 34 10') + shine('M45 13c9-2 18 0 25 5', 2),
  },
  // To the chin, parted at the side
  bob: {
    back: '<path d="M50 8C27 8 18 24 18 45c0 13-6 24-2 33 5 9 18 7 24 0h20c6 7 19 9 24 0 4-9-2-20-2-33C82 24 73 8 50 8z" fill="url(#H)"/>',
    front: '<path d="M41 13c-14 4-20 17-21 33 0 8-1 14-2 20 5-4 8-13 9-22 10-3 21-11 26-24-4-4-8-7-12-7z" fill="url(#H)"/>'
      + '<path d="M45 12c6 13 18 20 28 27 2 9 4 19 9 27 1-7 0-14 0-20C81 26 70 9 45 12z" fill="url(#H)"/>'
      + strand('M44 16c-5 11-12 18-20 23') + strand('M50 15c8 9 17 14 26 20') + shine('M28 27c3-6 7-9 12-11', 2.2) + shine('M57 15c7 3 12 7 15 13', 1.8),
    rings: true,
  },
  // Long, parted in the middle
  long: {
    back: '<path d="M50 9C28 9 19 25 19 47c0 17-3 30-5 45 8 5 19 4 24-2h24c5 6 16 7 24 2-2-15-5-28-5-45C81 25 72 9 50 9z" fill="url(#H)"/>',
    front: '<path d="M50 12c-18-1-28 13-29 33 0 11-1 21-2 31 5-9 7-21 8-32 11-5 19-16 23-32z" fill="url(#H)"/>'
      + '<path d="M50 12c18-1 28 13 29 33 0 11 1 21 2 31-5-9-7-21-8-32-11-5-19-16-23-32z" fill="url(#H)"/>'
      + strand('M47 18c-5 11-11 18-21 23') + strand('M53 18c5 11 11 18 21 23') + shine('M29 28c3-6 7-9 12-11', 2.2) + shine('M60 17c5 2 9 6 12 11', 1.8),
    rings: true,
  },
  // Tied up in a bun, with a loose lock on each side
  bun: {
    back: lock(50, 13.5, 12, 10) + strand('M43 10.5c4 5 10 6 15 4') + shine('M43 8.5c3-3 7-4 11-3', 1.6),
    front: '<path d="M22 50C17 31 29 15 50 15s33 16 28 35c-1-5-3-9-6-12-9-2-17-6-22-13-5 7-13 11-22 13-3 3-5 7-6 12z" fill="url(#H)"/>'
      + '<path d="M22.5 43c-2 10-1 20 2 28 2-8 2-17 1.5-26z" fill="url(#H)"/><path d="M77.5 43c2 10 1 20-2 28-2-8-2-17-1.5-26z" fill="url(#H)"/>'
      + strand('M49 19c-4 9-12 14-22 17') + strand('M52 19c5 9 12 14 21 17') + shine('M31 27c4-5 8-7 13-8', 2),
    rings: true,
  },
  // A fringe down to the eyebrows
  fringe: {
    back: '<path d="M50 9C28 9 19 24 19 44c0 10-3 17-3 24 5 6 15 5 20 0h28c5 5 15 6 20 0 0-7-3-14-3-24C81 24 72 9 50 9z" fill="url(#H)"/>',
    front: '<path d="M20 62c-2-18-1-32 7-42 6-7 14-10 23-10s17 3 23 10c8 10 9 24 7 42-3-6-5-13-6-21-16 3-32 3-48 0-1 8-3 15-6 21z" fill="url(#H)"/>'
      + strand('M39 16c-3 8-5 16-5 24') + strand('M50 14v28') + strand('M61 16c3 8 5 16 5 24') + shine('M31 26c5-4 12-6 19-6s13 2 18 5', 2.6),
    rings: true,
  },
  // Cut very short
  crop: {
    back: '',
    front: '<path d="M23.5 46c-3-20 7-33 26.5-33s29.5 13 26.5 33c-1-6-3-10-6-13-5-4-12-6-20.5-6s-15.5 2-20.5 6c-3 3-5 7-6 13z" fill="url(#H)"/>'
      + shine('M35 21c4-3 9-4 15-4', 2.2),
  },
  // Big and round
  round: {
    back: lock(21, 42, 12, 15) + lock(79, 42, 12, 15) + lock(28, 23, 14, 14) + lock(72, 23, 14, 14) + lock(50, 17, 19, 13),
    front: lock(28, 31, 9.5, 9) + lock(39, 23, 10.5, 9) + lock(51, 20, 11, 9) + lock(63, 23, 10.5, 9) + lock(73, 31, 9.5, 9)
      + lock(22, 41, 7, 8) + lock(78, 41, 7, 8) + shine('M31 15c5-5 12-7 19-7', 2),
  },
  // Pushed up in front
  quiff: {
    back: lock(25, 42, 5, 9) + lock(75, 42, 5, 9),
    front: '<path d="M22.5 47C19 36 21 27 27 21c4-12 20-19 38-14 12 4 16 15 12 26-1 5 0 9-.5 14-1-6-3-10-6-13-6 1-10-1-14-4-8 5-17 7-25 6-4 3-7 7-9 11z" fill="url(#H)"/>'
      + '<path d="M31 27c1-11 13-19 30-18 11 1 16 9 13 17-5-6-12-8-19-7-9 1-16 4-24 8z" fill="url(#H)"/>'
      + strand('M36 22c7-6 17-9 28-8') + strand('M33 29c8-5 17-8 27-7') + shine('M42 13c7-3 14-4 21-2', 2),
  },
  // Tied back, the tail over one shoulder
  tail: {
    back: '<path d="M72 26c14 4 17 18 13 32-2 10-1 17 2 24-8 1-15-3-17-12-3-14-5-30 2-44z" fill="url(#H)"/>' + strand('M78 34c4 12 1 26 1 40', 1.1),
    front: '<path d="M22.5 48C18 28 30 12 51 12c20 0 31 15 27 35-1-6-3-10-7-13-15 1-28-4-34-12-3 9-9 16-14.5 26z" fill="url(#H)"/>'
      + strand('M39 19c7 7 18 11 32 11') + strand('M46 15c9 4 19 7 28 13') + shine('M31 25c4-6 10-9 17-9', 2),
    rings: true,
  },
};

const GLASSES = {
  none: '',
  round: '<g fill="#fff" fill-opacity=".07" stroke="G" stroke-width="2"><circle cx="38.5" cy="52.5" r="8.2"/><circle cx="61.5" cy="52.5" r="8.2"/><path d="M46.6 51.5c2-1.6 4.8-1.6 6.8 0M30.3 51.5l-6.5-1.5M69.7 51.5l6.5-1.5" fill="none"/></g>',
  square: '<g fill="#fff" fill-opacity=".07" stroke="G" stroke-width="2.2" stroke-linejoin="round"><rect x="29.5" y="45.5" width="17.5" height="13.5" rx="4.5"/><rect x="53" y="45.5" width="17.5" height="13.5" rx="4.5"/><path d="M47 50.5c2-1.3 4-1.3 6 0M29.5 50l-6-1M70.5 50l6-1" fill="none"/></g>',
};
const FRAMES = ['#5b2f22', '#2a2624', '#2a2624', '#7d6a4c'];

const BROWS = [
  'M32.5 42.8c3.5-3 8-3.3 12-1.7M55.5 41.1c4-1.6 8.5-1.3 12 1.7',
  'M32.5 42c4-1.8 8-1.8 12-.6M55.5 41.4c4-1.2 8-1.2 12 .6',
  'M33 43.3c3-3.8 7.5-4.3 11.5-2.8M55.5 40.5c4-1.5 8.5-1 11.5 2.8',
];
const MOUTHS = [
  '<path d="M45 69.2c3 2.3 7 2.3 10 0" fill="none" stroke="L" stroke-width="1.7" stroke-linecap="round"/>',
  '<path d="M46 69.8c2.5 1 5.5 1 8 0" fill="none" stroke="L" stroke-width="1.7" stroke-linecap="round"/>',
  '<path d="M44 68.2c3.5 4.4 8.5 4.4 12 0-4 1-8 1-12 0z" fill="#fff" stroke="L" stroke-width="1.3" stroke-linejoin="round"/>',
];
const stops = (...colors) => colors.map((c, i) => `<stop offset="${(i / (colors.length - 1)).toFixed(2)}" stop-color="${c}"/>`).join('');

// What someone who has not chosen looks like: a bit of everything, by the seed.
function lookOf(seed) {
  const pick = chooser(seed);
  const skin = pick([0, 1, 2, 3, 0, 1, 2, 4, 5]);
  const color = pick(skin < 3 ? ANY_HAIR : DARK_HAIR);     // light hair would not stand out from a darker face
  const hair = pick(Object.keys(STYLES)), top = pick(TOPS);
  const glasses = pick(['none', 'none', 'none', 'none', 'round', 'square']), frame = pick(FRAMES);
  const brows = pick([0, 1, 2]), mouth = pick([0, 1, 2]);
  return { hair, color, skin, top, glasses, frame, brows, mouth, pearls: Boolean(STYLES[hair].rings && pick([true, false])) };
}

// The portraits to choose from, short hair first. Their place in the list is
// the number the server knows them by (the first is 1): a new one goes to the
// end, and none may move, or players would find somebody else's face on.
const WHITE = TOPS[0], LIGHT = TOPS[2], DARK = TOPS[3];
const CHOICES = [
  { hair: 'parted', color: BROWN, skin: 1, brows: 1, mouth: 0 },
  { hair: 'curls', color: BLACK, skin: 2, brows: 0, mouth: 2, top: DARK },
  { hair: 'quiff', color: CHESTNUT, skin: 0, brows: 2, mouth: 1 },
  { hair: 'crop', color: BLACK, skin: 4, brows: 0, mouth: 2 },
  { hair: 'parted', color: BLACK, skin: 0, brows: 1, mouth: 1, glasses: 'round', top: LIGHT },
  { hair: 'round', color: BLACK, skin: 5, brows: 0, mouth: 0, top: WHITE },
  { hair: 'curls', color: RED, skin: 0, brows: 2, mouth: 0, top: LIGHT },
  { hair: 'quiff', color: BLACK, skin: 3, brows: 1, mouth: 1, glasses: 'square', top: DARK },
  { hair: 'crop', color: GREY, skin: 1, brows: 1, mouth: 0, glasses: 'round', top: DARK },
  { hair: 'parted', color: BLOND, skin: 0, brows: 0, mouth: 2 },
  { hair: 'curls', color: BROWN, skin: 1, brows: 0, mouth: 1, glasses: 'round' },
  { hair: 'crop', color: BROWN, skin: 2, brows: 2, mouth: 1, top: DARK },
  { hair: 'bob', color: BLACK, skin: 1, brows: 0, mouth: 0, pearls: true },
  { hair: 'long', color: BROWN, skin: 2, brows: 1, mouth: 2 },
  { hair: 'bun', color: BLACK, skin: 0, brows: 0, mouth: 1 },
  { hair: 'fringe', color: CHESTNUT, skin: 1, brows: 1, mouth: 0, top: DARK },
  { hair: 'tail', color: BLOND, skin: 0, brows: 2, mouth: 0 },
  { hair: 'long', color: BLACK, skin: 4, brows: 0, mouth: 0, pearls: true, top: LIGHT },
  { hair: 'bob', color: RED, skin: 0, brows: 1, mouth: 2, glasses: 'round' },
  { hair: 'bun', color: BROWN, skin: 3, brows: 2, mouth: 2, glasses: 'square', top: DARK },
  { hair: 'fringe', color: BLACK, skin: 5, brows: 0, mouth: 1 },
  { hair: 'tail', color: BLACK, skin: 2, brows: 1, mouth: 1, pearls: true, top: LIGHT },
  { hair: 'long', color: BLOND, skin: 1, brows: 0, mouth: 2 },
  { hair: 'bob', color: GREY, skin: 1, brows: 1, mouth: 0, glasses: 'square', pearls: true, top: DARK },
];
export const FACES = CHOICES.length;

function person(look) {
  const [light, skin, shade, blush, lips] = SKINS[look.skin];
  const [hLight, hair, hDark] = look.color;
  const style = STYLES[look.hair];
  const [top, topShade] = look.top || WHITE;
  const glasses = GLASSES[look.glasses || 'none'].replaceAll('"G"', `"${look.frame || FRAMES[1]}"`);
  const brows = BROWS[look.brows], mouth = MOUTHS[look.mouth].replaceAll('"L"', `"${lips}"`);
  const eye = (x) => `<ellipse cx="${x}" cy="52.5" rx="5.3" ry="5.9" fill="#fff" opacity=".9"/>`
    + `<ellipse cx="${x + (x < 50 ? 0.5 : -0.5)}" cy="52.8" rx="4" ry="4.9" fill="#1b1412"/>`
    + `<circle cx="${x - 1.2}" cy="50.6" r="1.3" fill="#fff"/>`
    + `<path d="M${x - 5.6} 50.4c2.2-4.3 9-4.3 11.2 0" fill="none" stroke="${hDark}" stroke-width="1.5" stroke-linecap="round"/>`;
  return `<defs>`
    + `<radialGradient id="S" cx=".4" cy=".34" r=".75">${stops(light, skin, shade)}</radialGradient>`
    + `<linearGradient id="N" x1="0" y1="0" x2="0" y2="1">${stops(shade, skin)}</linearGradient>`
    + `<radialGradient id="H" cx=".36" cy=".22" r=".95">${stops(hLight, hair, hDark)}</radialGradient>`
    + `<linearGradient id="D" x1="0" y1="0" x2="1" y2="1">${stops(hDark, hDark)}</linearGradient>`
    + `<radialGradient id="B"><stop offset="0" stop-color="${blush}" stop-opacity=".5"/><stop offset="1" stop-color="${blush}" stop-opacity="0"/></radialGradient>`
    + `<linearGradient id="T" x1=".3" y1="0" x2=".6" y2="1">${stops(top, topShade)}</linearGradient></defs>`
    + (style.back || '')
    + `<path d="M12 101c1-10 11-14.5 27-17h22c16 2.5 26 7 27 17z" fill="url(#T)"/>`
    + `<path d="M41.5 70h17v13.5c-4 5.5-13 5.5-17 0z" fill="url(#N)"/>`
    + `<path d="M39 82.5c6 5.5 16 5.5 22 0l2.5 3c-7 8-20 8-27 0z" fill="url(#T)" stroke="${topShade}" stroke-width=".7"/>`
    + `<g fill="url(#S)"><ellipse cx="22.8" cy="54" rx="5.6" ry="8"/><ellipse cx="77.2" cy="54" rx="5.6" ry="8"/></g>`
    + `<g fill="${shade}" opacity=".55"><ellipse cx="22.6" cy="54.5" rx="2.6" ry="4.6"/><ellipse cx="77.4" cy="54.5" rx="2.6" ry="4.6"/></g>`
    + `<path d="M24 47c0-17 11-27 26-27s26 10 26 27c0 19-11 33.5-26 33.5S24 66 24 47z" fill="url(#S)"/>`
    + `<g fill="url(#B)"><ellipse cx="33" cy="62" rx="7.5" ry="5.5"/><ellipse cx="67" cy="62" rx="7.5" ry="5.5"/></g>`
    + eye(38.5) + eye(61.5)
    + `<path d="${brows}" fill="none" stroke="${hDark}" stroke-width="2.6" stroke-linecap="round" opacity=".92"/>`
    + `<ellipse cx="50" cy="61.8" rx="3.8" ry="2.9" fill="${blush}" opacity=".62"/><ellipse cx="49.2" cy="60.7" rx="1.7" ry="1.1" fill="#fff" opacity=".45"/>`
    + mouth + glasses
    // the hair's shadow on the forehead, then the hair
    + `<g transform="translate(0 2.2)" opacity=".16" style="filter:brightness(0)">${style.front}</g>`
    + style.front
    + (look.pearls ? '<g fill="#fff" stroke="#c9c9cf" stroke-width=".6"><circle cx="22.5" cy="64.5" r="2.3"/><circle cx="77.5" cy="64.5" r="2.3"/></g>' : '');
}

// A bot: a white head with a dark visor. The colour of its eyes, their shape
// and what it carries on its head tell one from the next.
const LAMPS = ['#8fe3ff', '#8ff0c4', '#ffd48a', '#c9b3ff', '#ffa9b8', '#e8f1ff'];
const EYES = [
  (c) => `<rect x="35.5" y="46" width="6" height="10" rx="3" fill="${c}"/><rect x="58.5" y="46" width="6" height="10" rx="3" fill="${c}"/>`,
  (c) => `<circle cx="38.5" cy="51" r="4.2" fill="${c}"/><circle cx="61.5" cy="51" r="4.2" fill="${c}"/>`,
  (c) => `<path d="M33.5 53c1.5-6 8.5-6 10 0M56.5 53c1.5-6 8.5-6 10 0" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`,
  (c) => `<rect x="33" y="48.5" width="11" height="5" rx="2.5" fill="${c}"/><rect x="56" y="48.5" width="11" height="5" rx="2.5" fill="${c}"/>`,
];
const CRESTS = [
  '<path d="M50 24V13" stroke="#8b8c93" stroke-width="2.2"/><circle cx="50" cy="9.5" r="5" fill="url(#K)"/>',
  '<path d="M41 25l-5-11M59 25l5-11" stroke="#8b8c93" stroke-width="2"/><circle cx="35.5" cy="12" r="3.8" fill="url(#K)"/><circle cx="64.5" cy="12" r="3.8" fill="url(#K)"/>',
  '<path d="M40 24c2-9 18-9 20 0z" fill="url(#K)"/>',
];

function robot(seed) {
  const pick = chooser(seed);
  const lamp = pick(LAMPS), eyes = pick(EYES)(lamp), crest = pick(CRESTS);
  return `<defs>`
    + `<radialGradient id="W" cx=".38" cy=".25" r=".9">${stops('#ffffff', '#f1f1f4', '#b9bac2')}</radialGradient>`
    + `<linearGradient id="V" x1=".2" y1="0" x2=".7" y2="1">${stops('#3a3b42', '#0c0c0e', '#060607')}</linearGradient>`
    + `<linearGradient id="E" x1="0" y1="0" x2="1" y2="0">${stops('#f4f4f7', '#a9abb4')}</linearGradient>`
    + `<radialGradient id="K" cx=".35" cy=".3" r=".8">${stops('#7b76a3', '#3a3658', '#1f1c33')}</radialGradient>`
    + `<radialGradient id="G"><stop offset="0" stop-color="${lamp}" stop-opacity=".45"/><stop offset="1" stop-color="${lamp}" stop-opacity="0"/></radialGradient></defs>`
    + `<path d="M20 101c1-12 11-16 23-17h14c12 1 22 5 23 17z" fill="url(#W)"/><path d="M43 74h14v11c-4 3-10 3-14 0z" fill="#a7a9b2"/>`
    + `<path d="M43 78.5h14" stroke="#7f818b" stroke-width="1.4"/>`
    + crest
    + `<rect x="13" y="42" width="8" height="18" rx="4" fill="url(#E)"/><rect x="79" y="42" width="8" height="18" rx="4" fill="url(#E)"/>`
    + `<rect x="18.5" y="22" width="63" height="55" rx="25" fill="url(#W)"/>`
    + `<rect x="25.5" y="35" width="49" height="32" rx="15" fill="url(#V)"/>`
    + `<g fill="url(#G)"><circle cx="38.5" cy="51" r="10"/><circle cx="61.5" cy="51" r="10"/></g>${eyes}`
    + `<path d="M31 42c4-4 9-5 15-5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".28"/>`
    + `<path d="M30 30c5-4 11-5 17-5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".9"/>`;
}

export function portrait({ name = '', bot = false, face = 0 }) {
  const seed = seedOf((bot ? 'bot:' : '') + name), chosen = !bot && CHOICES[face - 1];
  const id = chosen ? `face-c${face}` : `face-${bot ? 'b' : 'p'}${seed.toString(36)}`;
  // Gradients are looked up by id on the whole page: every portrait has its own.
  const body = (bot ? robot(seed) : person(chosen || lookOf(seed)))
    .replace(/id="([A-Z])"/g, `id="${id}-$1"`).replace(/url\(#([A-Z])\)/g, `url(#${id}-$1)`);
  return { id, markup: `<symbol id="${id}" viewBox="8.2 3.5 83.6 90">${body}</symbol>` };
}
