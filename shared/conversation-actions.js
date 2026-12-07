import { messageText, transcriptText } from './conversation-format.js';

const ru = navigator.language.toLowerCase().startsWith('ru');
const words = ru ? {
  copy: 'Копировать диалог', download: 'Скачать TXT', print: 'Печать / PDF', answer: 'Копировать ответ',
  loading: 'Загрузка полного диалога...', copied: 'Скопировано', saved: 'Файл подготовлен',
  error: 'Не удалось выполнить действие. Диалог не изменён. Повторите попытку.',
} : { copy: 'Copy conversation', download: 'Download TXT', print: 'Print / PDF', answer: 'Copy answer',
  loading: 'Loading full conversation...', copied: 'Copied', saved: 'File prepared',
  error: 'Action failed. Your conversation is unchanged. Please try again.' };

export function iconButton(icon, label) {
  const button = document.createElement('button'); button.type = 'button'; button.className = 'conversation-icon';
  button.title = label; button.setAttribute('aria-label', label);
  const svg = globalThis.lucide.createElement(globalThis.lucide[icon]); svg.setAttribute('aria-hidden', 'true');
  button.appendChild(svg); return button;
}

export function createConversationActions({ container, load, available }) {
  const status = document.createElement('span'); status.setAttribute('role', 'status'); status.className = 'conversation-action-status';
  const buttons = []; let busy = false;
  function update() {
    container.hidden = !available();
    if (!available()) document.querySelectorAll('.conversation-print-frame').forEach(frame => frame.remove());
    buttons.forEach(b => { b.disabled = busy || !available(); });
  }
  async function act(kind) {
    if (busy || !available()) return;
    busy = true; update(); status.textContent = words.loading;
    try {
      const text = transcriptText(await load());
      if (kind === 'copy') { await navigator.clipboard.writeText(text); status.textContent = words.copied; }
      if (kind === 'download') {
        const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
        const a = document.createElement('a'); a.href = url; a.download = 'gtc-conversation.txt'; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000); status.textContent = words.saved;
      }
      if (kind === 'print') {
        const frame = document.createElement('iframe'); frame.className = 'conversation-print-frame';
        frame.title = words.print; document.body.appendChild(frame);
        const doc = frame.contentDocument;
        const title = doc.createElement('title'); title.textContent = 'GTC Chat'; doc.head.appendChild(title);
        const style = doc.createElement('style');
        style.textContent = '@page{margin:18mm}body{font:12pt sans-serif;color:#000;background:#fff}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.5}';
        doc.head.appendChild(style);
        const pre = doc.createElement('pre'); pre.textContent = text; doc.body.appendChild(pre);
        frame.contentWindow.addEventListener('afterprint', () => frame.remove(), { once: true });
        frame.contentWindow.focus(); frame.contentWindow.print();
        setTimeout(() => frame.remove(), 60000); status.textContent = '';
      }
    } catch { status.textContent = words.error; }
    finally { busy = false; update(); }
  }
  for (const [kind, icon] of [['copy','Copy'],['download','Download'],['print','Printer']]) {
    const b = iconButton(icon, words[kind]); b.dataset.action = kind;
    b.addEventListener('click', () => act(kind)); buttons.push(b); container.appendChild(b);
  }
  container.appendChild(status); update();
  return { update, copyAnswer(message) {
    const b = iconButton('Copy', words.answer);
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(messageText(message)); status.textContent = words.copied; }
      catch { status.textContent = words.error; }
    });
    return b;
  } };
}
