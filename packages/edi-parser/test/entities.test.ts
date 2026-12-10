import * as assert from "assert";

import { configurationsModule, parserEntities } from "./helpers/runtime";

const {
  DiagnosticErrors,
  EdiComment,
  EdiDocument,
  EdiDocumentBuilder,
  EdiDocumentSeparators,
  EdiElement,
  EdiFunctionalGroup,
  EdiInterchange,
  EdiSegment,
  EdiTransactionSet,
  EdiType,
  ElementType,
} = parserEntities as typeof import("../dist/parser/entities");
const { Conf_Utils } = configurationsModule as typeof import("../dist/interfaces/configurations");
type EdiDocumentType = import("../dist/parser/entities").EdiDocument;
type EdiInterchangeType = import("../dist/parser/entities").EdiInterchange;
type EdiFunctionalGroupType = import("../dist/parser/entities").EdiFunctionalGroup;
type EdiTransactionSetType = import("../dist/parser/entities").EdiTransactionSet;
type EdiSegmentType = import("../dist/parser/entities").EdiSegment;
type EdiElementType = import("../dist/parser/entities").EdiElement;

suite("edi-parser entities", () => {
  test("EdiComment and EdiSegment should expose formatting, nesting and element lookup helpers", () => {
    const comment = new EdiComment(0, 8, "// header");
    const loopSegment = new EdiSegment("LOOP", 0, 0, 0, "");
    const firstChild = new EdiSegment("N1", 0, 4, 5, "~");
    const secondChild = new EdiSegment("N2", 5, 9, 5, "~");
    firstChild.ediReleaseSchemaSegment = { desc: "Name One", purpose: "Primary" } as any;
    secondChild.ediReleaseSchemaSegment = { desc: "Name Two", purpose: "Secondary" } as any;
    firstChild.parentSegment = loopSegment;
    secondChild.parentSegment = loopSegment;
    loopSegment.Loop = [firstChild, secondChild];
    loopSegment.comments.push(comment);

    const regularSegment = new EdiSegment("REF", 0, 8, 9, "~");
    regularSegment.ediReleaseSchemaSegment = { desc: "Reference", purpose: "Lookup" } as any;
    const element = createElement(regularSegment, "01", "ZZ");
    const component = createComponent(regularSegment, "0101", "AA");
    element.components = [component];
    regularSegment.elements = [element];
    regularSegment.isInvalidSegment = true;
    regularSegment.segmentMaximumOccurrencesExceed = { expect: 1, actual: 2 };

    const errors = regularSegment.getErrors();

    assert.strictEqual(comment.getFormatString(), "// header");
    assert.strictEqual(comment.toString(), "// header");
    assert.strictEqual(loopSegment.getDesc(), "Name One");
    assert.strictEqual(loopSegment.getPurpose(), "Primary");
    assert.deepStrictEqual(loopSegment.getSegments(true), [firstChild, secondChild]);
    assert.strictEqual(firstChild.getLevel(), 0);
    assert.strictEqual(secondChild.getLevel(), 1);
    assert.ok(loopSegment.getFormatString().includes("// header"));
    assert.ok(loopSegment.getFormatString().includes("N1~"));

    assert.strictEqual(regularSegment.getDesc(), "Reference");
    assert.strictEqual(regularSegment.getPurpose(), "Lookup");
    assert.strictEqual(regularSegment.getElement(1), element);
    assert.strictEqual(regularSegment.getElement(1, 1), component);
    assert.strictEqual(regularSegment.getElement(2), null);
    assert.strictEqual(regularSegment.getElement(1, 2), null);
    assert.deepStrictEqual(errors.map(error => error.code), [
      DiagnosticErrors.INVALID_VALUE,
      DiagnosticErrors.SEGMENT_MAXIMUM_OCCURRENCES_EXCEED,
    ]);
    assert.strictEqual(regularSegment.isLoop(), false);
    assert.strictEqual(regularSegment.isHeaderSegment(), true);
    assert.strictEqual(regularSegment.toObject().desc, "Reference");
    assert.strictEqual(regularSegment.toString(), "REF*ZZ~");
  });

  test("EdiSegment should optionally indent segments inside loops when formatting", () => {
    const rootLoop = new EdiSegment("ROOTLoop", 0, 0, 0, "");
    const firstChild = createSegment("SAC", 0, "~");
    const secondChild = createSegment("CUR", 0, "~");
    const nestedLoop = new EdiSegment("N1Loop", 0, 0, 0, "");
    const nestedFirstChild = createSegment("N1", 0, "~");
    const nestedSecondChild = createSegment("N2", 0, "~");

    firstChild.parentSegment = rootLoop;
    secondChild.parentSegment = rootLoop;
    nestedLoop.parentSegment = rootLoop;
    nestedFirstChild.parentSegment = nestedLoop;
    nestedSecondChild.parentSegment = nestedLoop;
    nestedLoop.Loop = [nestedFirstChild, nestedSecondChild];
    rootLoop.Loop = [firstChild, secondChild, nestedLoop];

    assert.strictEqual(firstChild.getLevel(), 0);
    assert.strictEqual(secondChild.getLevel(), 1);
    assert.strictEqual(nestedFirstChild.getLevel(), 1);
    assert.strictEqual(nestedSecondChild.getLevel(), 2);
    assert.strictEqual(
      rootLoop.getFormatString(),
      [
        "SAC~",
        "CUR~",
        "N1~",
        "N2~",
      ].join("\n"),
    );
    assert.strictEqual(
      rootLoop.getFormatString({ indentSegmentsInLoop: true }),
      [
        "SAC~",
        "  CUR~",
        "  N1~",
        "    N2~",
      ].join("\n"),
    );
    assert.strictEqual(
      rootLoop.getFormatString({ indentSegmentsInLoop: false }),
      rootLoop.getFormatString(),
    );
  });

  test("EdiElement should validate values, delegate composite errors and render identifiers", () => {
    const segment = new EdiSegment("REF", 0, 8, 9, "~");
    const componentParent = createElement(segment, "01", "PARENT");
    const componentChild = createComponent(segment, "0101", "TOO-LONG");
    componentChild.ediReleaseSchemaElement = createSchemaElement({
      id: "C001",
      minLength: 1,
      maxLength: 3,
    });
    componentParent.components = [componentChild];

    const compositeErrors = componentParent.getErrors();

    const invalidQualifierElement = createElement(segment, "02", "Z");
    invalidQualifierElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E001",
      required: true,
      minLength: 2,
      maxLength: 4,
      qualifierRef: "Party qualifier",
      release: "00401",
      qualifierCodes: [],
    });

    const requiredElement = createElement(segment, "03");
    requiredElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E002",
      required: true,
      minLength: 1,
      maxLength: 3,
    });

    const vdaElement = createElement(segment, "04", "AB   ");
    vdaElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E003",
      minLength: 1,
      maxLength: 2,
    });
    const vdaDocument = new EdiDocument(new EdiDocumentSeparators(), EdiType.VDA, {});
    segment.documentParent = vdaDocument;

    const validCodeElement = createElement(segment, "05", "ZZ");
    validCodeElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E004",
      desc: "Code element",
      qualifierRef: "Party qualifier",
      qualifierCodes: [{ value: "ZZ", desc: "Buyer" }],
    });

    const invalidCodeElement = createElement(segment, "06", "XY");
    invalidCodeElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E005",
      desc: "Code element",
      qualifierRef: "Party qualifier",
      qualifierCodes: [{ value: "ZZ", desc: "Buyer" }],
    });

    const noSchemaElement = createElement(segment, "07", "ANY");

    const invalidErrors = invalidQualifierElement.getErrors();
    const requiredErrors = requiredElement.getErrors();
    const vdaErrors = vdaElement.getErrors();

    assert.deepStrictEqual(compositeErrors.map((error: any) => error.code), [DiagnosticErrors.VALUE_TOO_LONG]);
    assert.strictEqual(invalidQualifierElement.getDesignator(), "REF02");
    assert.strictEqual(invalidQualifierElement.getDesignatorWithId(), "REF02(E001)");
    assert.strictEqual(invalidQualifierElement.getIdOrDesignator(), "E001");
    assert.strictEqual(noSchemaElement.getDesignatorWithId(), "REF07");
    assert.strictEqual(noSchemaElement.getIdOrDesignator(), "REF07");
    assert.deepStrictEqual(invalidErrors.map((error: any) => error.code), [
      DiagnosticErrors.VALUE_TOO_SHORT,
      DiagnosticErrors.QUALIFIER_INVALID_CODE,
    ]);
    assert.strictEqual(requiredErrors[0].code, DiagnosticErrors.VALUE_REQUIRED);
    assert.deepStrictEqual(vdaErrors, []);
    assert.strictEqual(componentParent.isComposite(), true);
    assert.strictEqual(noSchemaElement.isComposite(), false);
    assert.strictEqual(validCodeElement.toObject().codeValue, "Buyer");
    assert.strictEqual(invalidCodeElement.toObject().codeValue, "Invalid code value");
    assert.strictEqual(noSchemaElement.getErrors().length, 0);
    assert.strictEqual(validCodeElement.toString(), "*ZZ");
  });

  test("EdiElement should resolve EDIFACT service qualifier overrides through release fallback", () => {
    const separators = new EdiDocumentSeparators();
    const document = new EdiDocument(separators, EdiType.EDIFACT, {
      interchangeStartSegmentName: "UNB",
      interchangeEndSegmentName: "UNZ",
      functionalGroupStartSegmentName: "UNG",
      functionalGroupEndSegmentName: "UNE",
      transactionSetStartSegmentName: "UNH",
      transactionSetEndSegmentName: "UNT",
    }, {
      customSchemas: {
        edifact: {
          D97A: {
            qualifiers: {
              "Identification code qualifier": {
                ZZ: "<Custom code>",
              },
            },
          },
        },
      },
    });
    const interchange = document.startInterchange({ id: "242" }, createSegment("UNB", 0, "'"));
    const functionalGroup = interchange.startFunctionalGroup({ id: "1" }, createSegment("UNG", 0, "'"));
    const transactionSet = functionalGroup.startTransactionSet({ id: "0001", release: "D97A", version: "DELFOR" }, createSegment("UNH", 0, "'"));
    const serviceSegment = interchange.startSegment!;
    const serviceElement = createElement(serviceSegment, "02", "ZZ");
    serviceElement.ediReleaseSchemaElement = createSchemaElement({
      id: "0007",
      qualifierRef: "Identification code qualifier",
      release: Conf_Utils.EDIFACT_SERVICE_SCOPE,
      qualifierCodes: [],
    });
    serviceSegment.elements = [serviceElement];

    const messageSegment = new EdiSegment("BGM", 0, 0, 0, "'");
    transactionSet.addSegment(messageSegment);

    document.interchanges = [interchange];
    interchange.functionalGroups = [functionalGroup];
    functionalGroup.transactionSets = [transactionSet];

    assert.deepStrictEqual(serviceElement.getErrors(), []);
  });

  test("EdiElement should honor non-service custom qualifier scopes and preserve missing releases", () => {
    const { transactionSet } = createHierarchy();
    transactionSet.meta.release = "00401";

    const regularSegment = createSegment("REF", 0, "~");
    regularSegment.transactionSetParent = transactionSet;
    const regularElement = createElement(regularSegment, "01", "ZZ");
    regularElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E100",
      qualifierRef: "Reference qualifier",
      qualifierCodes: [],
      release: undefined,
    });
    regularSegment.elements = [regularElement];

    const overriddenErrors = regularElement.getErrors();

    const orphanSegment = createSegment("REF", 0, "~");
    const orphanElement = createElement(orphanSegment, "01", "ZZ");
    orphanElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E101",
      qualifierRef: "Reference qualifier",
      qualifierCodes: [],
      release: undefined,
    });
    orphanSegment.elements = [orphanElement];

    const orphanErrors = orphanElement.getErrors();

    assert.deepStrictEqual(overriddenErrors, []);
    assert.strictEqual(orphanErrors.length, 1);
    assert.strictEqual(orphanErrors[0].code, DiagnosticErrors.QUALIFIER_INVALID_CODE);
    assert.strictEqual(orphanErrors[0].others.release, undefined);
  });

  test("EdiElement should resolve transaction-set release for nested loop segments via document traversal", () => {
    const { document, transactionSet } = createHierarchy();
    transactionSet.meta.release = "00401";

    const wrapperLoop = createSegment("N1_LOOP", 0, "~");
    const nestedLoop = createSegment("N2_LOOP", 0, "~");
    const targetSegment = createSegment("REF", 0, "~");
    targetSegment.documentParent = document;

    const targetElement = createElement(targetSegment, "01", "ZZ");
    targetElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E102",
      qualifierRef: "Reference qualifier",
      qualifierCodes: [],
      release: undefined,
    });
    targetSegment.elements = [targetElement];

    nestedLoop.Loop = [targetSegment];
    wrapperLoop.Loop = [nestedLoop];
    transactionSet.segments.push(wrapperLoop);

    const errors = targetElement.getErrors();

    assert.deepStrictEqual(errors, []);
  });

  test("EdiElement should fall back to the first released transaction set from the document", () => {
    const { document, transactionSet } = createHierarchy();
    transactionSet.meta.release = "00401";

    const detachedSegment = createSegment("REF", 0, "~");
    detachedSegment.documentParent = document;
    const detachedElement = createElement(detachedSegment, "01", "ZZ");
    detachedElement.ediReleaseSchemaElement = createSchemaElement({
      id: "E103",
      qualifierRef: "Reference qualifier",
      qualifierCodes: [],
      release: undefined,
    });
    detachedSegment.elements = [detachedElement];

    const errors = detachedElement.getErrors();

    assert.deepStrictEqual(errors, []);
  });

  test("EdiDocument should auto-create containers for loose segments and expose result helpers", () => {
    const document = new EdiDocument(new EdiDocumentSeparators(), EdiType.X12, {
      separatorsSegmentName: "ISA",
    });
    const separatorsSegment = createSegment("ISA", 0, "~");
    const looseSegment = createSegment("BGM", 0, "~");
    const trailingComment = new EdiComment(0, 8, "// end");

    document.addSeparatorsSegment(separatorsSegment);
    document.addSegment(looseSegment);
    document.commentsAfterDocument.push(trailingComment);

    const result = document.toObject();
    const segments = document.getSegments(true);

    assert.strictEqual(result.separatorsSegment!.id, "ISA");
    assert.strictEqual(result.interchanges.length, 1);
    assert.strictEqual(result.interchanges[0].functionalGroups[0].transactionSets[0].segments[0].id, "BGM");
    assert.deepStrictEqual(segments.map(segment => segment.id), ["ISA", "BGM"]);
    assert.ok(document.toString().includes("BGM~"));
    assert.ok(document.toString().includes("// end"));
  });

  test("Entities should handle optional comments, empty elements and missing metadata branches", () => {
    const regularSegment = createSegment("REF", 0, "~");
    regularSegment.comments.push(new EdiComment(0, 9, "// note"));
    regularSegment.elements = [createElement(regularSegment, "01", "ZZ")];

    assert.ok(regularSegment.getFormatString().includes("// note"));
    assert.strictEqual(regularSegment.toObject().Loop, undefined);
    assert.strictEqual(regularSegment.getElement(1, 1), null);

    regularSegment.elements = undefined as any;
    assert.strictEqual(regularSegment.getElement(1), null);
    assert.deepStrictEqual(regularSegment.getErrors(), []);

    const { functionalGroup, interchange } = createHierarchy();
    const releaseOnlySet = new EdiTransactionSet({ release: "00401" }, functionalGroup);
    const versionOnlySet = new EdiTransactionSet({ version: "850" }, functionalGroup);
    const emptySet = new EdiTransactionSet({}, functionalGroup);
    const emptyInterchange = new EdiInterchange({}, interchange.document);

    assert.strictEqual(releaseOnlySet.getFormattedReleaseAndSchemaString(), "00401");
    assert.strictEqual(versionOnlySet.getFormattedReleaseAndSchemaString(), "850");
    assert.strictEqual(emptySet.getFormattedReleaseAndSchemaString(), "");
    assert.strictEqual(emptySet.getFirstSegment(), undefined);
    assert.strictEqual(emptySet.getLastSegment(), undefined);
    assert.strictEqual(emptySet.toObject().startSegment, undefined);
    assert.strictEqual(emptySet.toObject().endSegment, undefined);
    assert.strictEqual(emptyInterchange.getFirstSegment(), undefined);
    assert.strictEqual(emptyInterchange.getLastSegment(), undefined);
    assert.strictEqual(emptyInterchange.toString(), "");
  });

  test("Transaction set, functional group, interchange and document should report structural errors", () => {
    const { document, interchange, functionalGroup, transactionSet } = createHierarchy();

    const detailSegment = createSegment("BEG", 0, "~");
    transactionSet.addSegment(detailSegment);

    transactionSet.endSegment = createTrailer("SE", "99", "BAD");
    functionalGroup.endSegment = createTrailer("GE", "2", "BADGROUP");
    interchange.endSegment = createTrailer("IEA", "3", "BADINT");

    const transactionErrors = transactionSet.getSelfErrors();
    const functionalGroupErrors = functionalGroup.getSelfErrors();
    const interchangeErrors = interchange.getSelfErrors();
    const documentErrors = document.getErrors();

    assert.deepStrictEqual(transactionErrors.map((error: any) => error.code), [
      DiagnosticErrors.INVALID_VALUE,
      DiagnosticErrors.INVALID_VALUE,
    ]);
    assert.deepStrictEqual(functionalGroupErrors.map((error: any) => error.code), [
      DiagnosticErrors.INVALID_VALUE,
      DiagnosticErrors.INVALID_VALUE,
    ]);
    assert.deepStrictEqual(interchangeErrors.map((error: any) => error.code), [
      DiagnosticErrors.INVALID_VALUE,
      DiagnosticErrors.INVALID_VALUE,
    ]);
    assert.strictEqual(documentErrors.length, 7);
    assert.strictEqual(transactionSet.getFormattedReleaseAndSchemaString(), "00401 850");
    assert.strictEqual(transactionSet.getControlCount(), 99);
    assert.strictEqual(functionalGroup.getControlCount(), 2);
    assert.strictEqual(interchange.getControlCount(), 3);
    assert.ok(transactionSet.getFormatString().includes("BEG~"));
    assert.ok(functionalGroup.getFormatString().includes("ST"));
    assert.ok(interchange.getFormatString().includes("GS"));
    assert.ok(document.getFormatString().includes("ISA"));
  });

  test("Transaction set and interchange should report missing header and trailer segments", () => {
    const { document, functionalGroup } = createHierarchy();
    const missingSegmentsSet = new EdiTransactionSet({}, functionalGroup);
    const missingSegmentsInterchange = new EdiInterchange({}, document);

    assert.deepStrictEqual(
      missingSegmentsSet.getSelfErrors().map((error: any) => error.code),
      [DiagnosticErrors.SEGMENT_NOT_FOUND, DiagnosticErrors.SEGMENT_NOT_FOUND],
    );
    assert.deepStrictEqual(
      missingSegmentsInterchange.getSelfErrors().map((error: any) => error.code),
      [DiagnosticErrors.SEGMENT_NOT_FOUND, DiagnosticErrors.SEGMENT_NOT_FOUND],
    );
  });

  test("Entities should support alternate trailer segments and undefined trailer lookups", () => {
    const separators = new EdiDocumentSeparators();
    const document = new EdiDocument(separators, EdiType.EDIFACT, {
      interchangeStartSegmentName: "UNB",
      interchangeEndSegmentName: "UNZ",
      functionalGroupStartSegmentName: "UNG",
      functionalGroupEndSegmentName: "UNE",
      transactionSetStartSegmentName: "UNH",
      transactionSetEndSegmentName: "UNT",
    });
    const interchange = new EdiInterchange({ id: "INT" }, document);
    interchange.startSegment = createSegment("UNB", 0, "'");
    const functionalGroup = new EdiFunctionalGroup({ id: "GRP" }, interchange);
    functionalGroup.startSegment = createSegment("UNG", 0, "'");
    const transactionSet = new EdiTransactionSet({ id: "TS1" }, functionalGroup);
    transactionSet.startSegment = createSegment("UNH", 0, "'");

    transactionSet.endSegment = createTrailer("UNT", "4", "TS1");
    functionalGroup.endSegment = createTrailer("UNE", "1", "GRP");
    interchange.endSegment = createTrailer("UNZ", "1", "INT");

    assert.strictEqual(transactionSet.getEndId(), "TS1");
    assert.strictEqual(transactionSet.getControlCount(), 4);
    assert.strictEqual(functionalGroup.getEndId(), "GRP");
    assert.strictEqual(functionalGroup.getControlCount(), 1);
    assert.strictEqual(interchange.getEndId(), "INT");
    assert.strictEqual(interchange.getControlCount(), 1);

    transactionSet.endSegment = createSegment("BAD", 0, "~");
    functionalGroup.endSegment = createSegment("BAD", 0, "~");
    interchange.endSegment = createSegment("BAD", 0, "~");

    assert.strictEqual(transactionSet.getEndIdElement(), undefined);
    assert.strictEqual(transactionSet.getControlCountElement(), undefined);
    assert.strictEqual(functionalGroup.getEndIdElement(), undefined);
    assert.strictEqual(functionalGroup.getControlCountElement(), undefined);
    assert.strictEqual(interchange.getEndIdElement(), undefined);
    assert.strictEqual(interchange.getControlCountElement(), undefined);
  });

  test("Functional group should report a missing trailer when the group is active", () => {
    const { interchange } = createHierarchy();
    const functionalGroup = new EdiFunctionalGroup({ id: "GROUP2" }, interchange);
    functionalGroup.startSegment = createSegment("GS", 0, "~");

    assert.deepStrictEqual(
      functionalGroup.getSelfErrors().map((error: any) => error.code),
      [DiagnosticErrors.SEGMENT_NOT_FOUND],
    );
  });

  test("Interchange should count transaction sets when the first functional group is fake", () => {
    const separators = new EdiDocumentSeparators();
    const document = new EdiDocument(separators, EdiType.UNKNOWN, {});
    const interchange = new EdiInterchange({ id: "242" }, document);
    const fakeGroup = interchange.startFunctionalGroup({ id: "FG1" }, undefined);
    fakeGroup.startTransactionSet({ id: "0001", release: "D97A" }, undefined);
    fakeGroup.startTransactionSet({ id: "0002", release: "D97A" }, undefined);

    assert.strictEqual(fakeGroup.isFake(), true);
    assert.strictEqual(interchange.getRealControlCount(), 2);
  });

  test("EdiDocumentBuilder should route segments through configured lifecycle hooks", async () => {
    const separators = new EdiDocumentSeparators();
    const builder = new EdiDocumentBuilder(separators, EdiType.EDIFACT, {
      separatorsSegmentName: "UNA",
      interchangeStartSegmentName: "UNB",
      interchangeEndSegmentName: "UNZ",
      functionalGroupStartSegmentName: "UNG",
      functionalGroupEndSegmentName: "UNE",
      transactionSetStartSegmentName: ["UNH"],
      transactionSetEndSegmentName: ["UNT"],
    });
    const hookCalls: string[] = [];

    builder.onParseInterchangeMeta(() => {
      hookCalls.push("parseInterchange");
      return { id: "242" };
    });
    builder.onParseFunctionalGroupMeta(() => {
      hookCalls.push("parseGroup");
      return { id: "1" };
    });
    builder.onParseTransactionSetMeta(() => {
      hookCalls.push("parseTransaction");
      return { id: "0001", release: "D97A", version: "DELFOR" };
    });
    builder.onLoadSchema(async () => {
      hookCalls.push("loadSchema");
      return true;
    });
    builder.onSchemaLoaded(() => {
      hookCalls.push("schemaLoaded");
    });
    builder.onLoadTransactionSetStartSegmentSchema(async segment => {
      hookCalls.push("loadStartSchema");
      segment.ediReleaseSchemaSegment = { desc: "Loaded start" } as any;
      return segment;
    });
    builder.onAfterEndTransactionSet(async () => {
      hookCalls.push("afterEnd");
    });
    builder.onUnloadSchema(() => {
      hookCalls.push("unload");
    });

    const leadingComment = new EdiComment(0, 8, "// before");
    builder.addComment(leadingComment);
    await builder.addSegment(createSegment("UNA", 0, "'"));
    await builder.addSegment(createSegment("UNB", 0, "'"));
    await builder.addSegment(createSegment("UNG", 0, "'"));
    await builder.addSegment(createSegment("UNH", 0, "'"));
    await builder.addSegment(createSegment("BGM", 0, "'"));
    await builder.addSegment(createSegment("UNT", 0, "'"));
    await builder.addSegment(createSegment("UNE", 0, "'"));
    await builder.addSegment(createSegment("UNZ", 0, "'"));
    builder.addComment(new EdiComment(9, 16, "// after"));

    const ediDocument = builder.buildEdiDocument();
    const interchange = ediDocument.interchanges[0];
    const functionalGroup = interchange.functionalGroups[0];
    const transactionSet = functionalGroup.transactionSets[0];

    assert.deepStrictEqual(hookCalls, [
      "parseInterchange",
      "parseGroup",
      "parseTransaction",
      "loadSchema",
      "loadStartSchema",
      "schemaLoaded",
      "afterEnd",
      "unload",
    ]);
    assert.strictEqual(ediDocument.separatorsSegment!.id, "UNA");
    assert.strictEqual(ediDocument.separatorsSegment!.comments[0], leadingComment);
    assert.strictEqual(transactionSet.startSegment!.ediReleaseSchemaSegment!.desc, "Loaded start");
    assert.strictEqual(transactionSet.segments[0].id, "BGM");
    assert.strictEqual(functionalGroup.endSegment!.id, "UNE");
    assert.strictEqual(ediDocument.commentsAfterDocument.length, 1);
  });

  test("EdiDocumentBuilder should auto-start transaction sets when no start segment is configured", async () => {
    const separators = new EdiDocumentSeparators();
    const builder = new EdiDocumentBuilder(separators, EdiType.X12, {
      transactionSetEndSegmentName: "SE",
    });
    const hookCalls: string[] = [];

    builder.onParseTransactionSetMeta(() => {
      hookCalls.push("parseTransaction");
      return { id: "AUTO", release: "00401", version: "850" };
    });
    builder.onLoadSchema(async () => {
      hookCalls.push("loadSchema");
      return true;
    });
    builder.onLoadTransactionSetStartSegmentSchema(async segment => {
      hookCalls.push("loadStartSchema");
      return segment;
    });
    builder.onSchemaLoaded(() => {
      hookCalls.push("schemaLoaded");
    });
    builder.onAfterEndTransactionSet(async () => {
      hookCalls.push("afterEnd");
    });
    builder.onUnloadSchema(() => {
      hookCalls.push("unload");
    });

    await builder.addSegment(createSegment("BGM", 0, "~"));
    await builder.addSegment(createTrailer("SE", "1", "AUTO"));

    const ediDocument = builder.buildEdiDocument();
    const transactionSet = ediDocument.interchanges[0].functionalGroups[0].transactionSets[0];

    assert.deepStrictEqual(hookCalls, [
      "parseTransaction",
      "loadSchema",
      "loadStartSchema",
      "schemaLoaded",
      "afterEnd",
      "unload",
    ]);
    assert.strictEqual(transactionSet.startSegment, undefined);
    assert.strictEqual(transactionSet.segments[0].id, "BGM");
    assert.strictEqual(transactionSet.endSegment!.id, "SE");
  });

  test("EdiDocumentBuilder should retain each loaded schema on its transaction set after unload", async () => {
    const builder = new EdiDocumentBuilder(new EdiDocumentSeparators(), EdiType.EDIFACT, {
      interchangeStartSegmentName: "UNB",
      interchangeEndSegmentName: "UNZ",
      functionalGroupStartSegmentName: "UNG",
      functionalGroupEndSegmentName: "UNE",
      transactionSetStartSegmentName: "UNH",
      transactionSetEndSegmentName: "UNT",
    });
    const firstSchema = createFakeSchema("FIRSTONLY", "First schema segment");
    const secondSchema = createFakeSchema("SECONDONLY", "Second schema segment");
    const schemas = [firstSchema, secondSchema];
    let unloadCount = 0;

    builder.onParseInterchangeMeta(() => ({ id: "242" }));
    builder.onParseFunctionalGroupMeta(() => ({ id: "1" }));
    builder.onParseTransactionSetMeta((_interchangeSegment, _functionalGroupSegment, segment) => ({ id: segment.id, release: "D96A", version: "ORDERS" }));
    builder.onLoadSchema(async () => schemas.shift() as any);
    builder.onUnloadSchema(() => {
      unloadCount++;
    });

    await builder.addSegment(createSegment("UNB", 0, "'"));
    await builder.addSegment(createSegment("UNG", 0, "'"));
    await builder.addSegment(createSegment("UNH", 0, "'"));
    await builder.addSegment(createSegment("BGM", 0, "'"));
    await builder.addSegment(createSegment("UNT", 0, "'"));
    await builder.addSegment(createSegment("UNH", 0, "'"));
    await builder.addSegment(createSegment("BGM", 0, "'"));
    await builder.addSegment(createSegment("UNT", 0, "'"));
    await builder.addSegment(createSegment("UNE", 0, "'"));
    await builder.addSegment(createSegment("UNZ", 0, "'"));

    const ediDocument = builder.buildEdiDocument();
    const transactionSets = ediDocument.interchanges[0].functionalGroups[0].transactionSets;

    assert.strictEqual(unloadCount, 2);
    assert.strictEqual(transactionSets.length, 2);
    assert.strictEqual(transactionSets[0].schema, firstSchema);
    assert.strictEqual(transactionSets[1].schema, secondSchema);
    assert.strictEqual(transactionSets[0].segments[0].transactionSetParent?.schema, firstSchema);
    assert.strictEqual(transactionSets[1].segments[0].transactionSetParent?.schema, secondSchema);

    const serialized = JSON.stringify(ediDocument.toObject());
    assert.strictEqual((transactionSets[0].toObject() as any).schema, undefined);
    assert.ok(!serialized.includes("First schema segment"));
    assert.ok(!serialized.includes("SECONDONLY"));
  });

  test("EdiDocumentBuilder should retain the loaded schema for auto-started transaction sets", async () => {
    const builder = new EdiDocumentBuilder(new EdiDocumentSeparators(), EdiType.X12, {
      transactionSetEndSegmentName: "SE",
    });
    const schema = createFakeSchema("BEG", "Auto schema segment");

    builder.onParseTransactionSetMeta(() => ({ id: "AUTO", release: "00401", version: "850" }));
    builder.onLoadSchema(async () => schema as any);
    builder.onUnloadSchema(() => {});

    await builder.addSegment(createSegment("BEG", 0, "~"));
    await builder.addSegment(createTrailer("SE", "1", "AUTO"));

    const transactionSet = builder.buildEdiDocument().interchanges[0].functionalGroups[0].transactionSets[0];

    assert.strictEqual(transactionSet.schema, schema);
    assert.strictEqual((transactionSet.toObject() as any).schema, undefined);
  });
});

