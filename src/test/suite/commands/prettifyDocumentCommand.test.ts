import * as assert from "assert";
import * as vscode from "vscode";

import { PrettifyDocumentCommand } from "../../../commands/prettifyDocumentCommand";
import { EdiUtils } from "../../../utils/ediUtils";

suite("PrettifyDocumentCommand Test Suite", () => {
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

    const command = new PrettifyDocumentCommand();
    await command.command();
  });

  test("Should do nothing when parser is unavailable or parse returns undefined", async () => {
    const editor = createEditableEditor("ISA~GS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });

    const command = new PrettifyDocumentCommand();

    (EdiUtils as any).getEdiParser = () => ({ parser: undefined });
    await command.command();
    assert.strictEqual(editor.getContent(), "ISA~GS~");

    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => undefined,
      },
    });
    await command.command();
    assert.strictEqual(editor.getContent(), "ISA~GS~");
  });

  test("Should replace the document with formatted content", async () => {
    const editor = createEditableEditor("ISA~GS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getFormatString: () => "ISA~\nGS~\n",
        }),
      },
    });

    const command = new PrettifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~\nGS~\n");
  });

  test("Should abort when the active editor switches while parsing is in flight", async () => {
    const editor = createEditableEditor("ISA~GS~");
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
            getFormatString: () => "ISA~\nGS~\n",
          };
        },
      },
    });

    const command = new PrettifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~GS~");
    assert.strictEqual(otherEditor.getContent(), "OTHER~");
  });

  test("Should abort when the document version changes while parsing is in flight", async () => {
    const editor = createEditableEditor("ISA~GS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => {
          (editor.document as any).version = 2;
          return {
            getFormatString: () => "ISA~\nGS~\n",
          };
        },
      },
    });

    const command = new PrettifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~GS~");
  });

  test("Should abort when the document is closed while parsing is in flight", async () => {
    const editor = createEditableEditor("ISA~GS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => {
          (editor.document as any).isClosed = true;
          return {
            getFormatString: () => "ISA~\nGS~\n",
          };
        },
      },
    });

    const command = new PrettifyDocumentCommand();
    await command.command();

    assert.strictEqual(editor.getContent(), "ISA~GS~");
  });

  test("Should await editor.edit before completing", async () => {
    const editor = createEditableEditor("ISA~GS~");
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: editor.editor,
      configurable: true,
    });
    (EdiUtils as any).getEdiParser = () => ({
      parser: {
        parse: async () => ({
          getFormatString: () => "ISA~\nGS~\n",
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

    const command = new PrettifyDocumentCommand();
    const commandPromise = command.command();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.strictEqual(editor.getContent(), "ISA~GS~");

    resolveEdit();
    await commandPromise;
    assert.strictEqual(editor.getContent(), "ISA~\nGS~\n");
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
    options: {},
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
