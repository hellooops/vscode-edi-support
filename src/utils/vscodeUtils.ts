export default class VscodeUtils {
  // Deprecated: providers now refresh via onDidChangeConfiguration /
  // onDidChangeInlayHints / onDidChangeCodeLenses, so no document
  // mutation is needed (or allowed) to force a refresh. Kept as a
  // non-mutating no-op for backward compatibility; never edit the document.
  static async refreshEditor(): Promise<void> {
    return;
  }
}
