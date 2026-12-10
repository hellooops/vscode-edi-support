import { EdiQualifier, EdiReleaseSchemaElement, EdiReleaseSchemaSegment, type EdiSchema } from "../schemas/schemas";
import * as constants from "../constants";
import Utils from "../utils/utils";
import MessageInfo from "../interfaces/messageInfo";
import { type Conf_CustomSchema, type Conf_Supported_EdiType, Conf_Utils } from "../interfaces/configurations";
import { type EdiTypeValue } from "../options";

interface EdiObjectConvertible<T> {
  toObject(): T;
}

interface SegmentMaximumOccurrencesExceed {
  expect: number;
  actual: number;
}

export interface EdiElementObject {
  type: ElementType;
  value?: string;
  components?: EdiElementObject[];
  id?: string;
  desc?: string;
  dataType?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  codeValue?: string;
  definition?: string;
  length?: number;
  designator: string;
}

export interface EdiSegmentObject {
  id: string;
  segmentStr?: string;
  elements: EdiElementObject[];
  desc?: string;
  purpose?: string;
  Loop?: EdiSegmentObject[];
}

export interface EdiTransactionSetObject {
  meta: EdiTransactionSetMeta;
  id?: string;
  segments: EdiSegmentObject[];
  startSegment?: EdiSegmentObject;
  endSegment?: EdiSegmentObject;
}

export interface EdiFunctionalGroupObject {
  meta: EdiFunctionalGroupMeta;
  id?: string;
  transactionSets: EdiTransactionSetObject[];
  startSegment?: EdiSegmentObject;
  endSegment?: EdiSegmentObject;
}

export interface EdiInterchangeObject {
  meta: EdiInterchangeMeta;
  id?: string;
  functionalGroups: EdiFunctionalGroupObject[];
  startSegment?: EdiSegmentObject;
  endSegment?: EdiSegmentObject;
}

export interface EdiDocumentObject {
  interchanges: EdiInterchangeObject[];
  separatorsSegment?: EdiSegmentObject;
  startSegment?: EdiSegmentObject;
  endSegment?: EdiSegmentObject;
  ediType?: EdiTypeValue;
}

export interface EdiFormatOptions {
  indentSegmentsInLoop?: boolean;
}

export class EdiComment {
  startIndex: number;
  endIndex: number;
  content: string;

  constructor(startIndex: number, endIndex: number, content: string) {
    this.startIndex = startIndex;
    this.endIndex = endIndex;
    this.content = content;
  }

  getFormatString(options: EdiFormatOptions = {}): string {
    return this.content;
  }

  toString() {
    return this.getFormatString();
  }
}

export class EdiSegment implements EdiObjectConvertible<EdiSegmentObject>, IDiagnosticErrorAble {
  public id: string;
  public startIndex: number;
  public endIndex: number;
  public length: number;
  public elements: Array<EdiElement>;
  public endingDelimiter: string;
  public ediReleaseSchemaSegment?: EdiReleaseSchemaSegment;
  public isInvalidSegment: boolean;
  public Loop?: EdiSegment[];

  segmentMaximumOccurrencesExceed?: SegmentMaximumOccurrencesExceed;

  segmentStr?: string;

  transactionSetParent?: EdiTransactionSet;
  functionalGroupParent?: EdiFunctionalGroup;
  interchangeParent?: EdiInterchange;
  documentParent?: EdiDocument;

  parentSegment?: EdiSegment;

  comments: EdiComment[] = [];
  trailingComments: EdiComment[] = [];

  constructor(id: string, startIndex: number, endIndex: number, length: number, endingDelimiter: string) {
    this.id = id;
    this.startIndex = startIndex;
    this.endIndex = endIndex;
    this.length = length;
    this.endingDelimiter = endingDelimiter;
    this.elements = [];
    this.isInvalidSegment = false;
  }

  getDesc(): string | undefined {
    if (this.isLoop() && this.Loop!.length > 0) {
      return this.Loop![0].getDesc();
    } else {
      return this.ediReleaseSchemaSegment?.desc;
    }
  }

  getPurpose(): string | undefined {
    if (this.isLoop() && this.Loop!.length > 0) {
      return this.Loop![0].getPurpose();
    } else {
      return this.ediReleaseSchemaSegment?.purpose;
    }
  }

  getSegments(withoutLoop?: boolean): EdiSegment[] {
    if (this.isLoop() && withoutLoop) {
      return this.Loop!.flatMap(i => i.getSegments(withoutLoop));
    } else {
      return [this];
    }
  }

  getLevel(): number {
    if (!this.parentSegment) return 0;
    if (this === this.parentSegment.Loop![0]) return this.parentSegment.getLevel();
    return this.parentSegment.getLevel() + 1;
  }

  getFormatString(options: EdiFormatOptions = {}): string {
    if (this.isLoop()) {
      return formatEdiDocumentPartsSegment({
        children: [...this.comments, ...this.Loop!],
        options,
      });
    } else {
      const commentsStr = formatEdiDocumentPartsSegment({
        children: this.comments,
        options,
      });
      const indent = options.indentSegmentsInLoop ? " ".repeat(this.getLevel() * 2) : "";
      const segmentStr = `${indent}${this.id}${this.elements.join("")}${this.endingDelimiter ?? ""}`;
      const segmentWithTrailingComments = segmentStr + formatTrailingComments(this.trailingComments);
      return commentsStr ? commentsStr + constants.ediDocument.lineBreak + segmentWithTrailingComments : segmentWithTrailingComments;
    }
  }

  public toString() {
    return this.getFormatString();
  }

  public getElement(elementIndex: number, componentIndex: number | undefined = undefined): EdiElement | null {
    if (!this.elements || this.elements.length <= 0) {
      return null;
    }
    const element = this.elements[elementIndex - 1];
    if (!element) {
      return null;
    }
    if (componentIndex === undefined) {
      return element;
    }
    if (!element.components || element.components.length <= 0) {
      return null;
    }
    const component = element.components[componentIndex - 1];
    if (!component) {
      return null;
    }
    return component;
  }

  public getErrors(options: EdiErrorOptions = {}): DiagnosticError[] {
    const errors: DiagnosticError[] = [];
    if (this.isInvalidSegment) {
      errors.push({
        error: `Segment ${this.id} not found.`,
        code: DiagnosticErrors.INVALID_VALUE,
        severity: DiagnosticErrorSeverity.ERROR,
        errorSegment: this,
      });
    }

    if (this.segmentMaximumOccurrencesExceed) {
      errors.push({
        error: `Segment ${this.id} maximum occurrences exceed, expect ${this.segmentMaximumOccurrencesExceed.expect}, got ${this.segmentMaximumOccurrencesExceed.actual}`,
        code: DiagnosticErrors.SEGMENT_MAXIMUM_OCCURRENCES_EXCEED,
        severity: DiagnosticErrorSeverity.ERROR,
        errorSegment: this,
      });
    }

    if (this.isLoop()) {
      errors.push(...this.Loop!.flatMap(i => i.getErrors(options)));
    }

    if (!this.elements) return errors;
    return errors.concat(this.elements.flatMap(el => el.getErrors(options)));
  }

