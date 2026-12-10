import * as assert from "assert";
import * as vscode from "vscode";

import * as constants from "../../../constants";
import { ToggleElementIndexAnnotationCommand } from "../../../commands/toggleElementIndexAnnotationCommand";
import { ToggleIndentSegmentsInLoopCommand } from "../../../commands/toggleIndentSegmentsInLoopCommand";
import { ToggleInlayHintsCommand } from "../../../commands/toggleInlayHintsCommand";
import { ToggleLoopAnnotationsCommand } from "../../../commands/toggleLoopAnnotationsCommand";
import { CodelensEdiProvider } from "../../../providers/codelensEdiProvider";
import { InlayHintsEdiX12Provider } from "../../../providers/inlayHintsEdiX12Provider";

suite("Toggle Editor Settings Commands Test Suite", () => {
  let originalActiveTextEditor: typeof vscode.window.activeTextEditor;
  let originalGetConfiguration: typeof vscode.workspace.getConfiguration;
  let originalOnDidChangeConfiguration: typeof vscode.workspace.onDidChangeConfiguration;
  let originalRegisterInlayHintsProvider: typeof vscode.languages.registerInlayHintsProvider;
  let originalRegisterCodeLensProvider: typeof vscode.languages.registerCodeLensProvider;

  setup(() => {
    originalActiveTextEditor = vscode.window.activeTextEditor;
    originalGetConfiguration = vscode.workspace.getConfiguration;
    originalOnDidChangeConfiguration = vscode.workspace.onDidChangeConfiguration;
    originalRegisterInlayHintsProvider = vscode.languages.registerInlayHintsProvider;
    originalRegisterCodeLensProvider = vscode.languages.registerCodeLensProvider;
  });

  teardown(() => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: originalActiveTextEditor,
      configurable: true,
    });
    vscode.workspace.getConfiguration = originalGetConfiguration;
    (vscode.workspace as any).onDidChangeConfiguration = originalOnDidChangeConfiguration;
    vscode.languages.registerInlayHintsProvider = originalRegisterInlayHintsProvider;
    vscode.languages.registerCodeLensProvider = originalRegisterCodeLensProvider;
  });

  test("Should do nothing when there is no active editor", async () => {
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: undefined,
      configurable: true,
    });

    let updateCalled = false;
    vscode.workspace.getConfiguration = () => ({
      get: () => false,
      has: () => true,
      inspect: () => undefined,
      update: async () => {
        updateCalled = true;
      },
    }) as unknown as vscode.WorkspaceConfiguration;

    const commands = [
      new ToggleInlayHintsCommand(),
      new ToggleLoopAnnotationsCommand(),
      new ToggleIndentSegmentsInLoopCommand(),
      new ToggleElementIndexAnnotationCommand(),
    ];

    for (const command of commands) {
      await command.command();
    }

    assert.strictEqual(updateCalled, false);
  });

  test("Should enable segment-name inlay hints when configuration is unset", async () => {
    await assertToggleBehavior({
      command: new ToggleInlayHintsCommand(),
      configurationKey: constants.configuration.inlayHints.segmentNames,
      initialValue: undefined,
      expectedValue: true,
    });
  });

  test("Should disable loop annotations when configuration is enabled", async () => {
    await assertToggleBehavior({
      command: new ToggleLoopAnnotationsCommand(),
      configurationKey: constants.configuration.enableLoopAnnotations,
      initialValue: true,
      expectedValue: false,
    });
  });

  test("Should enable segment indentation when configuration is unset", async () => {
    await assertToggleBehavior({
      command: new ToggleIndentSegmentsInLoopCommand(),
      configurationKey: constants.configuration.formatting.indentSegmentsInLoop,
      initialValue: undefined,
      expectedValue: true,
    });
  });

  test("Should disable VDA element index annotations when configuration is unset", async () => {
    await assertToggleBehavior({
      command: new ToggleElementIndexAnnotationCommand(),
      configurationKey: constants.configuration.enableElementIndexAnnotation,
      initialValue: undefined,
      expectedValue: false,
    });
  });

  test("Should refresh inlay hints and code lenses via configuration change without editing the document", async () => {
    let editCallCount = 0;
    Object.defineProperty(vscode.window, "activeTextEditor", {
      value: {
        document: { getText: () => "ISA*00*~" },
        edit: async () => {
          editCallCount += 1;
          return true;
        },
      } as unknown as vscode.TextEditor,
      configurable: true,
    });

    const configurationListeners: Array<(e: vscode.ConfigurationChangeEvent) => void> = [];
    (vscode.workspace as any).onDidChangeConfiguration = (listener: (e: vscode.ConfigurationChangeEvent) => void) => {
      configurationListeners.push(listener);
      return { dispose: () => {} };
    };
    vscode.languages.registerInlayHintsProvider = () => ({ dispose: () => {} });
    vscode.languages.registerCodeLensProvider = () => ({ dispose: () => {} });

    const updateCalls: { key: string; value: unknown }[] = [];
    vscode.workspace.getConfiguration = () => ({
      get: (key: string) => key === constants.configuration.inlayHints.segmentNames ? false : undefined,
      has: () => true,
      inspect: () => undefined,
      update: async (key: string, value: unknown) => {
        updateCalls.push({ key, value });
        // Simulate the VS Code host firing onDidChangeConfiguration after update().
        const event = {
          affectsConfiguration: (section: string) => section === constants.configuration.ediSupport,
        } as vscode.ConfigurationChangeEvent;
        for (const listener of configurationListeners) {
          listener(event);
        }
      },
    }) as unknown as vscode.WorkspaceConfiguration;

    const inlayHintsProvider = new InlayHintsEdiX12Provider();
    const codeLensProvider = new CodelensEdiProvider();
    const disposables = [
      ...inlayHintsProvider.registerFunctions(),
      ...codeLensProvider.registerFunctions(),
    ];
    try {
      let inlayHintsFireCount = 0;
      let codeLensFireCount = 0;
      const subscriptions = [
        inlayHintsProvider.onDidChangeInlayHints(() => { inlayHintsFireCount += 1; }),
        codeLensProvider.onDidChangeCodeLenses(() => { codeLensFireCount += 1; }),
      ];
      try {
        await new ToggleInlayHintsCommand().command();

        assert.deepStrictEqual(updateCalls, [{
          key: constants.configuration.inlayHints.segmentNames,
          value: true,
        }]);
        assert.strictEqual(inlayHintsFireCount, 1);
        assert.strictEqual(codeLensFireCount, 1);
        assert.strictEqual(editCallCount, 0);
      } finally {
        subscriptions.forEach(subscription => subscription.dispose());
      }
    } finally {
      disposables.forEach(disposable => disposable.dispose());
    }
  });
});

