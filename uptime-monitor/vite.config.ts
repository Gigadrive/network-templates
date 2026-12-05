import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    sveltekit({
      compilerOptions: { runes: true },
      // Gigadrive Network's SvelteKit preset runs build/index.js, which is what the Node adapter writes.
      adapter: adapter(),
    }),
  ],
});
