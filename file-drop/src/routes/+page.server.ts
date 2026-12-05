import { fail, redirect } from '@sveltejs/kit';
import { MAX_UPLOAD_MB } from '$app/env/private';
import { passwordConfigured, signIn, signOut } from '#lib/server/auth.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
  signedIn: locals.signedIn,
  passwordConfigured: passwordConfigured(),
  maxUploadBytes: Math.floor(MAX_UPLOAD_MB * 1024 * 1024),
});

export const actions: Actions = {
  login: async ({ request, cookies, url }) => {
    if (!passwordConfigured()) {
      return fail(503, { message: 'Set UPLOAD_PASSWORD before signing in.' });
    }
    const password = (await request.formData()).get('password');
    if (typeof password !== 'string' || !(await signIn(cookies, url, password))) {
      return fail(401, { message: 'That password is not right.' });
    }
    redirect(303, '/');
  },
  logout: ({ cookies, url }) => {
    signOut(cookies, url);
    redirect(303, '/');
  },
};
