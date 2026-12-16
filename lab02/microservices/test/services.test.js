'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { createCatalog } = require('../catalog/server');
const { createOrders } = require('../orders/server');

async function start(t, server) {
  t.after(() => new Promise((resolve) => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('catalog serves products, health and 404', async (t) => {
  const url = await start(t, createCatalog());
  const response = await fetch(`${url}/products`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [{ id: 'p1', name: 'Notebook', price: 25000 }]);
  const health = await fetch(`${url}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  const missing = await fetch(`${url}/missing`);
  assert.equal(missing.status, 404);
  await missing.json();
});

test('orders calls the catalog and returns its product', async (t) => {
  const catalog = await start(t, createCatalog());
  const orders = await start(t, createOrders(catalog));
  const response = await fetch(`${orders}/orders/demo`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    orderId: 'demo',
    product: { id: 'p1', name: 'Notebook', price: 25000 },
    quantity: 1,
  });
});

test('orders handles upstream errors and unsupported requests', async (t) => {
  const upstream = await start(t, createServer((req, res) => {
    res.writeHead(503);
    res.end();
  }));
  const orders = await start(t, createOrders(upstream));
  const failed = await fetch(`${orders}/orders/demo`);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), { error: 'catalog unavailable' });
  for (const [method, path, status] of [
    ['GET', '/health', 200],
    ['GET', '/missing', 404],
    ['POST', '/orders/demo', 404],
  ]) {
    const response = await fetch(`${orders}${path}`, { method });
    assert.equal(response.status, status);
    await response.json();
  }
});