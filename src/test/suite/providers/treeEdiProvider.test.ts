import * as assert from "assert";
import * as vscode from "vscode";

import * as constants from "../../../constants";
import { EdiDocument, EdiDocumentSeparators, EdiElement, EdiFunctionalGroup, EdiInterchange, EdiSegment, EdiTransactionSet, EdiType, ElementType } from "edi-parser";
import { TreeEdiProvider } from "../../../providers/treeEdiProvider";
import { EdiUtils } from "../../../utils/ediUtils";
import { EdiMockFactory } from "../mocks/ediMockFactory";

suite("TreeEdiProvider Test Suite", () => {
  let provider: TreeEdiProvider;
  let originalActiveTextEditor: typeof vscode.window.activeTextEditor;
  let originalCreateTreeView: typeof vscode.window.createTreeView;
  let originalOnDidChangeActiveTextEditor: typeof vscode.window.onDidChangeActiveTextEditor;
  let originalOnDidChangeTextDocument: typeof vscode.workspace.onDidChangeTextDocument;
  let originalGetEdiParser: typeof EdiUtils.getEdiParser;
  let originalIsX12: typeof EdiUtils.isX12;
  let originalIsEdifact: typeof EdiUtils.isEdifact;
  let originalIsVda: typeof EdiUtils.isVda;
  let originalIsDocumentSupported: typeof EdiUtils.isDocumentSupported;

  setup(() => {
    provider = new TreeEdiProvider();
    originalActiveTextEditor = vscode.window.activeTextEditor;
    originalCreateTreeView = vscode.window.createTreeView;
    originalOnDidChangeActiveTextEditor = vscode.window.onDidChangeActiveTextEditor;
    originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    originalGetEdiParser = EdiUtils.getEdiParser;
    originalIsX12 = EdiUtils.isX12;
    originalIsEdifact = EdiUtils.isEdifact;
    originalIsVda = EdiUtils.isVda;
    originalIsDocumentSupported = EdiUtils.isDocumentSupported;
  });

  teardown(() => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: originalActiveTextEditor,
      configurable: true,
    });
    vscode.window.createTreeView = originalCreateTreeView;
    (vscode.window as any).onDidChangeActiveTextEditor = originalOnDidChangeActiveTextEditor;
    (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
    (EdiUtils as any).getEdiParser = originalGetEdiParser;
    (EdiUtils as any).isX12 = originalIsX12;
    (EdiUtils as any).isEdifact = originalIsEdifact;
    (EdiUtils as any).isVda = originalIsVda;
    (EdiUtils as any).isDocumentSupported = originalIsDocumentSupported;
  });

  test("Should return document children for separators segment and interchange", async () => {
    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    const ediDocument = createTreeDocument();

    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document },
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ediDocument,
      },
      ediType: EdiType.X12,
    });

    const result = await provider.getChildren();

    assert.ok(result);
    assert.strictEqual(result.length, 2);

    const separatorsItem = await provider.getTreeItem(result[0] as any);
    const interchangeItem = await provider.getTreeItem(result[1] as any);
    assert.strictEqual(separatorsItem.label, "ISA");
    assert.strictEqual(interchangeItem.label, "Interchange");
    assert.strictEqual(interchangeItem.description, "0001");
  });

  test("Should return empty root children when editor or parser context is unavailable", async () => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: undefined,
      configurable: true,
    });

    let result = await provider.getChildren();
    assert.deepStrictEqual(result, []);

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document },
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: undefined,
      ediType: EdiType.X12,
    });

    result = await provider.getChildren();
    assert.deepStrictEqual(result, []);

    (EdiUtils as any).getEdiParser = () => ({
      parser: { parse: async () => undefined },
      ediType: EdiType.X12,
    });
    result = await provider.getChildren();
    assert.deepStrictEqual(result, []);

    (EdiUtils as any).getEdiParser = () => ({
      parser: { parse: async () => createTreeDocument() },
      ediType: EdiType.UNKNOWN,
    });
    result = await provider.getChildren();
    assert.deepStrictEqual(result, []);
  });

  test("Should walk from segment to composite element attributes", async () => {
    const ediDocument = createTreeDocument();
    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document },
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ediDocument,
      },
      ediType: EdiType.X12,
    });

    const rootChildren = await provider.getChildren();
    assert.ok(rootChildren && rootChildren.length >= 2);

    const interchangeChildren = await provider.getChildren(rootChildren![1] as any);
    assert.strictEqual(interchangeChildren!.length, 3);

    const functionalGroupChildren = await provider.getChildren(interchangeChildren![1] as any);
    assert.strictEqual(functionalGroupChildren!.length, 3);

    const transactionSetChildren = await provider.getChildren(functionalGroupChildren![1] as any);
    const segmentItem = transactionSetChildren!.find(item => (item as any).segment?.id === "BEG");
    assert.ok(segmentItem);

    const dataElementChildren = await provider.getChildren(segmentItem as any);
    assert.strictEqual(dataElementChildren!.length, 1);

    const componentChildren = await provider.getChildren(dataElementChildren![0] as any);
    assert.strictEqual(componentChildren!.length, 1);

    const attributeChildren = await provider.getChildren(componentChildren![0] as any);
    assert.ok(attributeChildren && attributeChildren.length > 0);

    const componentTreeItem = await provider.getTreeItem(componentChildren![0] as any);
    assert.strictEqual(componentTreeItem.label, "BEG01(C002)");
    assert.strictEqual(componentTreeItem.description, "Qualifier");
  });

  test("Should return loop children and simple element attributes", async () => {
    const loopSegment = new EdiSegment("PO1Loop1", 0, 5, 6, "~");
    const childSegment = new EdiSegment("PID", 6, 12, 7, "~");
    loopSegment.Loop = [childSegment];

    const loopChildren = await provider.getChildren({
      key: "loop:PO1Loop1:6:12",
      type: 4 as any,
      segment: loopSegment,
    } as any);
    assert.strictEqual(loopChildren!.length, 1);
    assert.strictEqual((loopChildren![0] as any).segment.id, "PID");

    const parentSegment = new EdiSegment("REF", 0, 10, 11, "~");
    const simpleElement = new EdiElement(parentSegment, ElementType.dataElement, 1, 3, "*", "REF", parentSegment.startIndex, "01");
    simpleElement.ediReleaseSchemaElement = {
      id: "128",
      desc: "Reference qualifier",
      dataType: "ID",
      required: true,
      minLength: 2,
      maxLength: 3,
      qualifierRef: "Reference identification qualifier",
      definition: "Code qualifying the reference identification.",
      length: 2,
    } as any;

    const attributeChildren = await provider.getChildren({
      key: "element:REF01:1:3",
      type: 5 as any,
      segment: parentSegment,
      element: simpleElement,
    } as any);

    assert.ok(attributeChildren && attributeChildren.length >= 8);
    const labels = await Promise.all(attributeChildren!.map(async item => (await provider.getTreeItem(item as any)).label));
    assert.ok(labels.includes("Id"));
    assert.ok(labels.includes("Description"));
    assert.ok(labels.includes("Qualifier Ref"));
  });

  test("Should refresh on command and reject unsupported tree item types", async () => {
    let refreshCount = 0;
    provider.refresh = () => {
      refreshCount++;
      return undefined as any;
    };

    provider.command();
    assert.strictEqual(refreshCount, 1);

    await assert.rejects(
      async () => provider.getTreeItem({ key: "x", type: 999 } as any),
      /Unknown tree item type/,
    );
  });

  test("Should throw for getParent because it is not implemented", () => {
    assert.throws(
      () => provider.getParent!({ key: "x", type: 0 } as any),
      new RegExp(constants.errors.methodNotImplemented),
    );
  });

  test("Should refresh only for supported active documents after debounce", async () => {
    const debouncedProvider = new TreeEdiProvider(20);
    let refreshCount = 0;
    debouncedProvider.refresh = () => {
      refreshCount++;
    };
    (EdiUtils as any).isDocumentSupported = (document: vscode.TextDocument) => document.languageId === EdiType.X12;

    const x12Document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document: x12Document },
      configurable: true,
    });
    debouncedProvider.onTextChange({ document: x12Document, contentChanges: [{}] });
    assert.strictEqual(refreshCount, 0);

    const plaintextDocument = EdiMockFactory.createMockDocument("text", "plaintext");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document: plaintextDocument },
      configurable: true,
    });
    debouncedProvider.onTextChange({ document: plaintextDocument, contentChanges: [{}] });
    debouncedProvider.onTextChange({ document: x12Document, contentChanges: [{}] });
    debouncedProvider.onTextChange(undefined);

    await delay(60);
    assert.strictEqual(refreshCount, 1);
  });

  test("Should not schedule or trigger refresh for empty contentChanges", async () => {
    const debouncedProvider = new TreeEdiProvider(20);
    let refreshCount = 0;
    let isDocumentSupportedCalls = 0;
    debouncedProvider.refresh = () => {
      refreshCount++;
    };
    (EdiUtils as any).isDocumentSupported = () => {
      isDocumentSupportedCalls++;
      return true;
    };

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document },
      configurable: true,
    });

    debouncedProvider.onTextChange({ document, contentChanges: [] });
    debouncedProvider.onTextChange({ document });

    await delay(60);
    assert.strictEqual(refreshCount, 0);
    assert.strictEqual(isDocumentSupportedCalls, 0);
  });

  test("Should not check support or refresh for text changes in non-active documents", async () => {
    const debouncedProvider = new TreeEdiProvider(20);
    let refreshCount = 0;
    let isDocumentSupportedCalls = 0;
    let getTextCalls = 0;
    debouncedProvider.refresh = () => {
      refreshCount++;
    };
    (EdiUtils as any).isDocumentSupported = () => {
      isDocumentSupportedCalls++;
      return true;
    };

    const activeDocument = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    const backgroundDocument = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    (backgroundDocument as any).getText = () => {
      getTextCalls++;
      return "ISA*00*~";
    };

    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document: activeDocument },
      configurable: true,
    });
    debouncedProvider.onTextChange({ document: backgroundDocument, contentChanges: [{}] });

    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: undefined,
      configurable: true,
    });
    debouncedProvider.onTextChange({ document: backgroundDocument, contentChanges: [{}] });

    await delay(60);
    assert.strictEqual(refreshCount, 0);
    assert.strictEqual(isDocumentSupportedCalls, 0);
    assert.strictEqual(getTextCalls, 0);
  });

  test("Should debounce rapid edits to the active EDI document into a single refresh", async () => {
    const debouncedProvider = new TreeEdiProvider(30);
    let refreshCount = 0;
    debouncedProvider.refresh = () => {
      refreshCount++;
    };
    (EdiUtils as any).isDocumentSupported = () => true;

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document },
      configurable: true,
    });

    debouncedProvider.onTextChange({ document, contentChanges: [{}] });
    debouncedProvider.onTextChange({ document, contentChanges: [{}] });
    debouncedProvider.onTextChange({ document, contentChanges: [{}] });
    assert.strictEqual(refreshCount, 0);

    await delay(80);
    assert.strictEqual(refreshCount, 1);
  });

  test("Should cancel pending debounce and refresh immediately on active editor change", async () => {
    const debouncedProvider = new TreeEdiProvider(30);
    let refreshCount = 0;
    debouncedProvider.refresh = () => {
      refreshCount++;
    };
    (EdiUtils as any).isDocumentSupported = () => true;

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document },
      configurable: true,
    });

    debouncedProvider.onTextChange({ document, contentChanges: [{}] });
    assert.strictEqual(refreshCount, 0);

    debouncedProvider.onActiveEditorChange({ document } as any);
    assert.strictEqual(refreshCount, 1);

    await delay(80);
    assert.strictEqual(refreshCount, 1);

    debouncedProvider.onTextChange({ document, contentChanges: [{}] });
    debouncedProvider.onActiveEditorChange(undefined);
    await delay(80);
    assert.strictEqual(refreshCount, 1);
  });

  test("Should cancel pending debounce timer when registered disposables are disposed", async () => {
    const debouncedProvider = new TreeEdiProvider(30);
    let refreshCount = 0;
    debouncedProvider.refresh = () => {
      refreshCount++;
    };
    (EdiUtils as any).isDocumentSupported = () => true;

    const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: { document },
      configurable: true,
    });

    let textDocumentHandler: ((e: any) => void) | undefined;
    (vscode.window as any).onDidChangeActiveTextEditor = () => ({ dispose: () => undefined });
    (vscode.workspace as any).onDidChangeTextDocument = (handler: (e: any) => void) => {
      textDocumentHandler = handler;
      return { dispose: () => undefined };
    };
    (vscode.window as any).createTreeView = () => ({ dispose: () => undefined });

    const disposables = debouncedProvider.registerFunctions();
    assert.ok(textDocumentHandler);
    textDocumentHandler({ document, contentChanges: [{}] });
    assert.strictEqual(refreshCount, 0);

    disposables.forEach(disposable => disposable.dispose());

    await delay(80);
    assert.strictEqual(refreshCount, 0);
  });

  test("Should register tree view and listeners and return all disposables for disposal", () => {
    let activeEditorListenerRegistered = false;
    let textDocumentListenerRegistered = false;
    let createTreeViewCalled = false;
    let activeEditorDisposed = false;
    let textDocumentDisposed = false;
    let treeViewDisposed = false;
    let emitterDisposed = false;

    const activeTextEditorDisposable = { dispose: () => { activeEditorDisposed = true; } };
    const textDocumentDisposable = { dispose: () => { textDocumentDisposed = true; } };
    const treeViewDisposable = { dispose: () => { treeViewDisposed = true; } };

    (vscode.window as any).onDidChangeActiveTextEditor = () => {
      activeEditorListenerRegistered = true;
      return activeTextEditorDisposable;
    };
    (vscode.workspace as any).onDidChangeTextDocument = () => {
      textDocumentListenerRegistered = true;
      return textDocumentDisposable;
    };
    vscode.window.createTreeView = (viewId: string, options: vscode.TreeViewOptions<any>) => {
      createTreeViewCalled = true;
      assert.strictEqual(viewId, constants.explorers.treeExplorerId);
      assert.strictEqual(options.treeDataProvider, provider);
      assert.strictEqual(options.showCollapseAll, true);
      return treeViewDisposable as unknown as vscode.TreeView<any>;
    };

    const emitter = (provider as any)._onDidChangeTreeData;
    const originalEmitterDispose = emitter.dispose.bind(emitter);
    emitter.dispose = () => {
      emitterDisposed = true;
      originalEmitterDispose();
    };

    const result = provider.registerFunctions();

    assert.strictEqual(result.length, 5);
    assert.ok(result.includes(treeViewDisposable as unknown as vscode.Disposable));
    assert.ok(result.includes(emitter));
    assert.ok(result.includes(activeTextEditorDisposable));
    assert.ok(result.includes(textDocumentDisposable));
    assert.strictEqual(createTreeViewCalled, true);
    assert.strictEqual(activeEditorListenerRegistered, true);
    assert.strictEqual(textDocumentListenerRegistered, true);

    result.forEach(disposable => disposable.dispose());

    assert.strictEqual(treeViewDisposed, true);
    assert.strictEqual(emitterDisposed, true);
    assert.strictEqual(activeEditorDisposed, true);
    assert.strictEqual(textDocumentDisposed, true);
  });
});

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createTreeDocument(): EdiDocument {
  const separators = new EdiDocumentSeparators();
  separators.segmentSeparator = "~";
  separators.dataElementSeparator = "*";
  const ediDocument = new EdiDocument(separators, EdiType.X12, {
    interchangeStartSegmentName: "ISA",
    interchangeEndSegmentName: "IEA",
    functionalGroupStartSegmentName: "GS",
    functionalGroupEndSegmentName: "GE",
    transactionSetStartSegmentName: "ST",
    transactionSetEndSegmentName: "SE",
  });

  const separatorsSegment = new EdiSegment("ISA", 0, 8, 9, "~");
  const interchange = new EdiInterchange({ id: "0001" }, ediDocument);
  const functionalGroup = new EdiFunctionalGroup({ id: "1" }, interchange);
  const transactionSet = new EdiTransactionSet({ id: "0001" }, functionalGroup);

  const gs = new EdiSegment("GS", 9, 14, 6, "~");
  const beg = new EdiSegment("BEG", 15, 25, 11, "~");
  beg.ediReleaseSchemaSegment = { desc: "Beginning Segment" } as any;
  const composite = new EdiElement(beg, ElementType.dataElement, 3, 9, "*", "BEG", beg.startIndex, "01");
  composite.value = "AA";
  composite.ediReleaseSchemaElement = {
    id: "C002",
    desc: "Qualifier",
    dataType: "AN",
    required: true,
    minLength: 2,
  } as any;
  const component = new EdiElement(beg, ElementType.componentElement, 3, 5, "*", "BEG", beg.startIndex, "01");
  component.ediReleaseSchemaElement = composite.ediReleaseSchemaElement;
  component.value = "AA";
  composite.components = [component];
  beg.elements = [composite];

  const se = new EdiSegment("SE", 26, 31, 6, "~");
  const ge = new EdiSegment("GE", 32, 37, 6, "~");
  const iea = new EdiSegment("IEA", 38, 44, 7, "~");

  ediDocument.separatorsSegment = separatorsSegment;
  interchange.startSegment = separatorsSegment;
  interchange.endSegment = iea;
  interchange.functionalGroups.push(functionalGroup);
  functionalGroup.startSegment = gs;
  functionalGroup.endSegment = ge;
  functionalGroup.transactionSets.push(transactionSet);
  transactionSet.startSegment = new EdiSegment("ST", 45, 50, 6, "~");
  transactionSet.segments.push(beg);
  transactionSet.endSegment = se;
  ediDocument.interchanges.push(interchange);

  return ediDocument;
}
