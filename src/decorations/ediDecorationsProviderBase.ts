import * as vscode from "vscode";
import { IDecorationable } from "../interfaces/decorationable";

export abstract class EdiDecorationsProviderBase implements IDecorationable {
  abstract decorationType: vscode.TextEditorDecorationType;
  private isDisposed = false;

  dispose(): void {
    if (this.isDisposed) {
      return;
    }

    this.isDisposed = true;
    this.clearDecorations();
    this.decorationType?.dispose();
  }

  protected clearDecorations(editor?: vscode.TextEditor): void {
    (editor ?? vscode.window.activeTextEditor)?.setDecorations(this.decorationType, []);
  }

  protected setDecorations(decorations: vscode.DecorationOptions[], editor?: vscode.TextEditor): void {
    (editor ?? vscode.window.activeTextEditor)?.setDecorations(this.decorationType, decorations);
  }

  abstract registerDecorations(): vscode.Disposable[];
}
