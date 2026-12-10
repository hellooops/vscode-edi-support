import * as assert from "assert";
import * as vscode from "vscode";

import * as constants from "../../../constants";
import { EdiElement, EdiSegment, ElementType } from "edi-parser";
import { EdiDecorationsAfterLineProvider } from "../../../decorations/ediDecorationsAfterLineProvider";
import { EdiUtils } from "../../../utils/ediUtils";
import { EdiMockFactory } from "../mocks/ediMockFactory";

suite("EdiDecorationsAfterLineProvider Test Suite", () => {
  let provider: EdiDecorationsAfterLineProvider;
  let originalActiveTextEditor: typeof vscode.window.activeTextEditor;
  let originalGetConfiguration: typeof vscode.workspace.getConfiguration;
  let originalGetEdiParser: typeof EdiUtils.getEdiParser;
  let originalGetParsedEdiDocument: typeof EdiUtils.getParsedEdiDocument;
  let originalIsDocumentSupported: typeof EdiUtils.isDocumentSupported;
  let originalGetSegmentOrElementByPosition: typeof EdiUtils.getSegmentOrElementByPosition;
  let originalIsOnlySegmentInLine: typeof EdiUtils.isOnlySegmentInLine;
  let originalGetSegmentRange: typeof EdiUtils.getSegmentRange;
  let originalOnDidChangeTextEditorSelection: typeof vscode.window.onDidChangeTextEditorSelection;
  let originalVisibleTextEditors: typeof vscode.window.visibleTextEditors;
  let originalOnDidChangeConfiguration: typeof vscode.workspace.onDidChangeConfiguration;

  setup(() => {
    provider = new EdiDecorationsAfterLineProvider();
    originalActiveTextEditor = vscode.window.activeTextEditor;
    originalVisibleTextEditors = vscode.window.visibleTextEditors;
    originalGetConfiguration = vscode.workspace.getConfiguration;
    originalGetEdiParser = EdiUtils.getEdiParser;
    originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    originalIsDocumentSupported = EdiUtils.isDocumentSupported;
    originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    originalIsOnlySegmentInLine = EdiUtils.isOnlySegmentInLine;
    originalGetSegmentRange = EdiUtils.getSegmentRange;
    originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    originalOnDidChangeConfiguration = vscode.workspace.onDidChangeConfiguration;
  });

  teardown(() => {
    provider.dispose();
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
    (EdiUtils as any).isDocumentSupported = originalIsDocumentSupported;
    (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
    (EdiUtils as any).isOnlySegmentInLine = originalIsOnlySegmentInLine;
    (EdiUtils as any).getSegmentRange = originalGetSegmentRange;
    (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
    (vscode.workspace as any).onDidChangeConfiguration = originalOnDidChangeConfiguration;
  });

  test("Should clear decorations when trailing annotations are disabled", async () => {
    const editor = createMockEditor(EdiMockFactory.createMockDocument("BEG*00~", "x12"));
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor,
      configurable: true,
    });
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: false,
    });

    await provider.refreshDecorations(editor.document, 0);

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);
  });

  test("Should clear decorations when parser or selected segment is unavailable", async () => {
    const editor = createMockEditor(EdiMockFactory.createMockDocument("BEG*00~", "x12"));
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor,
      configurable: true,
    });
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });

    (EdiUtils as any).getEdiParser = () => ({ parser: undefined });
    await provider.refreshDecorations(editor.document, 0);

    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({ getSegments: () => [] }),
      },
    });
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({});
    await provider.refreshDecorations(editor.document, 0);

    assert.strictEqual(editor.decorationCalls.length, 2);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);
    assert.deepStrictEqual(editor.decorationCalls[1].decorations, []);
  });

  test("Should set segment annotation decoration when only a segment is selected", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    segment.ediReleaseSchemaSegment = { desc: "Beginning Segment" } as any;
    const expectedRange = new vscode.Range(0, 0, 0, 7);

    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor,
      configurable: true,
    });
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => [segment],
        }),
      },
    });
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = (_document: vscode.TextDocument, currentSegment: EdiSegment, includeEndingDelimiter?: boolean) => {
      assert.strictEqual(currentSegment, segment);
      assert.strictEqual(includeEndingDelimiter, true);
      return expectedRange;
    };

    await provider.refreshDecorations(document, 0);

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, [
      {
        renderOptions: {
          after: {
            contentText: "BEG: Beginning Segment",
          },
        },
        range: expectedRange,
      },
    ]);
  });

  test("Should set element annotation decoration for qualifier elements", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "\n");
    const element = new EdiElement(segment, ElementType.dataElement, 3, 5, "*", "BEG", 0, "01");
    element.value = "00";
    element.ediReleaseSchemaElement = {
      id: "E353",
      desc: "Transaction Set Purpose Code",
      qualifierRef: "Purpose code",
      getCodeByValue: (value: string) => value === "00" ? { desc: "Original" } : undefined,
    } as any;
    const expectedRange = new vscode.Range(0, 0, 0, 7);

    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor,
      configurable: true,
    });
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => [segment],
        }),
      },
    });
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment, element });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = (_document: vscode.TextDocument, currentSegment: EdiSegment, includeEndingDelimiter?: boolean) => {
      assert.strictEqual(currentSegment, segment);
      assert.strictEqual(includeEndingDelimiter, undefined);
      return expectedRange;
    };

    await provider.refreshDecorations(document, 4);

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, [
      {
        renderOptions: {
          after: {
            contentText: "BEG01(E353): Transaction Set Purpose Code, 00: Original",
          },
        },
        range: expectedRange,
      },
    ]);
  });

  test("Should register selection listener and refresh using selection offset", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) | undefined;
    let capturedOffset: number | undefined;

    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor,
      configurable: true,
    });
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) => {
      selectionListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (_document: vscode.TextDocument, startOffset: number) => {
      capturedOffset = startOffset;
    };

    const disposables = provider.registerDecorations();
    assert.strictEqual(disposables.length, 3);
    assert.ok(selectionListener);

    await selectionListener!({
      textEditor: editor,
      selections: [new vscode.Selection(0, 4, 0, 4)],
      kind: undefined,
    } as vscode.TextEditorSelectionChangeEvent);

    assert.strictEqual(capturedOffset, 4);
  });

  test("Should dispose the instance decoration type when registered disposables are disposed", () => {
    assert.strictEqual((EdiDecorationsAfterLineProvider as any).decorationTypeAfterLine, undefined);
    const otherProvider = new EdiDecorationsAfterLineProvider();
    assert.notStrictEqual(otherProvider.decorationType, provider.decorationType);
    otherProvider.dispose();

    const editor = createMockEditor(EdiMockFactory.createMockDocument("BEG*00~", "x12"));
    let decorationTypeDisposeCalls = 0;
    provider.decorationType.dispose();
    provider.decorationType = {
      key: "mock-after-line-decoration",
      dispose: () => {
        decorationTypeDisposeCalls++;
      },
    };
    setActiveTextEditor(editor);
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({ dispose: () => {} });

    const disposables = provider.registerDecorations();
    assert.strictEqual(disposables.length, 3);

    disposables.forEach(disposable => disposable.dispose());
    assert.strictEqual(decorationTypeDisposeCalls, 1);

    disposables.forEach(disposable => disposable.dispose());
    assert.strictEqual(decorationTypeDisposeCalls, 1);
  });

  test("Should not set decorations when disposed while parsing is in flight", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    let resolveParse!: (value: { getSegments: () => EdiSegment[] }) => void;
    const parsePromise = new Promise<{ getSegments: () => EdiSegment[] }>((resolve) => {
      resolveParse = resolve;
    });

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = () => parsePromise;
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(0, 0, 0, 7);
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({ dispose: () => {} });

    const disposables = provider.registerDecorations();
    const refreshPromise = provider.refreshDecorations(document, 0, editor);
    disposables.forEach(disposable => disposable.dispose());
    const callsAfterDispose = editor.decorationCalls.length;
    assert.strictEqual(callsAfterDispose, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    resolveParse({ getSegments: () => [segment] });
    await refreshPromise;

    assert.strictEqual(editor.decorationCalls.length, callsAfterDispose);
  });

  test("Should not call getParsedEdiDocument for non-EDI documents", async () => {
    const document = EdiMockFactory.createMockDocument("hello world", "plaintext");
    const editor = createMockEditor(document);
    let parseCalls = 0;
    let getEdiParserCalls = 0;

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => {
      getEdiParserCalls++;
      return { parser: {} };
    };
    (EdiUtils as any).getParsedEdiDocument = async () => {
      parseCalls++;
      return undefined;
    };

    await provider.refreshDecorations(document, 0, editor);

    assert.strictEqual(parseCalls, 0);
    assert.strictEqual(getEdiParserCalls, 0);
    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);
  });

  test("Should not refresh for non-EDI documents from the selection listener", async () => {
    const document = EdiMockFactory.createMockDocument("hello world", "plaintext");
    const editor = createMockEditor(document);
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) | undefined;
    let refreshCalls = 0;

    setActiveTextEditor(editor);
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) => {
      selectionListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (_document: vscode.TextDocument, _startOffset: number, _editor?: vscode.TextEditor) => {
      refreshCalls++;
    };

    const disposables = provider.registerDecorations();
    assert.ok(selectionListener);
    await selectionListener!({
      textEditor: editor,
      selections: [new vscode.Selection(0, 0, 0, 0)],
      kind: undefined,
    } as vscode.TextEditorSelectionChangeEvent);

    assert.strictEqual(refreshCalls, 0);
    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should ignore selection events with an undefined editor or missing selections", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) | undefined;
    let refreshCalls = 0;

    setActiveTextEditor(editor);
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) => {
      selectionListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (_document: vscode.TextDocument, _startOffset: number, _editor?: vscode.TextEditor) => {
      refreshCalls++;
    };

    const disposables = provider.registerDecorations();
    assert.ok(selectionListener);
    await selectionListener!({ textEditor: undefined, selections: [] } as unknown as vscode.TextEditorSelectionChangeEvent);
    await selectionListener!({ textEditor: editor, selections: [] } as unknown as vscode.TextEditorSelectionChangeEvent);
    await selectionListener!({ textEditor: editor } as unknown as vscode.TextEditorSelectionChangeEvent);

    assert.strictEqual(refreshCalls, 0);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should bail out when the document version changes while parsing", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = async (currentDocument: vscode.TextDocument) => {
      (currentDocument as any).version += 1;
      return { getSegments: () => [segment] };
    };
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(0, 0, 0, 7);

    await provider.refreshDecorations(document, 0, editor);

    assert.strictEqual(editor.decorationCalls.length, 0);
  });

  test("Should bail out when the document is closed while parsing", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = async (currentDocument: vscode.TextDocument) => {
      (currentDocument as any).isClosed = true;
      return { getSegments: () => [segment] };
    };
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(0, 0, 0, 7);

    await provider.refreshDecorations(document, 0, editor);

    assert.strictEqual(editor.decorationCalls.length, 0);
  });

  test("Should bail out when the explicit editor shows a different document", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const otherDocument = EdiMockFactory.createMockDocument("NTE~", "x12");
    const editor = createMockEditor(document);
    const otherEditor = createMockEditor(otherDocument);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    let parseCalls = 0;

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(0, 0, 0, 7);

    (EdiUtils as any).getParsedEdiDocument = async () => {
      parseCalls++;
      return { getSegments: () => [segment] };
    };
    await provider.refreshDecorations(document, 0, otherEditor);
    assert.strictEqual(parseCalls, 0);
    assert.strictEqual(otherEditor.decorationCalls.length, 0);

    (EdiUtils as any).getParsedEdiDocument = async () => {
      parseCalls++;
      (editor as any).document = otherDocument;
      return { getSegments: () => [segment] };
    };
    await provider.refreshDecorations(document, 0, editor);
    assert.strictEqual(parseCalls, 1);
    assert.strictEqual(editor.decorationCalls.length, 0);
  });

  test("Should apply the after-line decoration for a normal EDI selection", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    segment.ediReleaseSchemaSegment = { desc: "Beginning Segment" } as any;
    const expectedRange = new vscode.Range(0, 0, 0, 7);
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) | undefined;

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = async () => ({ getSegments: () => [segment] });
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = (_document: vscode.TextDocument, currentSegment: EdiSegment, includeEndingDelimiter?: boolean) => {
      assert.strictEqual(currentSegment, segment);
      assert.strictEqual(includeEndingDelimiter, true);
      return expectedRange;
    };
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) => {
      selectionListener = listener;
      return { dispose: () => {} };
    };

    const disposables = provider.registerDecorations();
    assert.ok(selectionListener);
    await selectionListener!({
      textEditor: editor,
      selections: [new vscode.Selection(0, 0, 0, 0)],
      kind: undefined,
    } as vscode.TextEditorSelectionChangeEvent);

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.strictEqual(editor.decorationCalls[0].decorationType, provider.decorationType);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, [
      {
        renderOptions: {
          after: {
            contentText: "BEG: Beginning Segment",
          },
        },
        range: expectedRange,
      },
    ]);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should not surface unhandled rejection when selection refresh parsing fails", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) | undefined;
    const rejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      rejections.push(reason);
    };

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = async () => {
      throw new Error("parse failed");
    };
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) => {
      selectionListener = listener;
      return { dispose: () => {} };
    };

    process.on("unhandledRejection", onUnhandledRejection);
    try {
      const disposables = provider.registerDecorations();
      assert.ok(selectionListener);
      selectionListener!({
        textEditor: editor,
        selections: [new vscode.Selection(0, 0, 0, 0)],
        kind: undefined,
      } as vscode.TextEditorSelectionChangeEvent);
      await sleep(50);
      assert.deepStrictEqual(rejections, []);
      disposables.forEach(disposable => disposable.dispose());
    } finally {
      process.removeListener("unhandledRejection", onUnhandledRejection);
    }
  });

  test("Should not let an earlier in-flight refresh overwrite a newer refresh on the same document version", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    segment.ediReleaseSchemaSegment = { desc: "Beginning Segment" } as any;
    const expectedRange = new vscode.Range(0, 0, 0, 7);
    let resolveParse!: (value: { getSegments: () => EdiSegment[] }) => void;
    const parsePromise = new Promise<{ getSegments: () => EdiSegment[] }>((resolve) => {
      resolveParse = resolve;
    });

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = () => parsePromise;
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => expectedRange;

    const firstRefresh = provider.refreshDecorations(document, 0, editor);
    const secondRefresh = provider.refreshDecorations(document, 0, editor);
    resolveParse({ getSegments: () => [segment] });
    await Promise.all([firstRefresh, secondRefresh]);

    assert.strictEqual(document.version, 1);
    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, [
      {
        renderOptions: {
          after: {
            contentText: "BEG: Beginning Segment",
          },
        },
        range: expectedRange,
      },
    ]);
  });

  test("Should not let an in-flight refresh overwrite decorations cleared by a newer empty selection on the same version", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) | undefined;
    let resolveParse!: (value: { getSegments: () => EdiSegment[] }) => void;
    const parsePromise = new Promise<{ getSegments: () => EdiSegment[] }>((resolve) => {
      resolveParse = resolve;
    });

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = () => parsePromise;
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(0, 0, 0, 7);
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) => {
      selectionListener = listener;
      return { dispose: () => {} };
    };
    (vscode.workspace as any).onDidChangeConfiguration = () => ({ dispose: () => {} });

    const disposables = provider.registerDecorations();
    assert.ok(selectionListener);
    const inFlightRefresh = provider.refreshDecorations(document, 0, editor);

    await selectionListener!({
      textEditor: editor,
      selections: [],
      kind: undefined,
    } as vscode.TextEditorSelectionChangeEvent);

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    resolveParse({ getSegments: () => [segment] });
    await inFlightRefresh;

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should not let an in-flight refresh overwrite decorations after a newer unsupported selection on the same version", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    const unsupportedEditor = createMockEditor(EdiMockFactory.createMockDocument("hello world", "plaintext"));
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) | undefined;
    let resolveParse!: (value: { getSegments: () => EdiSegment[] }) => void;
    const parsePromise = new Promise<{ getSegments: () => EdiSegment[] }>((resolve) => {
      resolveParse = resolve;
    });

    setActiveTextEditor(editor);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = () => parsePromise;
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(0, 0, 0, 7);
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => Promise<void>) => {
      selectionListener = listener;
      return { dispose: () => {} };
    };
    (vscode.workspace as any).onDidChangeConfiguration = () => ({ dispose: () => {} });

    const disposables = provider.registerDecorations();
    assert.ok(selectionListener);
    const inFlightRefresh = provider.refreshDecorations(document, 0, editor);

    await selectionListener!({
      textEditor: unsupportedEditor,
      selections: [new vscode.Selection(0, 0, 0, 0)],
      kind: undefined,
    } as vscode.TextEditorSelectionChangeEvent);

    assert.strictEqual(unsupportedEditor.decorationCalls.length, 1);
    assert.deepStrictEqual(unsupportedEditor.decorationCalls[0].decorations, []);

    resolveParse({ getSegments: () => [segment] });
    await inFlightRefresh;

    assert.strictEqual(editor.decorationCalls.length, 0);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should clear decorations on visible editors and cancel an in-flight refresh when trailing annotations are disabled via configuration", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const otherDocument = EdiMockFactory.createMockDocument("NTE~", "x12");
    const editor = createMockEditor(document);
    const otherEditor = createMockEditor(otherDocument);
    const segment = new EdiSegment("BEG", 0, 6, 7, "~");
    let enableTrailingAnnotations = true;
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => void) | undefined;
    let resolveParse!: (value: { getSegments: () => EdiSegment[] }) => void;
    const parsePromise = new Promise<{ getSegments: () => EdiSegment[] }>((resolve) => {
      resolveParse = resolve;
    });
    const affectsConfigurationArgs: string[] = [];

    setActiveTextEditor(editor);
    setVisibleTextEditors([editor, otherEditor]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: enableTrailingAnnotations,
    });
    (EdiUtils as any).getEdiParser = () => ({ parser: {} });
    (EdiUtils as any).getParsedEdiDocument = () => parsePromise;
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({ segment });
    (EdiUtils as any).isOnlySegmentInLine = () => true;
    (EdiUtils as any).getSegmentRange = () => new vscode.Range(0, 0, 0, 7);
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => void) => {
      configurationListener = listener;
      return { dispose: () => {} };
    };

    const disposables = provider.registerDecorations();
    assert.ok(configurationListener);
    const inFlightRefresh = provider.refreshDecorations(document, 0, editor);

    enableTrailingAnnotations = false;
    configurationListener!({
      affectsConfiguration: (section: string) => {
        affectsConfigurationArgs.push(section);
        return section === constants.configuration.ediSupport;
      },
    } as vscode.ConfigurationChangeEvent);

    assert.deepStrictEqual(affectsConfigurationArgs, [constants.configuration.ediSupport]);
    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);
    assert.strictEqual(otherEditor.decorationCalls.length, 1);
    assert.deepStrictEqual(otherEditor.decorationCalls[0].decorations, []);

    resolveParse({ getSegments: () => [segment] });
    await inFlightRefresh;

    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.strictEqual(otherEditor.decorationCalls.length, 1);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should clear the active editor when trailing annotations are disabled via configuration and no editors are visible", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => void) | undefined;
    let refreshCalls = 0;

    setActiveTextEditor(editor);
    setVisibleTextEditors([]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: false,
    });
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => void) => {
      configurationListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (_document: vscode.TextDocument, _startOffset: number, _editor?: vscode.TextEditor) => {
      refreshCalls++;
    };

    const disposables = provider.registerDecorations();
    assert.ok(configurationListener);
    configurationListener!(ediSupportConfigurationEvent());

    assert.strictEqual(refreshCalls, 0);
    assert.strictEqual(editor.decorationCalls.length, 1);
    assert.deepStrictEqual(editor.decorationCalls[0].decorations, []);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should refresh the active editor when trailing annotations are enabled via configuration", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    editor.selections = [new vscode.Selection(0, 4, 0, 4)];
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => void) | undefined;
    const refreshed: Array<{ document: vscode.TextDocument; startOffset: number; editor?: vscode.TextEditor }> = [];

    setActiveTextEditor(editor);
    setVisibleTextEditors([editor]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => void) => {
      configurationListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (currentDocument: vscode.TextDocument, startOffset: number, currentEditor?: vscode.TextEditor) => {
      refreshed.push({ document: currentDocument, startOffset, editor: currentEditor });
    };

    const disposables = provider.registerDecorations();
    assert.ok(configurationListener);
    configurationListener!(ediSupportConfigurationEvent());
    await sleep(10);

    assert.deepStrictEqual(refreshed, [{ document, startOffset: 4, editor }]);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should not refresh on configuration enable when the active editor is unsupported, has no selection, or is missing", async () => {
    const unsupportedEditor = createMockEditor(EdiMockFactory.createMockDocument("hello world", "plaintext"));
    unsupportedEditor.selections = [new vscode.Selection(0, 0, 0, 0)];
    const supportedEditor = createMockEditor(EdiMockFactory.createMockDocument("BEG*00~", "x12"));
    supportedEditor.selections = [];
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => void) | undefined;
    let refreshCalls = 0;

    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => void) => {
      configurationListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (_document: vscode.TextDocument, _startOffset: number, _editor?: vscode.TextEditor) => {
      refreshCalls++;
    };

    const disposables = provider.registerDecorations();
    assert.ok(configurationListener);

    setActiveTextEditor(unsupportedEditor);
    configurationListener!(ediSupportConfigurationEvent());
    setActiveTextEditor(supportedEditor);
    configurationListener!(ediSupportConfigurationEvent());
    setActiveTextEditor(undefined);
    configurationListener!(ediSupportConfigurationEvent());
    await sleep(10);

    assert.strictEqual(refreshCalls, 0);
    assert.strictEqual(unsupportedEditor.decorationCalls.length, 0);
    assert.strictEqual(supportedEditor.decorationCalls.length, 0);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should ignore unrelated configuration changes", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    editor.selections = [new vscode.Selection(0, 0, 0, 0)];
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => void) | undefined;
    let refreshCalls = 0;
    const affectsConfigurationArgs: string[] = [];

    setActiveTextEditor(editor);
    setVisibleTextEditors([editor]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: false,
    });
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({ dispose: () => {} });
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => void) => {
      configurationListener = listener;
      return { dispose: () => {} };
    };
    provider.refreshDecorations = async (_document: vscode.TextDocument, _startOffset: number, _editor?: vscode.TextEditor) => {
      refreshCalls++;
    };

    const disposables = provider.registerDecorations();
    assert.ok(configurationListener);
    configurationListener!({
      affectsConfiguration: (section: string) => {
        affectsConfigurationArgs.push(section);
        return false;
      },
    } as vscode.ConfigurationChangeEvent);
    await sleep(10);

    assert.deepStrictEqual(affectsConfigurationArgs, [constants.configuration.ediSupport]);
    assert.strictEqual(refreshCalls, 0);
    assert.strictEqual(editor.decorationCalls.length, 0);

    disposables.forEach(disposable => disposable.dispose());
  });

  test("Should dispose the configuration listener when registered disposables are disposed", async () => {
    const document = EdiMockFactory.createMockDocument("BEG*00~", "x12");
    const editor = createMockEditor(document);
    editor.selections = [new vscode.Selection(0, 0, 0, 0)];
    let configurationListener: ((event: vscode.ConfigurationChangeEvent) => void) | undefined;
    let configurationDisposeCalls = 0;
    let selectionDisposeCalls = 0;
    let refreshCalls = 0;

    setActiveTextEditor(editor);
    setVisibleTextEditors([editor]);
    vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
      [constants.configuration.enableTrailingAnnotations]: true,
    });
    (vscode.window as any).onDidChangeTextEditorSelection = () => ({
      dispose: () => {
        selectionDisposeCalls++;
      },
    });
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => void) => {
      configurationListener = listener;
      return {
        dispose: () => {
          configurationDisposeCalls++;
        },
      };
    };
    provider.refreshDecorations = async (_document: vscode.TextDocument, _startOffset: number, _editor?: vscode.TextEditor) => {
      refreshCalls++;
    };

    const disposables = provider.registerDecorations();
    assert.strictEqual(disposables.length, 3);
    assert.ok(configurationListener);

    disposables.forEach(disposable => disposable.dispose());

    assert.strictEqual(selectionDisposeCalls, 1);
    assert.strictEqual(configurationDisposeCalls, 1);
    const decorationCallsAfterDispose = editor.decorationCalls.length;

    configurationListener!(ediSupportConfigurationEvent());
    await sleep(10);

    assert.strictEqual(refreshCalls, 0);
    assert.strictEqual(editor.decorationCalls.length, decorationCallsAfterDispose);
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

function ediSupportConfigurationEvent(): vscode.ConfigurationChangeEvent {
  return {
    affectsConfiguration: (section: string) => section === constants.configuration.ediSupport,
  } as vscode.ConfigurationChangeEvent;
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
