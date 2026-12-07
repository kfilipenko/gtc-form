// Shared wire/display validation. Never normalize provider references or fetch them.
export function validateBingDisplay(value) {
  const exact = (v, keys) => v && Object.getPrototypeOf(v) === Object.prototype
    && Object.keys(v).length === keys.length && Object.keys(v).every(k => keys.includes(k));
  if (!exact(value, ['provider', 'text', 'annotations']) || value.provider !== 'bing'
    || typeof value.text !== 'string' || !value.text.trim() || !value.text.isWellFormed()
    || value.text.includes('\0') || new TextEncoder().encode(value.text).length > 16000
    || !Array.isArray(value.annotations) || !value.annotations.length || value.annotations.length > 40
    || new TextEncoder().encode(JSON.stringify(value)).length > 30000) throw new TypeError('invalid Bing display');
  let end = 0;
  for (const a of value.annotations) {
    if (!exact(a, ['type', 'start_index', 'end_index', 'title', 'url']) || a.type !== 'url_citation'
      || !Number.isInteger(a.start_index) || !Number.isInteger(a.end_index)
      || a.start_index < end || a.end_index <= a.start_index || a.end_index > value.text.length
      || !value.text.slice(0, a.start_index).isWellFormed() || !value.text.slice(0, a.end_index).isWellFormed()
      || typeof a.title !== 'string' || !a.title.trim() || !a.title.isWellFormed() || a.title.includes('\0')
      || new TextEncoder().encode(a.title).length > 300
      || typeof a.url !== 'string' || new TextEncoder().encode(a.url).length > 2048
      || /[\s\u0000-\u001f\u007f]/u.test(a.url)) throw new TypeError('invalid Bing reference');
    const url = new URL(a.url);
    if (url.protocol !== 'https:' || url.username || url.password || url.port
      || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(url.hostname)
      || /(?:^|\.)(localhost|local|internal)$/i.test(url.hostname)) throw new TypeError('invalid Bing URL');
    end = a.end_index;
  }
  const copy = structuredClone(value);
  copy.annotations.forEach(Object.freeze);
  Object.freeze(copy.annotations);
  return Object.freeze(copy);
}

export function renderBingDisplay(value, document = globalThis.document) {
  const display = validateBingDisplay(value);
  const section = document.createElement('section');
  section.className = 'bing-result';
  const label = document.createElement('div');
  label.className = 'bing-attribution'; label.textContent = 'Bing Search';
  section.appendChild(label);
  const body = document.createElement('div');
  body.className = 'bing-result-text';
  body.style.whiteSpace = 'pre-wrap'; body.style.overflowWrap = 'anywhere';
  let end = 0;
  for (const a of display.annotations) {
    body.appendChild(document.createTextNode(display.text.slice(end, a.start_index)));
    const link = document.createElement('a');
    link.setAttribute('href', a.url); link.title = a.title;
    link.textContent = display.text.slice(a.start_index, a.end_index);
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    body.appendChild(link); end = a.end_index;
  }
  body.appendChild(document.createTextNode(display.text.slice(end)));
  section.appendChild(body);
  // The required privacy link lives in Search Terms, not under every reply.
  return section;
}
