import tailwindcss from '@tailwindcss/vite';
import babel from '@rolldown/plugin-babel';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Fails on code the compiler can't memoize, since a component it skips renders on every change. */
export const reactCompiler = babel({
  presets: [reactCompilerPreset({ panicThreshold: 'all_errors' })],
});

export default defineConfig({
  plugins: [react(), reactCompiler, tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
    open: false,
  },
});
