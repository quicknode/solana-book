#!/usr/bin/env node
// Build the EPUB edition of the manuscript.
//
// The chapters, their order, parts, footnotes, cross-references, figures and
// typographic quotes come from scripts/manuscript.mjs, the same source the PDF
// is built from, so the two editions say the same thing. What differs is the
// layout: an EPUB is reflowed by the reader's device, so there are no pages,
// running heads or page numbers. Each chapter is its own XHTML file, a footnote
// is a linked note at the end of its chapter, a figure stays vector SVG, and the
// cover is the PDF cover rasterized once.
//
// Usage: npm run build-epub-draft -- --reviewer "<name>" [output.epub]
//        npm run build-epub          [-- output.epub]

import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { marked } from "marked";
import { chromium } from "playwright-core";
import { zipSync, strToU8 } from "fflate";
import UPNG from "upng-js";
import {
  AUTHOR,
  TITLE,
  advanceNoteFor,
  assertFiguresInlined,
  bareAddress,
  chapterPaths,
  describeCommit,
  idForPath,
  inlineFigures,
  isPreludeItem,
  partForPath,
  prepareMarkdown,
  printedAddress,
  rasterizeCover,
  readChapter,
  repoRoot,
  reviewerRuleViolation,
  rewriteChapterLinks,
  tocTargets,
  typographicQuotes,
  withHeadingIds,
} from "./manuscript.mjs";

const USAGE = `Usage: npm run build-epub-draft -- --reviewer "<name>" [output.epub]
       npm run build-epub          [-- output.epub]

  build-epub-draft  An advance review copy of the EPUB.
  build-epub        The finished EPUB: final, no review stamp.

  --reviewer <name>  Stamp as an advance copy for that reviewer: named, with
                     the commit the copy was built from, on the title page and
                     at the head of every chapter, since an EPUB has no page
                     footer to carry it. Every draft needs one; a final build
                     refuses it.
  --help             Print this and exit.

Environment, set by the scripts above:
  FINAL=1            Build the finished edition rather than a review copy.`;

const die = (message) => {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(1);
};

const argv = process.argv.slice(2).filter((arg) => arg !== "--");
let reviewerName = "";
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === "--help" || arg === "-h") {
    console.log(USAGE);
    process.exit(0);
  } else if (arg.startsWith("--reviewer=")) {
    reviewerName = arg.slice("--reviewer=".length).trim();
  } else if (arg === "--reviewer") {
    if (i + 1 >= argv.length || argv[i + 1].startsWith("-")) die("--reviewer needs a name.");
    reviewerName = argv[++i].trim();
  } else if (arg.startsWith("-")) {
    die(`Unknown option ${JSON.stringify(arg)}.`);
  } else {
    positional.push(arg);
  }
}
if (positional.length > 1) die(`Expected one output path, got ${positional.length}: ${positional.join(", ")}`);

const isFinal = process.env.FINAL === "1";
const reviewerProblem = reviewerRuleViolation(isFinal, reviewerName);
if (reviewerProblem) die(reviewerProblem);

// Named like the PDF builds, so a reviewer's EPUB sits beside their PDF in
// build/ without overwriting the finished edition.
const defaultName = isFinal
  ? `${TITLE}.epub`
  : `${TITLE} (draft, ${reviewerName.replace(/[\\/:*?"<>|]/g, "-")}).epub`;
const outputPath = resolve(positional[0] ?? join(repoRoot, "build", defaultName));
mkdirSync(dirname(outputPath), { recursive: true });

const buildDate = new Date().toISOString().slice(0, 10);
const commit = reviewerName ? describeCommit() : "";
const advanceNote = advanceNoteFor(reviewerName, buildDate, commit);
const reviewerStamp = commit ? `${reviewerName} (${commit})` : reviewerName;

// XML text and attribute values. escapeHtml leaves quotes alone, which is
// right for text but not for an attribute.
const xml = (text) =>
  String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Every chapter is a file of its own in text/, named for the anchor the PDF
// gives it, so a cross-reference is the chapter's file rather than an #anchor
// in one long document.
const chapterFile = (path) => `${idForPath(path)}.xhtml`;