  toObject(): EdiSegmentObject {
    return {
      id: this.id,
      segmentStr: this.segmentStr,
      desc: this.getDesc(),
      purpose: this.getPurpose(),
      elements: this.elements.map(e => e.toObject()),
      Loop: this.Loop?.map(i => i.toObject())
    };
  }

  public isLoop(): boolean {
    return this.Loop !== undefined;
  }

  public isHeaderSegment(): boolean {
    return !this.transactionSetParent;
  }

  addComment(comment: EdiComment) {
    this.comments.push(comment);
  }

  addTrailingComment(comment: EdiComment) {
    this.trailingComments.push(comment);
  }
}

export enum ElementType {
  dataElement = "Data Element",
  componentElement = "Component Element"
}

export interface EdiValidationOptions {
  customSchemas?: Conf_CustomSchema;
}

export interface EdiErrorOptions {
  ignoreRequired?: boolean;
}

interface IDiagnosticErrorAble {
  getErrors(options?: EdiErrorOptions): DiagnosticError[];
}

export enum DiagnosticErrorSeverity {
  ERROR, WARNING,
}

export interface DiagnosticError {
  error: string;
  code: string;
  errorSegment?: EdiSegment;
  errorElement?: EdiElement;
  severity: DiagnosticErrorSeverity;
  others?: any;
}

export interface DiagnosticError_QUALIFIER_INVALID_CODE extends DiagnosticError {
  others: {
    ediType: EdiType;
    release: string;
    qualifier: string;
    code: string;
  }
}

export namespace DiagnosticErrors {
  export const INVALID_VALUE = "Edi Support: Invalid value";
  export const VALUE_TOO_LONG = "Edi Support: Value too long";
  export const VALUE_TOO_SHORT = "Edi Support: Value too short";
  export const VALUE_REQUIRED = "Edi Support: Value required";
  export const QUALIFIER_INVALID_CODE = "Edi Support: Qualifier invalid code";
  export const SEGMENT_NOT_FOUND = "Edi Support: Segment not found";
  export const SEGMENT_MAXIMUM_OCCURRENCES_EXCEED = "Edi Support: Segment maximum occurrences exceed";
}

export class EdiElement implements EdiObjectConvertible<EdiElementObject>, IDiagnosticErrorAble {
  public type: ElementType;
  public value?: string;
  public startIndex: number;
  public endIndex: number;
  public separator: string;
  public designatorIndex: string;
  public segmentStartIndex: number;
  public segmentName: string;
  public components?: EdiElement[];
  public ediReleaseSchemaElement?: EdiReleaseSchemaElement;

  public segment: EdiSegment;

  constructor(segment: EdiSegment, type: ElementType, startIndex: number, endIndex: number, separator: string, segmentName: string, segmentStartIndex: number, designatorIndex: string) {
    this.segment = segment;
    this.type = type;
    this.startIndex = startIndex;
    this.endIndex = endIndex;
    this.separator = separator;
    this.segmentName = segmentName;
    this.segmentStartIndex = segmentStartIndex;
    this.designatorIndex = designatorIndex;
  }

  public getDesignator(): string {
    return `${this.segmentName}${this.designatorIndex}`;
  }

  public getDesignatorWithId(): string {
    const elementId = this.ediReleaseSchemaElement?.id;
    if (!elementId) {
      return this.getDesignator();
    }

    return `${this.getDesignator()}(${elementId})`;
  }

  public getIdOrDesignator(): string {
    return this.ediReleaseSchemaElement?.id ?? this.getDesignator();
  }

  public getErrors(options: EdiErrorOptions = {}): DiagnosticError[] {
    const errors: DiagnosticError[] = [];
    if (this.components && this.components.length > 0) {
      return this.components.reduce((errors: DiagnosticError[], component: EdiElement) => {
        return errors.concat(component.getErrors(options).filter(i => i));
      }, errors);
    }

    if (!this.ediReleaseSchemaElement) {
      return errors;
    }

    const document = getRelatedDocument(this.segment);
    const ediType = document?.ediType ?? EdiType.UNKNOWN;
    const ignoreRequired = options.ignoreRequired ?? false;
    const value = ediType === EdiType.VDA ? this.value?.trimEnd() : this.value;
    const idOrDesignator = this.getIdOrDesignator();

    if (value && this.ediReleaseSchemaElement.maxLength !== undefined && value.length > this.ediReleaseSchemaElement.maxLength) {
      errors.push({
        error: `Element ${idOrDesignator} is too long. Max length is ${this.ediReleaseSchemaElement.maxLength}, got ${value.length}.`,
        code: DiagnosticErrors.VALUE_TOO_LONG,
        severity: DiagnosticErrorSeverity.ERROR,
        errorElement: this,
      });
    }

    if (value && this.ediReleaseSchemaElement.minLength !== undefined && value.length < this.ediReleaseSchemaElement.minLength) {
      errors.push({
        error: `Element ${idOrDesignator} is too short. Min length is ${this.ediReleaseSchemaElement.minLength}, got ${value.length}.`,
        code: DiagnosticErrors.VALUE_TOO_SHORT,
        severity: DiagnosticErrorSeverity.ERROR,
        errorElement: this,
      });
    }

    if (!ignoreRequired && this.ediReleaseSchemaElement?.required && !value) {
      errors.push({
        error: `Element ${idOrDesignator} is required.`,
        code: DiagnosticErrors.VALUE_REQUIRED,
        severity: DiagnosticErrorSeverity.ERROR,
        errorElement: this,
      });
    }

    if (this.ediReleaseSchemaElement.qualifierRef && value) {
      const release = this.ediReleaseSchemaElement._schema?.release ?? getRelatedTransactionSetRelease(this.segment);
      const elementValueCode = this.ediReleaseSchemaElement.getCodeOrNullByValue(value)
        ?? getCustomQualifierCode(this.segment, release, this.ediReleaseSchemaElement.qualifierRef, value);
      if (!elementValueCode) {
        errors.push({
          error: `Invalid code value '${value}' for qualifier '${this.ediReleaseSchemaElement.qualifierRef}'.`,
          code: DiagnosticErrors.QUALIFIER_INVALID_CODE,
          severity: DiagnosticErrorSeverity.ERROR,
          errorElement: this,
          others: {
            ediType,
            release,
            qualifier: this.ediReleaseSchemaElement.qualifierRef,
            code: value
          }
        } as DiagnosticError_QUALIFIER_INVALID_CODE);
      }
    }

    return errors;
  }

  public isComposite(): boolean {
    return !!this.components && this.components.length > 0;
  }

  public toString() {
    return this.separator + this.value;
  }

