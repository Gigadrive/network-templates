'use server';

import { revalidatePath } from 'next/cache';

import { createLink, deleteLink } from '@/lib/links';
import { checkPassword, endSession, isSignedIn, startSession } from '@/lib/session';

export type LoginState = { error: string | null };

export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const password = String(formData.get('password') ?? '');
  if (!checkPassword(password)) {
    // Slow down guessing a little.
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { error: 'That password is not correct.' };
  }
  await startSession();
  revalidatePath('/admin');
  return { error: null };
}

export async function logout(): Promise<void> {
  await endSession();
  revalidatePath('/admin');
}

export type CreateState =
  | { status: 'idle' }
  | { status: 'error'; field: 'url' | 'slug'; error: string; values: { url: string; slug: string } }
  | { status: 'created'; slug: string };

export async function create(_previous: CreateState, formData: FormData): Promise<CreateState> {
  const values = { url: String(formData.get('url') ?? ''), slug: String(formData.get('slug') ?? '') };
  if (!(await isSignedIn())) {
    return { status: 'error', field: 'url', error: 'Your session has ended. Reload the page and sign in.', values };
  }
  const result = await createLink(values);
  if (!result.ok) return { status: 'error', field: result.field, error: result.error, values };
  revalidatePath('/admin');
  return { status: 'created', slug: result.link.slug };
}

export async function remove(formData: FormData): Promise<void> {
  if (!(await isSignedIn())) return;
  const id = Number(formData.get('id'));
  if (!Number.isInteger(id) || id <= 0) return;
  await deleteLink(id);
  revalidatePath('/admin');
}
