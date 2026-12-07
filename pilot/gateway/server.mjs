import { createServer } from 'node:http';
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

const { SCANNER_ORIGIN, ENROLLMENT_CODE, SESSION_SECRET, GATEWAY_SECRET, APPS_SCRIPT_URL } = process.env;
if (![SCANNER_ORIGIN, ENROLLMENT_CODE, SESSION_SECRET, GATEWAY_SECRET, APPS_SCRIPT_URL].every(Boolean)) {
  throw new Error('Missing pilot configuration.');
}
const script = new URL(APPS_SCRIPT_URL);
if (script.origin !== 'https://script.google.com' || !/^\/macros\/s\/[\w-]+\/exec$/.test(script.pathname)) {
  throw new Error('Expected a deployed Apps Script exec URL.');
}
if ([ENROLLMENT_CODE, SESSION_SECRET, GATEWAY_SECRET].some(value => value.length < 32)) {
  throw new Error('Use independent random secrets of at least 32 characters.');
}

function equal(left, right) {
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

function signSession(expiry) {
  return createHmac('sha256', SESSION_SECRET).update(expiry).digest('base64url');
}

function validSession(header = '') {
  const parts = /^Bearer (\d+)\.([\w-]+)$/.exec(header);
  return parts && Number(parts[1]) > Date.now() && equal(signSession(parts[1]), parts[2]);
}

async function readBody(request, maximum) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maximum) throw new Error('Payload too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

createServer(async (request, response) => {
  function send(status, result) {
    response.writeHead(status, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'});
    response.end(JSON.stringify(result));
  }
  if (request.headers.origin !== SCANNER_ORIGIN) return send(403, {ok: false});
  response.setHeader('Access-Control-Allow-Origin', SCANNER_ORIGIN);
  response.setHeader('Vary', 'Origin');
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type'
    });
    return response.end();
  }
  if (request.method !== 'POST') return send(405, {ok: false});
  try {
    if (request.url === '/enroll') {
      const {code} = JSON.parse(await readBody(request, 1024));
      if (typeof code !== 'string' || !equal(code, ENROLLMENT_CODE)) return send(403, {ok: false});
      const expiry = String(Date.now() + 12 * 60 * 60 * 1000);
      return send(200, {ok: true, token: expiry + '.' + signSession(expiry)});
    }
    if (request.url !== '/activity') return send(404, {ok: false});
    if (!validSession(request.headers.authorization)) return send(401, {ok: false, code: 'ENROLLMENT_REQUIRED'});
    const body = await readBody(request, 7 * 1024 * 1024);
    const timestamp = Date.now();
    const signature = createHmac('sha256', GATEWAY_SECRET)
      .update(timestamp + '.' + body).digest('base64');
    const result = await fetch(script, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({body, timestamp, signature}),
      signal: AbortSignal.timeout(55000)
    });
    if (!result.ok) throw new Error('Apps Script request failed.');
    const data = await result.json();
    return send(200, data);
  } catch {
    return send(502, {ok: false, code: 'SAVE_UNCONFIRMED'});
  }
}).listen(Number(process.env.PORT || 8080), '0.0.0.0');
