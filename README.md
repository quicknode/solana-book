# Building Financial Software on Solana

The manuscript repo for **Building Financial Software on Solana**, a long-lived fundamentals book in the tradition of *TCP/IP Illustrated*: the mental models, the math, and the adversary, for developers building financial software on Solana.

## Purpose

The book teaches the part of building financial software on Solana that doesn't change: how financial ideas become accounts and instruction handlers, how to calculate with money safely, how facts from outside the chain are verified on it, and how programs get attacked. Runnable, current code is deliberately not the book's job. It lives in the companion repository, where the tests run on every change.

The book's home is [solanabook.org](https://solanabook.org), which hosts the published chapters, the errata page (source: [ERRATA.md](ERRATA.md)), and links to both companions.

## Contents

- [TABLE-OF-CONTENTS.md](TABLE-OF-CONTENTS.md) - the linked table of contents
- [WRITING-PLAN.md](WRITING-PLAN.md) - the chapter template, generation pipeline, War Story register, and review process
- One folder per section ([prelude/](prelude/), [solana-building-blocks/](solana-building-blocks/), [financial-programming-concepts-in-solana/](financial-programming-concepts-in-solana/), [building-financial-products-in-solana/](building-financial-products-in-solana/), [conclusion/](conclusion/), [appendices/](appendices/), [postlude/](postlude/)), one file per chapter

## Companion projects

- [Solana Program Examples](https://github.com/quicknode/solana-program-examples) - the book's **companion repository**: the tested, CI-verified programs behind each program chapter
- [Solana Finance Claude Plugin](https://github.com/quicknode/solana-finance-claude-plugin) - the book's **companion AI plugin**: it distills this book's rules into a form AI coding tools apply, and its style guide is what the manuscript follows

## Building the PDF

`npm install` then `npm run build-pdf-digital` renders the whole manuscript, in table-of-contents order, as a single-column textbook PDF (serif type, running headers, page numbers, a contents page with page numbers) into `build/`. The page is 7.44 x 9.69in, the KDP standard trim closest in proportion to the 7 x 9.19in size technical books are usually printed at. Three builds share it: `build-pdf-digital` is the finished book for reading on screen, `build-pdf-paperback` the interior uploaded to KDP, `build-pdf-hardcover` the same at the 7 x 10in hardcover trim, and `build-pdf-draft -- --reviewer "<name>"` an advance copy stamped for one reviewer, which takes `--size letter` for a reviewer printing on an office printer. `build-pdf-website-preview` cuts the free sample offered on the website from the digital edition: everything before Part I, then a closing page asking for the reader's email address. `npm run resize-cover` sizes the full-wrap cover export (`assets/cover-wrap-paperback.pdf`) to KDP's exact requirement, spine width included, and `-- --format hardcover` does the same for the hardcover case wrap (`assets/cover-wrap-hardcover.pdf`). [PRINT-SPECIFICATION.md](PRINT-SPECIFICATION.md) records the trim, margins, type, cover math, and the rest of the physical book. Requires a Chromium binary: `CHROMIUM_PATH` if set, otherwise `/opt/pw-browsers/chromium`, otherwise `/opt/homebrew/bin/chromium` (`brew install chromium` on a Mac). `npm run preview` renders pages of a built PDF to PNG, either the page carrying a phrase or a whole chapter; [PRINT-SPECIFICATION.md](PRINT-SPECIFICATION.md) lists its options.

## Preparing for press

1. Export the full-wrap cover (back, spine and front, with bleed) from Figma as a PDF to `assets/cover-wrap-paperback.pdf`.
2. Build the interior without the cover page, without the clickable links that KDP would otherwise strip as non-printable markup, and without the prerelease draft markings, then resize the cover to KDP's exact size, spine width taken from the interior's page count:

   ```
   npm run build-pdf-paperback
   ```

   `npm run resize-cover` runs the second half alone, for cream paper (`-- --paper cream`) or a different page count (`-- --pages N`).

3. Upload both to Amazon KDP: `build/Building Financial Software on Solana (paperback interior).pdf` as the manuscript, and `build/cover-kdp-<pages>pp-white.pdf` as the cover.

The hardcover follows the same steps with its own files: the case wrap exported to `assets/cover-wrap-hardcover.pdf`, `npm run build-pdf-hardcover`, then `build/Building Financial Software on Solana (hardcover interior).pdf` and `build/cover-kdp-hardcover-<pages>pp-white.pdf` uploaded to KDP.

## Status

Released. Corrections to the published text are recorded in [ERRATA.md](ERRATA.md), and every figure is drawn as SVG in the chapters' `figures/` directories.

## License

The book's text and figures are [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/); code samples are MIT; Quicknode brand assets and the cover are excluded. See [LICENSE.md](LICENSE.md).
