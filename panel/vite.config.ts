import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

const daemon = 'http://127.0.0.1:47690'

export default defineConfig({
  base: './',
  plugins: [vue(), tailwindcss()],
  server: {
    proxy: {
      '/api': daemon,
      '/ws': { target: daemon, ws: true },
      '/frames': daemon,
    },
  },
})
