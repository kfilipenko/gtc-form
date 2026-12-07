const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);

const accessCodes = new Map([[402, 'payment_required'], [503, 'authorization_unavailable']]);
export function applicationChatAccessNotice(error, locale = 'en') {
  const ru = /^ru(?:-|$)/i.test(locale);
  if (error?.code === 'payment_required') return ru
    ? 'Подтверждённый период доступа завершён. Проверьте состояние подписки в разделе оплаты.'
    : 'The verified access period has ended. Check your subscription in billing.';
  if (error?.code === 'authorization_unavailable') return ru
    ? 'Оплаченный доступ сейчас не подтверждён. Проверьте состояние оплаты позже. Повторная оплата не требуется.'
    : 'Paid access cannot be verified right now. Check billing again later. Do not make another payment.';
  return null;
}

export function createApplicationChatClient({ fetchImpl = fetch, pollMs = 750, timeoutMs = 90000 } = {}) {
  if (typeof fetchImpl !== 'function' || !Number.isInteger(pollMs) || pollMs < 10 || pollMs > 5000
    || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) throw new TypeError('invalid client limits');
  async function json(path, options, signal) {
    const response = await fetchImpl(`/api/chat/v1${path}`, { ...options, credentials: 'same-origin',
      cache: 'no-store', redirect: 'error', signal });
    if (!response.ok) {
      const error = new Error(`chat_http_${response.status}`);
      error.status = response.status;
      if (accessCodes.has(response.status) && /^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
        try {
          const parts = []; let bytes = 0;
          for await (const part of response.body) {
            bytes += part.length;
            if (bytes > 4096) throw new Error('oversized_error');
            parts.push(part);
          }
          const data = new Uint8Array(bytes); let offset = 0;
          for (const part of parts) { data.set(part, offset); offset += part.length; }
          const body = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(data));
          if (body?.error === accessCodes.get(response.status)) {
            error.code = body.error;
            // These exact backend errors precede the admission transaction.
            error.admissionRejected = options.method === 'POST';
          }
        } catch { /* An opaque/oversized failure does not prove rejection. */ }
      } else await response.body?.cancel().catch(() => {});
      throw error;
    }
    if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw new Error('chat_invalid_response');
    const parts = []; let bytes = 0;
    for await (const part of response.body) {
      bytes += part.length;
      if (bytes > 8388608) throw new Error('chat_response_too_large');
      parts.push(part);
    }
    const data = new Uint8Array(bytes); let offset = 0;
    for (const part of parts) { data.set(part, offset); offset += part.length; }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  }
  function prepare({ requestId = crypto.randomUUID(), chatId = null, content, locale = 'en' }) {
    if (!uuid(requestId) || (chatId !== null && !uuid(chatId)) || typeof content !== 'string' || !content.trim()
      || new TextEncoder().encode(content).length > 16000 || !['ru', 'en'].includes(locale)) throw new TypeError('invalid message');
    return Object.freeze({ request_id: requestId, chat_id: chatId, content, locale });
  }
  async function wait(requestId, { signal } = {}) {
    if (!uuid(requestId)) throw new TypeError('invalid request');
    const deadline = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
    for (;;) {
      deadline.throwIfAborted();
      const state = await json(`/requests/${requestId}`, { headers: { accept: 'application/json' } }, deadline);
      if (state.request_id !== requestId || !uuid(state.chat_id)) throw new Error('chat_invalid_response');
      if (state.state === 'completed') {
        if (!uuid(state.assistant_message_id)) throw new Error('chat_invalid_response');
        let before = null;
        for (let page = 0; page < 10; page++) {
          const history = await json(`/chats/${state.chat_id}/messages${before ? `?before=${before}` : ''}`, {}, deadline);
          if (history.chat_id !== state.chat_id || !Array.isArray(history.messages)) throw new Error('chat_invalid_response');
          const assistant = history.messages.find(m => m.message_id === state.assistant_message_id);
          if (assistant?.role === 'assistant' && typeof assistant.content === 'string') {
            return { chatId: state.chat_id, requestId, assistant: { ...assistant, chat_id: state.chat_id } };
          }
          if (!history.next_before) break;
          if (!uuid(history.next_before) || history.next_before === before) throw new Error('chat_invalid_response');
          before = history.next_before;
        }
        throw new Error('chat_answer_not_found');
      }
      if (!['queued', 'running'].includes(state.state)) {
        const error = new Error(`chat_${['failed', 'cancelled', 'uncertain'].includes(state.state) ? state.state : 'invalid_response'}`);
        if (state.state === 'failed' && [...accessCodes.values()].includes(state.error_code)) error.code = state.error_code;
        throw error;
      }
      await new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(deadline.reason); };
        const timer = setTimeout(() => { deadline.removeEventListener('abort', abort); resolve(); }, pollMs);
        deadline.addEventListener('abort', abort, { once: true });
        if (deadline.aborted) abort();
      });
    }
  }
  async function submit(message, { signal } = {}) {
    // Caller retains this exact prepared message after uncertainty; never generate a replacement ID automatically.
    if (!message || !uuid(message.request_id) || !Object.hasOwn(message, 'chat_id')) throw new TypeError('prepared message required');
    const body = prepare({ requestId: message.request_id, chatId: message.chat_id, content: message.content, locale: message.locale });
    const deadline = AbortSignal.any([AbortSignal.timeout(10000), ...(signal ? [signal] : [])]);
    const result = await json('/requests', { method: 'POST', headers: { 'content-type': 'application/json', 'X-GTC-Chat-Request': '1' },
      body: JSON.stringify(body) }, deadline);
    if (result.request_id !== body.request_id || !uuid(result.chat_id)) throw new Error('chat_invalid_response');
    return result;
  }
  async function pages(path, key) {
    const signal = AbortSignal.timeout(timeoutMs), items = [], seen = new Set();
    let before = null, bytes = 0;
    for (let n = 0; n < 20; n++) {
      const page = await json(`${path}${before ? `?before=${before}` : ''}`, {}, signal);
      if (!Array.isArray(page[key])) throw new Error('chat_invalid_response');
      bytes += new TextEncoder().encode(JSON.stringify(page)).length;
      if (bytes > 4194304) throw new Error('chat_history_limit');
      items.push(...page[key]);
      if (page.next_before === null) return items;
      if (!uuid(page.next_before) || seen.has(page.next_before)) throw new Error('chat_invalid_response');
      before = page.next_before; seen.add(before);
    }
    throw new Error('chat_history_limit');
  }
  return Object.freeze({ prepare, submit, wait,
    chats: () => pages('/chats', 'chats'),
    messages: async chatId => {
      if (!uuid(chatId)) throw new TypeError('invalid chat');
      const messages = await pages(`/chats/${chatId}/messages`, 'messages');
      // Pages arrive newest-first but each page is chronological.
      messages.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))
        || String(a.message_id).localeCompare(String(b.message_id)));
      return { chat_id: chatId, messages };
    },
  });
}
