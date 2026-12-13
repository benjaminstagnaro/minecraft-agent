# Minecraft Agent

Un agente de IA que entra a Minecraft **como un jugador más**. Le hablas por el chat del juego,
en español y con tus palabras, y **Claude** decide qué hacer: observa el mundo, planifica, usa
herramientas reales (caminar, talar, picar, craftear, poner bloques, entregar cosas), revisa el
resultado y sigue hasta terminar o te explica por qué no pudo.

Inspirado en [Voyager](https://voyager.minedojo.org/) (NVIDIA), pero práctico y conversacional:

```
@bot hazme un pico de piedra
@bot córtame ese abeto            (el que estás mirando)
@bot rompe grava hasta que consigas un pedernal
@bot qué hay cerca mío?
@bot construye una casa estilo Miami    (etapa 4)
```

> **Estado:** etapas 1 a 3 de 7 listas y probadas en el juego. Con "hazme un pico de piedra" y el
> inventario vacío, el bot tala un árbol, hace tablones, palos, una mesa y un pico de madera, baja
> a buscar piedra (a una cueva, o cavando una escalera) y te entrega el pico de piedra. Todo en
> ~1 minuto y por menos de US$0,003.

## Cómo funciona

```
Chat de Minecraft ──► Bot (Mineflayer) ──┬─► Comando fijo ("sígueme", "para", "junta 10 troncos")
                                         │
                                         └─► Agente (loop) ◄──► Claude (tool use)
                                                  │
                                                  ▼
                                   Ejecutor de acciones ──► Herramientas
                                   (una a la vez, cancelable,  (juntar, craftear, poner,
                                    con tiempo máximo)          entregar, mirar alrededor...)
```

**El loop del agente** (`src/agent/loop.ts`):

1. **Observar**: tu pedido llega junto con la situación actual: posición, vida, inventario,
   recursos a menos de 16 bloques, dónde estás tú y qué bloque estás mirando.
2. **Pensar**: se manda a Claude con la lista de herramientas (esquemas generados desde zod).
3. **Actuar**: el bot ejecuta la herramienta que pidió Claude.
4. **Revisar**: le devuelve el resultado real, también cuando falla y por qué ("me faltan 2
   palos", "en ese árbol quedan 2 troncos arriba, en 5 209 158").
5. Repite hasta que Claude responde sin pedir herramientas, le dices `@bot para`, o se llega al
   límite de pasos.

Algunos detalles que hacen que se sienta como un compañero y no como un script:

- **Memoria corta por jugador**: entiende "intenta alcanzar los troncos que te faltaron" u "otra vez".
- **Sabe a qué te refieres**: "ese árbol" es el que estás mirando (un rayo desde tus ojos que
  atraviesa las hojas); "aquí" es donde estás tú.
- **Consigue lo que le falta** en vez de pedírtelo: si le pides un pico sin tener nada, va a talar.
- **Honesto**: si algo no se puede (construir una casa, todavía), lo dice. Al chat solo llega su
  respuesta final; su razonamiento queda en el log.
- **Los comandos fijos siguen funcionando sin IA** y sin costo. Si un comando fijo falla por algo
  que se resuelve planificando ("hazme un pico" sin materiales), Claude toma el pedido.

## Seguridad primero

El bot **nunca** debe entrar a un mundo real. Por eso hay tres capas de protección:

1. **Solo localhost**: se niega a conectarse a otro host salvo `ALLOW_REMOTE_SERVER=true`.
2. **Marca en el MOTD**: antes de cada conexión hace _ping_ y exige que el servidor muestre
   `[minecraft-agent]`. Un mundo abierto a LAN o cualquier otro servidor no la tiene.
3. **Anti-hardcore**: si el mundo es hardcore, se desconecta al instante.

El servidor de pruebas solo escucha en `127.0.0.1`. La API key de Anthropic vive en `.env` (fuera de
git), nunca entra a la configuración ni a los logs (hay un test que lo verifica), y **cada tarea
tiene un límite de pasos** (`MAX_STEPS`, 20 por defecto). El log muestra los tokens y el costo de
cada tarea.

## Requisitos

- Node.js 22.12+ (probado con Node 24)
- Java 25+ para el servidor. Si tienes el launcher de Minecraft con una versión 26.x, sirve su
  Java; lo recomendable es **copiarlo** y apuntar `JAVA_PATH` a la copia (si el servidor usa el
  del launcher, el launcher no puede actualizarlo y falla al abrir el juego).
- Minecraft Java Edition **26.1.2** para conectarte tú (ver "Decisiones técnicas").
- Una API key de Anthropic para el modo con IA (sin key, funcionan solo los comandos fijos).

## Puesta en marcha

```bash
npm install
cp .env.example .env                       # pon tu ANTHROPIC_API_KEY y los modelos

npm run server:setup                       # descarga el servidor oficial y lo configura
npm run server:setup -- --acepto-eula      # solo si aceptas el EULA: https://aka.ms/MinecraftEULA
npm run ia:probar                          # verifica la key (una llamada mínima por modelo)
npm run server:start                       # terminal 1: servidor de pruebas
npm run dev                                # terminal 2: el agente
```

Los modelos van en `.env`, no en el código: `MODELO_RAPIDO` (hoy `claude-haiku-5-5`, para las
órdenes) y `MODELO_PLANIFICADOR` (`claude-opus-5-5`, reservado para diseñar construcciones en la
etapa 4).

Después abre Minecraft **26.1.2** → Multijugador → Conexión directa → `localhost` y **háblale
normal**, empezando con `@bot`:

```
@bot hola! qué tienes encima?
@bot córtame ese abeto
@bot ya te di tierra, intenta alcanzar los troncos que te faltaron
@bot hazme un pico de piedra
@bot rompe grava hasta que consigas un pedernal
@bot pásame el pedernal
@bot ponte la espada en la mano
@bot ilumina cerca mío
@bot qué hay cerca mío?
```

Y los comandos fijos (rápidos, sin IA):

| Comando                    | Qué hace                                                                                                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@bot sígueme`             | Te sigue a ~2 bloques, rodeando obstáculos                                                                                                                                                       |
| `@bot ven`                 | Va una vez hasta donde estás y avisa al llegar                                                                                                                                                   |
| `@bot para`                | Se detiene. Si estaba arriba de su andamio, avisa y lo quita; un segundo `para` lo detiene ya                                                                                                    |
| `@bot ayuda`               | Lista los comandos                                                                                                                                                                               |
| `@bot estado`              | Vida, comida, posición e inventario                                                                                                                                                              |
| `@bot junta 10 troncos`    | Tala árboles **naturales** (nunca troncos de tus construcciones) y recoge lo que cae. También: tierra, arena, grava, piedra, carbón o un ID (`oak_log`)                                          |
| `@bot tala este árbol`     | Tala completo el árbol cuyo tronco estás **mirando** (aunque lo mires a través de las hojas), no el más cercano                                                                                  |
| `@bot craftea 4 palos`     | Craftea con lo que tiene. Si hace falta, usa o pone una mesa de crafteo (y la fabrica). Si le falta algo, dice qué. También: tablones, mesa, pico de madera, antorchas, cofre...                 |
| `@bot pon tierra en x y z` | Pone un bloque de su inventario. Acepta coordenadas relativas a ti, como en los comandos: `@bot pon adoquines en ~2 ~ ~`. Explica si no puede (ocupado, sin apoyo, no lo tiene, hay alguien ahí) |

**Una orden nueva reemplaza a la anterior** y `@bot para` detiene todo, también una tarea de Claude.

## Herramientas que usa Claude

| Herramienta                                  | Qué hace                                                                                                                                                                     |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_status`                                 | Vida, comida, posición, inventario                                                                                                                                           |
| `look_around`                                | Recursos (por tipo de árbol, piedra, minerales, agua...), bloques poco comunes (yunques, camas, cofres) y seres cercanos, alrededor del bot o del jugador                    |
| `collect_block`                              | Pica y recoge. Opciones: `tree` (solo ese árbol), `until_item` ("grava hasta un pedernal"). Para piedra y minerales, si no hay a la vista, **cava una escalera** hacia abajo |
| `craft_item`                                 | Craftea en un paso; usa, fabrica o pone una mesa si hace falta                                                                                                               |
| `place_block`                                | Pone un bloque en una posición                                                                                                                                               |
| `go_to` / `come_to_player` / `follow_player` | Moverse                                                                                                                                                                      |
| `give_item`                                  | Camina hasta el jugador y le tira el ítem (y avisa si quedó en el suelo)                                                                                                     |
| `equip_item`                                 | Se pone un ítem en la mano, la mano izquierda o la armadura                                                                                                                  |

Cada herramienta valida sus parámetros con zod, tiene tiempo máximo, se puede cancelar y devuelve
un resultado claro. Nunca deja al bot colgado.

## Scripts

| Script                            | Para qué                                                           |
| --------------------------------- | ------------------------------------------------------------------ |
| `npm run dev`                     | Corre el agente (TypeScript directo con tsx)                       |
| `npm run build` / `npm start`     | Compila a `dist/` y corre la versión compilada                     |
| `npm run check`                   | Tipos + ESLint + Prettier + tests (todo junto)                     |
| `npm test`                        | Tests unitarios (Vitest, 238 tests)                                |
| `npm run ia:probar`               | Verifica la API key con una llamada mínima por modelo              |
| `npm run server:setup`            | Descarga y configura el servidor de pruebas                        |
| `npm run server:start`            | Inicia el servidor (Ctrl+C lo apaga guardando el mundo)            |
| `npm run server:cmd -- <comando>` | Manda un comando por RCON, ej: `npm run server:cmd -- op TuNombre` |
| `npm run smoke:<nombre>`          | **Pruebas end-to-end** contra el servidor real (ver abajo)         |

### Pruebas end-to-end

Las pruebas `smoke:*` corren contra el servidor real. Un segundo bot, "Probador", actúa como
jugador y usa RCON para armar el escenario en el cielo y verificar resultados. Al terminar, todo
se borra. Casi todos los casos salen de cosas que encontré probando en el juego: primero se
reproducen en una prueba (que falla) y después se arreglan.

| Prueba          | Qué verifica                                                                                                                                                                                                                                                | Resultado |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `smoke:follow`  | Seguir al jugador ~80 bloques rodeando un muro, saltando un escalón y esquivando arbustos de bayas (sin perder vida); quedarse quieto tras `para`; llegar tras `ven`; no romper nada                                                                        | 8/8       |
| `smoke:collect` | Juntar troncos terminando cada árbol, sin tocar "señuelos" de construcción; talar abetos altos con andamio sin caerse y sin dejar tierra; talar el árbol que mira el jugador; `para` arriba del andamio avisa al tiro y lo quita (dos veces: se detiene ya) | 15/15     |
| `smoke:craft`   | Tablones, palos, explicar qué falta, fabricar la mesa sin gastar lo del pico, usar la mesa existente; con una mesa a la vista pero inalcanzable, poner una propia                                                                                           | 9/9       |
| `smoke:place`   | Poner bloques (también con coordenadas relativas `~2 ~ ~`), caminar lejos, correrse si está parado ahí, y explicar los casos imposibles                                                                                                                     | 9/9       |
| `smoke:mine`    | Picar piedra a la vista y nunca la enterrada; grava seca y nunca la del fondo de un estanque; salir a respirar si queda bajo el agua; **cavar una escalera** cuando toda la piedra está bajo tierra; salir de un hoyo caminando                             | 9/9       |
| `smoke:agent`   | **Con Claude de verdad** (≈ US$0,01 la corrida): preguntas, "ese abeto", memoria corta, pico desde cero, "qué hay cerca", honestidad, "rompe hasta un pedernal", entregar, equipar y `para` a mitad de una tarea                                            | 11/11     |

## Decisiones técnicas (y bugs encontrados en el camino)

### Etapa 3: el cerebro

- **Loop propio en vez del Tool Runner** del SDK: así cada acción pasa por el mismo ejecutor que
  los comandos fijos (una a la vez, cancelable, con tiempo máximo) y el loop se testea con un
  "Claude de mentira" sin gastar nada (`tests/agentLoop.test.ts`). El system prompt y las
  herramientas usan _prompt caching_: la mayoría de los tokens se leen del caché.
- **Al chat solo va la respuesta final.** Una vez Claude escribió antes de usar una herramienta
  "Probador me pregunta qué tengo; mi inventario está vacío, así que solo respondo", y salió tal
  cual en el juego. Ahora ese texto queda solo en el log.
- **Las herramientas dicen toda la verdad.** Con "córtame ese abeto" Claude pidió 4 troncos; la
  herramienta respondió "Listo" sin avisar que el árbol seguía en pie, y en la orden siguiente
  ("los que te faltaron") el bot taló el bosque entero. Ahora avisa cuántos quedan y dónde. Otra:
  el crafteo decía "hice 2 palos" cuando en realidad le salieron placas de presión.
- **Picar como un jugador.** El servidor deja picar un bloque enterrado con solo estar cerca, y el
  bot lo hacía: los adoquines quedaban atrapados bajo la tierra. Ahora solo pica bloques con una
  cara al aire y sin agua al lado, y si no hay piedra a la vista **cava una escalera** (avanzar 1 y
  bajar 1, nunca en línea recta hacia abajo; se detiene ante agua, lava, cuevas o grava encima) y
  vuelve a subir por ella (`src/tools/stairs.ts`).
- **Casi se ahoga en un lago.** Para el pathfinder nadar cuesta lo mismo que caminar, y al buscar
  grava se fue al fondo de un lago. Ahora rodea el agua al trabajar, y un **reflejo** siempre
  activo nada hacia arriba si queda con la cabeza bajo el agua (`src/bot/reflexes.ts`).
- **Construía con lo que acababa de juntar.** Poner un bloque le costaba al pathfinder lo mismo
  que dar un paso: para salir de una cueva armaba un pilar con los adoquines del pico de piedra.
  Ahora construir cuesta como 8 pasos y nunca usa como andamio lo que está juntando ni los
  ingredientes de lo que va a fabricar.
- **Entregar un ítem.** El bot se gira hacia el jugador y tira el ítem, pero el servidor lo lanzaba
  hacia donde miraba _antes_: mineflayer gira la cabeza localmente y la manda en el tick siguiente.
  Esperar 2 ticks entre mirar y tirar lo arregló.

### Etapas 1 y 2

- **Versión de Minecraft: 26.1.2.** La última release de mineflayer (4.39.0) soporta hasta el
  protocolo 775 (familia 26.1). La 26.3 usa el 777 y todavía no está soportada.
- **Servidor vanilla, no Paper.** Primero usé Paper 26.1.2, pero el bot se quedaba pegado frente a
  cualquier escalón. Midiendo los paquetes descubrí que Paper rechaza ("teletransporta de vuelta")
  cada movimiento en que el bot _toca_ una pared: unas 13 correcciones por segundo. Cada corrección
  le quitaba el `onGround`, así que nunca podía saltar. En el servidor vanilla oficial, la misma
  prueba da **0 correcciones** y el bot pasa el escalón.
- **Bug de mineflayer con hardcore.** En 26.1, `bot.game.hardcore` siempre vale `false`, porque
  mineflayer busca `isHardcore` dentro de `worldState` y el campo viene en la raíz del paquete de
  login. La protección anti-hardcore lee el paquete crudo (ver `src/bot/safety.ts`, con test).
- **Arbustos de bayas.** El bot se pinchaba al cruzar bosques de abeto: su caja (0,6 de ancho)
  **rozaba** el arbusto al doblar junto a él. Solución: un costo extra por pasar al lado de un
  bloque dañino (`src/bot/pathing.ts`). Resultado: 0 daño.
- **Talar sin tocar construcciones.** Minecraft marca con `persistent=true` las hojas que pone un
  jugador. Un tronco solo se tala si tiene hojas **naturales** cerca de su copa.
- **Crafteo poco confiable en mineflayer (26.1).** Los clics de inventario salen sin esperar
  confirmación y chocan con las actualizaciones del servidor (receta a medias, ingredientes
  "atrapados"). `src/tools/craftItem.ts` espera la respuesta tras cada clic, verifica contra el
  inventario real y devuelve lo que quedó en la cuadrícula. Nunca dice "Listo" sin comprobarlo.
- **La caída del abeto.** El bot armó un pilar, se paró sobre el último tronco y lo picó. Ahora
  nunca pica lo que tiene bajo los pies, no se tira desde más de 3 bloques y baja picando su
  propio andamio. Como el pathfinder no avisa cuando pone un bloque, el bot lo detecta escuchando
  los cambios de bloques a su alrededor.
- **Vitest en Windows.** Si la terminal abre la carpeta como `c:\` (minúscula, típico de VS Code),
  Vitest carga su módulo dos veces y todos los tests fallan. `scripts/vitest.mjs` normaliza la ruta.

## Estructura

```
src/
├── index.ts            arranque, protecciones y reconexión automática
├── config.ts           configuración validada con zod
├── logger.ts           logs legibles (y enmascara API keys por si acaso)
├── agent/              el cerebro (etapa 3)
│   ├── agent.ts        pedido del jugador → loop con Claude → respuesta en el chat
│   ├── loop.ts         observar → pensar → actuar → revisar, con límite de pasos
│   ├── prompt.ts       instrucciones fijas + la situación actual de cada pedido
│   ├── memory.ts       memoria corta de la conversación con cada jugador
│   ├── tools.ts        herramientas tal como las ve Claude (zod → JSON Schema)
│   └── pricing.ts      tokens y costo de cada tarea
├── bot/
│   ├── agentBot.ts     conexión, saludo, chat → comandos fijos o Claude
│   ├── commands.ts     parser de comandos fijos ("@bot sígueme", "@bot junta 10 troncos"...)
│   ├── names.ts        nombres en español → bloques e ítems de Minecraft
│   ├── movement.ts     seguir / venir / parar + vigilante anti-atascos
│   ├── pathing.ts      configuración del pathfinder (no romper, esquivar daño y agua)
│   ├── reflexes.ts     reflejos siempre activos (salir a respirar)
│   └── safety.ts       las tres capas de seguridad
└── tools/              herramientas (las usan los comandos fijos y Claude)
    ├── runner.ts       ejecutor: una acción a la vez, validación, tiempo máximo, cancelación
    ├── collectBlock.ts juntar / talar / picar como un jugador
    ├── stairs.ts       cavar una escalera hacia abajo hasta la piedra
    ├── craftItem.ts    craftear (con mesa si hace falta)
    ├── placeBlock.ts   poner un bloque
    ├── giveItem.ts     entregarle algo al jugador
    ├── equipItem.ts    ponerse algo en la mano o la armadura
    ├── lookAround.ts   qué hay cerca
    ├── lookAt.ts       qué bloque está mirando un jugador
    └── ...             goTo, getStatus, goals, placement, registry
scripts/                servidor de pruebas (setup, start, RCON) y pruebas end-to-end
tests/                  tests unitarios
```

## Hoja de ruta

1. ✅ **Base**: el bot entra, saluda y te sigue sin quedarse pegado
2. ✅ **Acciones**: juntar, talar el árbol que miras, craftear y poner bloques (sin IA), probado en el juego
3. ✅ **Cerebro**: Claude con _tool use_, órdenes en lenguaje natural, probado en el juego
4. **Construcción en creativo**: Claude diseña planos y un ejecutor los construye
5. **Survival**: calcula materiales, los junta y construye
6. **Memoria y habilidades**: recuerda lugares y reutiliza secuencias exitosas (estilo Voyager)
7. **Panel web**: razonamiento paso a paso + vista 3D
