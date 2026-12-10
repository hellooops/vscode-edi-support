import * as vscode from "vscode";
import { EdiUtils } from "../utils/ediUtils";
import * as constants from "../constants";
import { EdiDecorationsProviderBase } from "./ediDecorationsProviderBase";

export class EdiDecorationsBeforeLineProvider extends EdiDecorationsProviderBase {
  private readonly debounceMs: number;
  private configGeneration = 0;

  constructor(debounceMs: number = 150) {
    super();
    this.debounceMs = debounceMs;
  }

  decorationType: vscode.TextEditorDecorationType = vscode.window.createTextEditorDecorationType({
    rangeBehavior: vscode.DecorationRangeBehavior.OpenOpen,
    before: {
      textDecoration: "none",
      color: new vscode.ThemeColor(constants.colors.trailingLineForegroundColor)
    }
  });

  async refreshDecorations(document: vscode.TextDocument, editor?: vscode.TextEditor): Promise<void> {
    if (this.isDisposed) {
      return;
    }

    if (editor && editor.document !== document) {
      return;
    }

    const indentSegmentsInLoop = vscode.workspace.getConfiguration(constants.configuration.ediSupport).get(constants.configuration.formatting.indentSegmentsInLoop);
    if (!indentSegmentsInLoop) {
      this.clearDecorations(editor);
      return;
    }

    const documentVersion = document.version;
    const configGeneration = this.configGeneration;
    const ediDocument = await EdiUtils.getParsedEdiDocument(document);
    if (this.isDisposed || this.configGeneration !== configGeneration || document.version !== documentVersion || (editor && editor.document !== document)) {
      return;
    }

    if (!ediDocument) {
      this.clearDecorations(editor);
      return;
    }

    const segments = ediDocument.getSegments(true);
    const decorations: vscode.DecorationOptions[] = segments.filter(segment => EdiUtils.isOnlySegmentInLine(document, segment)).map(segment => {
      return {
        renderOptions: {
          before: {
            contentText: "",
            width: `${segment.getLevel() * 2}ch`
          },
        },
        range: EdiUtils.getSegmentRange(document, segment)
      };
    });
    this.setDecorations(decorations, editor);
  }

  registerDecorations(): vscode.Disposable[] {
    const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

    const runRefresh = (document: vscode.TextDocument, editor?: vscode.TextEditor): void => {
      void this.refreshDecorations(document, editor).catch(() => undefined);
    };

    const refreshEditors = async (editors: readonly vscode.TextEditor[]): Promise<void> => {
      for (const editor of editors) {
        if (EdiUtils.isDocumentSupported(editor.document)) {
          await this.refreshDecorations(editor.document, editor).catch(() => undefined);
        }
      }
    };

    for (const editor of vscode.window.visibleTextEditors ?? []) {
      if (EdiUtils.isDocumentSupported(editor.document)) {
        runRefresh(editor.document, editor);
      }
    }

    return [
      vscode.workspace.onDidChangeConfiguration(async (e) => {
        if (!e.affectsConfiguration(constants.configuration.ediSupport)) {
          return;
        }

        this.configGeneration++;

        const visibleTextEditors = vscode.window.visibleTextEditors ?? [];
        if (visibleTextEditors.length > 0) {
          await refreshEditors(visibleTextEditors).catch(() => undefined);
        } else if (vscode.window.activeTextEditor) {
          await refreshEditors([vscode.window.activeTextEditor]).catch(() => undefined);
        }
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length === 0) {
          return;
        }

        const matchingEditors = (vscode.window.visibleTextEditors ?? []).filter((editor) => editor.document === e.document);
        if (matchingEditors.length === 0) {
          return;
        }

        if (!EdiUtils.isDocumentSupported(e.document)) {
          return;
        }

        const uriKey = e.document.uri.toString();
        const existingTimer = debounceTimers.get(uriKey);
        if (existingTimer) {
          clearTimeout(existingTimer);
        }

        const timer = setTimeout(() => {
          debounceTimers.delete(uriKey);
          for (const editor of vscode.window.visibleTextEditors ?? []) {
            if (editor.document === e.document && EdiUtils.isDocumentSupported(editor.document)) {
              runRefresh(editor.document, editor);
            }
          }
        }, this.debounceMs);
        debounceTimers.set(uriKey, timer);
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        const uriKey = document.uri.toString();
        const timer = debounceTimers.get(uriKey);
        if (timer) {
          clearTimeout(timer);
          debounceTimers.delete(uriKey);
        }
      }),
      vscode.window.onDidChangeActiveTextEditor(async (e) => {
        if (!e || !EdiUtils.isDocumentSupported(e.document)) {
          return;
        }

        await this.refreshDecorations(e.document, e).catch(() => undefined);
      }),
      vscode.window.onDidChangeVisibleTextEditors(async (editors) => {
        await refreshEditors(editors).catch(() => undefined);
      }),
      {
        dispose: () => {
          for (const timer of debounceTimers.values()) {
            clearTimeout(timer);
          }
          debounceTimers.clear();
          this.dispose();
        }
      }
    ];
  }
}
