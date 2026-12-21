import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { env, isDemoMode } from './config/env.js';

let activeInstance = null;
let startInFlight = null;

export function resolvePort(rawPort = process.env.PORT ?? env.port) {
  const parsed = Number(rawPort);
  if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
    return parsed;
  }
  return 5000;
}

export function formatPortInUseMessage(port) {
  const isWin = process.platform === 'win32';
  const lines = [
    '',
    `[CaterFlow] Error: Port ${port} is already in use (EADDRINUSE).`,
    `Another process is already listening on port ${port}, so the CaterFlow backend could not start.`,
    '',
    'How to identify and stop the conflicting process safely:',
    ...(isWin
      ? [
          `  1. Find the PID listening on port ${port}:`,
          `     netstat -ano | findstr :${port}`,
          '  2. Inspect the process before stopping it (do not kill unrelated apps):',
          '     tasklist /FI "PID eq <PID>"',
          '  3. If it is an earlier CaterFlow backend process, stop only that PID:',
          '     taskkill /PID <PID> /F',
        ]
      : [
          `  1. Find the process listening on port ${port}:`,
          `     lsof -i :${port}`,
          '  2. Inspect the command, and if it is an earlier CaterFlow backend process, stop only that PID:',
          '     kill <PID>',
        ]),
    `  4. Or set a different PORT in backend/.env if another application intentionally uses port ${port}.`,
    '',
  ];
  return lines.join('\n');
}

function notifyParent(payload) {
  if (typeof process.send === 'function' && process.connected) {
    try {
      process.send(payload);
    } catch {
      // Ignore closed IPC channels during shutdown
    }
  }
}

export async function startServer({
  port = resolvePort(),
  host,
  exitOnError = true,
  exitOnShutdown = true,
  registerSignalHandlers = true,
} = {}) {
  if (activeInstance) {
    return activeInstance;
  }
  if (startInFlight) {
    return startInFlight;
  }

  startInFlight = (async () => {
    if (isDemoMode()) {
      console.warn(
        '[DEMO MODE] Starting CaterFlow backend in TEMPORARY DEMO MODE (Supabase PostgreSQL connection skipped; using isolated in-memory demo repository).'
      );
    } else {
      const connected = await connectDatabase();
      if (!connected) {
        console.warn(
          'PostgreSQL is not connected. /api/health remains available, while operational /api routes will return 503 until PostgreSQL connects.'
        );
      }
    }

    const app = createApp();
    const server = http.createServer(app);
    let shuttingDown = false;
    let listening = false;
    let cleanupHandlers = () => {};

    const shutdown = async (signal = 'SIGINT') => {
      if (shuttingDown) {
        return;
      }
      shuttingDown = true;
      console.log(`\n[CaterFlow] Received ${signal}. Closing server cleanly...`);

      const forceTimer = setTimeout(() => {
        server.closeAllConnections?.();
      }, 2000);
      forceTimer.unref?.();

      try {
        server.closeIdleConnections?.();
        await new Promise((resolve) => {
          if (!server.listening) {
            resolve();
            return;
          }
          server.close(() => resolve());
        });
      } finally {
        clearTimeout(forceTimer);
        cleanupHandlers();
        if (activeInstance?.server === server) {
          activeInstance = null;
        }
        await disconnectDatabase();
      }

      console.log('[CaterFlow] Backend shutdown complete.');
      if (exitOnShutdown) {
        process.exit(0);
      }
    };

    const onSigInt = () => void shutdown('SIGINT');
    const onSigTerm = () => void shutdown('SIGTERM');
    const onSigBreak = () => void shutdown('SIGBREAK');
    const onMessage = (message) => {
      if (message && message.type === 'shutdown') {
        void shutdown('IPC shutdown');
      }
    };
    const onDisconnect = () => {
      void shutdown('parent disconnect');
    };

    if (registerSignalHandlers) {
      process.once('SIGINT', onSigInt);
      process.once('SIGTERM', onSigTerm);
      process.once('SIGBREAK', onSigBreak);
      process.on('message', onMessage);
      if (typeof process.send === 'function') {
        process.once('disconnect', onDisconnect);
      }
      cleanupHandlers = () => {
        process.removeListener('SIGINT', onSigInt);
        process.removeListener('SIGTERM', onSigTerm);
        process.removeListener('SIGBREAK', onSigBreak);
        process.removeListener('message', onMessage);
        process.removeListener('disconnect', onDisconnect);
      };
    }

    const instance = await new Promise((resolve, reject) => {
      const onStartupError = async (error) => {
        cleanupHandlers();
        await disconnectDatabase();

        if (error?.code === 'EADDRINUSE') {
          notifyParent({ type: 'eaddrinuse', port });
          console.error(formatPortInUseMessage(port));
          if (exitOnError) {
            process.exitCode = 1;
            process.exit(1);
            return;
          }
          resolve({ started: false, error, port, server: null, shutdown: async () => {} });
          return;
        }

        console.error(`[CaterFlow] Failed to start backend on port ${port}: ${error?.message || error}`);
        if (exitOnError) {
          process.exitCode = 1;
          process.exit(1);
          return;
        }
        reject(error);
      };

      server.once('error', onStartupError);

      const listenArgs = host ? [port, host] : [port];
      server.listen(...listenArgs, () => {
        server.removeListener('error', onStartupError);
        listening = true;

        server.on('error', (runtimeError) => {
          console.error(`[CaterFlow] Server socket error: ${runtimeError?.message || runtimeError}`);
        });

        const addressInfo = server.address();
        const boundPort = typeof addressInfo === 'object' && addressInfo ? addressInfo.port : port;
        const result = {
          started: true,
          port: boundPort,
          server,
          shutdown,
        };
        activeInstance = result;
        console.log(`CaterFlow backend listening on http://localhost:${boundPort}`);
        notifyParent({ type: 'listening', port: boundPort });
        resolve(result);
      });
    });

    if (!listening) {
      activeInstance = null;
    }
    return instance;
  })();

  try {
    return await startInFlight;
  } finally {
    startInFlight = null;
  }
}

const isDirectRun =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  startServer();
}
