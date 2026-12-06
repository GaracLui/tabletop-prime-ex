// Help & FAQ content (R74) — the new-user guide: a five-step "getting
// started" walkthrough plus categorized Q&A, localized (en + es voseo,
// matching the product voice). Follows the legal.ts pattern: long-form
// content lives in a typed module, the view (help-view.tsx) only renders.
//
// Every answer is grounded in what the service ACTUALLY does — the owner-key
// model (src/lib/tournament/auth.ts), the passcode/staff split, pool
// auto-split mechanics (snake/random, R72), the R73 tiebreaker-bounded seat
// swaps, zero cookies (audited R67), the venue screen and print sheets.
// When behavior changes, update BOTH languages.

import type { Lang } from "@/lib/i18n/messages";

/** R106 — the ISO date the help content last materially changed. The sitemap
 *  imports this (src/app/sitemap.ts) so lastmod can never silently drift
 *  behind real edits — the R50-era "static but honest" lastmod rule, now
 *  enforced by construction. Bump when the content changes (both languages). */
export const HELP_UPDATED = "2026-11-30";

/** Icon keys resolved to Lucide components in help-view.tsx (keeps this
 *  module free of React imports). */
export type GuideIcon = "create" | "roster" | "setup" | "rounds" | "share";

export type GuideStep = {
  icon: GuideIcon;
  title: string;
  body: string;
};

export type FaqItem = {
  q: string;
  a: string[];
};

export type FaqCategoryId = "basics" | "running" | "groups" | "access" | "sharing";

export type FaqCategory = {
  id: FaqCategoryId;
  title: string;
  items: FaqItem[];
};

export type HelpContent = {
  title: string;
  intro: string;
  guideSub: string;
  faqSub: string;
  steps: GuideStep[];
  categories: FaqCategory[];
};

