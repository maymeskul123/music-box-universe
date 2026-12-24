import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  devtools: {
    apply: 'serve',
  },
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    allowedHosts: ['dev.local'],
    proxy: {
      '/api': {
        target: 'https://music-box-api-6ebd.onrender.com',
        changeOrigin: true,
      },
    },
  },
})
