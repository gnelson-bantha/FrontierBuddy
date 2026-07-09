import * as vscode from 'vscode';
import { createActivityMonitor } from './activity';

/**
 * How long an explicit status (from the command / exported API) keeps priority
 * over heuristic auto-detected statuses, in milliseconds.
 */
const EXPLICIT_TTL_MS = 8000;

/**
 * The maximum length of a status message pushed to the wagon's speech bubble.
 * Keeps real / heuristic statuses short and readable (idle jokes are exempt and
 * live in the webview).
 */
const MAX_STATUS_LENGTH = 29;

/**
 * Provides the FrontierBuddy webview view that lives in the bottom panel and
 * renders the pixel-art wagon. Bridges status messages from the extension host
 * to the webview and queues them while the view is not yet ready.
 */
class TrailViewProvider implements vscode.WebviewViewProvider {
  /**
   * The view type id, matching the `views` contribution in package.json.
   */
  public static readonly viewType = 'frontierBuddy.trailView';

  /**
   * The resolved webview view, or undefined when the panel has not been opened.
   */
  private view?: vscode.WebviewView;

  /**
   * Whether the webview has signalled that its script is ready to receive messages.
   */
  private ready = false;

  /**
   * Status messages received before the webview was ready, flushed on 'ready'.
   */
  private readonly pending: string[] = [];

  /**
   * Creates the provider.
   * @param extensionUri The extension's root URI, used to locate media assets.
   */
  constructor(private readonly extensionUri: vscode.Uri) {}

  /**
   * Resolves the webview view: configures options, sets HTML, and wires the
   * message channel so the webview can announce readiness.
   * @param webviewView The view being resolved by VS Code.
   */
  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    this.ready = false;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')]
    };

    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((message) => {
      if (message?.type === 'ready') {
        this.ready = true;
        for (const text of this.pending) {
          webviewView.webview.postMessage({ type: 'status', text });
        }
        this.pending.length = 0;
      }
    });

    webviewView.onDidDispose(() => {
      this.view = undefined;
      this.ready = false;
    });
  }

  /**
   * Sends a status message to the webview, or queues it if the view is not ready.
   * @param text The status text to display in the wagon's speech bubble.
   */
  public postStatus(text: string): void {
    if (this.view && this.ready) {
      this.view.webview.postMessage({ type: 'status', text });
    } else {
      // Keep only the most recent handful of statuses while waiting.
      this.pending.push(text);
      if (this.pending.length > 8) {
        this.pending.shift();
      }
    }
  }

  /**
   * Signals the webview that a build failed, triggering the inferno effect.
   */
  public postBuildFailed(): void {
    if (this.view && this.ready) {
      this.view.webview.postMessage({ type: 'buildFailed' });
    }
  }

  /**
   * Builds the webview HTML with a strict Content Security Policy and a nonce
   * guarding the single bundled script.
   * @param webview The webview to build HTML for.
   * @returns The HTML document string.
   */
  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'main.js')
    );
    const nonce = getNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${webview.cspSource}; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    html, body { margin: 0; padding: 0; height: 100%; width: 100%; background: #000; overflow: hidden; }
    #trail { display: block; width: 100%; height: 100%; image-rendering: pixelated; }
  </style>
</head>
<body>
  <canvas id="trail"></canvas>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

/**
 * Generates a random nonce string for the webview Content Security Policy.
 * @returns A 32-character alphanumeric nonce.
 */
function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < 32; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * The public API surface returned from activate(), allowing other extensions to
 * push explicit status messages to the wagon.
 */
export interface FrontierBuddyApi {
  /**
   * Displays a short status message in the wagon's speech bubble.
   * @param text The message to display (trimmed to a short length).
   */
  setStatus(text: string): void;
}

/**
 * Activates the extension: registers the panel view, the status command, and
 * the heuristic activity monitor, and returns the public API.
 * @param context The extension context provided by VS Code.
 * @returns The FrontierBuddy public API.
 */
export function activate(context: vscode.ExtensionContext): FrontierBuddyApi {
  const provider = new TrailViewProvider(context.extensionUri);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(TrailViewProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true }
    })
  );

  // Tracks until when an explicit status keeps priority over heuristic ones.
  let explicitUntil = 0;

  /**
   * Routes a status to the webview, applying source priority and length limits.
   * @param text The raw status text.
   * @param source Whether the status is explicit (command/API) or heuristic.
   */
  const pushStatus = (text: string, source: 'explicit' | 'heuristic'): void => {
    const trimmed = String(text ?? '').trim();
    if (!trimmed) {
      return;
    }
    const now = Date.now();
    if (source === 'heuristic' && now < explicitUntil) {
      return;
    }
    if (source === 'explicit') {
      explicitUntil = now + EXPLICIT_TTL_MS;
    }
    provider.postStatus(trimmed.slice(0, MAX_STATUS_LENGTH));
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('frontierBuddy.focus', () => {
      void vscode.commands.executeCommand('frontierBuddy.trailView.focus');
    }),
    vscode.commands.registerCommand('frontierBuddy.setStatus', async (text?: string) => {
      let message = text;
      if (typeof message !== 'string') {
        message = await vscode.window.showInputBox({
          prompt: 'What should the wagon say?',
          placeHolder: 'Reading code...'
        });
      }
      if (typeof message === 'string' && message.trim()) {
        pushStatus(message, 'explicit');
      }
    })
  );

  context.subscriptions.push(
    createActivityMonitor(
      (text) => pushStatus(text, 'heuristic'),
      () => provider.postBuildFailed()
    )
  );

  return {
    setStatus: (text: string) => pushStatus(text, 'explicit')
  };
}

/**
 * Deactivates the extension. No manual cleanup is required beyond the disposables
 * already registered on the extension context.
 */
export function deactivate(): void {
  // Intentionally empty.
}
