import * as assert from "assert";
import * as vscode from "vscode";
import { EdiDiagnosticsMgr } from "../../../diagnostics/ediDiagnostics";
import { EdiMockFactory } from "../mocks/ediMockFactory";
import { DiagnosticErrorSeverity, DiagnosticErrors, EdiElement, EdiSegment, ElementType, EdiType, type EdiErrorOptions, type DiagnosticError } from "edi-parser";
import { EdiUtils } from "../../../utils/ediUtils";
import * as constants from "../../../constants";

suite("EdiDiagnosticsMgr Test Suite", () => {
  let diagnosticsMgr: EdiDiagnosticsMgr;
  let originalGetEdiParser: typeof EdiUtils.getEdiParser;
  let originalGetConfiguration: typeof vscode.workspace.getConfiguration;
  let originalActiveTextEditor: typeof vscode.window.activeTextEditor;
  let originalCreateDiagnosticCollection: typeof vscode.languages.createDiagnosticCollection;
  let originalOnDidChangeActiveTextEditor: typeof vscode.window.onDidChangeActiveTextEditor;
  let originalOnDidChangeTextDocument: typeof vscode.workspace.onDidChangeTextDocument;
  let originalOnDidCloseTextDocument: typeof vscode.workspace.onDidCloseTextDocument;
  let originalOnDidChangeConfiguration: typeof vscode.workspace.onDidChangeConfiguration;
  let originalClearCache: typeof EdiUtils.clearCache;
  let originalVisibleTextEditors: typeof vscode.window.visibleTextEditors;
  let originalGetParsedEdiDocument: typeof EdiUtils.getParsedEdiDocument;

  setup(() => {
    diagnosticsMgr = new EdiDiagnosticsMgr();
    originalGetEdiParser = EdiUtils.getEdiParser;
    originalGetConfiguration = vscode.workspace.getConfiguration;
    originalActiveTextEditor = vscode.window.activeTextEditor;
    originalCreateDiagnosticCollection = vscode.languages.createDiagnosticCollection;
    originalOnDidChangeActiveTextEditor = vscode.window.onDidChangeActiveTextEditor;
    originalOnDidChangeTextDocument = vscode.workspace.onDidChangeTextDocument;
    originalOnDidCloseTextDocument = vscode.workspace.onDidCloseTextDocument;
    originalOnDidChangeConfiguration = vscode.workspace.onDidChangeConfiguration;
    originalClearCache = EdiUtils.clearCache;
    originalVisibleTextEditors = vscode.window.visibleTextEditors;
    originalGetParsedEdiDocument = EdiUtils.getParsedEdiDocument;
  });

  teardown(() => {
    (EdiUtils as any).getEdiParser = originalGetEdiParser;
    vscode.workspace.getConfiguration = originalGetConfiguration;
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: originalActiveTextEditor,
      configurable: true,
    });
    vscode.languages.createDiagnosticCollection = originalCreateDiagnosticCollection;
    (vscode.window as any).onDidChangeActiveTextEditor = originalOnDidChangeActiveTextEditor;
    (vscode.workspace as any).onDidChangeTextDocument = originalOnDidChangeTextDocument;
    (vscode.workspace as any).onDidCloseTextDocument = originalOnDidCloseTextDocument;
    (vscode.workspace as any).onDidChangeConfiguration = originalOnDidChangeConfiguration;
    EdiUtils.clearCache = originalClearCache;
    Object.defineProperty(vscode.window, "visibleTextEditors", {
      value: originalVisibleTextEditors,
      configurable: true,
    });
    EdiUtils.getParsedEdiDocument = originalGetParsedEdiDocument;
    EdiUtils.clearCache();
  });

  suite("ediDiagnosticsToVscodeDiagnostics", () => {
    test("Should map ERROR severity and default range when no segment/element provided", () => {
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      const error: DiagnosticError = {
        error: "mock error",
        code: "TEST_ERROR",
        severity: DiagnosticErrorSeverity.ERROR,
        others: { reason: "for-test" },
      };

      const result = diagnosticsMgr.ediDiagnosticsToVscodeDiagnostics(document, error);

      assert.strictEqual(result.message, "mock error");
      assert.strictEqual(result.code, "TEST_ERROR");
      assert.strictEqual(result.source, "edi-support-source");
      assert.strictEqual(result.severity, vscode.DiagnosticSeverity.Error);
      assert.strictEqual(result.range.start.line, 0);
      assert.strictEqual(result.range.start.character, 0);
      assert.strictEqual(result.range.end.line, 0);
      assert.strictEqual(result.range.end.character, 0);
      assert.deepStrictEqual(result.others, { reason: "for-test" });
    });

    test("Should use segment id range when errorSegment is provided", () => {
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      const segment = new EdiSegment("ISA", 0, 6, 7, "~");
      const error: DiagnosticError = {
        error: "segment error",
        code: "SEGMENT_ERROR",
        severity: DiagnosticErrorSeverity.WARNING,
        errorSegment: segment,
      };

      const result = diagnosticsMgr.ediDiagnosticsToVscodeDiagnostics(document, error);

      assert.strictEqual(result.severity, vscode.DiagnosticSeverity.Warning);
      assert.strictEqual(result.range.start.line, 0);
      assert.strictEqual(result.range.start.character, 0);
      assert.strictEqual(result.range.end.line, 0);
      assert.strictEqual(result.range.end.character, 3);
    });

    test("Should use element range when errorElement is provided", () => {
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      const segment = new EdiSegment("ISA", 0, 6, 7, "~");
      const element = new EdiElement(segment, ElementType.dataElement, 3, 5, "*", "ISA", 0, "01");
      const error: DiagnosticError = {
        error: "element error",
        code: "ELEMENT_ERROR",
        severity: DiagnosticErrorSeverity.ERROR,
        errorElement: element,
      };

      const result = diagnosticsMgr.ediDiagnosticsToVscodeDiagnostics(document, error);

      assert.strictEqual(result.range.start.line, 0);
      assert.strictEqual(result.range.start.character, 3);
      assert.strictEqual(result.range.end.line, 0);
      assert.strictEqual(result.range.end.character, 6);
    });

    test("Should throw when severity is unsupported", () => {
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      const error: DiagnosticError = {
        error: "invalid severity",
        code: "INVALID_SEVERITY",
        severity: 99 as DiagnosticErrorSeverity,
      };

      assert.throws(
        () => diagnosticsMgr.ediDiagnosticsToVscodeDiagnostics(document, error),
        /Unsupported DiagnosticErrorSeverity/,
      );
    });
  });

  suite("refreshDiagnostics", () => {
    test("Should return immediately for unsupported language", async () => {
      let getParserCalled = false;
      (EdiUtils as any).getEdiParser = () => {
        getParserCalled = true;
        return {
          parser: undefined,
          ediType: EdiType.UNKNOWN,
        };
      };

      let setCalled = false;
      const diagnosticsCollection = {
        set: () => {
          setCalled = true;
        },
      } as unknown as vscode.DiagnosticCollection;

      const document = EdiMockFactory.createMockDocument("plain text", "plaintext");
      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      assert.strictEqual(getParserCalled, false);
      assert.strictEqual(setCalled, false);
    });

    test("Should return when parser is undefined", async () => {
      (EdiUtils as any).getEdiParser = () => ({
        parser: undefined,
        ediType: EdiType.X12,
      });

      let setCalled = false;
      const diagnosticsCollection = {
        set: () => {
          setCalled = true;
        },
      } as unknown as vscode.DiagnosticCollection;

      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      assert.strictEqual(setCalled, false);
    });

    test("Should return when ediType is UNKNOWN", async () => {
      (EdiUtils as any).getEdiParser = () => ({
        parser: {
          parse: async () => ({
            standardOptions: {},
            getErrors: () => [],
          }),
        },
        ediType: EdiType.UNKNOWN,
      });

      let setCalled = false;
      const diagnosticsCollection = {
        set: () => {
          setCalled = true;
        },
      } as unknown as vscode.DiagnosticCollection;

      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      assert.strictEqual(setCalled, false);
    });

    test("Should parse document, map diagnostics and set collection", async () => {
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      const diagnosticErrors: DiagnosticError[] = [
        {
          error: "first error",
          code: "E1",
          severity: DiagnosticErrorSeverity.ERROR,
        },
        {
          error: "second warning",
          code: "W1",
          severity: DiagnosticErrorSeverity.WARNING,
        },
      ];

      let capturedOptions: EdiErrorOptions | undefined;
      (EdiUtils as any).getEdiParser = () => ({
        parser: {
          parse: async () => ({
            standardOptions: {},
            getErrors: (options?: EdiErrorOptions) => {
              capturedOptions = options;
              return diagnosticErrors;
            },
          }),
        },
        ediType: EdiType.X12,
      });

      let setUri: vscode.Uri | undefined;
      let setDiagnostics: readonly vscode.Diagnostic[] | undefined;
      const diagnosticsCollection = {
        set: (uri: vscode.Uri, diagnostics: readonly vscode.Diagnostic[]) => {
          setUri = uri;
          setDiagnostics = diagnostics;
        },
      } as unknown as vscode.DiagnosticCollection;

      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      assert.strictEqual(setUri?.toString(), document.uri.toString());
      assert.ok(setDiagnostics);
      assert.strictEqual(setDiagnostics!.length, 2);
      assert.strictEqual(setDiagnostics![0].severity, vscode.DiagnosticSeverity.Error);
      assert.strictEqual(setDiagnostics![1].severity, vscode.DiagnosticSeverity.Warning);
      assert.strictEqual(setDiagnostics![0].message, "first error");
      assert.strictEqual(setDiagnostics![1].message, "second warning");

      assert.deepStrictEqual(capturedOptions, { ignoreRequired: false });
    });

    test("Should pass ignoreRequired=true for VDA diagnostics options", async () => {
      const document = EdiMockFactory.createMockDocument("51102 ", "vda");

      let capturedOptions: EdiErrorOptions | undefined;
      (EdiUtils as any).getEdiParser = () => ({
        parser: {
          parse: async () => ({
            standardOptions: {},
            getErrors: (options?: EdiErrorOptions) => {
              capturedOptions = options;
              return [];
            },
          }),
        },
        ediType: EdiType.VDA,
      });

      const diagnosticsCollection = {
        set: () => {},
      } as unknown as vscode.DiagnosticCollection;

      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      assert.deepStrictEqual(capturedOptions, { ignoreRequired: true });
    });

    test("Should resolve EDIFACT control-segment qualifier diagnostics to the service scope", async () => {
      vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({});
      const document = EdiMockFactory.createMockDocument(
        "UNB+UNOA:2+JLR:ZZ+TEST:ZZ+030325:0725+242++DELFOR'\nUNH+1+DELFOR:D:97A:UN'\nBGM+241+20020102084517+5'\nDTM+51:230101:101'\nUNT+4+1'\nUNZ+1+242'",
        constants.ediDocument.edifact.name,
      );

      let capturedDiagnostics: readonly vscode.Diagnostic[] = [];
      const diagnosticsCollection = {
        set: (_uri: vscode.Uri, diagnostics: readonly vscode.Diagnostic[]) => {
          capturedDiagnostics = diagnostics;
        },
      } as unknown as vscode.DiagnosticCollection;

      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      const qualifierDiagnostics = capturedDiagnostics
        .filter(diagnostic => diagnostic.code === DiagnosticErrors.QUALIFIER_INVALID_CODE)
        .map(diagnostic => diagnostic as any);

      assert.strictEqual(qualifierDiagnostics.length, 2);
      qualifierDiagnostics.forEach(diagnostic => {
        assert.strictEqual(diagnostic.others.release, "_service");
        assert.strictEqual(diagnostic.others.qualifier, "Identification code qualifier");
        assert.strictEqual(diagnostic.others.code, "ZZ");
      });
    });

    test("Should honor custom EDIFACT qualifier overrides for control segments", async () => {
      vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
        [constants.configuration.customSchemas]: {
          edifact: {
            _service: {
              qualifiers: {
                "Identification code qualifier": {
                  ZZ: "<Custom code>",
                },
              },
            },
          },
        },
      });
      const document = EdiMockFactory.createMockDocument(
        "UNB+UNOA:2+JLR:ZZ+TEST:ZZ+030325:0725+242++DELFOR'\nUNH+1+DELFOR:D:97A:UN'\nBGM+241+20020102084517+5'\nDTM+51:230101:101'\nUNT+4+1'\nUNZ+1+242'",
        constants.ediDocument.edifact.name,
      );

      let capturedDiagnostics: readonly vscode.Diagnostic[] = [];
      const diagnosticsCollection = {
        set: (_uri: vscode.Uri, diagnostics: readonly vscode.Diagnostic[]) => {
          capturedDiagnostics = diagnostics;
        },
      } as unknown as vscode.DiagnosticCollection;

      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      const qualifierDiagnostics = capturedDiagnostics.filter(diagnostic => diagnostic.code === DiagnosticErrors.QUALIFIER_INVALID_CODE);
      assert.deepStrictEqual(qualifierDiagnostics, []);
    });

    test("Should keep supporting legacy EDIFACT message-release qualifier overrides for control segments", async () => {
      vscode.workspace.getConfiguration = () => EdiMockFactory.createMockConfiguration({
        [constants.configuration.customSchemas]: {
          edifact: {
            D97A: {
              qualifiers: {
                "Identification code qualifier": {
                  ZZ: "<Custom code>",
                },
              },
            },
          },
        },
      });
      const document = EdiMockFactory.createMockDocument(
        "UNB+UNOA:2+JLR:ZZ+TEST:ZZ+030325:0725+242++DELFOR'\nUNH+1+DELFOR:D:97A:UN'\nBGM+241+20020102084517+5'\nDTM+51:230101:101'\nUNT+4+1'\nUNZ+1+242'",
        constants.ediDocument.edifact.name,
      );

      let capturedDiagnostics: readonly vscode.Diagnostic[] = [];
      const diagnosticsCollection = {
        set: (_uri: vscode.Uri, diagnostics: readonly vscode.Diagnostic[]) => {
          capturedDiagnostics = diagnostics;
        },
      } as unknown as vscode.DiagnosticCollection;

      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      const qualifierDiagnostics = capturedDiagnostics.filter(diagnostic => diagnostic.code === DiagnosticErrors.QUALIFIER_INVALID_CODE);
      assert.deepStrictEqual(qualifierDiagnostics, []);
    });

    test("Should not set diagnostics when document version changes during async parse", async () => {
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      let getErrorsCalled = false;
      (EdiUtils as any).getEdiParser = () => ({
        parser: { parse: async () => undefined },
        ediType: EdiType.X12,
      });
      EdiUtils.getParsedEdiDocument = async () => {
        (document as any).version = document.version + 1;
        return {
          getErrors: () => {
            getErrorsCalled = true;
            return [{ error: "stale error", code: "STALE", severity: DiagnosticErrorSeverity.ERROR }];
          },
        } as any;
      };

      let setCalled = false;
      const diagnosticsCollection = {
        set: () => {
          setCalled = true;
        },
      } as unknown as vscode.DiagnosticCollection;

      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      assert.strictEqual(setCalled, false);
      assert.strictEqual(getErrorsCalled, false);
    });

    test("Should not set diagnostics when document is closed during async parse", async () => {
      const document = EdiMockFactory.createMockDocument("ISA*00*~", "x12");
      (EdiUtils as any).getEdiParser = () => ({
        parser: { parse: async () => undefined },
        ediType: EdiType.X12,
      });
      EdiUtils.getParsedEdiDocument = async () => {
        (document as any).isClosed = true;
        return {
          getErrors: () => [{ error: "closed error", code: "CLOSED", severity: DiagnosticErrorSeverity.ERROR }],
        } as any;
      };

      let setCalled = false;
      const diagnosticsCollection = {
        set: () => {
          setCalled = true;
        },
      } as unknown as vscode.DiagnosticCollection;

      await diagnosticsMgr.refreshDiagnostics(document, diagnosticsCollection);

      assert.strictEqual(setCalled, false);
    });
  });

  suite("registerDiagnostics", () => {
    const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

    const withUri = (document: vscode.TextDocument, path: string): vscode.TextDocument => {
      (document as any).uri = vscode.Uri.file(path);
      return document;
    };

    const createTextChangeEvent = (document: vscode.TextDocument, hasChanges = true): vscode.TextDocumentChangeEvent =>
      ({ document, contentChanges: hasChanges ? [{}] : [] }) as unknown as vscode.TextDocumentChangeEvent;

    const createConfigChangeEvent = (affected: boolean, requestedSections: string[] = []): vscode.ConfigurationChangeEvent =>
      ({
        affectsConfiguration: (section?: string) => {
          if (section) {
            requestedSections.push(section);
          }
          return affected;
        },
      }) as unknown as vscode.ConfigurationChangeEvent;

    const createFakeEdiDocument = (message: string, onGetErrors?: () => void) => ({
      getErrors: () => {
        onGetErrors?.();
        return [{ error: message, code: "TEST_ERROR", severity: DiagnosticErrorSeverity.ERROR }];
      },
    });

    const setupDeferredParsing = () => {
      const pendingParses: Array<(document: any) => void> = [];
      (EdiUtils as any).getEdiParser = () => ({
        parser: { parse: async () => undefined },
        ediType: EdiType.X12,
      });
      (EdiUtils as any).getParsedEdiDocument = () =>
        new Promise<any>(resolve => {
          pendingParses.push(resolve);
        });
      return pendingParses;
    };

    function setupRegisterDiagnostics(options: { activeDocument?: vscode.TextDocument; visibleDocuments?: vscode.TextDocument[]; debounceMs?: number; stubRefresh?: boolean } = {}) {
      const mgr = new EdiDiagnosticsMgr(options.debounceMs ?? 25);
      const refreshedDocuments: string[] = [];
      const deletedUris: string[] = [];
      const state: { clearCacheCount: number; collectionName: string | undefined; setUris: string[] } = { clearCacheCount: 0, collectionName: undefined, setUris: [] };
      let activeEditorListener: ((editor: vscode.TextEditor | undefined) => unknown) | undefined;
      let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => unknown) | undefined;
      let closeDocumentListener: ((document: vscode.TextDocument) => unknown) | undefined;
      let configListener: ((event: vscode.ConfigurationChangeEvent) => unknown) | undefined;

      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: options.activeDocument ? { document: options.activeDocument } : undefined,
        configurable: true,
      });
      Object.defineProperty(vscode.window, "visibleTextEditors", {
        value: (options.visibleDocuments ?? []).map(document => ({ document })),
        configurable: true,
      });
      vscode.languages.createDiagnosticCollection = (name?: string) => {
        state.collectionName = name;
        return {
          delete: (uri: vscode.Uri) => {
            deletedUris.push(uri.toString());
          },
          set: (uri: vscode.Uri) => {
            state.setUris.push(uri.toString());
          },
          dispose: () => {},
        } as unknown as vscode.DiagnosticCollection;
      };
      (vscode.window as any).onDidChangeActiveTextEditor = (listener: (editor: vscode.TextEditor | undefined) => unknown) => {
        activeEditorListener = listener;
        return new vscode.Disposable(() => {});
      };
      (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => unknown) => {
        textDocumentListener = listener;
        return new vscode.Disposable(() => {});
      };
      (vscode.workspace as any).onDidCloseTextDocument = (listener: (document: vscode.TextDocument) => unknown) => {
        closeDocumentListener = listener;
        return new vscode.Disposable(() => {});
      };
      (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => unknown) => {
        configListener = listener;
        return new vscode.Disposable(() => {});
      };
      if (options.stubRefresh ?? true) {
        mgr.refreshDiagnostics = async (document: vscode.TextDocument) => {
          refreshedDocuments.push(document.uri.toString());
        };
      }
      EdiUtils.clearCache = () => {
        state.clearCacheCount++;
      };

      const disposables = mgr.registerDiagnostics();
      return { mgr, disposables, refreshedDocuments, deletedUris, state, activeEditorListener, textDocumentListener, closeDocumentListener, configListener };
    }

    test("Should create diagnostic collection, refresh active editor and wire listeners", async () => {
      const activeDocument = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "active.x12");
      const changedDocument = withUri(EdiMockFactory.createMockDocument("GS*PO*1~", "x12"), "changed.x12");
      const closedDocument = withUri(EdiMockFactory.createMockDocument("ST*850*1~", "x12"), "closed.x12");
      const diagnosticCollection = {
        delete: (uri: vscode.Uri) => {
          deletedUris.push(uri.toString());
        },
        dispose: () => {},
      } as unknown as vscode.DiagnosticCollection;
      const deletedUris: string[] = [];
      const refreshedDocuments: string[] = [];
      let activeEditorListener: ((editor: vscode.TextEditor | undefined) => unknown) | undefined;
      let textDocumentListener: ((event: vscode.TextDocumentChangeEvent) => unknown) | undefined;
      let closeDocumentListener: ((document: vscode.TextDocument) => unknown) | undefined;
      let configListener: ((event: vscode.ConfigurationChangeEvent) => unknown) | undefined;
      let collectionName: string | undefined;
      let clearCacheCount = 0;

      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: { document: activeDocument },
        configurable: true,
      });
      Object.defineProperty(vscode.window, "visibleTextEditors", {
        value: [],
        configurable: true,
      });
      vscode.languages.createDiagnosticCollection = (name?: string) => {
        collectionName = name;
        return diagnosticCollection;
      };
      (vscode.window as any).onDidChangeActiveTextEditor = (listener: (editor: vscode.TextEditor | undefined) => unknown) => {
        activeEditorListener = listener;
        return new vscode.Disposable(() => {});
      };
      (vscode.workspace as any).onDidChangeTextDocument = (listener: (event: vscode.TextDocumentChangeEvent) => unknown) => {
        textDocumentListener = listener;
        return new vscode.Disposable(() => {});
      };
      (vscode.workspace as any).onDidCloseTextDocument = (listener: (document: vscode.TextDocument) => unknown) => {
        closeDocumentListener = listener;
        return new vscode.Disposable(() => {});
      };
      (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => unknown) => {
        configListener = listener;
        return new vscode.Disposable(() => {});
      };
      diagnosticsMgr.refreshDiagnostics = async (document: vscode.TextDocument) => {
        refreshedDocuments.push(document.uri.toString());
      };
      EdiUtils.clearCache = () => {
        clearCacheCount++;
      };

      const disposables = diagnosticsMgr.registerDiagnostics();

      assert.strictEqual(collectionName, constants.diagnostic.diagnosticCollectionId);
      assert.strictEqual(disposables.length, 6);
      assert.deepStrictEqual(refreshedDocuments, [activeDocument.uri.toString()]);
      assert.ok(activeEditorListener);
      assert.ok(textDocumentListener);
      assert.ok(closeDocumentListener);
      assert.ok(configListener);

      await activeEditorListener!({ document: changedDocument } as vscode.TextEditor);
      await activeEditorListener!(undefined);
      await textDocumentListener!(createTextChangeEvent(changedDocument));
      closeDocumentListener!({
        ...closedDocument,
        isClosed: false,
      } as vscode.TextDocument);
      closeDocumentListener!({
        ...closedDocument,
        isClosed: true,
      } as vscode.TextDocument);
      const requestedSections: string[] = [];
      await configListener!(createConfigChangeEvent(true, requestedSections));

      assert.deepStrictEqual(requestedSections, [constants.configuration.ediSupport]);
      assert.deepStrictEqual(refreshedDocuments, [
        activeDocument.uri.toString(),
        changedDocument.uri.toString(),
        activeDocument.uri.toString(),
      ]);

      await delay(200);

      assert.deepStrictEqual(refreshedDocuments, [
        activeDocument.uri.toString(),
        changedDocument.uri.toString(),
        activeDocument.uri.toString(),
        changedDocument.uri.toString(),
      ]);
      assert.deepStrictEqual(deletedUris, [closedDocument.uri.toString()]);
      assert.strictEqual(clearCacheCount, 1);
      disposables.forEach(disposable => disposable.dispose());
    });

    test("Should skip initial and configuration refresh when there is no active editor", async () => {
      let configListener: ((event: vscode.ConfigurationChangeEvent) => unknown) | undefined;
      Object.defineProperty(vscode.window, "activeTextEditor", {
        value: undefined,
        configurable: true,
      });
      Object.defineProperty(vscode.window, "visibleTextEditors", {
        value: [],
        configurable: true,
      });
      vscode.languages.createDiagnosticCollection = () => ({
        delete: () => {},
        dispose: () => {},
      }) as unknown as vscode.DiagnosticCollection;
      (vscode.window as any).onDidChangeActiveTextEditor = () => new vscode.Disposable(() => {});
      (vscode.workspace as any).onDidChangeTextDocument = () => new vscode.Disposable(() => {});
      (vscode.workspace as any).onDidCloseTextDocument = () => new vscode.Disposable(() => {});
      (vscode.workspace as any).onDidChangeConfiguration = (listener: (event: vscode.ConfigurationChangeEvent) => unknown) => {
        configListener = listener;
        return new vscode.Disposable(() => {});
      };

      let refreshCount = 0;
      let clearCacheCount = 0;
      diagnosticsMgr.refreshDiagnostics = async () => {
        refreshCount++;
      };
      EdiUtils.clearCache = () => {
        clearCacheCount++;
      };

      const disposables = diagnosticsMgr.registerDiagnostics();
      await configListener!(createConfigChangeEvent(true));

      assert.strictEqual(refreshCount, 0);
      assert.strictEqual(clearCacheCount, 1);
      disposables.forEach(disposable => disposable.dispose());
    });

    test("Should ignore text document changes with empty contentChanges or unsupported language", async () => {
      const harness = setupRegisterDiagnostics();
      const document = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "empty.x12");
      const unsupportedDocument = withUri(EdiMockFactory.createMockDocument("plain text", "plaintext"), "plain.txt");

      harness.textDocumentListener!(createTextChangeEvent(document, false));
      harness.textDocumentListener!(createTextChangeEvent(unsupportedDocument, true));

      await delay(100);

      assert.deepStrictEqual(harness.refreshedDocuments, []);
      harness.disposables.forEach(disposable => disposable.dispose());
    });

    test("Should debounce edits per document URI and keep documents independent", async () => {
      const harness = setupRegisterDiagnostics({ debounceMs: 25 });
      const documentA = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "a.x12");
      const documentB = withUri(EdiMockFactory.createMockDocument("GS*PO*1~", "x12"), "b.x12");

      harness.textDocumentListener!(createTextChangeEvent(documentA));
      harness.textDocumentListener!(createTextChangeEvent(documentA));
      harness.textDocumentListener!(createTextChangeEvent(documentA));
      harness.textDocumentListener!(createTextChangeEvent(documentB));

      assert.deepStrictEqual(harness.refreshedDocuments, []);

      await delay(100);

      assert.strictEqual(harness.refreshedDocuments.filter(uri => uri === documentA.uri.toString()).length, 1);
      assert.strictEqual(harness.refreshedDocuments.filter(uri => uri === documentB.uri.toString()).length, 1);
      harness.disposables.forEach(disposable => disposable.dispose());
    });

    test("Should cancel pending debounce timer when document closes", async () => {
      const harness = setupRegisterDiagnostics({ debounceMs: 25 });
      const document = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "close.x12");

      harness.textDocumentListener!(createTextChangeEvent(document));
      harness.closeDocumentListener!({ ...document, isClosed: true } as vscode.TextDocument);

      await delay(100);

      assert.deepStrictEqual(harness.refreshedDocuments, []);
      assert.deepStrictEqual(harness.deletedUris, [document.uri.toString()]);
      harness.disposables.forEach(disposable => disposable.dispose());
    });

    test("Should cancel pending debounce timers on disposal", async () => {
      const harness = setupRegisterDiagnostics({ debounceMs: 25 });
      const document = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "dispose.x12");

      harness.textDocumentListener!(createTextChangeEvent(document));
      harness.disposables.forEach(disposable => disposable.dispose());

      await delay(100);

      assert.deepStrictEqual(harness.refreshedDocuments, []);
    });

    test("Should cancel pending debounce timer when active editor triggers immediate refresh before debounce elapses", async () => {
      const document = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "immediate-cancel.x12");
      (EdiUtils as any).getEdiParser = () => ({
        parser: { parse: async () => undefined },
        ediType: EdiType.X12,
      });
      let getParsedCount = 0;
      (EdiUtils as any).getParsedEdiDocument = async () => {
        getParsedCount++;
        return createFakeEdiDocument("immediate error");
      };
      const harness = setupRegisterDiagnostics({ debounceMs: 50, stubRefresh: false });

      harness.textDocumentListener!(createTextChangeEvent(document));
      harness.activeEditorListener!({ document } as vscode.TextEditor);

      await delay(20);
      assert.strictEqual(getParsedCount, 1);

      await delay(120);
      assert.strictEqual(getParsedCount, 1);
      harness.disposables.forEach(disposable => disposable.dispose());
    });

    test("Should ignore unrelated configuration changes and refresh visible editors when ediSupport changes", async () => {
      const documentA = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "config-a.x12");
      const documentB = withUri(EdiMockFactory.createMockDocument("GS*PO*1~", "x12"), "config-b.x12");
      const harness = setupRegisterDiagnostics({
        activeDocument: documentA,
        visibleDocuments: [documentA, documentB],
      });
      harness.refreshedDocuments.length = 0;

      const ignoredSections: string[] = [];
      harness.configListener!(createConfigChangeEvent(false, ignoredSections));

      assert.deepStrictEqual(ignoredSections, [constants.configuration.ediSupport]);
      assert.strictEqual(harness.state.clearCacheCount, 0);
      assert.deepStrictEqual(harness.refreshedDocuments, []);

      const affectedSections: string[] = [];
      harness.configListener!(createConfigChangeEvent(true, affectedSections));

      assert.deepStrictEqual(affectedSections, [constants.configuration.ediSupport]);
      assert.strictEqual(harness.state.clearCacheCount, 1);
      assert.deepStrictEqual(harness.refreshedDocuments, [documentA.uri.toString(), documentB.uri.toString()]);
      harness.disposables.forEach(disposable => disposable.dispose());
    });

    test("Should not set diagnostics when disposed while parsing is in-flight", async () => {
      const pendingParses = setupDeferredParsing();
      const harness = setupRegisterDiagnostics({ debounceMs: 25, stubRefresh: false });
      const document = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "inflight-dispose.x12");

      harness.textDocumentListener!(createTextChangeEvent(document));
      await delay(60);
      assert.strictEqual(pendingParses.length, 1);

      harness.disposables.forEach(disposable => disposable.dispose());

      let getErrorsCalled = false;
      pendingParses[0](createFakeEdiDocument("in-flight error", () => {
        getErrorsCalled = true;
      }));
      await delay(20);

      assert.deepStrictEqual(harness.state.setUris, []);
      assert.strictEqual(getErrorsCalled, false);
    });

    test("Should not let a parse started before a configuration change overwrite newer diagnostics", async () => {
      const document = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "config-race.x12");
      const pendingParses = setupDeferredParsing();
      const harness = setupRegisterDiagnostics({
        activeDocument: document,
        visibleDocuments: [document],
        stubRefresh: false,
      });
      assert.strictEqual(pendingParses.length, 1);

      harness.configListener!(createConfigChangeEvent(true));
      assert.strictEqual(harness.state.clearCacheCount, 1);
      assert.strictEqual(pendingParses.length, 2);

      let staleGetErrorsCalled = false;
      pendingParses[0](createFakeEdiDocument("stale error", () => {
        staleGetErrorsCalled = true;
      }));
      await delay(20);

      assert.deepStrictEqual(harness.state.setUris, []);
      assert.strictEqual(staleGetErrorsCalled, false);

      let freshGetErrorsCalled = false;
      pendingParses[1](createFakeEdiDocument("fresh error", () => {
        freshGetErrorsCalled = true;
      }));
      await delay(20);

      assert.deepStrictEqual(harness.state.setUris, [document.uri.toString()]);
      assert.strictEqual(freshGetErrorsCalled, true);
      harness.disposables.forEach(disposable => disposable.dispose());
    });

    test("Should refresh the same document only once when split editors show it on configuration change", async () => {
      const document = withUri(EdiMockFactory.createMockDocument("ISA*00*~", "x12"), "split.x12");
      const harness = setupRegisterDiagnostics({
        visibleDocuments: [document, document],
      });

      harness.configListener!(createConfigChangeEvent(true));

      assert.strictEqual(harness.state.clearCacheCount, 1);
      assert.deepStrictEqual(harness.refreshedDocuments, [document.uri.toString()]);
      harness.disposables.forEach(disposable => disposable.dispose());
    });
  });
});
