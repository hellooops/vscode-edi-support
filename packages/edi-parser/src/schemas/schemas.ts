import MessageInfo from "../interfaces/messageInfo";
import { d96a_message_infos } from "./edifact_d96a_meta";
import { r00401_message_infos } from "./x12_00401_meta";
import type {
  RawReleaseSchema,
  RawReleaseSchemaElement,
  RawReleaseSchemaSegment,
  RawVersionSchema,
  RawVersionSchemaTransactionSet,
} from "./rawTypes";

export class EdiSchema {
  public ediReleaseSchema: EdiReleaseSchema;
  public ediVersionSchema?: EdiVersionSchema;

  constructor(rawReleaseSchema: RawReleaseSchema, rawVersionSchema?: RawVersionSchema) {
    this.ediReleaseSchema = new EdiReleaseSchema(rawReleaseSchema);
    if (rawVersionSchema) {
      this.ediVersionSchema = new EdiVersionSchema(rawVersionSchema);
    }
  }
}

// Bumped whenever any EdiQualifier.value is mutated in place, so cached
// qualifier indexes can detect such mutations with one integer comparison.
let qualifierValueMutationVersion = 0;

export class EdiQualifier {
  public declare value: string;
  public desc: string;

  constructor(value: string, desc: string) {
    // Own enumerable accessor (initialized without bumping the mutation
    // version) keeps the previous own-property shape while counting
    // later in-place value mutations.
    let _value = value;
    Object.defineProperty(this, "value", {
      enumerable: true,
      configurable: true,
      get: () => _value,
      set: (newValue: string) => {
        if (newValue !== _value) {
          _value = newValue;
          qualifierValueMutationVersion++;
        }
      },
    });
    this.desc = desc;
  }

