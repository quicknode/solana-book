// The manuscript as both editions read it: the chapters in table-of-contents
// order, their parts, footnotes, cross-references, figures and typographic
// quotes, and the reviewer-copy stamp. scripts/build-pdf.mjs and
// scripts/build-epub.mjs each lay these out their own way; what the book says,
// and in what order, is decided once, here.

import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { marked } from "marked";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");


export const TITLE = "Building Financial Software on Solana";
export const AUTHOR = "Mike MacCana";

export const escapeHtml = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// A reviewer's copy also carries the commit it was built from. The manuscript
// changes daily, and a build date does not say which of that day's commits a
// piece of feedback was written against; the hash does. A build from a
// working tree with uncommitted changes is marked as such, because its text
// matches no commit exactly. Missing git is a warning rather than a failure:
// the copy is still usable, it just cannot be traced.
const git = (...args) =>
  execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
export function describeCommit() {
  try {
    const hash = git("rev-parse", "--short", "HEAD");
    const dirty = git("status", "--porcelain", "--untracked-files=no") !== "";
    return dirty ? `${hash}-dirty` : hash;
  } catch {
    console.warn("Could not read the git commit; the review copy will not name one.");
    return "";
  }
}

// A reviewer's copy exists to be traced back to its reviewer, so a final build
// carrying one is a contradiction rather than a combination, and a draft
// without one is a copy nobody can trace. Returns the message to die with, or
// nothing when the combination is allowed.
export function reviewerRuleViolation(isFinal, reviewerName) {
  if (isFinal && reviewerName) return "A final build cannot carry --reviewer: a review copy is not final.";
  if (!isFinal && !reviewerName) return 'A draft is an advance review copy and needs --reviewer "<name>".';
  return "";
}

// The line on a review copy's title page, the same in both editions.
export const advanceNoteFor = (reviewerName, buildDate, commit) =>
  reviewerName
    ? `Advance review copy for ${escapeHtml(reviewerName)}. Please don't redistribute. Built ${buildDate}${commit ? ` from commit ${escapeHtml(commit)}` : ""}.`
    : "";

