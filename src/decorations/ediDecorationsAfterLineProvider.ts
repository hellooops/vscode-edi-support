import * as vscode from "vscode";
import { EdiElement, EdiSegment } from "edi-parser";
import { EdiUtils } from "../utils/ediUtils";
import * as constants from "../constants";
import { StringBuilder } from "../utils/utils";
import { EdiDecorationsProviderBase } from "./ediDecorationsProviderBase";

export class EdiDecorationsAfterLineProvider extends EdiDecorationsProviderBase {
  private refreshGeneration = 0;

  decorationType: vscode.TextEditorDecorationType = vscode.window.createTextEditorDecorationType({
    rangeBehavior: vscode.DecorationRangeBehavior.OpenOpen,
    after: {
      margin: "0 0 0 3em",
      textDecoration: "none",
      color: new vscode.ThemeColor(constants.colors.trailingLineForegroundColor)
    }
  });

  override dispose(): void {
    this.refreshGeneration++;
    super.dispose();
  }

  async refreshDecorations(document: vscode.TextDocument, startOffset: number, editor?: vscode.TextEditor): Promise<void> {
    const generation = ++this.refreshGeneration;
    if (this.isDisposed) {
      return;
    }

    if (!document || document.isClosed || (editor && editor.document !== document)) {
      return;
    }

    if (!EdiUtils.isDocumentSupported(document)) {
      this.clearDecorations(editor);
      return;
    }

    const enableTrailingAnnotations = !!vscode.workspace.getConfiguration(constants.configuration.ediSupport).get(constants.configuration.enableTrailingAnnotations);
    if (!enableTrailingAnnotations) {
      this.clearDecorations(editor);
      return;
    }

    const { parser } = EdiUtils.getEdiParser(document);
    if (!parser) {
      this.clearDecorations(editor);
      return;
    }

    const documentVersion = document.version;
    const ediDocument = await EdiUtils.getParsedEdiDocument(document);
    const activeTextEditor = vscode.window.activeTextEditor;
    if (this.isDisposed || this.refreshGeneration !== generation || document.isClosed || document.version !== documentVersion ||
      (editor && editor.document !== document) ||
      (!editor && activeTextEditor && activeTextEditor.document !== document)) {
      return;
    }

    if (!ediDocument) {
      this.clearDecorations(editor);
      return;
    }

    const segments = ediDocument.getSegments(true);
    const { element, segment } = EdiUtils.getSegmentOrElementByPosition(startOffset, segments);
    if (!segment || !EdiUtils.isOnlySegmentInLine(document, segment)) {
      this.clearDecorations(editor);
      return;
    }

    const lineAnnotation = element ? EdiDecorationsAfterLineProvider.getElementAnnotation(element) : EdiDecorationsAfterLineProvider.getSegmentAnnotation(segment);
    const segmentRange = segment.endingDelimiter === "\n" ? EdiUtils.getSegmentRange(document, segment) : EdiUtils.getSegmentRange(document, segment, true);
    this.setDecorations([
      {
        renderOptions: {
          after: {
            contentText: lineAnnotation,
          }
        },
        range: segmentRange
      }
    ], editor);
  }

  private static getElementAnnotation(element: EdiElement): string {
    const annotation = new StringBuilder();
    annotation.append(element.getDesignatorWithId());
    if (element.ediReleaseSchemaElement?.desc) {
      annotation.append(`: ${element.ediReleaseSchemaElement?.desc}`);
    }

    if (element.ediReleaseSchemaElement?.qualifierRef && element.value) {
      const elementValueCode = element?.ediReleaseSchemaElement?.getCodeByValue(element.value);
      if (elementValueCode) {
        annotation.append(`, ${element.value}: ${elementValueCode.desc}`);
      }
    }

    return annotation.toString();
  }

  private static getSegmentAnnotation(segment: EdiSegment): string {
    return segment.getDesc() ? `${segment.id}: ${segment.getDesc()}` : segment.id;
  }

  registerDecorations(): vscode.Disposable[] {
    return [
      vscode.window.onDidChangeTextEditorSelection(async (e) => {
        if (this.isDisposed) {
          return;
        }

        const textEditor = e?.textEditor;
        if (!textEditor?.document || textEditor.document.isClosed) {
          return;
        }

        if (!EdiUtils.isDocumentSupported(textEditor.document)) {
          this.refreshGeneration++;
          this.clearDecorations(textEditor);
          return;
        }

        const selection = e.selections?.[0];
        if (!selection) {
          this.refreshGeneration++;
          this.clearDecorations(textEditor);
          return;
        }

        let startOffset: number;
        try {
          startOffset = textEditor.document.offsetAt(selection.start);
        } catch {
          return;
        }

        await this.refreshDecorations(textEditor.document, startOffset, textEditor).catch(() => undefined);
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (this.isDisposed || !e.affectsConfiguration(constants.configuration.ediSupport)) {
          return;
        }

        const enableTrailingAnnotations = !!vscode.workspace.getConfiguration(constants.configuration.ediSupport).get(constants.configuration.enableTrailingAnnotations);
        if (!enableTrailingAnnotations) {
          this.refreshGeneration++;
          const visibleTextEditors = vscode.window.visibleTextEditors ?? [];
          if (visibleTextEditors.length > 0) {
            for (const visibleEditor of visibleTextEditors) {
              this.clearDecorations(visibleEditor);
            }
          } else if (vscode.window.activeTextEditor) {
            this.clearDecorations(vscode.window.activeTextEditor);
          }
          return;
        }

        const activeEditor = vscode.window.activeTextEditor;
        if (!activeEditor?.document || activeEditor.document.isClosed || !EdiUtils.isDocumentSupported(activeEditor.document)) {
          return;
        }

        const selection = activeEditor.selections?.[0];
        if (!selection) {
          return;
        }

        let startOffset: number;
        try {
          startOffset = activeEditor.document.offsetAt(selection.start);
        } catch {
          return;
        }

        void this.refreshDecorations(activeEditor.document, startOffset, activeEditor).catch(() => undefined);
      }),
      {
        dispose: () => {
          this.dispose();
        }
      }
    ];
  }
}
