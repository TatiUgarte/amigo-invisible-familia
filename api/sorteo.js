// Función serverless para Vercel. El sorteo se genera y se guarda en el servidor
// (Redis de Upstash), así que el navegador nunca recibe la asignación completa:
// solo el resultado de la persona que lo revela.
//
// Cada persona elige un PIN de 4 números al revelar. Con su nombre y su PIN puede volver
// a ver su resultado desde cualquier celular. Los intentos fallidos se limitan.
// El reinicio del sorteo pide una clave (variable de entorno CLAVE_REINICIO en Vercel).
const crypto = require("crypto");

const NOMBRES = ["Juan", "Lu", "Yaya", "Alicia", "Tati"];
// Personas que viven juntas: no pueden tocarse entre sí (en ninguna dirección).
const HOGARES = [
  ["Juan", "Lu"],
  ["Alicia", "Yaya"],
];

const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const CLAVE_REINICIO = process.env.CLAVE_REINICIO || "";
const P = "amigo-invisible:";
const MAX_FALLOS = 5;          // intentos fallidos permitidos...
const BLOQUEO_SEG = 15 * 60;   // ...antes de bloquear por 15 minutos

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

function hashPin(ronda, nombre, pin) {
  return crypto.createHash("sha256").update(ronda + "|" + nombre + "|" + pin).digest("hex");
}

// Comparación en tiempo constante (se comparan los hashes, que tienen el mismo largo).
function iguales(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

// Límite de intentos. Cada intento reserva su lugar con INCR (atómico) ANTES de verificar,
// así una ráfaga de intentos en paralelo no puede pasar de MAX_FALLOS verificaciones.
// Si el intento es correcto, el contador se borra. La ventana de 15 minutos no se renueva
// con cada intento, para que nadie pueda dejar bloqueado a otro de forma indefinida.
async function tomarIntento(clave) {
  const n = await redis("INCR", clave);
  const ttl = await redis("TTL", clave);
  if (ttl < 0) await redis("EXPIRE", clave, BLOQUEO_SEG);
  return n;
}
async function minutosBloqueo(clave) {
  const ttl = await redis("TTL", clave);
  return Math.max(1, Math.ceil((ttl > 0 ? ttl : BLOQUEO_SEG) / 60));
}

async function leerPares(ronda) {
  let pares = await redis("GET", P + "pares:" + ronda);
  if (!pares) throw new Error("sin_pares");
  return typeof pares === "string" ? JSON.parse(pares) : pares;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (!REDIS_URL || !REDIS_TOKEN) return res.status(500).json({ error: "sin_base" });

  try {
    if (req.method === "GET") {
      const ronda = await rondaActual();
      const rev = (await redis("HKEYS", P + "rev:" + ronda)) || [];
      return res.status(200).json({
        nombres: NOMBRES,
        reveladas: rev.filter((n) => NOMBRES.includes(n)),
        reinicioHabilitado: Boolean(CLAVE_REINICIO),
      });
    }

    if (req.method === "POST") {
      let body = req.body || {};
      if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }

      if (body.accion === "revelar") {
        const nombre = body.nombre;
        const pin = String(body.pin == null ? "" : body.pin);
        if (!NOMBRES.includes(nombre)) return res.status(400).json({ error: "nombre" });
        if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: "pin" });
        const ronda = await rondaActual();
        const kPares = P + "pares:" + ronda;
        let pares = await redis("GET", kPares);
        if (!pares) {
          // SET NX: si dos personas llegan a la vez, gana un solo sorteo.
          await redis("SET", kPares, JSON.stringify(sortear()), "NX");
          pares = await redis("GET", kPares);
        }
        pares = typeof pares === "string" ? JSON.parse(pares) : pares;
        // HSETNX es atómico: solo la primera revelación de ese nombre devuelve 1, y en ese
        // mismo paso queda guardado el PIN (si se corta la conexión, se puede volver a ver).
        const primera = await redis("HSETNX", P + "rev:" + ronda, nombre, hashPin(ronda, nombre, pin));
        if (primera !== 1) return res.status(409).json({ error: "ya" });
        return res.status(200).json({ amigo: pares[nombre] });
      }

      if (body.accion === "ver") {
        const nombre = body.nombre;
        const pin = String(body.pin == null ? "" : body.pin);
        if (!NOMBRES.includes(nombre)) return res.status(400).json({ error: "nombre" });
        if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: "pin" });
        const ronda = await rondaActual();
        const kFallos = P + "fallos:" + ronda + ":" + nombre;
        const guardado = await redis("HGET", P + "rev:" + ronda, nombre);
        if (!guardado) return res.status(404).json({ error: "no_revelo" });
        // "1" = se reveló con la versión anterior, sin PIN: no hay forma de verificar quién es.
        if (guardado === "1") return res.status(409).json({ error: "sin_pin" });
        const intento = await tomarIntento(kFallos);
        if (intento > MAX_FALLOS) {
          return res.status(429).json({ error: "bloqueado", minutos: await minutosBloqueo(kFallos) });
        }
        if (!iguales(guardado, hashPin(ronda, nombre, pin))) {
          return res.status(403).json({ error: "pin_incorrecto", restantes: MAX_FALLOS - intento });
        }
        await redis("DEL", kFallos);
        const pares = await leerPares(ronda);
        return res.status(200).json({ amigo: pares[nombre] });
      }

      if (body.accion === "reiniciar") {
        if (!CLAVE_REINICIO) return res.status(403).json({ error: "reinicio_deshabilitado" });
        const kFallos = P + "fallos:reinicio";
        const intento = await tomarIntento(kFallos);
        if (intento > MAX_FALLOS) {
          return res.status(429).json({ error: "bloqueado", minutos: await minutosBloqueo(kFallos) });
        }
        if (!iguales(String(body.clave == null ? "" : body.clave), CLAVE_REINICIO)) {
          return res.status(403).json({ error: "clave_incorrecta", restantes: MAX_FALLOS - intento });
        }
        await redis("DEL", kFallos);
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