function createFakeSchema(segmentName: string, desc: string): any {
  return {
    ediReleaseSchema: {
      release: "TEST",
      segments: {
        [segmentName]: { desc, purpose: `${desc} purpose` },
      },
    },
  };
}

function createHierarchy(): {
  document: EdiDocumentType;
  interchange: EdiInterchangeType;
  functionalGroup: EdiFunctionalGroupType;
  transactionSet: EdiTransactionSetType;
} {
  const separators = new EdiDocumentSeparators();
  const document = new EdiDocument(separators, EdiType.X12, {
    separatorsSegmentName: "ISA",
    interchangeStartSegmentName: "ISA",
    interchangeEndSegmentName: "IEA",
    functionalGroupStartSegmentName: "GS",
    functionalGroupEndSegmentName: "GE",
    transactionSetStartSegmentName: "ST",
    transactionSetEndSegmentName: "SE",
  }, {
    customSchemas: {
      x12: {
        "00401": {
          qualifiers: {
            "Reference qualifier": {
              ZZ: "Custom ref",
            },
          },
        },
      },
    },
  });
  const interchange = document.startInterchange({ id: "INT1" }, createSegment("ISA", 0, "~"));
  const functionalGroup = interchange.startFunctionalGroup({ id: "GROUP1" }, createSegment("GS", 0, "~"));
  const transactionSet = functionalGroup.startTransactionSet({ id: "TS1", release: "00401", version: "850" }, createSegment("ST", 0, "~"));

  return {
    document,
    interchange,
    functionalGroup,
    transactionSet,
  };
}

