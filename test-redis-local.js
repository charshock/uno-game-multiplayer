// test-redis-local.js
// Prueba END-TO-END con Redis REAL:
//   - redis-server local (proceso propio, sin persistencia)
//   - shim HTTP que habla el protocolo REST de Upstash (POST con body JSON
//     ["cmd","key",...]) y lo traduce a comandos Redis vía RESP (socket TCP)
//   - el cliente @upstash/redis REAL (sin mocks) apuntando al shim
// Así se prueba el código de shared/game-state.js contra la librería real y
// un Redis real, reproduce fielmente el comportamiento de producción.
// Ejecutar con: node test-redis-local.js

const { spawn } = require("child_process");
const net = require("net");
const http = require("http");

// ---------- Cliente RESP mínimo (sin dependencias) ----------
class RespClient {
  constructor(port) {
    this.port = port;
    this.queue = Promise.resolve();
  }

  _parse(buf, offset) {
    // Devuelve { value, next } o null si el buffer está incompleto.
    const start = offset;
    const lineEnd = buf.indexOf("\r\n", offset);
    if (lineEnd === -1) return null;
    const type = String.fromCharCode(buf[offset]);
    const head = buf.toString("utf8", offset + 1, lineEnd);
    switch (type) {
      case "+":
        return { value: head, next: lineEnd + 2 };
      case "-":
        return { value: new Error(head), next: lineEnd + 2, isError: true };
      case ":":
        return { value: Number(head), next: lineEnd + 2 };
      case "$": {
        const len = Number(head);
        if (len === -1) return { value: null, next: lineEnd + 2 };
        const dataStart = lineEnd + 2;
        if (buf.length < dataStart + len + 2) return null;
        return {
          value: buf.toString("utf8", dataStart, dataStart + len),
          next: dataStart + len + 2,
        };
      }
      case "*": {
        const count = Number(head);
        if (count === -1) return { value: null, next: lineEnd + 2 };
        const items = [];
        let next = lineEnd + 2;
        for (let i = 0; i < count; i++) {
          const parsed = this._parse(buf, next);
          if (parsed === null) return null;
          if (parsed.isError) return parsed;
          items.push(parsed.value);
          next = parsed.next;
        }
        return { value: items, next };
      }
      default:
        return { value: new Error(`RESP: tipo desconocido '${type}'`), next: lineEnd + 2, isError: true };
    }
  }

  async command(...args) {
    // Serializa la cola para no entremezclar respuestas de un mismo socket.
    const run = this.queue.then(() => this._send(args));
    this.queue = run.catch(() => {});
    return run;
  }

