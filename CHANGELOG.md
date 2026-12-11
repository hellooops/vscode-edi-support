# Change Log

All notable changes to the "edi-edifact-support" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## Unreleased

## [3.1.1] - 2026-12-11

### Added
- Add a nonce-based Content-Security-Policy to the preview webview HTML.

### Changed
- Optimize parsing, schema lookup, decorations, diagnostics, inlay hints, tree refreshes, and preview updates with LRU caching, O(N) scanning, O(1) qualifier indexing, viewport filtering, and debouncing.
- Remove legacy `src/parser` duplicates so tests import `edi-parser` directly, and upgrade preview/test dependencies (`vite` 8, `eslint` 10, `mocha`).

### Fixed
- Fix parser edge cases for consecutive escape characters, malformed `UNH` segments, leading component separators, orphan/duplicate trailers, multiline comment regexes, and `EdiReleaseSchema.qualifierMap` synchronization.
- Fix provider disposal, async race guards, `minify` trailing comment newlines, segment completion schema retention, and preview active highlight/tree node synchronization.

## [3.1.0] - 2026-10-30

### Added
- Add an overview header, search box, and expand/collapse actions to the EDI preview panel.
- Add `EDI Support: Export Preview as HTML` to save the preview as a standalone interactive HTML file.
- Add the `indentSegmentsInLoop` format option for the parser.

### Changed
- Redesign the EDI preview tree with sticky headers for interchange, functional group, transaction set, loop, and segment.
- Rewrite the README with updated screenshots.

### Fixed
- Fix duplicated `editor/title` menu contributions and preview scrolling edge cases.

## [3.0.0] - 2026-05-13

### Added
- Add a standalone `edi-parser` package and route the extension runtime through the shared parser module.
- Add built-in schema coverage for early X12 releases including `002001`, `002002`, and `002003`.
- Add parser regression coverage for standalone package behavior and cross-format parsing scenarios.

### Changed
- Promote the parser extraction and packaging refactor as a major release because the extension now depends on the packaged parser runtime.
- Move built-in schema ownership to `packages/edi-parser` and remove the duplicate extension-side schema copy.
- Package the extension with the parser runtime bundled under `out/node_modules/edi-parser` so published VSIX files resolve parser imports correctly.


## [2.2.0] - 2026-04-09

### Added
- Add a redesigned preview tree with sticky cards for interchange, functional group, transaction set, segment, and element nodes.
- Show raw segment values directly in preview cards for faster document inspection.
- Add `npm run install:dev` to package and install a timestamped development VSIX into local VS Code.
- Add `scripts/generate_edifact_schema.py` to generate EDIFACT release schemas from UNECE source packages.
- Add EDIFACT release schemas for D17A, D17B, D18A, D18B, D19A, D19B, D20A, D20B, D21A, D21B, D22A, D22B, D23A, and D24A.

### Changed
- Redesign the preview webview into a hierarchical tree layout with richer node details and smoother active-item navigation.
- Treat EDIFACT UNB syntax identifier `X` as a Version 4 compatible syntax profile.
- Extend built-in EDIFACT syntax qualifiers to document the `X` constrained syntax profile.

### Fixed
- Fix VDA documents failing to render correctly in the preview webview.
- Wait until the preview webview is ready before posting initial document and active-selection messages.

## [2.1.6] - 2026-03-26

### Added
- Support qualifier code inlay hints, this can be toggled in settings.

### Changed
- Enhance completion trigger characters for X12 and EDIFACT.

### Fixed
- Resolve EDIFACT qualifier quick fix release handling.
- Store EDIFACT service qualifiers under the correct service scope.
- Fix segment name parsing during schema assembly.
- Prevent duplicate preview event listener registration.
- Fix escaped component separator parsing.
- Guard against null-reference flow when schema loading fails.
- Implement `resolveCodeAction` to return the provided code action.
- Fix command name for `toggleLoopAnnotations`.
- Return empty folding ranges when `ediDocument` is missing.
- Prevent no-op edits in formatter.


## [2.1.5] - 2026-02-09

### Fixed
- Fix VDA error diagnostics issues.


## [2.1.4] - 2026-02-09

### Fixed
- Fixed VDA file parsing error issue.
- Enrich VDA schema with segment description.


## [2.1.3] - 2025-12-04

### Fixed
- Add missing element in UNG.


## [2.1.2] - 2025-12-04

### Added
- Add CustomSegmentSchemaBuilder for UNG, UNE.


## [2.1.1] - 2025-12-04

### Fixed
- Issue#16: Support Functional Group segments UNG, UNE for EDIFACT.
- Issue#14: Fix annotation wrong position in the last segment


## [2.1.0] - 2025-07-09

### Added
- Support line comment.

### Fixed
- Fix vda parsing error.

### Changed
- Combine all release version schemas to one file.


## [2.0.7] - 2025-07-09

### Fixed
- Fix segment range handling for ending delimiters


## [2.0.6] - 2025-03-31

### Added
- Support add custom qualifier code QuickFix

### Changed
- Optimize X12 automatic recognition logic.


## [2.0.5] - 2025-03-14

### Fixed
- Fix when new file is opened, segment is not auto decorated.


## [2.0.4] - 2025-03-10

### Changed
- Don't indent segment that is not the only segment in line.

### Fixed
- Fix segments are not reindent after change segment indent option.


## [2.0.3] - 2025-02-28

### Added
- Add schema for EDIFACT UNB
- Partially support syntax version 4 for EDIFACT

