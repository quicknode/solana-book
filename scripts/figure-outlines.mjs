// Turns a figure's text into outlines, so the figure can go into the EPUB as an
// SVG picture that needs no font. An EPUB cannot carry Denim INK, whose licence
// keeps the font files private, and an SVG shown through <img> cannot reach the
// fonts the book does carry. So each letter is drawn as the shape of its glyph.
//
// Chromium lays the text out, exactly as it does for the printed page: the
// position of every character comes from the browser, kerning and letter
// spacing included, and only the glyph shapes come from the font files. Each
// glyph a figure uses is drawn once, in the font's own units, and every
// occurrence of it is a <use> scaled to its size, which keeps a figure with
// thousands of characters to the size of its distinct letters.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import opentype from "opentype.js";

const faceFiles = {
  "Denim INK": {
    regular: "DenimINK-Regular.ttf",
    italic: "DenimINK-RegularItalic.ttf",
    bold: "DenimINK-Bold.ttf",
    boldItalic: "DenimINK-BoldItalic.ttf",
  },
  "DejaVu Sans Mono": {
    regular: "DejaVuSansMono.ttf",
    italic: "DejaVuSansMono-Oblique.ttf",
    bold: "DejaVuSansMono-Bold.ttf",
    boldItalic: "DejaVuSansMono-BoldOblique.ttf",
  },
};

// The stage turns off the substitutions a single glyph cannot follow: with
// ligatures and contextual alternates on, the browser could set one glyph for
// two letters, or another form of a letter, where this draws the plain one.
export const outlineStageStyle = `text, tspan { font-variant-ligatures: none; font-feature-settings: "liga" 0, "calt" 0, "clig" 0, "dlig" 0; }`;

export function loadFigureFonts(fontDir) {
  const fonts = {};
  for (const [family, variants] of Object.entries(faceFiles)) {
    for (const [variant, file] of Object.entries(variants)) {
      const path = join(fontDir, file);
      if (!existsSync(path)) {
        throw new Error(`${path} is missing. The figures' outlines are drawn from it; fetch the licensed fonts as the PDF build does.`);
      }
      const bytes = readFileSync(path);
      fonts[`${family}/${variant}`] = opentype.parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
    }
  }
  return fonts;
}

// Reads every character of every <text> in the page's figure: where the
// browser put it, and the face, size and ink it was set in. Runs in the page.
function readText() {
  const svg = document.querySelector("svg");
  const texts = [...svg.querySelectorAll("text")];
  return texts.map((text, index) => {
    // The characters the browser addresses, in order, each with the element
    // whose style sets it. Whitespace collapses as SVG collapses it.
    const chars = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          for (const raw of child.data.replace(/\n/g, "").replace(/\t/g, " ")) {
            if (raw === " " && (chars.length === 0 || chars[chars.length - 1].char === " ")) continue;
            chars.push({ char: raw, element: node });
          }
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          walk(child);
        }
      }
    };
    walk(text);
    const count = text.getNumberOfChars();
    if (chars.length === count + 1 && chars[chars.length - 1].char === " ") chars.pop();
    if (chars.length !== count) {
      return { index, error: `text ${index} "${text.textContent.trim()}": read ${chars.length} characters, the browser has ${count}` };
    }
    const styleOf = (element) => {
      const style = getComputedStyle(element);
      return {
        family: style.fontFamily,
        weight: Number(style.fontWeight) || (style.fontWeight === "bold" ? 700 : 400),
        italic: style.fontStyle !== "normal",
        size: parseFloat(style.fontSize),
        fill: style.fill,
        fillOpacity: style.fillOpacity,
        underline: style.textDecorationLine.includes("underline"),
      };
    };
    const glyphs = chars.map(({ char, element }, i) => {
      const start = text.getStartPositionOfChar(i);
      const end = text.getEndPositionOfChar(i);
      return { char, x: start.x, y: start.y, endX: end.x, rotation: text.getRotationOfChar(i), ...styleOf(element) };
    });
    return { index, glyphs, base: styleOf(text) };
  });
}

// Puts the outlined markup in place of each <text>, adds the glyph shapes and
// a white sheet, and returns the figure. Runs in the page.
function writeOutlines({ replacements, defs, sheet }) {
  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.querySelector("svg");
  const texts = [...svg.querySelectorAll("text")];
  const parse = (markup) =>
    new DOMParser().parseFromString(
      `<svg xmlns="${svgNS}" xmlns:xlink="http://www.w3.org/1999/xlink">${markup}</svg>`,
      "image/svg+xml",
    ).documentElement;
  const keep = /^(transform|opacity|class|id|clip-path|mask|filter|style|visibility|display)$/;
  for (const { index, markup } of replacements) {
    const text = texts[index];
    const group = document.createElementNS(svgNS, "g");
    for (const { name, value } of text.attributes) if (keep.test(name)) group.setAttribute(name, value);
    for (const node of [...parse(markup).childNodes]) group.appendChild(document.importNode(node, true));
    text.replaceWith(group);
  }
  const head = parse(`<defs>${defs}</defs>${sheet}`);
  for (const node of [...head.childNodes].reverse()) svg.insertBefore(document.importNode(node, true), svg.firstChild);
  svg.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  svg.removeAttribute("font-family");
  svg.removeAttribute("style");
  return new XMLSerializer().serializeToString(svg);
}

