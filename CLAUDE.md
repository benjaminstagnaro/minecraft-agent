# Minecraft Agent: agente de IA que juega y construye en Minecraft

## Quién soy y cómo quiero trabajar

- Soy Benjamín, estudiante de tercer año de Ingeniería en Informática (mención Inteligencia Artificial) en Duoc UC, Chile.
- Este es un proyecto **personal, por gusto**, para mi GitHub y mi LinkedIn. Tiene que ser entretenido de construir y quedar presentable como portafolio.
- **Responde siempre en español**, directo y paso a paso, en lenguaje simple.
- **Tú diriges el proyecto.** Si ves algo que se puede hacer mejor, propónlo y hagámoslo; yo te sigo.
- **Cambios chicos y seguros.** No cambies demasiadas cosas a la vez. Cada etapa debe quedar funcionando antes de pasar a la siguiente.
- **Sé honesto.** Si algo no está probado, dilo. No digas que algo funciona sin haberlo corrido.
- Cuando algo requiera que yo haga una acción (entrar al juego, aceptar algo, crear una cuenta, poner una API key), dímelo explícitamente y espera a que confirme.

## La idea

Un bot que entra a un servidor de Minecraft **como un jugador más** y una IA (Claude) que decide qué hace. Le hablo por el chat del juego en lenguaje natural:

```
@bot sígueme
@bot junta 20 troncos de roble
@bot construye una casa estilo Miami acá
```

y el agente observa el mundo, planifica, usa herramientas (moverse, picar, recolectar, craftear, poner bloques), revisa el resultado y sigue hasta terminar o explicar por qué no pudo.

Inspiración: el paper **Voyager** (NVIDIA), un agente con LLM que aprende a jugar Minecraft. Este proyecto es una versión más práctica y conversacional.

## Reglas importantes (no negociables)

1. **Nunca conectar el bot a mi mundo "Miami extremo".** Es un mundo hardcore vanilla; un bug podría costarme el mundo. El bot vive **solo en un servidor de pruebas local** con un mundo aparte (o una copia).
2. **Secretos fuera de git.** La API key de Anthropic va en `.env`, que está en `.gitignore`. Nunca imprimir ni loguear la key.
3. **Límites de costo de IA.** Cada tarea tiene un máximo de pasos/llamadas al modelo (configurable) y el agente se detiene si lo alcanza. Loguear tokens usados por tarea.
4. **El servidor de pruebas y sus mundos no se suben a GitHub** (`server/` en `.gitignore`).

## Versión de Minecraft (revisar primero)

- Yo juego en **Java Edition 26.3**.
- Mineflayer suele demorar en soportar las versiones nuevas. **Primer paso del proyecto:** revisar qué versiones soporta la última versión de `mineflayer` / `minecraft-data`.
- Si 26.3 no está soportada, el servidor de pruebas usa **la versión más nueva que Mineflayer soporte**, y yo me conecto a ese servidor con el launcher en esa versión. No es problema porque es un mundo aparte.
- Dejar la versión elegida anotada en la sección "Estado actual" de este archivo.

## Stack

| Parte | Tecnología |
|---|---|
| Lenguaje | TypeScript sobre Node.js (LTS) |
| Bot | `mineflayer` + plugins: `mineflayer-pathfinder`, `mineflayer-collectblock`, `mineflayer-tool`, `prismarine-viewer` (vista 3D) |
| IA | API de Claude (SDK oficial `@anthropic-ai/sdk`) con **tool use** |
| Servidor de pruebas | **Vanilla** oficial de Mojang, local, `online-mode=false` para que el bot entre sin cuenta (Paper descartado: rompe el salto de mineflayer, ver "Estado actual") |
| Panel web (etapa avanzada) | Página simple que muestra el razonamiento del agente y la vista 3D |
| Calidad | ESLint + Prettier, tests con Vitest |

Modelos de Claude: usar los actuales; verificar nombres vigentes en https://docs.claude.com antes de fijarlos. Idea: un modelo rápido y barato (tipo Haiku) para órdenes simples y uno más capaz (tipo Sonnet/Opus) para planificar construcciones. El modelo va en `.env`, no en el código.

