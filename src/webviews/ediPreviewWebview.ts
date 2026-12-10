import * as vscode from "vscode";
import WebviewProvider from "./webviewProvider";

// TODO: change to existing webview if already exists
// TODO: only update relative webview if edi file is changed.

export const DEFAULT_DOCUMENT_CHANGE_DEBOUNCE_DELAY_MS = 150;

const webviewsProvidersMap: Map<string, WebviewProvider> = new Map();
const pendingUpdateTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
let previewEventsRegistered = false;
let documentChangeDebounceDelayMs = DEFAULT_DOCUMENT_CHANGE_DEBOUNCE_DELAY_MS;

function clearPendingPreviewUpdate(fileName: string) {
  const timer = pendingUpdateTimers.get(fileName);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingUpdateTimers.delete(fileName);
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
  const fileName = document.fileName;
  clearPendingPreviewUpdate(fileName);
  const timer = setTimeout(() => {
    pendingUpdateTimers.delete(fileName);
    if (webviewsProvidersMap.get(fileName) !== webviewProvider) {
      return;
    }
    webviewProvider.update(document).catch(() => undefined);
  }, delayMs);
  pendingUpdateTimers.set(fileName, timer);
}

export function createWebview(context: vscode.ExtensionContext) {
  const currentDocument = vscode.window.activeTextEditor?.document;
  if (!currentDocument) return;
  const fileName = currentDocument.fileName;
  let webviewProvider = webviewsProvidersMap.get(fileName);
  if (webviewProvider) {
    return;
  }

  webviewProvider = new WebviewProvider(fileName, context);
  webviewProvider.create(currentDocument);
  webviewProvider.onDidDispose(() => {
    clearPendingPreviewUpdate(fileName);
    webviewsProvidersMap.delete(fileName);
  });
  webviewsProvidersMap.set(fileName, webviewProvider);
  ensurePreviewEventsRegistered(context);
}

export async function exportPreviewHtml(panel?: vscode.WebviewPanel) {
  const activePanel = panel ?? [...webviewsProvidersMap.values()].find(item => item.panel?.active)?.panel ?? (vscode.window.activeTextEditor
    ? webviewsProvidersMap.get(vscode.window.activeTextEditor.document.fileName)?.panel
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
    const webviewProvider = webviewsProvidersMap.get(event.document.fileName);
    if (!webviewProvider) return;
    schedulePreviewUpdate(webviewProvider, event.document);
  });
  const selectionDisposable = vscode.window.onDidChangeTextEditorSelection(event => {
    if (!event.textEditor.document) return;
    const webviewProvider = webviewsProvidersMap.get(event.textEditor.document.fileName);
    if (!webviewProvider) return;
    const startOffset = event.textEditor.document.offsetAt(event.selections[0].start);
    webviewProvider.onSelectionChange(startOffset).catch(() => undefined);
  });
  const cleanupDisposable = new vscode.Disposable(() => {
    textDocumentDisposable.dispose();
    selectionDisposable.dispose();
    clearAllPendingPreviewUpdates();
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
  hasPendingUpdate(fileName: string) {
    return pendingUpdateTimers.has(fileName);
  },
  getPendingUpdateCount() {
    return pendingUpdateTimers.size;
  },
  clearPendingUpdates() {
    clearAllPendingPreviewUpdates();
  }
};