  _send(args) {
    return new Promise((resolve, reject) => {
      const sock = net.connect(this.port, "127.0.0.1");
      let buf = Buffer.alloc(0);
      let settled = false;
      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        sock.destroy();
        if (err) reject(err);
        else resolve(value);
      };
      sock.on("connect", () => {
        let out = `*${args.length}\r\n`;
        for (const a of args) {
          const s = String(a);
          out += `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
        }
        sock.write(out);
      });
      sock.on("data", (d) => {
        buf = Buffer.concat([buf, d]);
        const parsed = this._parse(buf, 0);
        if (parsed === null) return; // incompleto, esperar más
        if (parsed.isError) finish(parsed.value);
        else finish(null, parsed.value);
      });
      sock.on("error", (e) => finish(e));
      setTimeout(() => finish(new Error("RESP timeout")), 5000).unref();
    });
  }
}

// ---------- Shim: protocolo REST de Upstash -> Redis local ----------
// El cliente real (v1.41.1) envuelve Redis en un Proxy de "auto-pipeline":
// los comandos llegan como [[cmd1], [cmd2], ...] (array de arrays) y la
// respuesta esperada es un array de {result|error}. También acepta el formato
// de comando simple ["cmd", "key", ...] con respuesta {result|error}.
function startShim(resp) {
  const server = http.createServer((req, res) => {
    if (req.method !== "POST") {
      res.statusCode = 405;
      res.end(JSON.stringify({ error: "method not allowed" }));
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      res.setHeader("content-type", "application/json");
      try {
        const parsed = JSON.parse(body);

        // Formato pipeline: [[cmd1], [cmd2], ...]
        if (Array.isArray(parsed) && Array.isArray(parsed[0])) {
          const entries = [];
          for (const cmd of parsed) {
            try {
              const [name, ...args] = cmd;
              const result = await resp.command(name, ...args);
              entries.push({ result: result === undefined ? null : result });
            } catch (e) {
              entries.push({ error: e.message });
            }
          }
          res.end(JSON.stringify(entries));
          return;
        }

        // Comando simple: ["cmd", "key", ...]
        if (!Array.isArray(parsed) || parsed.length === 0) {
          throw new Error("comando inválido");
        }
        const [name, ...args] = parsed;
        const result = await resp.command(name, ...args);
        res.end(JSON.stringify({ result: result === undefined ? null : result }));
      } catch (e) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: e.message }));
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function findFreeRedisPort() {
  for (let port = 6399; port <= 6420; port++) {
    const free = await new Promise((resolve) => {
      const s = net.createServer();
      s.once("error", () => resolve(false));
      s.once("listening", () => s.close(() => resolve(true)));
      s.listen(port, "127.0.0.1");
    });
    if (free) return port;
  }
  throw new Error("no hay puerto libre para redis-server");
}

async function main() {
  // 1. Arrancar redis-server local sin persistencia
  const redisPort = await findFreeRedisPort();
  const redisProc = spawn(
    "redis-server",
    ["--port", String(redisPort), "--save", "", "--appendonly", "no", "--daemonize", "no"],
    { stdio: "ignore" }
  );
  const resp = new RespClient(redisPort);

  // Esperar a que acepte conexiones
  let up = false;
  for (let i = 0; i < 50; i++) {
    try {
      const pong = await resp.command("ping");
      if (pong === "PONG") { up = true; break; }
    } catch { /* aún arranca */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  assert(up, "redis-server local no arrancó");
  console.log(`redis-server local OK (puerto ${redisPort})`);

  // 2. Arrancar el shim REST de Upstash
  const shim = await startShim(resp);
  const shimPort = shim.address().port;
  console.log(`shim REST Upstash OK (puerto ${shimPort})`);

  // 3. Configurar env vars y cargar el código REAL (sin mocks)
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${shimPort}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "token-de-prueba-local";
  for (const key of Object.keys(require.cache)) {
    if (key.includes("uno-game-plan")) delete require.cache[key];
  }
  const gs = require("./shared/game-state.js");
  const { Redis } = require("@upstash/redis");
  const createHandler = require("./api/rooms/create.js");
  const joinHandler = require("./api/rooms/join.js");
  const startHandler = require("./api/rooms/start.js");
  const gameHandler = require("./api/game.js");

  assert(gs.useRedis === true, "useRedis debería ser true con env vars");

  // ---- Helpers req/res ----
  function makeRes() {
    const calls = [];
    const res = {
      status(code) { calls.push({ status: code }); return res; },
      json(body) { calls.push({ json: body }); return res; },
      end() { calls.push({ end: true }); return res; },
    };
    res.lastStatus = () => { const s = calls.filter((c) => c.status).pop(); return s ? s.status : null; };
    res.lastJson = () => { const j = calls.filter((c) => c.json).pop(); return j ? j.json : null; };
    return res;
  }
  const reqPost = (body) => ({ method: "POST", url: "/api/test", body, on: undefined });
  const reqGet = (url, query) => ({ method: "GET", url, query: query || {}, body: undefined, on: undefined });

  try {
    console.log("\n=== A. PRUEBA DEL BUG: el cliente real auto-deserializa get() ===");
    // Cliente real contra el shim: guardar JSON y leerlo.
    const probe = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL,
      token: process.env.UPSTASH_REDIS_REST_TOKEN,
    });
    await probe.set("__bug_probe__", JSON.stringify({ hola: "mundo" }), { ex: 60 });
    const raw = await probe.get("__bug_probe__");
    assert(typeof raw === "object" && raw !== null, `get() real debería devolver OBJETO (auto-deserializado), obtuve ${typeof raw}`);
    let doubleParseThrew = false;
    try { JSON.parse(raw); } catch { doubleParseThrew = true; }
    assert(doubleParseThrew, "JSON.parse(valor ya deserializado) debería lanzar (el bug de producción)");
    await probe.del("__bug_probe__");
    console.log("CONFIRMADO con la librería REAL: get() devuelve objeto; JSON.parse(objeto) lanza.");
    console.log("Ese SyntaxError caía en el catch -> redisBroken -> memoria vacía -> 404.");

    console.log("\n=== B. Flujo completo contra Redis REAL ===");
    const resCreate = makeRes();
    await createHandler(reqPost({ username: "Ana" }), resCreate);
    assert(resCreate.lastStatus() === 201, `crear debería dar 201, obtuve ${resCreate.lastStatus()}`);
    const { roomId, playerId: creatorId } = resCreate.lastJson();
    console.log("sala creada:", roomId);

    // Verificar que la sala existe de verdad en redis-server (lectura cruda RESP)
    const stored = await resp.command("get", `room:${roomId}`);
    assert(typeof stored === "string" && stored.includes(roomId), "la sala debería existir en redis-server");
    console.log("sala verificada en redis-server (GET crudo RESP):", stored.slice(0, 60) + "...");

    const resState1 = makeRes();
    await gameHandler(reqGet(`/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }), resState1);
    assert(resState1.lastStatus() === 200, `state debería dar 200, obtuve ${resState1.lastStatus()} (${JSON.stringify(resState1.lastJson())})`);
    assert(resState1.lastJson().status === "waiting", "status debería ser waiting");
    console.log("state tras crear: 200 OK (bug 1 corregido con Redis real)");

    const resJoin = makeRes();
    await joinHandler(reqPost({ roomId, username: "Beto" }), resJoin);
    assert(resJoin.lastStatus() === 200, `join debería dar 200, obtuve ${resJoin.lastStatus()}`);
    console.log("join: 200 OK");

    const resStart = makeRes();
    await startHandler(reqPost({ roomId, playerId: creatorId }), resStart);
    assert(resStart.lastStatus() === 200, `start debería dar 200, obtuve ${resStart.lastStatus()}`);
    assert(resStart.lastJson().status === "playing", "status debería ser playing");
    // Respuesta de start saneada (antes traía las manos crudas de todos).
    const startBody = resStart.lastJson();
    assert(!("deck" in startBody.gameState) && !("players" in startBody.gameState), "start con Redis real: gameState saneado (sin deck ni players)");
    assert(Array.isArray(startBody.myHand) && startBody.myHand.length === 7, "start con Redis real: myHand propio con 7 cartas");
    for (const p of startBody.players) {
      assert(!("hand" in p) && typeof p.handSize === "number", `start con Redis real: players saneados (${p.username})`);
    }
    console.log("start: 200 OK (respuesta saneada)");

    const resState2 = makeRes();
    await gameHandler(reqGet(`/api/game/state?roomId=${roomId}&playerId=${creatorId}`, { roomId, playerId: creatorId }), resState2);
    assert(resState2.lastStatus() === 200, `state tras iniciar debería dar 200, obtuve ${resState2.lastStatus()}`);
    const st = resState2.lastJson();
    assert(st.status === "playing" && st.gameState && st.gameState.topCard, "state debería estar playing con topCard");
    console.log("state tras iniciar: 200 OK, playing con topCard (bug 2 corregido con Redis real)");

    console.log("\n=== C. Persistencia real: la sala sobrevive a un 'contenedor nuevo' ===");
    // Simular otra instancia serverless: nuevo proceso lógico = mismo Redis.
    // Como el estado de memoria es por-proceso, verificamos que la sala está
    // en Redis (no en memoria): el Map local debería estar vacío.
    assert(gs.rooms.size === 0, `el Map de memoria debería estar vacío, tiene ${gs.rooms.size}`);
    const foundInRedis = await gs.getRoom(roomId);
    assert(foundInRedis !== null && foundInRedis.roomId === roomId, "la sala debería leerse de Redis");
    console.log("Map de memoria vacío + sala leída de Redis: otra instancia la encontraría (sin 404)");

    console.log("\n=== D. Health con Redis real + diagnóstico de latencia/región ===");
    const status = await gs.getStorageStatus();
    assert(status.configured === true && status.reachable === true, `health debería reportar Redis sano: ${JSON.stringify(status)}`);
    assert(status.usingFallback === false && status.inCooldown === false, "health: sin fallback ni cooldown");
    // Diagnóstico de intermitencias: muestra de latencia real (ms) y región.
    assert(status.latency && typeof status.latency.ms === "number" && status.latency.ms >= 0, `health debería incluir muestra de latencia: ${JSON.stringify(status.latency)}`);
    assert(status.latency.ok === true, "la muestra de latencia debería ser de una operación exitosa");
    assert("region" in status, "health debería incluir la región del contenedor");
    assert(typeof status.probeMs === "number", `probeMs debería ser number, obtuve ${status.probeMs}`);
    console.log("health:", JSON.stringify({ reachable: status.reachable, usingFallback: status.usingFallback, lastError: status.lastError, latency: status.latency, region: status.region, probeMs: status.probeMs }));
  } finally {
    shim.close();
    redisProc.kill("SIGTERM");
    // Dar tiempo a que muera
    await new Promise((r) => setTimeout(r, 200));
    try { redisProc.kill("SIGKILL"); } catch { /* ya murió */ }
  }

  console.log("\n=== CONCLUSIÓN ===");
  console.log("Flujo completo PASS contra Redis REAL con la librería real.");
  console.log("Causa del 404 confirmada: JSON.parse doble sobre valor auto-deserializado.");
}

main().catch((e) => {
  console.error("\nFALLO:", e.message);
  process.exit(1);
});
