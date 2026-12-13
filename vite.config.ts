import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command, mode }) => {
  const isProductionBuild = command === 'build' && mode !== 'development';

  // P5.6B.1A: Prevent root .env (which may set NODE_ENV=development for local backend tools)
  // from forcing Vite and @vitejs/plugin-react into development mode during production builds.
  if (isProductionBuild) {
    process.env.NODE_ENV = 'production';
  }

  return {
    // P5.6B.1A & P5.6B.1C: PayPulse uses zero VITE_* client env vars; disable Vite root .env
    // loading in both dev server and production build so legacy root .env is never read.
    envDir: false,
    plugins: [react()],
    build: {
      outDir: 'dist/client',
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: 'http://localhost:3000',
          changeOrigin: true,
        },
      },
    },
  };
});
