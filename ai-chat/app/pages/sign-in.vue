<script setup lang="ts">
import type { SessionInfo } from '~/types';

const { data: session } = await useFetch<SessionInfo>('/api/session');
if (session.value?.user) await navigateTo('/');

const mode = ref<'sign-in' | 'sign-up'>('sign-in');
const name = ref('');
const password = ref('');
const accessPassword = ref('');
const error = ref('');
const pending = ref(false);

async function submit() {
  error.value = '';
  pending.value = true;
  try {
    await $fetch('/api/session', {
      method: 'POST',
      body: { mode: mode.value, name: name.value, password: password.value, accessPassword: accessPassword.value },
    });
    await navigateTo('/');
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <form class="auth-card" @submit.prevent="submit">
      <h1>AI chat</h1>
      <p class="muted">
        {{ mode === 'sign-in' ? 'Sign in to pick up your conversations.' : 'Create an account with the access password your team shared.' }}
      </p>

      <label>
        Name
        <input v-model="name" autocomplete="username" maxlength="40" required />
      </label>
      <label>
        Password
        <input
          v-model="password"
          type="password"
          :autocomplete="mode === 'sign-in' ? 'current-password' : 'new-password'"
          minlength="8"
          required
        />
      </label>
      <label v-if="mode === 'sign-up'">
        Access password
        <input v-model="accessPassword" type="password" autocomplete="off" required />
      </label>

      <p v-if="mode === 'sign-up' && session && !session.signUpOpen" class="notice">
        New accounts are closed until CHAT_PASSWORD is set on the application.
      </p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>

      <button class="primary" type="submit" :disabled="pending">
        {{ pending ? 'One moment...' : mode === 'sign-in' ? 'Sign in' : 'Create account' }}
      </button>
      <button class="link" type="button" @click="mode = mode === 'sign-in' ? 'sign-up' : 'sign-in'">
        {{ mode === 'sign-in' ? 'New here? Create an account' : 'Have an account? Sign in' }}
      </button>
    </form>
    <TemplateFooter />
  </div>
</template>
