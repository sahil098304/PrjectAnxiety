import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Socket } from 'node:net';
import dotenv from 'dotenv';
import express from 'express';
import httpProxy from 'http-proxy';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const FLASK_PORT = Number(process.env.FLASK_PORT || 5001);
const FLASK_TARGET = `http://127.0.0.1:${FLASK_PORT}`;
const IS_PROD = process.env.NODE_ENV === 'production';

const flaskSecretKey =
  process.env.FLASK_SECRET_KEY || crypto.randomBytes(32).toString('hex');

let pythonProcess: ChildProcess | null = null;
let isShuttingDown = false;

function startFlaskBackend(): void {
  if (isShuttingDown) return;

  const backendEntry = path.resolve(process.cwd(), 'backend/app.py');
  pythonProcess = spawn('python3', [backendEntry], {
    env: {
      ...process.env,
      PYTHONUNBUFFERED: '1',
      FLASK_PORT: String(FLASK_PORT),
      FLASK_SECRET_KEY: flaskSecretKey,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  pythonProcess.stdout?.on('data', (chunk: Buffer) => {
    process.stdout.write(`[flask] ${chunk.toString()}`);
  });

  pythonProcess.stderr?.on('data', (chunk: Buffer) => {
    process.stderr.write(`[flask] ${chunk.toString()}`);
  });

  pythonProcess.on('exit', (code) => {
    if (!isShuttingDown) {
      console.error(`[flask] exited unexpectedly with code ${code}; restarting...`);
      setTimeout(startFlaskBackend, 1000);
    }
  });
}

async function waitForFlaskReady(maxWaitMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    try {
      const res = await fetch(`${FLASK_TARGET}/api/health`);
      if (res.ok) return;
    } catch {
      // Waiting for Python Flask-SocketIO process to bind
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Flask backend did not become ready in time');
}

async function bootstrap(): Promise<void> {
  startFlaskBackend();
  await waitForFlaskReady();

  const app = express();
  const server = http.createServer(app);

  const proxy = httpProxy.createProxyServer({
    target: FLASK_TARGET,
    ws: true,
    changeOrigin: false,
    xfwd: true,
  });

  proxy.on('error', (err, _req, res) => {
    console.error('[proxy] error:', err.message);
    if (res && 'writeHead' in res && !res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Backend service temporarily unavailable.' }));
    }
  });

  // Forward REST API and Socket.IO polling requests directly to Flask-SocketIO
  app.use('/api', (req, res) => {
    req.url = `/api${req.url}`;
    proxy.web(req, res, { target: FLASK_TARGET });
  });

  app.use('/socket.io', (req, res) => {
    req.url = `/socket.io${req.url}`;
    proxy.web(req, res, { target: FLASK_TARGET });
  });

  // Forward WebSocket upgrade frames for Socket.IO directly to Flask-SocketIO
  server.on('upgrade', (req, socket: Socket, head) => {
    if (req.url && req.url.startsWith('/socket.io')) {
      proxy.ws(req, socket, head, { target: FLASK_TARGET });
    } else {
      socket.destroy();
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `CampusVoice gateway listening on http://0.0.0.0:${PORT} -> Flask-SocketIO (${FLASK_TARGET})`
    );
  });

  const shutdown = () => {
    isShuttingDown = true;
    if (pythonProcess) {
      pythonProcess.kill('SIGTERM');
    }
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  if (pythonProcess) {
    pythonProcess.kill('SIGTERM');
  }
  process.exit(1);
});
