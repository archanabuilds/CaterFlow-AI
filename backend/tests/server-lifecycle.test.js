import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatPortInUseMessage, resolvePort, startServer } from '../src/server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '..');

function listenBlocker(port = 0) {
  return new Promise((resolve, reject) => {
    const blocker = net.createServer();
    blocker.once('error', reject);
    blocker.listen(port, () => resolve(blocker));
  });
}

test('resolvePort defaults to 5000 and honors valid PORT values', () => {
  assert.equal(resolvePort(undefined), 5000);
  assert.equal(resolvePort(''), 5000);
  assert.equal(resolvePort('not-a-port'), 5000);
  assert.equal(resolvePort('5000'), 5000);
  assert.equal(resolvePort('5123'), 5123);
});

test('formatPortInUseMessage explains port conflict and safe inspection steps', () => {
  const msg = formatPortInUseMessage(5000);
  assert.match(msg, /Port 5000 is already in use/i);
  assert.match(msg, /EADDRINUSE/);
  assert.match(msg, /5000/);
  assert.match(msg, /netstat|lsof/);
});

test('startServer enforces a single in-process instance and shuts down cleanly', async () => {
  process.env.DEMO_MODE = 'true';
  const first = await startServer({
    port: 0,
    exitOnError: false,
    exitOnShutdown: false,
    registerSignalHandlers: false,
  });

  try {
    assert.equal(first.started, true);
    assert.ok(first.port > 0);

    const second = await startServer({
      port: 0,
      exitOnError: false,
      exitOnShutdown: false,
      registerSignalHandlers: false,
    });
    assert.equal(second, first);
  } finally {
    await first.shutdown('TEST_CLEANUP');
  }
});

test('startServer handles EADDRINUSE gracefully without unhandled stack trace', async () => {
  process.env.DEMO_MODE = 'true';
  const blocker = await listenBlocker(0);
  const occupiedPort = blocker.address().port;

  try {
    const res = await startServer({
      port: occupiedPort,
      exitOnError: false,
      exitOnShutdown: false,
      registerSignalHandlers: false,
    });

    assert.equal(res.started, false);
    assert.equal(res.error?.code, 'EADDRINUSE');
    assert.equal(res.port, occupiedPort);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('npm dev runner exits cleanly on EADDRINUSE without leaving watcher hanging', async () => {
  const blocker = await listenBlocker(0);
  const occupiedPort = blocker.address().port;

  try {
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, ['scripts/dev.js'], {
        cwd: backendDir,
        env: { ...process.env, DEMO_MODE: 'true', PORT: String(occupiedPort) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        resolve({ timedOut: true, stdout, stderr, code: null });
      }, 6000);

      child.once('exit', (code) => {
        clearTimeout(timer);
        resolve({ timedOut: false, stdout, stderr, code });
      });
    });

    assert.equal(result.timedOut, false);
    assert.equal(result.code, 1);
    assert.match(result.stderr, new RegExp(`Port ${occupiedPort} is already in use`));
    assert.doesNotMatch(result.stderr, /Unhandled 'error' event/);
    assert.doesNotMatch(result.stdout, /Waiting for file changes before restarting/);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

test('startServer shuts down cleanly on SIGINT (Ctrl+C)', async () => {
  process.env.DEMO_MODE = 'true';
  const instance = await startServer({
    port: 0,
    exitOnError: false,
    exitOnShutdown: false,
    registerSignalHandlers: true,
  });

  assert.equal(instance.started, true);
  assert.equal(instance.server.listening, true);

  const closedPromise = new Promise((resolve) => {
    instance.server.once('close', resolve);
  });

  process.emit('SIGINT');
  await closedPromise;

  assert.equal(instance.server.listening, false);
});
