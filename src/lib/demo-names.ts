// The deterministic demo roster (R105): extracted from the players route so
// the landing "Create demo event" button and the R105 dev-seed fixture
// (scripts/dev-seed.ts) share ONE source of truth. The demo seed created by
// this list is exactly the original V4AYW5 fixture, so a sandbox wipe loses
// nothing that this module cannot rebuild.
export const DEMO_NAMES = [
  "Aria Chen", "Bruno Silva", "Camila Rojas", "Diego Torres", "Elena Fischer",
  "Felix Wagner", "Giulia Rossi", "Hugo Lambert", "Ines Duarte", "Jonas Berg",
  "Kaya Demir", "Lucia Moreno", "Marco Bianchi", "Nadia Petrov", "Oscar Lind",
  "Paula Vega", "Quentin Roy", "Rosa Marino", "Samir Haddad", "Tessa de Vries",
  "Umut Yilmaz", "Vera Novak", "Wojciech Krol", "Yara Nasser",
] as const;