## Arquitectura

```
Chat de Minecraft ──► Bot (Mineflayer) ──► Agente (loop)
                         ▲                     │
                         │                     ▼
                    Herramientas ◄────── Claude (tool use)
                    (acciones reales)
```

**Loop del agente:**
1. **Observar:** posición, vida/hambre, inventario, bloques y entidades cercanas, hora del día.
2. **Pensar:** enviar la orden + observación a Claude con la lista de herramientas.
3. **Actuar:** ejecutar la herramienta que pidió Claude.
4. **Revisar:** devolver el resultado (éxito o error con detalle) a Claude.
5. Repetir hasta que Claude diga "terminé", se pida cancelar (`@bot para`) o se alcance el límite de pasos.

**Herramientas iniciales (tool use):**
- `get_status()`: posición, vida, hambre, inventario
- `look_around(radius)`: bloques y entidades relevantes cerca
- `go_to(x, y, z)` / `follow_player(name)` / `stop()`
- `mine_block(block_name, count)` / `collect_item(item, count)`
- `craft(item, count)` (usa mesa de crafteo si hace falta)
- `place_block(block, x, y, z)`
- `build_blueprint(blueprint_id, origin)`: ejecuta un plano
- `chat(message)`: responder al jugador

Cada herramienta: valida parámetros, tiene timeout, devuelve un resultado claro en texto/JSON y **nunca deja al bot colgado**.

**Planos de construcción:** Claude genera un JSON con bloques en coordenadas relativas (`[{ "x":0, "y":0, "z":0, "block":"white_concrete" }, ...]`). Un ejecutor determinista los coloca en orden (de abajo hacia arriba, primero estructura y después detalles), maneja andamios y reporta progreso. Validar el plano antes de construir (tamaño máximo, bloques válidos).

## Estructura de carpetas propuesta

```
minecraft-agent/
├── CLAUDE.md
├── README.md
├── .env.example          # ANTHROPIC_API_KEY=, MODELO_RAPIDO=, MODELO_PLANIFICADOR=, MC_HOST=, MC_PORT=, MC_VERSION=, BOT_NAME=, MAX_STEPS=
├── src/
│   ├── index.ts          # arranque
│   ├── bot/              # conexión Mineflayer, plugins, eventos de chat
│   ├── tools/            # una herramienta por archivo + registro
│   ├── agent/            # loop, prompts, memoria, límites
│   ├── building/         # planos, validación y ejecutor
│   └── web/              # panel (etapa avanzada)
├── blueprints/           # planos guardados (JSON)
├── tests/
├── scripts/              # descargar/levantar servidor de pruebas
└── server/               # servidor de pruebas (en .gitignore)
```

## Etapas (cada una termina funcionando)

1. **Base:** proyecto TypeScript, servidor de pruebas levantado, el bot entra y saluda. Comandos fijos: `@bot sígueme`, `@bot para`, `@bot ven`.
   *Listo cuando:* el bot me sigue por el mapa sin quedarse pegado.
2. **Acciones:** herramientas de minar, recolectar, craftear y poner bloques, probadas con comandos fijos (sin IA).
   *Listo cuando:* `@bot junta 10 troncos` funciona solo con código.
3. **Cerebro:** se conecta Claude con tool use y el loop del agente. Órdenes en lenguaje natural.
   *Listo cuando:* entiende pedidos variados y explica en el chat lo que hace o por qué falla.
4. **Construcción en creativo:** Claude genera planos y el ejecutor construye (casa estilo Miami, torre, puente).
   *Listo cuando:* construye 3 estructuras distintas a partir de una frase.
5. **Survival:** antes de construir calcula materiales, los junta/craftea y después construye.
6. **Memoria y habilidades:** recuerda lugares ("mi casa", "la mina") y guarda secuencias exitosas como habilidades reutilizables (estilo Voyager).
7. **Panel web + pulido:** página con el razonamiento paso a paso y vista 3D, README con GIFs, video demo para LinkedIn.

