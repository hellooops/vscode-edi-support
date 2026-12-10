export type SegmentScannerToken = SegmentScannerCommentToken | SegmentScannerSegmentToken;

export interface SegmentScannerCommentToken {
  type: "comment";
  startIndex: number;
  endIndex: number;
  value: string;
}

export interface SegmentScannerSegmentToken {
  type: "segment";
  startIndex: number;
  endingDelimiter: string;
  value: string;
}

const WHITESPACE_RE = /\s/;
const WORD_CHAR_RE = /[A-Za-z0-9_]/;

export class SegmentScanner {
  private offset = 0;
  private readonly segmentScanRegex: RegExp;
  private readonly commentScanRegex: RegExp;
  private readonly commentAllowsLeadingWhitespace: boolean;
  private readonly segmentRegexAtCursor?: RegExp;

  constructor(
    private readonly document: string,
    private readonly segmentRegex: RegExp,
    private readonly commentRegex: RegExp
  ) {
    this.segmentScanRegex = SegmentScanner.ensureGlobalFlag(segmentRegex);
    const commentScanner = SegmentScanner.createCommentScanner(commentRegex);
    this.commentScanRegex = commentScanner.scanRegex;
    this.commentAllowsLeadingWhitespace = commentScanner.allowLeadingWhitespace;
    this.segmentRegexAtCursor = SegmentScanner.createStickySegmentRegex(segmentRegex);
  }

  next(): SegmentScannerToken | undefined {
    if (this.offset >= this.document.length) {
      return undefined;
    }

    const commentToken = this.matchCommentAtCursor();
    if (commentToken) {
      this.resetRegexIndex();
      return commentToken;
    }

    const segmentMatch = this.matchSegment();
    if (!segmentMatch || !segmentMatch[0]) {
      return undefined;
    }

    const segmentToken: SegmentScannerSegmentToken = {
      type: "segment",
      startIndex: segmentMatch.index,
      endingDelimiter: segmentMatch[2],
      value: segmentMatch[0],
    };
    this.offset = segmentMatch.index + segmentMatch[0].length;
    this.resetRegexIndex();
    return segmentToken;
  }

  // Anchored comment regexes are executed as sticky copies at the cursor (the built-in lookbehind form additionally skips leading whitespace first); any other comment regex falls back to a global search from the cursor, matching the original scan-ahead behaviour on the sliced remainder.
  private matchCommentAtCursor(): SegmentScannerCommentToken | undefined {
    let match = this.execCommentRegexAt(this.offset);
    if (!match?.[0] && this.commentAllowsLeadingWhitespace) {
      const afterWhitespace = this.skipWhitespace(this.offset);
      if (afterWhitespace !== this.offset) {
        match = this.execCommentRegexAt(afterWhitespace);
      }
    }

    if (!match?.[0]) {
      return undefined;
    }

    const startIndex = match.index;
    const endIndex = startIndex + match[0].length - 1;
    this.offset = startIndex + match[0].length;
    return {
      type: "comment",
      startIndex,
      endIndex,
      value: match[0],
    };
  }

  private matchSegment(): RegExpExecArray | null {
    // A leading `\b` sees the cursor as the start of the string, not the preceding document character. When the preceding character is a word character, full-document `\b` evaluation at the cursor differs, so emulate the remainder-start evaluation with the sticky copy (word char at cursor) or by resuming the search one character later (non-word char at cursor).
    if (
      this.segmentRegexAtCursor &&
      this.offset > 0 &&
      WORD_CHAR_RE.test(this.document[this.offset - 1]) &&
      WORD_CHAR_RE.test(this.document[this.offset])
    ) {
      const atCursor = this.execSegmentRegexAtCursor();
      if (atCursor) {
        return atCursor;
      }
    }

    const match = this.execSegmentRegexFrom(this.offset);
    if (
      match &&
      match.index === this.offset &&
      this.segmentRegexAtCursor &&
      this.offset > 0 &&
      WORD_CHAR_RE.test(this.document[this.offset - 1]) &&
      !WORD_CHAR_RE.test(this.document[this.offset])
    ) {
      return this.execSegmentRegexFrom(this.offset + 1);
    }

    return match;
  }

  private execCommentRegexAt(index: number): RegExpExecArray | null {
    this.commentScanRegex.lastIndex = index;
    return this.commentScanRegex.exec(this.document);
  }

