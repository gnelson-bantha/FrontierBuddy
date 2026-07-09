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
 * @param onBuildFailed Callback invoked when a task exits non-zero (build failed).
 * @returns A disposable that tears down all event subscriptions.
 */
export function createActivityMonitor(
  onStatus: (text: string) => void,
  onBuildFailed?: () => void
): vscode.Disposable {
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
      vscode.tasks.onDidStartTask((e) => schedule(statusForTask(e.execution.task))),
      vscode.tasks.onDidEndTaskProcess((e) => {
        if (typeof e.exitCode !== 'number') {
          return;
        }
        schedule(statusForTaskEnd(e.execution.task, e.exitCode));
        if (e.exitCode !== 0 && onBuildFailed) {
          onBuildFailed();
        }
      })
    );

    // Disk-level watcher: catches file changes that never surface as
    // text-document events — most importantly agent edits to files that aren't
    // open in a visible editor. Noise (build output, deps, VCS) is filtered out.
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    eventSubs.push(
      watcher,
      watcher.onDidChange((uri) => {
        if (!isNoisyPath(uri)) {
          schedule('Writing code...');
        }
      }),
      watcher.onDidCreate((uri) => {
        if (!isNoisyPath(uri)) {
          schedule('Creating files...');
        }
      }),
      watcher.onDidDelete((uri) => {
        if (!isNoisyPath(uri)) {
          schedule('Removing files...');
        }
      })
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

/**
 * Maps a finished task + exit code to a pass/fail status. Non-zero = failed.
 * @param task The task that finished.
 * @param exitCode The task process exit code (0 = success).
 * @returns A short status string.
 */
function statusForTaskEnd(task: vscode.Task, exitCode: number): string {
  const name = `${task.name}`.toLowerCase();
  const kind =
    name.includes('test')
      ? 'Tests'
      : name.includes('build') || name.includes('compile')
        ? 'Build'
        : 'Task';
  return exitCode === 0 ? `${kind} passed!` : `${kind} failed!`;
}

/**
 * Reports whether a changed path is background noise that should not produce a
 * status (build output, dependencies, version control, logs). Keeps the
 * disk-level watcher focused on meaningful source edits.
 * @param uri The changed file's URI.
 * @returns True if the path should be ignored.
 */
function isNoisyPath(uri: vscode.Uri): boolean {
  if (uri.scheme !== 'file') {
    return true;
  }
  const p = uri.path;
  return (
    /\/(node_modules|\.git|out|dist|build|coverage|\.vscode-test)\//.test(p) ||
    p.endsWith('.log')
  );
}
