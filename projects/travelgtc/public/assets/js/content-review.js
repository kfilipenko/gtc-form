(() => {
  'use strict';
  const api = '/api/travelgtc/v1/crm/content-review/pilot-20260922';
  const file = (name) => `${api}/files/${encodeURIComponent(name)}`;
  const openFile = (name) => /\.(md|txt|json|srt|vtt)$/i.test(name)
    ? `/crm/strategy/content-review/document/?file=${encodeURIComponent(name)}` : file(name);
  const byId = (id) => document.getElementById(id);
  const labels = { travel: 'Путешествия', hotels: 'Отели', activities: 'Активности', experiences: 'Life Experiences', partner: 'Партнёрская деятельность' };
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  const link = (label, href) => {
    const element = node('a', label); element.href = href;
    element.target = '_blank'; element.rel = 'noopener noreferrer';
    return element;
  };
  const details = (label, text) => {
    const element = node('details'); element.append(node('summary', label), node('p', text, 'copy-text')); return element;
  };
  function clearPrivateContent() {
    byId('review-workspace').hidden = true;
    for (const media of document.querySelectorAll('#review-workspace video, #review-workspace audio')) {
      media.pause(); media.removeAttribute('src'); media.removeAttribute('poster'); media.replaceChildren(); media.load();
    }
    byId('test-list').replaceChildren();
    byId('office-materials').replaceChildren();
  }
  function showError(message, canLogin) {
    clearPrivateContent();
    const status = byId('load-status'); status.hidden = false; status.replaceChildren(node('p', message));
    if (canLogin) {
      const login = node('a', 'Войти в TravelGTC', 'link-button'); login.href = '/auth/?mode=login'; status.append(login);
      status.append(node('p', 'После входа вернитесь на эту страницу.'));
    }
    const retry = node('button', 'Обновить страницу', 'link-button'); retry.type = 'button'; retry.addEventListener('click', () => location.reload()); status.append(retry);
  }
  function renderUploadedCard(test) {
    const card = node('article', undefined, 'post-card test-card'); card.id = `test-${test.id}`;
    card.append(node('h3', test.title), node('p', test.original_name || '', 'muted'));
    if (test.room) card.append(node('p', `Помещение: ${test.room}`));
    if (test.comment) card.append(node('p', `Комментарий: ${test.comment}`));
    const asset = test.files?.[0];
    if (asset) {
      const source = file(asset.file);
      if (asset.kind === 'image') { const a = link('', source), img = node('img'); img.src = source; img.alt = test.title; img.loading = 'lazy'; img.className = 'uploaded-image'; a.append(img); card.append(a); }
      if (asset.kind === 'audio') { const audio = node('audio'); audio.controls = true; audio.preload = 'metadata'; audio.src = source; card.append(audio); }
      if (asset.kind === 'video') { const video = node('video'); video.controls = true; video.playsInline = true; video.preload = 'metadata'; video.src = source; video.className = 'test-video'; card.append(video); }
      const actions = node('div', undefined, 'download-links');
      if (asset.kind === 'pdf') actions.append(link('Открыть PDF', source));
      actions.append(link('Скачать исходник', `${source}?download=1`)); card.append(actions);
    }
    card.append(details('Данные исходника', `Группа: ${test.group_id}\nSHA-256: ${test.source_manifest_sha256}\nЗакрытый доступ CRM. Загрузка не запускает генерацию.`));
    return card;
  }
  function render(review) {
    byId('review-title').textContent = review.title;
    byId('review-summary').textContent = review.summary;
    byId('review-budget').textContent = review.budget;
    const allTests = Array.isArray(review.test_results) ? review.test_results : [];
    const office = allTests.filter((test) => test.group_id === 'office-krasnodar-256');
    byId('office-materials').replaceChildren(...(office.length ? office.map(renderUploadedCard) : [node('p', 'Материалы пока не загружены.', 'muted')]));
    const tests = allTests.filter((test) => !test.duplicate_of && test.group_id !== 'office-krasnodar-256').slice().sort((a, b) =>
      (Date.parse(b.published_at) || Date.parse(b.date) || 0) - (Date.parse(a.published_at) || Date.parse(a.date) || 0));
    const formatTime = (value) => !value || !Number.isFinite(Date.parse(value)) ? 'время не сохранено' : new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).format(new Date(value)) + ' UTC';
    byId('test-results').hidden = tests.length === 0;
    byId('test-results-nav').hidden = tests.length === 0;
    byId('test-list').replaceChildren();
    for (const test of tests) {
      if (test.id.startsWith('upload-')) { byId('test-list').append(renderUploadedCard(test)); continue; }
      const card = node('article', undefined, 'post-card test-card'); card.id = `test-${test.id}`;
      const stamp = node('p', undefined, 'eyebrow');
      if (test.published_at && Number.isFinite(Date.parse(test.published_at))) {
        const time = node('time', 'Опубликовано: ' + formatTime(test.published_at));
        time.dateTime = test.published_at; stamp.append(time);
      } else { stamp.textContent = `${test.date} · точное время публикации не сохранено`; }
      for (const alias of test.duplicate_deliveries || []) {
        const anchor = node('span'); anchor.id = `test-${alias.id}`; card.append(anchor);
      }
      card.append(stamp);
      if (test === tests[0] && test.published_at) card.append(node('span', 'Последняя публикация', 'badge pass'));
      card.append(node('h3', test.title),
        node('span', test.status_label, 'badge revise'), node('p', test.summary));
      const assets = Array.isArray(test.files) ? test.files : [];
      const main = assets.find((asset) => asset.kind === 'video' && asset.primary);
      if (main) {
        const video = node('video'); video.controls = true; video.playsInline = true;
        video.preload = 'metadata'; video.src = file(main.file);
        video.setAttribute('aria-label', test.title); video.className = 'test-video'; card.append(video);
        const playbackNotice=node('p','Браузер не смог воспроизвести это видео. Откройте или скачайте оригинал по ссылке ниже.','muted');playbackNotice.hidden=true;card.append(playbackNotice);video.addEventListener('error',()=>{playbackNotice.hidden=false;});
      }
      const notes = node('ul', undefined, 'review-findings');
      for (const note of test.notes || []) notes.append(node('li', note));
      card.append(notes, node('p', test.cost_note, 'muted'));
      const downloads = node('div', undefined, 'download-links');
      for (const asset of assets) {downloads.append(link(asset.label, openFile(asset.file)));if(test.id.startsWith('upload-')&&asset.kind==='video')downloads.append(link('Скачать оригинал',file(asset.file)+'?download=1'));}
      card.append(downloads, details('Проверка и происхождение',
        `Статус: ${test.status}\nКвитанция: ${test.receipt_id}\nSHA-256 ${test.id.startsWith('upload-')?'оригинала':'исходного манифеста'}: ${test.source_manifest_sha256}\nРазмещено для внутреннего просмотра. Выпуск рекламы не утверждён.`));
      if (test.duplicate_deliveries?.length) {
        card.append(details('Повторные поставки объединены',
          test.duplicate_deliveries.map((entry) => `${entry.id} · ${formatTime(entry.published_at)} · те же файлы`).join('\n')));
      }
      byId('test-list').append(card);
    }
    const list = byId('post-list'); list.replaceChildren();
    for (const post of review.posts) {
      const card = node('article', undefined, 'post-card'); card.id = `post-${post.direction_id}`;
      const heading = node('div', undefined, 'post-top'); const title = node('div');
      title.append(node('p', labels[post.direction_id] || post.direction_id, 'eyebrow'), node('h3', post.title));
      const pass = post.content_review === 'PASS';
      heading.append(title, node('span', pass ? 'Проверка текста пройдена · PASS' : 'Требуется доработка · REVISE', `badge ${pass ? 'pass' : 'revise'}`));
      card.append(heading, node('p', post.body, 'copy-text post-main'), details('Короткая версия', post.short_group_variant));
      const url = new URL(post.cta_url, location.origin);
      if (url.protocol === 'https:' && url.hostname === 'travelgtc.com') {
        const cta = link('Проверить ссылку для читателя → TravelGTC', url.href); cta.className = 'cta-link'; card.append(cta);
      }
      if (post.review_notes.length) {
        const notes = node('ul', undefined, 'review-findings'); post.review_notes.forEach((text) => notes.append(node('li', text))); card.append(notes);
      }
      card.append(node('p', `Оценка исполнителя: ${post.content_review}. Не опубликовано. Визуал: ${post.asset_refs}.`, 'post-meta'));
      list.append(card);
    }
    byId('additional-notes').replaceChildren(node('strong', 'Дополнительная проверка GTC1'), ...review.gtc1_notes.map((text) => node('p', text)));
    byId('image-list').replaceChildren();
    for (const asset of review.images) {
      const figure = node('figure'); const anchor = link('', file(asset.file)); const img = node('img');
      img.src = file(asset.file); img.alt = asset.alt; img.width = 1024; img.height = 1024; img.loading = 'lazy'; anchor.append(img);
      const caption = node('figcaption'); caption.append(node('span', 'Доработка и проверка · REVISE / BLOCKED', 'badge revise'), node('h3', `${asset.id} · ${asset.title}`), node('p', asset.note));
      figure.append(anchor, caption); byId('image-list').append(figure);
    }
    const video = byId('pilot-video'); video.src = file('travelgtc-pilot-video.mp4'); video.poster = file('need-a.png');
    const track = node('track'); track.kind = 'subtitles'; track.label = 'Русский · черновик'; track.srclang = 'ru'; track.src = file('travelgtc-pilot.vtt'); video.append(track);
    video.addEventListener('error', () => {
      const message = byId('video-error');
      if (video.error?.code === 4) message.textContent = 'Этот браузер не смог воспроизвести MP4. Откройте исходный файл по ссылке ниже в браузере или видеоплеере с поддержкой H.264.';
      message.hidden = false;
    });
    byId('pilot-audio').src = file('travelgtc-pilot-voice.mp3');
    byId('video-notes').replaceChildren(...review.video_notes.map((text) => node('li', text)));
    byId('reference-text').textContent = review.transcript.reference;
    byId('transcript-text').textContent = review.transcript.text;
    byId('media-downloads').replaceChildren(...[['Открыть MP4', 'travelgtc-pilot-video.mp4'], ['Открыть MP3', 'travelgtc-pilot-voice.mp3'], ['Открыть SRT', 'travelgtc-pilot.srt'], ['Открыть VTT', 'travelgtc-pilot.vtt']].map(([title, name]) => link(title, openFile(name))));
    byId('calendar-rows').replaceChildren();
    for (const line of review.calendar.split('\n')) {
      if (!/^\|\s*\d+\s*\|/.test(line)) continue;
      const row = node('tr'); line.split('|').slice(1, -1).forEach((text) => row.append(node('td', text.trim()))); byId('calendar-rows').append(row);
    }
    byId('handoff-list').replaceChildren(...review.handoff_cards.map((card) => {
      const element = node('article', undefined, 'handoff-card'); element.append(node('h3', labels[card.direction_id] || card.direction_id), node('p', card.last_question), node('p', 'Тестовый интерес → обсуждение потребности с Мирой.', 'muted')); return element;
    }));
    byId('report-links').replaceChildren(link('Читать отчёт', openFile('PILOT-REPORT.md')), link('Читать план', openFile('calendar-14-days.md')), link('Открыть транскрипцию', openFile('travelgtc-pilot-transcript.json')));
    byId('package-origin').textContent = `Проект: ${review.project_id}\nЗадача: ${review.task_id}\nКвитанция: ${review.receipt}\nSHA-256 манифеста: ${review.manifest_sha256}`;
    byId('load-status').hidden = true; byId('review-workspace').hidden = false;
    if (location.hash) requestAnimationFrame(() => document.getElementById(location.hash.slice(1))?.scrollIntoView());
  }
  async function load() {
    try {
      const response = await fetch(api, { credentials: 'same-origin', cache: 'no-store' });
      if (response.status === 401 || response.status === 403) {
        return showError('Материалы доступны владельцу проекта и команде CRM. Войдите под своим рабочим аккаунтом.', true);
      }
      if (!response.ok) throw new Error('Review unavailable');
      const payload = await response.json(); if (!payload.ok || !payload.review) throw new Error('Invalid review');
      render(payload.review);
      const account = byId('account-link'); account.textContent = 'Выйти'; account.href = '#';
      account.onclick=async (event) => {
        event.preventDefault();
        try {
          const result = await fetch('/api/travelgtc/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
          if (!result.ok) throw new Error('Logout failed');
          location.reload();
        } catch { showError('Не удалось завершить сеанс. Обновите страницу и повторите выход.', false); }
      };
    } catch { showError('Не удалось загрузить материалы. Обновите страницу; если ошибка сохраняется, сообщите команде.', false); }
  }
  const maxBytes = {mp4:200,jpg:25,jpeg:25,png:25,webp:25,pdf:50,mp3:100,wav:100,m4a:100,txt:5,md:5,docx:50,xlsx:50,pptx:50};
  let uploadController, uploadId;
  const chosen = byId('upload-file'), entries = byId('upload-entries');
  byId('upload-cancel').onclick = () => uploadController?.abort();
  chosen.onchange = () => {
    entries.replaceChildren();
    [...chosen.files].forEach((selected, index) => {
      const row = node('div', undefined, 'upload-entry'); row.dataset.index = String(index);
      row.append(node('strong', selected.name), node('small', ` · ${(selected.size/1048576).toFixed(1)} МиБ`));
      const room = node('input'), comment = node('input');
      room.placeholder = 'Помещение (например, кабинет 1)'; room.maxLength = 80; room.setAttribute('aria-label', `Помещение для ${selected.name}`); room.dataset.room = '';
      comment.placeholder = 'Краткий комментарий'; comment.maxLength = 500; comment.setAttribute('aria-label', `Комментарий для ${selected.name}`); comment.dataset.comment = '';
      const result = node('span', 'Ожидает загрузки', 'upload-result'); result.setAttribute('role', 'status');
      row.append(room, comment, result); entries.append(row);
    });
  };
  byId('video-upload-form').onsubmit = async event => {
    event.preventDefault(); const files = [...chosen.files], status = byId('upload-status');
    if (!files.length) {status.textContent = 'Выберите файлы.'; return;}
    for (const selected of files) {
      const ext = selected.name.split('.').at(-1)?.toLowerCase();
      if (!maxBytes[ext] || selected.size < 1 || selected.size > maxBytes[ext]*1048576) {status.textContent = `Недопустимый формат или размер: ${selected.name}. Проверьте ограничения над формой.`; return;}
    }
    const submit = byId('upload-submit'), cancel = byId('upload-cancel'), progress = byId('upload-progress');
    submit.disabled = true; chosen.disabled = true; byId('upload-title').disabled = true; byId('upload-group').disabled = true; cancel.hidden = false; progress.hidden = false; progress.value = 0;
    uploadController = new AbortController(); uploadId = null;
    async function request(path, options) {
      const r = await fetch(api + path, {...options, credentials:'same-origin', signal:uploadController.signal});
      let j; try { j = await r.json(); } catch { throw Error('Сервер не принял файл. Повторите загрузку.'); }
      if (!r.ok || !j.ok) throw Error(r.status===401 || r.status===403 ? 'Нет доступа к загрузке. Войдите в CRM под рабочим аккаунтом.' : j.error?.message || 'Загрузка не удалась.');
      return j;
    }
    const total = files.reduce((sum, selected) => sum + selected.size, 0); let completed = 0, success = 0;
    for (const [index, selected] of files.entries()) {
      const row = entries.querySelector(`[data-index="${index}"]`), result = row.querySelector('.upload-result');
      try {
        result.textContent = 'Передача файла…'; status.textContent = `Файл ${index+1} из ${files.length}: ${selected.name}`;
        const title = files.length===1 && byId('upload-title').value.trim() || selected.name.slice(0,160);
        const job = await request('/uploads', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({title, name:selected.name, size:selected.size, group_id:byId('upload-group').value, room:row.querySelector('[data-room]').value.trim(), comment:row.querySelector('[data-comment]').value.trim()})});
        uploadId = job.id;
        for (let offset=0; offset<selected.size; offset+=job.chunk_size) {
          await request('/uploads/'+job.id+'?offset='+offset,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:selected.slice(offset,offset+job.chunk_size)});
          const sent = Math.min(offset+job.chunk_size,selected.size); progress.value = Math.round((completed+sent)/total*100); result.textContent = `Передано ${Math.round(sent/selected.size*100)}%`;
        }
        result.textContent = 'Проверяем формат и сохраняем…';
        const done = await request('/uploads/'+job.id+'/complete',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
        uploadId = null; completed += selected.size; success++; result.textContent = `Сохранено · SHA-256 ${done.card.source_manifest_sha256}`;
      } catch (error) {
        result.textContent = error.name==='AbortError' ? 'Отменено' : `Ошибка: ${error.message}`;
        if (uploadId) await fetch(api+'/uploads/'+uploadId,{method:'DELETE',credentials:'same-origin'}).catch(()=>{});
        uploadId = null; completed += selected.size;
        if (error.name==='AbortError') break;
      }
      progress.value = Math.round(completed/total*100);
    }
    if (success) { await load(); location.hash = byId('upload-group').value==='office-krasnodar-256' ? 'group-office-krasnodar-256' : 'test-results'; }
    status.textContent = `Сохранено ${success} из ${files.length} файлов. Результат каждого файла показан выше.`;
    uploadController = null; submit.disabled = false; chosen.disabled = false; byId('upload-title').disabled = false; byId('upload-group').disabled = false; cancel.hidden = true;
  };
  window.addEventListener('beforeunload',e=>{if(uploadController){e.preventDefault();e.returnValue='';}});
  window.addEventListener('pagehide', clearPrivateContent);
  window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
  load();
})();
