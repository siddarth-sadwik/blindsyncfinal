import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  base: './', // This tells your app where to find all your pictures and buttons!
  plugins: [react()],
})