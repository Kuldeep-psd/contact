import { defineConfig } from 'vite';

// base './' lets the build be served from any path.
export default defineConfig({ base: './', worker: { format: 'es' }, build: { target: 'es2022' } });
