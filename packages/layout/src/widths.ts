// How wide a text is in the font that names on lines are drawn in, 12 px of IBM Plex Sans, by a table of its characters.
// The score measures by this rather than by the font: the worker it runs in does not have it, and an arrangement must be
// the same wherever it is worked out. Within a px or two of what is drawn, as kerning is left out.

// In hundredths of a px, from " " to "~".
const ASCII = [
  283, 341, 503, 856, 718, 1112, 833, 290, 402, 402, 540, 720, 326, 479, 326, 460,
  720, 720, 720, 720, 720, 720, 720, 720, 720, 720, 350, 350, 720, 720, 720, 572,
  1069, 769, 784, 745, 805, 700, 671, 834, 848, 480, 612, 761, 601, 974, 848, 850,
  727, 850, 768, 697, 686, 814, 731, 1069, 736, 712, 696, 380, 460, 380, 720, 678,
  720, 641, 696, 604, 696, 659, 389, 634, 682, 300, 300, 632, 326, 1048, 682, 672,
  696, 696, 440, 584, 421, 682, 590, 922, 608, 599, 557, 412, 377, 412, 720,
];
// From U+00A0 to U+00FF.
const LATIN = [
  283, 341, 617, 714, 734, 726, 377, 703, 720, 931, 479, 616, 720, 0, 571, 720,
  562, 720, 415, 415, 720, 688, 782, 391, 720, 431, 478, 616, 1016, 1046, 989, 560,
  769, 769, 769, 769, 769, 769, 1088, 745, 700, 700, 700, 700, 480, 480, 480, 480,
  809, 848, 850, 850, 850, 850, 850, 720, 850, 814, 814, 814, 814, 712, 727, 768,
  641, 641, 641, 641, 641, 641, 1037, 604, 659, 659, 659, 659, 300, 300, 300, 300,
  666, 682, 672, 672, 672, 672, 672, 720, 682, 682, 682, 682, 682, 599, 696, 599,
];
const MARKS: Record<string, number> = {
  "–": 706,
  "‘": 328,
  "’": 328,
  "“": 570,
  "”": 569,
  "•": 475,
  "…": 964,
  "←": 1200,
  "→": 1200,
  "\u2014": 936,
};
// What most letters of other alphabets come to, and what a sign as wide as it is high does.
const OTHER = 660;
const SQUARE = 1200;
// Marks on the letter before, and what only orders text.
const NOTHING = /^[\p{Mn}\p{Me}\p{Cf}]$/u;
const WIDE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Extended_Pictographic}]$/u;

function widthOf(character: string): number {
  const code = character.codePointAt(0)!;
  const known = code >= 32 && code < 127 ? ASCII[code - 32] : code >= 160 && code < 256 ? LATIN[code - 160] : MARKS[character];
  if (known !== undefined) return known;
  if (NOTHING.test(character)) return 0;
  return WIDE.test(character) ? SQUARE : OTHER;
}

const measured = new Map<string, number>();

export function textWidth(text: string): number {
  let width = measured.get(text);
  if (width === undefined) {
    let sum = 0;
    for (const character of text) sum += widthOf(character);
    measured.set(text, (width = sum / 100));
  }
  return width;
}
