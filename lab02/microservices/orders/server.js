'use strict';

const { createServer } = require('node:http');

function createOrders(catalogUrl = process.env.CATALOG_URL ?? 'http://localhost:3001') {
  return createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (req.method !== 'GET') return send(404, { error: 'not found' });
    if (req.url === '/health') return send(200, { status: 'ok' });
    if (req.url !== '/orders/demo') return send(404, { error: 'not found' });

    try {
      const upstream = await fetch(new URL('/products', catalogUrl), {
        signal: AbortSignal.timeout(3000),
      });
      if (!upstream.ok) throw new Error('Catalog request failed');
      const [product] = await upstream.json();
      if (!product?.id) throw new Error('Catalog returned no product');
      return send(200, { orderId: 'demo', product, quantity: 1 });
    } catch {
      return send(502, { error: 'catalog unavailable' });
    }
  });
}

if (require.main === module) {
  createOrders().listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}

module.exports = { createOrders };