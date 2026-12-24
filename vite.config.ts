import { defineConfig } from 'vite';

// Every version of the site but the public one shows what is still being made.
if (process.env.VERCEL_ENV === 'preview') process.env.VITE_LAB = '1';

// base './' lets the build be served from any path.
export default defineConfig({ base: './', worker: { format: 'es' }, build: { target: 'es2022' } });