## Entregables de portafolio

- README en español con GIFs/video, diagrama de arquitectura y cómo levantarlo.
- Video demo corto (yo grabo; se edita después).
- Repo público en GitHub con commits ordenados por etapa.

## Convenciones

- Commits en español, estilo `feat(tools): ...`, `fix(agent): ...`.
- Rama por etapa (`etapa-1-base`, etc.) y merge a `main` cuando funciona.
- Código con nombres claros; comentarios en español explicando el "por qué".
- Logs legibles: qué pidió el jugador, qué herramienta se usó, resultado, tokens.

## Estado actual

- [x] Etapa 1: Base: prueba end-to-end `npm run smoke:follow` OK 7/7 (2 corridas) y **probada por Benjamín en el juego** (sígueme/para/ven, perderlo de vista, torre inalcanzable, cruzar el mar, parkour, bayas). Cerrada: merge a `main` y publicada en https://github.com/benjaminstagnaro/minecraft-agent (2026-11-11).
- [x] Etapa 2: Acciones: `estado`, `junta N <bloque>`, `tala este árbol`, `craftea N <ítem>`, `pon <bloque> en x y z`. Pruebas e2e: collect 13/13, craft 8/8, follow 8/8, place 9/9. **Probada por Benjamín en el juego** (3 rondas). Cerrada: merge a `main` y push (2026-11-14).
  - "junta" termina cada árbol (de abajo hacia arriba) antes de pasar a otro y prefiere no romper hojas (reportado por Benjamín en el juego; smoke:collect con 4 robles pegados: 3/3, a lo más 1 árbol a medias).
  - Arreglos tras la 2ª prueba de Benjamín en el juego (2026-11-12), con commit y pruebas e2e OK (collect 10/10, craft 8/8, follow 8/8, place 9/9):
    - Caída al talar un abeto alto: el bot tenía tierra (sobrante de smoke:place), armó un pilar, se paró sobre el último tronco y lo picó (cayó ~6, 3 de vida). Ahora: `GoalDigFrom` (nunca parado encima de lo que pica), `digHazard`, `maxDropDown=3`, y baja picando su propio andamio al terminar cada árbol (no queda atrapado arriba ni deja pilares).
    - Lentitud (15 s por tronco): picaba en el aire (×5 más lento). Ahora espera a pisar suelo (`settle`).
    - Troncos tirados sin recoger (lo vio Benjamín): se para sobre la celda del ítem, no se rinde con los demás, y rompe la hoja de abajo si un ítem quedó sobre la copa.
    - Crafteo: mensaje "me faltan 1 tablones de roble (tengo 2 de 3)" + sugerencia "dime craftea 4 tablones de roble".
  - 3ª prueba de Benjamín en el juego (2026-11-14): abeto alto con tierra ✅, recoge todo ✅, crafteo con el mensaje nuevo ✅. Observó: (a) "para" en medio dejaba la tierra del pilar puesta → ahora baja y la quita aunque lo cancelen (el ejecutor espera esa limpieza antes de la orden siguiente); (b) siempre iba al árbol más cercano → nuevo `@bot tala este árbol` (el que mira el jugador: rayo desde sus ojos que atraviesa hojas, `src/tools/lookAt.ts`; parámetro `tree` en collect_block). `estado` ahora en español. smoke:collect 13/13 (fases 6 y 7 nuevas), craft 8/8, follow 8/8, place 9/9.
  - Benjamín no probó `pon ... x y z`: dice que nadie escribirá coordenadas. De acuerdo: es para que Claude lo use (etapa 3: "pon una antorcha aquí"; etapa 4: planos). Queda cubierto por smoke:place.
  - 4ª prueba (2026-11-14): `tala este árbol` ✅ (8 troncos) y "para" arriba del pilar ✅ (bajó 4 bloques). Un caso dijo "Ese tronco parece de una construcción" (01:32): preguntado a Benjamín qué miraba; si era un árbol normal, revisar `isNaturalLog`. Detalle: dice "Voy a talar ese árbol" antes de validar el tronco.
  - Pendientes menores: "1 palos" (plural con 1); que el bot se defienda o huya de mobs (Benjamín le pegó 1 de vida para probar).
