/* Font styles. The CSS for each one is in index.css ([data-font="…"] blocks);
   the font files come from Google Fonts and are loaded only when needed.
   All of them include Cyrillic letters, so Russian looks right (except Chakra Petch titles, which fall back). */

export const FONTS = [
  { id: 'chakra', name: 'Chakra Petch', query: 'family=Chakra+Petch:wght@500;600;700&family=Manrope:wght@400;500;700' },
  { id: 'unbounded', name: 'Unbounded', query: 'family=Unbounded:wght@300;400;500;600;700;800;900&family=Manrope:wght@400;500;700' },
  { id: 'russo', name: 'Russo One', query: 'family=Russo+One&family=Rubik:wght@400;500;700' },
  { id: 'pixel', name: 'Pixelify Sans', query: 'family=Pixelify+Sans:wght@500;700&family=Rubik:wght@400;500;700' },
  { id: 'oswald', name: 'Oswald', query: 'family=Oswald:wght@500;700&family=Nunito:wght@400;600;700' },
  { id: 'comfortaa', name: 'Comfortaa', query: 'family=Comfortaa:wght@600;700&family=Nunito:wght@400;600;700' },
  { id: 'exo', name: 'Exo 2', query: 'family=Exo+2:wght@400;500;700' },
  { id: 'montserrat', name: 'Montserrat Alternates', query: 'family=Montserrat+Alternates:wght@600;700&family=Montserrat:wght@400;500;700' },
  { id: 'jura', name: 'Jura', query: 'family=Jura:wght@400;500;700' },
  { id: 'mono', name: 'JetBrains Mono', query: 'family=JetBrains+Mono:wght@400;500;700' },
  { id: 'playfair', name: 'Playfair Display', query: 'family=Playfair+Display:wght@600;700&family=Lora:wght@400;500;700' },
  { id: 'philosopher', name: 'Philosopher', query: 'family=Philosopher:wght@400;700&family=PT+Sans:wght@400;700' },
  { id: 'caveat', name: 'Caveat', query: 'family=Caveat:wght@600;700&family=Nunito:wght@400;600;700' },
  { id: 'lobster', name: 'Lobster', query: 'family=Lobster&family=PT+Sans:wght@400;700' },
  { id: 'system', name: 'System', query: null },
] as const
export type FontId = (typeof FONTS)[number]['id']
export const FONT_IDS = FONTS.map((f) => f.id) as readonly FontId[]
export const DEFAULT_FONT: FontId = 'unbounded'

const loaded = new Set<string>()
function load(id: FontId) {
  const f = FONTS.find((x) => x.id === id)
  if (!f?.query || loaded.has(id)) return
  loaded.add(id)
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = `https://fonts.googleapis.com/css2?${f.query}&display=swap`
  document.head.appendChild(link)
}

/** Switch the whole app to a font style. */
export function applyFont(id: FontId) {
  load(id)
  document.documentElement.dataset.font = id
}

/** Load every font so the Settings list can show each one in its own style. */
export function loadAllFonts() {
  FONTS.forEach((f) => load(f.id))
}
