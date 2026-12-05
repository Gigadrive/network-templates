export interface Allowance {
  used: number;
  limit: number;
  month: string;
  resetsAt: string;
}

export interface SessionInfo {
  user: { name: string } | null;
  allowance: Allowance | null;
  models: string[];
  defaultModel: string;
  gatewayReady: boolean;
  signUpOpen: boolean;
}

export interface ConversationSummary {
  id: string;
  title: string;
  model: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: number | string;
  role: 'user' | 'assistant';
  content: string;
  model: string | null;
  tokens: number;
}

export type StreamEvent =
  | { type: 'start'; conversationId: string; title?: string }
  | { type: 'delta'; text: string }
  | { type: 'done'; tokens: number; allowance: Allowance }
  | { type: 'error'; message: string; allowance: Allowance };
