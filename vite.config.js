import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { qrcode } from 'vite-plugin-qrcode';
import { verificarConfiguracaoPublica } from './scripts/check-public-build-env.mjs';

export default defineConfig({
  plugins: [react(), basicSsl(), qrcode(), {
    name: 'fast-leituras-verificar-configuracao-publica',
    apply: 'build',
    configResolved(config) {
      verificarConfiguracaoPublica(loadEnv(config.mode, config.envDir, 'VITE_'));
    },
  }],
  server: {
    host: true,
    port: 5173,
    strictPort: false,
    cors: true,
    allowedHosts: 'all',
    hmr: {
      overlay: false,
    },
  },
  build: {
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
      },
    },
  },
});
