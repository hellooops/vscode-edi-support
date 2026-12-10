import {
  EdiDocument,
  EdiParserBase,
  EdifactParser,
  EdiComment,
  EdiElement,
  EdiFunctionalGroup,
  EdiInterchange,
  EdiSegment,
  EdiTransactionSet,
  EdiType,
  type ParserOptions,
  VdaParser,
  X12Parser,
  isEdifact as isEdifactText,
  isVda as isVdaText,
  isX12 as isX12Text
} from "edi-parser";
import * as vscode from "vscode";
import * as constants from "../constants";
import { type Conf_CustomSchema } from "../interfaces/configurations";

interface EdiParserCacheEntry {
  document: vscode.TextDocument;
  version: number;
  parserOptionsKey: string;
  result: {
    parser: EdiParserBase | undefined;
    ediType: string,
  };
  parsedDocument?: EdiDocument;
  parsingPromise?: Promise<EdiDocument | undefined>;
}

export class EdiUtils {
  static readonly maxCacheEntries = 10;

  private static ediParserCache = new Map<string, EdiParserCacheEntry>();

  private static readonly emptyCustomSchemas: Conf_CustomSchema = {};

  private static lastCustomSchemas: Conf_CustomSchema = EdiUtils.emptyCustomSchemas;

  private static lastCustomSchemasKey = "{}";

  static icons = {
    interchange: new vscode.ThemeIcon(constants.themeIcons.notebookOpenAsText),
    functionalGroup: new vscode.ThemeIcon(constants.themeIcons.openEditorsViewIcon),
    transactionSet: new vscode.ThemeIcon(constants.themeIcons.outputViewIcon),
    segment: new vscode.ThemeIcon(constants.themeIcons.symbolParameter),
    element: new vscode.ThemeIcon(constants.themeIcons.recordSmall),
    elementAttribute: new vscode.ThemeIcon(constants.themeIcons.mention),
  };

  static isX12(document: vscode.TextDocument | undefined | null): boolean {
    if (!document) {
      return false;
    }

    if (document.languageId === EdiType.X12) {
      return true;
    }

    const content = document.getText();
    if (!content) {
      return false;
    }

    return isX12Text(content);
  }

  static isEdifact(document: vscode.TextDocument | undefined | null): boolean {
    if (!document) {
      return false;
    }

    if (document.languageId === EdiType.EDIFACT) {
      return true;
    }

    const content = document.getText();
    if (!content) {
      return false;
    }

    return isEdifactText(content);
  }

  static isVda(document: vscode.TextDocument | undefined | null): boolean {
    if (!document) {
      return false;
    }

    if (document.languageId === EdiType.VDA) {
      return true;
    }

    const content = document.getText();
    if (!content) {
      return false;
    }

    return isVdaText(content);
  }

  static isDocumentSupported(document: vscode.TextDocument | undefined | null): boolean {
    if (!document) return false;
    return EdiUtils.isX12(document) || EdiUtils.isEdifact(document) || EdiUtils.isVda(document);
  }

  static isLanguageSupported(languageId: string): boolean {
    return languageId === EdiType.X12 || languageId === EdiType.EDIFACT || languageId === EdiType.VDA;
  }

  static clearCache(uri?: vscode.Uri | string | vscode.TextDocument): void {
    if (uri === undefined) {
      EdiUtils.ediParserCache.clear();
      EdiUtils.lastCustomSchemas = EdiUtils.emptyCustomSchemas;
      EdiUtils.lastCustomSchemasKey = "{}";
      return;
    }

    EdiUtils.deleteCache(uri);
  }

  static deleteCache(uri: vscode.Uri | string | vscode.TextDocument): boolean {
    return EdiUtils.ediParserCache.delete(EdiUtils.getCacheKey(uri));
  }

  static getEdiParser(document: vscode.TextDocument): { parser: EdiParserBase | undefined, ediType: string } {
    const parserCache = EdiUtils.getOrCreateParserCache(document);

    const ediType = parserCache.result.ediType;
    if (ediType !== EdiType.UNKNOWN && document.languageId !== ediType) {
      Promise.resolve(vscode.languages.setTextDocumentLanguage(document, ediType)).catch(() => undefined);
    }

    return parserCache.result;
  }

