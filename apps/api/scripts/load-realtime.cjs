const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomUUID, randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { performance } = require('node:perf_hooks');
const { writeFile } = require('node:fs/promises');
const { WebSocket } = require('ws');

const roomCount = 30;
const seatsPerRoom = 60;
const delayMs = 25;
const rounds = 120;
const origin = 'http://localhost:3000';
const source = 'https://media.example.test/fixture.mp4';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function roomIdentity(index) {
  return '00000000-0000-4000-8000-' + index.toString(16).padStart(12, '0');
}

async function serve() {
  Object.assign(process.env, {
    JWT_SECRET: randomBytes(32).toString('hex'), APP_ORIGIN: origin, MEDIA_ORIGINS: 'https://media.example.test',
    DATABASE_URL: 'postgresql://fixture:fixture@fixture.invalid/isolated',
  });
  const jwt = require('jsonwebtoken');
  const express = require('express');
  const { prisma } = require('@repo/db');
  const { attachChat } = require('../src/services/chat.ts');
  const { trackApi, metricsSnapshot } = require('../src/services/metrics.ts');
  const streams = require('../src/routes/streams.ts').default;
  const rooms = new Map(Array.from({ length: roomCount }, (_, index) => [
    roomIdentity(index), { owner: 'owner-' + index, invite: randomBytes(32).toString('hex'),
      state: { sourceUrl: source, format: 'mp4', live: false, paused: true, position: 0, playbackAt: new Date() } },
  ]));
  const storage = {
    async authorize(roomId, userId, _session, invite) {
      await wait(delayMs);
      const room = rooms.get(roomId);
      return room && (invite === room.invite || userId === room.owner)
        ? { userId: room.owner, validSession: true, ...room.state } : null;
    },
    async loadHistory() { await wait(delayMs); return []; },
    async store() { await wait(delayMs); },
    async purge() {},
  };
  prisma.$queryRaw = async (statements, ...values) => {
    assert.match(statements.join(' '), /UPDATE "Stream"/);
    const [_sid, _user, paused, position, roomId] = values;
    const room = rooms.get(roomId);
    await wait(delayMs);
    assert.ok(room);
    room.state = { ...room.state, paused, position, playbackAt: new Date(Math.max(Date.now(), +room.state.playbackAt + 1)) };
    return [{ ...room.state, validSession: true }];
  };
  const app = express();
  app.get('/fixture/metrics', (_req, res) => res.json(metricsSnapshot()));
  app.get('/health', (_req, res) => res.sendStatus(200));
  app.use('/api', trackApi, express.json({ limit: '8kb' }));
  app.use('/api/streams', streams);
  app.get('/api/fixture/work', async (_req, res) => { await wait(450); res.sendStatus(204); });
  const server = createServer(app);
  attachChat(server, storage);
  server.listen(0, '127.0.0.1', () => {
    const tokens = Array.from({ length: roomCount }, (_, index) => Array.from({ length: 90 }, (_, seat) =>
      jwt.sign({ sid: randomUUID() }, process.env.JWT_SECRET, {
        algorithm: 'HS256', subject: seat === 0 ? 'owner-' + index : randomUUID(),
        issuer: 'watchalong', audience: 'watchalong-api', expiresIn: '10m',
      })));
    process.send({ port: server.address().port, tokens, invites: [...rooms.values()].map(room => room.invite) });
  });
}

function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = percentile => Math.round(sorted[Math.max(0, Math.ceil(sorted.length * percentile) - 1)] * 10) / 10;
  return { count: values.length, p50: at(.5), p95: at(.95), p99: at(.99), max: at(1) };
}

