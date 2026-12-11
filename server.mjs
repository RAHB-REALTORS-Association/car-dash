import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '127.0.0.1';
const landing = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Cornerstone Staff Dashboard</title>
  <style>
    :root { font-family: system-ui, sans-serif; color: #17294a; background: #f5f7fa; }
    body { margin: 0; }
    header { background: #17294a; color: #fff; padding: 18px clamp(20px, 6vw, 64px); font-weight: 650; }
    main { margin: clamp(32px, 9vh, 96px) auto; width: min(36rem, calc(100% - 40px)); }
    section { background: #fff; border: 1px solid #dfe4ec; border-radius: 14px; padding: clamp(20px, 5vw, 40px); }
    h1 { margin: 0 0 12px; font-size: clamp(24px, 5vw, 28px); }
    p { margin: 0; color: #475467; line-height: 1.5; }
  </style>
</head>
<body>
  <header>Cornerstone</header>
  <main>
    <section>
      <h1>Staff Dashboard</h1>
      <p>The app directory is coming soon.</p>
    </section>
  </main>
</body>
</html>`;

const routes = new Map([
  ['/', { type: 'text/html; charset=utf-8', body: landing }],
  ['/healthz', { type: 'application/json; charset=utf-8', body: '{"status":"ok"}\n' }],
]);

const server = createServer((request, response) => {
  const path = request.url.split('?', 1)[0];
  const route = routes.get(path);
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (!route) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(request.method === 'HEAD' ? undefined : 'Not found\n');
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  response.writeHead(200, { 'Content-Type': route.type });
  response.end(request.method === 'HEAD' ? undefined : route.body);
});

server.listen(port, host, () => {
  console.log(`Dashboard listening on ${host}:${server.address().port}`);
});
