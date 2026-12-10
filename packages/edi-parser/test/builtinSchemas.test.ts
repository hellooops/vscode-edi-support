import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";

import { createX12PurchaseOrderWithCustomQualifier } from "./helpers/fixtures";
import { root, schemasModule } from "./helpers/runtime";

const { createParser, DiagnosticErrors } = root as typeof import("../dist");
const { EdiReleaseSchema } = schemasModule as typeof import("../dist/schemas/schemas");
const builtinSchemasModule = require(path.resolve(__dirname, "..", "builtinSchemas")) as typeof import("../dist/builtinSchemas");
const {
  BUILT_IN_SCHEMA_CACHE_MAX_ENTRIES,
  clearBuiltInSchemaCache,
  getBuiltInSchema,
  loadBuiltInSchemaBundle,
} = builtinSchemasModule;

interface FsSpy {
  readCounts: Map<string, number>;
  existsCounts: Map<string, number>;
  restore: () => void;
}

function countCallsEndingWith(counts: Map<string, number>, fragment: string): number {
  let total = 0;
  counts.forEach((count, filePath) => {
    if (filePath.endsWith(fragment)) {
      total += count;
    }
  });
  return total;
}

function spyOnFs(): FsSpy {
  const originalReadFileSync = fs.readFileSync;
  const originalExistsSync = fs.existsSync;
  const readCounts = new Map<string, number>();
  const existsCounts = new Map<string, number>();

  const record = (counts: Map<string, number>, filePath: unknown) => {
    const key = String(filePath);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  };

  (fs as any).readFileSync = (...args: any[]) => {
    record(readCounts, args[0]);
    return (originalReadFileSync as any)(...args);
  };
  (fs as any).existsSync = (...args: any[]) => {
    record(existsCounts, args[0]);
    return (originalExistsSync as any)(...args);
  };

  return {
    readCounts,
    existsCounts,
    restore() {
      (fs as any).readFileSync = originalReadFileSync;
      (fs as any).existsSync = originalExistsSync;
    },
  };
}

