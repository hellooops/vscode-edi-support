import * as vscode from "vscode";
import { IDecorationable } from "../interfaces/decorationable";

export abstract class EdiDecorationsProviderBase implements IDecorationable {
  abstract decorationType: vscode.TextEditorDecorationType;
  protected isDisposed = false;

  protected get disposed(): boolean {
    return this.isDisposed;
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }

    this.clearDecorations();
    this.isDisposed = true;
    this.decorationType?.dispose();
  }

  protected clearDecorations(editor?: vscode.TextEditor): void {
    if (this.isDisposed) {
      return;
    }
    (editor ?? vscode.window.activeTextEditor)?.setDecorations(this.decorationType, []);
  }

  protected setDecorations(decorations: vscode.DecorationOptions[], editor?: vscode.TextEditor): void {
    if (this.isDisposed) {
      return;
    }
    (editor ?? vscode.window.activeTextEditor)?.setDecorations(this.decorationType, decorations);
  }

  abstract registerDecorations(): vscode.Disposable[];
}
