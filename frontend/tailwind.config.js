/** @type {import('tailwindcss').Config} */
// Colors come from CSS variables so every theme in src/index.css can repaint the app.
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        void: v('void'),       // page background
        coal: v('coal'),       // card bottom
        panel: v('panel'),     // card top
        blood: v('blood'),     // deep accent
        ember: v('ember'),     // secondary accent
        neon: v('neon'),       // main accent
        ash: v('ash'),         // muted text
        bone: v('bone'),       // main text
        onaccent: v('on'),     // text on accent buttons
      },
      fontFamily: {
        // set per font style in src/index.css ([data-font="…"] blocks)
        display: ['var(--font-display)'],
        body: ['var(--font-body)'],
      },
      boxShadow: {
        glow: 'var(--shadow-glow)',
        'glow-sm': 'var(--shadow-glow-sm)',
      },
    },
  },
  plugins: [],
}
