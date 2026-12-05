<script setup lang="ts">
import type { Allowance, ChatMessage, ConversationSummary, SessionInfo, StreamEvent } from '~/types';

const route = useRoute();
const router = useRouter();

const { data: session } = await useFetch<SessionInfo>('/api/session');
if (!session.value?.user) await navigateTo('/sign-in');

const { data: conversations, refresh: refreshConversations } = await useFetch<ConversationSummary[]>(
  '/api/conversations',
  { default: () => [] }
);

const activeId = ref<string | null>(typeof route.query.c === 'string' ? route.query.c : null);
const messages = ref<ChatMessage[]>([]);
const model = ref(session.value?.defaultModel ?? '');
const allowance = ref<Allowance | null>(session.value?.allowance ?? null);
const input = ref('');
const streaming = ref(false);
const error = ref('');
const loadingConversation = ref(false);
const scroller = ref<HTMLElement | null>(null);
let controller: AbortController | null = null;

const activeTitle = computed(
  () => conversations.value.find((conversation) => conversation.id === activeId.value)?.title ?? 'New conversation'
);
const usedPercent = computed(() =>
  allowance.value ? Math.min(100, Math.round((allowance.value.used / allowance.value.limit) * 100)) : 0
);
const allowanceExhausted = computed(() => !!allowance.value && allowance.value.used >= allowance.value.limit);
const resetsOn = computed(() =>
  allowance.value
    ? new Date(allowance.value.resetsAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
    : ''
);

async function openConversation(id: string | null) {
  if (streaming.value) return;
  error.value = '';
  activeId.value = id;
  await router.replace({ query: id ? { c: id } : {} });
  if (!id) {
    messages.value = [];
    return;
  }
  loadingConversation.value = true;
  try {
    const conversation = await $fetch<{ model: string; messages: ChatMessage[] }>(`/api/conversations/${id}`);
    messages.value = conversation.messages;
    if (session.value?.models.includes(conversation.model)) model.value = conversation.model;
  } catch (cause) {
    error.value = errorMessage(cause);
    messages.value = [];
  } finally {
    loadingConversation.value = false;
    scrollToEnd();
  }
}

async function deleteConversation(id: string) {
  if (streaming.value || !confirm('Delete this conversation? The tokens it used still count this month.')) return;
  try {
    await $fetch(`/api/conversations/${id}`, { method: 'DELETE' });
    if (activeId.value === id) await openConversation(null);
    await refreshConversations();
  } catch (cause) {
    error.value = errorMessage(cause);
  }
}

async function send() {
  const text = input.value.trim();
  if (!text || streaming.value) return;
  error.value = '';
  input.value = '';
  streaming.value = true;
  controller = new AbortController();

  messages.value.push({ id: `local-${Date.now()}`, role: 'user', content: text, model: null, tokens: 0 });
  const answer = reactive<ChatMessage>({ id: `answer-${Date.now()}`, role: 'assistant', content: '', model: model.value, tokens: 0 });
  messages.value.push(answer);
  scrollToEnd();

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: text, model: model.value, conversationId: activeId.value ?? undefined }),
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => null);
      throw { data: body };
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) handleEvent(JSON.parse(line) as StreamEvent, answer);
      }
    }
  } catch (cause) {
    if (!(cause instanceof DOMException && cause.name === 'AbortError')) error.value = errorMessage(cause);
  } finally {
    streaming.value = false;
    controller = null;
    // Drop the empty bubble when nothing came back, and the question with it if it was never saved.
    if (!answer.content) {
      messages.value = messages.value.filter((entry) => entry.id !== answer.id);
      if (!activeId.value) messages.value = [];
    }
    await Promise.all([refreshConversations(), refreshAllowance()]);
  }
}

function handleEvent(event: StreamEvent, answer: ChatMessage) {
  if (event.type === 'start') {
    if (!activeId.value) {
      activeId.value = event.conversationId;
      void router.replace({ query: { c: event.conversationId } });
      void refreshConversations();
    }
  } else if (event.type === 'delta') {
    answer.content += event.text;
    scrollToEnd();
  } else if (event.type === 'done') {
    answer.tokens = event.tokens;
    allowance.value = event.allowance;
  } else {
    error.value = event.message;
    allowance.value = event.allowance;
  }
}

function stop() {
  controller?.abort();
}

async function refreshAllowance() {
  const latest = await $fetch<SessionInfo>('/api/session').catch(() => null);
  if (latest?.allowance) allowance.value = latest.allowance;
}

async function signOut() {
  await $fetch('/api/session', { method: 'DELETE' });
  await navigateTo('/sign-in');
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void send();
  }
}

function scrollToEnd() {
  void nextTick(() => scroller.value?.scrollTo({ top: scroller.value.scrollHeight }));
}

function relativeDate(value: string) {
  const date = new Date(value);
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days < 1) return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (days < 7) return date.toLocaleDateString('en-GB', { weekday: 'short' });
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