// Parts get a title page of their own, numbered in reading order.
const partFiles = new Map();
for (const path of chapterPaths) {
  const part = partForPath.get(path);
  if (part && !partFiles.has(part)) partFiles.set(part, `part-${partFiles.size + 1}.xhtml`);
}

// A link into the table of contents goes where the shared tocTargets says: a
// part's title page, or the first chapter under the heading it names. One
// that names nothing there goes to the contents.
const fileForPath = (path, fragment = "") => {
  if (path !== "TABLE-OF-CONTENTS.md") return chapterFile(path);
  const target = tocTargets.get(fragment);
  return target?.part ? partFiles.get(target.part) : target ? chapterFile(target.path) : "../nav.xhtml";
};

// Links. On a screen the reader can follow a link, so a link whose text is
// words keeps the words and prints no address after them, as the PDF must; a
// link whose text is its own address is set as one, in the PDF's form.
const markUrls = (html) =>
  html.replace(/<a href="(https?:[^"]+)">([^<]+)<\/a>/g, (whole, href, text) =>
    bareAddress(href) === text.replace(/\/$/, "") ? `<a class="url" href="${href}">${printedAddress(href)}</a>` : whole,
  );

// Footnotes are numbered through the whole book, as in the PDF. The call
// becomes a superscript link to the note, and the note is set at the end of
// its chapter as an EPUB footnote, which most readers open as a pop-up over
// the text rather than jumping away from it.
let footnoteNumber = 0;


// Figures go into the EPUB as pictures, not as inline SVG. Readers restyle
// SVG text in their dark themes, and they do it with rules an SVG cannot
// override: one turned the labels white on the black page, and once the
// figures had a white sheet of their own, another turned every label white on
// that. A picture is the one form every reader shows as it was drawn. So each
// figure is replaced here by an <img> and kept for drawing once the browser is
// up; the stylesheet darkens the pictures in readers that report a dark theme.
// The alt text is the figure's own labels in drawing order, which is what it
// says; its caption stays beneath it as text.
const figures = [];
const asPicture = (html) =>
  html.replace(/<svg[\s\S]*?<\/svg>/g, (svg) => {
    const file = `fig-${figures.length + 1}.png`;
    figures.push({ file, svg: typographicQuotes(svg) });
    const labels = [...svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)]
      .map((match) => match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
    return `<img src="../images/${file}" alt="${labels.join("; ").replace(/"/g, "&quot;")}"/>`;
  });

const sections = chapterPaths.map((path) => {
  const { markdown, id, title, subsections } = readChapter(path);
  const notes = [];
  const renderNote = (text) => {
    const n = ++footnoteNumber;
    notes.push({ n, text });
    return `<sup><a class="noteref" epub:type="noteref" id="fnref-${n}" href="#fn-${n}">${n}</a></sup>`;
  };
  let htmlSubIndex = 0;
  const bodyHtml = inlineFigures(
    withHeadingIds(
      marked
        .parse(prepareMarkdown(markdown, path, { renderNote, hrefForChapter: fileForPath }), { mangle: false, headerIds: false })
        .replace(/<h1>/, `<h1 id="${id}">`)
        .replace(/<h2>/g, () => `<h2 id="${id}-s${++htmlSubIndex}">`),
      id,
    ),
    path,
  );
  assertFiguresInlined(bodyHtml, path);
  const notesHtml = notes.length
    ? `<section class="footnotes" epub:type="footnotes">\n${notes
        .map(
          ({ n, text }) =>
            `<aside epub:type="footnote" id="fn-${n}"><p><a class="note-back" href="#fnref-${n}">${n}.</a> ${marked.parseInline(rewriteChapterLinks(text, fileForPath))}</p></aside>`,
        )
        .join("\n")}\n</section>`
    : "";
  const stamp = reviewerName ? `<p class="review-stamp">${xml(reviewerStamp)}</p>\n` : "";
  const html = typographicQuotes(markUrls(`${stamp}${asPicture(bodyHtml)}${notesHtml}`));
  return { id, title, html, path, subsections, file: fileForPath(path), isPrelude: isPreludeItem(path) };
});

