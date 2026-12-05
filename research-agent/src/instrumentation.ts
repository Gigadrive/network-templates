// Next.js calls register() once when the server starts, before it serves a request. This is
// where the Workflow SDK learns which World to use: without it, it would fall back to its local
// World, which keeps state in files that do not survive between Function invocations.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { setWorld } = await import('workflow/runtime');
  const { createWorld } = await import('./world');
  const world = createWorld();
  await world.start?.();
  setWorld(world);
}