suite("edi-parser built-in schema cache", () => {
  let fsSpy: FsSpy | undefined;

  setup(() => {
    clearBuiltInSchemaCache();
    fsSpy = spyOnFs();
  });

  teardown(() => {
    fsSpy?.restore();
    fsSpy = undefined;
    clearBuiltInSchemaCache();
  });

  test("should serve repeated getBuiltInSchema calls from cache without re-reading disk", () => {
    const releaseFragment = path.join("x12", "00401", "00401.json");

    const first = getBuiltInSchema("x12", "00401");
    const second = getBuiltInSchema("x12", "00401");
    const third = getBuiltInSchema("x12", "00401");

    assert.ok(first);
    assert.strictEqual(first!.Release, "00401");
    assert.strictEqual(second, first);
    assert.strictEqual(third, first);
    assert.strictEqual(countCallsEndingWith(fsSpy!.readCounts, releaseFragment), 1);
    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, releaseFragment), 1);
  });

  test("should share cache entries between getBuiltInSchema and loadBuiltInSchemaBundle", () => {
    const releaseFragment = path.join("x12", "00401", "00401.json");
    const versionsFragment = path.join("x12", "00401", "00401_versions.json");
    const request = { ediType: "x12", release: "00401", version: "850" } as const;

    const firstBundle = loadBuiltInSchemaBundle(request);
    const secondBundle = loadBuiltInSchemaBundle(request);
    const releaseSchema = getBuiltInSchema("x12", "00401");

    assert.ok(firstBundle);
    assert.ok(firstBundle!.versionSchema);
    assert.strictEqual(secondBundle!.releaseSchema, firstBundle!.releaseSchema);
    assert.strictEqual(secondBundle!.versionSchema, firstBundle!.versionSchema);
    assert.strictEqual(releaseSchema, firstBundle!.releaseSchema);
    assert.strictEqual(countCallsEndingWith(fsSpy!.readCounts, releaseFragment), 1);
    assert.strictEqual(countCallsEndingWith(fsSpy!.readCounts, versionsFragment), 1);
    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, releaseFragment), 1);
    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, versionsFragment), 1);
  });

  test("should re-read from disk after clearBuiltInSchemaCache", () => {
    const releaseFragment = path.join("x12", "00401", "00401.json");

    const first = getBuiltInSchema("x12", "00401");
    clearBuiltInSchemaCache();
    const second = getBuiltInSchema("x12", "00401");

    assert.ok(first);
    assert.ok(second);
    assert.notStrictEqual(second, first);
    assert.strictEqual(second!.Release, first!.Release);
    assert.strictEqual(countCallsEndingWith(fsSpy!.readCounts, releaseFragment), 2);
  });

  test("should cache negative lookups for missing schema files", () => {
    const missingFragment = path.join("x12", "99999", "99999.json");

    assert.strictEqual(getBuiltInSchema("x12", "99999"), undefined);
    assert.strictEqual(getBuiltInSchema("x12", "99999"), undefined);
    assert.strictEqual(loadBuiltInSchemaBundle({ ediType: "x12", release: "99999", version: "850" }), undefined);
    assert.strictEqual(loadBuiltInSchemaBundle({ ediType: "x12", release: "99999", version: "850" }), undefined);

    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, missingFragment), 1);
    assert.strictEqual(countCallsEndingWith(fsSpy!.readCounts, missingFragment), 0);

    clearBuiltInSchemaCache();

    assert.strictEqual(getBuiltInSchema("x12", "99999"), undefined);
    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, missingFragment), 2);
  });

  test("should evict the least-recently-used entry when capacity is exceeded", () => {
    const capacity = BUILT_IN_SCHEMA_CACHE_MAX_ENTRIES;
    assert.ok(Number.isInteger(capacity) && capacity > 1);
    const releaseFragment = path.join("x12", "00401", "00401.json");

    const first = getBuiltInSchema("x12", "00401");
    assert.ok(first);

    // Fill the remaining capacity with missing-release (negative) entries,
    // leaving the 00401 entry as the least-recently-used one.
    for (let i = 0; i < capacity - 1; i++) {
      assert.strictEqual(getBuiltInSchema("x12", `9900${String(i).padStart(2, "0")}`), undefined);
    }
    assert.strictEqual(countCallsEndingWith(fsSpy!.readCounts, releaseFragment), 1);

    // One distinct entry beyond capacity evicts the LRU entry (00401).
    assert.strictEqual(getBuiltInSchema("x12", "990099"), undefined);

    const second = getBuiltInSchema("x12", "00401");
    assert.ok(second);
    assert.notStrictEqual(second, first);
    assert.strictEqual(second!.Release, "00401");
    assert.strictEqual(countCallsEndingWith(fsSpy!.readCounts, releaseFragment), 2);
  });

  test("should refresh recency on cache hit so the touched entry survives eviction", () => {
    const capacity = BUILT_IN_SCHEMA_CACHE_MAX_ENTRIES;
    const missingReleases = Array.from({ length: capacity }, (_, i) => `9800${String(i).padStart(2, "0")}`);
    const fragmentFor = (release: string) => path.join("x12", release, `${release}.json`);

    for (const release of missingReleases) {
      assert.strictEqual(getBuiltInSchema("x12", release), undefined);
    }
    for (const release of missingReleases) {
      assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, fragmentFor(release)), 1);
    }

    // Touching the oldest entry makes it most-recently-used.
    assert.strictEqual(getBuiltInSchema("x12", missingReleases[0]), undefined);
    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, fragmentFor(missingReleases[0])), 1);

    // The next distinct entry must therefore evict the second-oldest entry.
    assert.strictEqual(getBuiltInSchema("x12", "980099"), undefined);

    assert.strictEqual(getBuiltInSchema("x12", missingReleases[0]), undefined);
    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, fragmentFor(missingReleases[0])), 1);

    assert.strictEqual(getBuiltInSchema("x12", missingReleases[1]), undefined);
    assert.strictEqual(countCallsEndingWith(fsSpy!.existsCounts, fragmentFor(missingReleases[1])), 2);
  });

  test("should not pollute the cached raw schema with custom qualifiers from ParserOptions.customSchemas", async () => {
    const documentWithCustomQualifier = createX12PurchaseOrderWithCustomQualifier();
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

    const withCustomDocument = await createParser(documentWithCustomQualifier, { customSchemas })?.parse();
    assert.ok(withCustomDocument);
    assert.deepStrictEqual(
      withCustomDocument.getErrors().filter((error) => error.code === DiagnosticErrors.QUALIFIER_INVALID_CODE),
      [],
    );

    // The cached raw schema must not have gained the custom qualifier.
    const cachedRaw = getBuiltInSchema("x12", "00401") as any;
    assert.ok(cachedRaw);
    assert.strictEqual(cachedRaw.Qualifiers["Date/Time Qualifier"].ZZ, undefined);

    // A subsequent parse without customSchemas therefore rejects ZZ again.
    const withoutCustomDocument = await createParser(documentWithCustomQualifier)?.parse();
    assert.ok(withoutCustomDocument);
    const qualifierErrors = withoutCustomDocument.getErrors()
      .filter((error) => error.code === DiagnosticErrors.QUALIFIER_INVALID_CODE);
    assert.ok(qualifierErrors.length > 0);

    // addQualifier() mutates only the EdiReleaseSchema wrapper, never the raw schema.
    const releaseSchema = new EdiReleaseSchema(cachedRaw);
    releaseSchema.addQualifier("Date/Time Qualifier", "ZZ", "Custom date qualifier");
    assert.strictEqual(cachedRaw.Qualifiers["Date/Time Qualifier"].ZZ, undefined);
    assert.strictEqual(getBuiltInSchema("x12", "00401"), cachedRaw);
  });

  test("should deep-freeze cached built-in schemas returned to callers", () => {
    const schema = getBuiltInSchema("x12", "00401") as any;
    const bundle = loadBuiltInSchemaBundle({ ediType: "x12", release: "00401", version: "850" }) as any;

    assert.ok(schema);
    assert.ok(bundle?.versionSchema);
    assert.strictEqual(bundle.releaseSchema, schema);

    assert.ok(Object.isFrozen(schema));
    assert.ok(Object.isFrozen(schema.Qualifiers));
    assert.ok(Object.isFrozen(schema.Segments));
    assert.ok(Object.isFrozen(bundle.versionSchema));
    assert.ok(Object.isFrozen(bundle.versionSchema.TransactionSet));
    assert.ok(Object.isFrozen(bundle.versionSchema.TransactionSet[0]));

    const qualifierCodes = schema.Qualifiers[Object.keys(schema.Qualifiers)[0]];
    const qualifierCode = Object.keys(qualifierCodes)[0];
    assert.ok(Object.isFrozen(qualifierCodes));

    const segment = Object.values(schema.Segments).find(
      (candidate: any) => Array.isArray(candidate.Elements) && candidate.Elements.length > 0,
    ) as any;
    assert.ok(segment);
    assert.ok(Object.isFrozen(segment));
    assert.ok(Object.isFrozen(segment.Elements));
    assert.ok(Object.isFrozen(segment.Elements[0]));

    assert.throws(() => { schema.Release = "99999"; }, TypeError);
    assert.throws(() => { qualifierCodes[qualifierCode] = "mutated"; }, TypeError);
    assert.throws(() => { segment.Mutated = true; }, TypeError);
    assert.throws(() => { segment.Elements[0].Desc = "mutated"; }, TypeError);
    assert.throws(() => { bundle.versionSchema.TransactionSet.push({ Id: "XX" }); }, TypeError);

    // The shared cache entry must be untouched by the attempted mutations.
    assert.strictEqual(schema.Release, "00401");
    assert.strictEqual(getBuiltInSchema("x12", "00401"), schema);
    assert.strictEqual(loadBuiltInSchemaBundle({ ediType: "x12", release: "00401", version: "850" })?.releaseSchema, schema);
  });
});