  static async getParsedEdiDocument(document: vscode.TextDocument): Promise<EdiDocument | undefined> {
    const { parser } = EdiUtils.getEdiParser(document);
    if (!parser) {
      return undefined;
    }

    const parserCache = EdiUtils.ediParserCache.get(EdiUtils.getCacheKey(document?.uri));
    if (!parserCache || parserCache.result.parser !== parser) {
      return parser.parse();
    }

    if (parserCache.parsedDocument) {
      return parserCache.parsedDocument;
    }

    if (parserCache.parsingPromise) {
      return parserCache.parsingPromise;
    }

    parserCache.parsingPromise = parserCache.result.parser.parse()
      .then((ediDocument) => {
        parserCache.parsedDocument = ediDocument;
        return ediDocument;
      })
      .finally(() => {
        parserCache.parsingPromise = undefined;
      });

    return parserCache.parsingPromise;
  }

  static getEdiParserInternal(document: vscode.TextDocument, documentContent: string = document.getText(), parserOptions: ParserOptions = EdiUtils.getParserOptions()): { parser: EdiParserBase | undefined, ediType: string } {
    let ediType: string;
    let parser: EdiParserBase | undefined = undefined;
    if (EdiUtils.isX12(document)) {
      parser = new X12Parser(documentContent, parserOptions);
      ediType = EdiType.X12;
    } else if (EdiUtils.isEdifact(document)) {
      parser = new EdifactParser(documentContent, parserOptions);
      ediType = EdiType.EDIFACT;
    } else if (EdiUtils.isVda(document)) {
      parser = new VdaParser(documentContent, parserOptions);
      ediType = EdiType.VDA;
    } else {
      ediType = EdiType.UNKNOWN;
    }

    return {
      parser,
      ediType
    };
  }

  private static getCacheKey(uri: vscode.Uri | string | vscode.TextDocument): string {
    if (!uri || typeof uri === "string") {
      return uri ?? "";
    }

    const documentUri = (uri as vscode.TextDocument).uri ?? (uri as vscode.Uri);
    return documentUri?.toString() ?? "";
  }

  private static getOrCreateParserCache(document: vscode.TextDocument): EdiParserCacheEntry {
    const cacheKey = EdiUtils.getCacheKey(document.uri);
    const customSchemas = EdiUtils.getCustomSchemas();
    const parserOptionsKey = EdiUtils.getCustomSchemasKey(customSchemas);
    const existing = EdiUtils.ediParserCache.get(cacheKey);
    // Identity check keeps distinct mock documents that share a URI and version from hitting each other's entry.
    if (existing && existing.document === document && existing.version === document.version && existing.parserOptionsKey === parserOptionsKey) {
      EdiUtils.ediParserCache.delete(cacheKey);
      EdiUtils.ediParserCache.set(cacheKey, existing);
      return existing;
    }

    const documentContent = document.getText();
    const entry: EdiParserCacheEntry = {
      document,
      version: document.version,
      parserOptionsKey,
      result: EdiUtils.getEdiParserInternal(document, documentContent, { customSchemas })
    };

    if (existing) {
      EdiUtils.ediParserCache.delete(cacheKey);
    }
    EdiUtils.ediParserCache.set(cacheKey, entry);

    while (EdiUtils.ediParserCache.size > EdiUtils.maxCacheEntries) {
      const leastRecentKey = EdiUtils.ediParserCache.keys().next().value;
      if (leastRecentKey === undefined) {
        break;
      }

      EdiUtils.ediParserCache.delete(leastRecentKey);
    }

    return entry;
  }

  private static getCustomSchemas(): Conf_CustomSchema {
    return vscode.workspace
      .getConfiguration(constants.configuration.ediSupport)
      .get(constants.configuration.customSchemas) ?? EdiUtils.emptyCustomSchemas;
  }