  toObject(): EdiElementObject {
    let codeValue: string | undefined;
    if (this.ediReleaseSchemaElement?.qualifierRef && this.value) {
      const codes = this.ediReleaseSchemaElement.getCodes();
      if (codes) {
        const elementValueCode = this.ediReleaseSchemaElement.getCodeOrNullByValue(this.value);
        if (elementValueCode) {
          codeValue = elementValueCode.desc;
        } else {
          codeValue = "Invalid code value";
        }
      }
    }

    return {
      type: this.type,
      value: this.value,
      components: this.components?.map(e => e.toObject()),
      id: this.ediReleaseSchemaElement?.id,
      desc: this.ediReleaseSchemaElement?.desc,
      dataType: this.ediReleaseSchemaElement?.dataType,
      required: this.ediReleaseSchemaElement?.required,
      minLength: this.ediReleaseSchemaElement?.minLength,
      maxLength: this.ediReleaseSchemaElement?.maxLength,
      codeValue,
      definition: this.ediReleaseSchemaElement?.definition,
      length: this.ediReleaseSchemaElement?.length,
      designator: this.getDesignator()
    };
  }
}

export class EdiMessageSeparators {
  public segmentSeparator?: string;
  public dataElementSeparator?: string;
  public componentElementSeparator?: string;
  public releaseCharacter?: string; // escape char
}

export class EdiType {
  static X12: EdiTypeValue = constants.ediDocument.x12.name as EdiTypeValue;
  static EDIFACT: EdiTypeValue = constants.ediDocument.edifact.name as EdiTypeValue;
  static VDA: EdiTypeValue = constants.ediDocument.vda.name as EdiTypeValue;
  static UNKNOWN: EdiTypeValue = "unknown";
}

export interface EdiTransactionSetMeta {
  release?: string;
  version?: string;
  id?: string;
  messageInfo?: MessageInfo;
}

export class EdiTransactionSet implements EdiObjectConvertible<EdiTransactionSetObject>, IDiagnosticErrorAble {
  meta: EdiTransactionSetMeta;

  // Kept after the parser unloads its current schema, so consumers can still
  // resolve this transaction set's schema. Intentionally omitted from toObject().
  schema?: EdiSchema;

  segments: EdiSegment[];

  startSegment?: EdiSegment;
  endSegment?: EdiSegment;

  functionalGroup: EdiFunctionalGroup;

  constructor(meta: EdiTransactionSetMeta, functionalGroup: EdiFunctionalGroup) {
    this.meta = meta;

    this.segments = [];
    this.functionalGroup = functionalGroup;
  }

  toObject(): EdiTransactionSetObject {
    return {
      meta: this.meta,
      id: this.getId(),

      segments: this.segments.map(segment => segment.toObject()),

      startSegment: this.startSegment?.toObject(),
      endSegment: this.endSegment?.toObject(),
    };
  }

  getKey(): string {
    return "";
  }

  addSegment(segment: EdiSegment): void {
    segment.transactionSetParent = this;
    this.segments.push(segment);
  }

  getSegments(withoutLoop?: boolean): EdiSegment[] {
    const result: EdiSegment[] = [];
    if (this.startSegment) result.push(this.startSegment);
    result.push(...this.segments.flatMap(s => s.getSegments(withoutLoop)));
    if (this.endSegment) result.push(this.endSegment);
    return result;
  }

  getId(): string | undefined {
    return this.meta.id;
  }

  getEndId(): string | undefined {
    return this.getEndIdElement()?.value;
  }

  getEndIdElement(): EdiElement | undefined {
    if (this.endSegment?.id === "SE" && this.endSegment.elements.length >= 2) {
      return this.endSegment.elements[1];
    } else if (this.endSegment?.id === "UNT" && this.endSegment.elements.length >= 2) {
      return this.endSegment.elements[1];
    } else {
      return undefined;
    }
  }

  getControlCount(): number | undefined {
    return Utils.getStringAsInt(this.getControlCountElement()?.value);
  }

  getControlCountElement(): EdiElement | undefined {
    if (this.endSegment?.id === "SE" && this.endSegment.elements.length >= 1) {
      return this.endSegment.elements[0];
    } else if (this.endSegment?.id === "UNT" && this.endSegment.elements.length >= 1) {
      return this.endSegment.elements[0];
    } else {
      return undefined;
    }
  }

  getRealControlCount(): number | undefined {
    return this.getSegments(true).length;
  }

  getFirstSegment(): EdiSegment | undefined {
    const segments = this.getSegments(true);
    if (segments.length === 0) return undefined;
    return segments[0];
  }

  getLastSegment(): EdiSegment | undefined {
    const segments = this.getSegments(true);
    if (segments.length === 0) return undefined;
    return segments[segments.length - 1];
  }

  getSelfErrors(): DiagnosticError[] {
    const errors: DiagnosticError[] = [];
    const document = getRelatedDocument(this);
    const standardOptions = document?.standardOptions;
    if (standardOptions?.transactionSetStartSegmentName && !this.startSegment) {
      errors.push({
        error: `Segment ${standardOptions.transactionSetStartSegmentName} not found.`,
        code: DiagnosticErrors.SEGMENT_NOT_FOUND,
        severity: DiagnosticErrorSeverity.ERROR,
      });
    }
    if (standardOptions?.transactionSetEndSegmentName && !this.endSegment) {
      errors.push({
        error: `Segment ${standardOptions.transactionSetEndSegmentName} not found.`,
        code: DiagnosticErrors.SEGMENT_NOT_FOUND,
        severity: DiagnosticErrorSeverity.ERROR,
      });
    }

    if (this.startSegment && this.endSegment) {
      const startId = this.getId();
      const endId = this.getEndId();
      if (startId && endId && startId !== endId) {
        errors.push({
          error: `Wrong transaction set control number, supposed to be ${startId}, got ${endId}`,
          code: DiagnosticErrors.INVALID_VALUE,
          severity: DiagnosticErrorSeverity.ERROR,
          errorElement: this.getEndIdElement()
        });
      }
  
      const controlCount = this.getControlCount();
      const realControlCount = this.getRealControlCount();
      if (controlCount !== undefined && controlCount !== realControlCount) {
        errors.push({
          error: `Wrong transaction set segments count, supposed to be ${realControlCount}, got ${controlCount}`,
          code: DiagnosticErrors.INVALID_VALUE,
          severity: DiagnosticErrorSeverity.ERROR,
          errorElement: this.getControlCountElement()
        });
      }
    }

    if (this.startSegment) {
      errors.push(...this.startSegment.getErrors());
    }

    if (this.endSegment) {
      errors.push(...this.endSegment.getErrors());
    }

    return errors;
  }

  getErrors(options: EdiErrorOptions = {}): DiagnosticError[] {
    const errors = this.getSelfErrors();
    return errors.concat(this.segments.flatMap((segment) => segment.getErrors(options)).filter(i => i));
  }

  getFormattedReleaseAndSchemaString(): string {
    if (this.meta.release && this.meta.version) {
      return `${this.meta.release} ${this.meta.version}`;
    } else if (this.meta.release && !this.meta.version) {
      return this.meta.release;
    } else if (!this.meta.release && this.meta.version) {
      return this.meta.version;
    } else {
      return "";
    }
  }

  getFormatString(options: EdiFormatOptions = {}): string {
    return formatEdiDocumentPartsSegment({
      startSegment: this.startSegment,
      endSegment: this.endSegment,
      children: this.segments,
      options,
    });
  }

  public toString() {
    return this.getFormatString();
  }
}

export interface EdiFunctionalGroupMeta {
  date?: string;
  time?: string;
  id?: string;
}

