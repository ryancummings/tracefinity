const plugin = require('tailwindcss/plugin')

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        base: 'var(--color-base)',
        surface: 'var(--color-surface)',
        elevated: 'var(--color-elevated)',
        inset: 'var(--color-inset)',
        border: {
          DEFAULT: 'var(--color-border)',
          subtle: 'var(--color-border-subtle)',
        },
        text: {
          primary: 'var(--color-text-primary)',
          secondary: 'var(--color-text-secondary)',
          muted: 'var(--color-text-muted)',
        },
        accent: {
          DEFAULT: 'var(--color-accent)',
          hover: 'var(--color-accent-hover)',
          muted: 'var(--color-accent-muted)',
        },
        'on-accent': 'var(--color-on-accent)',
        hover: 'var(--color-hover)',
        header: {
          DEFAULT: 'var(--color-header)',
          text: 'var(--color-header-text)',
          muted: 'var(--color-header-muted)',
          hover: 'var(--color-header-hover)',
        },
        foam: {
          DEFAULT: 'var(--color-foam)',
          text: 'var(--color-foam-text)',
        },
        pocket: 'var(--color-pocket)',
        danger: {
          DEFAULT: 'var(--color-danger)',
          soft: 'var(--color-danger-soft)',
          line: 'var(--color-danger-line)',
          solid: 'var(--color-danger-solid)',
          'solid-hover': 'var(--color-danger-solid-hover)',
        },
        warning: {
          DEFAULT: 'var(--color-warning)',
          soft: 'var(--color-warning-soft)',
          line: 'var(--color-warning-line)',
        },
        success: {
          DEFAULT: 'var(--color-success)',
          soft: 'var(--color-success-soft)',
          line: 'var(--color-success-line)',
        },
        info: {
          DEFAULT: 'var(--color-info)',
          soft: 'var(--color-info-soft)',
          line: 'var(--color-info-line)',
        },
        'photo-chip': {
          DEFAULT: 'var(--color-photo-chip)',
          hover: 'var(--color-photo-chip-hover)',
          text: 'var(--color-photo-chip-text)',
        },
      },
      fontSize: {
        '2xs': ['0.75rem', { lineHeight: '1.35' }],
        xs: ['0.8125rem', { lineHeight: '1.4' }],
        sm: ['0.875rem', { lineHeight: '1.45' }],
        md: ['1rem', { lineHeight: '1.45' }],
        lg: ['1.125rem', { lineHeight: '1.35' }],
        xl: ['1.3125rem', { lineHeight: '1.25' }],
        '2xl': ['1.5rem', { lineHeight: '1.2' }],
      },
      spacing: {
        header: 'var(--app-header-height)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        pop: 'var(--shadow-pop)',
      },
      borderRadius: {
        sm: '4px',
        DEFAULT: '6px',
        md: '6px',
        lg: '8px',
        xl: '10px',
      },
      fontFamily: {
        sans: ['Atkinson Hyperlegible Next Variable', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [
    plugin(({ addVariant }) => addVariant('coarse', '@media (pointer: coarse)')),
  ],
}
