import type { Config } from 'tailwindcss';
const config: Config = {
  content: ['./app/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        // Aline Abaya Couture — luxury palette
        paper: '#FAF8F5',   // Ivory
        ink: '#0B0B0B',     // Matte Black
        charcoal: '#161616', // Velvet Charcoal
        sand: '#D4AF37',    // Champagne Gold (legacy alias)
        gold: '#D4AF37',    // Champagne Gold
        ivory: '#FAF8F5',   // Ivory
        muted: '#9A948A',
      },
      fontFamily: { sans: ['Arial', 'Helvetica Neue', 'sans-serif'] },
    },
  },
  plugins: [],
};
export default config;