export class EdiFunctionalGroup implements EdiObjectConvertible<EdiFunctionalGroupObject>, IDiagnosticErrorAble {
  meta: EdiFunctionalGroupMeta;

  transactionSets: EdiTransactionSet[];

  startSegment?: EdiSegment;
  endSegment?: EdiSegment;

  interchange: EdiInterchange;

  private hasActiveTransactionSet: boolean = false;

  constructor(meta: EdiFunctionalGroupMeta, interchange: EdiInterchange) {
    this.meta = meta;

    this.transactionSets = [];
    this.interchange = interchange;
  }

  toObject(): EdiFunctionalGroupObject {
    return {
      meta: this.meta,
      id: this.getId(),

      transactionSets: this.transactionSets.map(transactionSet => transactionSet.toObject()),

      startSegment: this.startSegment?.toObject(),
      endSegment: this.endSegment?.toObject(),
    };
  }

  getActiveTransactionSet() {
    return this.transactionSets[this.transactionSets.length - 1];
  }

  startTransactionSet(meta: EdiTransactionSetMeta, startSegment: EdiSegment | undefined): EdiTransactionSet {
    const ediTransactionSet = new EdiTransactionSet(meta, this);
    if (startSegment) startSegment.functionalGroupParent = this;
    ediTransactionSet.startSegment = startSegment;
    this.transactionSets.push(ediTransactionSet);
    this.hasActiveTransactionSet = true;
    return ediTransactionSet;
  }

  endTransactionSet(endSegment: EdiSegment): EdiTransactionSet {
    this.ensureActiveTransactionSet();
    this.hasActiveTransactionSet = false;
    endSegment.functionalGroupParent = this;
    const activeTransactionSet = this.getActiveTransactionSet();
    activeTransactionSet.endSegment = endSegment;
    return activeTransactionSet;
  }

  ensureActiveTransactionSet(): void {
    if (!this.hasActiveTransactionSet) {
      this.startTransactionSet({}, undefined);
    }
  }

  addSegment(segment: EdiSegment): void {
    this.ensureActiveTransactionSet();
    this.getActiveTransactionSet().addSegment(segment);
  }

  getSegments(withoutLoop?: boolean): EdiSegment[] {
    const result: EdiSegment[] = [];
    if (this.startSegment) result.push(this.startSegment);
    result.push(...this.transactionSets.flatMap(i => i.getSegments(withoutLoop)));
    if (this.endSegment) result.push(this.endSegment);
    return result;
  }

  getId(): string | undefined {
    return this.meta.id;
  }

  getEndId(): string | undefined {
    return this.getEndIdElement()?.value;
  }

  getEndIdElement(): EdiElement | undefined {
    if (this.endSegment?.id === "GE" && this.endSegment.elements.length >= 2) {
      return this.endSegment.elements[1];
    } else if (this.endSegment?.id === "UNE" && this.endSegment.elements.length >= 2) {
      return this.endSegment.elements[1];
    } else {
      return undefined;
    }
  }

  getControlCount(): number | undefined {
    return Utils.getStringAsInt(this.getControlCountElement()?.value);
  }

  getControlCountElement(): EdiElement | undefined {
    if (this.endSegment?.id === "GE" && this.endSegment.elements.length >= 1) {
      return this.endSegment.elements[0];
    } else if (this.endSegment?.id === "UNE" && this.endSegment.elements.length >= 1) {
      return this.endSegment.elements[0];
    } else {
      return undefined;
    }
  }

  getRealControlCount(): number | undefined {
    return this.transactionSets.length;
  }

  isFake(): boolean {
    return !this.startSegment;
  }

  getFirstSegment(): EdiSegment | undefined {
    const segments = this.getSegments(true);
    if (segments.length === 0) return undefined;
    return segments[0];
  }

  getLastSegment(): EdiSegment | undefined {
    const segments = this.getSegments(true);
    if (segments.length === 0) return undefined;
    return segments[segments.length - 1];
  }

  getSelfErrors(): DiagnosticError[] {
    const errors: DiagnosticError[] = [];
    const document = getRelatedDocument(this);
    const standardOptions = document?.standardOptions;
    if (this.isFake()) return errors;
    if (standardOptions?.functionalGroupStartSegmentName && !this.startSegment) {
      errors.push({
        error: `Segment ${standardOptions.functionalGroupStartSegmentName} not found.`,
        code: DiagnosticErrors.SEGMENT_NOT_FOUND,
        severity: DiagnosticErrorSeverity.ERROR,
      });
    }
    if (standardOptions?.functionalGroupEndSegmentName && !this.endSegment) {
      errors.push({
        error: `Segment ${standardOptions.functionalGroupEndSegmentName} not found.`,
        code: DiagnosticErrors.SEGMENT_NOT_FOUND,
        severity: DiagnosticErrorSeverity.ERROR,
      });
    }

    if (this.startSegment && this.endSegment) {
      const startId = this.getId();
      const endId = this.getEndId();
      if (startId && startId !== endId) {
        errors.push({
          error: `Wrong functional group control number, supposed to be ${startId}, got ${endId}`,
          code: DiagnosticErrors.INVALID_VALUE,
          severity: DiagnosticErrorSeverity.ERROR,
          errorElement: this.getEndIdElement()
        });
      }
  
      const controlCount = this.getControlCount();
      const realControlCount = this.getRealControlCount();
      if (controlCount !== realControlCount) {
        errors.push({
          error: `Wrong functional group control count, supposed to be ${realControlCount}, got ${controlCount}`,
          code: DiagnosticErrors.INVALID_VALUE,
          severity: DiagnosticErrorSeverity.ERROR,
          errorElement: this.getControlCountElement()
        });
      }
    }

    if (this.startSegment) {
      errors.push(...this.startSegment.getErrors());
    }

    if (this.endSegment) {
      errors.push(...this.endSegment.getErrors());
    }

    return errors;
  }

  getErrors(options: EdiErrorOptions = {}): DiagnosticError[] {
    const errors = this.getSelfErrors();
    return errors.concat(this.transactionSets.flatMap((transactionSet) => transactionSet.getErrors(options)).filter(i => i));
  }

  getFormatString(options: EdiFormatOptions = {}): string {
    return formatEdiDocumentPartsSegment({
      startSegment: this.startSegment,
      endSegment: this.endSegment,
      children: this.transactionSets,
      options,
    });
  }

  public toString() {
    return this.getFormatString();
  }
}

export interface EdiInterchangeMeta {
  senderQualifier?: string;
  senderID?: string;
  receiverQualifier?: string;
  receiverID?: string;
  date?: string;
  time?: string;
  id?: string;
}

export class EdiInterchange implements EdiObjectConvertible<EdiInterchangeObject>, IDiagnosticErrorAble {
  meta: EdiInterchangeMeta;

  // TODO(Deric): Meta info
  functionalGroups: EdiFunctionalGroup[];

  startSegment?: EdiSegment;
  endSegment?: EdiSegment;

  document: EdiDocument;

  private hasActiveFunctionalGroup: boolean = false;

  constructor(meta: EdiInterchangeMeta, document: EdiDocument) {
    this.meta = meta;
    this.functionalGroups = [];
    this.document = document;
  }

