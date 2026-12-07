const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value);
const validId = value => /^[1-9][0-9]{0,15}$/.test(String(value));

export function createRenewalUi({ button, refreshAccess, storage, fetchImpl = fetch }) {
  try { storage ??= window.localStorage; } catch { /* Renewal writes remain unavailable; chat can still initialize. */ }
  const dialog = document.createElement('dialog');
  dialog.className = 'renewal-dialog';
  dialog.setAttribute('aria-labelledby', 'renewalTitle');
  dialog.innerHTML = `<h2 id="renewalTitle">Chat access</h2>
    <p data-period></p><p data-price></p>
    <p>Early renewal preserves your remaining paid time. After expiry, 30 days start from confirmed payment. No automatic renewal.</p>
    <p data-status role="status" aria-live="polite"></p>
    <footer><button type="button" class="btn-primary" data-prepare>Continue to payment</button>
    <button type="button" class="ghost-btn" data-check hidden>Check payment</button>
    <a data-pay target="_blank" rel="noopener noreferrer" hidden>Open Stripe invoice</a>
    <button type="button" class="ghost-btn" data-close>Return to chat</button></footer>`;
  document.body.append(dialog);
  const find = name => dialog.querySelector(`[data-${name}]`);
  let owner = null, offer = null, end = null, busy = false, generation = 0;
  let record = null, key = null, blockedStorage = false;
  const status = text => { find('status').textContent = text; };
  function retainedLink() {
    find('pay').hidden = true; find('pay').removeAttribute('href');
    if (offer?.kind !== 'retained_invoice' || !['open', 'uncollectible'].includes(offer.invoice_status) || !offer.payment_url) return;
    try {
      const url = new URL(offer.payment_url);
      if (url.protocol !== 'https:' || !['invoice.stripe.com', 'pay.stripe.com'].includes(url.hostname)
        || url.username || url.password || url.port || url.hash) return;
      find('pay').href = url.href; find('pay').hidden = busy;
    } catch { /* No payment link is safer than an unverified destination. */ }
  }
  function save(value) {
    // Persist the request BEFORE sending; losing a response must not lose its identity.
    storage.setItem(key, JSON.stringify(value));
    record = value;
  }
  function render() {
    button.hidden = !offer;
    button.disabled = busy;
    find('prepare').disabled = busy || blockedStorage;
    find('check').disabled = busy;
    find('check').hidden = !record?.operation_id && !(offer?.recovery_only && record?.request_id);
    find('prepare').hidden = record?.state === 'open';
    if (offer?.recovery_only && (!record?.operation_id || ['paid', 'void'].includes(record.state))) find('prepare').hidden = true;
    find('prepare').textContent = ['paid', 'void'].includes(record?.state) ? 'Renew another 30 days'
      : ['review', 'preparing'].includes(record?.state) ? 'Recover payment request' : 'Continue to payment';
    find('period').textContent = end && Number.isFinite(Date.parse(end))
      ? `Current access until ${new Date(end).toLocaleString()}` : 'Current access is not confirmed.';
    find('price').textContent = offer ? `${new Intl.NumberFormat(undefined, { style: 'currency', currency: offer.currency }).format(offer.amount / 100)} / 30 days` : '';
    if (offer?.kind === 'retained_invoice') {
      find('prepare').hidden = true;
      find('check').hidden = false;
      retainedLink();
    }
  }
  function showResult(result) {
    if (!uuid(result?.operation_id) || !['preparing', 'open', 'review', 'paid', 'void'].includes(result.state)
      || (record?.operation_id && result.operation_id !== record.operation_id)) throw new Error('invalid_result');
    save({ ...record, operation_id: result.operation_id, state: result.state });
    if (result.state === 'open') {
      const url = new URL(result.payment_url);
      if (url.protocol !== 'https:' || !['invoice.stripe.com', 'pay.stripe.com'].includes(url.hostname)
        || url.username || url.password || url.port || url.hash) throw new Error('invalid_payment_url');
      find('pay').href = url.href; find('pay').hidden = false;
      status('Your invoice is ready. After payment, return here and check access. Do not create another payment.');
    } else if (result.state === 'paid') {
      const p = result.period;
      status(p && Number.isSafeInteger(p.starts_at) && Number.isSafeInteger(p.ends_at) && p.ends_at > p.starts_at
        ? `Payment recorded. Service period: ${new Date(p.starts_at * 1000).toLocaleString()} to ${new Date(p.ends_at * 1000).toLocaleString()}. Current access is checked separately.`
        : 'Payment recorded. Checking current access.');
    } else if (result.state === 'void') status('This invoice is closed. No payment is required for it.');
    else status('The payment request needs verification. Do not pay again. You can check its status here.');
  }
  async function run(write) {
    if (offer?.kind === 'retained_invoice') {
      if (busy) return;
      const version = generation;
      busy = true; status('Checking with Stripe...'); render();
      try {
        await refreshAccess();
        if (version === generation && offer?.kind === 'retained_invoice') {
          status(offer.payment_url
            ? 'Payment is not confirmed. Use the existing invoice; do not create another payment.'
            : 'This invoice needs a payment review. No new invoice has been created.');
        }
      } catch {
        if (version === generation) {
          offer = null; status('Access could not be checked. Do not pay again.');
          find('pay').hidden = true; find('pay').removeAttribute('href');
        }
      } finally { if (version === generation) { busy = false; render(); } }
      return;
    }
    if (busy || !offer || blockedStorage || (offer.recovery_only && !record?.request_id)) return;
    if (write && offer.recovery_only && !record?.operation_id) return;
    if (write && offer.recovery_only && ['paid', 'void'].includes(record.state)) return;
    const version = generation;
    busy = true; find('pay').hidden = true; find('pay').removeAttribute('href');
    status('Checking with Stripe...'); render();
    try {
      if (write && (!record || ['paid', 'void'].includes(record.state))) save({ request_id: crypto.randomUUID() });
      if (!write && !record?.operation_id && !(offer.recovery_only && record?.request_id)) return;
      const target = record?.operation_id ? `/${record.operation_id}` : `/requests/${record?.request_id}`;
      const response = await fetchImpl(`/api/billing/v1/renewals${write ? '' : target}`, {
        method: write ? 'POST' : 'GET', credentials: 'include', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json', ...(write ? { 'Content-Type': 'application/json', 'X-GTC-Billing-Request': '1' } : {}) },
        ...(write ? { body: JSON.stringify({ request_id: record.request_id }) } : {}), signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) throw new Error('unavailable');
      const result = await response.json();
      if (version !== generation) return;
      showResult(result);
      if (result.state === 'paid') await refreshAccess();
    } catch {
      if (version === generation) status('The result could not be confirmed. Do not pay again. Retry here to recover the same request.');
    } finally {
      if (version === generation) { busy = false; render(); }
    }
  }
  function open() {
    if (!offer) return false;
    render(); if (!dialog.open) dialog.showModal();
    if (offer.kind === 'retained_invoice' || record?.operation_id || (offer.recovery_only && record?.request_id)) void run(false);
    return true;
  }
  button.addEventListener('click', open);
  find('prepare').addEventListener('click', () => { void run(true); });
  find('check').addEventListener('click', () => { void run(false); });
  find('close').addEventListener('click', () => { dialog.close(); void refreshAccess(); });
  window.addEventListener('focus', () => { if (dialog.open && (offer?.kind === 'retained_invoice' || record?.operation_id)) void run(false); });
  return Object.freeze({ open, update(user, snapshot) {
    const next = validId(user?.id) && validId(user?.gtc_user_id) ? `${user.id}:${user.gtc_user_id}` : null;
    if (next !== owner) {
      generation++; owner = next; busy = false; record = null; blockedStorage = false;
      key = next ? `gtc:renewal:v1:${next}` : null;
      dialog.close(); status(''); find('pay').hidden = true; find('pay').removeAttribute('href');
      if (key) try {
        const raw = storage.getItem(key);
        if (raw) {
          const saved = JSON.parse(raw);
          if (!uuid(saved.request_id) || (saved.operation_id && !uuid(saved.operation_id))
            || (saved.state && !['preparing', 'open', 'review', 'paid', 'void'].includes(saved.state))) throw new Error('invalid_saved_request');
          record = saved;
        }
      } catch { blockedStorage = true; status('Saved payment state is unavailable. Check your account before starting another payment.'); }
    }
    const candidate = snapshot?.renewal;
    const retained = candidate?.kind === 'retained_invoice' && snapshot?.subscriptionActive === false
      && ['open', 'uncollectible'].includes(candidate.invoice_status);
    const nextOffer = owner && (candidate?.kind === 'prepaid_30d' || retained)
      && candidate.amount === 2000 && candidate.currency === 'usd' ? candidate : null;
    if (offer?.kind !== nextOffer?.kind) {
      generation++; busy = false;
      find('pay').hidden = true; find('pay').removeAttribute('href');
    }
    offer = nextOffer;
    end = snapshot?.subscriptionEnd;
    if (!offer) dialog.close();
    render();
  } });
}
