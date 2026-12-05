/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'Cascadia Code', 'Consolas', 'monospace'],
      },
      colors: {
        obsidian: {
          950: '#09090B',
          900: '#121215',
          850: '#18181B',
          800: '#1F1F24',
          700: '#27272A',
          600: '#3F3F46',
        },
        slate: {
          750: '#293548',
          850: '#172033',
        },
      },
    },
  },
  plugins: [],
}