  isFake(): boolean {
    return !this.startSegment;
  }

  toObject(): EdiInterchangeObject {
    return {
      meta: this.meta,
      id: this.getId(),

      functionalGroups: this.functionalGroups.map(functionalGroup => functionalGroup.toObject()),

      startSegment: this.startSegment?.toObject(),
      endSegment: this.endSegment?.toObject(),
    };
  }

  ensureActiveFunctionalGroup(): void {
    if (!this.hasActiveFunctionalGroup) {
      this.startFunctionalGroup({}, undefined);
    }
  }

  getActiveFunctionalGroup() {
    return this.functionalGroups[this.functionalGroups.length - 1];
  }

  startFunctionalGroup(meta: EdiFunctionalGroupMeta, startSegment: EdiSegment | undefined): EdiFunctionalGroup {
    const ediFunctionalGroup = new EdiFunctionalGroup(meta, this);
    if (startSegment) startSegment.interchangeParent = this;
    ediFunctionalGroup.startSegment = startSegment;
    this.functionalGroups.push(ediFunctionalGroup);
    this.hasActiveFunctionalGroup = true;
    return ediFunctionalGroup;
  }

  endFunctionalGroup(endSegment: EdiSegment): EdiFunctionalGroup {
    this.ensureActiveFunctionalGroup();
    this.hasActiveFunctionalGroup = false;
    endSegment.interchangeParent = this;
    const activeFunctionalGroup = this.getActiveFunctionalGroup();
    activeFunctionalGroup.endSegment = endSegment;
    return activeFunctionalGroup;
  }

  startTransactionSet(meta: EdiTransactionSetMeta, startSegment: EdiSegment | undefined): EdiTransactionSet {
    this.ensureActiveFunctionalGroup();
    return this.getActiveFunctionalGroup().startTransactionSet(meta, startSegment);
  }

  endTransactionSet(endSegment: EdiSegment): EdiTransactionSet {
    this.ensureActiveFunctionalGroup();
    return this.getActiveFunctionalGroup().endTransactionSet(endSegment);
  }

  addSegment(segment: EdiSegment): void {
    this.ensureActiveFunctionalGroup();
    this.getActiveFunctionalGroup().addSegment(segment);
  }

  getSegments(withoutLoop?: boolean): EdiSegment[] {
    const result: EdiSegment[] = [];
    if (this.startSegment) result.push(this.startSegment);
    result.push(...this.functionalGroups.flatMap(i => i.getSegments(withoutLoop)));
    if (this.endSegment) result.push(this.endSegment);
    return result;
  }

  getId(): string | undefined {
    return this.meta.id;
  }

  getEndId(): string | undefined {
    return this.getEndIdElement()?.value;
  }

  getEndIdElement(): EdiElement | undefined {
    if (this.endSegment?.id === "IEA" && this.endSegment.elements.length >= 2) {
      return this.endSegment.elements[1];
    } else if (this.endSegment?.id === "UNZ" && this.endSegment.elements.length >= 2) {
      return this.endSegment.elements[1];
    } else {
      return undefined;
    }
  }

  getControlCount(): number | undefined {
    return Utils.getStringAsInt(this.getControlCountElement()?.value);
  }

  getControlCountElement(): EdiElement | undefined {
    if (this.endSegment?.id === "IEA" && this.endSegment.elements.length >= 1) {
      return this.endSegment.elements[0];
    } else if (this.endSegment?.id === "UNZ" && this.endSegment.elements.length >= 1) {
      return this.endSegment.elements[0];
    } else {
      return undefined;
    }
  }

  getRealControlCount(): number | undefined {
    if (this.functionalGroups.length > 0 && this.functionalGroups[0].isFake()) {
      return this.functionalGroups.reduce((s, cur) => s + cur.transactionSets.length, 0);
    } else {
      return this.functionalGroups.length;
    }
  }

  getFirstSegment(): EdiSegment | undefined {
    const segments = this.getSegments(true);
    if (segments.length === 0) return undefined;
    return segments[0];
  }

  getLastSegment(): EdiSegment | undefined {
    const segments = this.getSegments(true);
    if (segments.length === 0) return undefined;
    return segments[segments.length - 1];
  }

  getSelfErrors(): DiagnosticError[] {
    const errors: DiagnosticError[] = [];
    const standardOptions = this.document.standardOptions;
    if (standardOptions.interchangeStartSegmentName && !this.startSegment) {
      errors.push({
        error: `Segment ${standardOptions.interchangeStartSegmentName} not found.`,
        code: DiagnosticErrors.SEGMENT_NOT_FOUND,
        severity: DiagnosticErrorSeverity.ERROR,
      });
    }
    if (standardOptions.interchangeEndSegmentName && !this.endSegment) {
      errors.push({
        error: `Segment ${standardOptions.interchangeEndSegmentName} not found.`,
        code: DiagnosticErrors.SEGMENT_NOT_FOUND,
        severity: DiagnosticErrorSeverity.ERROR,
      });
    }

    if (this.startSegment && this.endSegment) {
      const startId = this.getId();
      const endId = this.getEndId();
      if (startId && startId !== endId) {
        errors.push({
          error: `Wrong interchange control reference, supposed to be ${startId}, got ${endId}`,
          code: DiagnosticErrors.INVALID_VALUE,
          severity: DiagnosticErrorSeverity.ERROR,
          errorElement: this.getEndIdElement()
        });
      }
  
      const controlCount = this.getControlCount();
      const realControlCount = this.getRealControlCount();
      if (controlCount !== realControlCount) {
        errors.push({
          error: `Wrong interchange control count, supposed to be ${realControlCount}, got ${controlCount}`,
          code: DiagnosticErrors.INVALID_VALUE,
          severity: DiagnosticErrorSeverity.ERROR,
          errorElement: this.getControlCountElement()
        });
      }
    }

    if (this.startSegment) {
      errors.push(...this.startSegment.getErrors());
    }

    if (this.endSegment) {
      errors.push(...this.endSegment.getErrors());
    }

    return errors;
  }

  getErrors(options: EdiErrorOptions = {}): DiagnosticError[] {
    const errors = this.getSelfErrors();
    return errors.concat(this.functionalGroups.flatMap((functionalGroup) => functionalGroup.getErrors(options)).filter(i => i));
  }

  getFormatString(options: EdiFormatOptions = {}): string {
    return formatEdiDocumentPartsSegment({
      startSegment: this.startSegment,
      endSegment: this.endSegment,
      children: this.functionalGroups,
      options,
    });
  }

  public toString() {
    return this.getFormatString();
  }
}

export class EdiDocumentSeparators {
  public segmentSeparator?: string;
  public dataElementSeparator?: string;
  public componentElementSeparator?: string;
  public releaseCharacter?: string; // escape char
}

export class EdiDocument implements EdiObjectConvertible<EdiDocumentObject>, IDiagnosticErrorAble {
  separators: EdiDocumentSeparators;
  ediType: EdiTypeValue;

  separatorsSegment?: EdiSegment; // ISA
  startSegment?: EdiSegment;
  interchanges: EdiInterchange[];
  endSegment?: EdiSegment;

