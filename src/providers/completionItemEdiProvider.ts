import * as vscode from "vscode";
import { IProvidable } from "../interfaces/providable";
import { EdiDocument, EdiElement, EdiSegment, EdiType, EdiSchema } from "edi-parser";
import { EdiUtils } from "../utils/ediUtils";

export class CompletionItemEdiProvider implements vscode.CompletionItemProvider, IProvidable {
  async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken, context: vscode.CompletionContext): Promise<vscode.CompletionItem[] | vscode.CompletionList<vscode.CompletionItem>> {
    const { parser } = EdiUtils.getEdiParser(document);
    if (!parser) {
      return [];
    }

    const ediDocument = await EdiUtils.getParsedEdiDocument(document);
    if (!ediDocument) {
      return [];
    }

    const segments = ediDocument.getSegments(true);
    let realPosition = document.offsetAt(
      new vscode.Position(position.line, position.character)
    );
    const { element, segment } = EdiUtils.getSegmentOrElementByPosition(realPosition, segments);
    if (!segment) return [];

    if (element) {
      return this.getElementCompletionItems(element);
    } else {
      return this.getSegmentCompletionItems(this.resolveSegmentSchema(segment, ediDocument, parser.schema));
    }
  }
  resolveCompletionItem?(item: vscode.CompletionItem, token: vscode.CancellationToken): vscode.ProviderResult<vscode.CompletionItem> {
    return item;
  }

  // parser.schema is cleared when a transaction set ends (SE/UNT), so resolve
  // the schema retained on the enclosing transaction set first and only fall
  // back to parser.schema (e.g. for an unclosed transaction set).
  private resolveSegmentSchema(segment: EdiSegment, ediDocument: EdiDocument, fallbackSchema: EdiSchema | undefined): EdiSchema | undefined {
    const visited = new Set<EdiSegment>();
    let current: EdiSegment | undefined = segment;
    let functionalGroup = segment.functionalGroupParent;
    while (current && !visited.has(current)) {
      visited.add(current);
      if (!functionalGroup) {
        functionalGroup = current.functionalGroupParent;
      }
      const schema = current.transactionSetParent?.schema;
      if (schema) {
        return schema;
      }
      current = current.parentSegment;
    }

    // Start/end segments (ST/SE, UNH/UNT) link to their functional group, not
    // to the transaction set.
    const schemaFromFunctionalGroup = functionalGroup?.transactionSets.find(
      transactionSet => transactionSet.startSegment === segment || transactionSet.endSegment === segment
    )?.schema;
    if (schemaFromFunctionalGroup) {
      return schemaFromFunctionalGroup;
    }

    // Synthetic loop segments have no transactionSetParent of their own.
    const transactionSets = ediDocument?.interchanges?.flatMap(
      interchange => interchange.functionalGroups?.flatMap(functionalGroupItem => functionalGroupItem.transactionSets ?? []) ?? []
    ) ?? [];
    const containingTransactionSet = transactionSets.find(transactionSet =>
      transactionSet.schema
      && (transactionSet.startSegment === segment
        || transactionSet.endSegment === segment
        || this.containsSegment(transactionSet.segments, segment))
    );
    if (containingTransactionSet?.schema) {
      return containingTransactionSet.schema;
    }

    return fallbackSchema;
  }

  private containsSegment(segments: EdiSegment[] | undefined, target: EdiSegment): boolean {
    return segments?.some(current => current === target || this.containsSegment(current.Loop, target)) ?? false;
  }

  private getSegmentCompletionItems(schema: EdiSchema | undefined): vscode.CompletionItem[] {
    if (!schema) return [];
    const segments = schema.ediReleaseSchema.segments;
    if (!segments) return [];
    return Object.entries(segments).map(([segmentName, seg]) => {
      const completionItem = new vscode.CompletionItem(segmentName, vscode.CompletionItemKind.Value);
      completionItem.detail = seg.desc;
      completionItem.documentation = seg.purpose;
      completionItem.keepWhitespace = true;
      return completionItem;
    });
  }

  private getElementCompletionItems(element: EdiElement): vscode.CompletionItem[] {
    const codes = element.ediReleaseSchemaElement?.getCodes();
    if (!codes) return [];
    return codes.map(code => {
      const completionItem = new vscode.CompletionItem(code.value, vscode.CompletionItemKind.Value);
      completionItem.detail = code.desc;
      completionItem.documentation = code.desc;
      completionItem.keepWhitespace = true;
      return completionItem;
    });
  }

  public registerFunctions(): vscode.Disposable[] {
    return [
      vscode.languages.registerCompletionItemProvider({ language: EdiType.X12 }, this, "*", "+", ":"),
      vscode.languages.registerCompletionItemProvider({ language: EdiType.EDIFACT }, this, "*", "+", ":"),
    ];
  }
}
