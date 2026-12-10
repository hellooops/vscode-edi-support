import * as assert from "assert";
import * as vscode from "vscode";
import { EdiUtils } from "../../../utils/ediUtils";
import {
  EdiComment,
  EdiDocument,
  EdiDocumentSeparators,
  EdiElement,
  EdiFunctionalGroup,
  EdiInterchange,
  EdiSegment,
  EdiTransactionSet,
  EdiType,
  ElementType,
} from "../../../parser/entities";
import { EdiMockFactory } from "../mocks/ediMockFactory";
import { X12Parser } from "../../../parser/x12Parser";
import { EdifactParser } from "../../../parser/edifactParser";
import { VdaParser } from "../../../parser/vdaParser";

suite("EdiUtils Test Suite", () => {
  let originalSetTextDocumentLanguage: typeof vscode.languages.setTextDocumentLanguage;
  let originalGetConfiguration: typeof vscode.workspace.getConfiguration;

  setup(() => {
    originalSetTextDocumentLanguage = vscode.languages.setTextDocumentLanguage;
    originalGetConfiguration = vscode.workspace.getConfiguration;
    EdiUtils.clearCache();
  });

  teardown(() => {
    vscode.languages.setTextDocumentLanguage = originalSetTextDocumentLanguage;
    vscode.workspace.getConfiguration = originalGetConfiguration;
    EdiUtils.clearCache();
  });

  suite("Document Type Detection", () => {
    test("isX12 should detect by languageId and content", () => {
      const x12Doc = EdiMockFactory.createMockDocument("ISA*00*...~", EdiType.X12);
      const plainX12Doc = EdiMockFactory.createMockDocument("  \n ISA*00*...~", "plaintext");

      assert.strictEqual(EdiUtils.isX12(x12Doc), true);
      assert.strictEqual(EdiUtils.isX12(plainX12Doc), true);
    });

    test("isEdifact should detect by UNA/UNB/UNH", () => {
      assert.strictEqual(EdiUtils.isEdifact(EdiMockFactory.createMockDocument("UNA:+.?*'", "plaintext")), true);
      assert.strictEqual(EdiUtils.isEdifact(EdiMockFactory.createMockDocument("UNB+UNOA:2+S:R+R:S+240101:1010+1'", "plaintext")), true);
      assert.strictEqual(EdiUtils.isEdifact(EdiMockFactory.createMockDocument("UNH+1+ORDERS:D:96A:UN'", "plaintext")), true);
    });

    test("isVda should detect by 511/711", () => {
      assert.strictEqual(EdiUtils.isVda(EdiMockFactory.createMockDocument("51102....", "plaintext")), true);
      assert.strictEqual(EdiUtils.isVda(EdiMockFactory.createMockDocument("71103....", "plaintext")), true);
    });

    test("isX12/isEdifact/isVda should return false for undefined and null without throwing", () => {
      assert.strictEqual(EdiUtils.isX12(undefined), false);
      assert.strictEqual(EdiUtils.isEdifact(undefined), false);
      assert.strictEqual(EdiUtils.isVda(undefined), false);
      assert.strictEqual(EdiUtils.isX12(null), false);
      assert.strictEqual(EdiUtils.isEdifact(null), false);
      assert.strictEqual(EdiUtils.isVda(null), false);
    });

    test("isDocumentSupported and isLanguageSupported should work", () => {
      const unsupported = EdiMockFactory.createMockDocument("ABC", "plaintext");
      const supported = EdiMockFactory.createMockDocument("ISA*00*...~", "plaintext");

      assert.strictEqual(EdiUtils.isDocumentSupported(unsupported), false);
      assert.strictEqual(EdiUtils.isDocumentSupported(supported), true);
      assert.strictEqual(EdiUtils.isLanguageSupported(EdiType.X12), true);
      assert.strictEqual(EdiUtils.isLanguageSupported("plaintext"), false);
    });
  });

  suite("Parser Resolution", () => {
    test("getEdiParserInternal should return expected parser by content", () => {
      const x12Result = EdiUtils.getEdiParserInternal(EdiMockFactory.createMockDocument("ISA*00*...~", "plaintext"));
      const edifactResult = EdiUtils.getEdiParserInternal(EdiMockFactory.createMockDocument("UNA:+.?*'", "plaintext"));
      const vdaResult = EdiUtils.getEdiParserInternal(EdiMockFactory.createMockDocument("51102....", "plaintext"));
      const unknownResult = EdiUtils.getEdiParserInternal(EdiMockFactory.createMockDocument("RANDOM", "plaintext"));

      assert.strictEqual(x12Result.ediType, EdiType.X12);
      assert.strictEqual(x12Result.parser instanceof X12Parser, true);
      assert.strictEqual(edifactResult.ediType, EdiType.EDIFACT);
      assert.strictEqual(edifactResult.parser instanceof EdifactParser, true);
      assert.strictEqual(vdaResult.ediType, EdiType.VDA);
      assert.strictEqual(vdaResult.parser instanceof VdaParser, true);
      assert.strictEqual(unknownResult.ediType, EdiType.UNKNOWN);
      assert.strictEqual(unknownResult.parser, undefined);
    });

    test("getEdiParser should cache result and set language when needed", async () => {
      const doc = EdiMockFactory.createMockDocument("ISA*00*...~", "plaintext");
      let setLanguageCallCount = 0;
      vscode.languages.setTextDocumentLanguage = async () => {
        setLanguageCallCount += 1;
        return doc;
      };

      const first = EdiUtils.getEdiParser(doc);
      const second = EdiUtils.getEdiParser(doc);

      assert.strictEqual(first.ediType, EdiType.X12);
      assert.strictEqual(first.parser === second.parser, true);
      assert.strictEqual(setLanguageCallCount >= 1, true);
    });

    test("getEdiParser should not cause unhandled rejection when setTextDocumentLanguage rejects", async () => {
      const doc = EdiMockFactory.createMockDocument("ISA*00*...~", "plaintext");
      vscode.languages.setTextDocumentLanguage = async () => {
        throw new Error("document closed");
      };

      let unhandledRejection: unknown;
      const onUnhandledRejection = (reason: unknown) => {
        unhandledRejection = reason;
      };
      process.on("unhandledRejection", onUnhandledRejection);
      try {
        const result = EdiUtils.getEdiParser(doc);

        assert.strictEqual(result.ediType, EdiType.X12);
        assert.strictEqual(result.parser instanceof X12Parser, true);

        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        assert.strictEqual(unhandledRejection, undefined);
      } finally {
        process.off("unhandledRejection", onUnhandledRejection);
      }
    });

    test("getEdiParser should not throw when setTextDocumentLanguage returns undefined", () => {
      const doc = EdiMockFactory.createMockDocument("ISA*00*...~", "plaintext");
      vscode.languages.setTextDocumentLanguage = () => undefined as any;

      const result = EdiUtils.getEdiParser(doc);

      assert.strictEqual(result.ediType, EdiType.X12);
      assert.strictEqual(result.parser instanceof X12Parser, true);
    });

    test("clearCache should force parser recreation", () => {
      const doc = EdiMockFactory.createMockDocument("ISA*00*...~", "plaintext");
      vscode.languages.setTextDocumentLanguage = async () => doc;

      const beforeClear = EdiUtils.getEdiParser(doc);
      EdiUtils.clearCache();
      const afterClear = EdiUtils.getEdiParser(doc);

      assert.strictEqual(beforeClear.parser === afterClear.parser, false);
    });

    test("getParsedEdiDocument should cache parsed results for the same document version", async () => {
      const doc = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");

      const firstDocument = await EdiUtils.getParsedEdiDocument(doc);
      const secondDocument = await EdiUtils.getParsedEdiDocument(doc);

      assert.ok(firstDocument);
      assert.strictEqual(firstDocument, secondDocument);
    });

    test("getParsedEdiDocument should invalidate cache when document version changes", async () => {
      const doc = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");
      const updatedDoc = {
        ...doc,
        version: doc.version + 1,
      } as vscode.TextDocument;

      const firstDocument = await EdiUtils.getParsedEdiDocument(doc);
      const secondDocument = await EdiUtils.getParsedEdiDocument(updatedDoc);

      assert.ok(firstDocument);
      assert.ok(secondDocument);
      assert.notStrictEqual(firstDocument, secondDocument);
    });

    test("getParsedEdiDocument should invalidate cache when parser options change", async () => {
      const doc = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");
      let customSchemas: Record<string, any> = {};
      vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
        customSchemas,
      });

      const firstDocument = await EdiUtils.getParsedEdiDocument(doc);
      customSchemas = {
        x12: {
          "00401": {
            qualifiers: {
              "Date/Time Qualifier": {
                ZZ: "Custom date qualifier",
              },
            },
          },
        },
      };
      const secondDocument = await EdiUtils.getParsedEdiDocument(doc);

      assert.ok(firstDocument);
      assert.ok(secondDocument);
      assert.notStrictEqual(firstDocument, secondDocument);
    });

    test("clearCache should invalidate parsed document cache", async () => {
      const doc = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");

      const beforeClear = await EdiUtils.getParsedEdiDocument(doc);
      EdiUtils.clearCache();
      const afterClear = await EdiUtils.getParsedEdiDocument(doc);

      assert.ok(beforeClear);
      assert.ok(afterClear);
      assert.notStrictEqual(beforeClear, afterClear);
    });

    test("getEdiParser should keep unknown documents unchanged", () => {
      const doc = EdiMockFactory.createMockDocument("not edi", "plaintext");
      let setLanguageCallCount = 0;
      vscode.languages.setTextDocumentLanguage = async () => {
        setLanguageCallCount += 1;
        return doc;
      };

      const result = EdiUtils.getEdiParser(doc);

      assert.strictEqual(result.ediType, EdiType.UNKNOWN);
      assert.strictEqual(result.parser, undefined);
      assert.strictEqual(setLanguageCallCount, 0);
    });

    test("getEdiParser should keep multiple documents cached when switching between them", async () => {
      const documentA = createMockDocumentWithUri("ST*850*0001~SE*2*0001~", "x12", "a.x12");
      const documentB = createMockDocumentWithUri("ST*850*0002~SE*2*0002~", "x12", "b.x12");

      const firstA = EdiUtils.getEdiParser(documentA);
      const firstB = EdiUtils.getEdiParser(documentB);
      const secondA = EdiUtils.getEdiParser(documentA);
      const secondB = EdiUtils.getEdiParser(documentB);

      assert.strictEqual(firstA.parser === secondA.parser, true);
      assert.strictEqual(firstB.parser === secondB.parser, true);
      assert.strictEqual(firstA.parser === firstB.parser, false);

      const parsedA1 = await EdiUtils.getParsedEdiDocument(documentA);
      const parsedB1 = await EdiUtils.getParsedEdiDocument(documentB);
      const parsedA2 = await EdiUtils.getParsedEdiDocument(documentA);
      const parsedB2 = await EdiUtils.getParsedEdiDocument(documentB);

      assert.strictEqual(parsedA1, parsedA2);
      assert.strictEqual(parsedB1, parsedB2);
      assert.notStrictEqual(parsedA1, parsedB1);
    });

    test("getEdiParser should evict the least recently used document when cache exceeds capacity", () => {
      const documents = Array.from({ length: EdiUtils.maxCacheEntries + 1 }, (_, index) =>
        createMockDocumentWithUri("ST*850*0001~SE*2*0001~", "x12", `lru-${index}.x12`),
      );
      const parsers = documents.slice(0, EdiUtils.maxCacheEntries).map(document => EdiUtils.getEdiParser(document).parser);

      // Touch the first document so the second one becomes the least recently used entry.
      assert.strictEqual(EdiUtils.getEdiParser(documents[0]).parser, parsers[0]);

      EdiUtils.getEdiParser(documents[EdiUtils.maxCacheEntries]);

      assert.strictEqual(EdiUtils.getEdiParser(documents[0]).parser, parsers[0]);
      assert.notStrictEqual(EdiUtils.getEdiParser(documents[1]).parser, parsers[1]);
    });

    test("cache hit should not invoke document.getText", async () => {
      const document = createMockDocumentWithUri("ISA*00*...~ST*850*0001~SE*2*0001~", "plaintext", "no-get-text.x12");
      vscode.languages.setTextDocumentLanguage = async () => document;

      const first = EdiUtils.getEdiParser(document);
      await EdiUtils.getParsedEdiDocument(document);

      let getTextCallCount = 0;
      const originalGetText = document.getText.bind(document);
      document.getText = () => {
        getTextCallCount += 1;
        return originalGetText();
      };

      const second = EdiUtils.getEdiParser(document);
      await EdiUtils.getParsedEdiDocument(document);

      assert.strictEqual(second.parser, first.parser);
      assert.strictEqual(getTextCallCount, 0);
    });

    test("getEdiParser should invalidate cache when the same document version changes", () => {
      const document = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");

      const beforeChange = EdiUtils.getEdiParser(document);
      (document as { version: number }).version += 1;
      const afterChange = EdiUtils.getEdiParser(document);

      assert.notStrictEqual(beforeChange.parser, afterChange.parser);
    });

    test("getEdiParser should invalidate cache when customSchemas content changes without a configuration event", async () => {
      const document = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");
      let customSchemas: Record<string, any> = {};
      vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
        customSchemas,
      });

      const beforeChange = EdiUtils.getEdiParser(document);
      const beforeParsed = await EdiUtils.getParsedEdiDocument(document);
      customSchemas = {
        x12: {
          "00401": {
            qualifiers: {
              "Date/Time Qualifier": {
                ZZ: "Custom date qualifier",
              },
            },
          },
        },
      };
      const afterChange = EdiUtils.getEdiParser(document);
      const afterParsed = await EdiUtils.getParsedEdiDocument(document);

      assert.notStrictEqual(beforeChange.parser, afterChange.parser);
      assert.notStrictEqual(beforeParsed, afterParsed);
    });

    test("getEdiParser should keep cache when customSchemas is a new object with unchanged content", () => {
      const document = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");
      const createCustomSchemas = () => ({
        x12: {
          "00401": {
            qualifiers: {
              "Date/Time Qualifier": {
                ZZ: "Custom date qualifier",
              },
            },
          },
        },
      });
      vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
        customSchemas: createCustomSchemas(),
      });

      const first = EdiUtils.getEdiParser(document);
      const second = EdiUtils.getEdiParser(document);

      assert.strictEqual(first.parser, second.parser);
    });

    test("cache hit should not re-stringify unchanged customSchemas", () => {
      const document = EdiMockFactory.createMockDocument("ST*850*0001~SE*2*0001~", "x12");
      const customSchemas = {
        x12: {
          "00401": {
            qualifiers: {
              "Date/Time Qualifier": {
                ZZ: "Custom date qualifier",
              },
            },
          },
        },
      };
      vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
        customSchemas,
      });

      const first = EdiUtils.getEdiParser(document);
      const originalStringify = JSON.stringify;
      let stringifyCallCount = 0;
      JSON.stringify = ((...args: any[]) => {
        stringifyCallCount += 1;
        return (originalStringify as (...stringifyArgs: any[]) => string)(...args);
      }) as typeof JSON.stringify;

      try {
        const second = EdiUtils.getEdiParser(document);

        assert.strictEqual(second.parser, first.parser);
        assert.strictEqual(stringifyCallCount, 0);
      } finally {
        JSON.stringify = originalStringify;
      }
    });

    test("deleteCache and clearCache(uri) should evict only the target document", async () => {
      const documentA = createMockDocumentWithUri("ST*850*0001~SE*2*0001~", "x12", "evict-a.x12");
      const documentB = createMockDocumentWithUri("ST*850*0002~SE*2*0002~", "x12", "evict-b.x12");

      const firstA = EdiUtils.getEdiParser(documentA);
      const firstB = EdiUtils.getEdiParser(documentB);
      const parsedB = await EdiUtils.getParsedEdiDocument(documentB);

      assert.strictEqual(EdiUtils.deleteCache(documentB.uri), true);
      assert.strictEqual(EdiUtils.getEdiParser(documentA).parser, firstA.parser);
      assert.notStrictEqual(EdiUtils.getEdiParser(documentB).parser, firstB.parser);
      assert.notStrictEqual(await EdiUtils.getParsedEdiDocument(documentB), parsedB);

      const secondA = EdiUtils.getEdiParser(documentA);
      EdiUtils.clearCache(documentA.uri);
      assert.notStrictEqual(EdiUtils.getEdiParser(documentA).parser, secondA.parser);
    });

    test("getParsedEdiDocument should deduplicate concurrent parsing per document", async () => {
      const documentA = createMockDocumentWithUri("ST*850*0001~SE*2*0001~", "x12", "concurrent-a.x12");
      const documentB = createMockDocumentWithUri("ST*850*0002~SE*2*0002~", "x12", "concurrent-b.x12");

      const [firstA, secondA] = await Promise.all([
        EdiUtils.getParsedEdiDocument(documentA),
        EdiUtils.getParsedEdiDocument(documentA),
      ]);
      const [parsedA, parsedB] = await Promise.all([
        EdiUtils.getParsedEdiDocument(documentA),
        EdiUtils.getParsedEdiDocument(documentB),
      ]);

      assert.strictEqual(firstA, secondA);
      assert.ok(parsedA);
      assert.ok(parsedB);
      assert.notStrictEqual(parsedA, parsedB);
    });
  });

  suite("Range and Position Helpers", () => {
    test("getSegmentIdRange should return exact segment id span", async () => {
      const content = "ST*850*0001~";
      const parser = new X12Parser(content);
      const ediDocument = await parser.parse();
      const segment = ediDocument.getSegments()[0] as EdiSegment;
      const document = EdiMockFactory.createMockDocument(content, "x12");

      const range = EdiUtils.getSegmentIdRange(document, segment);
      const selected = content.substring(document.offsetAt(range.start), document.offsetAt(range.end));

      assert.strictEqual(selected, "ST");
    });

    test("getElementRange and getElementWithoutSeparatorRange should locate element text", async () => {
      const content = "ST*850*0001~";
      const parser = new X12Parser(content);
      const ediDocument = await parser.parse();
      const segment = ediDocument.getSegments()[0] as EdiSegment;
      const element = segment.elements[0] as EdiElement;
      const document = EdiMockFactory.createMockDocument(content, "x12");

      const range = EdiUtils.getElementRange(document, segment, element);
      const withoutSeparatorRange = EdiUtils.getElementWithoutSeparatorRange(document, segment, element);

      const withSeparatorText = content.substring(document.offsetAt(range.start), document.offsetAt(range.end));
      const withoutSeparatorText = content.substring(document.offsetAt(withoutSeparatorRange.start), document.offsetAt(withoutSeparatorRange.end));

      assert.strictEqual(withSeparatorText, "*850");
      assert.strictEqual(withoutSeparatorText, "850");
    });

    test("getSegmentOrElementByPosition should find active segment and element", async () => {
      const content = "ST*850*0001~SE*2*0001~";
      const parser = new X12Parser(content);
      const ediDocument = await parser.parse();
      const segments = ediDocument.getSegments();
      const first = segments[0] as EdiSegment;
      const firstElement = first.elements[0] as EdiElement;
      const position = first.startIndex + firstElement.startIndex + 2;

      const active = EdiUtils.getSegmentOrElementByPosition(position, segments);

      assert.strictEqual(active.segment?.id, "ST");
      assert.strictEqual(active.element?.value, "850");
    });

    test("Should compute hierarchy, delimiter and comment ranges", () => {
      const fixture = createHierarchyFixture();

      const interchangeRange = EdiUtils.getInterchangeRange(fixture.document, fixture.interchange);
      const functionalGroupRange = EdiUtils.getFunctionalGroupRange(fixture.document, fixture.functionalGroup);
      const transactionSetRange = EdiUtils.getTransactionSetRange(fixture.document, fixture.transactionSet);
      const segmentRange = EdiUtils.getSegmentRange(fixture.document, fixture.refSegment);
      const segmentRangeWithDelimiter = EdiUtils.getSegmentRange(fixture.document, fixture.refSegment, true);
      const delimiterRange = EdiUtils.getSegmentDelimiterRange(fixture.document, fixture.refSegment);
      const commentRange = EdiUtils.getCommentRange(fixture.document, fixture.comment);

      assert.strictEqual(interchangeRange.start.line, 0);
      assert.strictEqual(interchangeRange.end.line, 6);
      assert.strictEqual(functionalGroupRange.start.line, 1);
      assert.strictEqual(functionalGroupRange.end.line, 5);
      assert.strictEqual(transactionSetRange.start.line, 2);
      assert.strictEqual(transactionSetRange.end.line, 4);

      assert.strictEqual(fixture.content.substring(fixture.document.offsetAt(segmentRange.start), fixture.document.offsetAt(segmentRange.end)), "REF*ZZ:AA");
      assert.strictEqual(fixture.content.substring(fixture.document.offsetAt(segmentRangeWithDelimiter.start), fixture.document.offsetAt(segmentRangeWithDelimiter.end)), "REF*ZZ:AA~");
      assert.strictEqual(fixture.content.substring(fixture.document.offsetAt(delimiterRange!.start), fixture.document.offsetAt(delimiterRange!.end)), "~");
      assert.strictEqual(fixture.content.substring(fixture.document.offsetAt(commentRange.start), fixture.document.offsetAt(commentRange.end)), "// memo");

      const newlineDocument = EdiMockFactory.createMockDocument("NTE*NOTE\n", "x12");
      const newlineSegment = createSegmentFromContent("NTE*NOTE\n", "NTE", "NTE*NOTE\n", "\n");
      assert.strictEqual(EdiUtils.getSegmentDelimiterRange(newlineDocument, newlineSegment), null);
    });

    test("Should resolve element separator positions and nested composite elements", () => {
      const fixture = createHierarchyFixture();

      const separatorRange = EdiUtils.getElementSeparatorRange(fixture.document, fixture.refSegment, fixture.compositeElement);
      const componentPosition = fixture.refSegment.startIndex + fixture.componentElement.startIndex + 2;
      const active = EdiUtils.getSegmentOrElementByPosition(componentPosition, [fixture.loopSegment]);
      const missing = EdiUtils.getSegmentOrElementByPosition(fixture.content.length + 5, [fixture.loopSegment]);

      assert.strictEqual(fixture.content.substring(fixture.document.offsetAt(separatorRange.start), fixture.document.offsetAt(separatorRange.end)), "*");
      assert.strictEqual(active.segment?.id, "REF");
      assert.strictEqual(active.element?.designatorIndex, "01-1");
      assert.deepStrictEqual(missing, {});
    });

    test("isOnlySegmentInLine should handle standalone, commented and invalid line layouts", () => {
      const standaloneContent = "REF*ZZ~";
      const standaloneDocument = EdiMockFactory.createMockDocument(standaloneContent, "x12");
      const standaloneSegment = createSegmentFromContent(standaloneContent, "REF", "REF*ZZ~", "~");

      const commentedContent = "REF*ZZ~ // note";
      const commentedDocument = EdiMockFactory.createMockDocument(commentedContent, "x12");
      const commentedSegment = createSegmentFromContent(commentedContent, "REF", "REF*ZZ~", "~");

      const trailingContent = "REF*ZZ~ EXTRA";
      const trailingDocument = EdiMockFactory.createMockDocument(trailingContent, "x12");
      const trailingSegment = createSegmentFromContent(trailingContent, "REF", "REF*ZZ~", "~");

      const multilineContent = "REF*ZZ\nAA~";
      const multilineDocument = EdiMockFactory.createMockDocument(multilineContent, "x12");
      const multilineSegment = createSegmentFromContent(multilineContent, "REF", "REF*ZZ\nAA~", "~");

      assert.strictEqual(EdiUtils.isOnlySegmentInLine(standaloneDocument, standaloneSegment), true);
      assert.strictEqual(EdiUtils.isOnlySegmentInLine(commentedDocument, commentedSegment), true);
      assert.strictEqual(EdiUtils.isOnlySegmentInLine(trailingDocument, trailingSegment), false);
      assert.strictEqual(EdiUtils.isOnlySegmentInLine(multilineDocument, multilineSegment), false);
      assert.strictEqual(EdiUtils.isOnlySegmentInLine(standaloneDocument, undefined as any), false);
    });
  });
});