  standardOptions: EdiStandardOptions;
  validationOptions: EdiValidationOptions;

  commentsAfterDocument: EdiComment[] = [];

  private hasActiveInterchange: boolean = false;

  constructor(
    separators: EdiDocumentSeparators,
    ediType: EdiTypeValue,
    standardOptions: EdiStandardOptions,
    validationOptions: EdiValidationOptions = {}
  ) {
    this.separators = separators;
    this.ediType = ediType;
    this.standardOptions = standardOptions;
    this.validationOptions = validationOptions;
    this.interchanges = [];
  }

  toObject(): EdiDocumentObject {
    return {
      interchanges: this.interchanges.map(interchange => interchange.toObject()),

      separatorsSegment: this.separatorsSegment?.toObject(),
      startSegment: this.startSegment?.toObject(),
      endSegment: this.endSegment?.toObject(),
      ediType: this.ediType,
    };
  }

  ensureActiveInterchange(): void {
    if (!this.hasActiveInterchange) {
      this.startInterchange({}, undefined);
    }
  }

  getActiveInterchange() {
    return this.interchanges[this.interchanges.length - 1];
  }

  addSeparatorsSegment(separatorsSegment: EdiSegment): void {
    separatorsSegment.documentParent = this;
    this.separatorsSegment = separatorsSegment;
  }

  startInterchange(meta: EdiInterchangeMeta, startSegment: EdiSegment | undefined): EdiInterchange {
    const ediInterchange = new EdiInterchange(meta, this);
    if (startSegment) startSegment.documentParent = this;
    ediInterchange.startSegment = startSegment;
    this.interchanges.push(ediInterchange);
    this.hasActiveInterchange = true;
    return ediInterchange;
  }

  endInterchange(endSegment: EdiSegment): EdiInterchange {
    this.ensureActiveInterchange();
    this.hasActiveInterchange = false;
    endSegment.documentParent = this;
    const activeInterchange = this.getActiveInterchange();
    activeInterchange.endSegment = endSegment;
    return activeInterchange;
  }

  startFunctionalGroup(meta: EdiFunctionalGroupMeta, startSegment: EdiSegment | undefined): EdiFunctionalGroup {
    this.ensureActiveInterchange();
    return this.getActiveInterchange().startFunctionalGroup(meta, startSegment);
  }

  endFunctionalGroup(endSegment: EdiSegment): EdiFunctionalGroup {
    this.ensureActiveInterchange();
    return this.getActiveInterchange().endFunctionalGroup(endSegment);
  }

  startTransactionSet(meta: EdiTransactionSetMeta, startSegment: EdiSegment | undefined): EdiTransactionSet {
    this.ensureActiveInterchange();
    return this.getActiveInterchange().startTransactionSet(meta, startSegment);
  }

  endTransactionSet(endSegment: EdiSegment): EdiTransactionSet {
    this.ensureActiveInterchange();
    return this.getActiveInterchange().endTransactionSet(endSegment);
  }

  addSegment(segment: EdiSegment): void {
    this.ensureActiveInterchange();
    this.getActiveInterchange().addSegment(segment);
  }

  getSegments(withoutLoop?: boolean): EdiSegment[] {
    const result: EdiSegment[] = [];
    if (this.separatorsSegment) result.push(this.separatorsSegment);
    if (this.startSegment) result.push(this.startSegment);
    result.push(...this.interchanges.flatMap(i => i.getSegments(withoutLoop)));
    if (this.endSegment) result.push(this.endSegment);
    return result;
  }

  getSelfErrors(): DiagnosticError[] {
    const errors: DiagnosticError[] = [];
    if (this.standardOptions.separatorsSegmentName && !this.separatorsSegment) {
      errors.push({
        error: `Segment ${this.standardOptions.separatorsSegmentName} not found.`,
        code: DiagnosticErrors.SEGMENT_NOT_FOUND,
        severity: DiagnosticErrorSeverity.WARNING,
      });
    }

    return errors;
  }

  getErrors(options: EdiErrorOptions = {}): DiagnosticError[] {
    const errors = this.getSelfErrors();
    return errors.concat(this.interchanges.flatMap((interchange) => interchange.getErrors(options)).filter(i => i));
  }

  getFormatString(options: EdiFormatOptions = {}): string {
    return formatEdiDocumentPartsSegment({
      startSegment: this.startSegment,
      endSegment: this.endSegment,
      children: [...this.interchanges, ...this.commentsAfterDocument],
      separatorsSegment: this.separatorsSegment,
      options,
    });
  }

  public toString() {
    return this.getFormatString();
  }
}

export interface EdiStandardOptions {
  separatorsSegmentName?: string;

  interchangeStartSegmentName?: string;
  interchangeEndSegmentName?: string;

  functionalGroupStartSegmentName?: string;
  functionalGroupEndSegmentName?: string;

  transactionSetStartSegmentName?: string | string[];
  transactionSetEndSegmentName?: string | string[];
}

type ParseInterchangeMetaFunc = (interchangeSegment: EdiSegment | undefined) => EdiInterchangeMeta;
type ParseFunctionalGroupMetaFunc = (interchangeSegment: EdiSegment | undefined, functionalGroupSegment: EdiSegment) => EdiFunctionalGroupMeta;
type ParseTransactionSetMetaFunc = (interchangeSegment: EdiSegment | undefined, functionalGroupSegment: EdiSegment | undefined, transactionSetSegment: EdiSegment) => EdiTransactionSetMeta;
// Returning the loaded schema lets the builder retain it on the transaction
// set; returning a boolean keeps the legacy behavior (no retained schema).
type LoadSchemaFunc = (meta: EdiTransactionSetMeta) => Promise<boolean | EdiSchema>;
type UnloadSchemaFunc = () => void;
type SchemaLoadedFunc = () => void;
type LoadTransactionSetStartSegmentSchemaFunc = (segment: EdiSegment) => Promise<EdiSegment>;
type AfterEndTransactionSetFunc = (transactionSet: EdiTransactionSet) => Promise<void>;

export class EdiDocumentBuilder {
  private options: EdiStandardOptions;
  private ediDocument: EdiDocument;
  private readonly ediType: EdiTypeValue;
  private readonly validationOptions: EdiValidationOptions;
  private readonly sourceText: string;
  private interchangeSegment?: EdiSegment;
  private functionalGroupSegment?: EdiSegment;
  private transactionSetStarted: boolean = false;
  private lastSegment?: EdiSegment;
  private lastTokenEndIndex: number = 0;

  parseInterchangeMetaFunc?: ParseInterchangeMetaFunc;
  parseFunctionalGroupMetaFunc?: ParseFunctionalGroupMetaFunc;
  parseTransactionSetMetaFunc?: ParseTransactionSetMetaFunc;
  loadSchemaFunc?: LoadSchemaFunc;
  unloadSchemaFunc?: UnloadSchemaFunc;
  schemaLoadedFunc?: SchemaLoadedFunc;
  loadTransactionSetStartSegmentSchemaFunc?: LoadTransactionSetStartSegmentSchemaFunc;
  afterEndTransactionSetFunc?: AfterEndTransactionSetFunc;

