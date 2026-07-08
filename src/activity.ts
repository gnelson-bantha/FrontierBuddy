import * as vscode from 'vscode';

/**
 * The minimum interval between emitted heuristic statuses, in milliseconds.
 * Bursts of events (e.g. rapid typing) are collapsed to at most one status per
 * throttle window, with a trailing emission for the final state.
 */
const THROTTLE_MS = 900;

/**
 * Watches editor and workspace activity and derives short, human-readable status
 * messages. Because VS Code exposes no API to observe the Copilot agent directly,
 * these statuses are a best-effort proxy inferred from observable events — they
 * cannot distinguish the agent's actions from the user's own.
 *
 * @param onStatus Callback invoked with each derived status string.
 * @returns A disposable that tears down all event subscriptions.
 */
export function createActivityMonitor(onStatus: (text: string) => void): vscode.Disposable {
  // Subscriptions for the activity events; rewired when the setting toggles.
  let eventSubs: vscode.Disposable[] = [];

  // Throttle bookkeeping.
  let lastEmit = 0;
  let pending: string | null = null;
  let trailingTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Emits a status immediately and records the emission time.
   * @param text The status text to emit.
   */
  const emit = (text: string): void => {
    lastEmit = Date.now();
    onStatus(text);
  };

  /**
   * Schedules a status through the throttle, emitting on the leading edge and,
   * if throttled, once more on the trailing edge with the latest value.
   * @param text The candidate status text.
   */
  const schedule = (text: string): void => {
    pending = text;
    const since = Date.now() - lastEmit;
    if (since >= THROTTLE_MS) {
      emit(text);
      pending = null;
      return;
    }
    if (!trailingTimer) {
      trailingTimer = setTimeout(() => {
        trailingTimer = undefined;
        if (pending !== null) {
          emit(pending);
          pending = null;
        }
      }, THROTTLE_MS - since);
    }
  };

  /**
   * Subscribes to editor and workspace events and maps each to a status.
   */
  const wire = (): void => {
    eventSubs.push(
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.uri.scheme === 'file' && e.contentChanges.length > 0) {
          schedule('Writing code...');
        }
      }),
      vscode.workspace.onDidCreateFiles(() => schedule('Creating files...')),
      vscode.workspace.onDidDeleteFiles(() => schedule('Removing files...')),
      vscode.workspace.onDidRenameFiles(() => schedule('Moving files...')),
      vscode.workspace.onDidSaveTextDocument((doc) => {
        if (doc.uri.scheme === 'file') {
          schedule('Saving work...');
        }
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor) {
          schedule('Reading code...');
        }
      }),
      vscode.window.onDidChangeTextEditorSelection(() => schedule('Reading code...')),
      vscode.window.onDidOpenTerminal(() => schedule('Running command...')),
      vscode.tasks.onDidStartTask((e) => schedule(statusForTask(e.execution.task)))
    );
  };

  /**
   * Disposes all activity event subscriptions and clears any trailing timer.
   */
  const unwire = (): void => {
    for (const sub of eventSubs) {
      sub.dispose();
    }
    eventSubs = [];
    if (trailingTimer) {
      clearTimeout(trailingTimer);
      trailingTimer = undefined;
    }
    pending = null;
  };

  /**
   * Reads the autoDetect setting and wires or unwires accordingly.
   */
  const applyConfig = (): void => {
    const enabled = vscode.workspace
      .getConfiguration('frontierBuddy')
      .get<boolean>('autoDetect', true);
    if (enabled && eventSubs.length === 0) {
      wire();
    } else if (!enabled && eventSubs.length > 0) {
      unwire();
    }
  };

  const configSub = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('frontierBuddy.autoDetect')) {
      applyConfig();
    }
  });

  applyConfig();

  return new vscode.Disposable(() => {
    configSub.dispose();
    unwire();
  });
}

/**
 * Maps a task to a short status message based on its name.
 * @param task The task that started.
 * @returns A short status string.
 */
function statusForTask(task: vscode.Task): string {
  const name = `${task.name}`.toLowerCase();
  if (name.includes('test')) {
    return 'Running tests...';
  }
  if (name.includes('build') || name.includes('compile')) {
    return 'Building project...';
  }
  return 'Running task...';
}
