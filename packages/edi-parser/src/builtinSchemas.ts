import * as fs from "fs";
import * as path from "path";
import type { SchemaLoadResult, SchemaResolverRequest } from "./options";
import type { RawReleaseSchema, RawVersionSchema, RawVersionSchemaIndex } from "./schemas/rawTypes";

export const BUILT_IN_SCHEMA_CACHE_MAX_ENTRIES = 20;

// Cached values are deep-frozen on insertion, so external callers that
// receive the shared object from getBuiltInSchema/loadBuiltInSchemaBundle
// cannot silently mutate and poison the cache. Internal callers already
// treat them as read-only: EdiReleaseSchema/EdiVersionSchema copy fields
// into new wrapper objects and addQualifier() mutates only the wrapper's
// own `qualifiers`, never the raw schema, so sharing one parsed object
// across parses is safe.
// Negative results (null) are cached too, so repeated lookups for unsupported
// releases do not repeatedly hit the disk. Map insertion order is recency:
// hits are re-inserted as most-recently-used, overflow evicts the oldest key.
const builtInSchemaJsonCache = new Map<string, unknown | null>();

export function clearBuiltInSchemaCache(): void {
  builtInSchemaJsonCache.clear();
}

function setBuiltInSchemaCacheEntry(cacheKey: string, value: unknown | null): void {
  if (builtInSchemaJsonCache.has(cacheKey)) {
    builtInSchemaJsonCache.delete(cacheKey);
  }
  builtInSchemaJsonCache.set(cacheKey, value);

  while (builtInSchemaJsonCache.size > BUILT_IN_SCHEMA_CACHE_MAX_ENTRIES) {
    const oldestKey = builtInSchemaJsonCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    builtInSchemaJsonCache.delete(oldestKey);
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

function readJsonFile<T>(filePath: string): T | undefined {
  const cacheKey = path.resolve(filePath);

  if (builtInSchemaJsonCache.has(cacheKey)) {
    const cached = builtInSchemaJsonCache.get(cacheKey) ?? null;
    builtInSchemaJsonCache.delete(cacheKey);
    builtInSchemaJsonCache.set(cacheKey, cached);
    return cached === null ? undefined : (cached as T);
  }

  if (!fs.existsSync(cacheKey)) {
    setBuiltInSchemaCacheEntry(cacheKey, null);
    return undefined;
  }

  const parsed = deepFreeze(JSON.parse(fs.readFileSync(cacheKey, "utf8")) as T);
  setBuiltInSchemaCacheEntry(cacheKey, parsed);
  return parsed;
}

export function getBuiltInSchema(ediType: "x12" | "edifact" | "vda" | "unknown", release: string): RawReleaseSchema | undefined {
  if (ediType === "unknown") {
    return undefined;
  }

  return readJsonFile<RawReleaseSchema>(path.resolve(__dirname, "schemas", ediType, release, `${release}.json`));
}

export function loadBuiltInSchemaBundle(request: SchemaResolverRequest): SchemaLoadResult | undefined {
  if (request.ediType === "unknown") {
    return undefined;
  }

  const schemaDirectory = path.resolve(__dirname, "schemas", request.ediType, request.release);
  const releaseSchema = readJsonFile<RawReleaseSchema>(path.join(schemaDirectory, `${request.release}.json`));
  if (!releaseSchema) {
    return undefined;
  }

  if (!request.version) {
    return {
      releaseSchema
    };
  }

  const versionIndex = readJsonFile<RawVersionSchemaIndex>(path.join(schemaDirectory, `${request.release}_versions.json`));
  const versionKey = `${request.release}_${request.version}`;
  const versionSchema: RawVersionSchema | undefined = versionIndex?.DocumentTypes?.[versionKey];
  if (!versionSchema) {
    return undefined;
  }

  return {
    releaseSchema,
    versionSchema
  };
}
