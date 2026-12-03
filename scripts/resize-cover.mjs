// KDP wants each wraparound cover at an exact size derived from the interior
// page count. A paperback is bleed + back + spine + front + bleed wide, and
// trim + bleed tall. A hardcover's case laminate is larger: the art wraps
// around the boards, so it is wrap + back board + spine + front board + wrap
// wide, and wrap + board + wrap tall, with a spine thicker than the paper by
// the case's own allowance. The cover is authored in Figma at whatever scale
// its frame happens to be, so this script rescales an export to fill that
// exact target, cropping any overflow into the bleed or wrap. It also reports
// how far the art's designed spine sits from the real one, because a cover
// drawn for an older page count carries a spine of the wrong width even after
// a perfect rescale.
//
// Usage:
//   npm run resize-cover                            # paperback: assets/cover-wrap-paperback.pdf
//   npm run resize-cover -- --format hardcover      # hardcover: assets/cover-wrap-hardcover.pdf
//   npm run resize-cover -- [path/to/export.pdf] [--format paperback|hardcover]
//                           [--pages 257] [--paper white|cream] [--out file.pdf]
//
// The page count comes from the matching interior (npm run build-pdf-paperback
// or build-pdf-hardcover) unless --pages is passed. The input is the full
// wraparound export (back cover, spine, front cover, with bleed or wrap), drawn
// for that format's template: the paperback wrap at
// assets/cover-wrap-paperback.pdf and the hardcover wrap at
// assets/cover-wrap-hardcover.pdf
// (PRINT-SPECIFICATION.md, Cover). Neither is assets/cover.pdf, which is the
// front cover at trim and is consumed by the book build instead.
//
// The rescaled file is print-ready for KDP's cover upload. Rasterization is
// not needed here: KDP flattens covers for print itself, and the Quartz
// rendering fragility that made the book's own embedded cover a raster
// (see build-pdf.mjs) is a screen-viewer problem, not a press problem.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// KDP's published per-page thicknesses for black-ink interiors.
const PAGE_THICKNESS = { white: 0.002252, cream: 0.0025 };

// Every measurement in inches. "edges" is what the cover adds to the two trims
// and the spine across its width, and "extraHeight" what it adds to the trim
// height. A paperback adds its 0.125in bleed on every outer edge. A hardcover
// adds 0.591in (15mm) of wrap on every outer edge, which folds over the boards
// and is glued inside; a 0.197in (5mm) hinge beside the spine on each board,
// which is where the cover bends, so nothing may be set there; and 0.236in
// (6mm) of board height, half above the trim and half below. Its spine is the
// paper's thickness plus 0.189in (4.8mm) for the case. KDP's help pages give
// the wrap and hinge and leave the totals to its cover calculator; these
// figures reproduce the calculator's totals, such as 16.439 x 11.417in for a
// 300-page 7 x 10in hardcover on white paper.
const FORMATS = {
  paperback: {
    trimWidth: 7.44,
    trimHeight: 9.69,
    edges: 2 * 0.125,
    extraHeight: 2 * 0.125,
    spineAllowance: 0,
    art: "cover-wrap-paperback.pdf",
    interior: "paperback interior",
    build: "build-pdf-paperback",
    outName: (pages, paper) => `cover-kdp-${pages}pp-${paper}.pdf`,
  },
  hardcover: {
    trimWidth: 7,
    trimHeight: 10,
    edges: 2 * 0.591 + 2 * 0.197,
    extraHeight: 2 * 0.591 + 0.236,
    spineAllowance: 0.189,
    art: "cover-wrap-hardcover.pdf",
    interior: "hardcover interior",
    build: "build-pdf-hardcover",
    outName: (pages, paper) => `cover-kdp-hardcover-${pages}pp-${paper}.pdf`,
  },
};

