import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const port = Number(process.env.VITE_PORT || 5173)
const host = process.env.VITE_HOST || '0.0.0.0'

export default defineConfig({
  base: '/dashboard/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../public/dashboard',
    emptyOutDir: true,
  },
  server: {
    host,
    port,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
  preview: {
    host,
    port: 4173,
  },
})
