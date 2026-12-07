export function titleFromFirstMessage(content) {
  const words = String(content ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().split(/\s+/u).filter(Boolean);
  const selected = words.slice(0, 6).join(' ');
  const points = Array.from(selected);
  const truncated = words.length > 6 || points.length > 60;
  return points.slice(0, truncated ? 59 : 60).join('').trimEnd() + (truncated ? '\u2026' : '');
}

export function isDefaultChatTitle(title) {
  return !String(title ?? '').trim() || /^(?:new chat|новый чат|(?:chat|чат)\s+\d+(?:\s*·\s*[a-z0-9]+)?)$/iu.test(String(title).trim());
}