  private static getCustomSchemasKey(customSchemas: Conf_CustomSchema): string {
    if (customSchemas === EdiUtils.lastCustomSchemas) {
      return EdiUtils.lastCustomSchemasKey;
    }

    const key = JSON.stringify(customSchemas) ?? "";
    EdiUtils.lastCustomSchemas = customSchemas;
    EdiUtils.lastCustomSchemasKey = key;
    return key;
  }

  private static getParserOptions(): ParserOptions {
    return {
      customSchemas: EdiUtils.getCustomSchemas()
    };
  }

  static getInterchangeStartPosition(document: vscode.TextDocument, interchange: EdiInterchange): vscode.Position {
    return document.positionAt(interchange.getFirstSegment()!.startIndex);
  }

  static getInterchangeEndPosition(document: vscode.TextDocument, interchange: EdiInterchange): vscode.Position {
    return document.positionAt(interchange.getLastSegment()!.endIndex + 1);
  }

  static getInterchangeRange(document: vscode.TextDocument, interchange: EdiInterchange): vscode.Range {
    return new vscode.Range(
      EdiUtils.getInterchangeStartPosition(document, interchange),
      EdiUtils.getInterchangeEndPosition(document, interchange),
    );
  }

  static getFunctionalGroupStartPosition(document: vscode.TextDocument, functionalGroup: EdiFunctionalGroup): vscode.Position {
    return document.positionAt(functionalGroup.getFirstSegment()!.startIndex);
  }

  static getFunctionalGroupEndPosition(document: vscode.TextDocument, functionalGroup: EdiFunctionalGroup): vscode.Position {
    return document.positionAt(functionalGroup.getLastSegment()!.endIndex + 1);
  }

  static getFunctionalGroupRange(document: vscode.TextDocument, functionalGroup: EdiFunctionalGroup): vscode.Range {
    return new vscode.Range(
      EdiUtils.getFunctionalGroupStartPosition(document, functionalGroup),
      EdiUtils.getFunctionalGroupEndPosition(document, functionalGroup),
    );
  }

  static getTransactionSetStartPosition(document: vscode.TextDocument, transactionSet: EdiTransactionSet): vscode.Position {
    return document.positionAt(transactionSet.getFirstSegment()!.startIndex);
  }

  static getTransactionSetEndPosition(document: vscode.TextDocument, transactionSet: EdiTransactionSet): vscode.Position {
    return document.positionAt(transactionSet.getLastSegment()!.endIndex + 1);
  }

  static getTransactionSetRange(document: vscode.TextDocument, transactionSet: EdiTransactionSet): vscode.Range {
    return new vscode.Range(
      EdiUtils.getTransactionSetStartPosition(document, transactionSet),
      EdiUtils.getTransactionSetEndPosition(document, transactionSet),
    );
  }

  static getSegmentStartPosition(document: vscode.TextDocument, segment: EdiSegment): vscode.Position {
    return document.positionAt(segment.startIndex);
  }

  static getSegmentEndPosition(document: vscode.TextDocument, segment: EdiSegment, includingEndingDelimiter: boolean = false): vscode.Position {
    return document.positionAt(segment.endIndex + ((includingEndingDelimiter && segment.endingDelimiter) ? segment.endingDelimiter.length : 0));
  }

  static getSegmentRange(document: vscode.TextDocument, segment: EdiSegment, includingEndingDelimiter: boolean = false): vscode.Range {
    return new vscode.Range(
      EdiUtils.getSegmentStartPosition(document, segment),
      EdiUtils.getSegmentEndPosition(document, segment, includingEndingDelimiter),
    );
  }

  static getSegmentIdRange(document: vscode.TextDocument, segment: EdiSegment): vscode.Range {
    return new vscode.Range(
      EdiUtils.getSegmentStartPosition(document, segment),
      EdiUtils.getSegmentStartPosition(document, segment).translate(0, segment.id.length),
    );
  }

  static getSegmentDelimiterRange(document: vscode.TextDocument, segment: EdiSegment): vscode.Range | null {
    if (segment.endingDelimiter === "\r" || segment.endingDelimiter === "\n") {
      return null;
    }

    return new vscode.Range(
      EdiUtils.getSegmentEndPosition(document, segment),
      EdiUtils.getSegmentEndPosition(document, segment, true),
    );
  }

