import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';

test('GET /api/health returns 200 and service status', async () => {
  const app = createApp();
  const server = app.listen(0);

  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'caterflow-backend');
    assert.ok(typeof body.timestamp === 'string');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /api/unknown returns 404 JSON error', async () => {
  const app = createApp();
  const server = app.listen(0);

  try {
    const { port } = server.address();
    const response = await fetch(`http://127.0.0.1:${port}/api/unknown`);
    const body = await response.json();

    assert.equal(response.status, 404);
    assert.equal(body.status, 'error');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
