import * as assert from "assert";
import * as vscode from "vscode";
import * as constants from "../../constants";
import { EdiType } from "edi-parser";
import { EdiUtils } from "../../utils/ediUtils";
import WebviewProvider, { buildExportHtml } from "../../webviews/webviewProvider";
import { createWebview, ensurePreviewEventsRegistered, previewWebviewTestHooks } from "../../webviews/ediPreviewWebview";
import { EdiMockFactory } from "./mocks/ediMockFactory";

suite("EDI Preview Webview Test Suite", () => {
  let originalActiveTextEditor: typeof vscode.window.activeTextEditor;

  setup(() => {
    originalActiveTextEditor = vscode.window.activeTextEditor;
  });

  teardown(() => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: originalActiveTextEditor,
      configurable: true,
    });
    previewWebviewTestHooks.resetRegistrationState();
  });

  test("buildExportHtml should embed preview data, styles and interactive app script", () => {
    const html = buildExportHtml({
      interchanges: [],
      ediType: EdiType.X12,
      startSegment: { id: "<ST>", nodeKey: "segment:ST" } as any,
    }, "body { color: red; }", "window.previewStarted = true;");

    assert.ok(html.includes("body { color: red; }"));
    assert.ok(html.includes("window.__EDI_PREVIEW_DATA__="));
    assert.ok(html.includes("window.previewStarted = true;"));
    assert.ok(html.includes("\\u003cST>"));
  });

  test("WebviewProvider should set a strict CSP with a matching script nonce and generate distinct nonces", () => {
    const originalCreateWebviewPanel = vscode.window.createWebviewPanel;
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const cspSource = "https://test.csp-source";
    const panels: vscode.WebviewPanel[] = [];

    vscode.window.createWebviewPanel = (() => {
      const panel = {
        webview: {
          html: "",
          cspSource,
          asWebviewUri: (uri: vscode.Uri) => uri,
          postMessage: async () => true,
          onDidReceiveMessage: () => new vscode.Disposable(() => {}),
        },
        onDidDispose: () => new vscode.Disposable(() => {}),
      } as unknown as vscode.WebviewPanel;
      panels.push(panel);
      return panel;
    }) as typeof vscode.window.createWebviewPanel;
    (EdiUtils as any).getEdiParser = () => ({
      parser: undefined,
      ediType: EdiType.X12,
    });

    const extractCspNonce = (html: string) => {
      const contentMatch = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/);
      assert.ok(contentMatch, "webview HTML should contain a Content-Security-Policy meta tag");
      const content = contentMatch![1];
      assert.ok(content.startsWith("default-src 'none';"), `CSP should start with default-src 'none': ${content}`);
      assert.ok(content.includes(`style-src ${cspSource} 'unsafe-inline';`), `CSP should allow styles from cspSource: ${content}`);
      assert.ok(content.includes(`img-src ${cspSource} data:;`), `CSP should allow images from cspSource and data: ${content}`);
      assert.ok(content.includes(`font-src ${cspSource} data:;`), `CSP should allow fonts from cspSource and data: ${content}`);
      const nonceMatch = content.match(/script-src 'nonce-([0-9a-f]+)'/);
      assert.ok(nonceMatch, `CSP script-src should contain a nonce: ${content}`);
      assert.ok(content.includes(`script-src 'nonce-${nonceMatch![1]}';`), `CSP script-src should only allow the nonce: ${content}`);
      assert.ok(!content.includes(`script-src 'nonce-${nonceMatch![1]}' ${cspSource}`), `CSP script-src should not allow cspSource: ${content}`);
      return nonceMatch![1];
    };

    try {
      const extensionContext = {
        extensionPath: "D:\\Dev\\vscode-edi-support",
        subscriptions: [] as vscode.Disposable[],
      } as unknown as vscode.ExtensionContext;
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      const firstPanel = new WebviewProvider("test.x12", extensionContext).create(document);
      const secondPanel = new WebviewProvider("test.x12", extensionContext).create(document);

      assert.strictEqual(panels.length, 2);
      const firstHtml = firstPanel.webview.html;
      const secondHtml = secondPanel.webview.html;
      const firstNonce = extractCspNonce(firstHtml);
      const secondNonce = extractCspNonce(secondHtml);
      assert.strictEqual(firstNonce.length, 32);
      assert.strictEqual(secondNonce.length, 32);
      assert.notStrictEqual(firstNonce, secondNonce);

      const inlineScriptMatch = firstHtml.match(/<script nonce="([0-9a-f]+)">\s*const vscode = acquireVsCodeApi\(\);/);
      assert.ok(inlineScriptMatch, "inline acquireVsCodeApi() script should carry the CSP nonce");
      assert.strictEqual(inlineScriptMatch![1], firstNonce);
      const secondInlineScriptMatch = secondHtml.match(/<script nonce="([0-9a-f]+)">\s*const vscode = acquireVsCodeApi\(\);/);
      assert.ok(secondInlineScriptMatch, "second inline acquireVsCodeApi() script should carry the CSP nonce");
      assert.strictEqual(secondInlineScriptMatch![1], secondNonce);
      assert.ok(firstHtml.includes(`<script type="module" crossorigin nonce="${firstNonce}" src="`), "module script should carry the same nonce");
    } finally {
      vscode.window.createWebviewPanel = originalCreateWebviewPanel;
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
    }
  });

  test("Preview events should only register once", () => {
    const originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    const originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    let textDocumentListenerRegistrations = 0;
    let selectionListenerRegistrations = 0;

    (vscode.workspace as any).onDidChangeTextDocument = () => {
      textDocumentListenerRegistrations++;
      return new vscode.Disposable(() => {});
    };
    (vscode.window as any).onDidChangeTextEditorSelection = () => {
      selectionListenerRegistrations++;
      return new vscode.Disposable(() => {});
    };

    const context = {
      subscriptions: [] as vscode.Disposable[]
    } as vscode.ExtensionContext;

    try {
      previewWebviewTestHooks.resetRegistrationState();

      ensurePreviewEventsRegistered(context);
      ensurePreviewEventsRegistered(context);

      assert.strictEqual(textDocumentListenerRegistrations, 1);
      assert.strictEqual(selectionListenerRegistrations, 1);
      // text document listener + selection listener + cleanup disposable that clears pending debounce timers
      assert.strictEqual(context.subscriptions.length, 3);
    } finally {
      (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
      (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
      previewWebviewTestHooks.resetRegistrationState();
    }
  });

  test("createWebview should do nothing when there is no active editor", () => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: undefined,
      configurable: true,
    });

    const context = {
      subscriptions: [] as vscode.Disposable[],
    } as vscode.ExtensionContext;

    createWebview(context);
  });

  test("createWebview should reuse provider for the same file and forward preview events", async () => {
    const originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    const originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    const originalCreate = WebviewProvider.prototype.create;
    const originalOnDidDispose = WebviewProvider.prototype.onDidDispose;
    const originalUpdate = WebviewProvider.prototype.update;
    const originalOnSelectionChange = WebviewProvider.prototype.onSelectionChange;
    let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => unknown) | undefined;
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => unknown) | undefined;
    const createdProviders: WebviewProvider[] = [];
    const revealCalls: unknown[][] = [];
    let createCount = 0;
    let updateCount = 0;
    let selectionCount = 0;

    (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => unknown) => {
      textDocumentListener = listener;
      return new vscode.Disposable(() => {});
    };
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => unknown) => {
      selectionListener = listener;
      return new vscode.Disposable(() => {});
    };
    WebviewProvider.prototype.create = function(document: vscode.TextDocument) {
      createCount++;
      createdProviders.push(this);
      this.panel = {
        viewColumn: vscode.ViewColumn.Three,
        reveal: (...args: unknown[]) => {
          revealCalls.push(args);
        },
        webview: {
          postMessage: async () => true,
        },
      } as any;
      return {} as vscode.WebviewPanel;
    };
    WebviewProvider.prototype.onDidDispose = function(callback: () => any) {
      this.disposeCallback = callback;
    };
    WebviewProvider.prototype.update = async function() {
      updateCount++;
      return [];
    };
    WebviewProvider.prototype.onSelectionChange = async function() {
      selectionCount++;
    };

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    const context = {
      subscriptions: [] as vscode.Disposable[],
    } as vscode.ExtensionContext;

    try {
      previewWebviewTestHooks.resetRegistrationState();
      previewWebviewTestHooks.setDocumentChangeDebounceDelay(15);
      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: { document },
        configurable: true,
      });

      createWebview(context);
      createWebview(context);

      assert.strictEqual(createCount, 1);
      assert.deepStrictEqual(revealCalls, [[vscode.ViewColumn.Three, true]]);
      assert.ok(textDocumentListener);
      assert.ok(selectionListener);

      await textDocumentListener!({ document } as vscode.TextDocumentChangeEvent);
      // debounced: update should not have fired synchronously
      assert.strictEqual(updateCount, 0);
      await selectionListener!({
        textEditor: {
          document,
        },
        selections: [new vscode.Selection(0, 0, 0, 0)],
        kind: vscode.TextEditorSelectionChangeKind.Command,
      } as unknown as vscode.TextEditorSelectionChangeEvent);

      assert.strictEqual(selectionCount, 1);
      await waitForCondition(() => updateCount === 1);
      assert.strictEqual(updateCount, 1);

      createdProviders[0].disposeCallback?.();

      createWebview(context);
      assert.strictEqual(createCount, 2);
    } finally {
      (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
      (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
      WebviewProvider.prototype.create = originalCreate;
      WebviewProvider.prototype.onDidDispose = originalOnDidDispose;
      WebviewProvider.prototype.update = originalUpdate;
      WebviewProvider.prototype.onSelectionChange = originalOnSelectionChange;
      createdProviders.forEach(provider => provider.disposeCallback?.());
      previewWebviewTestHooks.resetRegistrationState();
    }
  });

  test("createWebview should key previews by document URI so same-fileName documents are tracked independently", async () => {
    const originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    const originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    const originalCreate = WebviewProvider.prototype.create;
    const originalOnDidDispose = WebviewProvider.prototype.onDidDispose;
    const originalUpdate = WebviewProvider.prototype.update;
    const originalOnSelectionChange = WebviewProvider.prototype.onSelectionChange;
    let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => unknown) | undefined;
    let selectionListener: ((event: vscode.TextEditorSelectionChangeEvent) => unknown) | undefined;
    const createdProviders: WebviewProvider[] = [];
    const updates: Array<{ provider: WebviewProvider; document: vscode.TextDocument }> = [];
    const selections: Array<{ provider: WebviewProvider; startOffset: number }> = [];
    const revealCalls: Array<{ provider: WebviewProvider; args: unknown[] }> = [];

    (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => unknown) => {
      textDocumentListener = listener;
      return new vscode.Disposable(() => {});
    };
    (vscode.window as any).onDidChangeTextEditorSelection = (listener: (event: vscode.TextEditorSelectionChangeEvent) => unknown) => {
      selectionListener = listener;
      return new vscode.Disposable(() => {});
    };
    WebviewProvider.prototype.create = function() {
      createdProviders.push(this);
      const provider = this;
      this.panel = {
        viewColumn: vscode.ViewColumn.Three,
        reveal: (...args: unknown[]) => {
          revealCalls.push({ provider, args });
        },
        webview: {
          postMessage: async () => true,
        },
      } as any;
      return {} as vscode.WebviewPanel;
    };
    WebviewProvider.prototype.onDidDispose = function(callback: () => any) {
      this.disposeCallback = callback;
    };
    WebviewProvider.prototype.update = async function(document: vscode.TextDocument) {
      updates.push({ provider: this, document });
      return [];
    };
    WebviewProvider.prototype.onSelectionChange = async function(startOffset: number) {
      selections.push({ provider: this, startOffset });
    };

    const untitledDocument = {
      ...EdiMockFactory.createMockDocument("ISA*00*~", "x12"),
      uri: vscode.Uri.parse("untitled:Untitled-1"),
      fileName: "test.x12",
    } as vscode.TextDocument;
    const gitDocument = {
      ...EdiMockFactory.createMockDocument("ISA*01*~", "x12"),
      uri: vscode.Uri.parse("git:/test.x12"),
      fileName: "test.x12",
    } as vscode.TextDocument;
    const context = {
      subscriptions: [] as vscode.Disposable[],
    } as vscode.ExtensionContext;
    const setActiveDocument = (document: vscode.TextDocument) => {
      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: { document },
        configurable: true,
      });
    };
    const changeEvent = (document: vscode.TextDocument) =>
      ({ document, contentChanges: [{}] } as unknown as vscode.TextDocumentChangeEvent);
    const selectionEvent = (document: vscode.TextDocument, character: number) =>
      ({
        textEditor: { document },
        selections: [new vscode.Selection(0, character, 0, character)],
        kind: vscode.TextEditorSelectionChangeKind.Command,
      } as unknown as vscode.TextEditorSelectionChangeEvent);

    try {
      previewWebviewTestHooks.resetRegistrationState();
      previewWebviewTestHooks.setDocumentChangeDebounceDelay(15);

      setActiveDocument(untitledDocument);
      createWebview(context);
      setActiveDocument(gitDocument);
      createWebview(context);

      assert.strictEqual(createdProviders.length, 2);
      assert.notStrictEqual(createdProviders[0], createdProviders[1]);
      // panel titles still come from fileName
      assert.strictEqual(createdProviders[0].fileName, "test.x12");
      assert.strictEqual(createdProviders[1].fileName, "test.x12");
      assert.ok(textDocumentListener);
      assert.ok(selectionListener);

      // reopening the untitled preview reveals only its own panel
      setActiveDocument(untitledDocument);
      createWebview(context);
      assert.strictEqual(createdProviders.length, 2);
      assert.strictEqual(revealCalls.length, 1);
      assert.strictEqual(revealCalls[0].provider, createdProviders[0]);
      assert.deepStrictEqual(revealCalls[0].args, [vscode.ViewColumn.Three, true]);

      // edits debounce independently per URI (same fileName would collide under the old key)
      await textDocumentListener!(changeEvent(untitledDocument));
      await textDocumentListener!(changeEvent(gitDocument));
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(untitledDocument.uri.toString()), true);
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(gitDocument.uri.toString()), true);
      assert.strictEqual(previewWebviewTestHooks.getPendingUpdateCount(), 2);
      await waitForCondition(() => updates.length === 2);
      assert.strictEqual(updates.length, 2);
      assert.ok(updates.some(update => update.provider === createdProviders[0] && update.document === untitledDocument));
      assert.ok(updates.some(update => update.provider === createdProviders[1] && update.document === gitDocument));

      await selectionListener!(selectionEvent(gitDocument, 2));
      await selectionListener!(selectionEvent(untitledDocument, 1));
      assert.strictEqual(selections.length, 2);
      assert.deepStrictEqual(selections[0], { provider: createdProviders[1], startOffset: 2 });
      assert.deepStrictEqual(selections[1], { provider: createdProviders[0], startOffset: 1 });

      // disposing one preview stops only its own updates
      createdProviders[0].disposeCallback?.();
      await textDocumentListener!(changeEvent(untitledDocument));
      await textDocumentListener!(changeEvent(gitDocument));
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(untitledDocument.uri.toString()), false);
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(gitDocument.uri.toString()), true);
      await waitForCondition(() => updates.length === 3);
      assert.strictEqual(updates.length, 3);
      assert.strictEqual(updates[2].provider, createdProviders[1]);
      assert.strictEqual(updates[2].document, gitDocument);
    } finally {
      (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
      (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
      WebviewProvider.prototype.create = originalCreate;
      WebviewProvider.prototype.onDidDispose = originalOnDidDispose;
      WebviewProvider.prototype.update = originalUpdate;
      WebviewProvider.prototype.onSelectionChange = originalOnSelectionChange;
      createdProviders.forEach(provider => provider.disposeCallback?.());
      previewWebviewTestHooks.resetRegistrationState();
    }
  });

  test("WebviewProvider should create panel, update content and react to selection changes", async () => {
    const originalCreateWebviewPanel = vscode.window.createWebviewPanel;
    const originalShowInformationMessage = vscode.window.showInformationMessage;
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    const postedMessages: unknown[] = [];
    const shownMessages: string[] = [];
    let webviewMessageListener: ((message: any) => unknown) | undefined;
    let onDidReceiveMessageCallCount = 0;
    const panelDisposeListeners: Array<() => unknown> = [];
    let messageDisposableDisposed = false;

    vscode.window.createWebviewPanel = (
      viewType: string,
      title: string,
      showOptions: vscode.ViewColumn | { readonly viewColumn: vscode.ViewColumn; readonly preserveFocus?: boolean },
      options?: vscode.WebviewOptions & vscode.WebviewPanelOptions,
    ) => {
      assert.strictEqual(viewType, constants.webviews.previewViewType);
      assert.strictEqual(title, "Preview test.x12");
      const viewColumn = typeof showOptions === "number" ? showOptions : showOptions.viewColumn;
      assert.strictEqual(viewColumn, vscode.ViewColumn.Two);
      assert.ok(options);
      assert.strictEqual(options!.enableScripts, true);
      assert.strictEqual(options!.retainContextWhenHidden, true);

      return {
        webview: {
          html: "",
          asWebviewUri: (uri: vscode.Uri) => uri,
          postMessage: async (message: unknown) => {
            postedMessages.push(message);
            return true;
          },
          onDidReceiveMessage: (listener: (message: any) => unknown, _thisArg?: unknown, subscriptions?: vscode.Disposable[]) => {
            onDidReceiveMessageCallCount++;
            webviewMessageListener = listener;
            const disposable = new vscode.Disposable(() => {
              messageDisposableDisposed = true;
            });
            subscriptions?.push(disposable);
            return disposable;
          },
        },
        onDidDispose: (listener: () => unknown) => {
          panelDisposeListeners.push(listener);
          return new vscode.Disposable(() => {});
        },
      } as unknown as vscode.WebviewPanel;
    };
    (vscode.window as any).showInformationMessage = async (message: string) => {
      shownMessages.push(message);
      return undefined;
    };

    const extensionContext = {
      extensionPath: "D:\\Dev\\vscode-edi-support",
      subscriptions: [] as vscode.Disposable[],
    } as unknown as vscode.ExtensionContext;
    const provider = new WebviewProvider("test.x12", extensionContext);
    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    const ediDocument = createPreviewTestDocument();
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ediDocument,
      },
      ediType: EdiType.X12,
    });
    (EdiUtils as any).getSegmentOrElementByPosition = () => ({
      segment: ediDocument.interchanges[0].startSegment,
      element: ediDocument.interchanges[0].startSegment!.elements[0],
    });

    try {
      provider.onDidDispose(() => {
        shownMessages.push("disposed");
      });

      const panel = provider.create(document);
      assert.ok(panel);
      assert.strictEqual(onDidReceiveMessageCallCount, 1);
      assert.strictEqual(extensionContext.subscriptions.length, 0);
      assert.strictEqual(panelDisposeListeners.length, 1);
      assert.ok(provider.panel?.webview.html.includes("EDI Preview"));
      assert.ok(provider.panel?.webview.html.includes("index.js"));
      assert.ok(provider.panel?.webview.html.includes("index.css"));
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.strictEqual(postedMessages.length, 0);

      await webviewMessageListener!(undefined);
      await webviewMessageListener!(null);
      assert.strictEqual(postedMessages.length, 0);
      assert.deepStrictEqual(shownMessages, []);

      await webviewMessageListener!({ name: "ready" });

      assert.strictEqual(postedMessages.length, 1);
      assert.deepStrictEqual(postedMessages[0], {
        name: "fileChange",
        data: {
          interchanges: [
            {
              nodeKey: "interchange:0001:0:8",
              meta: {
                id: "0001",
              },
              id: "0001",
              functionalGroups: [],
              startSegment: {
                nodeKey: "segment:ISA:0:8",
                id: "ISA",
                segmentStr: undefined,
                elements: [
                  {
                    nodeKey: "element:ISA01:1:3",
                    type: "Data Element",
                    value: undefined,
                    components: undefined,
                    id: undefined,
                    desc: undefined,
                    dataType: undefined,
                    required: undefined,
                    minLength: undefined,
                    maxLength: undefined,
                    codeValue: undefined,
                    definition: undefined,
                    length: undefined,
                    designator: "ISA01",
                  },
                ],
                desc: undefined,
                purpose: undefined,
                Loop: undefined,
              },
              endSegment: undefined,
            },
          ],
          separatorsSegment: undefined,
          startSegment: undefined,
          endSegment: undefined,
          ediType: EdiType.X12,
        },
      });

      await provider.onSelectionChange(0);
      assert.deepStrictEqual(postedMessages[1], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });

      await webviewMessageListener!({ message: "hello" });
      await webviewMessageListener!({ name: "log", data: "debug" });
      assert.deepStrictEqual(shownMessages, ["hello", "debug"]);
      assert.strictEqual(messageDisposableDisposed, false);

      panelDisposeListeners.forEach(listener => listener());
      assert.deepStrictEqual(shownMessages, ["hello", "debug", "disposed"]);
      assert.strictEqual((provider as any).webviewReady, false);
      assert.strictEqual((provider as any).pendingDocumentMessage, undefined);
      assert.strictEqual((provider as any).pendingActiveMessage, undefined);
      assert.strictEqual(messageDisposableDisposed, true);
      assert.strictEqual(extensionContext.subscriptions.length, 0);
    } finally {
      vscode.window.createWebviewPanel = originalCreateWebviewPanel;
      vscode.window.showInformationMessage = originalShowInformationMessage;
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
    }
  });

  test("WebviewProvider update should return empty array when parser is unavailable", async () => {
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async () => true,
      },
    } as any;
    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");

    try {
      (EdiUtils as any).getEdiParser = () => ({
        parser: undefined,
        ediType: EdiType.X12,
      });

      const result = await provider.update(document);
      assert.deepStrictEqual(result, []);
    } finally {
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
    }
  });

  test("onDidChangeTextDocument should ignore empty contentChanges, debounce rapid edits and cancel pending updates on disposal", async () => {
    const originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    const originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    const originalCreate = WebviewProvider.prototype.create;
    const originalOnDidDispose = WebviewProvider.prototype.onDidDispose;
    const originalUpdate = WebviewProvider.prototype.update;
    const originalOnSelectionChange = WebviewProvider.prototype.onSelectionChange;
    let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => unknown) | undefined;
    const createdProviders: WebviewProvider[] = [];
    let updateCount = 0;
    let lastUpdatedDocument: vscode.TextDocument | undefined;

    (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => unknown) => {
      textDocumentListener = listener;
      return new vscode.Disposable(() => {});
    };
    (vscode.window as any).onDidChangeTextEditorSelection = () => new vscode.Disposable(() => {});
    WebviewProvider.prototype.create = function() {
      createdProviders.push(this);
      this.panel = {
        webview: {
          postMessage: async () => true,
        },
      } as any;
      return {} as vscode.WebviewPanel;
    };
    WebviewProvider.prototype.onDidDispose = function(callback: () => any) {
      this.disposeCallback = callback;
    };
    WebviewProvider.prototype.update = async function(document: vscode.TextDocument) {
      updateCount++;
      lastUpdatedDocument = document;
      return [];
    };
    WebviewProvider.prototype.onSelectionChange = async function() {};

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    const context = {
      subscriptions: [] as vscode.Disposable[],
    } as vscode.ExtensionContext;
    const changeEvent = (doc: vscode.TextDocument, contentChanges?: unknown) =>
      ({ document: doc, contentChanges } as unknown as vscode.TextDocumentChangeEvent);

    try {
      previewWebviewTestHooks.resetRegistrationState();
      previewWebviewTestHooks.setDocumentChangeDebounceDelay(15);
      assert.strictEqual(previewWebviewTestHooks.getDocumentChangeDebounceDelay(), 15);
      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: { document },
        configurable: true,
      });

      createWebview(context);
      assert.ok(textDocumentListener);
      assert.strictEqual(createdProviders.length, 1);

      // empty contentChanges are ignored
      await textDocumentListener!(changeEvent(document, []));
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(document.uri.toString()), false);
      await new Promise(resolve => setTimeout(resolve, 80));
      assert.strictEqual(updateCount, 0);

      // rapid edits are debounced into a single update with the latest document
      const secondDocument = EdiMockFactory.createMockDocument("ISA*01*~", "x12");
      const thirdDocument = EdiMockFactory.createMockDocument("ISA*02*~", "x12");
      const fourthDocument = EdiMockFactory.createMockDocument("ISA*03*~", "x12");
      await textDocumentListener!(changeEvent(secondDocument, [{}]));
      await textDocumentListener!(changeEvent(thirdDocument, [{}]));
      await textDocumentListener!(changeEvent(fourthDocument, [{}]));
      assert.strictEqual(updateCount, 0);
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(document.uri.toString()), true);
      assert.strictEqual(previewWebviewTestHooks.getPendingUpdateCount(), 1);
      await waitForCondition(() => updateCount === 1);
      assert.strictEqual(updateCount, 1);
      assert.strictEqual(lastUpdatedDocument, fourthDocument);

      // panel disposal cancels a pending debounced update
      await textDocumentListener!(changeEvent(document, [{}]));
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(document.uri.toString()), true);
      createdProviders[0].disposeCallback?.();
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(document.uri.toString()), false);
      await new Promise(resolve => setTimeout(resolve, 80));
      assert.strictEqual(updateCount, 1);

      // disposing extension subscriptions also cancels pending updates
      createWebview(context);
      assert.strictEqual(createdProviders.length, 2);
      await textDocumentListener!(changeEvent(document, [{}]));
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(document.uri.toString()), true);
      context.subscriptions.forEach(disposable => disposable.dispose());
      assert.strictEqual(previewWebviewTestHooks.hasPendingUpdate(document.uri.toString()), false);
      await new Promise(resolve => setTimeout(resolve, 80));
      assert.strictEqual(updateCount, 1);
    } finally {
      (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
      (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
      WebviewProvider.prototype.create = originalCreate;
      WebviewProvider.prototype.onDidDispose = originalOnDidDispose;
      WebviewProvider.prototype.update = originalUpdate;
      WebviewProvider.prototype.onSelectionChange = originalOnSelectionChange;
      createdProviders.forEach(provider => provider.disposeCallback?.());
      previewWebviewTestHooks.resetRegistrationState();
    }
  });

  test("disposing extension subscriptions should dispose open preview panels and clear tracked providers", () => {
    const originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    const originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    const originalCreate = WebviewProvider.prototype.create;
    const originalOnDidDispose = WebviewProvider.prototype.onDidDispose;
    const createdProviders: WebviewProvider[] = [];
    const panelDisposeCalls: WebviewProvider[] = [];
    const revealCalls: Array<{ provider: WebviewProvider; args: unknown[] }> = [];

    (vscode.workspace as any).onDidChangeTextDocument = () => new vscode.Disposable(() => {});
    (vscode.window as any).onDidChangeTextEditorSelection = () => new vscode.Disposable(() => {});
    WebviewProvider.prototype.create = function() {
      createdProviders.push(this);
      const provider = this;
      const shouldThrowOnDispose = createdProviders.length === 1;
      this.panel = {
        viewColumn: vscode.ViewColumn.Two,
        reveal: (...args: unknown[]) => {
          revealCalls.push({ provider, args });
        },
        dispose: () => {
          panelDisposeCalls.push(provider);
          provider.disposeCallback?.();
          if (shouldThrowOnDispose) {
            throw new Error("panel dispose failed");
          }
        },
        webview: {
          postMessage: async () => true,
        },
      } as any;
      return {} as vscode.WebviewPanel;
    };
    WebviewProvider.prototype.onDidDispose = function(callback: () => any) {
      this.disposeCallback = callback;
    };

    const firstDocument = {
      ...EdiMockFactory.createMockDocument("ISA*00*~", "x12"),
      uri: vscode.Uri.parse("untitled:Untitled-1"),
      fileName: "test.x12",
    } as vscode.TextDocument;
    const secondDocument = {
      ...EdiMockFactory.createMockDocument("ISA*01*~", "x12"),
      uri: vscode.Uri.parse("untitled:Untitled-2"),
      fileName: "test.x12",
    } as vscode.TextDocument;
    const context = {
      subscriptions: [] as vscode.Disposable[],
    } as vscode.ExtensionContext;
    const setActiveDocument = (document: vscode.TextDocument) => {
      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: { document },
        configurable: true,
      });
    };

    try {
      previewWebviewTestHooks.resetRegistrationState();

      setActiveDocument(firstDocument);
      createWebview(context);
      setActiveDocument(secondDocument);
      createWebview(context);

      assert.strictEqual(createdProviders.length, 2);
      assert.strictEqual(context.subscriptions.length, 3);

      context.subscriptions.forEach(disposable => disposable.dispose());

      // every open panel is disposed even when one dispose() throws
      assert.deepStrictEqual(panelDisposeCalls, [createdProviders[0], createdProviders[1]]);

      // tracked providers are cleared, so reopening creates a fresh provider instead of revealing the disposed panel
      setActiveDocument(firstDocument);
      createWebview(context);
      assert.strictEqual(createdProviders.length, 3);
      assert.deepStrictEqual(revealCalls, []);
    } finally {
      (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
      (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
      WebviewProvider.prototype.create = originalCreate;
      WebviewProvider.prototype.onDidDispose = originalOnDidDispose;
      createdProviders.forEach(provider => provider.disposeCallback?.());
      previewWebviewTestHooks.resetRegistrationState();
    }
  });

  test("WebviewProvider update should bail out when document version changes during parsing or document is closed", async () => {
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;
    const ediDocument = createPreviewTestDocument();
    let parseBehaviour: "stale" | "closed" | "valid" = "stale";

    try {
      (EdiUtils as any).getEdiParser = () => ({
        parser: {},
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = async (doc: any) => {
        if (parseBehaviour === "stale") {
          doc.version++;
        } else if (parseBehaviour === "closed") {
          doc.isClosed = true;
        }
        return ediDocument;
      };

      const staleDocument = EdiMockFactory.createMockDocument("ISA*00*~", "x12") as any;
      await provider.update(staleDocument);
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual(provider.ediDocument, undefined);
      assert.strictEqual((provider as any).previewDocument, undefined);

      parseBehaviour = "closed";
      const closedDocument = EdiMockFactory.createMockDocument("ISA*00*~", "x12") as any;
      await provider.update(closedDocument);
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual(provider.ediDocument, undefined);
      assert.strictEqual((provider as any).previewDocument, undefined);

      parseBehaviour = "valid";
      const validDocument = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      await provider.update(validDocument);
      assert.strictEqual(postedMessages.length, 1);
      assert.strictEqual(postedMessages[0].name, "fileChange");
      assert.strictEqual(provider.ediDocument, ediDocument);
      assert.ok((provider as any).previewDocument);
    } finally {
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    }
  });

  test("WebviewProvider onSelectionChange should no-op before ediDocument is loaded", async () => {
    const originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    const postedMessages: unknown[] = [];
    let positionLookupCount = 0;
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;

    try {
      (EdiUtils as any).getSegmentOrElementByPosition = () => {
        positionLookupCount++;
        return {};
      };

      await provider.onSelectionChange(0);
      assert.strictEqual(positionLookupCount, 0);
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual(provider.ediDocument, undefined);
      // the offset is still recorded so update() can post active once loaded
      assert.strictEqual((provider as any).lastSelectionOffset, 0);
    } finally {
      (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
    }
  });

  test("WebviewProvider onSelectionChange should deduplicate same element, post for a different element and repost after fileChange", async () => {
    const originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;

    const ediDocument = createPreviewTestDocument();
    const segment = ediDocument.interchanges[0].startSegment!;
    const { EdiElement, ElementType } = require("edi-parser") as typeof import("edi-parser");
    const secondElement = new EdiElement(segment, ElementType.dataElement, 4, 6, "*", "ISA", segment.startIndex, "02");
    segment.elements = [...segment.elements, secondElement];
    provider.ediDocument = ediDocument;

    try {
      (EdiUtils as any).getSegmentOrElementByPosition = (offset: number) =>
        offset >= 10
          ? { segment, element: secondElement }
          : { segment, element: segment.elements[0] };
      (EdiUtils as any).getEdiParser = () => ({
        parser: {},
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = async () => ediDocument;

      await provider.onSelectionChange(0);
      assert.strictEqual(postedMessages.length, 1);
      assert.deepStrictEqual(postedMessages[0], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });

      // moving within the same element does not post again
      await provider.onSelectionChange(1);
      await provider.onSelectionChange(2);
      assert.strictEqual(postedMessages.length, 1);

      // moving to a different element posts again
      await provider.onSelectionChange(10);
      assert.strictEqual(postedMessages.length, 2);
      assert.deepStrictEqual(postedMessages[1], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA02:4:6",
        },
      });
      await provider.onSelectionChange(11);
      assert.strictEqual(postedMessages.length, 2);

      // a new fileChange document resets deduplication and automatically
      // reposts active for the last recorded selection offset (11)
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      await provider.update(document);
      assert.strictEqual(postedMessages.length, 4);
      assert.strictEqual(postedMessages[2].name, "fileChange");
      assert.deepStrictEqual(postedMessages[3], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA02:4:6",
        },
      });

      // the automatic repost already refreshed deduplication state
      await provider.onSelectionChange(11);
      assert.strictEqual(postedMessages.length, 4);
      await provider.onSelectionChange(12);
      assert.strictEqual(postedMessages.length, 4);
    } finally {
      (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    }
  });

  test("debounced update should not surface an unhandled rejection when update rejects", async () => {
    const originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    const originalOnDidChangeTextEditorSelection = vscode.window.onDidChangeTextEditorSelection;
    const originalCreate = WebviewProvider.prototype.create;
    const originalOnDidDispose = WebviewProvider.prototype.onDidDispose;
    const originalUpdate = WebviewProvider.prototype.update;
    const originalOnSelectionChange = WebviewProvider.prototype.onSelectionChange;
    let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => unknown) | undefined;
    const createdProviders: WebviewProvider[] = [];
    let updateCount = 0;
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    (process as any).on("unhandledRejection", onUnhandledRejection);

    (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => unknown) => {
      textDocumentListener = listener;
      return new vscode.Disposable(() => {});
    };
    (vscode.window as any).onDidChangeTextEditorSelection = () => new vscode.Disposable(() => {});
    WebviewProvider.prototype.create = function() {
      createdProviders.push(this);
      this.panel = {
        webview: {
          postMessage: async () => true,
        },
      } as any;
      return {} as vscode.WebviewPanel;
    };
    WebviewProvider.prototype.onDidDispose = function(callback: () => any) {
      this.disposeCallback = callback;
    };
    WebviewProvider.prototype.update = async function() {
      updateCount++;
      throw new Error("parse failed");
    };
    WebviewProvider.prototype.onSelectionChange = async function() {};

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    const context = {
      subscriptions: [] as vscode.Disposable[],
    } as vscode.ExtensionContext;

    try {
      previewWebviewTestHooks.resetRegistrationState();
      previewWebviewTestHooks.setDocumentChangeDebounceDelay(15);
      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: { document },
        configurable: true,
      });

      createWebview(context);
      assert.ok(textDocumentListener);

      await textDocumentListener!({
        document,
        contentChanges: [{}],
      } as unknown as vscode.TextDocumentChangeEvent);
      await waitForCondition(() => updateCount === 1);
      assert.strictEqual(updateCount, 1);
      await new Promise(resolve => setTimeout(resolve, 80));
      assert.deepStrictEqual(unhandledRejections, []);
    } finally {
      (process as any).removeListener("unhandledRejection", onUnhandledRejection);
      (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
      (vscode.window as any).onDidChangeTextEditorSelection = originalOnDidChangeTextEditorSelection;
      WebviewProvider.prototype.create = originalCreate;
      WebviewProvider.prototype.onDidDispose = originalOnDidDispose;
      WebviewProvider.prototype.update = originalUpdate;
      WebviewProvider.prototype.onSelectionChange = originalOnSelectionChange;
      createdProviders.forEach(provider => provider.disposeCallback?.());
      previewWebviewTestHooks.resetRegistrationState();
    }
  });

  test("WebviewProvider update and onSelectionChange should bail out when panel is disposed or document is closed before or during execution", async () => {
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;

    const ediDocument = createPreviewTestDocument();
    const segment = ediDocument.interchanges[0].startSegment!;
    let parserCalls = 0;
    let parsedCalls = 0;
    let segmentLookupCalls = 0;
    let disposeDuringParse = false;
    let disposeDuringSelection = false;

    try {
      (EdiUtils as any).getEdiParser = () => {
        parserCalls++;
        return {
          parser: {},
          ediType: EdiType.X12,
        };
      };
      (EdiUtils as any).getParsedEdiDocument = async () => {
        parsedCalls++;
        if (disposeDuringParse) {
          (provider as any).panelDisposed = true;
        }
        return ediDocument;
      };
      (EdiUtils as any).getSegmentOrElementByPosition = () => {
        segmentLookupCalls++;
        if (disposeDuringSelection) {
          (provider as any).panelDisposed = true;
        }
        return { segment, element: segment.elements[0] };
      };

      // closed before parsing: the pre-parse guard must not call the parser at all
      const closedDocument = EdiMockFactory.createMockDocument("ISA*00*~", "x12") as any;
      closedDocument.isClosed = true;
      assert.deepStrictEqual(await provider.update(closedDocument), []);
      assert.strictEqual(parserCalls, 0);
      assert.strictEqual(parsedCalls, 0);
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual(provider.ediDocument, undefined);

      // panelDisposed before parsing
      (provider as any).panelDisposed = true;
      assert.deepStrictEqual(await provider.update(EdiMockFactory.createMockDocument("ISA*00*~", "x12")), []);
      assert.strictEqual(parserCalls, 0);
      assert.strictEqual(parsedCalls, 0);
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual(provider.ediDocument, undefined);

      // panelDisposed during parsing
      (provider as any).panelDisposed = false;
      disposeDuringParse = true;
      await provider.update(EdiMockFactory.createMockDocument("ISA*00*~", "x12"));
      assert.strictEqual(parserCalls, 1);
      assert.strictEqual(parsedCalls, 1);
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual(provider.ediDocument, undefined);
      disposeDuringParse = false;
      (provider as any).panelDisposed = false;

      // valid update loads the document for the selection scenarios
      await provider.update(EdiMockFactory.createMockDocument("ISA*00*~", "x12"));
      assert.strictEqual(parserCalls, 2);
      assert.strictEqual(parsedCalls, 2);
      assert.strictEqual(postedMessages.length, 1);
      assert.strictEqual(postedMessages[0].name, "fileChange");
      assert.strictEqual(provider.ediDocument, ediDocument);

      // panelDisposed during selection lookup: no active message is posted
      disposeDuringSelection = true;
      await provider.onSelectionChange(0);
      assert.strictEqual(segmentLookupCalls, 1);
      assert.strictEqual(postedMessages.length, 1);
      disposeDuringSelection = false;
      (provider as any).panelDisposed = false;

      // panelDisposed before selection: lookup must not run
      (provider as any).panelDisposed = true;
      await provider.onSelectionChange(0);
      assert.strictEqual(segmentLookupCalls, 1);
      assert.strictEqual(postedMessages.length, 1);
    } finally {
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
      (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
    }
  });

  test("WebviewProvider onSelectionChange should post undefined segment and element once and deduplicate the next call", async () => {
    const originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;

    const ediDocument = createPreviewTestDocument();
    const segment = ediDocument.interchanges[0].startSegment!;
    provider.ediDocument = ediDocument;
    let returnSegment = false;

    try {
      (EdiUtils as any).getSegmentOrElementByPosition = () =>
        returnSegment
          ? { segment, element: segment.elements[0] }
          : { segment: undefined, element: undefined };

      await provider.onSelectionChange(999);
      assert.strictEqual(postedMessages.length, 1);
      assert.deepStrictEqual(postedMessages[0], {
        name: "active",
        data: {
          segmentNodeKey: undefined,
          elementNodeKey: undefined,
        },
      });

      await provider.onSelectionChange(1000);
      assert.strictEqual(postedMessages.length, 1);

      returnSegment = true;
      await provider.onSelectionChange(0);
      assert.strictEqual(postedMessages.length, 2);
      assert.deepStrictEqual(postedMessages[1], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });
    } finally {
      (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
    }
  });

  test("WebviewProvider should replace a stale pending selection with a fresh active after fileChange, flush fileChange before active and not flush pending messages after dispose", async () => {
    const originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = false;

    const ediDocument = createPreviewTestDocument();
    const segment = ediDocument.interchanges[0].startSegment!;
    const { EdiElement, ElementType } = require("edi-parser") as typeof import("edi-parser");
    const secondElement = new EdiElement(segment, ElementType.dataElement, 4, 6, "*", "ISA", segment.startIndex, "02");
    segment.elements = [...segment.elements, secondElement];
    provider.ediDocument = ediDocument;

    try {
      (EdiUtils as any).getSegmentOrElementByPosition = (offset: number) =>
        offset >= 10
          ? { segment, element: secondElement }
          : { segment, element: segment.elements[0] };
      (EdiUtils as any).getEdiParser = () => ({
        parser: {},
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = async () => ediDocument;

      // queued while the webview is not ready yet
      await provider.onSelectionChange(0);
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual((provider as any).pendingActiveMessage?.name, "active");

      // posting a new fileChange clears the stale pending selection and
      // queues a fresh active recomputed from the recorded offset (0)
      await provider.update(EdiMockFactory.createMockDocument("ISA*00*~", "x12"));
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual((provider as any).pendingDocumentMessage?.name, "fileChange");
      assert.deepStrictEqual((provider as any).pendingActiveMessage, {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });

      (provider as any).webviewReady = true;
      await (provider as any).flushPendingMessages();
      assert.strictEqual(postedMessages.length, 2);
      assert.strictEqual(postedMessages[0].name, "fileChange");
      assert.deepStrictEqual(postedMessages[1], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });
      assert.strictEqual((provider as any).pendingDocumentMessage, undefined);
      assert.strictEqual((provider as any).pendingActiveMessage, undefined);

      // a disposed panel must not flush queued messages even when marked ready
      (provider as any).webviewReady = false;
      await provider.onSelectionChange(10);
      assert.strictEqual((provider as any).pendingActiveMessage?.name, "active");
      assert.strictEqual(postedMessages.length, 2);
      (provider as any).webviewReady = true;
      (provider as any).panelDisposed = true;
      await (provider as any).flushPendingMessages();
      assert.strictEqual(postedMessages.length, 2);
    } finally {
      (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    }
  });

  test("WebviewProvider should repost active with shifted node keys after update when selection fired before the debounced update", async () => {
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;

    // before the edit the ISA segment spans 0..8; inserting two characters
    // before it shifts it to 2..10 (and its first element to absolute 3..5)
    const oldDocument = createPreviewTestDocument();
    const shiftedDocument = createPreviewTestDocument(2);
    provider.ediDocument = oldDocument;

    try {
      (EdiUtils as any).getEdiParser = () => ({
        parser: {},
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = async () => shiftedDocument;

      // the selection event fires immediately after the edit, against the
      // old document still held by the provider (debounce has not run yet):
      // cursor at offset 3 (was 1 before the two inserted characters)
      await provider.onSelectionChange(3);
      assert.strictEqual((provider as any).lastSelectionOffset, 3);
      assert.strictEqual(postedMessages.length, 1);
      assert.deepStrictEqual(postedMessages[0], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });

      // the debounced update parses the edited document and posts fileChange;
      // without any further cursor move it must recompute and repost active
      // against the newly parsed document at the recorded offset
      await provider.update(EdiMockFactory.createMockDocument("  ISA*00*~", "x12"));
      assert.strictEqual(postedMessages.length, 3);
      assert.strictEqual(postedMessages[1].name, "fileChange");
      assert.deepStrictEqual(postedMessages[2], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:2:10",
          elementNodeKey: "element:ISA01:3:5",
        },
      });

      // moving within the same shifted element is still deduplicated
      await provider.onSelectionChange(4);
      assert.strictEqual(postedMessages.length, 3);
    } finally {
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    }
  });

  test("WebviewProvider update should prefer live active editor offset over stale recorded offset when an earlier-line edit shifts the segment without a selection event", async () => {
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const originalGetSegmentOrElementByPosition = EdiUtils.getSegmentOrElementByPosition;
    const postedMessages: any[] = [];
    const lookupOffsets: number[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;

    // before the edit the segment starts at 108; inserting two characters at
    // the end of the line above it shifts it to 110 while the cursor stays
    // at (line 1, character 0), so no new selection event fires
    const oldDocument = createPreviewTestDocument(108);
    const shiftedDocument = createPreviewTestDocument(110);
    provider.ediDocument = oldDocument;
    const document = EdiMockFactory.createMockDocument(`${"x".repeat(109)}\nISA*00*~`, "x12");
    const selection = new vscode.Selection(1, 0, 1, 0);

    try {
      (EdiUtils as any).getEdiParser = () => ({
        parser: {},
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = async () => shiftedDocument;
      (EdiUtils as any).getSegmentOrElementByPosition = (offset: number, segments: unknown) => {
        lookupOffsets.push(offset);
        return originalGetSegmentOrElementByPosition(offset, segments as any);
      };

      await provider.onSelectionChange(108);
      assert.strictEqual((provider as any).lastSelectionOffset, 108);
      assert.deepStrictEqual(postedMessages, [{
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:108:116",
          elementNodeKey: undefined,
        },
      }]);

      // the edit shifts the segment to 110 without firing onSelectionChange;
      // the live editor for the same document now resolves the unchanged
      // (line, character) cursor to offset 110
      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: { document, selection },
        configurable: true,
      });
      assert.strictEqual(document.offsetAt(selection.start), 110);
      assert.strictEqual((provider as any).lastSelectionOffset, 108);

      await provider.update(document);

      // update must post active for the shifted segment at 110, not the
      // stale offset 108 (which would resolve to no segment at all)
      assert.deepStrictEqual(lookupOffsets, [108, 110]);
      assert.strictEqual((provider as any).lastSelectionOffset, 110);
      assert.strictEqual(postedMessages.length, 3);
      assert.strictEqual(postedMessages[1].name, "fileChange");
      assert.deepStrictEqual(postedMessages[2], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:110:118",
          elementNodeKey: undefined,
        },
      });
    } finally {
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
      (EdiUtils as any).getSegmentOrElementByPosition = originalGetSegmentOrElementByPosition;
    }
  });

  test("WebviewProvider should post active after update when selection arrived before the first ediDocument loaded", async () => {
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = true;
    assert.strictEqual(provider.ediDocument, undefined);

    const ediDocument = createPreviewTestDocument();

    try {
      (EdiUtils as any).getEdiParser = () => ({
        parser: {},
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = async () => ediDocument;

      // selection arrives before any document has been parsed: it cannot be
      // resolved yet, but the offset must be recorded instead of dropped
      await provider.onSelectionChange(2);
      assert.strictEqual((provider as any).lastSelectionOffset, 2);
      assert.strictEqual(postedMessages.length, 0);

      await provider.update(EdiMockFactory.createMockDocument("ISA*00*~", "x12"));
      assert.strictEqual(postedMessages.length, 2);
      assert.strictEqual(postedMessages[0].name, "fileChange");
      assert.deepStrictEqual(postedMessages[1], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });
    } finally {
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    }
  });

  test("WebviewProvider should flush pending fileChange before pending active when the webview becomes ready after update", async () => {
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const postedMessages: any[] = [];
    const provider = new WebviewProvider("test.x12", {
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    provider.panel = {
      webview: {
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
      },
    } as any;
    (provider as any).webviewReady = false;

    const ediDocument = createPreviewTestDocument();

    try {
      (EdiUtils as any).getEdiParser = () => ({
        parser: {},
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = async () => ediDocument;

      await provider.onSelectionChange(2);
      await provider.update(EdiMockFactory.createMockDocument("ISA*00*~", "x12"));

      // neither message is posted while the webview is not ready, but both
      // are buffered for the eventual flush
      assert.strictEqual(postedMessages.length, 0);
      assert.strictEqual((provider as any).pendingDocumentMessage?.name, "fileChange");
      assert.deepStrictEqual((provider as any).pendingActiveMessage, {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });

      (provider as any).webviewReady = true;
      await (provider as any).flushPendingMessages();
      assert.strictEqual(postedMessages.length, 2);
      assert.strictEqual(postedMessages[0].name, "fileChange");
      assert.deepStrictEqual(postedMessages[1], {
        name: "active",
        data: {
          segmentNodeKey: "segment:ISA:0:8",
          elementNodeKey: "element:ISA01:1:3",
        },
      });
      assert.strictEqual((provider as any).pendingDocumentMessage, undefined);
      assert.strictEqual((provider as any).pendingActiveMessage, undefined);
    } finally {
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    }
  });

  test("WebviewProvider dispose should clear the recorded selection offset and post nothing afterwards", async () => {
    const originalCreateWebviewPanel = vscode.window.createWebviewPanel;
    const originalGetEdiParser = EdiUtils.getEdiParser;
    const originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
    const postedMessages: unknown[] = [];
    const panelDisposeListeners: Array<() => unknown> = [];
    let webviewMessageListener: ((message: any) => unknown) | undefined;
    let messageDisposableDisposed = false;

    vscode.window.createWebviewPanel = (() => ({
      webview: {
        html: "",
        asWebviewUri: (uri: vscode.Uri) => uri,
        postMessage: async (message: unknown) => {
          postedMessages.push(message);
          return true;
        },
        onDidReceiveMessage: (listener: (message: any) => unknown) => {
          webviewMessageListener = listener;
          return new vscode.Disposable(() => {
            messageDisposableDisposed = true;
          });
        },
      },
      onDidDispose: (listener: () => unknown) => {
        panelDisposeListeners.push(listener);
        return new vscode.Disposable(() => {});
      },
    })) as unknown as typeof vscode.window.createWebviewPanel;

    const ediDocument = createPreviewTestDocument();
    (EdiUtils as any).getEdiParser = () => ({
      parser: {},
      ediType: EdiType.X12,
    });
    (EdiUtils as any).getParsedEdiDocument = async () => ediDocument;

    const provider = new WebviewProvider("test.x12", {
      extensionPath: "D:\\Dev\\vscode-edi-support",
      subscriptions: [],
    } as unknown as vscode.ExtensionContext);
    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");

    try {
      provider.create(document);
      await waitForCondition(() => (provider as any).pendingDocumentMessage !== undefined);
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.strictEqual(panelDisposeListeners.length, 1);
      assert.strictEqual(postedMessages.length, 0);

      await provider.onSelectionChange(2);
      assert.strictEqual((provider as any).lastSelectionOffset, 2);
      assert.strictEqual((provider as any).pendingActiveMessage?.name, "active");

      panelDisposeListeners.forEach(listener => listener());
      assert.strictEqual(messageDisposableDisposed, true);
      assert.strictEqual((provider as any).panelDisposed, true);
      assert.strictEqual((provider as any).webviewReady, false);
      assert.strictEqual((provider as any).lastSelectionOffset, undefined);
      assert.strictEqual((provider as any).pendingDocumentMessage, undefined);
      assert.strictEqual((provider as any).pendingActiveMessage, undefined);
      assert.strictEqual((provider as any).lastPostedSelection, undefined);

      // a disposed panel records nothing and posts nothing, even via update
      // or a late ready message
      await provider.onSelectionChange(2);
      assert.strictEqual((provider as any).lastSelectionOffset, undefined);
      assert.deepStrictEqual(await provider.update(document), []);
      await webviewMessageListener!({ name: "ready" });
      assert.strictEqual(postedMessages.length, 0);
    } finally {
      vscode.window.createWebviewPanel = originalCreateWebviewPanel;
      (EdiUtils as any).getEdiParser = originalGetEdiParser;
      (EdiUtils as any).getParsedEdiDocument = originalGetParsedEdiDocument;
    }
  });
});

async function waitForCondition(condition: () => boolean, timeoutMs: number = 500) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

function createPreviewTestDocument(startOffset: number = 0) {
  const {
    EdiDocument,
    EdiDocumentSeparators,
    EdiElement,
    EdiInterchange,
    EdiSegment,
    ElementType,
  } = require("edi-parser") as typeof import("edi-parser");
  const document = new EdiDocument(new EdiDocumentSeparators(), EdiType.X12, {});
  const interchange = new EdiInterchange({ id: "0001" }, document);
  const segment = new EdiSegment("ISA", startOffset, startOffset + 8, 9, "~");
  const element = new EdiElement(segment, ElementType.dataElement, 1, 3, "*", "ISA", segment.startIndex, "01");
  segment.elements = [element];
  interchange.startSegment = segment;
  document.interchanges = [interchange];
  return document;
}
