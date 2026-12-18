import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function serveLandingDirectory(): Plugin {
  return {
    name: 'serve-landing-directory',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url === '/landing' || request.url === '/landing/') {
          request.url = '/landing/index.html'
        }
        next()
      })
    },
  }
}

const port = Number(process.env.VITE_PORT || 5173)
const host = process.env.VITE_HOST || '0.0.0.0'

export default defineConfig({
  plugins: [react(), tailwindcss(), serveLandingDirectory()],
  server: {
    host,
    port,
  },
  preview: {
    host,
    port: 4173,
  },
})
