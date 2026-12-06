// Legal documents — Terms of Service & Privacy Policy, localized (en + es
// voseo, matching the product voice). Content deliberately mirrors what the
// service ACTUALLY does (see src/lib/tournament/auth.ts for the source of
// truth on credentials: owner key = client-side CSPRNG stored server-side
// only as SHA-256; passcodes & staff codes = scrypt + salt):
// - no accounts, no analytics, no ad/tracking cookies;
// - ZERO cookies set at all (audited R67: the shadcn sidebar cookie path
//   never mounts — everything lives in Web Storage: localStorage for
//   preferences + owner key, sessionStorage for passcode/staff secrets);
// - event codes are the public sharing mechanism (venue screen by code);
// - deleting an event removes its data; CSV export is on-demand.
//
// These are plain-language summaries, not exhaustive legal boilerplate —
// the docs render inside LegalDialog (footer links), so keep sections
// short enough to scan. When behavior changes (e.g. analytics get added),
// update BOTH languages and bump the `updated` date.

import type { Lang } from "@/lib/i18n/messages";

/** R106 — the ISO date the legal documents last materially changed. The
 *  sitemap imports this (src/app/sitemap.ts) so lastmod is derived from the
 *  same fact as the `updated` display strings below — keep both in sync when
 *  a document changes (the display strings stay human-formatted per lang). */
export const LEGAL_UPDATED = "2026-10-05";

/** Which document to show — shared by the footer triggers and the dialog. */
export type LegalKind = "terms" | "privacy";

export type LegalSection = {
  heading: string;
  body: string[];
};

export type LegalDoc = {
  title: string;
  updated: string;
  intro: string;
  sections: LegalSection[];
};

const enTerms: LegalDoc = {
  title: "Terms of Service",
  updated: "October 5, 2026",
  intro:
    "TableTop Prime is a self-serve tool for organizing tabletop tournaments: pairing, score confirmation, judge calls and standings. These terms apply when you use it.",
  sections: [
    {
      heading: "Acceptance",
      body: ["By using the service you accept these terms. If you don't agree with them, don't use it."],
    },
    {
      heading: "The service",
      body: [
        "It is provided free of charge, as is, and its features may change, improve or pause. There is no paid tier and no support desk — the tool stands on its own.",
      ],
    },
    {
      heading: "Your responsibilities",
      body: [
        "Use it lawfully. Only enter data you have the right to process — including the real names of players, staff and judges — and make sure someone in your event can answer for it.",
        "Safeguard your owner key, passcodes and staff codes: whoever holds them can manage and delete your events.",
      ],
    },
    {
      heading: "Acceptable use",
      body: [
        "Don't overload the service, automate requests against it, probe other people's events, or store unlawful content. Abuse may be rate-limited or refused.",
      ],
    },
    {
      heading: "Availability and your data",
      body: [
        "No warranty of uninterrupted or error-free operation. Keep your own records: export the CSV of your standings at the moments that matter. Deleting an event is permanent.",
      ],
    },
    {
      heading: "Limitation of liability",
      body: [
        "To the extent permitted by law, the maintainer is not liable for lost tournament data, scheduling disputes, or damages arising from the use of the service.",
      ],
    },
    {
      heading: "Changes to these terms",
      body: [
        "These terms may change; the current version lives here with a fresh date. Continuing to use the service after a change means you accept it.",
      ],
    },
  ],
};