- [x] Etapa 3: Cerebro. **Probada por Benjamín en el juego** (5 rondas; la última: "hazme un pico de piedra" desde cero, con cueva y entrega, en 55 s y US$0,0021). Pruebas e2e: agent 11/11, mine 9/9, craft 9/9, collect 15/15, place 9/9, follow 8/8. Cerrada: README actualizado, merge a `main` y push (2026-12-13). Rama `etapa-3-cerebro`:
  - ✅ API conectada: SDK `@anthropic-ai/sdk` 1.8.0; `.env` con `MODELO_RAPIDO=claude-haiku-5-5`, `MODELO_PLANIFICADOR=claude-opus-5-5` (etapa 4), `MAX_STEPS=12`. `npm run ia:probar` verifica la key (una llamada mínima por modelo). La key nunca entra a la configuración ni a los logs (con test).
  - ✅ Loop manual (no el Tool Runner beta): `src/agent/loop.ts` (testeado con un Claude de mentira), `agent.ts` (cada acción pasa por el ActionRunner), `prompt.ts` (system fijo + observación con lo que mira el jugador), `tools.ts` (zod → JSON Schema). Herramientas: get_status, look_around, collect_block, craft_item, place_block, come_to_player, follow_player.
  - ✅ Chat: lo que no es comando fijo va a Claude, y también los comandos fijos que no entienden su objeto. Respuestas largas en varios mensajes.
  - ✅ smoke:agent 5/5 con la API real (≈ US$0,002 la corrida). Regresión con IA activa: craft 8/8, place 9/9, follow 8/8, collect 13/13 (0 llamadas a Claude).
  - 1ª prueba de Benjamín con lenguaje natural (2026-11-14), arreglado y reproducido en smoke:agent (8/8): comandos fijos que fallan pasan a Claude ("hazme un pico" sin nada), memoria corta por jugador (`src/agent/memory.ts`), freno si rompe 4 bloques sin ganancia (hojas sin tijeras), nunca picar suelo con >3 de aire debajo (`digHazard` 'hole'), look_around alrededor del jugador + bloques poco comunes, `go_to`. Le gustó: antorchas con "ilumina cerca mío", que usara el hacha solo.
  - Retomado el 2026-12-11 (tras ~1 mes): smoke:agent había bajado a 6/8. Causa: Claude pidió `count: 4` con `tree`, la herramienta respondió "Listo" sin avisar que el árbol seguía en pie, y en la orden siguiente ("los que te faltaron") taló los 3 árboles; sin árboles, fallaban "hazme un pico" y "para". Arreglos: collect_block avisa "en ese árbol quedan N (uno en x y z)"; la descripción de `tree` dice count 64 = árbol completo y que para retomar hay que pasar `tree`; la situación de cada pedido incluye los recursos a menos de 16 bloques (con el inventario vacío le pedía madera al jugador en vez de talar); regla "consigue tú los materiales, pero no fabriques cosas de más" (sin la 2ª parte hizo tablones sin que se los pidieran); "tablones de cualquier madera" en vez de "de roble" cuando la receta acepta cualquiera. smoke:agent 8/8 con el prompt final (y 8/8 con el anterior), craft 8/8, collect 13/13, place 9/9, follow 8/8.
  - En otra corrida Claude escribió su razonamiento en el chat ("Probador me pregunta qué tengo; ... así que solo respondo"): el texto que acompaña a una herramienta se mandaba tal cual. Ahora al chat va solo la respuesta final; lo demás queda en el log ("Claude (no va al chat): ..."). El prompt le pide no escribir antes de una herramienta. Se perdieron los avisos tipo "Voy a talar ese abeto" (aceptado por Benjamín). smoke:agent 8/8 dos veces seguidas.
  - Regresión de comandos fijos: correrla con la IA apagada (`ANTHROPIC_API_KEY= node --import tsx src/index.ts`; la variable vacía tiene prioridad sobre .env).
  - 2ª prueba de Benjamín (2026-12-11): árboles ✅, pico de piedra ✅ (cadena completa al primer intento), mesa/antorchas ✅. Encontró: (a) picaba piedra ENTERRADA y los adoquines quedaban atrapados; (b) con grava en un lago se fue al fondo, se inundó y casi se ahoga (daño 5 veces seguidas tras "para"); (c) "hasta encontrar un pedernal" no se puede expresar (pidió 10 gravas y siguió); (d) "para" tardó 12 s y no avisó; (e) faltan herramientas para entregar un ítem y ponérselo en la mano. Causa de (a) y parte de (b): la regla "termina el árbol de abajo hacia arriba" se aplicaba a CUALQUIER bloque (la "veta" entera, eligiendo los más bajos). Arreglado: esa regla solo para troncos; para lo demás, solo bloques a la vista y sin agua/lava al lado (`exposure`, filtrado en `findBlocks` con `useExtraInfo`), y al trabajar el pathfinder rodea el agua (`waterPenalty`: nadar le costaba lo mismo que caminar). `npm run smoke:mine` lo reproduce (0/5 antes, 5/5 después). Reflejo anti-ahogo (`src/bot/reflexes.ts`): con la cabeza bajo el agua y sin que el pathfinder lo mueva, aprieta saltar (nada hacia arriba); el pathfinder ya nada solo al seguir una ruta. Fase C de smoke:mine (al fondo de un pozo de 6, sin tarea): sin reflejo aire -19/300 y pierde vida; con reflejo aire mínimo 274/300. "Para" inmediato: avisa al tiro ("Paro: primero quito el andamio...", 3 ms), en el agua no espera "tocar suelo" (esa era la demora de 12 s), y un 2º "para" corta la limpieza (`ToolContext.forceStop`; queda arriba del pilar). smoke:collect fases 7 y 8 (15/15). "Hasta tener X": `until_item` en collect_block (smoke:agent fase 9). Arreglado de paso: craft_item decía "hice 2 palos" cuando Claude mezcló ítems y salieron placas de presión (ahora el mensaje usa lo que de verdad salió de la receta). Herramientas nuevas `give_item` (camina a 1 bloque, mira a los pies, espera 2 ticks a que el servidor reciba la mirada antes de tirar —si no, el ítem salía hacia donde miraba antes—, se aleja para no recogerlo él mismo y avisa si quedó en el suelo) y `equip_item` (mano, mano izquierda o armadura); smoke:agent fases 10 y 11 (11/11). Claude ya entrega por su cuenta ("hazme un pico" → te lo pasa). Limitación conocida: justo después de poner una mesa de crafteo, a veces el pathfinder da "No path" desde donde quedó y la entrega falla (lo dice con honestidad). El razonamiento se filtró 1 vez en la respuesta final (~1 de 10 corridas; ver AL RETOMAR).
  - 3ª prueba de Benjamín (2026-12-12): grava hasta un pedernal ✅, entregar ✅, anti-ahogo ✅, "para"/"para" en el andamio ✅. "Hazme un pico de piedra" ✗: veía piedra con una cara al aire (cueva/pared) pero no llegaba, y no había otra. Benjamín: "casi siempre el jugador pica bajo tierra". Hecho: escalera hacia abajo (`src/tools/stairs.ts`): si no hay piedra/minerales alcanzables, `collect_block` elige la dirección que llega antes a lo buscado sin peligros y cava escalones (avanzar 1 y bajar 1, 3 bloques despejados; nunca en línea recta hacia abajo). Se detiene con agua/lava al lado, hueco o cueva debajo, grava/arena encima, o algo que no es terreno natural. Lo picado cae en el escalón y lo recoge al pisarlo; al final sube por la misma escalera. smoke:mine fase D (terreno plano, piedra solo enterrada): 8/8 dos veces. Las pruebas ahora avisan si el probador se desconecta (antes la prueba "se cortaba" sin resumen).
  - 4ª prueba de Benjamín (2026-12-13), "hazme un pico de piedra": fue a una cueva cercana, juntó 3 adoquines y para volver a la mesa armó un pilar CON ESOS ADOQUINES (el pathfinder: `placeCost` = 1, construir costaba como un paso); volver a la mesa (a 8 bloques, pero lejos desde la cueva) tardó >20 s dos veces, y se acabaron los 12 pasos. Arreglos: `PLACE_COST` = 8 en todos los movimientos (solo construye si no hay camino razonable); `keepFromScaffolding`: nunca usa como andamio lo que está juntando ni los ingredientes de lo que va a fabricar; si no llega a la mesa que ve, pone una propia (`ensureCraftingTable(..., ignoreNearby)`); `MAX_STEPS` 12 → 20 (la tarea entera costó US$0,0024). Pruebas nuevas: smoke:mine fase E (hoyo de 3 con escalera y 8 adoquines, "ven": antes salía en pilar gastando 2, ahora camina) y smoke:craft fase 7 (mesa inalcanzable sobre un pilar). mine 9/9, craft 9/9, collect 15/15, place 9/9, agent 11/11. La fase C (anti-ahogo) falló una vez porque en un bioma frío se congeló el pozo y el bot chocaba con el hielo: la prueba pone luz en el borde (el hielo no se forma con luz ≥ 10).
  - Push: `git push` normal se traba (Git Credential Manager espera una ventana). Usar `git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push`.
  - **AL RETOMAR:** (1) Prueba de Benjamín en el juego: repetir "hazme un pico de piedra" (cueva o escalera), "ponte X en la mano" y "pásame X". (1b) smoke:follow falla en la zona sobre (2, 187) (el probador no completa D→A), también con el código anterior; en (-26, 169) pasa 8/8: investigar qué tiene esa zona. (1c) Ahogarse bajo un lago congelado: el reflejo nada hacia arriba pero no rompe el hielo. (2) Razonamiento filtrado en la respuesta final (~1/10): "Probador me pregunta qué tengo; ... así que solo respondo"; ideas: pensamiento extendido para Haiku o un filtro. (3) `give_item` justo después de poner una mesa: "No path" desde donde quedó. (4) Puertas: el pathfinder NO sabe pasar puertas (su `canOpenDoors` solo abre portones de cerca, y trata toda puerta como sólida aunque esté abierta); idea: marcar puertas de madera como transitables al planificar y abrir las cerradas al acercarse. (5) README y merge de la etapa 3 a `main`. (6) Opcional: actualizar `@anthropic-ai/sdk` (1.8.0 → 1.20.0) con una prueba.
  - Sin herramienta todavía (Claude lo explica bien): esquilar/usar ítems en entidades, huevos de spawn, color de la lana, hornos (etapa 5), pelear.
  - Iterar rápido las fases de árboles altos (5 a 7): `npm run smoke:collect -- --solo-alto`. Logs de depuración: iniciar el agente con `LOG_LEVEL=debug`.
