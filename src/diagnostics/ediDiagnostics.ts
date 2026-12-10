import * as vscode from "vscode";
import { EdiType, type DiagnosticError, DiagnosticErrorSeverity } from "edi-parser";
import { IDiagnosticsable } from "../interfaces/diagnosticsable";
import { EdiUtils } from "../utils/ediUtils";
import * as constants from "../constants";

export class DiagnosticsWithContext extends vscode.Diagnostic {
  others: any;
}

export class EdiDiagnosticsMgr implements IDiagnosticsable {
  constructor(private readonly debounceMs: number = 150) {}

  async refreshDiagnostics(document: vscode.TextDocument, ediDiagnostics: vscode.DiagnosticCollection, shouldAbort?: () => boolean): Promise<void> {
    if (shouldAbort?.()) {
      return;
    }
    if (!EdiUtils.isLanguageSupported(document.languageId)) {
      return;
    }

    const { parser, ediType } = EdiUtils.getEdiParser(document);
    if (!parser) {
      return;
    }

    if (ediType === EdiType.UNKNOWN) {
      return;
    }

    const documentVersion = document.version;
    const ediDocument = await EdiUtils.getParsedEdiDocument(document);
    if (document.version !== documentVersion || document.isClosed || shouldAbort?.()) {
      return;
    }
    if (!ediDocument) {
      return;
    }
    const errors = ediDocument.getErrors({
      ignoreRequired: ediType === EdiType.VDA
    });
    const vscodeDiagnostics = errors.map(error => this.ediDiagnosticsToVscodeDiagnostics(document, error));
    ediDiagnostics.set(document.uri, vscodeDiagnostics);
  }

  ediDiagnosticsToVscodeDiagnostics(document: vscode.TextDocument, error: DiagnosticError): DiagnosticsWithContext {
    let range: vscode.Range;
    if (error.errorSegment) {
      range = EdiUtils.getSegmentIdRange(document, error.errorSegment);
    } else if (error.errorElement) {
      range = EdiUtils.getElementRange(document, error.errorElement.segment, error.errorElement);
    } else {
      range = new vscode.Range(document.positionAt(0), document.positionAt(0));
    }

    const diagnostic = new DiagnosticsWithContext(
      range,
      error.error,
      this.ediDiagnosticErrorSeverityToVscodeDiagnosticSeverity(error.severity),
    );
    diagnostic.code = error.code;
    diagnostic.source = constants.diagnostic.source;
    diagnostic.others = error.others;
    return diagnostic;
  }

  private ediDiagnosticErrorSeverityToVscodeDiagnosticSeverity(severity: DiagnosticErrorSeverity): vscode.DiagnosticSeverity {
    if (severity === DiagnosticErrorSeverity.ERROR) {
      return vscode.DiagnosticSeverity.Error;
    } else if (severity === DiagnosticErrorSeverity.WARNING) {
      return vscode.DiagnosticSeverity.Warning;
    } else {
      throw new Error("Unsupported DiagnosticErrorSeverity: " + severity);
    }
  }

  registerDiagnostics(): vscode.Disposable[] {
    const ediDiagnostics = vscode.languages.createDiagnosticCollection(constants.diagnostic.diagnosticCollectionId);
    const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const clearPendingTimer = (uri: string) => {
      const timer = pendingTimers.get(uri);
      if (timer) {
        clearTimeout(timer);
        pendingTimers.delete(uri);
      }
    };
    let isDisposed = false;
    let configGeneration = 0;
    const runRefresh = (document: vscode.TextDocument) => {
      if (isDisposed) {
        return;
      }
      clearPendingTimer(document.uri.toString());
      const generationAtRefreshStart = configGeneration;
      void this.refreshDiagnostics(document, ediDiagnostics, () => isDisposed || configGeneration !== generationAtRefreshStart).catch(() => undefined);
    };
    if (vscode.window.activeTextEditor) {
      runRefresh(vscode.window.activeTextEditor.document);
    }
    return [
      ediDiagnostics,
      vscode.window.onDidChangeActiveTextEditor(editor => {
        if (editor) {
          runRefresh(editor.document);
        }
      }),
      vscode.workspace.onDidChangeTextDocument(e => {
        if (isDisposed || e.contentChanges.length === 0) {
          return;
        }
        if (!EdiUtils.isLanguageSupported(e.document.languageId)) {
          return;
        }
        const uri = e.document.uri.toString();
        clearPendingTimer(uri);
        const timer = setTimeout(() => {
          pendingTimers.delete(uri);
          runRefresh(e.document);
        }, this.debounceMs);
        pendingTimers.set(uri, timer);
      }),
      vscode.workspace.onDidCloseTextDocument(doc => {
        if (isDisposed) {
          return;
        }
        clearPendingTimer(doc.uri.toString());
        if (doc.isClosed) {
          ediDiagnostics.delete(doc.uri);
        }
      }),
      vscode.workspace.onDidChangeConfiguration(e => {
        if (isDisposed || !e.affectsConfiguration(constants.configuration.ediSupport)) {
          return;
        }
        configGeneration++;
        EdiUtils.clearCache();
        const visibleEditors = vscode.window.visibleTextEditors;
        if (visibleEditors && visibleEditors.length > 0) {
          const refreshedUris = new Set<string>();
          visibleEditors.forEach(editor => {
            const uri = editor.document.uri.toString();
            if (refreshedUris.has(uri)) {
              return;
            }
            refreshedUris.add(uri);
            runRefresh(editor.document);
          });
        } else if (vscode.window.activeTextEditor) {
          runRefresh(vscode.window.activeTextEditor.document);
        }
      }),
      new vscode.Disposable(() => {
        isDisposed = true;
        pendingTimers.forEach(timer => clearTimeout(timer));
        pendingTimers.clear();
      }),
    ];
  }
}