const enPrivacy: LegalDoc = {
  title: "Privacy Policy",
  updated: "October 5, 2026",
  intro:
    "This policy describes, in plain language, what TableTop Prime stores, what never leaves your browser, and what happens when you delete something. No accounts, no ads, no trackers — here is the whole picture.",
  sections: [
    {
      heading: "What we store",
      body: [
        "The data your event needs to run: event name, game and description; player names and rosters; pairings; submitted and confirmed scores; judge calls with their notes; staff names and roles; and operational timestamps. Nothing beyond that.",
      ],
    },
    {
      heading: "Your owner key",
      body: [
        "The first time you open the app, your browser generates a random owner key. It stays in your browser's local storage and is sent only to identify your device when you manage events. The server stores just a SHA-256 hash of it — never the key itself.",
        "Clearing your browser storage forgets it permanently; there is no recovery, by design.",
      ],
    },
    {
      heading: "Passcodes and staff codes",
      body: [
        "Organizer passcodes and personal staff codes are hashed with scrypt and a unique salt before storage, and verification is rate-limited. We can't read them back to you — they are shown only when created, and resetting one invalidates the old value.",
      ],
    },
    {
      heading: "Cookies and local storage",
      body: [
        "This site sets no cookies at all — none for analytics, none for advertising, not even for interface state. We load no third-party trackers either. Everything the app remembers lives in your browser's own storage: local storage keeps your preferences (language, theme, recent join codes, venue display options, organizer presets) and your owner key, while session storage keeps temporary secrets like your passcode — and it vanishes when you close the tab.",
        "You can clear all of it from your browser at any time; the app keeps working (the owner key has the recovery caveat above).",
      ],
    },
    {
      heading: "Public by design",
      body: [
        "An event code is the sharing mechanism: anyone who has it can open the venue screen. Standings and results appear there only while you keep them published. Treat codes like a printed schedule pinned to a wall.",
      ],
    },
    {
      heading: "Retention and deletion",
      body: [
        "Event data lives only while the event exists. Deleting an event removes its data; nothing is archived or kept behind. CSV exports are generated on demand, for you, at the moment you request them.",
      ],
    },
    {
      heading: "Sharing",
      body: [
        "We don't sell, rent or share your information with advertisers or data brokers. There are no third-party processors beyond the hosting that runs the service itself.",
      ],
    },
    {
      heading: "Security",
      body: [
        "Credentials are hashed, verification is rate-limited, and staff grants are role-scoped so judges can work calls without holding the organizer passcode. No system is perfectly secure; we design so that a leak of stored data does not expose usable secrets.",
      ],
    },
    {
      heading: "Changes",
      body: [
        "If this policy changes, the new version is posted here with a fresh “last updated” date. Questions about a specific event are best answered by its organizer — this is a self-serve tool.",
      ],
    },
  ],
};

const esTerms: LegalDoc = {
  title: "Términos del servicio",
  updated: "5 de octubre de 2026",
  intro:
    "TableTop Prime es una herramienta autoservicio para organizar torneos de juegos de mesa: emparejamientos, confirmación de puntajes, llamadas al juez y posiciones. Estos términos aplican cuando la usás.",
  sections: [
    {
      heading: "Aceptación",
      body: ["Al usar el servicio aceptás estos términos. Si no estás de acuerdo, no lo uses."],
    },
    {
      heading: "El servicio",
      body: [
        "Se ofrece gratis, tal cual es, y sus funciones pueden cambiar, mejorar o pausarse. No hay plan pago ni mesa de soporte — la herramienta se sostiene sola.",
      ],
    },
    {
      heading: "Tus responsabilidades",
      body: [
        "Usala de forma lícita. Cargá solo datos que tengas derecho a tratar — incluidos los nombres reales de jugadores, staff y jueces — y asegurate de que alguien de tu evento pueda responder por ellos.",
        "Custodiá tu clave de propietario, contraseñas y códigos de staff: quien los tenga puede gestionar y borrar tus eventos.",
      ],
    },
    {
      heading: "Uso aceptable",
      body: [
        "No satures el servicio, no automatices pedidos contra él, no sondees eventos ajenos ni guardes contenido ilícito. El abuso puede recibir límites de tasa o ser rechazado.",
      ],
    },
    {
      heading: "Disponibilidad y tus datos",
      body: [
        "No hay garantía de funcionamiento ininterrumpido o sin errores. Guardá tus propios registros: exportá el CSV de posiciones en los momentos importantes. Borrar un evento es permanente.",
      ],
    },
    {
      heading: "Límite de responsabilidad",
      body: [
        "En la medida permitida por la ley, quien mantiene el servicio no responde por datos de torneo perdidos, disputas de programación ni daños derivados del uso del servicio.",
      ],
    },
    {
      heading: "Cambios de estos términos",
      body: [
        "Estos términos pueden cambiar; la versión vigente vive acá con fecha actualizada. Seguir usando el servicio después de un cambio implica aceptarlo.",
      ],
    },
  ],
};

