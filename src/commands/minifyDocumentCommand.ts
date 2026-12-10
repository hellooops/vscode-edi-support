import { ICommandable } from "../interfaces/commandable";
import * as vscode from "vscode";
import { EdiUtils } from "../utils/ediUtils";
import * as constants from "../constants";

export class MinifyDocumentCommand implements ICommandable {
  name: string = constants.commands.minifyDocumentCommand.name;

  public async command(...args: any[]) {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }

    const document = editor.document;
    const initialVersion = document.version;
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

    const segmentSeparator = ediDocument.separators?.segmentSeparator;
    let text = "";
    let previousSegmentEndsWithLineComment = false;
    for (const segment of ediDocument.getSegments(true)) {
      const segmentText = segment.toString();
      if (!segmentText) {
        continue;
      }

      if (text && previousSegmentEndsWithLineComment && !text.endsWith("\n")) {
        text += "\n";
      }
      text += segmentText;
      previousSegmentEndsWithLineComment = segmentEndsWithLineComment(segment, segmentText, segmentSeparator);
    }

    const commentsAfterDocument = ediDocument.commentsAfterDocument?.join("\n") ?? "";
    if (commentsAfterDocument) {
      if (text && previousSegmentEndsWithLineComment && !text.endsWith("\n")) {
        text += "\n";
      }
      text += commentsAfterDocument;
    }

    await editor.edit((builder) => {
      builder.replace(
        new vscode.Range(
          document.positionAt(0),
          document.positionAt(documentContent.length)
        ),
        text
      );
    });
  }
}

function segmentEndsWithLineComment(segment: unknown, segmentText: string, segmentSeparator: string | undefined): boolean {
  const trailingComments = (segment as { trailingComments?: unknown[] } | null)?.trailingComments;
  if (Array.isArray(trailingComments) && trailingComments.length > 0) {
    return true;
  }

  return textEndsWithLineComment(segmentText, segmentSeparator);
}

function textEndsWithLineComment(text: string, segmentSeparator: string | undefined): boolean {
  if (!text || text.endsWith("\n") || text.endsWith("\r")) {
    return false;
  }

  const lastLine = text.split(/\r\n|\n|\r/).pop() ?? "";
  const commentSymbol = constants.ediDocument.lineCommentSymbol;
  if (!lastLine.includes(commentSymbol)) {
    return false;
  }

  if (segmentSeparator && segmentSeparator !== "\n" && segmentSeparator !== "\r\n" && segmentSeparator !== "\r") {
    let commentIndex = lastLine.indexOf(commentSymbol);
    while (commentIndex >= 0) {
      const prefix = lastLine.slice(0, commentIndex);
      if (prefix.trim() === "" || prefix.trimEnd().endsWith(segmentSeparator)) {
        return true;
      }
      commentIndex = lastLine.indexOf(commentSymbol, commentIndex + commentSymbol.length);
    }
    return false;
  }

  return true;
}