const en: HelpContent = {
  title: "Help & FAQ",
  intro:
    "Everything a new organizer needs: how the app flows from empty page to published event, and straight answers about pairing, scores, groups, access and privacy.",
  guideSub: "From empty page to published event in five steps.",
  faqSub: "The questions organizers actually ask, grouped by topic.",
  steps: [
    {
      icon: "create",
      title: "Create the event",
      body: "Name it, pick the game, set rounds and table sizes, choose Swiss or round-robin. An optional bilingual description (English + Spanish) travels with every share preview. Creating it takes seconds — no account needed.",
    },
    {
      icon: "roster",
      title: "Load the roster",
      body: "Add players one by one or paste a whole list. Running groups (‘keys’)? Tag each player with a pool — A, B, C… or custom labels — or let auto-split balance everyone in one shot.",
    },
    {
      icon: "setup",
      title: "Tune scoring & access",
      body: "Scoring rules are configurable per event. Add an organizer passcode so only you pair rounds and confirm scores; hand staff devices a staff code and they can only run the judge-call queue.",
    },
    {
      icon: "rounds",
      title: "Run the rounds",
      body: "Pair, print table slips and QR posters, then confirm each table’s score. Standings, tiebreakers and the round timer update everywhere the moment you confirm — nothing advances silently.",
    },
    {
      icon: "share",
      title: "Publish & share",
      body: "Anyone with the event code or a QR sees the live venue screen — TV, phones, even embedded on a club site. Share links, the recap card and per-pool standings keep everybody posted until the podium.",
    },
  ],
  categories: [
    {
      id: "basics",
      title: "The basics",
      items: [
        {
          q: "What is TableTop Prime?",
          a: [
            "A self-serve operations tool for tabletop tournaments: Swiss and round-robin pairing with rematch avoidance, honest per-table score confirmation, judge calls, live standings and a public venue screen. It runs on any phone, tablet or laptop.",
          ],
        },
        {
          q: "Do I need an account?",
          a: [
            "No. There are no accounts, emails or passwords. Your browser generates a private key for the device, and events you create are listed under “Your events” on it. Keep the event code (and the passcode, if you set one) and you can manage the event from any device.",
          ],
        },
        {
          q: "Which games does it support?",
          a: [
            "Any. The game name, table sizes, number of rounds and scoring rules are all yours to configure — the pairing engine is game-agnostic.",
          ],
        },
        {
          q: "Swiss or round-robin?",
          a: [
            "You choose the format when creating the event. Either way, rematch avoidance and BYE handling are built in: a player who would sit alone gets the BYE and its configured points.",
          ],
        },
      ],
    },
    {
      id: "running",
      title: "Running the event",
      items: [
        {
          q: "How do I pair a round?",
          a: [
            "Open the Rounds tab and press Pair. The default mode avoids rematches while seating players of similar strength. If you prefer zero surprises, choose “Fill tables straight down the standings” — tables then follow the standings order exactly.",
          ],
        },
        {
          q: "What happens when there are ties?",
          a: [
            "Standings are ordered by tiebreakers, not by points alone. Seat swaps that reduce rematches only happen between players who share the same rank, so every table matches what the standings show — even right after a tie.",
            "The standings tab explains exactly how each tie was resolved: open any tie to see the tiebreakers applied.",
          ],
        },
        {
          q: "How do I record results?",
          a: [
            "On the Scoring tab, enter and confirm each table’s result. Confirmed scores feed the standings immediately, and the event cannot finish while any table score is still unconfirmed — no silent drift.",
          ],
        },
        {
          q: "Can players call a judge?",
          a: [
            "Yes. Devices unlocked with a staff code can submit judge calls; the queue in the Judges tab lets you claim them, add notes and resolve them. Everything stays tied to the round it happened in.",
          ],
        },
        {
          q: "What is the round timer?",
          a: [
            "An optional countdown you start per round. Every venue screen reflects it, so players know exactly how much time is left without asking. Pairing a new round or finishing the event clears it.",
          ],
        },
      ],
    },
    {
      id: "groups",
      title: "Groups & pools",
      items: [
        {
          q: "How do I split players into groups (“keys”)?",
          a: [
            "In the Players tab, tag each player with a pool (A, B, C… or custom labels such as “Roja, Azul”), tag a whole batch as you add it, or use Auto-split to distribute everyone into balanced pools at once — snake order (fair) or random.",
          ],
        },
        {
          q: "Do groups run as separate tournaments?",
          a: [
            "Yes. Each pool seats its own tables and crowns its own 1st, 2nd and 3rd. Standings, the recap card and printouts are grouped, and the CSV export includes the group column.",
          ],
        },
        {
          q: "Can I change groups after pairing started?",
          a: [
            "Tagging is just a label until tables are seated — regroup freely before pairing. Once a round is paired, players are seated; changing pools then would rewrite history, so the tag no longer moves seated players.",
          ],
        },
      ],
    },
    {
      id: "access",
      title: "Access, privacy & devices",
      items: [
        {
          q: "Who can change my event?",
          a: [
            "Only organizer tools make changes: pairing, scores, settings. Add a passcode and those tools ask for it; a separate staff code only unlocks the judge-call queue. The venue screen stays public either way.",
          ],
        },
        {
          q: "What does the service know about me?",
          a: [
            "Nothing personal. There are no accounts, no analytics and zero cookies — preferences and the device key live in your browser’s storage, and credentials are stored server-side only as irreversible hashes.",
          ],
        },
        {
          q: "What if I change device or clear the browser?",
          a: [
            "“Your events” follows the device key, so a fresh browser starts with an empty list — but the event itself is safe. Open it by code and enter the organizer passcode to manage it, or restore the whole list: paste the recovery key you saved earlier (landing page or event settings → Recovery key → Restore events). Keep the key somewhere safe — it is the one thing that brings your events back without a passcode.",
          ],
        },
        {
          q: "What exactly is the recovery key?",
          a: [
            "A portable copy of this device's identity, shown as ttp1_… when you claim an event or from Recovery key in settings/landing. The server only ever stores a hash of it, so importing it on a new device simply makes the ownership checks pass — no account, no email, nothing personal involved. Save it once per browser — the claim flow asks you to confirm you did. If you import it, note that the new device adopts it and the old device's list empties unless its own key was saved.",
          ],
        },
        {
          q: "I already created events on two devices — can I merge both lists?",
          a: [
            "Yes — that's what “Bring events from another device” does (Recovery key row on the landing page or in event settings). On the device you want to own everything, paste the OTHER device's recovery key; the events it owns move to this device's list in one step, and this device keeps its own key. It's a move, not a copy: the other device's list empties, and moving them back means doing the same from that device. Use “Restore events” instead when the other device is lost and you want to adopt its key outright.",
          ],
        },
        {
          q: "What is visible before I publish?",
          a: [
            "Unpublished events stay off the venue screen and out of share previews — publishing is one toggle. Deleting an event removes its data, and the CSV export only happens when you ask for it.",
          ],
        },
      ],
    },
    {
      id: "sharing",
      title: "Sharing, screens & printing",
      items: [
        {
          q: "How do players follow the tournament?",
          a: [
            "Give them the event code or any QR: the venue screen shows live standings, the current round and the round timer, refreshed automatically. A link can also highlight one specific table the moment it is scanned.",
          ],
        },
        {
          q: "What can I print?",
          a: [
            "QR posters for the walls, table slips per round, standings sheets, the recap card and the venue sheet — each per pool when the event has groups. Printing uses the browser dialog, so any printer works.",
          ],
        },
        {
          q: "Can I share on WhatsApp or social media?",
          a: [
            "Yes. The share menu builds ready-to-send links, and messengers and social networks preview an event card with the name, game and description in the visitor’s language.",
          ],
        },
        {
          q: "Can I put the venue screen on the club TV or website?",
          a: [
            "Both. Open the venue link full-screen on the TV’s browser, or embed the compact version into your club’s site — same live data, no organizer controls, nothing extra to install.",
          ],
        },
      ],
    },
  ],
};

