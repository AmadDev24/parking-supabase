import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Bind IPv4 loopback explicitly. Vite 8 otherwise listens on ::1 only, so
    // http://127.0.0.1:5173 fails while http://localhost:5173 works.
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      // The ESP32 posts to server/bridge.mjs; the app reads it back through
      // here so the browser sees one origin and CORS never comes up.
      '/api': {
        target: process.env.BRIDGE_URL || 'http://127.0.0.1:8090',
        changeOrigin: true,
      },
    },
  },
})
