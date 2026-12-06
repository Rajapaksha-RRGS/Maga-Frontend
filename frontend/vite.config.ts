import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('three') || id.includes('@react-three')) return 'vendor-three';
            if (id.includes('exceljs')) return 'vendor-excel';
            if (id.includes('recharts')) return 'vendor-charts';
            if (id.includes('react-router') || id.includes('@tanstack')) return 'vendor-core';
          }
        },
      },
    },
  },
  server: {
    host: true, // Listen on all local IPs (including 192.168.10.243)
    port: 5173,
    watch: {
      ignored: ['**/android/**', '**/dist/**'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
})
