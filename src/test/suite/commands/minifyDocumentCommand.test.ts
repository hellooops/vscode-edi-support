import * as assert from "assert";
import * as vscode from "vscode";

import { MinifyDocumentCommand } from "../../../commands/minifyDocumentCommand";
import { EdiUtils } from "../../../utils/ediUtils";

suite("MinifyDocumentCommand Test Suite", () => {
  let originalActiveTextEditor: typeof vscode.window.activeTextEditor;
  let originalGetEdiParser: typeof EdiUtils.getEdiParser;

  setup(() => {
    originalActiveTextEditor = vscode.window.activeTextEditor;
    originalGetEdiParser = EdiUtils.getEdiParser;
  });

  teardown(() => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: originalActiveTextEditor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = originalGetEdiParser;
  });

  test("Should do nothing when there is no active editor", async () => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: undefined,
      configurable: true,
    });

    const command = new MinifyDocumentCommand();
    await command.command();
  });

  test("Should do nothing when parser is unavailable or parse returns undefined", async () => {
    const editor = createEditableEditor("ISA~\nGS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });

    const command = new MinifyDocumentCommand();

    (EdiUtils as any).getEdiParser = () => ({ parser: undefined });
    await command.command();
    assert.strictEqual(editor.getContent(), "ISA~\nGS~");

    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => undefined,
      },
    });
    await command.command();
    assert.strictEqual(editor.getContent(), "ISA~\nGS~");
  });

  test("Should replace the document with minified segments and trailing comments", async () => {
    const editor = createEditableEditor("ISA~\nGS~\n// tail");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => ["ISA~", "GS~"],
          commentsAfterDocument: ["// tail"],
        }),
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~GS~// tail");
  });

  test("Should not comment out the following segment when a segment ends with a trailing // comment", async () => {
    const editor = createEditableEditor("ISA~// first\nGS~// second\nST~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => ["ISA~// first", "GS~// second", "ST~"],
          commentsAfterDocument: [],
        }),
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~// first\nGS~// second\nST~");
  });

  test("Should insert a newline after a segment with trailingComments before the next segment", async () => {
    const editor = createEditableEditor("ISA~// first\nGS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => [
            { trailingComments: [{ toString: () => "// first" }], toString: () => "ISA~// first" },
            { trailingComments: [], toString: () => "GS~" },
          ],
          commentsAfterDocument: [],
        }),
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~// first\nGS~");
  });

  test("Should separate commentsAfterDocument from a trailing // comment on the last segment", async () => {
    const editor = createEditableEditor("ISA~// first\n// tail");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => ["ISA~// first"],
          commentsAfterDocument: ["// tail"],
        }),
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~// first\n// tail");
  });

  test("Should not insert a newline after // inside segment data", async () => {
    const editor = createEditableEditor("N1*XX*http://example.com~\nGS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          separators: { segmentSeparator: "~" },
          getSegments: () => ["N1*XX*http://example.com~", "GS~"],
          commentsAfterDocument: [],
        }),
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "N1*XX*http://example.com~GS~");
  });

  test("Should not comment out a segment that has leading // comments", async () => {
    const editor = createEditableEditor("ISA~\n// lead\nGS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => ["ISA~", "// lead\nGS~"],
          commentsAfterDocument: [],
        }),
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~// lead\nGS~");
  });

  test("Should abort when the active editor switches while parsing is in flight", async () => {
    const editor = createEditableEditor("ISA~\nGS~");
    const otherEditor = createEditableEditor("OTHER~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => {
          Object.defineProperty(vscode.window, "activeTextEditor", {
            value: otherEditor.editor,
            configurable: true,
          });
          return {
            getSegments: () => ["ISA~", "GS~"],
            commentsAfterDocument: [],
          };
        },
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~\nGS~");
    assert.strictEqual(otherEditor.getContent(), "OTHER~");
  });

  test("Should abort when the document version changes while parsing is in flight", async () => {
    const editor = createEditableEditor("ISA~\nGS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => {
          (editor.document as any).version = 2;
          return {
            getSegments: () => ["ISA~", "GS~"],
            commentsAfterDocument: [],
          };
        },
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~\nGS~");
  });

  test("Should abort when the document is closed while parsing is in flight", async () => {
    const editor = createEditableEditor("ISA~\nGS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => {
          (editor.document as any).isClosed = true;
          return {
            getSegments: () => ["ISA~", "GS~"],
            commentsAfterDocument: [],
          };
        },
      },
    });

    const command = new MinifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~\nGS~");
  });

  test("Should await editor.edit before completing", async () => {
    const editor = createEditableEditor("ISA~\nGS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getSegments: () => ["ISA~", "GS~"],
          commentsAfterDocument: [],
        }),
      },
    });

    let resolveEdit!: () => void;
    const editGate = new Promise<void>((resolve) => { resolveEdit = resolve; });
    const originalEdit = editor.editor.edit.bind(editor.editor);
    (editor.editor as any).edit = async (callback: (builder: vscode.TextEditorEdit) => void) => {
      await editGate;
      return originalEdit(callback);
    };

    const command = new MinifyDocumentCommand();
    const commandPromise = command.command();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.strictEqual(editor.getContent(), "ISA~\nGS~");

    resolveEdit();
    await commandPromise;
    assert.strictEqual(editor.getContent(), "ISA~GS~");
  });
});

function createEditableEditor(content: string) {
  let currentContent = content;

  const document = {
    version: 1,
    isClosed: false,
    getText: () => currentContent,
    positionAt: (offset: number) => {
      const safeOffset = Math.max(0, Math.min(offset, currentContent.length));
      const lines = currentContent.slice(0, safeOffset).split("\n");
      return new vscode.Position(lines.length - 1, lines[lines.length - 1].length);
    },
  } as vscode.TextDocument;

  const offsetAt = (position: vscode.Position) => {
    const lines = currentContent.split("\n");
    let offset = 0;
    for (let i = 0; i < position.line; i++) {
      offset += (lines[i] ?? "").length + 1;
    }
    return offset + position.character;
  };

  const editor = {
    document,
    edit: async (callback: (editBuilder: vscode.TextEditorEdit) => void) => {
      const editBuilder = {
        replace: (range: vscode.Range, text: string) => {
          const start = offsetAt(range.start);
          const end = offsetAt(range.end);
          currentContent = `${currentContent.slice(0, start)}${text}${currentContent.slice(end)}`;
          return true;
        },
      } as unknown as vscode.TextEditorEdit;

      callback(editBuilder);
      return true;
    },
  } as unknown as vscode.TextEditor;

  return {
    editor,
    document,
    getContent: () => currentContent,
  };
}
