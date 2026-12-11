// Función serverless para Vercel. El sorteo se genera y se guarda en el servidor
// (Redis de Upstash), así que el navegador nunca recibe la asignación completa:
// solo el resultado de la persona que lo revela.
const crypto = require("crypto");

const NOMBRES = ["Juan", "Lu", "Yaya", "Alicia", "Tati"];
// Personas que viven juntas: no pueden tocarse entre sí (en ninguna dirección).
const HOGARES = [
  ["Juan", "Lu"],
  ["Alicia", "Yaya"],
];

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const P = "amigo-invisible:";

async function redis(...cmd) {
  const r = await fetch(REDIS_URL, {
    method: "POST",
    headers: { Authorization: "Bearer " + REDIS_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || "redis " + r.status);
  return j.result;
}

function bloqueados(nombre) {
  const s = new Set([nombre]);
  HOGARES.forEach((h) => { if (h.includes(nombre)) h.forEach((x) => s.add(x)); });
  return s;
}

// Distribución completa y válida: nadie se asigna a sí mismo ni a quien vive con él,
// cada persona da y recibe exactamente una vez.
function sortear() {
  for (let intento = 0; intento < 10000; intento++) {
    const orden = NOMBRES.slice();
    for (let i = orden.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [orden[i], orden[j]] = [orden[j], orden[i]];
    }
    if (NOMBRES.every((n, i) => !bloqueados(n).has(orden[i]))) {
      const pares = {};
      NOMBRES.forEach((n, i) => { pares[n] = orden[i]; });
      return pares;
    }
  }
  throw new Error("sin_solucion");
}

function nuevoId() { return crypto.randomBytes(8).toString("hex"); }

async function rondaActual() {
  let ronda = await redis("GET", P + "ronda");
  if (!ronda) {
    await redis("SET", P + "ronda", nuevoId(), "NX");
    ronda = await redis("GET", P + "ronda");
  }
  return ronda;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!REDIS_URL || !REDIS_TOKEN) return res.status(500).json({ error: "sin_base" });

  try {
    if (req.method === "GET") {
      const ronda = await rondaActual();
      const rev = (await redis("HKEYS", P + "rev:" + ronda)) || [];
      return res.status(200).json({ nombres: NOMBRES, reveladas: rev.filter((n) => NOMBRES.includes(n)) });
    }

    if (req.method === "POST") {
      let body = req.body || {};
      if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }

      if (body.accion === "revelar") {
        const nombre = body.nombre;
        if (!NOMBRES.includes(nombre)) return res.status(400).json({ error: "nombre" });
        const ronda = await rondaActual();
        const kPares = P + "pares:" + ronda;
        let pares = await redis("GET", kPares);
        if (!pares) {
          // SET NX: si dos personas llegan a la vez, gana un solo sorteo.
          await redis("SET", kPares, JSON.stringify(sortear()), "NX");
          pares = await redis("GET", kPares);
        }
        pares = typeof pares === "string" ? JSON.parse(pares) : pares;
        // HSETNX es atómico: solo la primera revelación de ese nombre devuelve 1.
        const primera = await redis("HSETNX", P + "rev:" + ronda, nombre, "1");
        if (primera !== 1) return res.status(409).json({ error: "ya" });
        return res.status(200).json({ amigo: pares[nombre] });
      }

      if (body.accion === "reiniciar") {
        const vieja = await redis("GET", P + "ronda");
        await redis("SET", P + "ronda", nuevoId());
        if (vieja) {
          await redis("DEL", P + "pares:" + vieja);
          await redis("DEL", P + "rev:" + vieja);
        }
        return res.status(200).json({ ok: true });
      }

      return res.status(400).json({ error: "accion" });
    }

    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "metodo" });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "servidor" });
  }
};
