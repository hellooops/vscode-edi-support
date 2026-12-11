import * as assert from "assert";

import { root, schemasModule } from "./helpers/runtime";

const { getBuiltInSchema, loadBuiltInSchemaBundle } = root as typeof import("../dist");
const {
  EdiQualifier,
  EdiReleaseSchema,
  EdiReleaseSchemaElement,
  EdiReleaseSchemaSegment,
  EdiSchema,
  EdiVersionSchema,
  EdiVersionSegment,
  getMessageInfo,
} = schemasModule as typeof import("../dist/schemas/schemas");

suite("edi-parser schemas", () => {
  test("should return safe empty or fallback values when segments or qualifier codes are missing", () => {
    const rawSchema = getBuiltInSchema("x12", "00401") as any;
    const releaseSchema = new EdiReleaseSchema(rawSchema);
    const begSegment = releaseSchema.getSegment("BEG")!;
    const nonQualifiedElement = begSegment.elements.find((element) => !element.qualifierRef)!;
    const b1Segment = releaseSchema.getSegment("B1")!;
    const actionElement = b1Segment.elements.find((element) => element.qualifierRef === "Reservation Action Code")!;

    assert.strictEqual(releaseSchema.getSegment("ZZZ"), undefined);
    assert.strictEqual(nonQualifiedElement.getCodes(), null);
    assert.strictEqual(nonQualifiedElement.getCodeOrNullByValue("00"), null);
    assert.strictEqual(nonQualifiedElement.getQualifierDesc("00"), null);
    assert.ok(nonQualifiedElement.getCodeByValue("00").desc.includes("No codes found"));

    assert.strictEqual(actionElement.getCodeOrNullByValue("ZZ"), null);
    assert.strictEqual(actionElement.getQualifierDesc("ZZ"), null);
    assert.ok(actionElement.getCodeByValue("ZZ").desc.includes("No code found"));
  });

  test("should resolve qualifier codes from release schema and keep clones isolated", () => {
    const rawSchema = getBuiltInSchema("x12", "00401") as any;
    const releaseSchema = new EdiReleaseSchema(rawSchema);
    const b1Segment = releaseSchema.getSegment("B1")!;
    const actionElement = b1Segment.elements.find((element) => element.qualifierRef === "Reservation Action Code")!;
    const firstCode = actionElement.getCodes()![0];
    const clonedSchema = releaseSchema.clone();
    const clonedActionElement = clonedSchema.getSegment("B1")!
      .elements.find((element) => element.qualifierRef === "Reservation Action Code")!;

    clonedSchema.addQualifier("Reservation Action Code", "ZZ", "Custom reservation action");

    assert.strictEqual(actionElement.getCodeOrNullByValue(firstCode.value)!.desc, firstCode.desc);
    assert.strictEqual(actionElement.getCodeOrNullByValue("ZZ"), null);
    assert.strictEqual(clonedActionElement.getCodeOrNullByValue("ZZ")!.desc, "Custom reservation action");
  });

  test("should expose composite elements, qualifier descriptions and independent segment clones", () => {
    const rawSchema = getBuiltInSchema("edifact", "D96A") as any;
    const releaseSchema = new EdiReleaseSchema(rawSchema);
    const adrSegment = releaseSchema.getSegment("ADR")!;
    const compositeElement = adrSegment.elements[0];
    const codedComponent = compositeElement.components[0];
    const firstCode = codedComponent.getCodes()![0];
    const clonedUnb = EdiReleaseSchemaSegment.UNB.clone();

    clonedUnb.elements[0].components[0].minLength = 99;

    assert.strictEqual(compositeElement.isComposite(), true);
    assert.strictEqual(codedComponent.getCodeOrNullByValue(firstCode.value)!.desc, firstCode.desc);
    assert.strictEqual(codedComponent.getQualifierDesc(firstCode.value), firstCode.desc);
    assert.ok(codedComponent.getCodeByValue("UNKNOWN").desc.includes("No code found"));
    assert.notStrictEqual(EdiReleaseSchemaSegment.UNB.elements[0].components[0].minLength, 99);
  });

  test("should build version schema wrappers and resolve message info", () => {
    const bundle = loadBuiltInSchemaBundle({
      ediType: "x12",
      release: "00401",
      version: "850",
    }) as any;
    const ediSchema = new EdiSchema(bundle.releaseSchema, bundle.versionSchema);
    const versionSchema = new EdiVersionSchema(bundle.versionSchema);

    assert.strictEqual(ediSchema.ediReleaseSchema.release, "00401");
    assert.strictEqual(versionSchema.Release, "00401");
    assert.strictEqual(versionSchema.DocumentType, "850");
    assert.ok(versionSchema.TransactionSet.length > 0);
    assert.strictEqual(getMessageInfo("850")!.version, "850");
    assert.strictEqual(getMessageInfo("ORDERS")!.version, "ORDERS");
    assert.strictEqual(getMessageInfo("UNKNOWN"), undefined);
  });

  test("should support release-only schemas and normalize version segment max values", () => {
    const bundle = loadBuiltInSchemaBundle({
      ediType: "x12",
      release: "00401",
    }) as any;
    const releaseOnlySchema = new EdiSchema(bundle.releaseSchema, undefined);
    const implicitMax = new EdiVersionSegment({ Id: "REF" });
    const fixedMax = new EdiVersionSegment({ Id: "DTM", Max: 2 });
    const unboundedMax = new EdiVersionSegment({ Id: "N1", Max: "unbounded" });

    assert.strictEqual(releaseOnlySchema.ediReleaseSchema.release, "00401");
    assert.strictEqual(releaseOnlySchema.ediVersionSchema, undefined);
    assert.strictEqual(implicitMax.getMax(), 1);
    assert.strictEqual(fixedMax.getMax(), 2);
    assert.strictEqual(unboundedMax.getMax(), 99999);
  });

  test("should resolve existing qualifier codes via the lookup map and preserve fallbacks for missing codes", () => {
    const rawSchema = getBuiltInSchema("x12", "00401") as any;
    const releaseSchema = new EdiReleaseSchema(rawSchema);
    const b1Segment = releaseSchema.getSegment("B1")!;
    const actionElement = b1Segment.elements.find((element) => element.qualifierRef === "Reservation Action Code")!;
    const nonQualifiedElement = releaseSchema.getSegment("BEG")!.elements.find((element) => !element.qualifierRef)!;
    const firstCode = actionElement.getCodes()![0];

    // getCodes() keeps returning the public qualifiers array for backward compatibility.
    assert.strictEqual(actionElement.getCodes(), releaseSchema.qualifiers["Reservation Action Code"]);
    assert.strictEqual(releaseSchema.getQualifier("Reservation Action Code", firstCode.value), firstCode);
    assert.strictEqual(actionElement.getCodeByValue(firstCode.value), firstCode);
    assert.strictEqual(actionElement.getCodeOrNullByValue(firstCode.value), firstCode);
    assert.strictEqual(actionElement.getQualifierDesc(firstCode.value), firstCode.desc);

    // Code missing from an existing qualifier group.
    assert.strictEqual(releaseSchema.getQualifier("Reservation Action Code", "ZZ"), undefined);
    assert.strictEqual(releaseSchema.getQualifier("No Such Qualifier", firstCode.value), undefined);
    const missingCode = actionElement.getCodeByValue("ZZ");
    assert.strictEqual(missingCode.value, "ZZ");
    assert.strictEqual(missingCode.desc, "No code found for ZZ");
    assert.strictEqual(actionElement.getCodeOrNullByValue("ZZ"), null);
    assert.strictEqual(actionElement.getQualifierDesc("ZZ"), null);

    // Empty qualifierRef: no codes at all.
    const noCodes = nonQualifiedElement.getCodeByValue("00");
    assert.strictEqual(noCodes.value, "00");
    assert.strictEqual(noCodes.desc, `No codes found for ${nonQualifiedElement.id}`);
    assert.strictEqual(nonQualifiedElement.getCodeOrNullByValue("00"), null);
    assert.strictEqual(nonQualifiedElement.getQualifierDesc("00"), null);

    // QualifierRef pointing at a group that does not exist in the schema.
    const missingGroupElement = new EdiReleaseSchemaElement(
      { Id: "T01", Desc: "Test element", QualifierRef: "No Such Qualifier" },
      releaseSchema,
    );
    assert.strictEqual(missingGroupElement.getCodes(), null);
    assert.strictEqual(missingGroupElement.getCodeByValue("AA").desc, "No codes found for T01");
    assert.strictEqual(missingGroupElement.getCodeByValue("AA").value, "AA");
    assert.strictEqual(missingGroupElement.getCodeOrNullByValue("AA"), null);
    assert.strictEqual(missingGroupElement.getQualifierDesc("AA"), null);

    // Qualified element without any schema.
    const schemalessElement = new EdiReleaseSchemaElement(
      { Id: "T02", Desc: "Test element", QualifierRef: "Reservation Action Code" },
      undefined,
    );
    assert.strictEqual(schemalessElement.getCodes(), null);
    assert.strictEqual(schemalessElement.getCodeByValue(firstCode.value).desc, "No codes found for T02");
    assert.strictEqual(schemalessElement.getCodeOrNullByValue(firstCode.value), null);
    assert.strictEqual(schemalessElement.getQualifierDesc(firstCode.value), null);
  });

  test("should index custom qualifiers added via addQualifier and keep first-wins for duplicate codes", () => {
    const rawSchema = getBuiltInSchema("x12", "00401") as any;
    const releaseSchema = new EdiReleaseSchema(rawSchema);
    const actionElement = releaseSchema.getSegment("B1")!.elements
      .find((element) => element.qualifierRef === "Reservation Action Code")!;
    const firstCode = actionElement.getCodes()![0];
    const initialCount = actionElement.getCodes()!.length;

    // New code in an existing group.
    releaseSchema.addQualifier("Reservation Action Code", "ZZ", "Custom reservation action");
    const customCode = actionElement.getCodes()!.at(-1)!;
    assert.strictEqual(actionElement.getCodes()!.length, initialCount + 1);
    assert.strictEqual(customCode.value, "ZZ");
    assert.strictEqual(releaseSchema.getQualifier("Reservation Action Code", "ZZ"), customCode);
    assert.strictEqual(actionElement.getCodeByValue("ZZ"), customCode);
    assert.strictEqual(actionElement.getCodeOrNullByValue("ZZ"), customCode);
    assert.strictEqual(actionElement.getQualifierDesc("ZZ"), "Custom reservation action");

    // Duplicate of a built-in code: the array still appends, but lookups keep
    // returning the first entry, matching the previous Array.find semantics.
    releaseSchema.addQualifier("Reservation Action Code", firstCode.value, "Duplicate override attempt");
    assert.strictEqual(actionElement.getCodes()!.length, initialCount + 2);
    assert.strictEqual(actionElement.getCodes()!.at(-1)!.desc, "Duplicate override attempt");
    assert.strictEqual(releaseSchema.getQualifier("Reservation Action Code", firstCode.value), firstCode);
    assert.strictEqual(actionElement.getCodeByValue(firstCode.value), firstCode);
    assert.strictEqual(actionElement.getCodeOrNullByValue(firstCode.value), firstCode);
    assert.strictEqual(actionElement.getQualifierDesc(firstCode.value), firstCode.desc);

    // Duplicate of the custom code: first custom entry also wins.
    releaseSchema.addQualifier("Reservation Action Code", "ZZ", "Second custom reservation action");
    assert.strictEqual(actionElement.getCodes()!.filter((code) => code.value === "ZZ").length, 2);
    assert.strictEqual(actionElement.getCodeOrNullByValue("ZZ"), customCode);
    assert.strictEqual(actionElement.getQualifierDesc("ZZ"), "Custom reservation action");

    // Brand-new qualifier group: element resolves it only after addQualifier.
    const newGroupElement = new EdiReleaseSchemaElement(
      { Id: "T03", Desc: "Test element", QualifierRef: "Brand New Qualifier" },
      releaseSchema,
    );
    assert.strictEqual(newGroupElement.getCodes(), null);
    assert.strictEqual(newGroupElement.getCodeByValue("A1").desc, "No codes found for T03");
    assert.strictEqual(releaseSchema.getQualifier("Brand New Qualifier", "A1"), undefined);

    releaseSchema.addQualifier("Brand New Qualifier", "A1", "Brand new desc");
    assert.strictEqual(newGroupElement.getCodes()!.length, 1);
    assert.strictEqual(releaseSchema.getQualifier("Brand New Qualifier", "A1"), newGroupElement.getCodes()![0]);
    assert.strictEqual(newGroupElement.getCodeOrNullByValue("A1")!.desc, "Brand new desc");
    assert.strictEqual(newGroupElement.getCodeByValue("A1").desc, "Brand new desc");
    assert.strictEqual(newGroupElement.getQualifierDesc("A1"), "Brand new desc");
  });

  test("should populate the qualifier lookup map on clones and keep clone additions isolated", () => {
    const rawSchema = getBuiltInSchema("x12", "00401") as any;
    const releaseSchema = new EdiReleaseSchema(rawSchema);
    const actionElement = releaseSchema.getSegment("B1")!.elements
      .find((element) => element.qualifierRef === "Reservation Action Code")!;
    const firstCode = actionElement.getCodes()![0];

    const clonedSchema = releaseSchema.clone();
    const clonedActionElement = clonedSchema.getSegment("B1")!.elements
      .find((element) => element.qualifierRef === "Reservation Action Code")!;
    const clonedFirstCode = clonedActionElement.getCodes()![0];

    // Built-in codes resolve through the clone's own lookup map.
    assert.strictEqual(clonedFirstCode.value, firstCode.value);
    assert.strictEqual(clonedFirstCode.desc, firstCode.desc);
    assert.notStrictEqual(clonedFirstCode, firstCode);
    assert.strictEqual(clonedSchema.getQualifier("Reservation Action Code", firstCode.value), clonedFirstCode);
    assert.strictEqual(clonedActionElement.getCodeByValue(firstCode.value), clonedFirstCode);
    assert.strictEqual(clonedActionElement.getCodeOrNullByValue(firstCode.value), clonedFirstCode);
    assert.strictEqual(clonedActionElement.getQualifierDesc(firstCode.value), firstCode.desc);

    // Additions to the clone do not leak into the original schema.
    clonedSchema.addQualifier("Reservation Action Code", "ZZ", "Clone-only reservation action");
    assert.strictEqual(clonedActionElement.getCodeOrNullByValue("ZZ")!.desc, "Clone-only reservation action");
    assert.strictEqual(clonedSchema.getQualifier("Reservation Action Code", "ZZ")!.desc, "Clone-only reservation action");
    assert.strictEqual(actionElement.getCodeOrNullByValue("ZZ"), null);
    assert.strictEqual(actionElement.getQualifierDesc("ZZ"), null);
    assert.strictEqual(releaseSchema.getQualifier("Reservation Action Code", "ZZ"), undefined);

    // And additions to the original do not leak into the clone.
    releaseSchema.addQualifier("Reservation Action Code", "YY", "Original-only reservation action");
    assert.strictEqual(actionElement.getCodeOrNullByValue("YY")!.desc, "Original-only reservation action");
    assert.strictEqual(clonedActionElement.getCodeOrNullByValue("YY"), null);
    assert.strictEqual(clonedSchema.getQualifier("Reservation Action Code", "YY"), undefined);
  });

  test("should resolve qualifiers added after cloning UNB for UNB_SYNTAX_4", () => {
    const syntaxIdentifier = EdiReleaseSchemaSegment.UNB_SYNTAX_4.elements[0].components[0];
    assert.strictEqual(syntaxIdentifier.qualifierRef, "Syntax identifier");
    assert.strictEqual(
      syntaxIdentifier.getQualifierDesc("UNOG"),
      "UN/ECE level G: As defined in ISO/IEC 8859-3 : Information technology - Part 3: Latin alphabet No. 3.",
    );
    assert.ok(syntaxIdentifier.getCodeOrNullByValue("UNOX")!.desc.includes("ISO 2022"));
    // Empty-string code added in the static block resolves to an empty desc, not null.
    assert.strictEqual(syntaxIdentifier.getCodeOrNullByValue("")!.desc, "");
    assert.strictEqual(syntaxIdentifier.getQualifierDesc(""), "");
  });

  test("should handle Object.prototype keys as qualifier groups and code values without throwing", () => {
    const releaseSchema = new EdiReleaseSchema({
      Release: "test-prototype-keys",
      Qualifiers: {
        "toString": { "A1": "Built-in toString group code" },
        "Normal Group": { "N1": "Normal code" },
      },
    });
    const toStringElement = new EdiReleaseSchemaElement(
      { Id: "P01", Desc: "Test element", QualifierRef: "toString" },
      releaseSchema,
    );
    const constructorElement = new EdiReleaseSchemaElement(
      { Id: "P02", Desc: "Test element", QualifierRef: "constructor" },
      releaseSchema,
    );
    const protoElement = new EdiReleaseSchemaElement(
      { Id: "P03", Desc: "Test element", QualifierRef: "__proto__" },
      releaseSchema,
    );
    const normalElement = new EdiReleaseSchemaElement(
      { Id: "P04", Desc: "Test element", QualifierRef: "Normal Group" },
      releaseSchema,
    );

    // Groups named after Object.prototype members but missing from the schema
    // must fall back instead of resolving to inherited prototype functions.
    assert.strictEqual(releaseSchema.hasQualifierGroup("toString"), true);
    assert.strictEqual(releaseSchema.hasQualifierGroup("constructor"), false);
    assert.strictEqual(releaseSchema.hasQualifierGroup("__proto__"), false);
    assert.strictEqual(releaseSchema.getQualifier("constructor", "A1"), undefined);
    assert.strictEqual(releaseSchema.getQualifier("__proto__", "A1"), undefined);
    assert.strictEqual(constructorElement.getCodes(), null);
    assert.strictEqual(constructorElement.getCodeByValue("A1").value, "A1");
    assert.strictEqual(constructorElement.getCodeByValue("A1").desc, "No codes found for P02");
    assert.strictEqual(constructorElement.getCodeOrNullByValue("A1"), null);
    assert.strictEqual(constructorElement.getQualifierDesc("A1"), null);
    assert.strictEqual(protoElement.getCodes(), null);
    assert.strictEqual(protoElement.getCodeByValue("A1").desc, "No codes found for P03");
    assert.strictEqual(protoElement.getCodeOrNullByValue("A1"), null);
    assert.strictEqual(protoElement.getQualifierDesc("A1"), null);

    // The built-in "toString" group from the raw schema resolves normally.
    assert.strictEqual(toStringElement.getCodes(), releaseSchema.qualifiers["toString"]);
    assert.strictEqual(toStringElement.getCodeByValue("A1").desc, "Built-in toString group code");
    assert.strictEqual(toStringElement.getCodeOrNullByValue("A1"), releaseSchema.getQualifier("toString", "A1"));
    assert.strictEqual(toStringElement.getQualifierDesc("A1"), "Built-in toString group code");
    assert.strictEqual(toStringElement.getCodeByValue("ZZ").desc, "No code found for ZZ");
    assert.strictEqual(toStringElement.getCodeOrNullByValue("ZZ"), null);
    assert.strictEqual(toStringElement.getQualifierDesc("ZZ"), null);

    // Prototype names as code values are missing until added to a normal group.
    assert.strictEqual(normalElement.getCodeByValue("toString").desc, "No code found for toString");
    assert.strictEqual(normalElement.getCodeOrNullByValue("toString"), null);
    assert.strictEqual(normalElement.getQualifierDesc("toString"), null);
    assert.strictEqual(normalElement.getCodeByValue("constructor").desc, "No code found for constructor");
    assert.strictEqual(normalElement.getCodeOrNullByValue("constructor"), null);
    assert.strictEqual(normalElement.getQualifierDesc("constructor"), null);

    // addQualifier with prototype names as group names.
    releaseSchema.addQualifier("constructor", "C1", "Constructor group code");
    releaseSchema.addQualifier("__proto__", "P1", "Proto group code");
    assert.strictEqual(Object.prototype.hasOwnProperty.call(releaseSchema.qualifiers, "constructor"), true);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(releaseSchema.qualifiers, "__proto__"), true);
    assert.ok(Object.keys(releaseSchema.qualifiers).includes("__proto__"));
    assert.strictEqual(releaseSchema.hasQualifierGroup("constructor"), true);
    assert.strictEqual(releaseSchema.hasQualifierGroup("__proto__"), true);
    assert.strictEqual(constructorElement.getCodes()!.length, 1);
    assert.strictEqual(constructorElement.getCodeByValue("C1"), releaseSchema.getQualifier("constructor", "C1"));
    assert.strictEqual(constructorElement.getCodeOrNullByValue("C1")!.desc, "Constructor group code");
    assert.strictEqual(constructorElement.getQualifierDesc("C1"), "Constructor group code");
    assert.strictEqual(protoElement.getCodeByValue("P1").desc, "Proto group code");
    assert.strictEqual(protoElement.getCodeOrNullByValue("P1"), releaseSchema.qualifiers["__proto__"][0]);
    assert.strictEqual(protoElement.getQualifierDesc("P1"), "Proto group code");

    // Prototype names as code values within normal and prototype-named groups.
    releaseSchema.addQualifier("Normal Group", "toString", "ToString code desc");
    releaseSchema.addQualifier("Normal Group", "constructor", "Constructor code desc");
    releaseSchema.addQualifier("Normal Group", "__proto__", "Proto code desc");
    releaseSchema.addQualifier("toString", "constructor", "ToString group constructor code");
    releaseSchema.addQualifier("constructor", "toString", "Constructor group toString code");
    assert.strictEqual(normalElement.getCodeByValue("toString").desc, "ToString code desc");
    assert.strictEqual(normalElement.getCodeOrNullByValue("toString"), releaseSchema.getQualifier("Normal Group", "toString"));
    assert.strictEqual(normalElement.getQualifierDesc("toString"), "ToString code desc");
    assert.strictEqual(normalElement.getCodeByValue("constructor").desc, "Constructor code desc");
    assert.strictEqual(normalElement.getCodeOrNullByValue("constructor"), releaseSchema.getQualifier("Normal Group", "constructor"));
    assert.strictEqual(normalElement.getQualifierDesc("constructor"), "Constructor code desc");
    assert.strictEqual(normalElement.getCodeByValue("__proto__").desc, "Proto code desc");
    assert.strictEqual(normalElement.getCodeOrNullByValue("__proto__"), releaseSchema.getQualifier("Normal Group", "__proto__"));
    assert.strictEqual(normalElement.getQualifierDesc("__proto__"), "Proto code desc");
    assert.strictEqual(toStringElement.getCodeOrNullByValue("constructor")!.desc, "ToString group constructor code");
    assert.strictEqual(toStringElement.getQualifierDesc("constructor"), "ToString group constructor code");
    assert.strictEqual(constructorElement.getCodeOrNullByValue("toString")!.desc, "Constructor group toString code");
    assert.strictEqual(constructorElement.getQualifierDesc("toString"), "Constructor group toString code");

    // Clones rebuild the lookup for prototype-named built-in groups from the raw schema.
    const clonedSchema = releaseSchema.clone();
    assert.strictEqual(clonedSchema.hasQualifierGroup("toString"), true);
    assert.strictEqual(clonedSchema.getQualifier("toString", "A1")!.desc, "Built-in toString group code");
    assert.strictEqual(clonedSchema.hasQualifierGroup("constructor"), false);
  });

  const makeDirectMutationSchema = (qualifiers: Record<string, Record<string, string>> = {
    "Q": { "A": "Alpha" },
  }) => {
    const releaseSchema = new EdiReleaseSchema({
      Release: "test-direct-mutation",
      Qualifiers: qualifiers,
    });
    const element = new EdiReleaseSchemaElement(
      { Id: "X01", Desc: "Test element", QualifierRef: "Q" },
      releaseSchema,
    );
    return { releaseSchema, element };
  };

  test("should find qualifiers pushed directly onto the public qualifiers array", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    const beta = new EdiQualifier("B", "Beta");

    releaseSchema.qualifiers["Q"].push(beta);

    assert.deepStrictEqual(element.getCodes()!.map((code) => code.value), ["A", "B"]);
    assert.strictEqual(releaseSchema.getQualifier("Q", "B"), beta);
    assert.strictEqual(element.getCodeOrNullByValue("B"), beta);
    assert.strictEqual(element.getCodeByValue("B"), beta);
    assert.strictEqual(element.getQualifierDesc("B"), "Beta");
    assert.strictEqual(element.getCodeOrNullByValue("A")!.desc, "Alpha");
  });

  test("should find qualifiers after reassigning a public qualifiers group array", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    const gamma = new EdiQualifier("C", "Gamma");

    releaseSchema.qualifiers["Q"] = [gamma];

    assert.strictEqual(element.getCodes(), releaseSchema.qualifiers["Q"]);
    assert.strictEqual(releaseSchema.getQualifier("Q", "C"), gamma);
    assert.strictEqual(element.getCodeOrNullByValue("C"), gamma);
    assert.strictEqual(element.getCodeByValue("C"), gamma);
    assert.strictEqual(element.getQualifierDesc("C"), "Gamma");
    assert.strictEqual(releaseSchema.getQualifier("Q", "A"), undefined);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);
    assert.strictEqual(element.getCodeByValue("A").desc, "No code found for A");
    assert.strictEqual(element.getQualifierDesc("A"), null);
  });

  test("should find qualifiers in a brand-new group added directly to qualifiers", () => {
    const { releaseSchema } = makeDirectMutationSchema();
    const newGroupElement = new EdiReleaseSchemaElement(
      { Id: "N01", Desc: "Test element", QualifierRef: "NEW_GROUP" },
      releaseSchema,
    );
    const protoGroupElement = new EdiReleaseSchemaElement(
      { Id: "N02", Desc: "Test element", QualifierRef: "__proto__" },
      releaseSchema,
    );
    const xray = new EdiQualifier("X", "Xray");
    const protoCode = new EdiQualifier("P", "Proto code");

    assert.strictEqual(newGroupElement.getCodes(), null);
    assert.strictEqual(releaseSchema.getQualifier("NEW_GROUP", "X"), undefined);

    releaseSchema.qualifiers["NEW_GROUP"] = [xray];
    releaseSchema.qualifiers["__proto__"] = [protoCode];

    assert.strictEqual(releaseSchema.hasQualifierGroup("NEW_GROUP"), true);
    assert.strictEqual(releaseSchema.hasQualifierGroup("__proto__"), true);
    assert.strictEqual(releaseSchema.getQualifier("NEW_GROUP", "X"), xray);
    assert.strictEqual(newGroupElement.getCodes(), releaseSchema.qualifiers["NEW_GROUP"]);
    assert.strictEqual(newGroupElement.getCodeOrNullByValue("X"), xray);
    assert.strictEqual(newGroupElement.getCodeByValue("X"), xray);
    assert.strictEqual(newGroupElement.getQualifierDesc("X"), "Xray");
    assert.strictEqual(releaseSchema.getQualifier("__proto__", "P"), protoCode);
    assert.strictEqual(protoGroupElement.getCodeOrNullByValue("P"), protoCode);
    assert.strictEqual(protoGroupElement.getQualifierDesc("P"), "Proto code");
  });

  test("should stop finding qualifiers removed via pop() or splice() on the public array", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    const beta = new EdiQualifier("B", "Beta");
    const gamma = new EdiQualifier("C", "Gamma");
    releaseSchema.qualifiers["Q"].push(beta, gamma);
    assert.strictEqual(element.getCodeOrNullByValue("C"), gamma);

    assert.strictEqual(releaseSchema.qualifiers["Q"].pop(), gamma);
    assert.strictEqual(releaseSchema.getQualifier("Q", "C"), undefined);
    assert.strictEqual(element.getCodeOrNullByValue("C"), null);
    assert.strictEqual(element.getQualifierDesc("C"), null);

    releaseSchema.qualifiers["Q"].splice(1, 1);
    assert.deepStrictEqual(element.getCodes()!.map((code) => code.value), ["A"]);
    assert.strictEqual(releaseSchema.getQualifier("Q", "B"), undefined);
    assert.strictEqual(element.getCodeOrNullByValue("B"), null);
    assert.strictEqual(element.getCodeByValue("B").desc, "No code found for B");
    assert.strictEqual(element.getCodeOrNullByValue("A")!.desc, "Alpha");

    releaseSchema.qualifiers["Q"].splice(0, 1);
    assert.strictEqual(element.getCodes()!.length, 0);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);
    assert.strictEqual(element.getQualifierDesc("A"), null);
  });

  test("should not find qualifiers after deleting their group from qualifiers", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    assert.strictEqual(element.getCodeOrNullByValue("A")!.desc, "Alpha");

    delete releaseSchema.qualifiers["Q"];

    assert.strictEqual(releaseSchema.hasQualifierGroup("Q"), false);
    assert.strictEqual(element.getCodes(), null);
    assert.strictEqual(releaseSchema.getQualifier("Q", "A"), undefined);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);
    assert.strictEqual(element.getQualifierDesc("A"), null);
    assert.strictEqual(element.getCodeByValue("A").value, "A");
    assert.strictEqual(element.getCodeByValue("A").desc, "No codes found for X01");
  });

  test("should stay consistent after replacing the whole public qualifiers record", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    const gamma = new EdiQualifier("C", "Gamma");

    releaseSchema.qualifiers = { "Q": [gamma] };

    assert.strictEqual(releaseSchema.getQualifier("Q", "C"), gamma);
    assert.strictEqual(element.getCodeOrNullByValue("C"), gamma);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);

    releaseSchema.addQualifier("Q", "D", "Delta");
    assert.strictEqual(element.getCodeOrNullByValue("D")!.desc, "Delta");
    assert.strictEqual(element.getCodeOrNullByValue("C"), gamma);
  });

  test("should find the new code directly after same-length in-place replacement", () => {
    // Index assignment: query the new code "B" first, without querying "A".
    let ctx = makeDirectMutationSchema();
    const beta = new EdiQualifier("B", "Beta");
    ctx.releaseSchema.qualifiers["Q"][0] = beta;
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "B"), beta);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("B"), beta);
    assert.strictEqual(ctx.element.getCodeByValue("B"), beta);
    assert.strictEqual(ctx.element.getQualifierDesc("B"), "Beta");
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "A"), undefined);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);

    // splice(0, 1, ...) replacement: query the new code "C" first.
    ctx = makeDirectMutationSchema();
    const gamma = new EdiQualifier("C", "Gamma");
    ctx.releaseSchema.qualifiers["Q"].splice(0, 1, gamma);
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "C"), gamma);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C"), gamma);
    assert.strictEqual(ctx.element.getQualifierDesc("C"), "Gamma");
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "A"), undefined);

    // pop() + push(...): query the new code "C" first, "B" is gone.
    ctx = makeDirectMutationSchema({ "Q": { "A": "Alpha", "B": "Beta" } });
    const popped = ctx.element.getCodes()![1];
    const gamma2 = new EdiQualifier("C", "Gamma");
    assert.strictEqual(ctx.releaseSchema.qualifiers["Q"].pop(), popped);
    ctx.releaseSchema.qualifiers["Q"].push(gamma2);
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "C"), gamma2);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C"), gamma2);
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "B"), undefined);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("B"), null);

    // In-place .value mutation: query the new code "A2" first.
    ctx = makeDirectMutationSchema();
    const alpha = ctx.releaseSchema.qualifiers["Q"][0];
    alpha.value = "A2";
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "A2"), alpha);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A2"), alpha);
    assert.strictEqual(ctx.element.getQualifierDesc("A2"), "Alpha");
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "A"), undefined);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);

    // Replacing list[0] with a duplicate of list[1] keeps first-wins.
    ctx = makeDirectMutationSchema({ "Q": { "A": "Alpha", "B": "Beta" } });
    const beta2 = new EdiQualifier("B", "B2");
    ctx.releaseSchema.qualifiers["Q"][0] = beta2;
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "B"), beta2);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("B"), beta2);
    assert.strictEqual(ctx.element.getQualifierDesc("B"), "B2");
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "A"), undefined);

    // Same-value replacement returns the replacement object, not the stale one.
    ctx = makeDirectMutationSchema();
    const replacement = new EdiQualifier("A", "Alpha updated");
    ctx.releaseSchema.qualifiers["Q"][0] = replacement;
    assert.strictEqual(ctx.releaseSchema.getQualifier("Q", "A"), replacement);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), replacement);
    assert.strictEqual(ctx.element.getQualifierDesc("A"), "Alpha updated");
  });

  test("should keep addQualifier consistent after direct qualifiers mutations", () => {
    // After external push.
    let ctx = makeDirectMutationSchema();
    const beta = new EdiQualifier("B", "Beta");
    ctx.releaseSchema.qualifiers["Q"].push(beta);
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A")!.desc, "Alpha");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("B"), beta);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeByValue("C"), ctx.releaseSchema.qualifiers["Q"].at(-1));

    // After external pop.
    ctx = makeDirectMutationSchema({ "Q": { "A": "Alpha", "B": "Beta" } });
    ctx.releaseSchema.qualifiers["Q"].pop();
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("B"), null);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A")!.desc, "Alpha");

    // After external splice removal.
    ctx = makeDirectMutationSchema({ "Q": { "A": "Alpha", "B": "Beta" } });
    ctx.releaseSchema.qualifiers["Q"].splice(1, 1);
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("B"), null);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");

    // After external splice replacement (same length).
    ctx = makeDirectMutationSchema({ "Q": { "A": "Alpha", "B": "Beta" } });
    const zed = new EdiQualifier("Z", "Zed");
    ctx.releaseSchema.qualifiers["Q"].splice(0, 1, zed);
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("Z"), zed);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("B")!.desc, "Beta");

    // After same-length in-place index assignment.
    ctx = makeDirectMutationSchema({ "Q": { "A": "Alpha", "B": "Beta" } });
    const zed2 = new EdiQualifier("Z", "Zed");
    ctx.releaseSchema.qualifiers["Q"][0] = zed2;
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("Z"), zed2);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);

    // After in-place .value mutation.
    ctx = makeDirectMutationSchema();
    ctx.releaseSchema.qualifiers["Q"][0].value = "A2";
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A2")!.desc, "Alpha");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);

    // After reassigning the group array.
    ctx = makeDirectMutationSchema();
    const gamma = new EdiQualifier("C", "Gamma");
    ctx.releaseSchema.qualifiers["Q"] = [gamma];
    ctx.releaseSchema.addQualifier("Q", "D", "Delta");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C"), gamma);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("D")!.desc, "Delta");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);

    // After emptying the group by reassigning [].
    ctx = makeDirectMutationSchema();
    ctx.releaseSchema.qualifiers["Q"] = [];
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.deepStrictEqual(ctx.element.getCodes()!.map((code) => code.value), ["C"]);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);

    // After emptying the group via length = 0.
    ctx = makeDirectMutationSchema();
    ctx.releaseSchema.qualifiers["Q"].length = 0;
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.deepStrictEqual(ctx.element.getCodes()!.map((code) => code.value), ["C"]);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);

    // After deleting the group.
    ctx = makeDirectMutationSchema();
    delete ctx.releaseSchema.qualifiers["Q"];
    ctx.releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.deepStrictEqual(ctx.element.getCodes()!.map((code) => code.value), ["C"]);
    assert.strictEqual(ctx.element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(ctx.element.getCodeOrNullByValue("A"), null);
  });

  test("should stay consistent when a retained assigned array is spliced after assignment", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    const alpha = new EdiQualifier("A", "Alpha assigned");
    const assigned = [alpha];

    releaseSchema.qualifiers["Q"] = assigned;
    assert.strictEqual(releaseSchema.getQualifier("Q", "A"), alpha);
    assert.strictEqual(element.getCodeOrNullByValue("A"), alpha);

    const beta = new EdiQualifier("B", "Beta");
    assigned.splice(0, 1, beta);

    assert.deepStrictEqual(element.getCodes()!.map((code) => code.value), ["B"]);
    assert.strictEqual(releaseSchema.getQualifier("Q", "B"), beta);
    assert.strictEqual(element.getCodeOrNullByValue("B"), beta);
    assert.strictEqual(element.getCodeByValue("B"), beta);
    assert.strictEqual(element.getQualifierDesc("B"), "Beta");
    assert.strictEqual(releaseSchema.getQualifier("Q", "A"), undefined);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);
    assert.strictEqual(element.getQualifierDesc("A"), null);
    assert.strictEqual(element.getCodeByValue("A").desc, "No code found for A");

    // addQualifier still works on the externally owned group.
    releaseSchema.addQualifier("Q", "C", "Gamma");
    assert.strictEqual(element.getCodeOrNullByValue("C")!.desc, "Gamma");
    assert.strictEqual(element.getCodeOrNullByValue("B"), beta);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);
  });

  test("should keep first-wins when a retained assigned array entry is replaced with a duplicate", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    const alpha = new EdiQualifier("A", "Alpha");
    const beta = new EdiQualifier("B", "Beta");
    const assigned = [alpha, beta];

    releaseSchema.qualifiers["Q"] = assigned;
    assert.strictEqual(releaseSchema.getQualifier("Q", "B"), beta);

    const beta2 = new EdiQualifier("B", "B2");
    assigned[0] = beta2;

    assert.strictEqual(releaseSchema.getQualifier("Q", "B"), beta2);
    assert.strictEqual(element.getCodeOrNullByValue("B"), beta2);
    assert.strictEqual(element.getCodeByValue("B"), beta2);
    assert.strictEqual(element.getQualifierDesc("B"), "B2");
    assert.strictEqual(releaseSchema.getQualifier("Q", "A"), undefined);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);
  });

  test("should stay consistent when a retained assigned array is mutated after replacing the whole qualifiers record", () => {
    const { releaseSchema, element } = makeDirectMutationSchema();
    const alpha = new EdiQualifier("A", "Alpha");
    const assigned = [alpha];

    releaseSchema.qualifiers = { "Q": assigned };
    assert.strictEqual(releaseSchema.getQualifier("Q", "A"), alpha);
    assert.strictEqual(element.getCodeOrNullByValue("A"), alpha);

    const beta = new EdiQualifier("B", "Beta");
    assigned[0] = beta;

    assert.strictEqual(releaseSchema.getQualifier("Q", "B"), beta);
    assert.strictEqual(element.getCodeOrNullByValue("B"), beta);
    assert.strictEqual(element.getCodeByValue("B"), beta);
    assert.strictEqual(element.getQualifierDesc("B"), "Beta");
    assert.strictEqual(releaseSchema.getQualifier("Q", "A"), undefined);
    assert.strictEqual(element.getCodeOrNullByValue("A"), null);
    assert.strictEqual(element.getQualifierDesc("A"), null);
    assert.strictEqual(element.getCodeByValue("A").desc, "No code found for A");
  });

});
