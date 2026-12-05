import { STATUS_PAGE_TITLE } from '$app/env/private';
import { loadStatus } from '#lib/server/status.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  return { title: STATUS_PAGE_TITLE, now: Date.now(), ...(await loadStatus()) };
};