const es: HelpContent = {
  title: "Ayuda y preguntas frecuentes",
  intro:
    "Todo lo que un organizador nuevo necesita: cómo la app va de página vacía a evento publicado, y respuestas directas sobre emparejamientos, puntajes, grupos, accesos y privacidad.",
  guideSub: "De la página vacía al evento publicado en cinco pasos.",
  faqSub: "Las preguntas que los organizadores realmente hacen, por tema.",
  steps: [
    {
      icon: "create",
      title: "Creá el evento",
      body: "Ponéle nombre, elegí el juego, definí rondas y tamaños de mesa, y elegí suizo o round-robin. Una descripción bilingüe opcional (inglés + español) viaja con cada vista previa al compartir. Crearlo toma segundos — sin necesidad de cuenta.",
    },
    {
      icon: "roster",
      title: "Cargá la lista",
      body: "Sumá jugadores uno por uno o pegá una lista entera. ¿Jugás con grupos (‘llaves’)? Etiquetá a cada jugador con una zona — A, B, C… o etiquetas propias — o dejá que el reparto automático equilibre todo de una.",
    },
    {
      icon: "setup",
      title: "Ajustá puntajes y accesos",
      body: "Las reglas de puntaje se configuran por evento. Agregá un código de organizador para que solo vos emparejes y confirmes puntajes; y a los celulares del staff, entregales un código de staff que solo habilita los reclamos al juez.",
    },
    {
      icon: "rounds",
      title: "Corré las rondas",
      body: "Emparejá, imprimí planillas de mesa y pósters con QR, y confirmá el puntaje de cada mesa. Las posiciones, los desempates y el reloj de ronda se actualizan en todos lados en cuanto confirmás — nada avanza en silencio.",
    },
    {
      icon: "share",
      title: "Publicá y compartí",
      body: "Cualquiera con el código del evento o un QR ve la pantalla del venue en vivo — TV, celulares, hasta embebida en la web del club. Los enlaces para compartir, la tarjeta recap y las posiciones por zona mantienen a todos al tanto hasta el podio.",
    },
  ],
  categories: [
    {
      id: "basics",
      title: "Lo básico",
      items: [
        {
          q: "¿Qué es TableTop Prime?",
          a: [
            "Una herramienta autoservicio para operar torneos de juegos de mesa: emparejamiento suizo y round-robin con evasión de revanchas, confirmación honesta de puntajes por mesa, reclamos al juez, posiciones en vivo y una pantalla de venue pública. Funciona en cualquier celular, tablet o computadora.",
          ],
        },
        {
          q: "¿Necesito una cuenta?",
          a: [
            "No. No hay cuentas, correos ni contraseñas. Tu navegador genera una clave privada para el dispositivo, y los eventos que creás quedan listados en “Eventos” ahí. Conserve el código del evento (y el código, si le pusiste uno) y vas a poder administrarlo desde cualquier dispositivo.",
          ],
        },
        {
          q: "¿Qué juegos soporta?",
          a: [
            "Todos. El nombre del juego, los tamaños de mesa, la cantidad de rondas y las reglas de puntaje los definís vos — el motor de emparejamiento no le importa el juego.",
          ],
        },
        {
          q: "¿Suizo o round-robin?",
          a: [
            "El formato se elige al crear el evento. En ambos casos, la evasión de revanchas y el manejo de BYEs vienen de fábrica: quien quedaría solo recibe el BYE y sus puntos configurados.",
          ],
        },
      ],
    },
    {
      id: "running",
      title: "Correr el evento",
      items: [
        {
          q: "¿Cómo emparejo una ronda?",
          a: [
            "Abrí la pestaña de Rondas y pulsá Emparejar. El modo por defecto evita revanchas sentando a jugadores de fuerza parecida. Si preferís cero sorpresas, elegí “Llenar las mesas en orden de posiciones” — las mesas siguen exactamente el orden de la tabla.",
          ],
        },
        {
          q: "¿Qué pasa cuando hay empates?",
          a: [
            "Las posiciones se ordenan con desempates, no solo con puntos. Los intercambios de asiento que reducen revanchas solo ocurren entre jugadores que comparten el mismo puesto, así que cada mesa coincide con lo que muestra la tabla — incluso recién dado un empate.",
            "La pestaña de posiciones explica exactamente cómo se resolvió cada empate: abrilo y mirá qué desempates se aplicaron.",
          ],
        },
        {
          q: "¿Cómo cargo los resultados?",
          a: [
            "En la pestaña de Puntajes, cargá y confirmá el resultado de cada mesa. Los puntajes confirmados alimentan las posiciones al instante, y el evento no puede finalizar mientras quede un puntaje sin confirmar — nada se desvía en silencio.",
          ],
        },
        {
          q: "¿Pueden los jugadores llamar al juez?",
          a: [
            "Sí. Los dispositivos desbloqueados con código de staff pueden enviar reclamos; la cola en la pestaña de Jueces te permite tomarlos, anotar y resolver. Todo queda atado a la ronda en la que pasó.",
          ],
        },
        {
          q: "¿Qué es el reloj de ronda?",
          a: [
            "Una cuenta regresiva opcional que iniciás por ronda. Cada pantalla del venue la refleja, así que los jugadores saben exactamente cuánto queda sin preguntar. Emparejar una ronda nueva o finalizar el evento la limpia.",
          ],
        },
      ],
    },
    {
      id: "groups",
      title: "Grupos y zonas",
      items: [
        {
          q: "¿Cómo separo a los jugadores en grupos (“llaves”)?",
          a: [
            "En la pestaña de Jugadores, etiquetá a cada jugador con una zona (A, B, C… o etiquetas propias como “Roja, Azul”), etiquetá un lote entero al cargarlo, o usá el reparto automático para equilibrar a todos de una — en serpiente (equitativo) o al azar.",
          ],
        },
        {
          q: "¿Cada grupo corre como un torneo aparte?",
          a: [
            "Sí. Cada zona arma sus propias mesas y consagra su propio 1°, 2° y 3°. Las posiciones, la tarjeta recap y las impresiones van por zona, y el CSV incluye la columna de grupo.",
          ],
        },
        {
          q: "¿Puedo cambiar los grupos después de emparejar?",
          a: [
            "La etiqueta es solo una etiqueta hasta que las mesas están sentadas — reagrupá sin miedo antes de emparejar. Una vez emparejada la ronda, los jugadores ya están sentados: mover zonas reescribiría historia, así que la etiqueta ya no mueve a los sentados.",
          ],
        },
      ],
    },
    {
      id: "access",
      title: "Accesos, privacidad y dispositivos",
      items: [
        {
          q: "¿Quién puede cambiar mi evento?",
          a: [
            "Solo las herramientas de organización hacen cambios: emparejar, puntajes, ajustes. Con un código de organizador, esas herramientas lo piden; un código de staff aparte solo habilita la cola de reclamos al juez. La pantalla del venue queda pública siempre.",
          ],
        },
        {
          q: "¿Qué sabe el servicio de mí?",
          a: [
            "Nada personal. No hay cuentas, ni analíticas, ni cookies — las preferencias y la clave del dispositivo viven en el almacenamiento de tu navegador, y las credenciales se guardan en el servidor solo como hashes irreversibles.",
          ],
        },
        {
          q: "¿Y si cambio de dispositivo o borro el navegador?",
          a: [
            "“Eventos” sigue a la clave del dispositivo, así que un navegador nuevo arranca con la lista vacía — pero el evento en sí está a salvo. Abrilo por código y meté el código de organizador para administrarlo, o restaurá toda la lista: pegá la clave de recuperación que guardaste antes (inicio o ajustes del evento → Clave de recuperación → Restaurar eventos). Guardá la clave en un lugar seguro — es lo único que trae tus eventos de vuelta sin un passcode.",
          ],
        },
        {
          q: "¿Qué es exactamente la clave de recuperación?",
          a: [
            "Una copia portátil de la identidad de este dispositivo, que se muestra como ttp1_… cuando reclamás un evento o desde Clave de recuperación en ajustes/inicio. El servidor solo guarda un hash, así que importarla en un dispositivo nuevo simplemente hace que las verificaciones de propiedad pasen — sin cuenta, sin correo, sin nada personal. Guardala una vez por navegador; el reclamo te pide confirmar que lo hiciste. Si la importás, ojo: el dispositivo nuevo la adopta y la lista del viejo se vacía salvo que hayas guardado su propia clave.",
          ],
        },
        {
          q: "Ya creé eventos en dos dispositivos — ¿puedo unir las dos listas?",
          a: [
            "Sí — para eso está “Traer eventos de otro dispositivo” (fila Clave de recuperación en el inicio o en ajustes del evento). En el dispositivo que querés que tenga todo, pegá la clave de recuperación del OTRO dispositivo; los eventos que tiene se pasan a la lista de este dispositivo en un paso, y este dispositivo conserva su propia clave. Es una mudanza, no una copia: la lista del otro dispositivo queda vacía, y para revertirlo hay que hacer lo mismo desde ese dispositivo. Usá “Restaurar eventos” en cambio cuando el otro dispositivo se perdió y querés adoptar su clave directamente.",
          ],
        },
        {
          q: "¿Qué se ve antes de publicar?",
          a: [
            "Los eventos sin publicar no aparecen en la pantalla del venue ni en las vistas previas al compartir — publicar es un botón. Borrar un evento elimina sus datos, y el CSV solo se genera cuando lo pedís.",
          ],
        },
      ],
    },
    {
      id: "sharing",
      title: "Compartir, pantallas e impresión",
      items: [
        {
          q: "¿Cómo siguen los jugadores el torneo?",
          a: [
            "Dales el código del evento o cualquier QR: la pantalla del venue muestra posiciones en vivo, la ronda actual y el reloj, refrescándose sola. Un enlace también puede destacar una mesa concreta en el momento en que la escanean.",
          ],
        },
        {
          q: "¿Qué puedo imprimir?",
          a: [
            "Pósters con QR para las paredes, planillas de mesa por ronda, hojas de posiciones, la tarjeta recap y la hoja del venue — cada uno por zona si el evento tiene grupos. La impresión usa el diálogo del navegador, así que cualquier impresora sirve.",
          ],
        },
        {
          q: "¿Puedo compartir por WhatsApp o redes?",
          a: [
            "Sí. El menú de compartir arma enlaces listos para enviar, y las redes y mensajerías previsualizan una tarjeta del evento con nombre, juego y descripción en el idioma del visitante.",
          ],
        },
        {
          q: "¿Puedo poner la pantalla del venue en la TV o en la web del club?",
          a: [
            "Ambas cosas. Abrí el enlace del venue a pantalla completa en el navegador de la TV, o embebí la versión compacta en la web de tu club — los mismos datos en vivo, sin controles de organización, sin instalar nada.",
          ],
        },
      ],
    },
  ],
};

export const helpContent: Record<Lang, HelpContent> = { en, es };
