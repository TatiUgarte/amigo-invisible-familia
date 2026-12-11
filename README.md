# Amigo Invisible 🎁

Página simple y responsive para sortear un Amigo Invisible entre cinco personas (Juan, Lu, Yaya, Alicia y Tati). Cada persona elige su nombre, toca un botón y descubre en privado a quién le toca regalar.

## Cómo funciona

- El sorteo se genera una sola vez, completo, en el servidor (`api/sorteo.js`), cuando alguien revela su resultado. El navegador solo recibe el resultado de la persona que lo pide, nunca la asignación completa.
- Nadie se asigna a sí mismo, y quienes viven juntos no se tocan entre sí: **Juan ↔ Lu** y **Alicia ↔ Yaya** (en ninguna dirección).
- Cada nombre se puede revelar una sola vez, desde cualquier dispositivo. Un indicador muestra cuántas personas ya participaron.
- "Reiniciar sorteo" borra la asignación y empieza uno nuevo.

## Publicar en Vercel

1. Importá este repo en Vercel (New Project). No hace falta configurar nada más: `index.html` se sirve como sitio y `api/sorteo.js` como función.
2. En el proyecto, andá a **Storage**, creá una base **Redis de Upstash** (hay plan gratuito) y conectala al proyecto. Vercel agrega solo las variables de entorno (`KV_REST_API_URL` y `KV_REST_API_TOKEN`, o `UPSTASH_REDIS_REST_URL` y `UPSTASH_REDIS_REST_TOKEN`; la función acepta ambos pares).
3. Volvé a desplegar (Redeploy) para que la función lea las variables.

Mientras no esté conectada la base, la página muestra "El sorteo todavía no está configurado en el servidor".

## Personalizar

Los participantes y las parejas que no pueden tocarse están al comienzo de `api/sorteo.js`, en `NOMBRES` y `HOGARES`.
