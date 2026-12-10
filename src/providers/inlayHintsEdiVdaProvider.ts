import * as vscode from "vscode";
import { EdiType } from "edi-parser";
import { InlayHintsEdiProvider } from "./inlayHintsEdiProvider";
import * as constants from "../constants";
import { EdiUtils } from "../utils/ediUtils";

export class InlayHintsEdiVdaProvider extends InlayHintsEdiProvider {
  async provideInlayHints(document: vscode.TextDocument, range: vscode.Range, token: vscode.CancellationToken): Promise<vscode.InlayHint[] | null | undefined> {
    if (token?.isCancellationRequested) {
      return [];
    }
    const enableElementIndexAnnotation = !!vscode.workspace.getConfiguration(constants.configuration.ediSupport).get(constants.configuration.enableElementIndexAnnotation);
    if (!enableElementIndexAnnotation) {
      return [];
    }
    const { parser } = EdiUtils.getEdiParser(document)!;
    if (!parser) {
      return [];
    }

    const ediDocument = await EdiUtils.getParsedEdiDocument(document);
    if (token?.isCancellationRequested) {
      return [];
    }
    if (!ediDocument) {
      return [];
    }
    const segments = ediDocument.getSegments(true);
    const rangeStart = range ? document.offsetAt(range.start) : undefined;
    const rangeEnd = range ? document.offsetAt(range.end) : undefined;

    const inlayHints: vscode.InlayHint[] = [];
    for (const segment of segments) {
      if (token?.isCancellationRequested) {
        return [];
      }
      if (rangeStart !== undefined && rangeEnd !== undefined) {
        if (!this.isSegmentInRange(segment, rangeStart, rangeEnd)) {
          continue;
        }
      }
      if (!segment.elements) {
        continue;
      }
      for (const ele of segment.elements) {
        const inlayHint = new vscode.InlayHint(
          EdiUtils.getElementStartPosition(document, segment, ele),
          ele.designatorIndex
        );
        inlayHint.paddingLeft = true;
        inlayHints.push(inlayHint);
      }
    }

    return inlayHints;
  }

  getLanguageId(): string {
    return EdiType.VDA;
  }
}