  pendingComments: EdiComment[] = [];

  constructor(
    separators: EdiDocumentSeparators,
    ediType: EdiTypeValue,
    options: EdiStandardOptions,
    validationOptions: EdiValidationOptions = {},
    sourceText: string = ""
  ) {
    this.ediType = ediType;
    this.validationOptions = validationOptions;
    this.ediDocument = new EdiDocument(separators, ediType, options, validationOptions);
    this.options = options;
    this.sourceText = sourceText;
  }

  addComment(comment: EdiComment): void {
    if (this.lastSegment && this.isInlineComment(comment)) {
      this.lastSegment.addTrailingComment(comment);
      this.lastTokenEndIndex = comment.endIndex + 1;
      return;
    }

    this.pendingComments.push(comment);
    this.lastTokenEndIndex = comment.endIndex + 1;
  }

  async addSegment(segment: EdiSegment): Promise<void> {
    segment.comments.push(...this.pendingComments);
    this.pendingComments = [];
    if (!this.options.transactionSetStartSegmentName && !this.transactionSetStarted) {
      const transactionSetMeta = this.parseTransactionSetMetaFunc!(undefined, undefined, segment);
      let loadedSchema: EdiSchema | undefined;
      if (this.loadSchemaFunc) {
        const schemaResult = await this.loadSchemaFunc(transactionSetMeta);
        const schemaLoaded = typeof schemaResult === "boolean" ? schemaResult : !!schemaResult;
        loadedSchema = typeof schemaResult === "boolean" ? undefined : schemaResult;
        if (schemaLoaded && this.loadTransactionSetStartSegmentSchemaFunc) {
          segment = await this.loadTransactionSetStartSegmentSchemaFunc(segment);
        }
        if (schemaLoaded && this.schemaLoadedFunc) {
          this.schemaLoadedFunc();
        }
      }

      const transactionSet = this.ediDocument.startTransactionSet(transactionSetMeta, undefined);
      if (loadedSchema) {
        transactionSet.schema = loadedSchema;
      }
      this.transactionSetStarted = true;
    }

    if (this.options.separatorsSegmentName && segment.id === this.options.separatorsSegmentName) {
      this.ediDocument.addSeparatorsSegment(segment);
    } else if (segment.id === this.options.interchangeStartSegmentName) {
      this.interchangeSegment = segment;
      // TODO(Deric): register func
      const interchangeMeta = this.parseInterchangeMetaFunc!(segment);
      this.ediDocument.startInterchange(interchangeMeta, segment);
    } else if (this.options.interchangeEndSegmentName && segment.id === this.options.interchangeEndSegmentName) {
      this.ediDocument.endInterchange(segment);
      this.interchangeSegment = undefined;
    } else if (segment.id === this.options.functionalGroupStartSegmentName) {
      this.functionalGroupSegment = segment;
      // TODO(Deric): register func
      const functionalGroupMeta = this.parseFunctionalGroupMetaFunc!(this.interchangeSegment, segment);
      this.ediDocument.startFunctionalGroup(functionalGroupMeta, segment);
    } else if (segment.id === this.options.functionalGroupEndSegmentName) {
      this.ediDocument.endFunctionalGroup(segment);
      this.functionalGroupSegment = undefined;
    } else if (segment.id === this.options.transactionSetStartSegmentName || (Array.isArray(this.options.transactionSetStartSegmentName) && this.options.transactionSetStartSegmentName.includes(segment.id))) {
      const transactionSetMeta = this.parseTransactionSetMetaFunc!(this.interchangeSegment, this.functionalGroupSegment!, segment);
      let loadedSchema: EdiSchema | undefined;
      if (this.loadSchemaFunc) {
        const schemaResult = await this.loadSchemaFunc(transactionSetMeta);
        const schemaLoaded = typeof schemaResult === "boolean" ? schemaResult : !!schemaResult;
        loadedSchema = typeof schemaResult === "boolean" ? undefined : schemaResult;
        if (schemaLoaded && this.loadTransactionSetStartSegmentSchemaFunc) {
          segment = await this.loadTransactionSetStartSegmentSchemaFunc(segment);
        }
        if (schemaLoaded && this.schemaLoadedFunc) {
          this.schemaLoadedFunc();
        }
      }
      const transactionSet = this.ediDocument.startTransactionSet(transactionSetMeta, segment);
      if (loadedSchema) {
        transactionSet.schema = loadedSchema;
      }
    } else if (segment.id === this.options.transactionSetEndSegmentName || (Array.isArray(this.options.transactionSetEndSegmentName) && this.options.transactionSetEndSegmentName.includes(segment.id))) {
      const transactionSet = this.ediDocument.endTransactionSet(segment);
      if (this.afterEndTransactionSetFunc) await this.afterEndTransactionSetFunc(transactionSet);
      this.unloadSchemaFunc && this.unloadSchemaFunc();
    } else {
      this.ediDocument.addSegment(segment);
    }

    this.lastSegment = segment;
    this.lastTokenEndIndex = segment.startIndex + segment.length;
  }

  buildEdiDocument(): EdiDocument {
    if (this.pendingComments.length > 0) {
      this.ediDocument.commentsAfterDocument.push(...this.pendingComments);
      this.pendingComments = [];
    }

    return this.ediDocument;
  }

  onParseInterchangeMeta(parseInterchangeMetaFunc: ParseInterchangeMetaFunc) {
    this.parseInterchangeMetaFunc = parseInterchangeMetaFunc;
  }

  onParseFunctionalGroupMeta(parseFunctionalGroupMetaFunc: ParseFunctionalGroupMetaFunc) {
    this.parseFunctionalGroupMetaFunc = parseFunctionalGroupMetaFunc;
  }

  onParseTransactionSetMeta(parseTransactionSetMetaFunc: ParseTransactionSetMetaFunc) {
    this.parseTransactionSetMetaFunc = parseTransactionSetMetaFunc;
  }

  onLoadSchema(loadSchemaFunc: LoadSchemaFunc) {
    this.loadSchemaFunc = loadSchemaFunc;
  }

  onUnloadSchema(unloadSchemaFunc: UnloadSchemaFunc) {
    this.unloadSchemaFunc = unloadSchemaFunc;
  }

  onSchemaLoaded(schemaLoadedFunc: SchemaLoadedFunc) {
    this.schemaLoadedFunc = schemaLoadedFunc;
  }

  onLoadTransactionSetStartSegmentSchema(loadTransactionSetStartSegmentSchemaFunc: LoadTransactionSetStartSegmentSchemaFunc) {
    this.loadTransactionSetStartSegmentSchemaFunc = loadTransactionSetStartSegmentSchemaFunc;
  }

  onAfterEndTransactionSet(afterEndTransactionSetFunc: AfterEndTransactionSetFunc) {
    this.afterEndTransactionSetFunc = afterEndTransactionSetFunc;
  }

  private isInlineComment(comment: EdiComment): boolean {
    if (!this.sourceText) {
      return false;
    }

    const between = this.sourceText.slice(this.lastTokenEndIndex, comment.startIndex);
    return !/[\r\n]/.test(between);
  }
}

