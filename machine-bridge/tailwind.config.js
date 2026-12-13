/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        primary: '#003a70',
        'primary-foreground': '#ffffff',
        secondary: '#f5f7fa',
        'secondary-foreground': '#003a70',
        muted: '#f5f7fa',
        'muted-foreground': '#64748b',
        accent: '#e9ecf1',
        'accent-foreground': '#003a70',
        destructive: '#dc2626',
        border: 'rgba(0,0,0,0.1)',
      },
      borderRadius: {
        DEFAULT: '0.5rem',
      },
    },
  },
  plugins: [],
};
