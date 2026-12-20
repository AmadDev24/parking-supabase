import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // NEXT_PUBLIC_ is what the Vercel Supabase integration names its public
  // variables; exposing it lets that integration configure this app directly.
  envPrefix: ['VITE_', 'NEXT_PUBLIC_'],
  server: {
    // Bind IPv4 loopback explicitly. Vite 8 otherwise listens on ::1 only, so
    // http://127.0.0.1:5173 fails while http://localhost:5173 works.
    host: '127.0.0.1',
    port: 5173,
  },
})