function formatEdiDocumentPartsSegment<T extends EdiInterchange | EdiFunctionalGroup | EdiTransactionSet | EdiSegment | EdiComment>({
  startSegment,
  endSegment,
  children,
  separatorsSegment,
  options = {},
}: {
  startSegment?: EdiSegment,
  endSegment?: EdiSegment,
  children: T[],
  separatorsSegment?: EdiSegment,
  options?: EdiFormatOptions
}): string {
  if (!children) children = [];
  return [
    separatorsSegment?.getFormatString(options),
    startSegment?.getFormatString(options),
    ...children.map(i => i.getFormatString(options)),
    endSegment?.getFormatString(options),
  ].filter(i => i).join(constants.ediDocument.lineBreak);
}

function formatTrailingComments(comments: EdiComment[]): string {
  if (!comments || comments.length === 0) {
    return "";
  }

  return comments.reduce((formatted, comment, index) => {
    return formatted + (index === 0 ? "" : constants.ediDocument.lineBreak) + comment.getFormatString();
  }, "");
}

function getCustomQualifierCode(segment: EdiSegment, release: string | undefined, qualifier: string, code: string): EdiQualifier | null {
  const document = getRelatedDocument(segment);
  const customSchemas = document?.validationOptions.customSchemas;
  if (!customSchemas) {
    return null;
  }

  const scopeKeys = getCustomQualifierScopeKeys(segment, release);
  const matchedQualifier = scopeKeys
    .flatMap(scopeKey => Conf_Utils.getQualifiers(customSchemas, (document?.ediType ?? EdiType.UNKNOWN) as Conf_Supported_EdiType, scopeKey))
    .find(currentQualifier => currentQualifier.qualifier === qualifier && currentQualifier.code === code);
  if (!matchedQualifier) {
    return null;
  }

  return new EdiQualifier(matchedQualifier.code, matchedQualifier.desc);
}

function getRelatedTransactionSetRelease(segment: EdiSegment): string | undefined {
  if (isEdifactServiceSegment(segment)) {
    return Conf_Utils.EDIFACT_SERVICE_SCOPE;
  }

  const transactionSet = getRelatedTransactionSet(segment);
  return transactionSet?.meta.release;
}

function getRelatedDocument(segment: EdiSegment | EdiTransactionSet | EdiFunctionalGroup | EdiInterchange): EdiDocument | undefined {
  if (segment instanceof EdiInterchange) {
    return segment.document;
  }

  if (segment instanceof EdiFunctionalGroup) {
    return segment.interchange.document;
  }

  if (segment instanceof EdiTransactionSet) {
    return segment.functionalGroup.interchange.document;
  }

  return segment.documentParent
    ?? segment.interchangeParent?.document
    ?? segment.functionalGroupParent?.interchange.document
    ?? segment.transactionSetParent?.functionalGroup.interchange.document;
}

function getRelatedTransactionSet(segment: EdiSegment): EdiTransactionSet | undefined {
  if (segment.transactionSetParent) {
    return segment.transactionSetParent;
  }

  const functionalGroup = segment.functionalGroupParent ?? getRelatedFunctionalGroup(segment);
  if (functionalGroup) {
    return functionalGroup.transactionSets.find(transactionSet => isSegmentInTransactionSet(transactionSet, segment))
      ?? functionalGroup.transactionSets.find(transactionSet => transactionSet.meta.release);
  }

  const interchange = segment.interchangeParent ?? getRelatedInterchange(segment);
  if (interchange) {
    const transactionSets = interchange.functionalGroups.flatMap(functionalGroupItem => functionalGroupItem.transactionSets);
    return transactionSets.find(transactionSet => isSegmentInTransactionSet(transactionSet, segment))
      ?? transactionSets.find(transactionSet => transactionSet.meta.release);
  }

  const document = segment.documentParent;
  if (!document) {
    return undefined;
  }

  return document.interchanges
    .flatMap(interchangeItem => interchangeItem.functionalGroups)
    .flatMap(functionalGroupItem => functionalGroupItem.transactionSets)
    .find(transactionSet => transactionSet.meta.release);
}

function getRelatedFunctionalGroup(segment: EdiSegment): EdiFunctionalGroup | undefined {
  const interchange = segment.interchangeParent ?? getRelatedInterchange(segment);
  if (!interchange) {
    return undefined;
  }

  return interchange.functionalGroups.find(functionalGroup => isSegmentInFunctionalGroup(functionalGroup, segment));
}

function getRelatedInterchange(segment: EdiSegment): EdiInterchange | undefined {
  const document = segment.documentParent;
  if (!document) {
    return undefined;
  }

  return document.interchanges.find(interchange => isSegmentInInterchange(interchange, segment));
}

function isSegmentInInterchange(interchange: EdiInterchange, segment: EdiSegment): boolean {
  return interchange.startSegment === segment
    || interchange.endSegment === segment
    || interchange.functionalGroups.some(functionalGroup => isSegmentInFunctionalGroup(functionalGroup, segment));
}

function isSegmentInFunctionalGroup(functionalGroup: EdiFunctionalGroup, segment: EdiSegment): boolean {
  return functionalGroup.startSegment === segment
    || functionalGroup.endSegment === segment
    || functionalGroup.transactionSets.some(transactionSet => isSegmentInTransactionSet(transactionSet, segment));
}

function isSegmentInTransactionSet(transactionSet: EdiTransactionSet, segment: EdiSegment): boolean {
  return transactionSet.startSegment === segment
    || transactionSet.endSegment === segment
    || transactionSet.segments.some(currentSegment => isSegmentOrNestedLoopMatch(currentSegment, segment));
}

function isSegmentOrNestedLoopMatch(currentSegment: EdiSegment, targetSegment: EdiSegment): boolean {
  if (currentSegment === targetSegment) {
    return true;
  }

  if (!currentSegment.isLoop() || !currentSegment.Loop) {
    return false;
  }

  return currentSegment.Loop.some(loopSegment => isSegmentOrNestedLoopMatch(loopSegment, targetSegment));
}

function getCustomQualifierScopeKeys(segment: EdiSegment, release: string | undefined): string[] {
  if (!release) {
    return [];
  }

  const ediType = getRelatedDocument(segment)?.ediType ?? EdiType.UNKNOWN;
  if (ediType !== EdiType.EDIFACT || release !== Conf_Utils.EDIFACT_SERVICE_SCOPE) {
    return [release];
  }

  const fallbackRelease = getRelatedTransactionSet(segment) ?? undefined;
  const fallbackReleaseKey = fallbackRelease?.meta.release;
  return [Conf_Utils.EDIFACT_SERVICE_SCOPE, ...(fallbackReleaseKey ? [fallbackReleaseKey] : [])];
}

function isEdifactServiceSegment(segment: EdiSegment): boolean {
  return [
    constants.ediDocument.edifact.segment.UNA,
    constants.ediDocument.edifact.segment.UNB,
    constants.ediDocument.edifact.segment.UNG,
    constants.ediDocument.edifact.segment.UNE,
    constants.ediDocument.edifact.segment.UNZ,
  ].includes(segment.id);
}
