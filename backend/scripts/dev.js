import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '..');
const srcDir = path.join(backendDir, 'src');
const serverEntry = path.join(srcDir, 'server.js');

const WATCHED_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.json']);
const DEBOUNCE_MS = 150;
const SHUTDOWN_TIMEOUT_MS = 3500;

let activeChild = null;
let childExitPromise = null;
let isStopping = false;
let isRestarting = false;
let pendingRestartReason = null;
let debounceTimer = null;
let portConflictDetected = false;
const watchers = [];

function isRelevantFilename(filename) {
  if (!filename) return true;
  const normalized = String(filename).replace(/\\/g, '/');
  const base = path.basename(normalized);
  if (
    (base.startsWith('.') && base !== '.env') ||
    base.endsWith('~') ||
    base.endsWith('.tmp') ||
    base.endsWith('.swp') ||
    base.endsWith('.swx')
  ) {
    return false;
  }
  if (base === '.env') return true;
  return WATCHED_EXTENSIONS.has(path.extname(base).toLowerCase());
}

function closeWatchers() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  while (watchers.length > 0) {
    const watcher = watchers.pop();
    try {
      watcher.close();
    } catch {
      // Ignore already-closed watchers
    }
  }
}

function spawnServer() {
  if (isStopping || activeChild) {
    return;
  }

  portConflictDetected = false;

  const child = spawn(process.execPath, [serverEntry], {
    cwd: backendDir,
    env: process.env,
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  });

  activeChild = child;

  child.on('message', (message) => {
    if (message && message.type === 'eaddrinuse') {
      portConflictDetected = true;
    }
  });

  childExitPromise = new Promise((resolve) => {
    child.once('exit', (code, signal) => {
      if (activeChild === child) {
        activeChild = null;
      }
      childExitPromise = null;
      resolve({ code, signal });

      if (isStopping || isRestarting) {
        return;
      }

      if (portConflictDetected) {
        isStopping = true;
        closeWatchers();
        process.exit(code ?? 1);
        return;
      }

      if (code !== 0) {
        console.warn(
          `[CaterFlow dev] Server exited (code ${code ?? 'null'}${signal ? `, signal ${signal}` : ''}). Waiting for a saved change in src/ to restart...`
        );
      }
    });
  });

  child.on('error', (error) => {
    console.error(`[CaterFlow dev] Failed to start server process: ${error.message}`);
  });
}

async function stopChildGracefully() {
  const child = activeChild;
  const exitPromise = childExitPromise;
  if (!child || !exitPromise) {
    return;
  }

  if (child.connected) {
    try {
      child.send({ type: 'shutdown' });
    } catch {
      // IPC channel may already be closing
    }
  }

  let timedOut = false;
  let forceTimer = null;

  await Promise.race([
    exitPromise,
    new Promise((resolve) => {
      forceTimer = setTimeout(() => {
        timedOut = true;
        resolve();
      }, SHUTDOWN_TIMEOUT_MS);
    }),
  ]);

  if (forceTimer) {
    clearTimeout(forceTimer);
  }

  if (timedOut && activeChild === child) {
    console.warn('[CaterFlow dev] Previous server took too long to close; terminating...');
    try {
      child.kill('SIGTERM');
    } catch {
      // Ignore already exited child
    }
    await Promise.race([
      exitPromise,
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]);
  }
}

async function performRestart(reason) {
  if (isStopping) {
    return;
  }
  if (isRestarting) {
    pendingRestartReason = reason;
    return;
  }

  isRestarting = true;
  let currentReason = reason;

  try {
    do {
      pendingRestartReason = null;
      console.log(
        `\n[CaterFlow dev] Change detected (${currentReason}). Stopping current instance before restart...`
      );
      await stopChildGracefully();
      if (isStopping) {
        return;
      }
      currentReason = pendingRestartReason;
    } while (currentReason);

    spawnServer();
  } finally {
    isRestarting = false;
  }
}

function scheduleRestart(reason) {
  if (isStopping) {
    return;
  }
  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void performRestart(reason);
  }, DEBOUNCE_MS);
}

function watchSources() {
  try {
    const srcWatcher = fs.watch(srcDir, { recursive: true }, (_eventType, filename) => {
      if (!isRelevantFilename(filename)) {
        return;
      }
      const label = filename ? `src/${String(filename).replace(/\\/g, '/')}` : 'src/';
      scheduleRestart(label);
    });
    watchers.push(srcWatcher);
  } catch (error) {
    console.warn(`[CaterFlow dev] Recursive watch fallback activated: ${error.message}`);
    const queue = [srcDir];
    while (queue.length > 0) {
      const dir = queue.pop();
      const w = fs.watch(dir, (_eventType, filename) => {
        if (!isRelevantFilename(filename)) return;
        const rel = path.relative(backendDir, filename ? path.join(dir, filename) : dir);
        scheduleRestart(rel.replace(/\\/g, '/'));
      });
      watchers.push(w);
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          queue.push(path.join(dir, entry.name));
        }
      }
    }
  }

  const rootWatcher = fs.watch(backendDir, (_eventType, filename) => {
    if (filename === '.env') {
      scheduleRestart('.env');
    }
  });
  watchers.push(rootWatcher);
}

async function handleShutdownSignal(signal) {
  if (isStopping) {
    return;
  }
  isStopping = true;
  closeWatchers();
  console.log(`\n[CaterFlow dev] Received ${signal}. Shutting down dev watcher...`);
  await stopChildGracefully();
  process.exit(0);
}

process.once('SIGINT', () => void handleShutdownSignal('SIGINT'));
process.once('SIGTERM', () => void handleShutdownSignal('SIGTERM'));
process.once('SIGBREAK', () => void handleShutdownSignal('SIGBREAK'));

console.log('[CaterFlow dev] Watching backend/src for changes (single-instance mode)...');
watchSources();
spawnServer();