  static getCommentRange(document: vscode.TextDocument, comment: EdiComment): vscode.Range {
    return new vscode.Range(
      document.positionAt(comment.startIndex),
      document.positionAt(comment.endIndex + 1),
    );
  }

  static getElementStartPosition(document: vscode.TextDocument, segment: EdiSegment, element: EdiElement): vscode.Position {
    return document.positionAt(segment.startIndex + element.startIndex);
  }

  static getElementEndPosition(document: vscode.TextDocument, segment: EdiSegment, element: EdiElement): vscode.Position {
    return document.positionAt(segment.startIndex + element.endIndex + 1);
  }

  static getElementRange(document: vscode.TextDocument, segment: EdiSegment, element: EdiElement): vscode.Range {
    return new vscode.Range(
      EdiUtils.getElementStartPosition(document, segment, element),
      EdiUtils.getElementEndPosition(document, segment, element),
    );
  }

  static getElementSeparatorRange(document: vscode.TextDocument, segment: EdiSegment, element: EdiElement): vscode.Range {
    return new vscode.Range(
      EdiUtils.getElementStartPosition(document, segment, element),
      EdiUtils.getElementStartPosition(document, segment, element).translate(0, 1),
    );
  }

  static getElementWithoutSeparatorRange(document: vscode.TextDocument, segment: EdiSegment, element: EdiElement): vscode.Range {
    return new vscode.Range(
      EdiUtils.getElementStartPosition(document, segment, element).translate(0, 1),
      EdiUtils.getElementEndPosition(document, segment, element),
    );
  }

  static getSegmentOrElementByPosition(position: number, segments: EdiSegment[]): {segment?: EdiSegment, element?: EdiElement} {
    const active: {segment?: EdiSegment, element?: EdiElement} = {};
    let selectedSegment = segments.find(x => position >= x.startIndex && position <= (x.endIndex + 1));
    if (!selectedSegment) {
      return active;
    }

    if (selectedSegment.isLoop()) {
      const childResult = EdiUtils.getSegmentOrElementByPosition(position, selectedSegment.Loop!);
      if (childResult.segment) {
        return childResult;
      }
    }

    active.segment = selectedSegment;
    if (!selectedSegment.elements || selectedSegment.elements?.length <= 0) {
      return active;
    }

    let selectedElement = selectedSegment.elements.find(x => position >= (selectedSegment!.startIndex + x.startIndex) && position < (selectedSegment!.startIndex + x.endIndex + 1));
    if (!selectedElement) {
      return active;
    }

    active.element = selectedElement;
    
    if (selectedElement?.ediReleaseSchemaElement?.isComposite()) {
      let selectedComponentElement: EdiElement | undefined = undefined;
      selectedComponentElement = selectedElement?.components?.find(x => position >= (selectedSegment!.startIndex + x.startIndex) && position <= (selectedSegment!.startIndex + x.endIndex + 1));
      if (selectedComponentElement) selectedElement = selectedComponentElement;
    }

    if (!selectedElement) {
      return {};
    }

    active.element = selectedElement;
    return active;
  }

  static isOnlySegmentInLine(document: vscode.TextDocument, segment: EdiSegment): boolean {
    if (!segment) return false;
    const segmentStartPosition = EdiUtils.getSegmentStartPosition(document, segment);
    const segmentEndPosition = EdiUtils.getSegmentEndPosition(document, segment, true);
    if (segment.endingDelimiter !== "\n" && segmentStartPosition.line !== segmentEndPosition.line) return false;
    const segmentLineNumber = segmentStartPosition.line;
    const documentContentInLine = document.lineAt(segmentLineNumber).text;
    const leftStr = documentContentInLine.replace(segment.segmentStr?.trim() ?? "", "");
    if (leftStr.includes(constants.ediDocument.lineCommentSymbol)) {
      const documentContentInLineWithoutComment = leftStr.split(constants.ediDocument.lineCommentSymbol)[0];
      return documentContentInLineWithoutComment.trim().length === 0;
    }

    return leftStr.trim().length === 0;
  }
}
