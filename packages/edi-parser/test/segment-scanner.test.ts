import * as assert from "assert";

import { segmentScannerModule } from "./helpers/runtime";

const { SegmentScanner } = segmentScannerModule as typeof import("../dist/parser/segmentScanner");

suite("edi-parser segment scanner", () => {
  const createScanner = (document: string) => new SegmentScanner(
    document,
    /\b([\s\S]*?)(~|$)/g,
    /(?<=^\s*?)\/\/[\s\S]*?(?=(\n|$))/g,
  );

  const createEdifactScanner = (document: string) => new SegmentScanner(
    document,
    /\b([\s\S]*?)((?<!\?)('|$))/g,
    /(?<=^\s*?)\/\/[\s\S]*?(?=(\n|$))/g,
  );

  const createVdaScanner = (document: string) => new SegmentScanner(
    document,
    /(\d){5}[\s\S]{123}/g,
    /(?<=^\s*?)\/\/[\s\S]*?(?=(\n|$))/g,
  );

  test("should scan comment and segment tokens in order", () => {
    const document = "// first comment\nISA*00*~\n// second comment\nGS*PO*1~";
    const scanner = createScanner(document);

    const first = scanner.next();
    const second = scanner.next();
    const third = scanner.next();
    const fourth = scanner.next();

    assert.deepStrictEqual(first, {
      type: "comment",
      startIndex: 0,
      endIndex: 15,
      value: "// first comment",
    });
    assert.deepStrictEqual(second, {
      type: "segment",
      startIndex: 17,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(third, {
      type: "comment",
      startIndex: 26,
      endIndex: 42,
      value: "// second comment",
    });
    assert.deepStrictEqual(fourth, {
      type: "segment",
      startIndex: 44,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should reset regex state between consecutive segment scans", () => {
    const scanner = createScanner("ISA*00*~GS*PO*1~SE*2*0001~");

    const first = scanner.next();
    const second = scanner.next();
    const third = scanner.next();

    assert.strictEqual(first!.type, "segment");
    assert.strictEqual(first!.value, "ISA*00*~");
    assert.strictEqual(second!.type, "segment");
    assert.strictEqual(second!.value, "GS*PO*1~");
    assert.strictEqual(third!.type, "segment");
    assert.strictEqual(third!.value, "SE*2*0001~");
  });

  test("should track comment indexes when line starts with indentation", () => {
    const scanner = createScanner("  // padded comment\nISA*00*~");

    const token = scanner.next();

    assert.deepStrictEqual(token, {
      type: "comment",
      startIndex: 2,
      endIndex: 18,
      value: "// padded comment",
    });
  });

  test("should return undefined for empty input, comment-only input and plain text without segment matches", () => {
    const emptyScanner = createScanner("");
    const commentOnlyScanner = createScanner("// comment only");
    const unmatchedScanner = new SegmentScanner("plain text", /SEG(\|)/g, /\/\/.*/g);

    assert.strictEqual(emptyScanner.next(), undefined);
    assert.deepStrictEqual(commentOnlyScanner.next(), {
      type: "comment",
      startIndex: 0,
      endIndex: 14,
      value: "// comment only",
    });
    assert.strictEqual(commentOnlyScanner.next(), undefined);
    assert.strictEqual(unmatchedScanner.next(), undefined);
  });

  test("should continue to segment-only tokens after comments are exhausted", () => {
    const scanner = createScanner("// lead\nISA*00*~GS*PO*1~");

    assert.strictEqual(scanner.next()!.type, "comment");
    assert.strictEqual(scanner.next()!.value, "ISA*00*~");
    assert.strictEqual(scanner.next()!.value, "GS*PO*1~");
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should scan comments before, between and after segments with CRLF line endings", () => {
    const document = "// c1\r\nISA*00*~\r\n  // c2\r\nGS*PO*1~";
    const scanner = createScanner(document);

    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 0,
      endIndex: 5,
      value: "// c1\r",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 7,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 19,
      endIndex: 24,
      value: "// c2\r",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 26,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should scan comments with leading blank lines and indentation and a trailing comment", () => {
    const document = "\n\n  // lead\nISA*00*~\n\n// between\nGS*PO*1~\n// trailing\n";
    const scanner = createScanner(document);

    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 4,
      endIndex: 10,
      value: "// lead",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 12,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 22,
      endIndex: 31,
      value: "// between",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 33,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 42,
      endIndex: 52,
      value: "// trailing",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should scan inline comments directly after a segment delimiter", () => {
    const document = "ISA*00*~// inline\nGS*PO*1~ // after space\nSE*1*1~";
    const scanner = createScanner(document);

    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 8,
      endIndex: 16,
      value: "// inline",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 18,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 27,
      endIndex: 40,
      value: "// after space",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 42,
      endingDelimiter: "~",
      value: "SE*1*1~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should skip empty lines and trailing whitespace between segments", () => {
    const scanner = createScanner("ISA*00*~\n\n  \nGS*PO*1~   \n  ");

    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 13,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.strictEqual(scanner.next(), undefined);
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should not end an EDIFACT segment at an escaped delimiter", () => {
    const scanner = createEdifactScanner("NAD+ME+O?'BRIEN+REC'UNT+1+001'");

    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: "'",
      value: "NAD+ME+O?'BRIEN+REC'",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 20,
      endingDelimiter: "'",
      value: "UNT+1+001'",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should scan a final segment without a trailing segment delimiter", () => {
    const x12Scanner = createScanner("ISA*00*~GS*PO*1");

    assert.deepStrictEqual(x12Scanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(x12Scanner.next(), {
      type: "segment",
      startIndex: 8,
      endingDelimiter: "",
      value: "GS*PO*1",
    });
    assert.strictEqual(x12Scanner.next(), undefined);

    const edifactScanner = createEdifactScanner("UNT+1+001'UNZ+1+0001");

    assert.deepStrictEqual(edifactScanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: "'",
      value: "UNT+1+001'",
    });
    assert.deepStrictEqual(edifactScanner.next(), {
      type: "segment",
      startIndex: 10,
      endingDelimiter: "",
      value: "UNZ+1+0001",
    });
    assert.strictEqual(edifactScanner.next(), undefined);
  });

  test("should scan fixed-length VDA records separated by newlines", () => {
    const firstRecord = `51102${"X".repeat(123)}`;
    const secondRecord = `51201${"Y".repeat(123)}`;
    const scanner = createVdaScanner(`${firstRecord}\n${secondRecord}\n`);

    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: undefined,
      value: firstRecord,
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 129,
      endingDelimiter: undefined,
      value: secondRecord,
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should scan a large multi-segment document with exact indexes in linear time", () => {
    type ExpectedToken =
      | { type: "comment"; startIndex: number; endIndex: number; value: string }
      | { type: "segment"; startIndex: number; endingDelimiter: string; value: string };

    const segmentCount = 5000;
    const parts: string[] = [];
    const expected: ExpectedToken[] = [];
    let cursor = 0;

    for (let i = 0; i < segmentCount; i++) {
      if (i > 0 && i % 1000 === 0) {
        const comment = `// note ${i}`;
        expected.push({ type: "comment", startIndex: cursor, endIndex: cursor + comment.length - 1, value: comment });
        parts.push(comment, "\n");
        cursor += comment.length + 1;
      }

      const segment = `SEG${i}*VALUE${i}~`;
      expected.push({ type: "segment", startIndex: cursor, endingDelimiter: "~", value: segment });
      parts.push(segment);
      cursor += segment.length;

      if (i < segmentCount - 1) {
        parts.push("\n");
        cursor += 1;
      }
    }

    const scanner = createScanner(parts.join(""));
    const tokens: unknown[] = [];
    const startedAt = Date.now();
    let token = scanner.next();
    while (token !== undefined) {
      tokens.push(token);
      token = scanner.next();
    }
    const elapsedMs = Date.now() - startedAt;

    assert.deepStrictEqual(tokens, expected);
    assert.ok(elapsedMs < 1000, `expected linear-time scan, took ${elapsedMs}ms`);
  });

  test("should emulate a word boundary at the cursor when the previous character is a word character", () => {
    const scanner = new SegmentScanner(
      "//ab9Z*1~",
      /\b([\s\S]*?)(~|$)/g,
      /\/\/\w+/g,
    );

    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 0,
      endIndex: 5,
      value: "//ab9Z",
    });
    // The cursor is on `*` after the word character `Z`: a word boundary at the start of the remainder would be false, so the segment starts at `1`.
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 7,
      endingDelimiter: "~",
      value: "1~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should emulate a word boundary at the cursor when the previous and current characters are word characters", () => {
    const scanner = new SegmentScanner(
      "//aBC*1~",
      /\b([\s\S]*?)(~|$)/g,
      /\/\/\w+?(?=[A-Z])/g,
    );

    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 0,
      endIndex: 2,
      value: "//a",
    });
    // The cursor is on `B` after the word character `a`: a word boundary at the start of the remainder would be true, so the segment starts at the cursor.
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 3,
      endingDelimiter: "~",
      value: "BC*1~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should scan ahead for comments with an unanchored custom comment regex", () => {
    const scanner = new SegmentScanner(
      "ISA*00*~// note\nGS*PO*1~",
      /\b([\s\S]*?)(~|$)/g,
      /\/\/.*/g,
    );

    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 8,
      endIndex: 14,
      value: "// note",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 16,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should reject leading whitespace for anchored custom comment regexes without whitespace", () => {
    for (const commentRegex of [/^\/\/.*/g, /(?<=^)\/\/.*/g]) {
      const scanner = new SegmentScanner("  // note\nISA*00*~", /\b([\s\S]*?)(~|$)/g, commentRegex);

      assert.deepStrictEqual(scanner.next(), {
        type: "segment",
        startIndex: 5,
        endingDelimiter: "~",
        value: "note\nISA*00*~",
      });
      assert.strictEqual(scanner.next(), undefined);
    }

    const atCursorScanner = new SegmentScanner("// note\nISA*00*~", /\b([\s\S]*?)(~|$)/g, /^\/\/.*/g);

    assert.deepStrictEqual(atCursorScanner.next(), {
      type: "comment",
      startIndex: 0,
      endIndex: 6,
      value: "// note",
    });
    assert.deepStrictEqual(atCursorScanner.next(), {
      type: "segment",
      startIndex: 8,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.strictEqual(atCursorScanner.next(), undefined);
  });

  test("should match a comment on a later line for a multiline anchored custom comment regex", () => {
    const scanner = new SegmentScanner(
      "ISA*00*~\n// later\nGS*PO*1~",
      /\b([\s\S]*?)(~|$)/g,
      /^\/\/.*/gm,
    );

    // The multiline `^` keeps its scan-ahead semantics, so the comment on
    // the following line is found from the cursor instead of requiring
    // the comment to start exactly at the cursor.
    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 9,
      endIndex: 16,
      value: "// later",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 18,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should match a comment on a later line for multiline lookbehind-anchored custom comment regexes", () => {
    for (const createCommentRegex of [() => /(?<=^)\/\/.*/gm, () => /(?<=^\s*?)\/\/.*/gm]) {
      const scanner = new SegmentScanner(
        "ISA*00*~\n// later\nGS*PO*1~",
        /\b([\s\S]*?)(~|$)/g,
        createCommentRegex(),
      );

      // `^` inside the lookbehind respects `m` and matches after `\n`, so
      // the comment on the following line is found by scanning ahead from
      // the cursor instead of requiring it to start exactly at the cursor.
      assert.deepStrictEqual(scanner.next(), {
        type: "comment",
        startIndex: 9,
        endIndex: 16,
        value: "// later",
      });
      assert.deepStrictEqual(scanner.next(), {
        type: "segment",
        startIndex: 18,
        endingDelimiter: "~",
        value: "GS*PO*1~",
      });
      assert.strictEqual(scanner.next(), undefined);
    }
  });

  test("should not throw for a comment regex with nested parentheses in its lookbehind", () => {
    const scanner = new SegmentScanner(
      "  // note\nISA*00*~",
      /\b([\s\S]*?)(~|$)/g,
      /(?<=^(?:\s|\t)*)\/\/.*/g,
    );

    assert.deepStrictEqual(scanner.next(), {
      type: "comment",
      startIndex: 2,
      endIndex: 8,
      value: "// note",
    });
    assert.deepStrictEqual(scanner.next(), {
      type: "segment",
      startIndex: 10,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.strictEqual(scanner.next(), undefined);
  });

  test("should support non-global segment and comment regexes", () => {
    const segmentScanner = new SegmentScanner(
      "ISA*00*~GS*PO*1~",
      /\b([\s\S]*?)(~|$)/,
      /(?<=^\s*?)\/\/[\s\S]*?(?=(\n|$))/g,
    );

    assert.deepStrictEqual(segmentScanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(segmentScanner.next(), {
      type: "segment",
      startIndex: 8,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.strictEqual(segmentScanner.next(), undefined);

    const commentScanner = new SegmentScanner(
      "ISA*00*~//x\nGS*PO*1~",
      /\b([\s\S]*?)(~|$)/g,
      /(?<=^\s*?)\/\/[\s\S]*?(?=(\n|$))/,
    );

    assert.deepStrictEqual(commentScanner.next(), {
      type: "segment",
      startIndex: 0,
      endingDelimiter: "~",
      value: "ISA*00*~",
    });
    assert.deepStrictEqual(commentScanner.next(), {
      type: "comment",
      startIndex: 8,
      endIndex: 10,
      value: "//x",
    });
    assert.deepStrictEqual(commentScanner.next(), {
      type: "segment",
      startIndex: 12,
      endingDelimiter: "~",
      value: "GS*PO*1~",
    });
    assert.strictEqual(commentScanner.next(), undefined);
  });
});
