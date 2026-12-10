import * as assert from "assert";

import {
  cloneJson,
  createEdifactDelforDocument,
  createEdifactInvoicDocument,
  createEdifactOrdersDocument,
  readFixture,
  stripTrailingLineBreaks,
} from "./helpers/fixtures";
import { edifactParserModule, root } from "./helpers/runtime";

const { DiagnosticErrors, loadBuiltInSchemaBundle } = root as typeof import("../dist");
const { EdifactParser } = edifactParserModule as typeof import("../dist/parser/edifactParser");

suite("edi-parser edifact parser", () => {
  test("ORDERS should parse base metadata, message info and UNH composite elements", async () => {
    const document = await parseEdifact(readFixture("sample-orders.edifact"));
    const transactionSet = document!.interchanges[0].functionalGroups[0].transactionSets[0];
    const unhSegment = transactionSet.startSegment!;

    assert.strictEqual(document!.separatorsSegment!.id, "UNA");
    assert.strictEqual(transactionSet.meta.release, "D96A");
    assert.strictEqual(transactionSet.meta.version, "ORDERS");
    assert.strictEqual(transactionSet.meta.messageInfo?.version, "ORDERS");
    assert.strictEqual(unhSegment.id, "UNH");
    assert.strictEqual(unhSegment.elements[1].components!.length, 5);
    assert.strictEqual(unhSegment.elements[1].components![0].value, "ORDERS");
    assert.strictEqual(unhSegment.elements[1].components![2].value, "96A");
  });

  test("DESADV should fit nested CPS structures and preserve parent relationships", async () => {
    const document = await parseEdifact(readFixture("DESADV.edifact"));
    const transactionSet = document!.interchanges[0].functionalGroups[0].transactionSets[0];
    const cpsLoop = transactionSet.segments.filter((segment) => segment.id === "CPSLoop1")
      .find((segment) => segment.Loop!.some((child) => child.id === "LINLoop1"))!;
    const pacLoop = cpsLoop.Loop!.find((segment) => segment.id === "PACLoop1")!;
    const pciLoop = pacLoop.Loop!.find((segment) => segment.id === "PCILoop1")!;
    const ginLoop = pciLoop.Loop!.find((segment) => segment.id === "GINLoop1")!;
    const linLoop = cpsLoop.Loop!.find((segment) => segment.id === "LINLoop1")!;
    const rffLoop = linLoop.Loop!.find((segment) => segment.id === "RFFLoop3")!;
    const locLoop = linLoop.Loop!.find((segment) => segment.id === "LOCLoop2")!;
    const flattenedIds = transactionSet.getSegments(true).map((segment) => segment.id);

    assert.deepStrictEqual(cpsLoop.Loop!.map((segment) => segment.id), ["CPS", "PACLoop1", "LINLoop1"]);
    assert.deepStrictEqual(pacLoop.Loop!.slice(0, 3).map((segment) => segment.id), ["PAC", "QTY", "PCILoop1"]);
    assert.ok(pciLoop.Loop!.map((segment) => segment.id).includes("GINLoop1"));
    assert.deepStrictEqual(ginLoop.Loop!.map((segment) => segment.id), ["GIN"]);
    assert.deepStrictEqual(linLoop.Loop!.map((segment) => segment.id), ["LIN", "PIA", "QTY", "ALI", "FTX", "RFFLoop3", "LOCLoop2"]);
    assert.deepStrictEqual(rffLoop.Loop!.map((segment) => segment.id), ["RFF"]);
    assert.deepStrictEqual(locLoop.Loop!.map((segment) => segment.id), ["LOC"]);
    assert.strictEqual(linLoop.Loop![0].parentSegment, linLoop);
    assert.ok(flattenedIds.includes("CPS"));
    assert.ok(flattenedIds.includes("LIN"));
    assert.ok(!transactionSet.segments.some((segment) => segment.id === "LIN"));
  });

  test("should parse multiple interchanges and message types from fixture", async () => {
    const document = await parseEdifact(readFixture("EDIFACT-interchanges.edifact"));

    assert.strictEqual(document!.interchanges.length, 2);
    assert.deepStrictEqual(
      document!.interchanges.map((interchange) =>
        interchange.functionalGroups.flatMap((functionalGroup) =>
          functionalGroup.transactionSets.map((transactionSet) => transactionSet.meta.version),
        ),
      ),
      [["ORDERS", "DESADV"], ["ORDERS"]],
    );
    assert.deepStrictEqual(
      document!.interchanges.map((interchange) =>
        interchange.functionalGroups.flatMap((functionalGroup) =>
          functionalGroup.transactionSets.map((transactionSet) => transactionSet.meta.id),
        ),
      ),
      [["001", "002"], ["003"]],
    );
  });

  test("should parse grouped and repeated EDIFACT messages across multiple interchanges", async () => {
    const document = await parseEdifact(readFixture("multiple_transactions.edifact"));

    assert.strictEqual(document!.interchanges.length, 2);
    assert.deepStrictEqual(
      document!.interchanges.map((interchange) => interchange.functionalGroups.length),
      [1, 3],
    );
    assert.deepStrictEqual(
      document!.interchanges.map((interchange) =>
        interchange.functionalGroups.map((functionalGroup) => functionalGroup.transactionSets.map((transactionSet) => transactionSet.meta.id)),
      ),
      [
        [["2261", "2262", "2263"]],
        [["2264"], ["2265"], ["2266", "2267", "2268"]],
      ],
    );
  });

  test("INVOIC should switch message type and message info", async () => {
    const document = await parseEdifact(createEdifactInvoicDocument());
    const transactionSet = document!.interchanges[0].functionalGroups[0].transactionSets[0];

    assert.strictEqual(transactionSet.meta.release, "D96A");
    assert.strictEqual(transactionSet.meta.version, "INVOIC");
    assert.strictEqual(transactionSet.meta.messageInfo?.version, "INVOIC");
  });

  test("DELFOR should support service qualifier overrides on EDIFACT service scope", async () => {
    const parser = new EdifactParser(createEdifactDelforDocument(), {
      customSchemas: {
        edifact: {
          _service: {
            qualifiers: {
              "Identification code qualifier": {
                ZZ: "Mutually agreed qualifier",
              },
            },
          },
        },
      },
    })!;
    const document = await parser.parse();
    const qualifierErrors = document.getErrors()
      .filter((error) => error.code === DiagnosticErrors.QUALIFIER_INVALID_CODE);

    assert.deepStrictEqual(qualifierErrors, []);
  });

  test("should parse ORDERS both with and without UNA without changing core metadata", async () => {
    const withUnaDocument = await parseEdifact(createEdifactOrdersDocument("\n", true));
    const withoutUnaDocument = await parseEdifact(createEdifactOrdersDocument("\n", false));
    const withUnaTransactionSet = withUnaDocument!.interchanges[0].functionalGroups[0].transactionSets[0];
    const withoutUnaTransactionSet = withoutUnaDocument!.interchanges[0].functionalGroups[0].transactionSets[0];

    assert.strictEqual(withUnaDocument!.separatorsSegment!.id, "UNA");
    assert.strictEqual(withoutUnaDocument!.separatorsSegment, undefined);
    assert.strictEqual(withUnaTransactionSet.meta.version, "ORDERS");
    assert.strictEqual(withoutUnaTransactionSet.meta.version, "ORDERS");
    assert.strictEqual(withUnaTransactionSet.meta.release, "D96A");
    assert.strictEqual(withoutUnaTransactionSet.meta.release, "D96A");
  });

  test("should parse UNA with LF, UNA with CRLF, and no-UNA documents without trailing newline", async () => {
    const lfDocument = await parseEdifact(createEdifactOrdersDocument("\n", true));
    const crlfDocument = await parseEdifact(createEdifactOrdersDocument("\r\n", true));
    const noUnaNoTrailingNewline = await parseEdifact(stripTrailingLineBreaks(createEdifactOrdersDocument("\n", false)));

    assert.strictEqual(lfDocument!.interchanges.length, 1);
    assert.strictEqual(crlfDocument!.interchanges.length, 1);
    assert.strictEqual(noUnaNoTrailingNewline!.interchanges.length, 1);
    assert.strictEqual(noUnaNoTrailingNewline!.separatorsSegment, undefined);
    assert.strictEqual(noUnaNoTrailingNewline!.getSegments(true).slice(-1)[0].id, "UNZ");
  });

  test("should parse composite elements directly from UNH segment", async () => {
    const parser = new EdifactParser("UNH+1+ORDERS:D:96A:UN:EAN008'");
    const document = await parser.parse();
    const segment = document.getSegments(true)[0];

    assert.strictEqual(segment.id, "UNH");
    assert.strictEqual(segment.elements[1].components!.length, 5);
    assert.strictEqual(segment.elements[1].components![0].value, "ORDERS");
    assert.strictEqual(segment.elements[1].components![4].value, "EAN008");
  });

  test("should not throw on incomplete or non-composite UNH segments", async () => {
    const cases = [
      { unh: "UNH+003+ORDERS'", expectedId: "003" },
      { unh: "UNH+003'", expectedId: "003" },
      { unh: "UNH'", expectedId: undefined },
    ] as const;

    for (const { unh, expectedId } of cases) {
      const document = await parseEdifact(
        createGroupedEdifactDocument().replace("UNH+001+ORDERS:D:96A:UN'", unh),
      );
      const transactionSet = document!.interchanges[0].functionalGroups[0].transactionSets[0];
      const segments = document!.getSegments(true);
      const unhSegment = segments.find((segment) => segment.id === "UNH")!;
      const bgmSegment = segments.find((segment) => segment.id === "BGM")!;

      assert.deepStrictEqual(segments.map((segment) => segment.id), ["UNA", "UNB", "UNG", "UNH", "BGM", "UNT", "UNE", "UNZ"]);
      assert.strictEqual(transactionSet.meta.id, expectedId);
      assert.strictEqual(transactionSet.meta.version, undefined);
      assert.strictEqual(transactionSet.meta.release, undefined);
      assert.strictEqual(unhSegment.segmentStr, unh);
      assert.strictEqual(bgmSegment.elements[1].value, "PO1");
    }
  });

  test("should preserve EDIFACT comments and formatting when parsed directly", async () => {
    const text = [
      "// lead",
      "UNA:+.?*'",
      "UNB+UNOA:2+SENDER:14+RECEIVER:14+140407:0910+0001'",
      "// before message",
      "UNH+001+ORDERS:D:96A:UN'",
      "BGM+220+PO1+9'",
      "UNT+3+001'",
      "// tail",
      "UNZ+1+0001'",
    ].join("\n");
    const document = await new EdifactParser(text).parse();
    const interchange = document.interchanges[0];
    const transactionSet = interchange.functionalGroups[0].transactionSets[0];

    assert.deepStrictEqual(document.separatorsSegment!.comments.map((comment) => comment.content), ["// lead"]);
    assert.deepStrictEqual(transactionSet.startSegment!.comments.map((comment) => comment.content), ["// before message"]);
    assert.deepStrictEqual(interchange.endSegment!.comments.map((comment) => comment.content), ["// tail"]);
    assert.strictEqual(document.toString(), text);
  });

  test("should keep parsing when EDIFACT release schema is partially missing", async () => {
    const partialBundle = cloneJson(loadBuiltInSchemaBundle({
      ediType: "edifact",
      release: "D96A",
      version: "ORDERS",
    })! as any);
    delete partialBundle.releaseSchema.Segments.BGM;

    const document = await parseEdifact(createEdifactOrdersDocument(), {
      schemaResolver: () => partialBundle,
    });
    const unhSegment = document!.getSegments(true).find((segment) => segment.id === "UNH")!;
    const bgmSegment = document!.getSegments(true).find((segment) => segment.id === "BGM")!;

    assert.ok(unhSegment.ediReleaseSchemaSegment);
    assert.strictEqual(bgmSegment.isInvalidSegment, true);
    assert.strictEqual(bgmSegment.ediReleaseSchemaSegment, undefined);
  });

  test("should keep a single release character escaped separator inside the same element", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO?+WORLD+NEXT'");
    const segment = document.getSegments(true)[0];

    assert.strictEqual(segment.id, "FTX");
    assert.strictEqual(segment.elements.length, 5);
    assert.strictEqual(segment.elements[3].value, "HELLO?+WORLD");
    assert.strictEqual(segment.elements[4].value, "NEXT");
  });

  test("should treat plus after an escaped release character as a data element separator", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO??+NEXT'");
    const segment = document.getSegments(true)[0];

    assert.strictEqual(segment.elements.length, 5);
    assert.strictEqual(segment.elements[3].value, "HELLO??");
    assert.strictEqual(segment.elements[4].value, "NEXT");
  });

  test("should keep plus after a literal release character and an escaped separator in the same element", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO???+WORLD'");
    const segment = document.getSegments(true)[0];

    assert.strictEqual(segment.elements.length, 4);
    assert.strictEqual(segment.elements[3].value, "HELLO???+WORLD");
  });

  test("should treat colon after an escaped release character as a component separator", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO??:COMP'");
    const segment = document.getSegments(true)[0];

    assert.strictEqual(segment.elements.length, 4);
    assert.strictEqual(segment.elements[3].value, "HELLO??:COMP");
    assert.deepStrictEqual(
      segment.elements[3].components!.map((component) => component.value),
      ["HELLO??", "COMP"],
    );
  });

  test("should treat segment terminator after an escaped release character as the ending delimiter", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO??'DTM+137:20240101:102'");
    const segments = document.getSegments(true);

    assert.deepStrictEqual(segments.map((segment) => segment.id), ["FTX", "DTM"]);
    assert.strictEqual(segments[0].endingDelimiter, "'");
    assert.strictEqual(segments[0].segmentStr, "FTX+AAA+++HELLO??'");
    assert.strictEqual(segments[0].elements[3].value, "HELLO??");
    assert.strictEqual(segments[1].elements[0].value, "137:20240101:102");
  });

  test("should keep an escaped segment terminator inside the same segment", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO?'WORLD+NEXT'");
    const segments = document.getSegments(true);

    assert.strictEqual(segments.length, 1);
    assert.strictEqual(segments[0].elements.length, 5);
    assert.strictEqual(segments[0].elements[3].value, "HELLO?'WORLD");
    assert.strictEqual(segments[0].elements[4].value, "NEXT");
  });

  test("should keep trailing segments ending in odd release characters at EOF without a terminator", async () => {
    for (const [text, expectedValue] of [
      ["FTX+AAA+HELLO?", "HELLO?"],
      ["FTX+AAA+HELLO???", "HELLO???"],
    ] as const) {
      const document = await parseEdifact(text);
      const segments = document.getSegments(true);

      assert.strictEqual(segments.length, 1);
      assert.strictEqual(segments[0].id, "FTX");
      assert.strictEqual(segments[0].endingDelimiter, "");
      assert.strictEqual(segments[0].elements[1].value, expectedValue);
      assert.strictEqual(document.toString(), text);
    }
  });

  test("should keep colon after three release characters inside the same component", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO???:COMP'");
    const segment = document.getSegments(true)[0];

    assert.strictEqual(segment.elements.length, 4);
    assert.strictEqual(segment.elements[3].value, "HELLO???:COMP");
    assert.strictEqual(segment.elements[3].components, undefined);
  });

  test("should not end a segment at a terminator after three release characters", async () => {
    const document = await parseEdifact("FTX+AAA+++HELLO???'DTM+1'");
    const segments = document.getSegments(true);

    assert.deepStrictEqual(segments.map((segment) => segment.id), ["FTX"]);
    assert.strictEqual(segments[0].endingDelimiter, "'");
    assert.strictEqual(segments[0].elements.length, 5);
    assert.strictEqual(segments[0].elements[3].value, "HELLO???'DTM");
    assert.strictEqual(segments[0].elements[4].value, "1");
  });

  test("should handle release characters immediately after a data element separator", async () => {
    const escapedDocument = await parseEdifact("FTX+??+NEXT'");
    const escapedSegment = escapedDocument.getSegments(true)[0];

    assert.strictEqual(escapedSegment.elements.length, 2);
    assert.strictEqual(escapedSegment.elements[0].value, "??");
    assert.strictEqual(escapedSegment.elements[1].value, "NEXT");

    const escapedPlusDocument = await parseEdifact("FTX+?+NEXT'");
    const escapedPlusSegment = escapedPlusDocument.getSegments(true)[0];

    assert.strictEqual(escapedPlusSegment.elements.length, 1);
    assert.strictEqual(escapedPlusSegment.elements[0].value, "?+NEXT");
  });

  test("should not throw on orphan UNT at document start", async () => {
    const document = await parseEdifact("UNT+2+1'");
    const transactionSet = document!.interchanges[0].functionalGroups[0].transactionSets[0];

    assert.deepStrictEqual(document!.getSegments(true).map((segment) => segment.id), ["UNT"]);
    assert.strictEqual(document!.interchanges[0].startSegment, undefined);
    assert.strictEqual(document!.interchanges[0].functionalGroups[0].startSegment, undefined);
    assert.strictEqual(transactionSet.startSegment, undefined);
    assert.strictEqual(transactionSet.endSegment!.id, "UNT");
    assert.ok(Array.isArray(document!.getErrors()));
    assert.ok(document!.toString().includes("UNT+2+1'"));
  });

  test("should not throw on orphan UNE at document start", async () => {
    const document = await parseEdifact("UNE+1+1'");
    const functionalGroup = document!.interchanges[0].functionalGroups[0];

    assert.deepStrictEqual(document!.getSegments(true).map((segment) => segment.id), ["UNE"]);
    assert.strictEqual(document!.interchanges[0].startSegment, undefined);
    assert.strictEqual(functionalGroup.startSegment, undefined);
    assert.strictEqual(functionalGroup.transactionSets.length, 0);
    assert.strictEqual(functionalGroup.endSegment!.id, "UNE");
    assert.ok(Array.isArray(document!.getErrors()));
    assert.ok(document!.toString().includes("UNE+1+1'"));
  });

  test("should not throw on orphan UNZ at document start", async () => {
    const document = await parseEdifact("UNZ+1+1'");
    const interchange = document!.interchanges[0];

    assert.deepStrictEqual(document!.getSegments(true).map((segment) => segment.id), ["UNZ"]);
    assert.strictEqual(document!.interchanges.length, 1);
    assert.strictEqual(interchange.startSegment, undefined);
    assert.strictEqual(interchange.functionalGroups.length, 0);
    assert.strictEqual(interchange.endSegment!.id, "UNZ");
    assert.ok(Array.isArray(document!.getErrors()));
    assert.ok(document!.toString().includes("UNZ+1+1'"));
  });

  test("should preserve duplicate UNT without overwriting the original transaction set trailer", async () => {
    const document = await parseEdifact(
      createGroupedEdifactDocument().replace("UNT+3+001'", "UNT+3+001'\nUNT+9+999'"),
    );
    const functionalGroup = document!.interchanges[0].functionalGroups[0];
    const untSegments = document!.getSegments(true).filter((segment) => segment.id === "UNT");

    assert.deepStrictEqual(
      document!.getSegments(true).map((segment) => segment.id),
      ["UNA", "UNB", "UNG", "UNH", "BGM", "UNT", "UNT", "UNE", "UNZ"],
    );
    assert.deepStrictEqual(untSegments.map((segment) => segment.elements[0].value), ["3", "9"]);
    assert.deepStrictEqual(untSegments.map((segment) => segment.elements[1].value), ["001", "999"]);
    assert.strictEqual(functionalGroup.transactionSets.length, 2);
    assert.strictEqual(functionalGroup.transactionSets[0].endSegment, untSegments[0]);
    assert.strictEqual(functionalGroup.transactionSets[0].endSegment!.elements[1].value, "001");
    assert.strictEqual(functionalGroup.transactionSets[1].startSegment, undefined);
    assert.strictEqual(functionalGroup.transactionSets[1].endSegment, untSegments[1]);
    assert.ok(Array.isArray(document!.getErrors()));
    assert.ok(document!.toString().includes("UNT+3+001'"));
    assert.ok(document!.toString().includes("UNT+9+999'"));
  });

  test("should preserve duplicate UNE without overwriting the original functional group trailer", async () => {
    const document = await parseEdifact(
      createGroupedEdifactDocument().replace("UNE+1+1'", "UNE+1+1'\nUNE+9+999'"),
    );
    const interchange = document!.interchanges[0];
    const uneSegments = document!.getSegments(true).filter((segment) => segment.id === "UNE");

    assert.deepStrictEqual(
      document!.getSegments(true).map((segment) => segment.id),
      ["UNA", "UNB", "UNG", "UNH", "BGM", "UNT", "UNE", "UNE", "UNZ"],
    );
    assert.strictEqual(interchange.functionalGroups.length, 2);
    assert.strictEqual(interchange.functionalGroups[0].endSegment, uneSegments[0]);
    assert.strictEqual(interchange.functionalGroups[0].endSegment!.elements[1].value, "1");
    assert.strictEqual(interchange.functionalGroups[1].startSegment, undefined);
    assert.strictEqual(interchange.functionalGroups[1].isFake(), true);
    assert.strictEqual(interchange.functionalGroups[1].endSegment, uneSegments[1]);
    assert.deepStrictEqual(uneSegments.map((segment) => segment.elements[0].value), ["1", "9"]);
    assert.ok(Array.isArray(document!.getErrors()));
    assert.ok(document!.toString().includes("UNE+1+1'"));
    assert.ok(document!.toString().includes("UNE+9+999'"));
  });

  test("should preserve duplicate UNZ without overwriting the original interchange trailer", async () => {
    const document = await parseEdifact(`${createGroupedEdifactDocument()}\nUNZ+9+000002'`);
    const unzSegments = document!.getSegments(true).filter((segment) => segment.id === "UNZ");

    assert.deepStrictEqual(
      document!.getSegments(true).map((segment) => segment.id),
      ["UNA", "UNB", "UNG", "UNH", "BGM", "UNT", "UNE", "UNZ", "UNZ"],
    );
    assert.strictEqual(document!.interchanges.length, 2);
    assert.strictEqual(document!.interchanges[0].endSegment, unzSegments[0]);
    assert.strictEqual(document!.interchanges[0].endSegment!.elements[1].value, "0001");
    assert.strictEqual(document!.interchanges[1].startSegment, undefined);
    assert.strictEqual(document!.interchanges[1].endSegment, unzSegments[1]);
    assert.deepStrictEqual(unzSegments.map((segment) => segment.elements[1].value), ["0001", "000002"]);
    assert.ok(Array.isArray(document!.getErrors()));
    assert.ok(document!.toString().includes("UNZ+1+0001'"));
    assert.ok(document!.toString().includes("UNZ+9+000002'"));
  });

  test("should not throw on a segment with a component separator before any data element separator", async () => {
    const document = await parseEdifact("BGM+220+PO1'\nSEG:FOO'\nDTM+137:20240101:102'");
    const segments = document.getSegments(true);
    const segSegment = segments.find((segment) => segment.id === "SEG")!;

    assert.deepStrictEqual(segments.map((segment) => segment.id), ["BGM", "SEG", "DTM"]);
    assert.strictEqual(segSegment.segmentStr, "SEG:FOO'");
    assert.strictEqual(segSegment.elements.length, 0);
    assert.strictEqual(segments[0].elements[1].value, "PO1");
    assert.strictEqual(segments[2].elements[0].value, "137:20240101:102");
  });
});

async function parseEdifact(text: string, options: ConstructorParameters<typeof EdifactParser>[1] = {}) {
  return await new EdifactParser(text, options).parse();
}

function createGroupedEdifactDocument(): string {
  return [
    "UNA:+.?*'",
    "UNB+UNOA:2+SENDER:14+RECEIVER:14+140407:0910+0001'",
    "UNG+ORDERS+SENDER:14+RECEIVER:14+140407:0910+1'",
    "UNH+001+ORDERS:D:96A:UN'",
    "BGM+220+PO1+9'",
    "UNT+3+001'",
    "UNE+1+1'",
    "UNZ+1+0001'",
  ].join("\n");
}