// Chapter order comes from the reader-facing table of contents: every
// relative .md link, in document order.
export const toc = readFileSync(join(repoRoot, "TABLE-OF-CONTENTS.md"), "utf8");
export const chapterPaths = [...toc.matchAll(/\]\(((?!https?:)[^)#]+\.md)\)/g)]
  .map((match) => match[1])
  .filter((path, index, all) => all.indexOf(path) === index);

export const idForPath = (path) => "ch-" + path.replace(/\.md$/, "").replace(/[^a-z0-9]+/gi, "-");

// Footnotes are written in the syntax GitHub renders: a [^label] call in the
// prose, and a [^label]: line at the foot of the chapter carrying the note.
// Paged.js sets a note at the bottom of whatever page its call lands on, and
// it finds the note by looking where the call is, so the note's text is
// spliced back in at the call site as a span the stylesheet floats. The
// definition line itself is dropped: it is a place to write the note, not a
// place it is printed. That is the PDF's rendering and the default; the EPUB
// passes its own renderNote, which leaves a reference at the call site and
// collects the note for the end of the chapter.
const footnoteCall = /\[\^([^\]\s]+)\]/g;
const footnoteDefinition = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$\n?/gm;

const pagedFootnote = (text) => `<span class="footnote">${text}</span>`;

export function inlineFootnotes(markdown, path, renderNote = pagedFootnote) {
  const notes = new Map();
  const prose = markdown.replace(footnoteDefinition, (whole, label, text) => {
    if (notes.has(label)) throw new Error(`${path}: footnote [^${label}] is defined twice`);
    notes.set(label, text.trim());
    return "";
  });
  const used = new Set();
  const withNotes = prose.replace(footnoteCall, (whole, label) => {
    if (!notes.has(label)) throw new Error(`${path}: footnote [^${label}] has no definition`);
    used.add(label);
    return renderNote(notes.get(label), label);
  });
  for (const label of notes.keys()) {
    if (!used.has(label)) throw new Error(`${path}: footnote [^${label}] is defined but never called`);
  }
  return withNotes;
}

// Rewrite intra-book links to in-document anchors, and mark FIGURE
// placeholders so the stylesheet can box them. The PDF is one document, so a
// chapter is an #anchor in it: a link to another chapter goes to the chapter's
// opening, and one into the table of contents goes where tocTargets says, the
// contents themselves when it names nothing there. The EPUB has a file per
// chapter and passes hrefForChapter to say where one lives.
export const chapterAnchor = (path, fragment = "") => {
  if (path !== "TABLE-OF-CONTENTS.md") return "#" + idForPath(path);
  const target = tocTargets.get(fragment);
  return "#" + (target?.part ? partId(target.part) : target ? idForPath(target.path) : "contents");
};
export const rewriteChapterLinks = (markdown, hrefForChapter = chapterAnchor) =>
  markdown.replace(/\]\(((?:\.\.\/)?(?!https?:)[^)#]+\.md)(#[^)]*)?\)/g, (whole, link, fragment) =>
    "](" + hrefForChapter(link.replace(/^\.\.\//, ""), fragment?.slice(1) ?? "") + ")");

export function prepareMarkdown(markdown, path, { renderNote, hrefForChapter } = {}) {
  return rewriteChapterLinks(inlineFootnotes(markdown, path, renderNote), hrefForChapter)
    .replace(/\*\*\[FIGURE: ([^\]]+)\]\*\*/g, '<div class="figure-placeholder">FIGURE: $1</div>');
}

export const cleanTitle = (raw) => raw.replace(/[*_`]/g, "");

// Parts come from "## Part N: Title" headings in the table of contents, and a
// chapter belongs to the part heading above it. Any other H2 (Prelude, the
// Introduction, the Glossary) closes the current part, so those chapters sit
// outside the numbered parts and get no divider page.
export const partForPath = new Map();
{
  let current = null;
  for (const line of toc.split("\n")) {
    const partHeading = line.match(/^##\s+(Part\s+[IVXL]+):\s*(.+?)\s*$/);
    if (partHeading) {
      current = { label: partHeading[1], title: cleanTitle(partHeading[2]) };
      continue;
    }
    if (/^##\s/.test(line)) current = null;
    if (!current) continue;
    for (const link of line.matchAll(/\]\(((?!https?:)[^)#]+\.md)\)/g)) {
      if (!partForPath.has(link[1])) partForPath.set(link[1], current);
    }
  }
}

// The id GitHub gives a heading when it renders the manuscript, which is what
// the manuscript's #fragment links name: [address](#address) in the glossary
// is the "### address" heading below it.
export const githubSlug = (markdownOrHtml) =>
  marked
    .parseInline(markdownOrHtml)
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;|&#\d+;/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\- ]/gu, "")
    .replace(/ /g, "-");

export const partId = (part) => githubSlug(part.label);

// A link into the table of contents names one of its headings. Each edition
// has a page for each part, so a part's heading leads to that part; any other
// heading leads to the first chapter listed under it, which is where the
// reader following it wants to start. Each slug maps to { part } or { path },
// and each edition turns that into an address of its own.
export const tocTargets = new Map();
{
  const parts = [...new Set(partForPath.values())];
  let pending = [];
  for (const line of toc.split("\n")) {
    const heading = line.match(/^#{2,6}\s+(.+?)\s*$/);
    if (heading) {
      const partHeading = heading[1].match(/^(Part\s+[IVXL]+):/);
      const part = partHeading && parts.find((candidate) => candidate.label === partHeading[1]);
      if (part) tocTargets.set(githubSlug(heading[1]), { part });
      else pending.push(githubSlug(heading[1]));
    }
    const link = line.match(/\]\(((?!https?:)[^)#]+\.md)\)/);
    if (link) {
      for (const slug of pending) tocTargets.set(slug, { path: link[1] });
      pending = [];
    }
  }
}

// A link within a chapter names a heading by its GitHub slug. The PDF is one
// document, and the glossary and a chapter can each have a heading called
// "Address", so a heading's id carries its chapter's prefix, and the chapter's
// own #slug links are rewritten to match. A ## section keeps the id the table
// of contents links to; a link naming it by slug is pointed there. Slugs are
// counted in document order across every level, as GitHub counts them, so a
// repeated heading gets the -1 suffix GitHub would give it.
export function withHeadingIds(html, id) {
  const slugs = new Map();
  const used = new Map();
  const withIds = html.replace(/<h([2-6])((?: id="[^"]*")?)>([\s\S]*?)<\/h\1>/g, (whole, level, existing, inner) => {
    const base = githubSlug(inner);
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    const slug = count ? `${base}-${count}` : base;
    if (existing) {
      slugs.set(slug, existing.slice(5, -1));
      return whole;
    }
    slugs.set(slug, `${id}-${slug}`);
    return `<h${level} id="${id}-${slug}">${inner}</h${level}>`;
  });
  return withIds.replace(/href="#([^"]+)"/g, (whole, fragment) =>
    slugs.has(decodeURIComponent(fragment)) ? `href="#${slugs.get(decodeURIComponent(fragment))}"` : whole,
  );
}

// What a reader sees. The scheme is printed, because it is part of the address
// and because technical publishing prints it: O'Reilly sets a link as "words
// (https://host/path)". A leading www is not, being a subdomain nobody types
// and every browser supplies. So the printed form and the link can differ, and
// the link is the one a click follows: it keeps the www it was written with.
export const printedAddress = (href) => href.replace(/^(https?:\/\/)www\./, "$1").replace(/\/$/, "");

// The manuscript writes a link's text as the host and path alone, so that is
// what the shape test below compares against. Keeping it derived from the
// printed form means the two cannot drift apart.
export const bareAddress = (href) => printedAddress(href).replace(/^https?:\/\//, "");

// Typographic quotes. The manuscript is typed with the straight apostrophe and
// the straight double quote, one form each so that grep and the lint see one
// thing, and this is where they become the marks a typeset book carries: the
// apostrophe ’ and the pair “ ”. That is the convention of every technical
// publisher (O'Reilly's house style sets them so), and a straight quote in
// running text is the one typewriter habit a reader notices on a printed page.
// Code keeps its straight quotes, in a span or a block, because "offer" in a
// seed is the byte the program compares and not a mark of speech. Only text
// runs are touched, so attributes, scripts, and styles pass through, and the
// inlined figures get the same treatment as the captions beneath them.
//
// A double quote opens when nothing, whitespace, or an opening bracket comes
// before it and closes otherwise; the character before is tracked across
// inline tags so that ("<em>x</em>") and <em>word</em>" both come out right.
// A single quote is always an apostrophe: the manuscript never nests a
// quotation inside a quotation, and the lint holds it to that, so 'til and
// '90s also print as the elisions they are.
const untouchedElements = new Set(["code", "pre", "script", "style"]);
const inlineElements = new Set(["a", "abbr", "b", "em", "i", "small", "span", "strong", "sub", "sup", "tspan"]);
export const typographicQuotes = (html) => {
  let out = "";
  let previous = "";
  let untouchedUntil = null;
  for (const token of html.split(/(<[^>]+>)/)) {
    if (token.startsWith("<")) {
      out += token;
      const name = token.match(/^<\/?([a-zA-Z][a-zA-Z0-9]*)/)?.[1]?.toLowerCase();
      if (untouchedUntil) {
        if (token.startsWith("</") && name === untouchedUntil) untouchedUntil = null;
      } else if (untouchedElements.has(name) && !token.startsWith("</")) {
        untouchedUntil = name;
      } else if (name && !inlineElements.has(name)) {
        previous = "";
      }
      continue;
    }
    if (untouchedUntil || token === "") {
      out += token;
      continue;
    }
    const text = token.replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    out += text.replace(/["']/g, (quote, index) => {
      if (quote === "'") return "’";
      const before = index === 0 ? previous : text[index - 1];
      return before === "" || /[\s(\[{‘“]/.test(before) ? "“" : "”";
    });
    previous = text.at(-1);
  }
  return out;
};

// Inline SVG figures so a chapter needs no external assets; the image's alt
// text becomes the printed caption, and a figure whose headline and
// annotations already say everything carries none, so an empty alt prints no
// caption element at all. The paragraph marked wraps the image in goes with it:
// a <figure> inside a <p> is invalid HTML, and the browser mends it by closing
// the paragraph early, which left an empty <p> between each heading and the
// figure under it. Paged.js keeps a heading on the page of whatever element
// follows it in the source (the stylesheet's break-after: avoid), and the empty
// paragraph was that element, so the figure was free to start the next page
// with its heading stranded at the foot of the one before.
export const inlineFigures = (html, path) =>
  html.replace(/<p><img src="([^"]+\.svg)" alt="([^"]*)"[^>]*><\/p>/g, (whole, src, alt) => {
    const svg = readFileSync(join(repoRoot, dirname(path), src), "utf8");
    return `<figure>${svg}${alt ? `<figcaption>${alt}</figcaption>` : ""}</figure>`;
  });

// A figure that was not alone in its paragraph is not inlined above, and
// would print as a broken image.
export function assertFiguresInlined(html, path) {
  const missed = html.match(/<img [^>]*\.svg[^>]*>/);
  if (missed) throw new Error(`${path}: figure not inlined, is it on a line of its own? ${missed[0]}`);
}

// A chapter's source, its anchor, its title from the H1 (the file name when it
// has none), and its ## sections, which are the rows under it in a table of
// contents and the targets those rows link to.
export function readChapter(path) {
  const markdown = readFileSync(join(repoRoot, path), "utf8");
  const id = idForPath(path);
  const subsections = [...markdown.matchAll(/^## (.+)$/gm)].map((match, index) => ({
    id: `${id}-s${index + 1}`,
    title: cleanTitle(match[1]),
  }));
  const title = cleanTitle((markdown.match(/^# (.+)$/m) ?? [null, basename(path, ".md")])[1]);
  return { markdown, id, title, subsections };
}

// Front and back matter: unnumbered, no table-of-contents row, sharing one
// page flow. Acknowledgements sit at the back because that list grows with
// every edition and is for the people named, not for the reader.
export const isPreludeItem = (path) =>
  (path.startsWith("prelude/") && !path.endsWith("introduction.md")) || path.startsWith("postlude/");

// The cover is authored as a print-ready PDF. Vector PDF covers proved
// fragile: both pdf-lib merge strategies produced files whose transparency
// masks and gradients render incorrectly in Quartz viewers (macOS Preview).
// So the cover is rasterized at print resolution (300dpi) with pdf.js and
// printed as page one of the book itself: a flat image renders identically
// in every viewer, and no PDF post-processing is needed at all.
// Shared with the EPUB, which wants a JPEG for its cover image rather than the
// lossless PNG the PDF prints.
export async function rasterizeCover(browser, workDir, coverPdfPath, targetWidth, type = "image/png") {
  const stagePath = join(workDir, "cover-stage.html");
  writeFileSync(stagePath, "<!doctype html><title>cover</title>");
  const page = await browser.newPage();
  await page.goto(pathToFileURL(stagePath).href);
  const dataUrl = await page.evaluate(
    async ({ pdfjsUrl, workerUrl, pdfB64, targetWidth, type }) => {
      const pdfjs = await import(pdfjsUrl);
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      const bytes = Uint8Array.from(atob(pdfB64), (c) => c.charCodeAt(0));
      const doc = await pdfjs.getDocument({ data: bytes }).promise;
      const first = await doc.getPage(1);
      const viewport = first.getViewport({ scale: targetWidth / first.getViewport({ scale: 1 }).width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await first.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
      return canvas.toDataURL(type, 0.9);
    },
    {
      pdfjsUrl: pathToFileURL(join(repoRoot, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.mjs")).href,
      workerUrl: pathToFileURL(join(repoRoot, "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs")).href,
      pdfB64: readFileSync(coverPdfPath).toString("base64"),
      targetWidth,
      type,
    },
  );
  await page.close();
  return dataUrl;
}
