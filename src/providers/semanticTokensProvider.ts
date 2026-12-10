import * as vscode from "vscode";
import { IProvidable } from "../interfaces/providable";
import { EdiSegment, EdiElement, EdiType, EdiMessageSeparators } from "edi-parser";
import { EdiUtils } from "../utils/ediUtils";

const TokenTypes = {
  EdiSegmentId: "edisupportsegmentid",
  EdiSegmentSeparator: "edisupportseparator",
  EdiDataElementSeparator: "edisupportseparator",
  EdiComponentElementSeparator: "edisupportseparator",
  EdiComment: "edisupportcomment",
  EdiValueTypeNumber: "edisupportvaluetypenumber",
  EdiValueTypeDatetime: "edisupportvaluetypedatetime",
  EdiValueTypeQualifier: "edisupportvaluetypequalifier",
  EdiValueTypeOther: "edisupportvaluetypeother",
};

const legend = new vscode.SemanticTokensLegend(Array.from(new Set(Object.values(TokenTypes))));

export class SemanticTokensProvider implements vscode.DocumentSemanticTokensProvider, IProvidable {
  ediType?: EdiType;
  onDidChangeSemanticTokens?: vscode.Event<void> | undefined;
  async provideDocumentSemanticTokens(document: vscode.TextDocument, token: vscode.CancellationToken): Promise<vscode.SemanticTokens | undefined> {
    if (token?.isCancellationRequested) return undefined;
    const { parser, ediType } = EdiUtils.getEdiParser(document);
    this.ediType = ediType;
    if (!parser) return;
    const ediDocument = await EdiUtils.getParsedEdiDocument(document);
    if (token?.isCancellationRequested) return undefined;
    if (!ediDocument) {
      return;
    }
    const segments = ediDocument.getSegments(true);
    if (!segments || segments.length <= 0) {
      return;
    }

    const tokensBuilder = new vscode.SemanticTokensBuilder(legend);
    for (const segment of segments) {
      if (token?.isCancellationRequested) return undefined;
      this.buildSegmentSemanticTokens(document, tokensBuilder, segment, ediDocument.separators);
    }


    for (const comment of ediDocument.commentsAfterDocument) {
      if (token?.isCancellationRequested) return undefined;
      const commentRange = EdiUtils.getCommentRange(document, comment);
      tokensBuilder.push(
        commentRange,
        TokenTypes.EdiComment,
      );
    }

    return tokensBuilder.build();
  }
  public registerFunctions(): vscode.Disposable[] {
    return [
      vscode.languages.registerDocumentSemanticTokensProvider({ language: EdiType.X12 }, this, legend),
      vscode.languages.registerDocumentSemanticTokensProvider({ language: EdiType.EDIFACT }, this, legend),
      vscode.languages.registerDocumentSemanticTokensProvider({ language: EdiType.VDA }, this, legend),
    ];
  }

  private buildSegmentSemanticTokens(document: vscode.TextDocument, builder: vscode.SemanticTokensBuilder, segment: EdiSegment, separators: EdiMessageSeparators) {
    builder.push(
      EdiUtils.getSegmentIdRange(document, segment),
      TokenTypes.EdiSegmentId,
    );

    for (const comment of segment.comments) {
      const commentRange = EdiUtils.getCommentRange(document, comment);
      builder.push(
        commentRange,
        TokenTypes.EdiComment,
      );
    }

    const segmentDelimiterRange = EdiUtils.getSegmentDelimiterRange(document, segment);
    if (segmentDelimiterRange) {
      builder.push(
        segmentDelimiterRange,
        TokenTypes.EdiSegmentSeparator,
      );
    }

    for (let i = 0; i < segment.elements.length; i++) {
      const ele = segment.elements[i];
      this.buildElementSemanticTokens(document, builder, segment, ele, separators);
    }
  }

  private buildElementSemanticTokens(document: vscode.TextDocument, builder: vscode.SemanticTokensBuilder, segment: EdiSegment, element: EdiElement, separators: EdiMessageSeparators) {
    const elementSeparator = element.separator;
    const isDataElementSeparator = elementSeparator === separators.dataElementSeparator;

    if (element.isComposite()) {
      for (const componentElement of element.components!) {
        this.buildElementSemanticTokens(document, builder, segment, componentElement, separators);
      }
    } else {
      if (element.separator) {
        builder.push(
          EdiUtils.getElementSeparatorRange(document, segment, element),
          isDataElementSeparator ? TokenTypes.EdiDataElementSeparator : TokenTypes.EdiComponentElementSeparator,
        );
      }

      if (element.value) {
        let tokenType: string;
        if (element?.ediReleaseSchemaElement?.qualifierRef) {
          tokenType = TokenTypes.EdiValueTypeQualifier;
        } else if (element?.ediReleaseSchemaElement?.dataType === "N" || element?.ediReleaseSchemaElement?.dataType === "R" ) {
          tokenType = TokenTypes.EdiValueTypeNumber;
        } else if (element?.ediReleaseSchemaElement?.dataType === "DT") {
          tokenType = TokenTypes.EdiValueTypeDatetime;
        } else {
          tokenType = TokenTypes.EdiValueTypeOther;
        }
        const elementValueRange = element.separator ? EdiUtils.getElementWithoutSeparatorRange(document, segment, element) : EdiUtils.getElementRange(document, segment, element);
        builder.push(
          elementValueRange,
          tokenType,
        );
      }
    }
  }
}
