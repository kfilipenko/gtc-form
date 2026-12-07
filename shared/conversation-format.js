import { marked } from './vendor/marked-18.1.1/marked.esm.js';
import DOMPurify from './vendor/dompurify-3.4.17/purify.es.js';
import { validateBingDisplay } from './bing-display.js';

export function conversationHtml(text) {
  if (typeof text !== 'string') throw new TypeError('message required');
  const html = DOMPurify.sanitize(marked.parse(text, { breaks: true, gfm: true }), {
    ALLOWED_TAGS: ['p','br','strong','em','del','ul','ol','li','blockquote','pre','code','h1','h2','h3','h4','hr','table','thead','tbody','tr','th','td','a'],
    ALLOWED_ATTR: ['href','title','start'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  });
  const template = document.createElement('template'); template.innerHTML = html;
  for (const a of template.content.querySelectorAll('a')) {
    try {
      const url = new URL(a.getAttribute('href'));
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw Error();
      a.target = '_blank'; a.rel = 'noopener noreferrer';
    } catch { a.replaceWith(document.createTextNode(a.textContent)); }
  }
  return template.innerHTML;
}

export function messageText(message) {
  if (message.search_display) {
    const display = validateBingDisplay(message.search_display);
    if (display.text !== message.content) throw new TypeError('search content mismatch');
    // Preserve the provider answer and exact references, not rewritten product cards.
    return 'Bing Search\n' + display.text + '\n\n' + display.annotations.map(a => `${a.title}: ${a.url}`).join('\n');
  }
  if (message.role === 'user') return message.content;
  const template = document.createElement('template'); template.innerHTML = conversationHtml(message.content);
  const walk = node => {
    if (node.nodeType === 3) return node.textContent;
    const text = [...node.childNodes].map(walk).join('');
    if (node.nodeName === 'A') return `${text} (${node.getAttribute('href')})`;
    if (node.nodeName === 'BR') return '\n';
    if (node.nodeName === 'LI') return `- ${text}\n`;
    return /^(P|PRE|BLOCKQUOTE|H[1-4]|UL|OL|TR)$/.test(node.nodeName) ? `${text}\n\n` : text;
  };
  return walk(template.content).trim();
}

export function transcriptText({ title, messages }) {
  if (!Array.isArray(messages) || !messages.length) throw new Error('empty_transcript');
  return `${title || 'GTC Chat'}\n\n` + messages.map(m => {
    if (!['user','assistant'].includes(m.role) || typeof m.content !== 'string') throw new Error('invalid_transcript');
    const date = m.created_at ? new Date(m.created_at) : null;
    const timestamp = date && Number.isFinite(date.getTime()) ? ` | ${date.toISOString()} (UTC)` : '';
    const state = ['queued','running','failed','cancelled','uncertain'].includes(m.request_state)
      ? ` | Request: ${m.request_state}` : '';
    return `${m.role === 'user' ? 'User' : 'GTC Agent'}${timestamp}${state}\n${messageText(m)}`;
  }).join('\n\n---\n\n') + '\n';
}
