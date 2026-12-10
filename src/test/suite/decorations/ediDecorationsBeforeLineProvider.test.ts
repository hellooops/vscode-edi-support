import * as assert from "assert";
import * as vscode from "vscode";

import * as constants from "../../../constants";
import { EdiSegment } from "edi-parser";
import { EdiDecorationsBeforeLineProvider } from "../../../decorations/ediDecorationsBeforeLineProvider";
import { EdiUtils } from "../../../utils/ediUtils";
import { EdiMockFactory } from "../mocks/ediMockFactory";

suite("EdiDecorationsBeforeLineProvider Test Suite", () => {
  let provider: EdiDecorationsBeforeLineProvider;
  let originalActiveTextEditor: typeof vscode.window.activeTextEditor;
  let originalVisibleTextEditors: typeof vscode.window.visibleTextEditors;
  let originalGetConfiguration: typeof vscode.workspace.getConfiguration;
  let originalGetEdiParser: typeof EdiUtils.getEdiParser;
  let originalGetParsedEdiDocument: typeof EdiUtils.getParsedEdiDocument;
  let originalIsOnlySegmentInLine: typeof EdiUtils.isOnlySegmentInLine;
  let originalGetSegmentRange: typeof EdiUtils.getSegmentRange;
  let originalIsDocumentSupported: typeof EdiUtils.isDocumentSupported;
  let originalOnDidChangeConfiguration: typeof vscode.workspace.onDidChangeConfiguration;
  let originalOnDidChangeTextDocument: typeof vscode.workspace.onDidChangeTextDocument;
  let originalOnDidCloseTextDocument: typeof vscode.workspace.onDidCloseTextDocument;
  let originalOnDidChangeTextEditorSelection: typeof vscode.window.onDidChangeTextEditorSelection;
  let originalOnDidChangeActiveTextEditor: typeof vscode.window.onDidChangeActiveTextEditor;
  let originalOnDidChangeVisibleTextEditors: typeof vscode.window.onDidChangeVisibleTextEditors;

  setup(() => {
    provider = new EdiDecorationsBeforeLineProvider();
    originalActiveTextEditor = vscode.window.activeTextEditor;
    originalVisibleTextEditors = vscode.window.visibleTextEditors;
    originalGetConfiguration = vscode.workspace.getConfiguration;
    originalGetEdiParser = EdiUtils.getEdiParser;
    originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    originalIsOnlySegmentInLine = EdiUtils.isOnlySegmentInLine;
    originalGetSegmentRange = EdiUtils.getSegmentRange;
    originalIsDocumentSupported = EdiUtils.isDocumentSupported;
    originalOnDidChangeConfiguration = vscode.workspace.onDidChangeConfiguration;
    originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    originalOnDidCloseTextDocument = vscode.workspace.onDidCloseTextDocument;
    originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    originalOnDidChangeActiveTextEditor = vscode.window.onDidChangeActiveTextEditor;
    originalOnDidChangeVisibleTextEditors = vscode.window.onDidChangeVisibleTextEditors;
  });

  teardown(() => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: originalActiveTextEditor,
      configurable: true,
    });
    Object.defineProperty(vscode.window, "visibleTextEditors", {
      value: originalVisibleTextEditors,
      configurable: true,
    });
    vscode.workspace.getConfiguration = originalGetConfiguration;
    (EdiUtils as any).getEdiParser = originalGetEdiParser;
    (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    (EdiUtils as any).isOnlySegmentInLine = originalIsOnlySegmentInLine;
    (EdiUtils as any).getSegmentRange = originalGetSegmentRange;
    (EdiUtils as any).isDocumentSupported = originalIsDocumentSupported;
    (vscode.workspace as any).onDidChangeConfiguration = originalOnDidChangeConfiguration;
    (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
    (vscode.workspace as any).onDidCloseTextDocument = originalOnDidCloseTextDocument;
    (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
    (vscode.window as any).onDidChangeActiveTextEditor = originalOnDidChangeActiveTextEditor;
    (vscode.window as any).onDidChangeVisibleTextEditors = originalOnDidChangeVisibleTextEditors;
  });

  test("Should clear decorations when indentation in loop is disabled or parse returns undefined", async () => {
    const editor = createMockEditor(EdiMockFactory.createMockDocument("PO1~\nREF~", "x12"));
    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: false,
    });

    await provider.refreshDecorations(editor.document);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => undefined,
      },
    });

    await provider.refreshDecorations(editor.document);
    assert.deepStrictEqual(editor.decorationCalls[1].decorations, []);
  });

  test("Should set before-line decorations only for segments that occupy a whole line", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~\nREF~\nNTE~", "x12");
    const editor = createMockEditor(document);
    const loop = new EdiSegment("PO1Loop1", 0, 3, 4, "~");
    const childA = new EdiSegment("REF", 5, 8, 4, "~");
    const childB = new EdiSegment("NTE", 10, 13, 4, "~");
    childA.parentSegment = loop;
    childB.parentSegment = loop;
    loop.Loop = [childA, childB];
    const expectedRangeA = new vscode.Range(1, 0, 1, 4);

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => [childA, childB],
        }),
      },
    });
    (EdiUtils as any).isOnlySegmentInLine = (_document: vscode.TextDocument, segment: EdiSegment) => segment === childA;
    (EdiUtils as any).getSegmentRange = (_document: vscode.TextDocument, segment: EdiSegment) => {
      assert.strictEqual(segment, childA);
      return expectedRangeA;
    };

    await provider.refreshDecorations(document);

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, [
      {
        renderOptions: {
          before: {
            contentText: "",
            width: "0ch",
          },
        },
        range: expectedRangeA,
      },
    ]);
  });

  test("Should target the explicit editor instead of the active editor", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~\nREF~", "x12");
    const activeEditor = createMockEditor(document);
    const explicitEditor = createMockEditor(document);
    const segment = new EdiSegment("REF", 5, 8, 4, "~");
    const expectedRange = new vscode.Range(1, 0, 1, 4);

    setActiveTextEditor(activeEditor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => [segment],
        }),
      },
    });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => expectedRange;

    await provider.refreshDecorations(document, explicitEditor);

    assert.strictEqual(explicitEditor.decorationCalls.length, 1);
    assert.strictEqual(activeEditor.decorationCalls.length, 0);
  });

  test("Should bail out when the document version changes while parsing", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~\nREF~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("REF", 5, 8, 4, "~");

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = async (currentDocument: vscode.TextDocument) => {
      (currentDocument as any).version += 1;
      return { getSegments: () => [segment] };
    };
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(1, 0, 1, 4);

    await provider.refreshDecorations(document, editor);

    assert.strictEqual(editor.decorationCalls.length, 0);
  });

  test("Should bail out when the explicit editor shows a different document", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~\nREF~", "x12");
    const otherDocument = EdiMockFactory.createMockDocument("NTE~", "x12");
    const otherEditor = createMockEditor(otherDocument);
    let parseCalls = 0;

    setActiveTextEditor(otherEditor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = async () => {
      parseCalls++;
      return { getSegments: () => [] };
    };

    await provider.refreshDecorations(document, otherEditor);

    assert.strictEqual(parseCalls, 0);
    assert.strictEqual(otherEditor.decorationCalls.length, 0);
  });

  test("Should be null-safe when there is no active editor", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~\nREF~", "x12");
    const segment = new EdiSegment("REF", 5, 8, 4, "~");

    setActiveTextEditor(undefined);
    setVisibleTextEditors([]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = async () => ({ getSegments: () => [segment] });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(1, 0, 1, 4);

    (provider as any).clearDecorations();
    (provider as any).setDecorations([{ range: new vscode.Range(0, 0, 0, 1) }]);
    await provider.refreshDecorations(document);

    let decorationTypeDisposeCalls = 0;
    (provider as any).decorationType = { dispose: () => { decorationTypeDisposeCalls++; } };
    provider.dispose();
    assert.strictEqual(decorationTypeDisposeCalls, 1);
  });

  test("Should clear decorations once and dispose the decoration type on dispose", () => {
    const editor = createMockEditor(EdiMockFactory.createMockDocument("PO1~", "x12"));
    let decorationTypeDisposeCalls = 0;
    const decorationType = { dispose: () => { decorationTypeDisposeCalls++; } } as unknown as vscode.TextEditorDecorationType;
    (provider as any).decorationType = decorationType;

    setActiveTextEditor(editor);
    provider.dispose();

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.strictEqual(editor.decorationCalls[0].decorationType, decorationType);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);
    assert.strictEqual(decorationTypeDisposeCalls, 1);
  });

  test("Should register configuration, text document, active and visible editor listeners without a selection listener", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~", "x12");
    const editor = createMockEditor(document);
    const unsupportedEditor = createMockEditor(EdiMockFactory.createMockDocument("text", "plaintext") as vscode.TextDocument);
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => Promise<void>) | undefined;
    let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => void) | undefined;
    let activeEditorListener: ((editor: vscode.TextEditor | undefined) => Promise<void>) | undefined;
    let visibleEditorsListener: ((editors: readonly vscode.TextEditor[]) => Promise<void>) | undefined;
    let selectionRegistered = false;
    const refreshed: Array<{ document: vscode.TextDocument; editor?: vscode.TextEditor }> = [];
    const affectsConfigurationArgs: string[] = [];

    setActiveTextEditor(editor);
    setVisibleTextEditors([editor, unsupportedEditor]);
    (EdiUtils as any).isDocumentSupported = (currentDocument?: vscode.TextDocument | null) => currentDocument?.languageId === "x12";
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => Promise<void>) => {
      configurationListener = listener;
      return { dispose: () => {} };
    };
    (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => void) => {
      textDocumentListener = listener;
      return { dispose: () => {} };
    };
    (vscode.workspace as any).onDidCloseTextDocument = () => ({ dispose: () => {} });
    (vscode.window as any).onDidChangeTextEditorSelection = () => {
      selectionRegistered = true;
      return { dispose: () => {} };
    };
    (vscode.window as any).onDidChangeActiveTextEditor = (listener: (editor: vscode.TextEditor | undefined) => Promise<void>) => {
      activeEditorListener = listener;
      return { dispose: () => {} };
    };
    (vscode.window as any).onDidChangeVisibleTextEditors = (listener: (editors: readonly vscode.TextEditor[]) => Promise<void>) => {
      visibleEditorsListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (currentDocument: vscode.TextDocument, currentEditor?: vscode.TextEditor) => {
      refreshed.push({ document: currentDocument, editor: currentEditor });
    };

    const disposables = provider.registerDecorations();

    assert.strictEqual(selectionRegistered, false);
    assert.strictEqual(disposables.length, 6);
    assert.ok(configurationListener);
    assert.ok(textDocumentListener);
    assert.ok(activeEditorListener);
    assert.ok(visibleEditorsListener);
    assert.deepStrictEqual(refreshed, [{ document, editor }]);

    refreshed.length = 0;
    await configurationListener!({
      affectsConfiguration: (section: string) => {
        affectsConfigurationArgs.push(section);
        return section === constants.configuration.ediSupport;
      }
    } as vscode.ConfigurationChangeEvent);
    assert.deepStrictEqual(affectsConfigurationArgs, [constants.configuration.ediSupport]);
    assert.deepStrictEqual(refreshed, [{ document, editor }]);

    refreshed.length = 0;
    await configurationListener!({ affectsConfiguration: () => false } as vscode.ConfigurationChangeEvent);
    assert.deepStrictEqual(refreshed, []);

    await activeEditorListener!(editor);
    await activeEditorListener!({ document: EdiMockFactory.createMockDocument("text", "plaintext") } as vscode.TextEditor);
    await activeEditorListener!(undefined);
    assert.deepStrictEqual(refreshed, [{ document, editor }]);

    refreshed.length = 0;
    await visibleEditorsListener!([unsupportedEditor, editor]);
    assert.deepStrictEqual(refreshed, [{ document, editor }]);

    refreshed.length = 0;
    setVisibleTextEditors([]);
    await configurationListener!({ affectsConfiguration: () => true } as vscode.ConfigurationChangeEvent);
    assert.deepStrictEqual(refreshed, [{ document, editor }]);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should ignore empty text changes and debounce content edits per document", async () => {
    const debouncedProvider = new EdiDecorationsBeforeLineProvider(25);
    const document = EdiMockFactory.createMockDocument("PO1~", "x12");
    const otherDocument = EdiMockFactory.createMockDocument("NTE~", "x12");
    (otherDocument as any).uri = vscode.Uri.file("other.x12");
    const editor = createMockEditor(document);
    const otherEditor = createMockEditor(otherDocument);
    let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => void) | undefined;
    let closeDocumentListener: ((document: vscode.TextDocument) => void) | undefined;
    let decorationTypeDisposeCount = 0;
    debouncedProvider.decorationType.dispose();
    debouncedProvider.decorationType = {
      key: "mock-before-line-decoration",
      dispose: () => {
        decorationTypeDisposeCount += 1;
      }
    };
    type TextChangeEvent = { document: vscode.TextDocument; contentChanges: unknown[] };
    const refreshed: Array<{ document: vscode.TextDocument; editor?: vscode.TextEditor }> = [];
    const changeEvent = (changedDocument: vscode.TextDocument, contentChanges: unknown[]): TextChangeEvent => ({ document: changedDocument, contentChanges });

    setActiveTextEditor(editor);
    setVisibleTextEditors([editor, otherEditor]);
    (EdiUtils as any).isDocumentSupported = (currentDocument?: vscode.TextDocument | null) => currentDocument?.languageId === "x12";
    (vscode.workspace as any).onDidChangeConfiguration = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => void) => {
      textDocumentListener = listener;
      return { dispose: () => {} };
    };
    (vscode.workspace as any).onDidCloseTextDocument = (listener: (document: vscode.TextDocument) => void) => {
      closeDocumentListener = listener;
      return { dispose: () => {} };
    };
    (vscode.window as any).onDidChangeActiveTextEditor = () => ({ dispose: () => {} });
    (vscode.window as any).onDidChangeVisibleTextEditors = () => ({ dispose: () => {} });
    debouncedProvider.refreshDecorations = async (currentDocument: vscode.TextDocument, currentEditor?: vscode.TextEditor) => {
      refreshed.push({ document: currentDocument, editor: currentEditor });
    };

    const disposables = debouncedProvider.registerDecorations();
    assert.ok(textDocumentListener);
    assert.ok(closeDocumentListener);
    refreshed.length = 0;

    textDocumentListener!(changeEvent(document, []) as unknown as vscode.TextDocumentChangeEvent);
    await sleep(60);
    assert.deepStrictEqual(refreshed, []);

    const contentChange = [{}];
    textDocumentListener!(changeEvent(document, contentChange) as unknown as vscode.TextDocumentChangeEvent);
    textDocumentListener!(changeEvent(document, contentChange) as unknown as vscode.TextDocumentChangeEvent);
    textDocumentListener!(changeEvent(otherDocument, contentChange) as unknown as vscode.TextDocumentChangeEvent);
    assert.deepStrictEqual(refreshed, []);
    await sleep(60);
    assert.deepStrictEqual(refreshed, [
      { document, editor },
      { document: otherDocument, editor: otherEditor },
    ]);

    refreshed.length = 0;
    textDocumentListener!(changeEvent(document, contentChange) as unknown as vscode.TextDocumentChangeEvent);
    closeDocumentListener!(document);
    await sleep(60);
    assert.deepStrictEqual(refreshed, []);

    textDocumentListener!(changeEvent(document, contentChange) as unknown as vscode.TextDocumentChangeEvent);
    disposables[disposables.length - 1].dispose();
    await sleep(60);
    assert.deepStrictEqual(refreshed, []);
    assert.strictEqual(decorationTypeDisposeCount, 1);

    disposables.forEach(disposable => disposable.dispose());
    assert.strictEqual(decorationTypeDisposeCount, 1);
  });

  test("Should not set decorations when disposed while parsing is in flight", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~\nREF~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("REF", 5, 8, 4, "~");
    let resolveParse!: (value: { getSegments: () => EdiSegment[] }) => void;
    const parsePromise = new Promise<{ getSegments: () => EdiSegment[] }>((resolve) => {
      resolveParse = resolve;
    });

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).getParsedEdiDocument = () => parsePromise;
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(1, 0, 1, 4);

    const refreshPromise = provider.refreshDecorations(document, editor);
    provider.dispose();
    const callsAfterDispose = editor.decorationCalls.length;
    assert.strictEqual(callsAfterDispose, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    resolveParse({ getSegments: () => [segment] });
    await refreshPromise;

    assert.strictEqual(editor.decorationCalls.length, callsAfterDispose);

    (provider as any).setDecorations([{ range: new vscode.Range(1, 0, 1, 4) }], editor);
    (provider as any).clearDecorations(editor);
    assert.strictEqual(editor.decorationCalls.length, callsAfterDispose);
  });

  test("Should not re-apply decorations when indentSegmentsInLoop is disabled while parsing is in flight", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~\nREF~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("REF", 5, 8, 4, "~");
    let resolveParse!: (value: { getSegments: () => EdiSegment[] }) => void;
    const parsePromise = new Promise<{ getSegments: () => EdiSegment[] }>((resolve) => {
      resolveParse = resolve;
    });
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => Promise<void>) | undefined;
    let indentSegmentsInLoop = true;

    setActiveTextEditor(editor);
    setVisibleTextEditors([]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: indentSegmentsInLoop,
    });
    (EdiUtils as any).isDocumentSupported = (currentDocument?: vscode.TextDocument | null) => currentDocument?.languageId === "x12";
    (EdiUtils as any).getParsedEdiDocument = () => parsePromise;
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(1, 0, 1, 4);
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => Promise<void>) => {
      configurationListener = listener;
      return { dispose: () => {} };
    };
    (vscode.workspace as any).onDidChangeTextDocument = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidCloseTextDocument = () => ({ dispose: () => {} });
    (vscode.window as any).onDidChangeActiveTextEditor = () => ({ dispose: () => {} });
    (vscode.window as any).onDidChangeVisibleTextEditors = () => ({ dispose: () => {} });

    const disposables = provider.registerDecorations();
    setVisibleTextEditors([editor]);
    assert.ok(configurationListener);

    const refreshPromise = provider.refreshDecorations(document, editor);
    indentSegmentsInLoop = false;
    await configurationListener!({
      affectsConfiguration: (section: string) => section === constants.configuration.ediSupport,
    } as vscode.ConfigurationChangeEvent);
    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    resolveParse({ getSegments: () => [segment] });
    await refreshPromise;

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should not surface unhandled rejection when fire-and-forget refresh parsing fails", async () => {
    const document = EdiMockFactory.createMockDocument("PO1~", "x12");
    const editor = createMockEditor(document);
    let activeEditorListener: ((editor: vscode.TextEditor | undefined) => Promise<void>) | undefined;
    const rejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      rejections.push(reason);
    };

    setActiveTextEditor(editor);
    setVisibleTextEditors([editor]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.formatting.indentSegmentsInLoop]: true,
    });
    (EdiUtils as any).isDocumentSupported = (currentDocument?: vscode.TextDocument | null) => currentDocument?.languageId === "x12";
    (EdiUtils as any).getParsedEdiDocument = async () => {
      throw new Error("parse failed");
    };
    (vscode.workspace as any).onDidChangeConfiguration = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeTextDocument = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidCloseTextDocument = () => ({ dispose: () => {} });
    (vscode.window as any).onDidChangeActiveTextEditor = (listener: (editor: vscode.TextEditor | undefined) => Promise<void>) => {
      activeEditorListener = listener;
      return { dispose: () => {} };
    };
    (vscode.window as any).onDidChangeVisibleTextEditors = () => ({ dispose: () => {} });

    process.on("unhandledRejection", onUnhandledRejection);
    try {
      const disposables = provider.registerDecorations();
      assert.ok(activeEditorListener);
      activeEditorListener!(editor);
      await sleep(50);
      assert.deepStrictEqual(rejections, []);
      disposables.forEach(disposable => disposable.dispose());
    } finally {
      process.removeListener("unhandledRejection", onUnhandledRejection);
    }
  });

  test("Should not check document support for text changes in documents that are not visible", async () => {
    const debouncedProvider = new EdiDecorationsBeforeLineProvider(25);
    const visibleDocument = EdiMockFactory.createMockDocument("PO1~", "x12");
    const visibleEditor = createMockEditor(visibleDocument);
    const hiddenDocument = EdiMockFactory.createMockDocument("output log", "plaintext");
    let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => void) | undefined;
    let isDocumentSupportedCalls = 0;
    let getTextCalls = 0;
    const refreshed: Array<{ document: vscode.TextDocument; editor?: vscode.TextEditor }> = [];
    (hiddenDocument as any).getText = () => {
      getTextCalls++;
      return "output log";
    };

    setActiveTextEditor(visibleEditor);
    setVisibleTextEditors([visibleEditor]);
    (EdiUtils as any).isDocumentSupported = (currentDocument?: vscode.TextDocument | null) => {
      isDocumentSupportedCalls++;
      return currentDocument?.languageId === "x12";
    };
    (vscode.workspace as any).onDidChangeConfiguration = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => void) => {
      textDocumentListener = listener;
      return { dispose: () => {} };
    };
    (vscode.workspace as any).onDidCloseTextDocument = () => ({ dispose: () => {} });
    (vscode.window as any).onDidChangeActiveTextEditor = () => ({ dispose: () => {} });
    (vscode.window as any).onDidChangeVisibleTextEditors = () => ({ dispose: () => {} });
    debouncedProvider.refreshDecorations = async (currentDocument: vscode.TextDocument, currentEditor?: vscode.TextEditor) => {
      refreshed.push({ document: currentDocument, editor: currentEditor });
    };

    const disposables = debouncedProvider.registerDecorations();
    assert.ok(textDocumentListener);
    isDocumentSupportedCalls = 0;
    getTextCalls = 0;
    refreshed.length = 0;

    textDocumentListener!({ document: hiddenDocument, contentChanges: [{}] } as unknown as vscode.TextDocumentChangeEvent);
    await sleep(60);

    assert.strictEqual(isDocumentSupportedCalls, 0);
    assert.strictEqual(getTextCalls, 0);
    assert.deepStrictEqual(refreshed, []);

    disposables.forEach(disposable => disposable.dispose());
  });
});

function setActiveTextEditor(editor: vscode.TextEditor | undefined): void {
  Object.defineProperty(vscode.window, "activeTextEditor", {
    value: editor,
    configurable: true,
  });
}

function setVisibleTextEditors(editors: readonly vscode.TextEditor[]): void {
  Object.defineProperty(vscode.window, "visibleTextEditors", {
    value: editors,
    configurable: true,
  });
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function createMockEditor(document: vscode.TextDocument): vscode.TextEditor & {
  decorationCalls: Array<{ decorationType: vscode.TextEditorDecorationType; decorations: readonly vscode.DecorationOptions[] }>;
} {
  const decorationCalls: Array<{ decorationType: vscode.TextEditorDecorationType; decorations: readonly vscode.DecorationOptions[] }> = [];

  return {
    document,
    selections: [],
    setDecorations: (decorationType: vscode.TextEditorDecorationType, decorations: readonly vscode.DecorationOptions[]) => {
      decorationCalls.push({ decorationType, decorations });
    },
    decorationCalls,
  } as unknown as vscode.TextEditor & {
    decorationCalls: Array<{ decorationType: vscode.TextEditorDecorationType; decorations: readonly vscode.DecorationOptions[] }>;
  };
}