const suggestions = [
  'Draft a friendly reminder about Friday\'s release freeze.',
  'Explain the difference between a mutex and a semaphore.',
  'Summarise the pros and cons of SQLite for a small web app.',
];

onMounted(() => {
  if (activeId.value) void openConversation(activeId.value);
});
</script>

<template>
  <div v-if="session?.user" class="shell">
    <aside class="sidebar">
      <div class="brand">AI chat</div>
      <button class="new-chat" type="button" :disabled="streaming" @click="openConversation(null)">New conversation</button>

      <nav class="conversations" aria-label="Conversations">
        <p v-if="conversations.length === 0" class="muted small">Your conversations appear here.</p>
        <div
          v-for="conversation in conversations"
          :key="conversation.id"
          class="conversation"
          :class="{ active: conversation.id === activeId }"
        >
          <button type="button" class="conversation-open" @click="openConversation(conversation.id)">
            <span class="conversation-title">{{ conversation.title }}</span>
            <!-- Dates render in the browser, in the reader's own time zone. -->
            <ClientOnly>
              <span class="conversation-date">{{ relativeDate(conversation.updatedAt) }}</span>
              <template #fallback><span class="conversation-date">&nbsp;</span></template>
            </ClientOnly>
          </button>
          <button
            type="button"
            class="conversation-delete"
            :aria-label="`Delete ${conversation.title}`"
            @click="deleteConversation(conversation.id)"
          >
            &times;
          </button>
        </div>
      </nav>

      <section v-if="allowance" class="allowance" aria-label="Monthly allowance">
        <div class="allowance-head">
          <span>Monthly allowance</span>
          <span>{{ usedPercent }}%</span>
        </div>
        <div
          class="meter"
          role="meter"
          :aria-valuenow="allowance.used"
          aria-valuemin="0"
          :aria-valuemax="allowance.limit"
        >
          <div class="meter-fill" :class="{ warn: usedPercent >= 80 }" :style="{ width: `${usedPercent}%` }" />
        </div>
        <p class="small muted">
          {{ allowance.used.toLocaleString('en-US') }} of {{ allowance.limit.toLocaleString('en-US') }} tokens.
          Resets {{ resetsOn }}.
        </p>
      </section>

      <div class="account">
        <span class="avatar" aria-hidden="true">{{ session.user.name.slice(0, 1).toUpperCase() }}</span>
        <span class="account-name">{{ session.user.name }}</span>
        <button type="button" class="link" @click="signOut">Sign out</button>
      </div>
    </aside>

    <main class="chat">
      <header class="chat-header">
        <h1>{{ activeTitle }}</h1>
        <label class="model-picker">
          <span class="muted small">Model</span>
          <select v-model="model" :disabled="streaming">
            <option v-for="option in session.models" :key="option" :value="option">{{ option }}</option>
          </select>
        </label>
      </header>

      <div ref="scroller" class="messages">
        <p v-if="loadingConversation" class="muted center">Loading conversation...</p>
        <div v-else-if="messages.length === 0" class="empty">
          <h2>What can I help with?</h2>
          <p class="muted">Answers stream in as the model writes them. Every token counts toward your monthly allowance.</p>
          <div class="suggestions">
            <button v-for="suggestion in suggestions" :key="suggestion" type="button" @click="input = suggestion">
              {{ suggestion }}
            </button>
          </div>
        </div>
        <template v-else>
          <article v-for="entry in messages" :key="entry.id" class="message" :class="entry.role">
            <div v-if="entry.role === 'user'" class="bubble">{{ entry.content }}</div>
            <div v-else-if="!entry.content" class="bubble typing">Writing...</div>
            <div v-else class="bubble prose" v-html="renderMarkdown(entry.content)" />
            <p v-if="entry.role === 'assistant' && entry.tokens > 0" class="meta">
              {{ entry.model }} · {{ entry.tokens.toLocaleString('en-US') }} tokens
            </p>
          </article>
        </template>
      </div>

      <div class="composer-area">
        <p v-if="!session.gatewayReady" class="notice">
          The AI Gateway key is not set yet. Store it as AI_GATEWAY_CLIENT_ID and AI_GATEWAY_CLIENT_SECRET and deploy
          again.
        </p>
        <p v-else-if="allowanceExhausted" class="notice">
          You have used this month's allowance. It resets on {{ resetsOn }}.
        </p>
        <p v-if="error" class="error" role="alert">{{ error }}</p>

        <form class="composer" @submit.prevent="send">
          <textarea
            v-model="input"
            rows="2"
            maxlength="8000"
            placeholder="Message the assistant. Enter sends, Shift+Enter adds a line."
            :disabled="!session.gatewayReady || allowanceExhausted"
            @keydown="onKeydown"
          />
          <button v-if="streaming" type="button" class="secondary" @click="stop">Stop</button>
          <button v-else type="submit" class="primary" :disabled="!input.trim() || !session.gatewayReady || allowanceExhausted">
            Send
          </button>
        </form>
        <TemplateFooter />
      </div>
    </main>
  </div>
</template>
