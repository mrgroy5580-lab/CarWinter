import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    // превью Arena ходит по своему домену — разрешаем его
    allowedHosts: true,
  },
});
