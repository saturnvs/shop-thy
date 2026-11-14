/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        void: '#050507',
        coal: '#0d0709',
        blood: '#5a0a12',
        ember: '#b3121f',
        neon: '#ff2340',
        ash: '#a79da0',
        bone: '#f6eeee',
      },
      fontFamily: {
        display: ['"Chakra Petch"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        body: ['Manrope', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 18px rgba(255,35,64,.45)',
        'glow-sm': '0 0 10px rgba(255,35,64,.35)',
      },
    },
  },
  plugins: [],
}
