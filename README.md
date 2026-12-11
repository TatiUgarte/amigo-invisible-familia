# Amigo Invisible 🎁

Página web simple y responsive para sortear un Amigo Invisible entre cinco personas (Juan, Lu, Yaya, Alicia y Tati). Cada persona elige su nombre, toca un botón y descubre en privado a quién le toca regalar.

## Cómo funciona

- El sorteo se genera una sola vez, completo, cuando se revela el primer resultado. Nadie se asigna a sí mismo y cada persona recibe un destinatario distinto.
- Cada nombre se puede revelar una sola vez. Un indicador muestra cuántas personas ya participaron.
- El botón "Reiniciar sorteo" borra la asignación y empieza uno nuevo.

## Importante

La asignación se guarda en la base de datos compartida de un artifact de Claude (`window.claude.use("db")`). Por eso `index.html` solo guarda y comparte el sorteo cuando se publica como artifact en claude.ai. Abierto desde GitHub Pages o como archivo local muestra la pantalla pero no puede guardar nada. Para usarlo en otro hosting hay que reemplazar las llamadas a `db` por otro backend (por ejemplo Firebase o Supabase).

## Personalizar

Los participantes están en la constante `NAMES` al comienzo del script de `index.html`.
