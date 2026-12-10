import { ICommandable } from "../interfaces/commandable";
import * as vscode from "vscode";
import { EdiUtils } from "../utils/ediUtils";
import * as constants from "../constants";
import Utils from "../utils/utils";

export class PrettifyDocumentCommand implements ICommandable {
  name: string = constants.commands.prettifyDocumentCommand.name;

  public async command(...args: any[]) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }

    const document = editor.document;
    const initialVersion = document.version;
    const vscodeEditorOptions = editor.options;
    const documentContent = document.getText();

    const { parser, ediType } = EdiUtils.getEdiParser(document);
    if (!parser) return;

    const ediDocument = await EdiUtils.getParsedEdiDocument(document);
    if (!ediDocument) {
      return;
    }

    if (
      vscode.window.activeTextEditor !== editor ||
      editor.document !== document ||
      document.isClosed ||
      document.version !== initialVersion
    ) {
      return;
    }

    const formattedText = ediDocument.getFormatString();

    await editor.edit((builder) => {
      builder.replace(
        new vscode.Range(
          document.positionAt(0),
          document.positionAt(documentContent.length)
        ),
        formattedText
      );
    });
  }
}
