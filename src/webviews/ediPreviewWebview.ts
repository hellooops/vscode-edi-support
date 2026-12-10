import * as vscode from "vscode";
import WebviewProvider from "./webviewProvider";

// TODO: only update relative webview if edi file is changed.

export const DEFAULT_DOCUMENT_CHANGE_DEBOUNCE_DELAY_MS = 150;

const webviewsProvidersMap: Map<string, WebviewProvider> = new Map();
const pendingUpdateTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
let previewEventsRegistered = false;
let documentChangeDebounceDelayMs = DEFAULT_DOCUMENT_CHANGE_DEBOUNCE_DELAY_MS;

function getDocumentKey(document: vscode.TextDocument) {
  return document.uri?.toString() ?? document.fileName;
}

function clearPendingPreviewUpdate(documentKey: string) {
  const timer = pendingUpdateTimers.get(documentKey);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingUpdateTimers.delete(documentKey);
  }
}

function clearAllPendingPreviewUpdates() {
  pendingUpdateTimers.forEach(timer => clearTimeout(timer));
  pendingUpdateTimers.clear();
}

export function schedulePreviewUpdate(
  webviewProvider: WebviewProvider,
  document: vscode.TextDocument,
  delayMs: number = documentChangeDebounceDelayMs
) {
  const documentKey = getDocumentKey(document);
  clearPendingPreviewUpdate(documentKey);
  const timer = setTimeout(() => {
    pendingUpdateTimers.delete(documentKey);
    if (webviewsProvidersMap.get(documentKey) !== webviewProvider) {
      return;
    }
    webviewProvider.update(document).catch(() => undefined);
  }, delayMs);
  pendingUpdateTimers.set(documentKey, timer);
}

export function createWebview(context: vscode.ExtensionContext) {
  const currentDocument = vscode.window.activeTextEditor?.document;
  if (!currentDocument) return;
  const documentKey = getDocumentKey(currentDocument);
  let webviewProvider = webviewsProvidersMap.get(documentKey);
  if (webviewProvider) {
    webviewProvider.panel?.reveal(webviewProvider.panel.viewColumn, true);
    return;
  }

  webviewProvider = new WebviewProvider(currentDocument.fileName, context);
  webviewProvider.create(currentDocument);
  webviewProvider.onDidDispose(() => {
    clearPendingPreviewUpdate(documentKey);
    webviewsProvidersMap.delete(documentKey);
  });
  webviewsProvidersMap.set(documentKey, webviewProvider);
  ensurePreviewEventsRegistered(context);
}

export async function exportPreviewHtml(panel?: vscode.WebviewPanel) {
  const activePanel = panel ?? [...webviewsProvidersMap.values()].find(item => item.panel?.active)?.panel ?? (vscode.window.activeTextEditor
    ? webviewsProvidersMap.get(getDocumentKey(vscode.window.activeTextEditor.document))?.panel
    : undefined);
  if (!activePanel) {
    return;
  }

  const provider = [...webviewsProvidersMap.values()].find(item => item.panel === activePanel);
  await provider?.exportHtml();
}

export function ensurePreviewEventsRegistered(
  context: vscode.ExtensionContext,
  options?: { documentChangeDebounceDelayMs?: number }
) {
  if (options?.documentChangeDebounceDelayMs !== undefined) {
    documentChangeDebounceDelayMs = options.documentChangeDebounceDelayMs;
  }
  if (previewEventsRegistered) {
    return;
  }

  previewEventsRegistered = true;
  const textDocumentDisposable = vscode.workspace.onDidChangeTextDocument(event => {
    if (!event?.document) return;
    if (event.contentChanges && event.contentChanges.length === 0) return;
    const webviewProvider = webviewsProvidersMap.get(getDocumentKey(event.document));
    if (!webviewProvider) return;
    schedulePreviewUpdate(webviewProvider, event.document);
  });
  const selectionDisposable = vscode.window.onDidChangeTextEditorSelection(event => {
    if (!event.textEditor.document) return;
    const webviewProvider = webviewsProvidersMap.get(getDocumentKey(event.textEditor.document));
    if (!webviewProvider) return;
    const startOffset = event.textEditor.document.offsetAt(event.selections[0].start);
    webviewProvider.onSelectionChange(startOffset).catch(() => undefined);
  });
  const cleanupDisposable = new vscode.Disposable(() => {
    textDocumentDisposable.dispose();
    selectionDisposable.dispose();
    clearAllPendingPreviewUpdates();
    const openProviders = Array.from(webviewsProvidersMap.values());
    webviewsProvidersMap.clear();
    openProviders.forEach(provider => {
      try {
        provider.panel?.dispose();
      } catch {
        // one panel failing to dispose must not leave the others uncleaned
      }
    });
    previewEventsRegistered = false;
  });
  context.subscriptions.push(textDocumentDisposable, selectionDisposable, cleanupDisposable);
}

export const previewWebviewTestHooks = {
  resetRegistrationState() {
    previewEventsRegistered = false;
    clearAllPendingPreviewUpdates();
    documentChangeDebounceDelayMs = DEFAULT_DOCUMENT_CHANGE_DEBOUNCE_DELAY_MS;
  },
  setDocumentChangeDebounceDelay(delayMs: number) {
    documentChangeDebounceDelayMs = delayMs;
  },
  getDocumentChangeDebounceDelay() {
    return documentChangeDebounceDelayMs;
  },
  hasPendingUpdate(documentKey: string) {
    return pendingUpdateTimers.has(documentKey);
  },
  getPendingUpdateCount() {
    return pendingUpdateTimers.size;
  },
  clearPendingUpdates() {
    clearAllPendingPreviewUpdates();
  }
};
