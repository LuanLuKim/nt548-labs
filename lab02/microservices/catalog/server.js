'use strict';

const { createServer } = require('node:http');

function createCatalog() {
  return createServer((req, res) => {
    const routes = {
      '/health': { status: 'ok' },
      '/products': [{ id: 'p1', name: 'Notebook', price: 25000 }],
    };
    const found = req.method === 'GET' && Object.hasOwn(routes, req.url);
    res.writeHead(found ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(found ? routes[req.url] : { error: 'not found' }));
  });
}

if (require.main === module) {
  createCatalog().listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
}

module.exports = { createCatalog };