function createSegment(id: string, startIndex: number, delimiter: string): EdiSegmentType {
  return new EdiSegment(id, startIndex, startIndex + id.length - 1, id.length, delimiter);
}

function createTrailer(id: string, count: string, controlId: string): EdiSegmentType {
  const segment = createSegment(id, 0, "~");
  segment.elements = [
    createElement(segment, "01", count),
    createElement(segment, "02", controlId),
  ];
  return segment;
}

function createElement(segment: EdiSegmentType, designatorIndex: string, value?: string): EdiElementType {
  const element = new EdiElement(segment, ElementType.dataElement, 1, value ? value.length : 0, "*", segment.id, segment.startIndex, designatorIndex);
  element.value = value;
  return element;
}

function createComponent(segment: EdiSegmentType, designatorIndex: string, value?: string): EdiElementType {
  const element = new EdiElement(segment, ElementType.componentElement, 1, value ? value.length : 0, ":", segment.id, segment.startIndex, designatorIndex);
  element.value = value;
  return element;
}

function createSchemaElement({
  id,
  desc = "Test element",
  required = false,
  minLength = 0,
  maxLength = 99,
  qualifierRef = "",
  release,
  qualifierCodes,
}: {
  id: string;
  desc?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  qualifierRef?: string;
  release?: string;
  qualifierCodes?: Array<{ value: string; desc: string }>;
}): any {
  return {
    id,
    desc,
    dataType: "AN",
    required,
    minLength,
    maxLength,
    qualifierRef,
    definition: "Definition",
    length: maxLength,
    _schema: {
      release,
      qualifiers: qualifierRef ? { [qualifierRef]: qualifierCodes || [] } : {},
    },
    getCodes() {
      return qualifierRef ? (qualifierCodes || []).map(code => ({ ...code })) : null;
    },
    getCodeOrNullByValue(value: string) {
      const found = qualifierCodes && qualifierCodes.find(code => code.value === value);
      return found ? { value: found.value, desc: found.desc } : null;
    },
    isComposite() {
      return false;
    },
  };
}