function createHierarchyFixture() {
  const content = [
    "ISA*00~",
    "GS*PO~",
    "ST*850*0001~",
    "REF*ZZ:AA~",
    "SE*2*0001~",
    "GE*1*1~",
    "IEA*1*0001~",
    "// memo",
  ].join("\n");
  const document = EdiMockFactory.createMockDocument(content, EdiType.X12);

  const separators = new EdiDocumentSeparators();
  separators.segmentSeparator = "~";
  separators.dataElementSeparator = "*";
  separators.componentElementSeparator = ":";

  const ediDocument = new EdiDocument(separators, EdiType.X12, {
    interchangeStartSegmentName: "ISA",
    interchangeEndSegmentName: "IEA",
    functionalGroupStartSegmentName: "GS",
    functionalGroupEndSegmentName: "GE",
    transactionSetStartSegmentName: "ST",
    transactionSetEndSegmentName: "SE",
  });
  const interchange = new EdiInterchange({ id: "0001" }, ediDocument);
  const functionalGroup = new EdiFunctionalGroup({ id: "1" }, interchange);
  const transactionSet = new EdiTransactionSet({ id: "0001", release: "00401", version: "850" }, functionalGroup);

  const isa = createSegmentFromContent(content, "ISA", "ISA*00~", "~");
  const gs = createSegmentFromContent(content, "GS", "GS*PO~", "~");
  const st = createSegmentFromContent(content, "ST", "ST*850*0001~", "~");
  const refSegment = createSegmentFromContent(content, "REF", "REF*ZZ:AA~", "~");
  const se = createSegmentFromContent(content, "SE", "SE*2*0001~", "~");
  const ge = createSegmentFromContent(content, "GE", "GE*1*1~", "~");
  const iea = createSegmentFromContent(content, "IEA", "IEA*1*0001~", "~");

  const compositeElement = new EdiElement(refSegment, ElementType.dataElement, 3, 8, "*", "REF", refSegment.startIndex, "01");
  compositeElement.value = "ZZ:AA";
  compositeElement.ediReleaseSchemaElement = {
    isComposite: () => true,
  } as any;

  const componentElement = new EdiElement(refSegment, ElementType.componentElement, 6, 8, ":", "REF", refSegment.startIndex, "01-1");
  componentElement.value = "AA";
  compositeElement.components = [componentElement];
  refSegment.elements = [compositeElement];

  const loopSegment = new EdiSegment("REF_LOOP", refSegment.startIndex, refSegment.endIndex, refSegment.length, "~");
  loopSegment.Loop = [refSegment];

  interchange.startSegment = isa;
  interchange.endSegment = iea;
  interchange.functionalGroups.push(functionalGroup);

  functionalGroup.startSegment = gs;
  functionalGroup.endSegment = ge;
  functionalGroup.transactionSets.push(transactionSet);

  transactionSet.startSegment = st;
  transactionSet.segments.push(loopSegment);
  transactionSet.endSegment = se;

  ediDocument.interchanges.push(interchange);

  const commentStart = content.indexOf("// memo");
  const comment = new EdiComment(commentStart, commentStart + "// memo".length - 1, "// memo");

  return {
    content,
    document,
    ediDocument,
    interchange,
    functionalGroup,
    transactionSet,
    refSegment,
    compositeElement,
    componentElement,
    loopSegment,
    comment,
  };
}

function createMockDocumentWithUri(content: string, languageId: string, fileName: string): vscode.TextDocument {
  const document = EdiMockFactory.createMockDocument(content, languageId);
  (document as { uri: vscode.Uri }).uri = vscode.Uri.file(fileName);
  return document;
}

function createSegmentFromContent(content: string, id: string, segmentText: string, endingDelimiter: string): EdiSegment {
  const startIndex = content.indexOf(segmentText);
  const endIndex = startIndex + segmentText.length - 1;
  const segment = new EdiSegment(id, startIndex, endIndex, segmentText.length, endingDelimiter);
  segment.segmentStr = segmentText;
  return segment;
}