  private execSegmentRegexFrom(index: number): RegExpExecArray | null {
    this.segmentScanRegex.lastIndex = index;
    return this.segmentScanRegex.exec(this.document);
  }

  private execSegmentRegexAtCursor(): RegExpExecArray | null {
    this.segmentRegexAtCursor!.lastIndex = this.offset;
    return this.segmentRegexAtCursor!.exec(this.document);
  }

  private skipWhitespace(index: number): number {
    let i = index;
    while (i < this.document.length && WHITESPACE_RE.test(this.document[i])) {
      i++;
    }
    return i;
  }

  private resetRegexIndex(): void {
    this.commentRegex.lastIndex = 0;
    this.commentScanRegex.lastIndex = 0;
    this.segmentRegex.lastIndex = 0;
    this.segmentScanRegex.lastIndex = 0;
  }

  private static createCommentScanner(regex: RegExp): { scanRegex: RegExp; allowLeadingWhitespace: boolean } {
    const source = regex.source;

    // The sticky-at-cursor optimization is only safe without the multiline flag: with `m`, `^` (including inside a lookbehind) also matches after any `\n`, so converting to a cursor-only sticky regex would lose the scan-ahead-to-later-lines semantics. Multiline regexes fall through to the global fallback below with the pattern untouched.
    if (!regex.multiline) {
      // Built-in form `(?<=^\s*?)...` / `(?<=^\s*)...`: the lookbehind anchors to the cursor and allows leading whitespace, which the whitespace skip in matchCommentAtCursor reproduces.
      const whitespaceLookbehind = /^\(\?<=\^\\s\*\??\)/.exec(source);
      if (whitespaceLookbehind) {
        const rest = source.slice(whitespaceLookbehind[0].length);
        if (!SegmentScanner.hasTopLevelAlternation(rest)) {
          return { scanRegex: new RegExp(rest, SegmentScanner.stickyFlags(regex.flags)), allowLeadingWhitespace: true };
        }
      } else {
        // Anchored-at-cursor forms `(?<=^)...` and `^...` (a leading `\s*` is kept in the pattern and consumed by the regex itself): sticky at the cursor only, without skipping whitespace.
        const emptyLookbehind = /^\(\?<=\^\)/.exec(source);
        const anchoredPrefixLength = emptyLookbehind ? emptyLookbehind[0].length : source.startsWith("^") ? 1 : -1;
        if (anchoredPrefixLength >= 0) {
          const rest = source.slice(anchoredPrefixLength);
          if (!SegmentScanner.hasTopLevelAlternation(rest)) {
            return { scanRegex: new RegExp(rest, SegmentScanner.stickyFlags(regex.flags)), allowLeadingWhitespace: false };
          }
        }
      }
    }

    // Anything else (unanchored, complex anchors, top-level alternation, or any multiline `^`-anchored form): keep the pattern untouched and search from the cursor.
    return { scanRegex: SegmentScanner.ensureGlobalFlag(regex), allowLeadingWhitespace: false };
  }

  private static createStickySegmentRegex(regex: RegExp): RegExp | undefined {
    if (!regex.source.startsWith("\\b")) {
      return undefined;
    }

    const rest = regex.source.slice(2);
    if (SegmentScanner.hasTopLevelAlternation(rest)) {
      return undefined;
    }

    return new RegExp(rest, SegmentScanner.stickyFlags(regex.flags));
  }

  private static hasTopLevelAlternation(source: string): boolean {
    let depth = 0;
    let inCharacterClass = false;
    for (let i = 0; i < source.length; i++) {
      const char = source[i];
      if (char === "\\") {
        i++;
        continue;
      }
      if (inCharacterClass) {
        if (char === "]") {
          inCharacterClass = false;
        }
        continue;
      }
      if (char === "[") {
        inCharacterClass = true;
      } else if (char === "(") {
        depth++;
      } else if (char === ")") {
        depth = Math.max(0, depth - 1);
      } else if (char === "|" && depth === 0) {
        return true;
      }
    }

    return false;
  }

  private static ensureGlobalFlag(regex: RegExp): RegExp {
    return regex.global ? regex : new RegExp(regex.source, `${regex.flags}g`);
  }

  private static stickyFlags(flags: string): string {
    const result = new Set(flags);
    result.delete("g");
    result.add("y");
    return [...result].join("");
  }
}
