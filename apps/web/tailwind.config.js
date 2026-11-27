/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
      colors: {
        // Core surface tokens — matte, not glassy
        surface: {
          base:    '#0a0a0b',  // deepest background
          raised:  '#111113',  // cards, panels
          overlay: '#18181c',  // modals, dropdowns
          border:  '#232328',  // subtle borders
          hover:   '#1e1e23',  // hover states
        },
        // Accent — used sparingly
        accent: {
          DEFAULT: '#5b6ef5',   // primary CTA
          dim:     '#3d4fd4',
          muted:   'rgba(91,110,245,0.12)',
          border:  'rgba(91,110,245,0.25)',
        },
        // Text tokens
        ink: {
          primary:   '#f1f1f3',
          secondary: '#8a8a98',
          muted:     '#4e4e60',
          disabled:  '#2e2e38',
        },
        // Status
        live:    '#22c55e',
        warn:    '#f59e0b',
        danger:  '#ef4444',
      },
      spacing: {
        18: '4.5rem',
      },
      borderRadius: {
        sm: '4px',
        DEFAULT: '6px',
        md: '8px',
        lg: '10px',
        xl: '12px',
        '2xl': '16px',
      },
      boxShadow: {
        'card':   '0 1px 3px rgba(0,0,0,0.4), 0 1px 2px rgba(0,0,0,0.3)',
        'panel':  '0 4px 16px rgba(0,0,0,0.5)',
        'modal':  '0 20px 60px rgba(0,0,0,0.8)',
        'accent': '0 0 0 1px rgba(91,110,245,0.5)',
      },
      transitionTimingFunction: {
        'out-expo': 'cubic-bezier(0.19, 1, 0.22, 1)',
      },
      keyframes: {
        'fade-up': {
          '0%':   { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'fade-in': {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
        'pulse-dot': {
          '0%, 100%': { opacity: '1' },
          '50%':      { opacity: '0.4' },
        },
      },
      animation: {
        'fade-up':   'fade-up 0.2s ease-out forwards',
        'fade-in':   'fade-in 0.15s ease-out forwards',
        'pulse-dot': 'pulse-dot 1.5s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
