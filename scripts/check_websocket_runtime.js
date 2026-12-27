// Ordinary loopback handshake, text message and heartbeat against the exact
// WebSocket runtime pinned in package-lock. No app server or credentials.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const { WebSocket, WebSocketServer } = require('ws');

test('WebSocket runtime exchanges local messages and closes normally', { timeout: 5000 }, async (t) => {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  t.after(() => new Promise(resolve => {
    for (const peer of server.clients) peer.terminate();
    server.close(resolve);
  }));
  await once(server, 'listening');
  const connected = once(server, 'connection');
  const client = new WebSocket(`ws://127.0.0.1:${server.address().port}`);
  t.after(() => { if (client.readyState !== WebSocket.CLOSED) client.terminate(); });
  await once(client, 'open');
  const [peer] = await connected;

  const incoming = once(peer, 'message');
  client.send(JSON.stringify({ type: 'fixture', text: 'hello' }));
  const [request, binary] = await incoming;
  assert.equal(binary, false);
  assert.deepEqual(JSON.parse(request.toString()), { type: 'fixture', text: 'hello' });

  const response = once(client, 'message');
  peer.send(JSON.stringify({ type: 'fixture-ack' }));
  assert.deepEqual(JSON.parse((await response)[0].toString()), { type: 'fixture-ack' });

  const pong = once(peer, 'pong');
  peer.ping('normal heartbeat');
  assert.equal((await pong)[0].toString(), 'normal heartbeat');

  const closed = once(client, 'close');
  client.close(1000, 'done');
  const [code, reason] = await closed;
  assert.equal(code, 1000);
  assert.equal(reason.toString(), 'done');
});