  getEscapedDesc() : string {
    return this.desc.replace(/"/g, `\\"`);
  }
}

export class EdiReleaseSchema {
  private _rawSchema: RawReleaseSchema;

  public release: string;
  public qualifiers: Record<string, EdiQualifier[]>;
  private qualifiersProxy: Record<string, EdiQualifier[]>;
  // Groups whose array was supplied by a consumer: the consumer may retain
  // the raw array and mutate it bypassing the Proxy, so cached lookups for
  // these groups would go stale.
  private externallyOwnedQualifierGroups: Set<string>;
  private _assigningQualifierInternally: boolean;
  // Raw (unproxied) group arrays backing the public qualifiers Proxy.
  private _rawQualifierLists: Map<string, EdiQualifier[]>;
  private _qualifierListProxies: WeakMap<EdiQualifier[], EdiQualifier[]>;
  private _qualifierListRaws: WeakMap<object, EdiQualifier[]>;
  // Cached lookup per group, validated against the public (mutable) qualifiers
  // array and the EdiQualifier value-mutation version on every lookup.
  private qualifierMap: Map<string, {
    list: EdiQualifier[];
    length: number;
    byValue: Map<string, EdiQualifier>;
    indexByValue: Map<string, number>;
    valueMutationVersion: number;
  }>;
  public segments: Record<string, EdiReleaseSchemaSegment>;
  constructor (raw: RawReleaseSchema) {
    this._rawSchema = raw;
    this.release = raw.Release;
    this._rawQualifierLists = new Map();
    this._qualifierListProxies = new WeakMap();
    this._qualifierListRaws = new WeakMap();
    this.qualifierMap = new Map();
    this.externallyOwnedQualifierGroups = new Set();
    this._assigningQualifierInternally = false;
    // Null-prototype target so group names like "toString"/"__proto__" cannot
    // collide with Object.prototype. The Proxy invalidates the cached index
    // for a group whenever its array is assigned or deleted through it.
    const qualifiersTarget = Object.create(null) as Record<string, EdiQualifier[]>;
    const qualifiersProxy = new Proxy(qualifiersTarget, {
      set: (_target, property, value) => {
        if (typeof property !== "string") {
          return Reflect.set(_target, property, value);
        }
        this.qualifierMap.delete(property);
        if (this._assigningQualifierInternally) {
          this.externallyOwnedQualifierGroups.delete(property);
        } else {
          this.externallyOwnedQualifierGroups.add(property);
        }
        if (Array.isArray(value)) {
          const rawList = this.unwrapQualifierList(value as EdiQualifier[]);
          this._rawQualifierLists.set(property, rawList);
          return Reflect.set(_target, property, this.wrapQualifierList(rawList));
        }
        this._rawQualifierLists.delete(property);
        return Reflect.set(_target, property, value);
      },
      deleteProperty: (_target, property) => {
        if (typeof property === "string") {
          this.qualifierMap.delete(property);
          this._rawQualifierLists.delete(property);
          this.externallyOwnedQualifierGroups.delete(property);
        }
        return Reflect.deleteProperty(_target, property);
      },
      defineProperty: (_target, property, descriptor) => {
        if (typeof property !== "string") {
          return Reflect.defineProperty(_target, property, descriptor);
        }
        this.qualifierMap.delete(property);
        if (this._assigningQualifierInternally) {
          this.externallyOwnedQualifierGroups.delete(property);
        } else {
          this.externallyOwnedQualifierGroups.add(property);
        }
        if ("value" in descriptor && Array.isArray(descriptor.value)) {
          const rawList = this.unwrapQualifierList(descriptor.value as EdiQualifier[]);
          this._rawQualifierLists.set(property, rawList);
          descriptor = { ...descriptor, value: this.wrapQualifierList(rawList) };
        } else {
          this._rawQualifierLists.delete(property);
        }
        return Reflect.defineProperty(_target, property, descriptor);
      },
    });
    this.qualifiersProxy = qualifiersProxy;
    this.qualifiers = qualifiersProxy;
    if (raw.Qualifiers) {
      for (const qualifierName of Object.keys(raw.Qualifiers)) {
        const qualifier = raw.Qualifiers[qualifierName];
        Object.keys(qualifier).forEach(qualifierKey => {
          this.addQualifier(qualifierName, qualifierKey, qualifier[qualifierKey]);
        });
      }
    }
    this.segments = {};
    if (raw.Segments) {
      for (let segmentName in raw.Segments) {
        this.segments[segmentName] = new EdiReleaseSchemaSegment(raw.Segments[segmentName], this);
      }
    }
  }

  public getSegment(name: string) : EdiReleaseSchemaSegment | undefined {
    return this.segments[name];
  }

  private wrapQualifierList(list: EdiQualifier[]): EdiQualifier[] {
    const existing = this._qualifierListProxies.get(list);
    if (existing) {
      return existing;
    }
    // Any write through the public array invalidates every group sharing
    // this raw list (the same array may be assigned to several groups).
    const invalidate = () => {
      for (const [name, rawList] of this._rawQualifierLists) {
        if (rawList === list) {
          this.qualifierMap.delete(name);
        }
      }
    };
    const proxy = new Proxy(list, {
      set: (target, property, value) => {
        invalidate();
        return Reflect.set(target, property, value);
      },
      deleteProperty: (target, property) => {
        invalidate();
        return Reflect.deleteProperty(target, property);
      },
      defineProperty: (target, property, descriptor) => {
        invalidate();
        return Reflect.defineProperty(target, property, descriptor);
      },
    }) as EdiQualifier[];
    this._qualifierListProxies.set(list, proxy);
    this._qualifierListRaws.set(proxy, list);
    return proxy;
  }

  private unwrapQualifierList(list: EdiQualifier[]): EdiQualifier[] {
    return this._qualifierListRaws.get(list) ?? list;
  }

  private getRawQualifierList(name: string): EdiQualifier[] | undefined {
    if (!Object.prototype.hasOwnProperty.call(this.qualifiers, name)) {
      return undefined;
    }
    const publicList = this.qualifiers[name];
    if (!Array.isArray(publicList)) {
      this._rawQualifierLists.delete(name);
      this.qualifierMap.delete(name);
      return undefined;
    }
    // Adopt the currently exposed array if the whole qualifiers record was
    // replaced outside the Proxy, so lookups never read a stale raw list.
    const unwrapped = this.unwrapQualifierList(publicList);
    if (this._rawQualifierLists.get(name) !== unwrapped) {
      this._rawQualifierLists.set(name, unwrapped);
      this.qualifierMap.delete(name);
    }
    return unwrapped;
  }

  private buildQualifierEntry(list: EdiQualifier[]) {
    const byValue = new Map<string, EdiQualifier>();
    const indexByValue = new Map<string, number>();
    for (let i = 0; i < list.length; i++) {
      const qualifier = list[i];
      // First entry wins, matching the previous Array.find semantics for duplicate codes.
      if (qualifier && !byValue.has(qualifier.value)) {
        byValue.set(qualifier.value, qualifier);
        indexByValue.set(qualifier.value, i);
      }
    }
    return { list, length: list.length, byValue, indexByValue, valueMutationVersion: qualifierValueMutationVersion };
  }

  private assignQualifierListInternally(name: string, list: EdiQualifier[]) {
    this._assigningQualifierInternally = true;
    try {
      this.qualifiers[name] = list;
    } finally {
      this._assigningQualifierInternally = false;
    }
  }

  private isExternallyOwnedQualifierGroup(name: string): boolean {
    return this.qualifiers !== this.qualifiersProxy || this.externallyOwnedQualifierGroups.has(name);
  }

  public addQualifier(name: string, value: string, desc: string) {
    if (!Object.prototype.hasOwnProperty.call(this.qualifiers, name)) {
      this.assignQualifierListInternally(name, []);
    }

    let list = this.getRawQualifierList(name);
    if (!list) {
      this.assignQualifierListInternally(name, []);
      list = this.getRawQualifierList(name)!;
    }

    const externallyOwned = this.isExternallyOwnedQualifierGroup(name);
    const entry = this.qualifierMap.get(name);
    const cacheCurrent = !!entry
      && entry.list === list
      && entry.length === list.length
      && entry.valueMutationVersion === qualifierValueMutationVersion;
    const wasEmpty = list.length === 0;

    const qualifier = new EdiQualifier(value, desc);
    // Push to the raw array directly so the invalidating Proxy is bypassed
    // and a current cache can be updated incrementally in O(1).
    list.push(qualifier);

    if (externallyOwned) {
      this.qualifierMap.delete(name);
    } else if (cacheCurrent && entry) {
      entry.length = list.length;
      entry.valueMutationVersion = qualifierValueMutationVersion;
      if (!entry.byValue.has(value)) {
        entry.byValue.set(value, qualifier);
        entry.indexByValue.set(value, list.length - 1);
      }
    } else if (wasEmpty) {
      this.qualifierMap.set(name, this.buildQualifierEntry(list));
    } else {
      // List was mutated directly (or never indexed): drop the stale cache
      // so the next getQualifier() rebuilds it from the full list.
      this.qualifierMap.delete(name);
    }
  }

  public getQualifier(name: string, value: string): EdiQualifier | undefined {
    if (!Object.prototype.hasOwnProperty.call(this.qualifiers, name)) {
      this.qualifierMap.delete(name);
      this._rawQualifierLists.delete(name);
      this.externallyOwnedQualifierGroups.delete(name);
      return undefined;
    }

    const list = this.getRawQualifierList(name);
    if (!list) {
      this.qualifierMap.delete(name);
      return undefined;
    }

    if (this.isExternallyOwnedQualifierGroup(name)) {
      // The consumer may hold the raw array and mutate it without going
      // through the Proxy, so no cached index can be trusted for this group.
      this.qualifierMap.delete(name);
      return list.find((q) => q?.value === value);
    }

    let entry = this.qualifierMap.get(name);
    if (!entry
      || entry.list !== list
      || entry.length !== list.length
      || entry.valueMutationVersion !== qualifierValueMutationVersion) {
      entry = this.buildQualifierEntry(list);
      this.qualifierMap.set(name, entry);
    }

    const found = entry.byValue.get(value);
    if (!found) {
      return undefined;
    }

    const index = entry.indexByValue.get(value);
    if (found.value !== value || index === undefined || list[index] !== found) {
      // Defensive rebuild for mutations that bypassed the Proxy (e.g. via a
      // retained raw array reference).
      entry = this.buildQualifierEntry(list);
      this.qualifierMap.set(name, entry);
      return entry.byValue.get(value);
    }

    return found;
  }

  public hasQualifierGroup(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.qualifiers, name);
  }

  public clone() {
    return new EdiReleaseSchema(this._rawSchema);
  }
}

export class EdiReleaseSchemaElement {
  public _schema?: EdiReleaseSchema;
  public id: string;
  public desc: string;
  public dataType: string;
  public required: boolean;
  public minLength?: number;
  public maxLength?: number;
  public qualifierRef: string;
  public definition: string;
  public components: EdiReleaseSchemaElement[];
  public length?: number;  // VDA

  public mock: boolean;

  constructor(raw: RawReleaseSchemaElement, schema: EdiReleaseSchema | undefined) {
    this.id = raw.Id;
    this.desc = raw.Desc;
    this.dataType = raw.DataType ?? "";
    this.required = raw.Required ?? false;
    this.minLength = raw.MinLength;
    this.maxLength = raw.MaxLength;
    this.qualifierRef = raw.QualifierRef ?? "";
    this.definition = raw.Definition ?? "";
    this.length = raw.Length;
    this.components = raw.Components?.map((e) => new EdiReleaseSchemaElement(e, schema)) ?? [];
    this._schema = schema;
    this.mock = !!raw.mock;
  }

  public isComposite() : boolean {
    return this.components?.length > 0;
  }

  public getCodes() : EdiQualifier[] | null {
    const schema = this._schema;
    if (!this.qualifierRef || !schema?.qualifiers || !Object.prototype.hasOwnProperty.call(schema.qualifiers, this.qualifierRef)) {
      return null;
    }

    return schema.qualifiers[this.qualifierRef];
  }

  public getCodeByValue(value: string): EdiQualifier {
    const schema = this._schema;
    if (!this.qualifierRef || !schema?.qualifiers || !Object.prototype.hasOwnProperty.call(schema.qualifiers, this.qualifierRef)) {
      return new EdiQualifier(value, `No codes found for ${this.id}`);
    }

    const code = schema.getQualifier(this.qualifierRef, value);
    if (!code) {
      return new EdiQualifier(value, `No code found for ${value}`);
    }

    return code;
  }

  public getCodeOrNullByValue(value: string): EdiQualifier | null {
    const schema = this._schema;
    if (!this.qualifierRef || !schema?.qualifiers || !Object.prototype.hasOwnProperty.call(schema.qualifiers, this.qualifierRef)) {
      return null;
    }

    return schema.getQualifier(this.qualifierRef, value) ?? null;
  }

  public getQualifierDesc(code: string) : string | null {
    const schema = this._schema;
    if (!this.qualifierRef || !schema?.qualifiers || !Object.prototype.hasOwnProperty.call(schema.qualifiers, this.qualifierRef)) {
      return null;
    }

    return schema.getQualifier(this.qualifierRef, code)?.desc ?? null;
  }
}

export class EdiReleaseSchemaSegment {
  private _schema?: EdiReleaseSchema;
  public desc: string;
  public purpose: string;
  public elements: EdiReleaseSchemaElement[];
  public raw: RawReleaseSchemaSegment;

  public mock: boolean;
  // EDIFACT
  public static UNA: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Delimiter String Advice",
    Elements: [
      { Id: "UNA01", Required: true, MinLength: 1, MaxLength: 1, Desc: "Sub-element delimiter", Definition: "Sub-element delimiter", mock: true },
      { Id: "UNA02", Required: true, MinLength: 1, MaxLength: 1, Desc: "Data element delimiter", Definition: "Data element delimiter", mock: true },
      { Id: "UNA03", Required: true, MinLength: 1, MaxLength: 1, Desc: "Decimal point indicator", Definition: "Decimal point indicator", mock: true },
      { Id: "UNA04", Required: true, MinLength: 1, MaxLength: 1, Desc: "Release character", Definition: "Release character", mock: true },
      { Id: "UNA05", Required: true, MinLength: 1, MaxLength: 1, Desc: "Space", Definition: "Space", mock: true },
      // { Id: "UNA06", Required: true, MinLength: 1, MaxLength: 1, Desc: "Segment terminator" },  // This is supposed to be the segment separator, not including in the elements
    ],
    Purpose: "To start, identify and specify an interchange.",
    mock: true
  }, undefined);
  public static UNB: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Interchange header",
    Elements: [
      {
        Id: "S001",
        Desc: "Syntax identifier",
        Required: true,
        Definition: "Identification of the agency controlling the syntax and indication of syntax level.",
        Components: [
          { Id: "0001", Desc: "Syntax identifier", DataType: "AN", Required: true, MinLength: 4, MaxLength: 4, Definition: "Coded identification of the agency controlling a syntax and syntax level used in an interchange.", mock: true, QualifierRef: "Syntax identifier" },
          { Id: "0002", Desc: "Syntax version number", DataType: "N", Required: true, MinLength: 1, MaxLength: 1, Definition: "Version number of the syntax identified in the syntax identifier (0001)", mock: true, QualifierRef: "Syntax version number" },
        ],
        mock: true
      },
      {
        Id: "S002",
        Desc: "Interchange sender",
        Required: true,
        Definition: "Identification of the sender of the interchange.",
        Components: [
          { Id: "0004", Desc: "Sender identification", DataType: "AN", Required: true, MinLength: 1, MaxLength: 35, Definition: "Name or coded representation of the sender of a data interchange.", mock: true },
          { Id: "0007", Desc: "Partner identification code qualifier", DataType: "AN", Required: false, MinLength: 1, MaxLength: 4, Definition: "Qualifier referring to the source of codes for the identifiers of interchanging partners.", mock: true, QualifierRef: "Identification code qualifier" },
          { Id: "0008", Desc: "Address for reverse routing", DataType: "AN", Required: false, MinLength: 1, MaxLength: 14, Definition: "Address specified by the sender of an interchange to be included by the recipient in the response interchanges to facilitate internal routing.", mock: true },
        ],
        mock: true
      },
      {
        Id: "S003",
        Desc: "Interchange recipient",
        Required: true,
        Definition: "Identification of the recipient of the interchange.",
        Components: [
          { Id: "0010", Desc: "Recipient identification", DataType: "AN", Required: true, MinLength: 1, MaxLength: 35, Definition: "Name or coded representation of the recipient of a data interchange.", mock: true },
          { Id: "0007", Desc: "Partner identification code qualifier", DataType: "AN", Required: false, MinLength: 1, MaxLength: 4, Definition: "Qualifier referring to the source of codes for the identifiers of interchanging partners.", mock: true, QualifierRef: "Identification code qualifier" },
          { Id: "0014", Desc: "Routing address", DataType: "AN", Required: false, MinLength: 1, MaxLength: 14, Definition: "Address specified by the recipient of an interchange to be included by the sender and used by the recipient for routing of received interchanges inside his organization.", mock: true },
        ],
        mock: true
      },
      {
        Id: "S004",
        Desc: "Date/time of preparation",
        Required: true,
        Definition: "Date and time of preparation of the interchange.",
        Components: [
          { Id: "0017", Desc: "Date of preparation", DataType: "N", Required: true, MinLength: 6, MaxLength: 6, Definition: "Local date when an interchange or a functional group was prepared.", mock: true },
          { Id: "0019", Desc: "Time of preparation", DataType: "N", Required: false, MinLength: 4, MaxLength: 4, Definition: "Local time of day when an interchange or a functional group was prepared.", mock: true },
        ],
        mock: true
      },
      { Id: "0020", Desc: "Interchange control reference", DataType: "AN", Required: true, MinLength: 1, MaxLength: 14, Definition: "Unique reference assigned by the sender to an interchange.", mock: true },
      {
        Id: "S005",
        Desc: "Recipient's reference, password",
        Required: false,
        Definition: "Reference or password as agreed between the communicating partners.",
        Components: [
          { Id: "0022", Desc: "Recipient's reference/password", DataType: "AN", Required: true, MinLength: 1, MaxLength: 14, Definition: "Unique reference assigned by the recipient to the data interchange or a password to the recipient's system or to a third party network as specified in the partners interchange agreement.", mock: true },
          { Id: "0025", Desc: "Recipient's reference/password qualifier", DataType: "AN", Required: false, MinLength: 2, MaxLength: 2, Definition: "Qualifier for the recipient's reference or password.", mock: true, QualifierRef: "Recipient reference/password qualifier" },
        ],
        mock: true
      },
      { Id: "0026", Desc: "Application reference", DataType: "AN", Required: false, MinLength: 1, MaxLength: 14, Definition: "Identification of the application area assigned by the sender, to which the messages in the interchange relate e.g. the message identifier if all the messages in the interchange are of the same type.", mock: true },
      { Id: "0029", Desc: "Processing priority code", DataType: "AN", Required: false, MinLength: 1, MaxLength: 1, Definition: "Code determined by the sender requesting processing priority for the interchange.", mock: true, QualifierRef: "Processing priority code" },
      { Id: "0031", Desc: "Acknowledgement request", DataType: "N", Required: false, MinLength: 1, MaxLength: 1, Definition: "Code determined by the sender for acknowledgement of the interchange.", mock: true, QualifierRef: "Acknowledgement request" },
      { Id: "0032", Desc: "Communications agreement ID", DataType: "AN", Required: false, MinLength: 1, MaxLength: 35, Definition: "Identification by name or code of the type of agreement under which the interchange takes place.", mock: true },
      { Id: "0035", Desc: "Test indicator", DataType: "N", Required: false, MinLength: 1, MaxLength: 1, Definition: "Indication that the interchange is a test.", mock: true, QualifierRef: "Test indicator" },
    ],
    Purpose: "To start, identify and specify an interchange.",
    mock: true
  }, new EdiReleaseSchema({
    "Release": "_service",
    "Qualifiers": {
      "Syntax identifier": {
        "UNOA": "UN/ECE level A: As defined in the basic code table of ISO 646 with the exceptions of lower case letters, alternative graphic character allocations and national or application-oriented graphic character allocations.",
        "UNOB": "UN/ECE level B: As defined in the basic code table of ISO 646 with the exceptions of alternative graphic character allocations and national or application-oriented graphic character allocations.",
        "UNOC": "UN/ECE level C: As defined in ISO/IEC 8859-1 : Information technology - Part 1: Latin alphabet No. 1.",
        "UNOD": "UN/ECE level D: As defined in ISO/IEC 8859-2 : Information technology - Part 2: Latin alphabet No. 2.",
        "UNOE": "UN/ECE level E: As defined in ISO/IEC 8859-5 : Information technology - Part 5: Latin/Cyrillic alphabet.",
        "UNOF": "UN/ECE level F: As defined in ISO 8859-7 : Information processing - Part 7: Latin/Greek alphabet.",
        "UNOL": "UN/ECE level L: As defined in ISO/IEC 8859-15 : Information technology - Part 15: Latin alphabet No. 9.",
        "UNOW": "UN/ECE level W: ISO 10646-1 octet with code extension technique to support UTF-8 (UCS Transformation Format, 8 bit) encoding.",
      },
      "Syntax version number": {
        "1": "Version 1: ISO 9735:1988.",
        "2": "Version 2: ISO 9735:1990.",
        "3": "Version 3: ISO 9735 Amendment 1:1992.",
        "4": "Version 4: ISO 9735:1998.",
        "X": "ISO 9735-11 profile: constrained syntax based on Version 4 (ISO 9735:1998)."
      },
      "Identification code qualifier": {
        "1": "DUNS (Data Universal Numbering System)",
        "4": "IATA (International Air Transport Association)",
        "5": "INSEE (Institut National de la Statistique et des Etudes Economiques) - SIRET",
        "8": "UCC Communications ID (Uniform Code Council Communications Identifier)",
        "9": "DUNS (Data Universal Numbering System) with 4 digit suffix",
        "12": "Telephone number",
        "14": "GS1",
        "18": "AIAG (Automotive Industry Action Group)",
        "22": "INSEE (Institut National de la Statistique et des Etudes Economiques) - SIREN",
        "30": "ISO 6523: Organization identification",
        "31": "DIN (Deutsches Institut fuer Normung)",
        "33": "BfA (Bundesversicherungsanstalt fuer Angestellte)",
        "34": "National Statistical Agency",
        "51": "GEIS (General Electric Information Services)",
        "52": "INS (IBM Network Services)",
        "53": "Datenzentrale des Einzelhandels",
        "54": "Bundesverband der Deutschen Baustoffhaendler",
        "55": "Bank identifier code",
        "57": "KTNet (Korea Trade Network Services)",
        "58": "UPU (Universal Postal Union)",
        "59": "ODETTE (Organization for Data Exchange through Tele-Transmission in Europe)",
        "61": "SCAC (Standard Carrier Alpha Code)",
        "63": "ECA (Electronic Commerce Australia)",
        "65": "TELEBOX 400 (Deutsche Telekom)",
        "80": "NHS (National Health Service)",
        "82": "Statens Teleforvaltning",
        "84": "Athens Chamber of Commerce",
        "85": "Swiss Chamber of Commerce",
        "86": "US Council for International Business",
        "87": "National Federation of Chambers of Commerce and Industry",
        "89": "Association of British Chambers of Commerce",
        "90": "SITA (Societe Internationale de Telecommunications Aeronautiques)",
        "91": "Assigned by seller or seller's agent",
        "92": "Assigned by buyer or buyer's agent",
        "103": "TW, Trade-van",
        "128": "CH, BCNR (Swiss Clearing Bank Number)",
        "129": "CH, BPI (Swiss Business Partner Identification)",
        "144": "US, DoDAAC (Department of Defense Activity Address Code)",
        "145": "FR, DGCP (Direction Generale de la Comptabilite Publique)",
        "146": "FR, DGI (Direction Generale des Impots)",
        "147": "JP, JIPDEC/ECPC (Japan Information Processing Development Corporation / Electronic Commerce Promotion Center)",
        "148": "ITU (International Telecommunications Union) Data Network Identification Code (DNIC)",
        "500": "DE, BDEW (Bundesverband der Energie- und Wasserwirtschaft e.V.)",
        "501": "EASEE-gas (European Association for the Streamlining of Energy Exchange) ",
        "502": "DE, DVGW (Deutsche Vereinigung des Gas- und Wasserfaches e.V.)",
        "Z01": "Vehicle registration number",
        "ZZZ": "Mutually defined"
      },
      "Recipient reference/password qualifier": {
        "AA": "Reference",
        "AB": "Password"
      },
      "Processing priority code": {
        "A": "Highest priority"
      },
      "Acknowledgement request": {
        "1": "Acknowledgement requested",
        "2": "Indication of receipt"
      },
      "Test indicator": {
        "1": "Interchange is a test",
        "2": "Syntax only test",
        "3": "Echo request",
        "4": "Echo response",
        "5": "Interchange is a service provider test"
      }
    }
  }));
  public static UNB_SYNTAX_4: EdiReleaseSchemaSegment = EdiReleaseSchemaSegment.UNB.clone();
  static {
    EdiReleaseSchemaSegment.UNB_SYNTAX_4.elements[3].components[0].maxLength = 8;
    EdiReleaseSchemaSegment.UNB_SYNTAX_4.elements[3].components[0].minLength = 8;
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "", "");
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "UNOG", "UN/ECE level G: As defined in ISO/IEC 8859-3 : Information technology - Part 3: Latin alphabet No. 3.");
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "UNOH", "UN/ECE level H: As defined in ISO/IEC 8859-4 : Information technology - Part 4: Latin alphabet No. 4.");
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "UNOI", "UN/ECE level I: As defined in ISO/IEC 8859-6 : Information technology - Part 6: Latin/Arabic alphabet.");
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "UNOJ", "UN/ECE level J: As defined in ISO/IEC 8859-8 : Information technology - Part 8: Latin/Hebrew alphabet.");
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "UNOK", "UN/ECE level K: As defined in ISO/IEC 8859-9 : Information technology - Part 9: Latin alphabet No. 5.");
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "UNOX", "UN/ECE level X: Code extension technique as defined by ISO 2022 utilising the escape techniques in accordance with ISO 2375.");
    EdiReleaseSchemaSegment.UNB_SYNTAX_4._schema!.addQualifier("Syntax identifier", "UNOY", "UN/ECE level Y: ISO 10646-1 octet without code extension technique.");
  }
  public static UNZ: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Interchange trailer",
    Elements: [
      { Id: "0036", Required: true, MinLength: 1, MaxLength: 6, Desc: "Interchange control count", Definition: "Count either of the number of messages or, if used, of the number of functional groups in an interchange.", mock: true },
      { Id: "0020", Required: true, MinLength: 1, MaxLength: 14, Desc: "Interchange control reference", Definition: "Unique reference assigned by the sender to an interchange.", mock: true },
    ],
    Purpose: "To end and check the completeness of an interchange.",
    mock: true
  }, undefined);
  public static UNG: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Group header",
    Elements: [
      {
        Id: "0038",
        Desc: "Message group identification",
        DataType: "AN",
        Required: false,
        MinLength: 1,
        MaxLength: 6,
        Definition: "Identification of the single message type in the group.",
        mock: true
      },
      {
        Id: "S006",
        Desc: "Application sender identification",
        Required: false,
        Components: [
          { Id: "0040", Desc: "Application sender identification", DataType: "AN", Required: true, MinLength: 1, MaxLength: 35, Definition: "Name or coded identification of the application sender (for example, a division, branch or computer system/process).", mock: true },
          { Id: "0007", Desc: "Identification code qualifier", DataType: "AN", Required: false, MinLength: 1, MaxLength: 4, Definition: "Qualifier referring to the identification code.", mock: true, QualifierRef: "Identification code qualifier" },
        ],
        mock: true
      },
      {
        Id: "S007",
        Desc: "Application recipient identification",
        Required: false,
        Components: [
          { Id: "0044", Desc: "Application recipient identification", DataType: "AN", Required: true, MinLength: 1, MaxLength: 35, Definition: "Name or coded identification of the application recipient (for example, a division, branch or computer system/process).", mock: true },
          { Id: "0007", Desc: "Identification code qualifier", DataType: "AN", Required: false, MinLength: 1, MaxLength: 4, Definition: "Qualifier referring to the identification code.", mock: true, QualifierRef: "Identification code qualifier" },
        ],
        mock: true
      },
      {
        Id: "S004",
        Desc: "Date/time of preparation",
        Required: true,
        Components: [
          { Id: "0017", Desc: "Date", DataType: "N", Required: true, MinLength: 6, MaxLength: 8, Definition: "Local date when an interchange or a group was prepared. Format is CCYYMMDD.", mock: true },
          { Id: "0019", Desc: "Time", DataType: "N", Required: true, MinLength: 4, MaxLength: 4, Definition: "Local time of day when an interchange or a group was prepared. Format is HHMM in 24 hour clock.", mock: true },
        ],
        mock: true
      },
      { Id: "0048", Desc: "Group reference number", DataType: "AN", Required: true, MinLength: 1, MaxLength: 14, Definition: "Unique reference number for the group within an interchange.", mock: true },
      { Id: "0051", Desc: "Controlling agency, coded", DataType: "AN", Required: false, MinLength: 1, MaxLength: 3, Definition: "Code identifying a controlling agency.", mock: true, QualifierRef: "Controlling agency, coded" },
      {
        Id: "S008",
        Desc: "Message version",
        Components: [
          { Id: "0052", Desc: "Message version number", DataType: "AN", Required: true, MinLength: 1, MaxLength: 3, Definition: "Version number of a message type.", mock: true, QualifierRef: "Message version number" },
          { Id: "0054", Desc: "Message release number", DataType: "AN", Required: true, MinLength: 1, MaxLength: 3, Definition: "Release number within the current message version number.", mock: true, QualifierRef: "Message release number" },
          { Id: "0057", Desc: "Association assigned code", DataType: "AN", Required: false, MinLength: 1, MaxLength: 6, Definition: "Code, assigned by the association responsible for the design and maintenance of the message type concerned, which further identifies the message.", mock: true },
        ],
        mock: true
      },
      { Id: "0058", Desc: "Application password", DataType: "AN", Required: false, MinLength: 1, MaxLength: 14, Definition: "Password to the recipient's division, department or sectional application system/process.", mock: true },
    ],
    Purpose: "To head, identify and specify a group of messages and/or packages, which may be used for internal routing and which may contain one or more message types and/or packages.",
    mock: true
  }, new EdiReleaseSchema({
    "Release": "_service",
    "Qualifiers": {
      "Identification code qualifier": {
        "1": "DUNS (Data Universal Numbering System)",
        "4": "IATA (International Air Transport Association)",
        "5": "INSEE (Institut National de la Statistique et des Etudes Economiques) - SIRET",
        "8": "UCC Communications ID (Uniform Code Council Communications Identifier)",
        "9": "DUNS (Data Universal Numbering System) with 4 digit suffix",
        "12": "Telephone number",
        "14": "GS1",
        "18": "AIAG (Automotive Industry Action Group)",
        "22": "INSEE (Institut National de la Statistique et des Etudes Economiques) - SIREN",
        "30": "ISO 6523: Organization identification",
        "31": "DIN (Deutsches Institut fuer Normung)",
        "33": "BfA (Bundesversicherungsanstalt fuer Angestellte)",
        "34": "National Statistical Agency",
        "51": "GEIS (General Electric Information Services)",
        "52": "INS (IBM Network Services)",
        "53": "Datenzentrale des Einzelhandels",
        "54": "Bundesverband der Deutschen Baustoffhaendler",
        "55": "Bank identifier code",
        "57": "KTNet (Korea Trade Network Services)",
        "58": "UPU (Universal Postal Union)",
        "59": "ODETTE (Organization for Data Exchange through Tele- Transmission in Europe)",
        "61": "SCAC (Standard Carrier Alpha Code)",
        "63": "ECA (Electronic Commerce Australia)",
        "65": "TELEBOX 400 (Deutsche Telekom)",
        "80": "NHS (National Health Service)",
        "82": "Statens Teleforvaltning",
        "84": "Athens Chamber of Commerce",
        "85": "Swiss Chamber of Commerce",
        "86": "US Council for International Business",
        "87": "National Federation of Chambers of Commerce and Industry",
        "89": "Association of British Chambers of Commerce",
        "90": "SITA (Societe Internationale de Telecommunications Aeronautiques)",
        "91": "Assigned by seller or seller's agent",
        "92": "Assigned by buyer or buyer's agent",
        "103": "TW, Trade-van",
        "128": "CH, BCNR (Swiss Clearing Bank Number)",
        "129": "CH, BPI (Swiss Business Partner Identification)",
        "144": "US, DoDAAC (Department of Defense Activity Address Code)",
        "145": "FR, DGCP (Direction Generale de la Comptabilite Publique)",
        "146": "FR, DGI (Direction Generale des Impots)",
        "147": "JP, JIPDEC/ECPC (Japan Information Processing Development Corporation / Electronic Commerce Promotion Center)",
        "148": "ITU (International Telecommunications Union) Data Network Identification Code (DNIC)",
        "500": "DE, BDEW (Bundesverband der Energie- und Wasserwirtschaft e.V.)",
        "501": "EASEE-gas (European Association for the Streamlining of Energy Exchange)",
        "502": "DE, DVGW (Deutsche Vereinigung des Gas- und Wasserfaches e.V.)",
        "Z01": "Vehicle registration number",
        "ZZZ": "Mutually defined",
      },
      "Controlling agency, coded": {
        "AA": "EDICONSTRUCT",
        "AB": "DIN (Deutsches Institut fuer Normung)",
        "AC": "ICS (International Chamber of Shipping)",
        "AD": "UPU (Union Postale Universelle)",
        "AE": "United Kingdom ANA (Article Numbering Association)",
        "AF": "ANSI ASC X12 (American National Standard Institute Accredited Standards Committee X12)",
        "AG": "US DoD (United States Department of Defense)",
        "AH": "US Federal Government",
        "AI": "EDIFICAS",
        "AJ": "UN/ECE/TRANS",
        "CC": "CCC (Customs Co-operation Council)",
        "CE": "CEFIC (Conseil Europeen des Federations de l'Industrie Chimique)",
        "EC": "EDICON",
        "ED": "EDIFICE (Electronic industries project)",
        "EE": "EC + EFTA (European Communities and European Free Trade Association)",
        "EN": "GS1",
        "ER": "UIC (International Union of railways)",
        "EU": "European Union",
        "EW": "UN/EDIFACT Working Group (EWG)",
        "EX": "IECC (International Express Carriers Conference)",
        "IA": "IATA (International Air Transport Association)",
        "KE": "KEC (Korea EDIFACT Committee)",
        "LI": "LIMNET",
        "OD": "ODETTE (Organization for Data Exchange through Tele- Transmission in Europe)",
        "RI": "RINET (Reinsurance and Insurance Network)",
        "RT": "UN/ECE/TRADE/WP.4/GE.1/EDIFACT Rapporteurs' Teams",
        "UN": "UN/CEFACT",
      },
      "Message version number": {
        "1": "Status 1 version",
        "2": "Status 2 version",
        "88": "1988 version",
        "89": "1989 version",
        "90": "1990 version",
        "D": "Draft version/UN/EDIFACT Directory",
        "S": "Standard version",
      },
      "Message release number": {
        "00A": "Release 2000 - A",
        "00B": "Release 2000 - B",
        "1": "First release",
        "01A": "Release 2001 - A",
        "01B": "Release 2001 - B",
        "01C": "Release 2001 - C",
        "2": "Second release",
        "02A": "Release 2002 - A",
        "02B": "Release 2002 - B",
        "3": "Third release, CONTRL message",
        "03A": "Release 2003 - A",
        "03B": "Release 2003 - B",
        "04A": "Release 2004 - A",
        "04B": "Release 2004 - B",
        "05A": "Release 2005 - A",
        "05B": "Release 2005 - B",
        "06A": "Release 2006 - A",
        "06B": "Release 2006 - B",
        "07A": "Release 2007 - A",
        "07B": "Release 2007 - B",
        "08A": "Release 2008 - A",
        "08B": "Release 2008 - B",
        "09A": "Release 2009 - A",
        "09B": "Release 2009 - B",
        "10A": "Release 2010 - A",
        "10B": "Release 2010 - B",
        "11A": "Release 2011 - A",
        "11B": "Release 2011 - B",
        "12A": "Release 2012 - A",
        "12B": "Release 2012 - B",
        "13A": "Release 2013 - A",
        "13B": "Release 2013 - B",
        "14A": "Release 2014 - A",
        "14B": "Release 2014 - B",
        "15A": "Release 2015 - A",
        "15B": "Release 2015 - B",
        "16A": "Release 2016 - A",
        "16B": "Release 2016 - B",
        "17A": "Release 2017 - A",
        "17B": "Release 2017 - B",
        "18A": "Release 2018 - A",
        "18B": "Release 2018 - B",
        "19A": "Release 2019 - A",
        "19B": "Release 2019 - B",
        "20A": "Release 2020 - A",
        "20B": "Release 2020 - B",
        "21A": "Release 2021 - A",
        "93A": "Release 1993 - A",
        "94A": "Release 1994 - A",
        "94B": "Release 1994 - B",
        "95A": "Release 1995 - A",
        "95B": "Release 1995 - B",
        "96A": "Release 1996 - A",
        "96B": "Release 1996 - B",
        "97A": "Release 1997 - A",
        "97B": "Release 1997 - B",
        "98A": "Release 1998 - A",
        "98B": "Release 1998 - B",
        "99A": "Release 1999 - A",
        "99B": "Release 1999 - B",
        "902": "Trial release 1990",
        "911": "Trial release 1991",
        "912": "Standard release 1991",
        "921": "Trial release 1992",
        "932": "Standard release 1993",
      }
    }
  }));
  public static UNE: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Group trailer",
    Elements: [
      { Id: "0060", Required: true, MinLength: 1, MaxLength: 6, Desc: "Group control count", Definition: "The number of messages and packages in the group.", mock: true },
      { Id: "0048", Required: true, MinLength: 1, MaxLength: 14, Desc: "Group reference number", Definition: "Unique reference number for the group within an interchange.", mock: true },
    ],
    Purpose: "To end and check the completeness of a group.",
    mock: true
  }, undefined);
  // TODO: Id is supposed to be a number
  // X12
  public static ISA: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Interchange Control Header",
    Elements: [
      { Id: "I01", Required: true, MinLength: 2, MaxLength: 2, Definition: "Code to identify the type of information in the Authorization Information", Desc: "Authorization Information Qualifier" },
      { Id: "I02", Required: true, MinLength: 10, MaxLength: 10, Definition: "Information used for additional identification or authorization of the interchange sender or the data in the interchange; the type of information is set by the Authorization Information Qualifier (I01)", Desc: "Authorization Information" },
      { Id: "I03", Required: true, MinLength: 2, MaxLength: 2, Definition: "Code to identify the type of information in the Security Information", Desc: "Security Information Qualifier" },
      { Id: "I04", Required: true, MinLength: 10, MaxLength: 10, Definition: "This is used for identifying the security information about the interchange sender or the data in the interchange; the type of information is set by the Security Information Qualifier (I03)", Desc: "Security Information" },
      { Id: "I05", Required: true, MinLength: 2, MaxLength: 2, Definition: "Qualifier to designate the system/method of code structure used to designate the sender or receiver ID element being qualified", Desc: "Interchange ID Qualifier" },
      { Id: "I06", Required: true, MinLength: 15, MaxLength: 15, Definition: "Identification code published by the sender for other parties to use as the receiver ID to route data to them; the sender always codes this value in the sender ID element", Desc: "Interchange Sender ID" },
      { Id: "I05", Required: true, MinLength: 2, MaxLength: 2, Definition: "Qualifier to designate the system/method of code structure used to designate the sender or receiver ID element being qualified", Desc: "Interchange ID Qualifier" },
      { Id: "I07", Required: true, MinLength: 15, MaxLength: 15, Definition: "Identification code published by the receiver of the data; When sending, it is used by the sender as their sending ID, thus other parties sending to them will use this as a receiving ID to route data to them", Desc: "Interchange Receiver ID" },
      { Id: "I08", Required: true, MinLength: 6, MaxLength: 6, Definition: "Date of the interchange", Desc: "Interchange Date" },
      { Id: "I09", Required: true, MinLength: 4, MaxLength: 4, Definition: "Time of the interchange", Desc: "Interchange Time" },
      { Id: "I10", Required: true, MinLength: 1, MaxLength: 1, Definition: "Code to identify the agency responsible for the control standard used by the message that is enclosed by the interchange header and trailer", Desc: "Interchange Control Standards Identifier" },
      { Id: "I11", Required: true, MinLength: 5, MaxLength: 5, Definition: "This version number covers the interchange control segments", Desc: "Interchange Control Version Number" },
      { Id: "I12", Required: true, MinLength: 9, MaxLength: 9, Definition: "A control number assigned by the interchange sender", Desc: "Interchange Control Number" },
      { Id: "I13", Required: true, MinLength: 1, MaxLength: 1, Definition: "Code sent by the sender to request an interchange acknowledgment (TA1)", Desc: "Acknowledgment Requested" },
      { Id: "I14", Required: true, MinLength: 1, MaxLength: 1, Definition: "Code to indicate whether data enclosed by this interchange envelope is test, production or information", Desc: "Usage Indicator" },
      { Id: "I15", Required: true, MinLength: 1, MaxLength: 1, Definition: "Type is not applicable; the component element separator is a delimiter and not a data element; this field provides the delimiter used to separate component data elements within a composite data structure; this value must be different than the data element separator and the segment terminator", Desc: "Component Element Separator" },
    ],
    Purpose: "To start and identify an interchange of zero or more functional groups and interchange-related control segments",
    mock: true
  }, undefined);
  public static GS_lt_00401: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Functional Group Header",
    Elements: [
      { Id: "479", Required: true, MinLength: 2, MaxLength: 2, Definition: "Code identifying a group of application related transaction sets", Desc: "Functional Identifier Code" },
      { Id: "142", Required: true, MinLength: 2, MaxLength: 15, Definition: "Code identifying party sending transmission; codes agreed to by trading partners", Desc: "Application Sender's Code" },
      { Id: "124", Required: true, MinLength: 2, MaxLength: 15, Definition: "Code identifying party receiving transmission. Codes agreed to by trading partners", Desc: "Application Receiver's Code" },
      { Id: "373", Required: true, MinLength: 6, MaxLength: 6, Definition: "Date expressed as YYMMDD", Desc: "Date" },
      { Id: "337", Required: true, MinLength: 4, MaxLength: 8, Definition: "Time expressed in 24-hour clock time as follows: HHMM, or HHMMSS, or HHMMSSD, or HHMMSSDD, where H = hours (00-23), M = minutes (00-59), S = integer seconds (00-59) and DD = decimal seconds; decimal seconds are expressed as follows: D = tenths (0-9) and DD = hundredths (00-99)", Desc: "Time" },
      { Id: "28", Required: true, MinLength: 1, MaxLength: 9, Definition: "Assigned number originated and maintained by the sender", Desc: "Group Control Number" },
      { Id: "455", Required: true, MinLength: 1, MaxLength: 2, Definition: "Code used in conjunction with Data Element 480 to identify the issuer of the standard", Desc: "Responsible Agency Code" },
      { Id: "480", Required: true, MinLength: 1, MaxLength: 12, Definition: "Code indicating the version, release, subrelease, and industry identifier of the EDI standard being used, including the GS and GE segments; if code in DE455 in GS segment is X, then in DE 480 positions 1-3 are the version number; positions 4-6 are the release and subrelease, level of the version; and positions 7-12 are the industry or trade association identifiers (optionally assigned by user); if code in DE455 in GS segment is T, then other formats are allowed", Desc: "Version / Release / Industry Identifier Code" },
    ],
    Purpose: "To indicate the beginning of a functional group and to provide control information",
    mock: true
  }, undefined);
  public static GS_ge_00401: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Functional Group Header",
    Elements: [
      { Id: "479", Required: true, MinLength: 2, MaxLength: 2, Definition: "Code identifying a group of application related transaction sets", Desc: "Functional Identifier Code" },
      { Id: "142", Required: true, MinLength: 2, MaxLength: 15, Definition: "Code identifying party sending transmission; codes agreed to by trading partners", Desc: "Application Sender's Code" },
      { Id: "124", Required: true, MinLength: 2, MaxLength: 15, Definition: "Code identifying party receiving transmission. Codes agreed to by trading partners", Desc: "Application Receiver's Code" },
      { Id: "373", Required: true, MinLength: 8, MaxLength: 8, Definition: "Date expressed as CCYYMMDD", Desc: "Date" },
      { Id: "337", Required: true, MinLength: 4, MaxLength: 8, Definition: "Time expressed in 24-hour clock time as follows: HHMM, or HHMMSS, or HHMMSSD, or HHMMSSDD, where H = hours (00-23), M = minutes (00-59), S = integer seconds (00-59) and DD = decimal seconds; decimal seconds are expressed as follows: D = tenths (0-9) and DD = hundredths (00-99)", Desc: "Time" },
      { Id: "28", Required: true, MinLength: 1, MaxLength: 9, Definition: "Assigned number originated and maintained by the sender", Desc: "Group Control Number" },
      { Id: "455", Required: true, MinLength: 1, MaxLength: 2, Definition: "Code used in conjunction with Data Element 480 to identify the issuer of the standard", Desc: "Responsible Agency Code" },
      { Id: "480", Required: true, MinLength: 1, MaxLength: 12, Definition: "Code indicating the version, release, subrelease, and industry identifier of the EDI standard being used, including the GS and GE segments; if code in DE455 in GS segment is X, then in DE 480 positions 1-3 are the version number; positions 4-6 are the release and subrelease, level of the version; and positions 7-12 are the industry or trade association identifiers (optionally assigned by user); if code in DE455 in GS segment is T, then other formats are allowed", Desc: "Version / Release / Industry Identifier Code" },
    ],
    Purpose: "To indicate the beginning of a functional group and to provide control information",
    mock: true
  }, undefined);
  public static GE: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Functional Group Trailer",
    Elements: [
      { Id: "97", Required: true, MinLength: 1, MaxLength: 6, Definition: "Total number of transaction sets included in the functional group or interchange (transmission) group terminated by the trailer containing this data element", Desc: "Number of Transaction Sets Included" },
      { Id: "28", Required: true, MinLength: 1, MaxLength: 9, Definition: "Assigned number originated and maintained by the sender", Desc: "Group Control Number" },
    ],
    Purpose: "To indicate the end of a functional group and to provide control information",
    mock: true
  }, undefined);
  public static IEA: EdiReleaseSchemaSegment = new EdiReleaseSchemaSegment({
    Desc: "Interchange Control Trailer",
    Elements: [
      { Id: "I16", Required: true, MinLength: 1, MaxLength: 5, Definition: "A count of the number of functional groups included in an interchange", Desc: "Number of Transaction Sets Included" },
      { Id: "I12", Required: true, MinLength: 9, MaxLength: 9, Definition: "A control number assigned by the interchange sender", Desc: "Group Control Number" },
    ],
    Purpose: "To define the end of an interchange of zero or more functional groups and interchange-related control segments",
    mock: true
  }, undefined);

  constructor(raw: RawReleaseSchemaSegment, schema: EdiReleaseSchema | undefined) {
    this.desc = raw.Desc ?? "";
    this.purpose = raw.Purpose ?? "";
    this.elements = raw.Elements?.map((e) => new EdiReleaseSchemaElement(e, schema)) ?? [];
    this._schema = schema;
    this.mock = !!raw.mock;
    this.raw = raw;
  }

  clone(): EdiReleaseSchemaSegment {
    return new EdiReleaseSchemaSegment(this.raw, this._schema?.clone());
  }
}

export class EdiVersionSegment {
  Id: string;
  Min?: number;
  Max?: number | "unbounded";
  Loop?: EdiVersionSegment[];

  constructor (raw: RawVersionSchemaTransactionSet) {
    this.Id = raw.Id;
    this.Min = raw.Min;
    this.Max = raw.Max;
    if (raw.Loop) {
      this.Loop = raw.Loop.map((i) => new EdiVersionSegment(i));
    }
  }

  isLoop(): boolean {
    return this.Loop !== undefined;
  }

  getMax(): number {
    if (this.Max === undefined) {
      return 1;
    } else if (this.Max === "unbounded") {
      return 99999;
    } else {
      return this.Max;
    }
  }
}

export class EdiVersionSchema {
  public Release: string;
  public DocumentType: string;
  public Introduction: string;
  public name: string;
  public TransactionSet: EdiVersionSegment[];

  constructor (raw: RawVersionSchema) {
    this.Release = raw.Release ?? "";
    this.DocumentType = raw.DocumentType ?? "";
    this.Introduction = raw.Introduction ?? "";
    this.name = raw.name ?? "";

    this.TransactionSet = raw.TransactionSet.map((i) => new EdiVersionSegment(i));
  }
}

const versionMessageInfos: Record<string, MessageInfo> = [...r00401_message_infos, ...d96a_message_infos].reduce((infos, cur) => {
  infos[cur.version] = cur;
  return infos;
}, {} as Record<string, MessageInfo>);

export function getMessageInfo(version: string | undefined): MessageInfo | undefined {
  if (!version) return undefined;
  return versionMessageInfos[version];
}

export type {
  RawReleaseSchema,
  RawReleaseSchemaElement,
  RawReleaseSchemaSegment,
  RawVersionSchema,
  RawVersionSchemaTransactionSet,
} from "./rawTypes";