async function run() {
  const server = fork(__filename, ['--server'], { execArgv: ['--import', 'tsx'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const sockets = [];
  const commands = new Map();
  let monitor;
  const results = { topology: { rooms: roomCount, viewersPerRoom: seatsPerRoom, storageDelayMs: delayMs } };
  try {
    const { port, tokens, invites } = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Fixture startup timed out')), 10_000);
      server.once('message', data => { clearTimeout(timer); resolve(data); });
      server.once('exit', code => { clearTimeout(timer); reject(new Error('Fixture exited: ' + code)); });
    });
    const base = 'http://127.0.0.1:' + port;
    const metrics = () => fetch(base + '/fixture/metrics').then(response => response.json());
    let peakRssMiB = 0;
    monitor = setInterval(() => {
      void metrics().then(sample => { peakRssMiB = Math.max(peakRssMiB, sample.process.rssMiB); }, () => {});
    }, 500);
    monitor.unref();
    function receive(room, seat, packet) {
      const key = packet.type === 'message' ? packet.message.text : packet.type === 'playback' ? room + ':' + Math.floor(packet.state.position) : undefined;
      const command = commands.get(key);
      if (!command) return;
      command.received.add(seat);
      if (command.received.size === command.expected) {
        clearTimeout(command.timeout);
        commands.delete(key);
        command.resolve(performance.now() - command.start);
      }
    }
    function connect(room, seat) {
      return new Promise(resolve => {
        const socket = new WebSocket(base.replace('http:', 'ws:') + '/api/chat', { origin });
        sockets.push(socket);
        const started = performance.now();
        let ready = false;
        let complete = false;
        function finish(data) {
          if (complete) return;
          complete = true;
          clearTimeout(timer);
          resolve(data);
        }
        const timer = setTimeout(() => { finish({ status: 'timeout' }); socket.terminate(); }, 12_000);
        socket.on('open', () => socket.send(JSON.stringify({ type: 'join', token: tokens[room][seat], roomId: roomIdentity(room), invite: invites[room] })));
        socket.on('message', value => {
          const packet = JSON.parse(value.toString());
          if (packet.type === 'ready') {
            ready = true;
            finish({ status: 'ready', latency: performance.now() - started, socket, room, seat });
          } else if (ready) receive(room, seat, packet);
        });
        socket.on('unexpected-response', (request, response) => {
          finish({ status: response.statusCode });response.resume();request.destroy();
        });
        socket.on('close', code => finish({ status: code }));
        socket.on('error', () => finish({ status: 'socket-error' }));
      });
    }
    function waitForFanout(key, expected) {
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Missing fanout for ' + key)), 6000);
        commands.set(key, { start: performance.now(), received: new Set(), expected, resolve, timeout });
      });
    }

    const viewers = Array.from({ length: roomCount }, () => []);
    const joins = [];
    for (let seat = 0; seat < seatsPerRoom; seat += 4) {
      const batch = await Promise.all(Array.from({ length: roomCount }, (_, room) =>
        Array.from({ length: 4 }, (_, offset) => connect(room, seat + offset))).flat());
      for (const result of batch) {
        assert.equal(result.status, 'ready');
        viewers[result.room][result.seat] = result.socket;
        joins.push(result.latency);
      }
    }
    results.target = { viewers: joins.length, joinsMs: percentiles(joins), gauges: (await metrics()).live };
    assert.equal(results.target.gauges.members, 1800);
    assert.equal(results.target.gauges.roomCount, 30);
    const chatMs = [], playbackMs = [], apiMs = [];
    const steadyStarted = performance.now();
    for (let round = 0; round < rounds; round++) {
      await Promise.all(Array.from({ length: roomCount }, async (_, room) => {
        const text = 'test-chat-' + room + '-' + round;
        const chat = waitForFanout(text, seatsPerRoom);
        viewers[room][round % seatsPerRoom].send(JSON.stringify({ kind: 'text', text }));
        chatMs.push(await chat);
        if (round % 2) return;
        const position = 100 + round;
        const playback = waitForFanout(room + ':' + position, seatsPerRoom);
        const start = performance.now();
        const response = await fetch(base + '/api/streams/' + roomIdentity(room) + '/playback', {
          method: 'PUT', headers: { Authorization: 'Bearer ' + tokens[room][0], 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceUrl: source, position, paused: true }),
        });
        assert.equal(response.status, 204);
        apiMs.push(performance.now() - start);
        playbackMs.push(await playback);
      }));
      await wait(450);
    }
    results.steady = {
      seconds: Math.round((performance.now() - steadyStarted) / 100) / 10,
      chatMs: percentiles(chatMs), playbackMs: percentiles(playbackMs), playbackApiMs: percentiles(apiMs),
      fanoutDeliveries: (chatMs.length + playbackMs.length) * seatsPerRoom,
    };
    const burst = await Promise.all(Array.from({ length: roomCount }, (_, room) =>
      Array.from({ length: 18 }, (_, offset) => connect(room, seatsPerRoom + offset))).flat());
    results.joinSurge = {
      attempts: burst.length, admitted: burst.filter(result => result.status === 'ready').length,
      rejected503: burst.filter(result => result.status === 503).length,
      otherRejected: burst.filter(result => result.status !== 503 && result.status !== 'ready').length,
    };
    assert.ok(results.joinSurge.rejected503 > 0);
    assert.ok(viewers.flat().every(socket => socket.readyState === WebSocket.OPEN));
    for (const item of burst) if (item.socket) item.socket.terminate();
    const responses = await Promise.all(Array.from({ length: 600 }, async () => {
      const response = await fetch(base + '/api/fixture/work');
      await response.arrayBuffer();
      return response.status;
    }));
    results.httpSurge = { sent: responses.length, successful: responses.filter(status => status === 204).length, unavailable: responses.filter(status => status === 503).length };
    assert.ok(results.httpSurge.unavailable > 0);
    assert.equal((await fetch(base + '/health')).status, 200);
    for (const room of viewers) for (const socket of room) assert.equal(socket.readyState, WebSocket.OPEN);
    const recoveryStarted = performance.now();
    const recovered = await fetch(base + '/api/fixture/work');
    assert.equal(recovered.status, 204);
    results.recovery = { probeMs: Math.round(performance.now() - recoveryStarted), allOriginalViewersConnected: true };
    const roomExtra = await Promise.all(Array.from({ length: 20 }, (_, index) => connect(0, seatsPerRoom + index)));
    assert.ok(roomExtra.every(result => result.status === 'ready'));
    const roomOver = await connect(0, 80);
    assert.equal(roomOver.status, 1013);
    for (let seat = seatsPerRoom; seat < 80; seat += 4) {
      const extra = await Promise.all(Array.from({ length: roomCount - 1 }, (_, index) =>
        Array.from({ length: 4 }, (_, offset) => connect(index + 1, seat + offset))).flat());
      assert.ok(extra.every(result => result.status === 'ready'));
    }
    const max = await metrics();
    assert.equal(max.live.members, 2400);
    const processOver = await connect(1, 80);
    assert.equal(processOver.status, 503);
    results.capacityBoundary = { connected: max.live.members, rooms: max.live.roomCount, perRoom: 80,
      roomExcessCloseCode: roomOver.status, processExcessStatus: processOver.status,
    };
    results.final = await metrics();
    results.peakSampledRssMiB = Math.max(peakRssMiB, results.final.process.rssMiB);
    console.log(JSON.stringify(results, null, 2));
    await writeFile('logs/load-test-result.json', JSON.stringify(results, null, 2));
  } finally {
    clearInterval(monitor);
    for (const item of commands.values()) clearTimeout(item.timeout);
    for (const socket of sockets) socket.terminate();
    server.kill();
  }
}

(process.argv.includes('--server') ? serve() : run()).catch(error => { console.error(error); process.exitCode = 1; });
