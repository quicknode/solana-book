// Lays the hardcover cover art out on KDP's case laminate template.
//
// The Figma frame for the hardcover keeps the paperback wrap's proportions
// (1584 x 994 pt), so it cannot simply be rescaled to the case wrap without
// cropping into the back cover's text. This script cuts the export into vector
// pieces and places each one on the 16.450 x 11.418in case wrap for 304 pages,
// as PRINT-SPECIFICATION.md describes under Hardcover: the back scaled to the
// narrower trim, the front art at full size on the front board, the footer band
// grown to fill the taller board with the name and logo centered in it, and the
// spine title, tab and logo at full size on the wider spine.
//
// The cuts and placements below are the ones assets/cover-wrap-hardcover.pdf
// was first composed with, read back out of that file, so re-running this on a
// new export of the same frame changes only what the designer changed.
//
// Usage:
//   node scripts/compose-hardcover-cover.mjs <figma-export.pdf> [--out file.pdf]
//
// The output defaults to assets/cover-wrap-hardcover.pdf. Size it for upload
// afterwards with npm run resize-cover -- --format hardcover.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, rgb } from "pdf-lib";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
let input;
let output = resolve(repoRoot, "assets/cover-wrap-hardcover.pdf");
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--out") output = resolve(args[++i]);
  else if (!input && !args[i].startsWith("--")) input = resolve(args[i]);
  else {
    console.error("Usage: node scripts/compose-hardcover-cover.mjs <figma-export.pdf> [--out file.pdf]");
    process.exit(1);
  }
}
if (!input) {
  console.error("Usage: node scripts/compose-hardcover-cover.mjs <figma-export.pdf> [--out file.pdf]");
  process.exit(1);
}

// The Figma frame the pieces are cut from, in points.
const SOURCE_WIDTH = 1584;
const SOURCE_HEIGHT = 994;

// The case wrap for 304 pages on white paper, in points.
const WIDTH = 1184.371776;
const HEIGHT = 822.096;

const BACKGROUND = rgb(10 / 255, 10 / 255, 11 / 255);
const SPINE = rgb(5 / 255, 5 / 255, 7 / 255);

// Fills, in drawing order relative to the pieces: [x, y, width, height, color].
const FILLS_BEFORE_BACK = [
  [0, 0, WIDTH, HEIGHT, BACKGROUND],
  [560.736, 0, 62.899776, HEIGHT, SPINE],
];
// The back hinge, painted over so no edge of the spine tab can show on it, and
// the front board's footer band, grown to fill the taller board.
const FILLS_AFTER_BACK = [
  [542.952, 0, 17.784, HEIGHT, BACKGROUND],
  [623.635776, 0, 560.736, 134.4672, BACKGROUND],
];

// Pieces: the source rectangle [left, bottom, right, top] and where its lower
// left corner lands, with its horizontal and vertical scale.
const BACK = { box: [2, 2, 754.5, 992], x: 35.439097, y: 75.725419, xScale: 0.677419, yScale: 0.677419 };
const PIECES_AFTER_FILLS = [
  // Front cover art, above the footer band.
  { box: [829.8, 97.36, 1582, 992], x: 623.635776, y: 134.4672, xScale: 0.72, yScale: 0.72 },
  // Author name and Quicknode logo, centered in the grown footer band.
  { box: [849.36, 44.32, 1003.68, 78.4], x: 664.315776, y: 80.4888, xScale: 0.72, yScale: 0.72 },
  { box: [1381.68, 44.32, 1534.56, 78.4], x: 1014.034176, y: 80.4888, xScale: 0.72, yScale: 0.72 },
  // Spine: the green tab stretched across the wider spine, the title, and the
  // surname and logo.
  { box: [758.5, 945.28, 825.5, 992], x: 560.736, y: 744.9696, xScale: 0.938803, yScale: 0.72 },
  { box: [758.5, 539, 825.5, 919], x: 568.065888, y: 452.448, xScale: 0.72, yScale: 0.72 },
  { box: [758.5, 44, 825.5, 159], x: 568.065888, y: 73.728, xScale: 0.72, yScale: 0.72 },
];

const source = await PDFDocument.load(readFileSync(input));
const sourcePage = source.getPage(0);
const { width: sw, height: sh } = sourcePage.getSize();
if (Math.abs(sw - SOURCE_WIDTH) > 0.5 || Math.abs(sh - SOURCE_HEIGHT) > 0.5) {
  console.error(
    `${input} is ${sw} x ${sh}pt; the pieces are cut for the ${SOURCE_WIDTH} x ${SOURCE_HEIGHT}pt Figma frame. ` +
      "A frame drawn at another size needs its cuts measured again.",
  );
  process.exit(1);
}

const doc = await PDFDocument.create();
const page = doc.addPage([WIDTH, HEIGHT]);

const fill = ([x, y, width, height, color]) => page.drawRectangle({ x, y, width, height, color, borderWidth: 0 });
const place = async ({ box: [left, bottom, right, top], ...at }) => {
  const piece = await doc.embedPage(sourcePage, { left, bottom, right, top });
  page.drawPage(piece, at);
};

FILLS_BEFORE_BACK.forEach(fill);
await place(BACK);
FILLS_AFTER_BACK.forEach(fill);
for (const piece of PIECES_AFTER_FILLS) await place(piece);

writeFileSync(output, await doc.save());
console.log(output);
