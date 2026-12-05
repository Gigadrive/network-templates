import MarkdownIt from 'markdown-it';

// `html: false` escapes any HTML the model writes, and markdown-it refuses javascript: and
// data: links on its own, so the output is safe to render with v-html.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });

const defaultLinkOpen =
  md.renderer.rules.link_open ?? ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx]!.attrSet('target', '_blank');
  tokens[idx]!.attrSet('rel', 'noopener noreferrer');
  return defaultLinkOpen(tokens, idx, options, env, self);
};

// An image in an answer would load the moment it renders, and its URL could carry text from the
// conversation to another server. Show images as plain links instead, which load nothing.
md.renderer.rules.image = (tokens, idx) => {
  const token = tokens[idx]!;
  const src = token.attrGet('src') ?? '';
  const label = md.utils.escapeHtml(token.content || src);
  if (!md.validateLink(src)) return label;
  return `<a href="${md.utils.escapeHtml(src)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
};

export function renderMarkdown(source: string): string {
  return md.render(source);
}
