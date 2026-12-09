/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        phoenix: {
          bg: '#080B14',
          surface: '#111827',
          card: '#131B2E',
          amber: '#F59E0B',
          gold: '#FBBF24',
          blue: '#3B82F6',
          text: '#F8FAFC',
          muted: '#94A3B8',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      backgroundImage: {
        'phoenix-glow':
          'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(245, 158, 11, 0.18), rgba(59, 130, 246, 0.08) 45%, transparent 75%)',
        'phoenix-grid':
          'linear-gradient(to right, rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.04) 1px, transparent 1px)',
      },
      boxShadow: {
        glass: '0 8px 32px rgba(0, 0, 0, 0.45)',
        amber: '0 0 30px rgba(245, 158, 11, 0.2)',
        blue: '0 0 30px rgba(59, 130, 246, 0.2)',
      },
    },
  },
  plugins: [],
};