### Changed
- Indent segment using decorations instead of spaces.


## [2.0.2] - 2025-02-17

### Changed
- Use inlayhints to implement vda index annotations.

### Fixed
- Fix the wrong DocumentSymbol description of transaction.


## [2.0.1] - 2025-02-11

### Fixed

- Correct schema ref path
- Support toggle element index annotation for VDA.


## [2.0.0] - 2025-01-26

### Added

- Support VDA



## [1.6.3] - 2025-01-16

### Changed

- Use codeLenses as the identifications if the same level interchanges/functionalGroups/transactionSets occurs multiple times.
- Support qualifier explanation in element annotation.

### Fixed

- Don't crash when unexpected composite element occurs.
- Optimize the logic of parsing separators.
- Optimize the support line break as the segment delimiter.


## [1.6.2] - 2024-11-27

### Changed

- Set UNB06(S005) optional.


## [1.6.1] - 2024-11-27

### Added

- Add MessageInfo to transaction set info section in preview.

### Changed

- Set inlay hints default configuration to false.


## [1.6.0] - 2024-11-26

### Added

- Support loop.
- Support trailing annotations.

### Changed

- Remove elements inlay hints.
- Don't prettify document when toggle inlay hints.


## [1.5.0] - 2024-11-19

### Added

- Fully support multiple interchange/functional group/transaction set.
- Preview tree nested sticky.


## [1.4.3] - 2024-09-14

### Fixed

- Fix semantic tokens support for segment delimiter \n in x12.


## [1.4.2] - 2024-04-22

### Added

- Add codelens for preview.


## [1.4.0] - 2024-04-19

### Added

- ✨ Support document preview.


## [1.3.1] - 2024-03-20

### Changed

- Adjust separator color in dark theme

### Fixed

- Fix bug when segment delimiter is \r, the semantic tokens are built wrong.


## [1.3.0] - 2024-03-19

### Added

- ✨Semantic highlighting with with human readable colors
- Performance improvement

### Fixed

- Open strict mode. Fix typescript issue.


## [1.2.2] - 2023-11-30

### Fixed

- GS06 length is supposed to be 6 when release is less than 00401.


## [1.2.1] - 2023-11-23

### Fixed

- Fix wrong segments count for X12-SE01 and EDIFACT-UNT01 when there are multiple transactions in one file.


## [1.2.0] - 2023-11-06

### Changed

- Remove "EDI Schema Reference" link for mock segments and elements.


## [1.1.9] - 2023-11-03

### Fixed

- Fix parsing escaped element and segment delimiter according to UNA release character.


## [1.1.8] - 2023-10-23

### Added

- Support segments count check for X12-SE01 and EDIFACT-UNT01.


## [1.1.7] - 2023-08-31

### Added

- Support `.ansi` file extension for x12.


## [1.1.6] - 2023-08-03

### Added

- Support x12 different release in ISA and GS.

### Changed

- Also show element id in explorer and documentSymbols.


## [1.1.5] - 2023-07-31

### Fixed

- Fix EDIFACT UNA incorrect parsing and prettify.


## [1.1.4] - 2023-07-26

### Fixed

- Fixed schema import issue.


## [1.1.3] - 2023-07-26

### Fixed

- Fixed component element parsing bug when the element is empty.


## [1.1.2] - 2023-07-24

### Fixed

- Message version is not longer essential for getting schema.
- Support Document Symbols


## [1.1.1] - 2023-07-24

### Changed

- Move the inlayHint to the element left.


## [1.1.0] - 2023-07-24

### Added

- Support extra commands in edi explorer.
- Support segment and element navigation in edi explorer.

### Changed

- Remove the scheme restriction for the features.


## [1.0.9] - 2023-07-18

### Added

- Support `Edi Support Explorer` view

### Fixed

- Fix x12 ISA and edifact UNA segments lost segmentName property when parsing


## [1.0.8] - 2023-07-14

### Fixed

- Fix the incorrect url in x12 hovering markdown.


## [1.0.7] - 2023-07-12

### Added

- File icon for edi files.
- Editor title menu.
- Configuration for editor title menu.
- Language detection by first line.

### Fixed

- Don't formatting if parsing failed
- Change X12 schema ST03 maxLength from 9 to 35.

### Changed
- Use separators to parse X12 ISA


## [1.0.2] - 2023-07-07

### Added

- Support parsing more separators for X12

## [1.0.1] - 2023-07-06

### Changed

- Change extension icon

## [1.0.0] - 2023-07-06

### Added

- Support X12
  - Minify
  - Prettify
  - Formatting
  - Syntax highlighting
- Inlay hints for X12 and EDIFACT
- Command `Toggle Inlay Hints`
- Diagnostics for X12 and EDIFACT
- Language detection for X12 and EDIFACT


### Changed

- Codelens: add commands in codelens instead of showing message information

## [0.2.4] - 2023-07-03

## Added

- Hover: qualifier option description

### Fixed

- Typescript compile errors
- Some segmentName properties are lost when parsing

## [0.2.3] - 2023-06-02

### Fixed

- Remove `Method not implemented.` error when formatting

## [0.2.2] - 2023-05-26

### Changed

- Rename the dispaly name of the extension from `edi-edifact-support` to `Edi Edifact Support`

## [0.2.1] - 2023-05-25

### Added

- Syntax highlighting for EDIFACT
- Minify for EDIFACT
- Prettify for EDIFACT
- Formatting for EDIFACT
- Message information in codelens