// marked writes HTML: void elements unclosed, entities XHTML does not define,
// a figure's SVG with its XML declaration still on top. An EPUB content
// document must be well-formed XML, so each chapter is parsed by Chromium's
// HTML parser, the one the PDF build already lays it out with, and written
// back out with XMLSerializer.
// The same Chromium the PDF build finds.
const defaultChromiumPath = existsSync("/opt/pw-browsers/chromium") ? "/opt/pw-browsers/chromium" : "/opt/homebrew/bin/chromium";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? defaultChromiumPath,
  args: ["--allow-file-access-from-files"],
});
const workDir = mkdtempSync(join(tmpdir(), "solana-book-epub-"));
const page = await browser.newPage();
const toXhtml = (fragments) =>
  page.evaluate((fragments) => {
    const serializer = new XMLSerializer();
    return fragments.map((fragment) => {
      const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${fragment}</body></html>`, "text/html");
      return serializer
        .serializeToString(doc.body)
        .replace(/^<body xmlns="http:\/\/www\.w3\.org\/1999\/xhtml">/, "")
        .replace(/<\/body>$/, "");
    });
  }, fragments);
const chapterXhtml = await toXhtml(sections.map((section) => section.html));

// Each figure is drawn alone on white at its own width, at twice the pixel
// density, which is sharp on a tablet and keeps the book a sensible size. The
// faces are the PDF's, Denim INK included where this machine has it, so a
// figure's labels are set as they are on the printed page.
const fontFace = (family, file, weight, style) =>
  existsSync(join(repoRoot, "assets", "fonts", file))
    ? `@font-face { font-family: "${family}"; src: url("${pathToFileURL(join(repoRoot, "assets", "fonts", file)).href}"); font-weight: ${weight}; font-style: ${style}; }`
    : "";
const figureFaces = [
  ["Denim INK", "DenimINK-Regular.ttf", "normal", "normal"],
  ["Denim INK", "DenimINK-RegularItalic.ttf", "normal", "italic"],
  ["Denim INK", "DenimINK-Bold.ttf", "bold", "normal"],
  ["Denim INK", "DenimINK-BoldItalic.ttf", "bold", "italic"],
  ["DejaVu Sans Mono", "DejaVuSansMono.ttf", "normal", "normal"],
  ["DejaVu Sans Mono", "DejaVuSansMono-Bold.ttf", "bold", "normal"],
  ["DejaVu Sans Mono", "DejaVuSansMono-Oblique.ttf", "normal", "italic"],
  ["DejaVu Sans Mono", "DejaVuSansMono-BoldOblique.ttf", "bold", "italic"],
]
  .map((face) => fontFace(...face))
  .join("\n");
const figurePage = await browser.newPage({ deviceScaleFactor: 2 });
const figureStage = join(workDir, "figure.html");
const figureImages = [];
for (const { file, svg } of figures) {
  const width = Number(svg.match(/viewBox="[\d.\s-]*?\s([\d.]+)\s+[\d.]+"/)?.[1] ?? 640);
  writeFileSync(
    figureStage,
    `<!doctype html><html><head><meta charset="utf-8"><style>${figureFaces}
html, body { margin: 0; background: #fff; }
svg { display: block; width: ${width}px; height: auto; }</style></head><body>${svg}</body></html>`,
  );
  await figurePage.goto(pathToFileURL(figureStage).href);
  await figurePage.evaluate(() => document.fonts.ready);
  // A figure is a few inks and their antialiased edges, so 64 colours draw it
  // without a visible change, at under half the bytes of the browser's
  // full-colour PNG; the whole set would otherwise be most of the book's size.
  const shot = await figurePage.locator("svg").first().screenshot({ type: "png" });
  const decoded = UPNG.decode(shot.buffer.slice(shot.byteOffset, shot.byteOffset + shot.length));
  const content = Buffer.from(UPNG.encode(UPNG.toRGBA8(decoded), decoded.width, decoded.height, 64));
  figureImages.push({ file, content });
}

// The cover is the print cover, rasterized: 1600 pixels wide is what the
// stores ask for and comfortably sharp on a tablet.
const coverDataUrl = await rasterizeCover(browser, workDir, join(repoRoot, "assets", "cover.pdf"), 1600, "image/jpeg");
const coverJpeg = Buffer.from(coverDataUrl.split(",")[1], "base64");
await browser.close();

const contentDocument = (title, body, { bodyClass = "", type = "" } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
<meta charset="utf-8"/>
<title>${xml(title)}</title>
<link rel="stylesheet" type="text/css" href="../css/book.css"/>
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ""}${type ? ` epub:type="${type}"` : ""}>
${body}
</body>
</html>
`;

// Files, in reading order. Each entry is a manifest item; spine says whether
// it is read in sequence.
const items = [];
const addItem = (item) => items.push({ spine: true, properties: "", ...item });

addItem({
  id: "cover-page",
  href: "text/cover.xhtml",
  type: "application/xhtml+xml",
  content: contentDocument(TITLE, `<section class="cover" epub:type="cover"><img src="../images/cover.jpg" alt="${xml(TITLE)}"/></section>`, { bodyClass: "cover-page" }),
});
addItem({
  id: "title-page",
  href: "text/title.xhtml",
  type: "application/xhtml+xml",
  content: contentDocument(
    TITLE,
    `<section class="title-page" epub:type="titlepage">
<h1>${xml(TITLE)}</h1>
<p class="author">${xml(AUTHOR)}</p>
${advanceNote ? `<p class="note">${typographicQuotes(advanceNote)}</p>` : ""}
</section>`,
  ),
});

// The contents mirror the printed table of contents: parts as groups,
// "Chapter N" rows with their sections beneath, back matter unnumbered, and
// the front and back matter that the printed contents leave out left out here
// too. The reader still reaches them in reading order.
const navRows = [];
let navPart = null;
let bodyPart = null;
const firstChapter = sections.find((section) => !section.isPrelude);
for (const [index, section] of sections.entries()) {
  const part = partForPath.get(section.path) ?? null;
  if (part && part !== bodyPart) {
    const file = partFiles.get(part);
    addItem({
      id: file.replace(/\.xhtml$/, ""),
      href: `text/${file}`,
      type: "application/xhtml+xml",
      content: contentDocument(
        `${part.label}: ${part.title}`,
        `<section class="part-divider" epub:type="part"><p class="part-label">${xml(part.label)}</p><h1>${xml(part.title)}</h1></section>`,
      ),
    });
  }
  bodyPart = part;
  const classes = ["chapter", section.isPrelude ? "prelude-item" : ""].filter(Boolean).join(" ");
  addItem({
    id: section.id,
    href: `text/${section.file}`,
    type: "application/xhtml+xml",
    content: contentDocument(section.title, `<section class="${classes}" id="${section.id}-section">\n${chapterXhtml[index]}\n</section>`, {
      type: section === firstChapter ? "bodymatter" : "",
    }),
  });

  if (section.isPrelude) continue;
  if (part !== navPart) {
    if (navPart) navRows.push("</ol></li>");
    if (part) navRows.push(`<li><a href="text/${partFiles.get(part)}">${xml(part.label)}: ${xml(part.title)}</a><ol>`);
    navPart = part;
  }
  const sectionRows = section.subsections
    .map((subsection) => `<li><a href="text/${section.file}#${subsection.id}">${xml(subsection.title)}</a></li>`)
    .join("");
  navRows.push(`<li><a href="text/${section.file}">${xml(section.title)}</a>${sectionRows ? `<ol>${sectionRows}</ol>` : ""}</li>`);
}
if (navPart) navRows.push("</ol></li>");

const navDocument = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
<meta charset="utf-8"/>
<title>Contents</title>
<link rel="stylesheet" type="text/css" href="css/book.css"/>
</head>
<body>
<nav epub:type="toc" id="toc" class="book-toc">
<h1>Contents</h1>
<ol>
${typographicQuotes(navRows.join("\n"))}
</ol>
</nav>
<nav epub:type="landmarks" hidden="">
<ol>
<li><a epub:type="cover" href="text/cover.xhtml">Cover</a></li>
<li><a epub:type="titlepage" href="text/title.xhtml">Title page</a></li>
<li><a epub:type="toc" href="nav.xhtml">Contents</a></li>
<li><a epub:type="bodymatter" href="text/${firstChapter.file}">${xml(firstChapter.title)}</a></li>
</ol>
</nav>
</body>
</html>
`;
// The contents are read after the title page, as in the printed book.
items.splice(2, 0, { id: "nav", href: "nav.xhtml", type: "application/xhtml+xml", properties: "nav", spine: true, content: navDocument });

// Gelasio and DejaVu Sans Mono, the PDF's text and code faces, both under
// licences that allow embedding. Denim INK, the heading and figure face, is
// licensed separately and kept out of this repository (see LICENSE.md), so it
// is not embedded: headings fall back to the reader's sans serif.
const fonts = [
  ["Gelasio-Regular.ttf", "normal", "normal", "Gelasio"],
  ["Gelasio-Italic.ttf", "normal", "italic", "Gelasio"],
  ["Gelasio-Bold.ttf", "bold", "normal", "Gelasio"],
  ["Gelasio-BoldItalic.ttf", "bold", "italic", "Gelasio"],
  ["DejaVuSansMono.ttf", "normal", "normal", "DejaVu Sans Mono"],
  ["DejaVuSansMono-Bold.ttf", "bold", "normal", "DejaVu Sans Mono"],
];
for (const [file] of fonts) {
  items.push({
    id: `font-${file.replace(/\.ttf$/, "").toLowerCase()}`,
    href: `fonts/${file}`,
    type: "font/ttf",
    spine: false,
    properties: "",
    content: readFileSync(join(repoRoot, "assets", "fonts", file)),
  });
}

const css = `${fonts
  .map(([file, weight, style, family]) => `@font-face { font-family: "${family}"; src: url("../fonts/${file}"); font-weight: ${weight}; font-style: ${style}; }`)
  .join("\n")}

body { font-family: Gelasio, Georgia, serif; line-height: 1.45; margin: 0 0.4em; }
p { margin: 0 0 0.7em 0; }
h1, h2, h3 { font-family: Helvetica, Arial, sans-serif; font-weight: normal; line-height: 1.25; page-break-after: avoid; break-after: avoid; }
h1 { font-size: 1.8em; margin: 0.5em 0 0.8em 0; padding-bottom: 0.2em; border-bottom: 1px solid #999; }
h2 { font-size: 1.3em; margin: 1.3em 0 0.5em 0; }
h3 { font-size: 1.1em; font-style: italic; margin: 1.1em 0 0.4em 0; }
code, pre { font-family: "DejaVu Sans Mono", Menlo, Consolas, monospace; font-size: 0.85em; }
/* Tints rather than colours, because a reader's theme sets the text colour:
   a fixed light grey under a dark theme's light text could not be read. A
   translucent grey darkens a white page and lightens a black one. */
pre { background: rgba(128, 128, 128, 0.12); padding: 0.5em 0.7em; white-space: pre-wrap; overflow-wrap: break-word; }
blockquote { margin: 0.7em 0; padding: 0.4em 0.7em; background: rgba(128, 128, 128, 0.12); border-left: 3px solid #888; }
.url { font-style: italic; overflow-wrap: break-word; }
ul, ol { padding-left: 1.4em; }
table { border-collapse: collapse; width: 100%; margin: 1em 0; font-size: 0.9em; }
th, td { border: 1px solid #999; padding: 0.3em 0.5em; text-align: left; vertical-align: top; }
th { background: rgba(128, 128, 128, 0.18); }
table p { margin: 0; }
figure { margin: 1.2em 0; text-align: center; page-break-inside: avoid; break-inside: avoid; }
figure img { width: 100%; max-width: 100%; height: auto; }
/* A figure is a picture of dark ink on white. In a reader that says its theme
   is dark it is turned to light ink on black: inverting swaps paper and ink,
   and turning the hue half way round puts the greens back to green. A reader
   that says nothing, or ignores the stylesheet, shows the picture as drawn,
   on its own white, which stays readable on any page. The second rule is
   Apple Books, which marks its themes on the root element rather than
   answering the media query. */
@media (prefers-color-scheme: dark) {
  figure img { filter: invert(1) hue-rotate(180deg); }
}
:root[__ibooks_internal_theme*="Night"] figure img,
:root[__ibooks_internal_theme*="Gray"] figure img { filter: invert(1) hue-rotate(180deg); }
figcaption { font-size: 0.85em; font-style: italic; color: #444; text-align: left; margin-top: 0.3em; }
.figure-placeholder { border: 1px dashed #888; padding: 0.45em 0.6em; margin: 0.6em 0; font-style: italic; font-size: 0.9em; }
sup { line-height: 0; }
a.noteref { text-decoration: none; }
section.footnotes { margin-top: 2em; padding-top: 0.5em; border-top: 1px solid #999; font-size: 0.85em; }
section.footnotes p { margin: 0 0 0.5em 0; }
.review-stamp { font-size: 0.8em; color: #777; text-align: right; margin: 0 0 1em 0; }
.cover-page { margin: 0; padding: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100vh; }
.title-page { text-align: center; margin-top: 25%; }
.title-page h1 { border: none; font-size: 2em; }
.title-page .author { font-size: 1.2em; margin-top: 2em; }
.title-page .note { margin-top: 4em; font-size: 0.85em; color: #555; }
.part-divider { text-align: center; margin-top: 30%; }
.part-divider .part-label { letter-spacing: 0.2em; text-transform: uppercase; color: #555; }
.part-divider h1 { border: none; }
.book-toc ol { list-style: none; padding-left: 0; }
.book-toc ol ol { padding-left: 1.4em; }
.book-toc a { text-decoration: none; }
#ch-prelude-dedication h1, #ch-prelude-epigraph h1 { display: none; }
#ch-prelude-dedication p { text-align: center; font-style: italic; margin-top: 30%; }
#ch-prelude-epigraph p:last-child { text-align: right; color: #444; }
#ch-prelude-copyright { font-size: 0.85em; }
`;
items.push({ id: "css", href: "css/book.css", type: "text/css", spine: false, properties: "", content: css });
for (const { file, content } of figureImages) {
  items.push({ id: file.replace(/\.png$/, ""), href: `images/${file}`, type: "image/png", spine: false, properties: "", content });
}
items.push({ id: "cover-image", href: "images/cover.jpg", type: "image/jpeg", spine: false, properties: "cover-image", content: coverJpeg });

// A review copy is its own book to a reader's library, so it gets its own
// identifier; the finished edition keeps one identifier from build to build,
// so a reader's device treats a new build as an update of the same book.
const uuidBytes = createHash("sha256").update(`${TITLE}\n${reviewerName}`).digest();
uuidBytes[6] = (uuidBytes[6] & 0x0f) | 0x50;
uuidBytes[8] = (uuidBytes[8] & 0x3f) | 0x80;
const uuidHex = uuidBytes.subarray(0, 16).toString("hex");
const uuid = `${uuidHex.slice(0, 8)}-${uuidHex.slice(8, 12)}-${uuidHex.slice(12, 16)}-${uuidHex.slice(16, 20)}-${uuidHex.slice(20)}`;
const modified = new Date().toISOString().replace(/\.\d+Z$/, "Z");
const description = reviewerName ? advanceNote.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : "";

const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id" xml:lang="en">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">urn:uuid:${uuid}</dc:identifier>
<dc:title>${xml(TITLE)}</dc:title>
<dc:creator>${xml(AUTHOR)}</dc:creator>
<dc:language>en</dc:language>
${description ? `<dc:description>${xml(description)}</dc:description>\n` : ""}<meta property="dcterms:modified">${modified}</meta>
<meta name="cover" content="cover-image"/>
</metadata>
<manifest>
${items
  .map((item) => `<item id="${item.id}" href="${item.href}" media-type="${item.type}"${item.properties ? ` properties="${item.properties}"` : ""}/>`)
  .join("\n")}
</manifest>
<spine>
${items
  .filter((item) => item.spine)
  .map((item) => `<itemref idref="${item.id}"/>`)
  .join("\n")}
</spine>
</package>
`;

const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles>
<rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
</rootfiles>
</container>
`;

// The mimetype entry has to be the first in the archive and stored
// uncompressed, which is how a reader recognizes the file as an EPUB.
const archive = {
  mimetype: [strToU8("application/epub+zip"), { level: 0 }],
  "META-INF/container.xml": strToU8(container),
  "OEBPS/content.opf": strToU8(opf),
};
for (const item of items) {
  archive[`OEBPS/${item.href}`] = typeof item.content === "string" ? strToU8(item.content) : new Uint8Array(item.content);
}
writeFileSync(outputPath, zipSync(archive, { level: 9 }));

const chapterCount = sections.filter((section) => !section.isPrelude).length;
console.log(`Wrote ${JSON.stringify(outputPath)}`);
console.log(`${sections.length} section(s), ${chapterCount} in the contents, ${footnoteNumber} footnote(s).`);