async function assertToggleBehavior({
  command,
  configurationKey,
  initialValue,
  expectedValue,
}: {
  command: { command: () => Promise<void> };
  configurationKey: string;
  initialValue: boolean | undefined;
  expectedValue: boolean;
}) {
  let editCallCount = 0;
  Object.defineProperty(vscode.window, "activeTextEditor", {
    value: {
      document: { getText: () => "ISA*00*~" },
      edit: async () => {
        editCallCount += 1;
        return true;
      },
    } as unknown as vscode.TextEditor,
    configurable: true,
  });

  const updateCalls: { key: string; value: unknown; target: vscode.ConfigurationTarget }[] = [];

  vscode.workspace.getConfiguration = () => ({
    get: (key: string) => key === configurationKey ? initialValue : undefined,
    has: (key: string) => key === configurationKey,
    inspect: () => undefined,
    update: async (key: string, value: unknown, target?: vscode.ConfigurationTarget) => {
      updateCalls.push({ key, value, target: target ?? vscode.ConfigurationTarget.Global });
    },
  }) as unknown as vscode.WorkspaceConfiguration;

  await command.command();

  assert.deepStrictEqual(updateCalls, [{
    key: configurationKey,
    value: expectedValue,
    target: vscode.ConfigurationTarget.Global,
  }]);
  assert.strictEqual(editCallCount, 0);
}