const args = process.argv.slice(2).filter((arg) => arg !== "--");
let input;
let format = "paperback";
let pages;
let paper = "white";
let out;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--format") format = args[++i];
  else if (args[i] === "--pages") pages = Number(args[++i]);
  else if (args[i] === "--paper") paper = args[++i];
  else if (args[i] === "--out") out = args[++i];
  else if (args[i].startsWith("-")) {
    console.error(`Unknown option ${JSON.stringify(args[i])}.`);
    process.exit(1);
  } else input = args[i];
}
if (!Object.hasOwn(FORMATS, format)) {
  console.error(`--format must be one of: ${Object.keys(FORMATS).join(", ")}`);
  process.exit(1);
}
if (!Object.hasOwn(PAGE_THICKNESS, paper)) {
  console.error(`--paper must be one of: ${Object.keys(PAGE_THICKNESS).join(", ")}`);
  process.exit(1);
}
const spec = FORMATS[format];
input ??= join(repoRoot, "assets", spec.art);
if (!existsSync(input)) {
  console.error(`No cover PDF at ${input}`);
  process.exit(1);
}
if (!pages) {
  // The interior uploaded to KDP is what the spine wraps, so the count comes
  // from the print build rather than the digital one, which carries the cover.
  const bookPath = join(repoRoot, "build", `Building Financial Software on Solana (${spec.interior}).pdf`);
  if (!existsSync(bookPath)) {
    console.error(`Pass --pages N, or run npm run ${spec.build} first so the count can be read from it.`);
    process.exit(1);
  }
  pages = (await PDFDocument.load(readFileSync(bookPath))).getPageCount();
  console.log(`Page count ${pages}, read from the ${spec.interior}. Pass --pages to override.`);
}

const spine = pages * PAGE_THICKNESS[paper] + spec.spineAllowance;
const nonSpineWidth = spec.edges + spec.trimWidth * 2;
const targetWidth = (nonSpineWidth + spine) * 72;
const targetHeight = (spec.trimHeight + spec.extraHeight) * 72;

const source = await PDFDocument.load(readFileSync(input));
const output = await PDFDocument.create();
const [art] = await output.embedPdf(source, [0]);

// Fill the target completely: scale to the larger ratio and center, so any
// overflow is cropped symmetrically into the bleed or wrap rather than leaving a
// sliver of unprinted edge.
const scale = Math.max(targetWidth / art.width, targetHeight / art.height);
const drawnWidth = art.width * scale;
const drawnHeight = art.height * scale;
const page = output.addPage([targetWidth, targetHeight]);
page.drawPage(art, {
  x: (targetWidth - drawnWidth) / 2,
  y: (targetHeight - drawnHeight) / 2,
  xScale: scale,
  yScale: scale,
});

out ??= join(repoRoot, "build", spec.outName(pages, paper));
writeFileSync(out, await output.save());

const inches = (pt) => (pt / 72).toFixed(3);
console.log(
  `Wrote ${out} (${inches(targetWidth)} x ${inches(targetHeight)}in; ` +
    `${format} spine ${spine.toFixed(3)}in for ${pages} pages on ${paper} paper)`,
);

// If the art's proportions imply a different spine than the page count
// does, the covers bleed onto the spine (or the spine onto the covers) by
// half the difference per side, and spine text rides off-center by the
// same amount. Small on a dark cover, but the final export should come
// from a frame drawn for the real page count.
// Measured at the height-fit scale: with the heights aligned, the width the
// art has left over after two covers and their edges is the spine it was
// drawn for.
const heightFitWidth = (art.width * targetHeight) / art.height;
const designedSpine = heightFitWidth / 72 - nonSpineWidth;
const delta = designedSpine - spine;
if (Math.abs(delta) > 0.01) {
  const designedPages = Math.round((designedSpine - spec.spineAllowance) / PAGE_THICKNESS[paper]);
  console.warn(
    `Note: the art's proportions imply a ${designedSpine.toFixed(3)}in spine ` +
      `(about ${designedPages} pages), ${Math.abs(delta).toFixed(3)}in ` +
      `${delta > 0 ? "wider" : "narrower"} than this book's. Spine edges sit ` +
      `${Math.abs(delta / 2).toFixed(3)}in off; re-export the frame at the ` +
      `real page count for the production cover.`,
  );
}