const round = (n) => Math.round(n * 100) / 100;

function glyphPath(glyph) {
  return glyph.path.commands
    .map((c) => {
      switch (c.type) {
        case "M":
        case "L":
          return `${c.type}${c.x} ${c.y}`;
        case "Q":
          return `Q${c.x1} ${c.y1} ${c.x} ${c.y}`;
        case "C":
          return `C${c.x1} ${c.y1} ${c.x2} ${c.y2} ${c.x} ${c.y}`;
        default:
          return "Z";
      }
    })
    .join("")
    .replace(/(\d)\.(\d{2})\d+/g, "$1.$2");
}

// Draws the figure on the page with its text as outlines, and returns the SVG.
// The page must already show the figure, with outlineStageStyle applied and its
// fonts loaded. `label` names the figure in errors.
export async function outlineFigure(page, fonts, label) {
  const texts = await page.evaluate(readText);
  const errors = texts.filter((text) => text.error).map((text) => text.error);
  if (errors.length) throw new Error(`${label}: ${errors.join("; ")}`);

  const ids = new Map();
  const defs = [];
  const fontFor = ({ family, weight, italic }) => {
    const name = Object.keys(faceFiles).find((face) => family.includes(face));
    if (!name) throw new Error(`${label}: no outlines for the face "${family}"`);
    const key = `${name}/${weight >= 600 ? (italic ? "boldItalic" : "bold") : italic ? "italic" : "regular"}`;
    return { font: fonts[key], key };
  };
  const useFor = ({ font, key: face }, char) => {
    const glyph = font.charToGlyph(char);
    if (glyph.index === 0) throw new Error(`${label}: ${face} has no glyph for "${char}"`);
    const key = `${face}/${glyph.index}`;
    if (!ids.has(key)) {
      const id = `g${ids.size}`;
      ids.set(key, id);
      if (glyph.path.commands.length) defs.push(`<path id="${id}" d="${glyphPath(glyph)}"/>`);
      else defs.push(`<path id="${id}" d=""/>`);
    }
    return { id: ids.get(key), unitsPerEm: font.unitsPerEm };
  };

  const replacements = texts.map(({ index, glyphs, base }) => {
    const parts = [];
    for (const g of glyphs) {
      if (g.char === " ") continue;
      const font = fontFor(g);
      const { id, unitsPerEm } = useFor(font, g.char);
      const scale = round((g.size / unitsPerEm) * 10000) / 10000;
      const rotate = g.rotation ? ` rotate(${round(g.rotation)})` : "";
      const ink = [
        g.fill !== base.fill ? ` fill="${g.fill}"` : "",
        g.fillOpacity !== base.fillOpacity ? ` fill-opacity="${g.fillOpacity}"` : "",
      ].join("");
      parts.push(
        `<use xlink:href="#${id}" transform="translate(${round(g.x)} ${round(g.y)})${rotate} scale(${scale} -${scale})"${ink}/>`,
      );
    }
    // An underline runs under each stretch of underlined characters, where and
    // as thick as the font says.
    for (let i = 0; i < glyphs.length; ) {
      if (!glyphs[i].underline) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < glyphs.length && glyphs[j + 1].underline) j++;
      const first = glyphs[i];
      const { font } = fontFor(first);
      const unit = first.size / font.unitsPerEm;
      const thickness = (font.tables.post.underlineThickness || 50) * unit;
      const y = first.y - font.tables.post.underlinePosition * unit - thickness / 2;
      parts.push(
        `<rect x="${round(first.x)}" y="${round(y)}" width="${round(glyphs[j].endX - first.x)}" height="${round(thickness)}"${first.fill !== base.fill ? ` fill="${first.fill}"` : ""}/>`,
      );
      i = j + 1;
    }
    const ink = `fill="${base.fill}"${base.fillOpacity !== "1" ? ` fill-opacity="${base.fillOpacity}"` : ""}`;
    return { index, markup: `<g ${ink}>${parts.join("")}</g>` };
  });

  // The figure sits on its own white sheet, which the reader's styles cannot
  // reach inside a picture: a reader that paints its page black and forces no
  // colours on pictures still shows dark ink on white.
  const sheet = await page.evaluate(() => {
    const box = document.querySelector("svg").viewBox.baseVal;
    return `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="#fff"/>`;
  });
  return page.evaluate(writeOutlines, { replacements, defs: defs.join(""), sheet });
}