- Versión del servidor de pruebas: **vanilla 26.1.2** (protocolo 775). Benjamín se conecta con el launcher en **26.1.2**.
  - mineflayer 4.39.0 (última release, sep 2026) llega hasta 26.1.x; 26.3 (protocolo 777) no está soportada.
  - Java 25: el servidor usa una COPIA del Java del launcher en `server/java` (`JAVA_PATH` en `.env`). Si usa el del launcher mismo, el launcher no puede actualizarlo mientras el servidor corre y falla al abrir el juego ("No se pudo borrar extnet.dll"). El `java` del PATH es Java 8.

### Hallazgos técnicos (no repetir la investigación)

- **Paper 26.1.2 no sirve con mineflayer**: corrige ("teletransporta de vuelta") cada movimiento en que el bot toca una pared (~13/s); eso borra el `onGround` y el bot no puede saltar escalones. En vanilla: 0 correcciones. Medido con un bot de diagnóstico y el evento `forcedMove`.
- Descartado como causa: el paquete `tick_end` (mineflayer no lo envía; necesario recién en 26.3, ya arreglado en mineflayer master, PR #4137) y el flag `hasHorizontalCollision`. Ninguno cambió nada en 26.1.
- `bot.game.hardcore` es siempre `false` en 26.1 (bug de mineflayer): la protección lee `isHardcore` del paquete de login crudo.
- Bloques atravesables dañinos (`sweet_berry_bush`, `wither_rose`, `powder_snow`, `soul_fire`): no basta con `blocksToAvoid`, porque el bot los roza con su caja de 0,6 al doblar. Se usa además un costo por casilla vecina (`exclusionAreasStep`, `src/bot/pathing.ts`). La prueba e2e mide la vida del agente por RCON.
- `GoalLookAtBlock` del pathfinder exige línea de visión con el mundo actual: con árboles de hojas bajas da "No path" intermitente. Usar `GoalWithinReach` (`src/tools/goals.ts`): el servidor solo exige distancia para picar.
- Crafteo con mineflayer en 26.1: los clics salen sin esperar confirmación y chocan con las actualizaciones de `stateId` del servidor (receta a medias, ingredientes atrapados en la cuadrícula 2x2). `craftItem.ts` espera respuesta tras cada clic, sincroniza con `_syncWindow`, vacía la cuadrícula (`close_window` 0) y verifica contra el inventario real. Issue relacionado abierto: mineflayer #4161 (`set_player_inventory` mal mapeado).
- Al editar archivos con scripts de Node, usar `split/join` y no `String.replace` con texto que tenga `$`: en el reemplazo, `` $` `` inserta "todo lo anterior" (rompió `commands.ts` una vez).
- Esos scripts de edición (heredoc → template literal) pierden las barras invertidas: `/(\d+)/` quedó `/(d+)/` y `\s+` quedó `s+` (2 veces). Para código con regex, usar la herramienta Edit directo.
- `bot.world.raycast` (prismarine-world): los tipos dicen que devuelve `{x, y, z, face}` y que el filtro recibe 1 argumento, pero con filtro devuelve el bloque completo (con `position`). Ver `src/tools/lookAt.ts`. Los jugadores mandan su giro de cabeza (`entity.headYaw`) y `pitch`.
- Al probar "para" sobre el andamio, esperar a que el bot esté PARADO arriba (pies a altura entera): a mitad del salto aún no pone el bloque y la prueba pasa sin ejercitar nada.
- `tsx -e` con imports `.ts` falla en silencio en este equipo: para scripts temporales, usar un archivo en `scripts/`.
- Para buscar procesos del agente, filtrar por `src[/\]index.ts` en la línea de comando (NO por `minecraft-agent`: `node --import tsx src/index.ts` no incluye la carpeta y el filtro no lo ve).
- Picar en el aire es 5 veces más lento (regla de Minecraft; `bot.digTime` lo refleja). `pathfinder.stop()` NO frena en seco: termina el movimiento en curso (ej: saltar y poner un bloque del pilar), que se cruza con lo siguiente. Antes de picar: esperar `!isMoving() && !isBuilding() && onGround`.
- `GoalNear` del pathfinder trabaja con celdas enteras: "a 1 bloque" puede dejar al bot a 1,6 del ítem, fuera del radio de recogida. Para recoger, pararse sobre la celda del ítem (rango 0).
- El pathfinder arma pilares con tierra/adoquín si los tiene (`movements.scafoldingBlocks`, así, con una "f"). No avisa cuando pone un bloque: `collectBlock.ts` lo detecta con `blockUpdate` cerca del bot.
- Windows: detener un proceso `npm run ...` deja vivo al hijo `node`. Revisar procesos huérfanos (dos agentes con el mismo nombre se expulsan mutuamente; el agente ahora detecta `duplicate_login` y no reintenta).