const esPrivacy: LegalDoc = {
  title: "Política de privacidad",
  updated: "5 de octubre de 2026",
  intro:
    "Esta política describe, en lenguaje claro, qué guarda TableTop Prime, qué nunca sale de tu navegador y qué pasa cuando borrás algo. Sin cuentas, sin anuncios, sin rastreadores — este es el cuadro completo.",
  sections: [
    {
      heading: "Qué guardamos",
      body: [
        "Los datos que tu evento necesita para funcionar: nombre del evento, juego y descripción; nombres de jugadores y listas; emparejamientos; puntajes enviados y confirmados; llamadas al juez con sus notas; nombres y roles del staff; y marcas de tiempo operativas. Nada más que eso.",
      ],
    },
    {
      heading: "Tu clave de propietario",
      body: [
        "La primera vez que abrís la app, tu navegador genera una clave aleatoria. Queda en el almacenamiento local de tu navegador y solo se envía para identificar tu dispositivo cuando gestionás eventos. El servidor guarda únicamente un hash SHA-256 — nunca la clave.",
        "Si borrás el almacenamiento del navegador, la perdés para siempre; no hay recuperación, a propósito.",
      ],
    },
    {
      heading: "Contraseñas y códigos de staff",
      body: [
        "Las contraseñas de organizador y los códigos personales del staff se guardan hasheados con scrypt y un salt único, y la verificación tiene límite de intentos. No podemos leértelos — se muestran solo al crearlos, y restablecer uno invalida el valor anterior.",
      ],
    },
    {
      heading: "Cookies y almacenamiento local",
      body: [
        "Este sitio no usa cookies para nada — ni de analítica, ni publicitarias, ni siquiera para el estado de la interfaz. Tampoco cargamos rastreadores de terceros. Todo lo que la app recuerda vive en el almacenamiento de tu propio navegador: el almacenamiento local guarda tus preferencias (idioma, tema, códigos recientes, opciones de pantalla del venue, preajustes de organizador) y tu clave de propietario, mientras que el almacenamiento de sesión guarda secretos temporales como tu contraseña — y desaparece al cerrar la pestaña.",
        "Podés borrar todo eso desde tu navegador cuando quieras; la app sigue funcionando (la clave de propietario tiene la salvedad de arriba).",
      ],
    },
    {
      heading: "Público por diseño",
      body: [
        "El código del evento es el mecanismo para compartir: cualquiera que lo tenga puede abrir la pantalla del venue. Las posiciones y resultados aparecen solo mientras los mantengas publicados. Tratá los códigos como un cronograma pegado en la pared.",
      ],
    },
    {
      heading: "Conservación y borrado",
      body: [
        "Los datos del evento existen mientras el evento exista. Al borrar un evento se borran sus datos; no queda nada archivado. Los CSV se generan a pedido, para vos, en el momento en que los pedís.",
      ],
    },
    {
      heading: "Cesión de datos",
      body: [
        "No vendemos, alquilamos ni compartimos tu información con anunciantes ni brokers de datos. No hay procesadores de terceros más allá del hosting que ejecuta el servicio.",
      ],
    },
    {
      heading: "Seguridad",
      body: [
        "Las credenciales van hasheadas, la verificación tiene límite de intentos y los permisos del staff se limitan por rol, para que un juez trabaje llamadas sin tener la contraseña de organizador. Ningún sistema es perfecto; diseñamos para que una fuga de datos guardados no exponga secretos utilizables.",
      ],
    },
    {
      heading: "Cambios",
      body: [
        "Si esta política cambia, la nueva versión se publica acá con la fecha actualizada. Las preguntas sobre un evento concreto las responde mejor su organizador — esta es una herramienta autoservicio.",
      ],
    },
  ],
};

export const legalDocs: Record<Lang, { terms: LegalDoc; privacy: LegalDoc }> = {
  en: { terms: enTerms, privacy: enPrivacy },
  es: { terms: esTerms, privacy: esPrivacy },
};
