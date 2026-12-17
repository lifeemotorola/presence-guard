/*
 * KeyBloom — original typing studio.
 * Copyright (C) 2026 Emmanuel Suah
 * SPDX-License-Identifier: GPL-2.0-or-later
 */
(() => {
  'use strict';
  const E = window.KeyBloomEngine;
  const C = window.KeyBloomContent;
  const S = window.KeyBloomStories;
  const $ = (id) => document.getElementById(id);
  const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const ui = {
    profile: E.defaultProfile(), screen: 'home', run: null, runInfo: null, timer: null,
    storageWarning: '', testSeconds: 60, customDraft: '', dialogAction: null, dialogCancel: null, result: null, toastTimer: null,
    lessonQuery: '', lessonGroup: '', lessonStatus: 'all', lessonPage: 1,
    storyId: '', fileDraft: null, fileError: '', fileReading: false, fileReadToken: 0,
    targetPaint: null, starting: false,
    license: { phase: 'checking', allowed: false, busy: true, registered: false, persistent: false, trialExpiresAt: null, notice: null },
    updates: { supported: false, phase: 'unsupported', autoCheck: false, currentVersion: '', version: null, percent: null },
  };
  const bridge = window.keybloom;

  function loadProfile() {
    let raw;
    try { raw = window.localStorage.getItem(E.STORAGE_KEY); }
    catch (error) {
      ui.storageWarning = 'Progress cannot be loaded or saved on this device. Practice still works for this session.';
      return E.defaultProfile();
    }
    if (!raw) return E.defaultProfile();
    try { return E.sanitizeProfile(JSON.parse(raw)); }
    catch (error) {
      ui.storageWarning = 'Saved progress could not be read, so KeyBloom is starting fresh. New activity will replace the unreadable data.';
      return E.defaultProfile();
    }
  }

  function persist() {
    try {
      window.localStorage.setItem(E.STORAGE_KEY, JSON.stringify(ui.profile));
      return true;
    } catch (error) {
      ui.storageWarning = 'Progress could not be saved. Your practice will be available only until this window closes.';
      updateWarning();
      return false;
    }
  }

  function updateWarning() {
    const node = $('storage-warning');
    node.hidden = !ui.storageWarning;
    node.textContent = ui.storageWarning;
  }

  function toast(message) {
    const node = $('toast');
    node.textContent = message;
    node.hidden = false;
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => { node.hidden = true; }, 3500);
  }

  function pageTop(kicker, title, subtitle) {
    const summary = E.stats(ui.profile, undefined, LESSON_IDS);
    return `<div class="page-top"><div><div class="eyebrow">${esc(kicker)}</div><h1>${esc(title)}</h1><p class="page-subtitle">${esc(subtitle)}</p></div>
      <div class="top-right"><div class="streak-chip">${icon('flame')} ${summary.streak} day${summary.streak === 1 ? '' : 's'} in a row</div><div class="avatar" aria-hidden="true">${icon('leaf')}</div></div></div>`;
  }

  function pageIntro(kicker, title, subtitle, badge = '') {
    return `<div class="page-intro"><div><div class="eyebrow">${esc(kicker)}</div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${badge ? `<span class="quiet-pill">${esc(badge)}</span>` : ''}</div>`;
  }

  function statCard(symbol, tone, label, value, unit) {
    return `<div class="stat-card"><div class="stat-icon ${esc(tone)}">${icon(symbol)}</div><div><div class="stat-label">${esc(label)}</div><div class="stat-value">${value === null ? '—' : esc(value)}${unit ? `<small>${esc(unit)}</small>` : ''}</div></div></div>`;
  }

  const LESSONS_PER_PAGE = 12;
  const LESSON_GROUPS = [...new Set(C.lessons.map((item) => item.group))];
  const LESSON_BY_ID = new Map(C.lessons.map((item) => [item.id, item]));
  const LESSON_IDS = new Set(LESSON_BY_ID.keys());
  const LESSON_NUMBERS = new Map(C.lessons.map((item, index) => [item.id, index + 1]));
  function lessonRecords(id) { return ui.profile.records.filter((row) => row.kind === 'lesson' && row.lessonId === id); }
  function isDone(id) { return ui.profile.completedLessons.includes(id); }
  function lessonById(id) { return LESSON_BY_ID.get(id); }
  function lessonNum(id) { return LESSON_NUMBERS.get(id) || 0; }
  function lessonNumber(id) { return String(lessonNum(id)).padStart(3, '0'); }
  function minutes(ms) { return ms <= 0 ? '0' : (ms < 3000 ? '<0.1' : ms < 60000 ? (ms / 60000).toFixed(1) : String(Math.round(ms / 60000))); }

  function renderHome() {
    const summary = E.stats(ui.profile, undefined, LESSON_IDS);
    const next = E.recommendedLesson(C.lessons, ui.profile);
    const allDone = C.lessons.every((lesson) => isDone(lesson.id));
    const nextIndex = Math.max(0, C.lessons.findIndex((lesson) => lesson.id === next.id));
    const sample = C.lessons.slice(nextIndex, nextIndex + 3);
    const goal = ui.profile.settings.goalMinutes;
    const percent = Math.min(100, Math.round(summary.todayMs / (goal * 60000) * 100));
    const radius = 38;
    const circumference = 2 * Math.PI * radius;
    const rows = sample.map((lesson) => `<div class="path-row"><div class="path-number ${isDone(lesson.id) ? 'done' : ''}">${isDone(lesson.id) ? icon('check') : lessonNumber(lesson.id)}</div>
      <div class="path-copy"><div class="path-title">${esc(lesson.title)}</div><div class="path-meta">${esc(lesson.group)} · ${lesson.minutes} min · ${esc(lesson.keys)}</div></div>
      <button class="path-go" data-action="lesson" data-id="${esc(lesson.id)}" aria-label="Start ${esc(lesson.title)}">${icon('arrow')}</button></div>`).join('');
    return `${pageTop('Your typing studio', 'Good to see you.', 'A little practice today, a little more confidence tomorrow.')}
      <section class="hero" aria-label="Start learning"><div class="hero-art" aria-hidden="true"></div><div class="hero-copy"><div class="eyebrow">A LITTLE BETTER EVERY DAY</div>
        <h2>Better typing,<br><em>one key at a time.</em></h2><p>${allDone ? `You have practiced all ${C.lessons.length} lessons. Revisit any favorite whenever you like.` : 'Build confidence at your own pace with friendly lessons, helpful feedback, and a little room to play.'}</p>
        <div class="hero-actions">${allDone ? `<button class="btn btn-dark" data-action="navigate" data-screen="lessons">Review the course ${icon('arrow')}</button>` : `<button class="btn btn-dark" data-action="lesson" data-id="${esc(next.id)}">${summary.lessonsCompleted ? 'Continue learning' : 'Start your first lesson'} ${icon('arrow')}</button><span class="mini-note">${icon('clock')} About ${next.minutes} min</span>`}</div></div></section>
      <div class="stats-grid" aria-label="Your highlights">${statCard('bolt', '', 'Best speed', summary.bestWpm, 'WPM')}${statCard('target', 'peach', 'Average accuracy', summary.accuracy, '%')}${statCard('book', 'lavender', 'Lessons practiced', summary.lessonsCompleted, `/ ${C.lessons.length}`)}</div>
      <div class="home-grid"><section><div class="section-head"><div><h2>Your learning path</h2><p>A comfortable place to begin, wherever you are.</p></div><button class="btn btn-text" data-action="navigate" data-screen="lessons">View all ${icon('arrow')}</button></div><div class="card path-card">${rows}</div></section>
        <section><div class="section-head"><div><h2>A little every day</h2><p>Today's practice goal</p></div></div><div class="card goal-card"><div class="goal-ring"><svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ring-bg" cx="50" cy="50" r="38"/><circle class="ring-fill" cx="50" cy="50" r="38" stroke-dasharray="${(circumference * percent / 100).toFixed(1)} ${circumference.toFixed(1)}"/></svg><div class="goal-ring-text">${percent}%</div></div><div class="goal-copy"><div class="eyebrow">YOUR DAILY GOAL</div><h3>${esc(minutes(summary.todayMs))} of ${goal} min</h3><p>Completed sessions count toward your goal.</p><div class="goal-note">${icon('spark')} Every minute matters</div></div></div></section></div>`;
  }

  function filteredLessons() {
    const done = new Set(ui.profile.completedLessons);
    const words = ui.lessonQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return C.lessons.filter((lesson) => {
      if (ui.lessonGroup && lesson.group !== ui.lessonGroup) return false;
      if (ui.lessonStatus === 'practiced' && !done.has(lesson.id)) return false;
      if (ui.lessonStatus === 'new' && done.has(lesson.id)) return false;
      const search = `${lessonNumber(lesson.id)} ${lessonNum(lesson.id)} ${lesson.title} ${lesson.group} ${lesson.keys}`.toLowerCase();
      return words.every((word) => search.includes(word));
    });
  }

  function renderLessonResults() {
    const matches = filteredLessons();
    const totalPages = Math.max(1, Math.ceil(matches.length / LESSONS_PER_PAGE));
    ui.lessonPage = Math.max(1, Math.min(ui.lessonPage, totalPages));
    const start = (ui.lessonPage - 1) * LESSONS_PER_PAGE;
    const visible = matches.slice(start, start + LESSONS_PER_PAGE);
    const summary = matches.length ? `Showing ${start + 1}–${start + visible.length} of ${matches.length} practices` : 'No practices found';
    const pages = Array.from({ length: totalPages }, (_, i) => `<option value="${i + 1}" ${i + 1 === ui.lessonPage ? 'selected' : ''}>${i + 1}</option>`).join('');
    const pageControls = (position) => `<nav class="course-pagination ${position}" aria-label="${position === 'top' ? 'Course pages' : 'Course pages, bottom'}"><button class="btn btn-subtle" data-action="lesson-page" data-page="${ui.lessonPage - 1}" aria-label="Previous page" ${ui.lessonPage <= 1 ? 'disabled' : ''}>${icon('back')} Previous</button>${position === 'top' ? `<label class="course-page-label">Page <select id="lesson-page-select" aria-label="Course page">${pages}</select> of ${totalPages}</label>` : `<span>Page ${ui.lessonPage} of ${totalPages}</span>`}<button class="btn btn-subtle" data-action="lesson-page" data-page="${ui.lessonPage + 1}" aria-label="Next page" ${ui.lessonPage >= totalPages ? 'disabled' : ''}>Next ${icon('arrow')}</button></nav>`;
    const cards = visible.map((lesson) => {
      const previous = lessonRecords(lesson.id);
      const last = previous[previous.length - 1];
      const done = isDone(lesson.id);
      const status = done ? (last ? `✓ Practiced · ${last.accuracy}% accuracy` : '✓ Practiced') : 'Ready when you are';
      const tone = ['', 'peach', 'lavender', 'sky'][LESSON_GROUPS.indexOf(lesson.group) % 4];
      return `<article class="card lesson-card"><div class="lesson-top"><span class="lesson-badge ${tone}">${esc(lesson.keys)}</span><span class="lesson-number">${lessonNumber(lesson.id)}</span></div>
        <h3>${esc(lesson.title)}</h3><p>About ${lesson.minutes} min · ${esc(lesson.group)}</p><div class="lesson-bottom"><span class="lesson-status">${status}</span>
        <button class="lesson-start" data-action="lesson" data-id="${esc(lesson.id)}" aria-label="${done ? 'Practice again:' : 'Start:'} ${esc(lesson.title)}">${done ? 'Practice again' : 'Start lesson'} ${icon('arrow')}</button></div></article>`;
    }).join('');
    return `<div class="section-head course-results-head"><div><div class="eyebrow">${ui.lessonGroup ? 'SELECTED TOPIC' : 'YOUR LEARNING PATH'}</div><h2>${esc(ui.lessonGroup || 'All practices')}</h2><p id="lesson-result-count" tabindex="-1">${esc(summary)}</p></div></div>
      ${matches.length ? pageControls('top') : ''}
      ${cards ? `<div class="lesson-grid">${cards}</div>` : '<div class="card course-empty">No matches yet. Try a different search, topic, or progress filter. <button class="course-clear" data-action="clear-lessons">Clear filters</button></div>'}
      ${totalPages > 1 ? pageControls('bottom') : ''}`;
  }

  function renderLessons() {
    const summary = E.stats(ui.profile, undefined, LESSON_IDS);
    const groupOptions = LESSON_GROUPS.map((group) => `<option value="${esc(group)}" ${ui.lessonGroup === group ? 'selected' : ''}>${esc(group)} (${C.lessons.filter((lesson) => lesson.group === group).length})</option>`).join('');
    return `${pageIntro('THE LEARNING PATH', 'Find your next practice.', `Explore ${C.lessons.length} distinct exercises, from first keys to everyday words and longer passages.`, `${summary.lessonsCompleted} / ${C.lessons.length} practiced`)}
      <section class="card course-toolbar" aria-label="Find lessons"><label class="course-field"><span>SEARCH</span><input id="lesson-search" type="search" maxlength="80" value="${esc(ui.lessonQuery)}" placeholder="Title, topic, key, or number"></label>
      <label class="course-field"><span>TOPIC</span><select id="lesson-group"><option value="">All topics</option>${groupOptions}</select></label>
      <label class="course-field"><span>PROGRESS</span><select id="lesson-status"><option value="all" ${ui.lessonStatus === 'all' ? 'selected' : ''}>All practices</option><option value="new" ${ui.lessonStatus === 'new' ? 'selected' : ''}>Not practiced</option><option value="practiced" ${ui.lessonStatus === 'practiced' ? 'selected' : ''}>Practiced</option></select></label></section>
      <div id="lesson-live-status" class="sr-only" role="status" aria-live="polite" aria-atomic="true"></div>
      <section class="course-section" id="lesson-results">${renderLessonResults()}</section>`;
  }

  function updateLessonResults(focus = '') {
    if (ui.screen !== 'lessons' || !$('lesson-results')) return;
    $('lesson-results').innerHTML = renderLessonResults();
    $('lesson-live-status').textContent = $('lesson-result-count').textContent;
    if (focus) {
      $('lesson-results').scrollIntoView({ block: 'start' });
      const target = focus === 'page-select' ? $('lesson-page-select') : $('lesson-result-count');
      if (target) target.focus({ preventScroll: true });
    }
  }

  function renderPractice() {
    const weak = E.weakKeys(ui.profile);
    const selected = weak.length ? weak[0].key : 'f';
    const options = [...E.LETTERS].map((letter) => `<option value="${letter}" ${letter === selected ? 'selected' : ''}>${letter.toUpperCase()}</option>`).join('');
    const lengths = [[30, '30 seconds'], [60, '1 minute'], [180, '3 minutes'], [300, '5 minutes']];
    return `${pageIntro('PRACTICE YOUR WAY', 'Find your flow.', 'Choose a challenge, explore a story, or practice with your own words.')}
      <div class="practice-grid"><section class="card challenge-card story-challenge"><div class="challenge-icon peach">${icon('book')}</div><div class="feature-tag">80 STORIES · 700+ WORDS EACH</div><h2>Story typing</h2><p>Discover a randomly chosen tale, from folk stories and adventures to science fiction and everyday life.</p>
      <div class="mini-note">${icon('spark')} A different journey every time</div><button class="btn btn-dark" data-action="open-stories">Explore a story ${icon('arrow')}</button></section>
      <section class="card challenge-card import-challenge"><div class="challenge-icon sky">${icon('upload')}</div><div class="feature-tag">YOUR WORDS · YOUR PACE</div><h2>Import a text file</h2><p>Turn a <strong>.txt</strong> file on your device into a longer, private typing practice.</p>
      <div class="mini-note">${icon('shield')} File contents stay on this device</div><button class="btn btn-dark" data-action="open-import">Choose a file ${icon('arrow')}</button></section>
      <section class="card challenge-card"><div class="challenge-icon">${icon('clock')}</div><h2>Typing test</h2><p>Find a steady rhythm with a timed collection of short, original passages. Focus on accuracy and let your speed follow.</p>
      <label class="select-label" for="test-duration">CHOOSE A TIME <select id="test-duration">${lengths.map(([seconds, label]) => `<option value="${seconds}" ${ui.testSeconds === seconds ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      <button class="btn btn-dark" data-action="start-test">Start a typing test ${icon('arrow')}</button></section>
      <section class="card challenge-card"><div class="challenge-icon peach">${icon('spark')}</div><h2>Word sprint</h2><p>How many words can you type correctly in 45 seconds? A light-hearted game to build rhythm, one word at a time.</p>
      <div class="mini-note">${icon('clock')} 45 seconds · no punctuation</div><button class="btn btn-dark" data-action="start-sprint">Play word sprint ${icon('arrow')}</button></section>
      <section class="card challenge-card"><div class="challenge-icon lavender">${icon('target')}</div><h2>Focus on a key</h2><p>Give a letter a little extra care with a short drill full of words that use it.</p>
      <label class="select-label" for="focus-key">CHOOSE A LETTER <select id="focus-key">${options}</select></label>
      <div class="mini-note focus-suggestion">${icon('leaf')} ${weak.length ? `Suggested from recent mistakes: ${esc(selected.toUpperCase())}` : 'Choose any letter you want to practice.'}</div><button class="btn btn-dark" data-action="start-focus">Practice this key ${icon('arrow')}</button></section>
      <section class="card challenge-card"><div class="challenge-icon sky">${icon('book')}</div><h2>Practice your own text</h2><p>Paste or write a short passage and turn it into a personal, untimed typing exercise.</p>
      <div class="mini-note">${icon('shield')} Your passage is never saved.</div><button class="btn btn-dark" data-action="open-custom">Add your text ${icon('arrow')}</button></section>
      </div>
      <div class="tip-strip">${icon('leaf')} Your progress is personal. You can retry any activity as often as you like.</div>`;
  }

  function renderCustom() {
    const result = E.prepareCustomText(ui.customDraft);
    return `<div class="run-top"><button class="back-link" data-action="navigate" data-screen="practice">${icon('back')} Back to practice</button><span class="quiet-pill">Your words, your pace</span></div>
      ${pageIntro('MAKE IT PERSONAL', 'Practice with your own text.', 'Write or paste a short passage below, then type it out as a new exercise.')}
      <div class="custom-layout"><section class="card custom-card"><div class="custom-card-heading"><div class="challenge-icon sky">${icon('book')}</div><div><h2>Your passage</h2><p>Choose something you are comfortable typing.</p></div></div>
        <label class="custom-label" for="custom-text">Paste or type your text</label>
        <textarea id="custom-text" class="custom-text" maxlength="${E.CUSTOM_MAX}" rows="5" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="custom-help custom-error" placeholder="A few sentences you would like to practice...">${esc(ui.customDraft)}</textarea>
        <div class="custom-foot"><span id="custom-help">${E.CUSTOM_MIN}–${E.CUSTOM_MAX} printable US keyboard characters. Extra spaces and line breaks become single spaces.</span><strong id="custom-count">${ui.customDraft.length} / ${E.CUSTOM_MAX}</strong></div>
        <div class="custom-error" id="custom-error" role="status" aria-live="polite">${ui.customDraft ? esc(result.error) : ''}</div>
        <button class="btn btn-dark" id="start-custom" data-action="start-custom" ${result.error ? 'disabled' : ''}>Start my practice ${icon('arrow')}</button></section>
        <aside class="privacy-box custom-privacy">${icon('shield')}<h3>Just between us.</h3><p>Your passage stays in memory only while you use it. KeyBloom saves a session summary, but not your passage or its letter counts.</p><p>Paste is allowed here, but not in the practice box.</p></aside></div>`;
  }

  function excerpt(text) {
    if (text.length <= 230) return text;
    return `${text.slice(0, 230).replace(/\s+\S*$/, '')}…`;
  }

  function renderStories() {
    const story = S.all.find((item) => item.id === ui.storyId) || S.all[0];
    ui.storyId = story.id;
    return `<div class="run-top"><button class="back-link" data-action="navigate" data-screen="practice">${icon('back')} Back to practice</button><span class="quiet-pill">${S.all.length} stories to discover</span></div>
      ${pageIntro('STORY TYPING', 'Let a story lead the way.', 'A new tale is chosen at random. Take your time, or find another before you begin.')}
      <div class="story-layout"><section class="story-cover" aria-labelledby="story-title"><div class="story-cover-top"><div class="eyebrow">YOUR RANDOM STORY</div><span class="story-spark">${icon('spark')}</span></div>
        <div class="story-topic">${esc(story.topic)}</div><h2 id="story-title" tabindex="-1">${esc(story.title)}</h2><p class="story-byline">${esc(story.source.author)}<br><span>From ${esc(story.source.book)}</span></p>
        <div class="story-meta"><span>${story.wordCount.toLocaleString('en-US')} words</span><span>Untimed</span><span>US keyboard</span></div>
        <div class="story-actions"><button class="btn btn-cream" data-action="start-story">Type this story ${icon('arrow')}</button><button class="btn btn-ghost" data-action="shuffle-story">${icon('refresh')} Another story</button></div>
        <div class="story-rule"></div><div class="eyebrow">A GLIMPSE INSIDE</div><p class="story-excerpt">${esc(excerpt(story.text))}</p></section>
        <aside class="story-aside"><div class="story-aside-icon">${icon('book')}</div><div class="eyebrow">A LITTLE READING ROOM</div><h3>Every story is a new path.</h3><p>Choose from ${S.all.length} complete historical stories, each at least 700 words, across different subjects and traditions.</p>
        <div class="story-aside-rule"></div><p>These historical texts are public domain in the United States and adapted for a US keyboard. Some contain dated views or violence. See <strong>STORY-CREDITS.txt</strong> for sources and rights.</p><p>Pause any time or finish early for a summary. Your place in a story is not saved after leaving.</p></aside></div>`;
  }

  function renderImport() {
    const file = ui.fileDraft;
    const preview = file ? `<div class="file-preview"><div class="eyebrow">READY TO PRACTICE</div><strong class="file-name">${esc(file.name)}</strong><p>${file.text.length.toLocaleString('en-US')} characters · ${file.text.trim().split(/\s+/).length.toLocaleString('en-US')} words</p><blockquote>${esc(excerpt(file.text))}</blockquote><p class="file-format-note">${file.changed ? 'Spacing and compatible punctuation or accents were simplified for the US keyboard.' : 'No text formatting changes were needed.'}</p></div>` : '';
    return `<div class="run-top"><button class="back-link" data-action="navigate" data-screen="practice">${icon('back')} Back to practice</button><span class="quiet-pill">Private, untimed practice</span></div>
      ${pageIntro('IMPORT A TEXT FILE', 'Bring your own words.', 'Choose a text file from your device and turn it into a comfortable typing exercise.')}
      <div class="custom-layout"><section class="card custom-card file-card"><div class="custom-card-heading"><div class="challenge-icon sky">${icon('upload')}</div><div><h2>Choose your file</h2><p>Read locally on this device.</p></div></div>
        <label class="custom-label" for="file-picker">Text file (.txt)</label><div class="file-control"><input id="file-picker" class="file-picker" type="file" accept=".txt,text/plain" aria-describedby="file-help file-message" ${ui.fileReading ? 'disabled' : ''}><label class="file-select-button" for="file-picker">${file ? 'Choose another file' : 'Choose a file'}</label><span>${ui.fileReading ? 'Reading…' : file ? '1 file ready' : 'No file selected'}</span></div>
        <p class="file-help" id="file-help">UTF-8 text, up to 256 KB (262,144 bytes) and 10–${E.IMPORT_MAX_CHARS.toLocaleString('en-US')} characters. Line breaks and extra spaces become spaces; common smart quotes, dashes and accents are simplified. Other scripts and emoji are not supported.</p>
        <div class="file-message ${ui.fileError ? 'is-error' : ''}" id="file-message" role="status" aria-live="polite" tabindex="-1">${ui.fileReading ? 'Reading your file…' : esc(ui.fileError || (file ? 'File is ready. Check the preview below.' : ''))}</div>
        <button class="btn btn-dark file-start" data-action="start-import" id="start-import" ${!file || ui.fileReading ? 'disabled' : ''}>Start file practice ${icon('arrow')}</button>${preview}</section>
        <aside class="privacy-box custom-privacy">${icon('shield')}<h3>Your file stays yours.</h3><p>KeyBloom reads the file locally and never changes it. KeyBloom does not save or send its name, contents, or letter counts.</p><p>A completed or early-finished session saves only a summary. Your place and text are cleared when you leave this practice.</p></aside></div>`;
  }

  function dateLabel(day) {
    const parts = day.split('-').map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : day;
  }

  function chartMarkup(records) {
    const values = records.slice(-8).map((item) => item.wpm);
    if (!values.length) return '<div class="chart-empty">Complete a session to see your speed trend.</div>';
    const high = Math.max(20, ...values) * 1.12;
    const coords = values.map((v, i) => ({ x: values.length === 1 ? 20 : 20 + (i / (values.length - 1)) * 560, y: 132 - (v / high) * 108 }));
    return `<svg class="chart" viewBox="0 0 600 150" role="img" aria-label="Recent typing speeds, in words per minute: ${values.join(', ')}"><path class="grid" d="M20 25H580 M20 60H580 M20 95H580 M20 132H580"/><polyline class="line" points="${coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"/>${coords.map((p) => `<circle class="dot" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4"/>`).join('')}</svg>`;
  }

  function renderProgress() {
    const summary = E.stats(ui.profile, undefined, LESSON_IDS);
    const history = ui.profile.records.slice(-6).reverse();
    const historyMarkup = history.length ? history.map((row) => {
      const lesson = lessonById(row.lessonId);
      const title = row.kind === 'lesson' ? (lesson ? lesson.title : 'Lesson') :
        row.kind === 'sprint' ? 'Word sprint' : row.kind === 'focus' ? 'Focused key practice' :
          row.kind === 'custom' ? 'Custom practice' : row.kind === 'import' ? 'File practice' :
            row.kind === 'story' ? 'Story typing' : 'Typing test';
      return `<div class="history-row"><div><div class="history-title">${esc(title)}</div><div class="history-meta">${esc(dateLabel(row.day))} · ${row.accuracy}% accuracy</div></div><span class="history-score">${row.wpm} WPM</span></div>`;
    }).join('') : '<div class="empty-history">Your completed lessons and practice sessions will appear here.</div>';
    const weak = E.weakKeys(ui.profile).slice(0, 4);
    const hasKeyData = ui.profile.records.some((row) => Object.keys(row.keyStats || {}).length);
    const insightMarkup = weak.length ? weak.map((row) => `<button class="focus-insight" data-action="start-focus" data-key="${esc(row.key)}" aria-label="Practice ${esc(row.key.toUpperCase())}, ${row.mistakes} ${row.mistakes === 1 ? 'mistake' : 'mistakes'} in ${row.attempts} attempts">
      <span class="focus-letter">${esc(row.key.toUpperCase())}</span><span class="focus-copy"><strong>${row.errorRate}% errors</strong><small>${row.mistakes} of ${row.attempts} attempts</small></span><span class="focus-go">Practice ${icon('arrow')}</span></button>`).join('') :
      `<div class="insight-empty">${hasKeyData ? 'No letter mistakes in your recent analyzed sessions. Keep exploring!' : 'Complete a new lesson, test, sprint, or key drill to build letter insights. Older sessions do not have this detail.'}</div>`;
    const milestones = E.milestones(ui.profile, LESSON_IDS);
    const earned = milestones.filter((item) => item.earned).length;
    const milestoneMarkup = milestones.map((item) => `<article class="card milestone ${item.earned ? 'earned' : ''}">
      <div class="milestone-top"><div class="milestone-icon">${icon(item.icon)}</div><span class="milestone-status">${item.earned ? `${icon('check')} Reached` : `${item.current} / ${item.target}`}</span></div>
      <h3>${esc(item.title)}</h3><p>${esc(item.description)}</p></article>`).join('');
    return `${pageIntro('YOUR PERSONAL PROGRESS', 'Look how far you\'ve come.', 'This is your space to notice the small improvements. All progress stays on this device.', `${summary.sessions} session${summary.sessions === 1 ? '' : 's'}`)}
      <div class="stats-grid">${statCard('bolt', '', 'Best speed', summary.bestWpm, 'WPM')}${statCard('target', 'peach', 'Average accuracy', summary.accuracy, '%')}${statCard('clock', 'lavender', 'Time practiced', minutes(summary.totalMs), 'min')}</div>
      <div class="progress-grid"><section class="card chart-card"><h2>Speed over time</h2><p>Your most recent sessions, in words per minute.</p>${chartMarkup(ui.profile.records)}</section>
      <section class="card history-card"><h2>Recent sessions</h2><p>Your latest steps forward.</p><div class="history-list">${historyMarkup}</div></section></div>
      <section class="card insights-card"><div class="insights-intro"><div class="challenge-icon lavender">${icon('target')}</div><div><div class="eyebrow">PRACTICE WITH PURPOSE</div><h2>Keys to give a little care</h2><p>Based on letter mistakes in recent completed built-in exercises. Your custom and imported text is excluded.</p></div></div><div class="focus-list">${insightMarkup}</div></section>
      <section class="milestones-section"><div class="section-head"><div><div class="eyebrow">LITTLE WINS, BIG GROWTH</div><h2>Your milestones</h2><p>Lesson progress is kept; other milestones use your most recent ${E.MAX_RECORDS} sessions.</p></div><span class="quiet-pill">${earned} / ${milestones.length} reached</span></div><div class="milestone-grid">${milestoneMarkup}</div></section>`;
  }

  function licenseNotice(notice) {
    return ({
      invalid_format: 'Enter a valid KeyBloom license key in the format KB-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX.',
      invalid_or_in_use: 'This key is invalid, revoked, or already active on another computer. Release it there or contact the seller.',
      offline: 'The license service could not be reached. Check your internet connection and try again.',
      rate_limited: 'Too many attempts. Please wait a moment and try again.',
      device_error: 'KeyBloom could not read this Windows computer’s identifier. Restart Windows or contact support.',
      activated: 'Your license is active on this computer.',
      session_only: 'Activated for this session only. Windows secure storage was unavailable, so keep your key and enter it again next time.',
      released: 'The license was released. You may activate it on another computer.',
      released_offline: 'The license was released. Reconnect to check whether any trial time remains.',
      clear_failed: 'The license was released, but its local copy could not be removed. Check file permissions and try again.',
      release_first: 'Release your current license before activating a different key.',
    })[notice] || '';
  }
  function trialDate(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).format(date) : 'soon';
  }
  function keyControls(place, state) {
    return `<div class="license-controls"><label for="license-${place}-key">License key</label>
      <div class="license-entry"><input type="password" id="license-${place}-key" maxlength="80" autocomplete="off" spellcheck="false" placeholder="KB-XXXXXXXX-…" ${state.busy ? 'disabled' : ''}>
      <button type="button" class="btn btn-dark" data-action="license-activate" ${state.busy ? 'disabled' : ''}>Activate key</button></div></div>`;
  }
  function renderGate() {
    const state = ui.license;
    let title, description;
    if (state.phase === 'checking') { title = 'Checking your license…'; description = 'Connecting securely. Your progress remains on this computer.'; }
    else if (state.phase === 'unconfigured') { title = 'License service not configured.'; description = 'This build is not connected to a license service yet. Please contact the distributor for a configured release. Your progress has not been deleted.'; }
    else if (state.phase === 'trial_expired') { title = 'Your trial has ended.'; description = 'Your 30-day trial is complete. Enter a license key to keep practicing on this computer. Your saved progress is still here.'; }
    else if (state.phase === 'invalid_license') { title = 'Your license needs attention.'; description = 'This license is no longer active on this computer. Try another key, or check whether any trial time remains.'; }
    else if (state.phase === 'device_error') { title = 'This computer could not be identified.'; description = 'KeyBloom needs a Windows computer identifier to validate a trial or license. Your progress is still here.'; }
    else { title = 'Let’s reconnect.'; description = 'An internet connection is required when opening KeyBloom to validate your trial or license. Your progress is still here.'; }
    const canEnter = !['checking', 'unconfigured', 'device_error'].includes(state.phase);
    const notice = licenseNotice(state.notice);
    return `<div class="license-gate-icon">${icon('leaf')}</div><div class="eyebrow">KEYBLOOM · YOUR TYPING STUDIO</div><h1 id="license-gate-title" tabindex="-1">${esc(title)}</h1><p>${esc(description)}</p>
      ${canEnter ? keyControls('gate', state) : ''}
      ${notice ? `<p class="online-notice" role="status">${esc(notice)}</p>` : ''}
      <div class="online-actions">${!['checking', 'unconfigured'].includes(state.phase) ? `<button type="button" class="btn btn-subtle" data-action="license-check" ${state.busy ? 'disabled' : ''}>Try again</button>` : ''}
      ${state.phase === 'invalid_license' ? `<button type="button" class="btn btn-subtle" data-action="license-trial" ${state.busy ? 'disabled' : ''}>Check remaining trial</button>` : ''}</div>
      <div class="license-gate-foot">One computer per key · Practice data stays on this device</div>`;
  }
  function licenseSettings() {
    const state = ui.license, busy = state.busy ? 'disabled' : '';
    const status = state.phase === 'licensed' ? 'Licensed on this computer' : state.phase === 'trial' ? `Full-feature trial · ends ${trialDate(state.trialExpiresAt)}` : 'License needs attention';
    const notice = licenseNotice(state.notice) || (state.phase === 'licensed' && !state.persistent ? licenseNotice('session_only') : '');
    return `<h2>License &amp; trial</h2><p>${esc(status)}. An internet connection is required when KeyBloom opens.</p>
      ${state.phase === 'licensed' ? `<button type="button" class="btn btn-subtle" data-action="license-release" ${busy}>Release license</button><p class="online-help">Release this key here before moving it to another computer. Your progress will stay on this device.</p>` : `${keyControls('settings', state)}<p class="online-help">Each license key can be active on one computer at a time.</p>`}
      ${notice ? `<p class="online-notice" role="status">${esc(notice)}</p>` : ''}`;
  }
  function updateSettings() {
    const state = ui.updates;
    if (!state.supported) return `<h2>Software updates</h2><p>This portable edition is updated manually. The installed edition checks for updates in the background and asks before downloading or restarting.</p>`;
    let description = ({
      idle: 'Background checks are on by default. You can also check now.', checking: 'Checking for a newer version…', current: 'You are up to date.',
      available: `Version ${state.version} is available. Choose Download to continue.`, downloading: `Downloading… ${state.percent || 0}%`,
      downloaded: `Version ${state.version} is ready. Choose Restart & install when you are ready.`, installing: 'Starting the installer…',
      error: 'Could not check for or download the update. Check your connection and try again.',
    })[state.phase] || 'Check for a newer version.';
    const busy = ['checking', 'downloading', 'installing'].includes(state.phase);
    return `<h2>Software updates</h2><p>Installed version ${esc(state.currentVersion)}. Updates are unsigned; check that you trust the source.</p>
      <label class="online-switch"><input id="update-auto" type="checkbox" ${state.autoCheck ? 'checked' : ''} ${busy ? 'disabled' : ''}> Check for updates in the background</label>
      <p id="updates-status" class="online-help" role="status" aria-live="polite">${esc(description)}</p>
      <div class="online-actions"><button type="button" class="btn btn-subtle" data-action="update-check" ${busy || state.phase === 'downloaded' ? 'disabled' : ''}>Check now</button>
      ${state.phase === 'available' ? '<button type="button" class="btn btn-dark" data-action="update-download">Download update</button>' : ''}
      ${state.phase === 'downloaded' ? '<button type="button" class="btn btn-dark" data-action="update-install">Restart &amp; install</button>' : ''}</div>
      <p class="online-help">Nothing downloads or installs until you choose to. Closing KeyBloom does not install an update.</p>`;
  }
  function applyLicense(state) {
    if (!state || typeof state.allowed !== 'boolean') return;
    ui.license = state;
    const running = ui.screen === 'session' && ui.run && ui.run.started && !ui.run.finished;
    // Never cover or discard a practice that was already underway when the
    // trial ended. The gate is shown immediately after it finishes or is left.
    const deferred = !state.allowed && running;
    const locked = !state.allowed && !deferred;
    const gate = $('license-gate'), wasHidden = gate.hidden;
    gate.hidden = !locked;
    $('app-shell').inert = locked;
    if (locked) $('app-shell').setAttribute('aria-hidden', 'true'); else $('app-shell').removeAttribute('aria-hidden');
    $('trial-pending').hidden = !deferred;
    $('license-summary').textContent = state.phase === 'licensed' ? 'Licensed on this computer' : state.phase === 'trial' ? `Trial ends ${trialDate(state.trialExpiresAt)}` : deferred ? 'Trial ended' : 'Online license checks';
    if (locked) {
      $('license-gate-content').innerHTML = renderGate();
      if (wasHidden) requestAnimationFrame(() => $('license-gate-title')?.focus({ preventScroll: true }));
    }
    if ($('license-settings')) $('license-settings').innerHTML = licenseSettings();
  }
  function applyUpdates(state) {
    if (!state || typeof state.supported !== 'boolean') return;
    ui.updates = state;
    const indicator = $('update-indicator');
    indicator.hidden = !['available', 'downloaded'].includes(state.phase);
    if (!indicator.hidden) indicator.querySelector('button').textContent = state.phase === 'downloaded' ? 'Update ready · View' : 'Update available · View';
    if ($('updates-settings')) $('updates-settings').innerHTML = updateSettings();
  }
  async function doOnline(action) {
    try { await action(); }
    catch { toast('That action could not be completed. Please try again.'); }
  }

  function renderSettings() {
    return `${pageIntro('MAKE IT YOURS', 'A comfortable way to learn.', 'Adjust your practice space. Your settings and progress live only on this computer.')}
      <div class="settings-layout"><section class="card settings-card"><h2>Your preferences</h2><p>Make a little room for the way you like to practice.</p>
      <div class="setting-row"><div><strong>Daily practice goal</strong><p>Completed sessions count toward this goal.</p></div><label for="goal-select" class="sr-only">Daily practice goal in minutes</label><select id="goal-select">${E.GOALS.map((goal) => `<option value="${goal}" ${goal === ui.profile.settings.goalMinutes ? 'selected' : ''}>${goal} minutes</option>`).join('')}</select></div>
      <div class="setting-row"><div><strong>On-screen keyboard</strong><p>Show the next key and a finger hint during practice.</p></div><label class="switch"><input type="checkbox" id="keyboard-setting" ${ui.profile.settings.keyboard ? 'checked' : ''}> Show</label></div>
      <div class="setting-row"><div><strong>Practice text size</strong><p>Make the practice text and typing box easier to read.</p></div><label for="practice-size" class="sr-only">Practice text size</label><select id="practice-size">${[['standard', 'Standard'], ['large', 'Large'], ['extra-large', 'Extra large']].map(([value, label]) => `<option value="${value}" ${ui.profile.settings.practiceSize === value ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
      <div class="setting-row"><div><strong>Reset this device</strong><p>Remove lesson completions, saved sessions, and preferences. This cannot be undone.</p></div></div><button class="btn btn-danger" data-action="reset">Reset progress</button></section>
      <aside class="privacy-box">${icon('shield')}<h3>Just for you.</h3><p>Progress and settings stay on this computer. The license service receives a device identifier and, when used, your license key. Update checks contact GitHub. KeyBloom does not send the text you practice, custom passages, or imported files.</p><small>KeyBloom · made by Emmanuel Suah</small></aside></div>
      <div class="online-settings-grid"><section class="card online-card" id="license-settings">${licenseSettings()}</section><section class="card online-card" id="updates-settings">${updateSettings()}</section></div>`;
  }

  const rows = [
    [ ['`','`'], ['1','1'], ['2','2'], ['3','3'], ['4','4'], ['5','5'], ['6','6'], ['7','7'], ['8','8'], ['9','9'], ['0','0'], ['-','-'], ['=','='], ['back','⌫','wide'] ],
    [ ['tab','Tab','wide'], ['q','Q'], ['w','W'], ['e','E'], ['r','R'], ['t','T'], ['y','Y'], ['u','U'], ['i','I'], ['o','O'], ['p','P'], ['[','['], [']',']'], ['\\','\\'] ],
    [ ['caps','Caps','wide'], ['a','A'], ['s','S'], ['d','D'], ['f','F'], ['g','G'], ['h','H'], ['j','J'], ['k','K'], ['l','L'], [';',';'], ["'","'"], ['enter','Enter','wide'] ],
    [ ['shift-left','Shift','shift'], ['z','Z'], ['x','X'], ['c','C'], ['v','V'], ['b','B'], ['n','N'], ['m','M'], [',',','], ['.','.'], ['/','/'], ['shift-right','Shift','shift'] ],
    [ ['ctrl','Ctrl','wide'], ['win','Win','wide'], ['alt','Alt','wide'], [' ','Space','space'], ['alt2','Alt','wide'], ['fn','Fn','wide'], ['ctrl2','Ctrl','wide'] ],
  ];
  const zones = ["`1qaz", '2wsx', '3edc', '45rtfgvb', '67yuhjnm', '8ik,', '9ol.', "0-p;/'[=]\\"];
  const fingers = ['Left little finger', 'Left ring finger', 'Left middle finger', 'Left index finger', 'Right index finger', 'Right middle finger', 'Right ring finger', 'Right little finger'];
  const shifted = { '!':'1', '@':'2', '#':'3', '$':'4', '%':'5', '^':'6', '&':'7', '*':'8', '(':'9', ')':'0', '_':'-', '+':'=', '{':'[', '}':']', '|':'\\', ':':';', '"':"'", '<':',', '>':'.', '?':'/', '~':'`' };

  function keyInfo(character) {
    if (!character) return { key: '', shift: false, hint: 'Keep going at your own pace' };
    const shift = Object.prototype.hasOwnProperty.call(shifted, character) || /^[A-Z]$/.test(character);
    const key = shifted[character] || character.toLowerCase();
    const index = zones.findIndex((zone) => zone.includes(key));
    const finger = key === ' ' ? 'Either thumb' : index >= 0 ? fingers[index] : 'Follow the highlighted key';
    return { key, shift, hint: `${shift ? 'Hold Shift · ' : ''}${finger} · ${character === ' ' ? 'Space' : character}` };
  }

  function keyboardMarkup() {
    return rows.map((row) => `<div class="key-row">${row.map(([key, label, size]) => {
      const zone = zones.findIndex((group) => group.includes(key));
      return `<div class="key ${esc(size || '')} ${zone >= 0 ? `zone-${zone % 4 + 1}` : ''}" data-key="${esc(key)}">${esc(label)}</div>`;
    }).join('')}</div>`).join('');
  }

  function clock(ms, up = false) {
    const seconds = Math.max(0, up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  function currentSnapshot() { return ui.run.snapshot(performance.now()); }
  function selectedScreen() {
    if (ui.screen === 'session' || ui.screen === 'result') return ui.runInfo && ui.runInfo.kind === 'lesson' ? 'lessons' : 'practice';
    return ['custom', 'stories', 'import'].includes(ui.screen) ? 'practice' : ui.screen;
  }

  function renderSession() {
    const info = ui.runInfo;
    const snap = currentSnapshot();
    const lesson = info.kind === 'lesson' ? lessonById(info.lessonId) : null;
    const story = info.kind === 'story' ? S.all.find((item) => item.id === info.storyId) : null;
    const title = lesson ? lesson.title : story ? story.title : info.kind === 'sprint' ? 'Word sprint' : info.kind === 'focus' ? `Focus on ${info.focusKey.toUpperCase()}` : info.kind === 'custom' ? 'Your custom practice' : info.kind === 'import' ? 'Your file practice' : 'Typing test';
    const group = lesson ? `LESSON ${lessonNumber(lesson.id)} · ${lesson.group}` : story ? 'STORY TYPING' : info.kind === 'sprint' ? 'THE 45-SECOND GAME' : info.kind === 'focus' ? 'FOCUSED KEY DRILL' : info.kind === 'custom' ? 'YOUR OWN WORDS' : info.kind === 'import' ? 'YOUR TEXT FILE' : info.seconds === 30 ? '30-SECOND PRACTICE' : `${info.seconds / 60}-MINUTE PRACTICE`;
    const description = lesson ? lesson.tip : story ? `${story.source.author} · ${story.source.book}. Pause or finish early whenever you need.` : info.kind === 'sprint' ? 'Type as many words correctly as you can. The timer starts with your first key.' : info.kind === 'focus' ? 'Take your time. Every word includes your chosen letter.' : info.kind === 'custom' ? 'Your passage is not saved. Take your time and type at a comfortable pace.' : info.kind === 'import' ? 'KeyBloom does not save or change your file. Pause or finish early whenever you need.' : 'Type at a comfortable pace. The timer starts with your first key.';
    return `<div class="run-top"><button class="back-link" data-action="navigate" data-screen="${lesson ? 'lessons' : 'practice'}">${icon('back')} Back to ${lesson ? 'lessons' : 'practice'}</button><span class="quiet-pill">${lesson ? `${lessonNum(lesson.id)} of ${C.lessons.length} lessons` : snap.remainingMs === null ? 'Untimed practice' : 'Timed practice'}</span></div>
      <div class="run-heading"><div><div class="eyebrow">${esc(group)}</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><button class="btn btn-subtle" data-action="toggle-keyboard" id="keyboard-toggle">${icon('keyboard')} ${ui.profile.settings.keyboard ? 'Hide keyboard' : 'Show keyboard'}</button></div>
      <div class="run-stats"><div class="run-stat"><div class="eyebrow">SPEED</div><strong><span id="run-wpm">—</span> <small>WPM</small></strong></div>
        <div class="run-stat"><div class="eyebrow">ACCURACY</div><strong><span id="run-accuracy">—</span><small>%</small></strong></div>
        <div class="run-stat"><div class="eyebrow">${snap.remainingMs === null ? 'ELAPSED' : 'TIME LEFT'}</div><strong id="run-time">${snap.remainingMs === null ? '0:00' : clock(snap.remainingMs)}</strong></div>
        ${info.kind === 'sprint' ? '<div class="run-stat"><div class="eyebrow">CORRECT WORDS</div><strong id="run-words">0</strong></div>' : ''}
        <div class="run-stat action"><button class="btn btn-light" data-action="pause" id="pause-button">${icon('pause')} Pause</button></div>
        ${info.kind === 'story' || info.kind === 'import' ? '<div class="run-stat action"><button class="btn btn-subtle" data-action="finish-early" id="finish-early">Finish early</button></div>' : ''}</div>
      <section class="card typing-card"><div class="typing-header"><div class="eyebrow">TYPE THE TEXT BELOW</div><div class="typing-caption">${snap.target.length > 110 ? '<span id="typing-window-note">Long passages scroll as you type</span>' : ''}<span class="typing-count" id="typing-count"></span></div></div>
        <div class="target-text" id="target-text" aria-hidden="true"></div><p class="sr-only" id="target-accessible"></p>
        <label for="typing-input" class="input-label"><span>Your turn</span><span id="typing-state">Your timer starts when you type</span></label>
        <textarea id="typing-input" class="typing-input" rows="2" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="target-accessible typing-help" placeholder="Click here and start typing…"></textarea>
        <div class="typing-help" id="typing-help"><span>Backspace to correct. Pasting is disabled during practice.</span><span id="typing-status">You can pause whenever you need.</span></div><div class="run-message" id="run-message" role="status" aria-live="polite"></div>
        ${snap.target.length > TARGET_WINDOW ? `<details class="full-passage"><summary>Read the full ${story ? 'story' : 'passage'}</summary><div id="full-passage-text" class="full-passage-text" tabindex="0" role="region" aria-label="Full practice text"></div></details>` : ''}</section>
      <section class="card keyboard-card" id="keyboard-card" ${ui.profile.settings.keyboard ? '' : 'hidden'}><div class="keyboard-head"><span class="eyebrow">YOUR KEYBOARD · US QWERTY</span><span class="keyboard-hint" id="keyboard-hint"></span></div><div class="keyboard" id="keyboard" aria-hidden="true">${keyboardMarkup()}</div></section>`;
  }

  function renderResult() {
    const result = ui.result;
    const info = ui.runInfo;
    const lesson = info.kind === 'lesson' ? lessonById(info.lessonId) : null;
    const next = lesson ? C.lessons[lessonNum(lesson.id)] : null;
    const advice = result.accuracy >= 95 ? 'Beautifully done. You kept a careful, steady rhythm.' : result.accuracy >= 80 ? 'Nice work. A steady pace can help those tricky keys feel easier.' : 'You showed up and practiced. Try slowing down and letting accuracy lead.';
    const resultLabel = result.reason === 'stopped' ? 'PRACTICE FINISHED EARLY' : info.kind === 'sprint' ? 'SPRINT COMPLETE' : lesson ? 'LESSON COMPLETE' : info.kind === 'focus' ? 'FOCUS DRILL COMPLETE' : info.kind === 'custom' ? 'CUSTOM PRACTICE COMPLETE' : info.kind === 'import' ? 'FILE PRACTICE COMPLETE' : info.kind === 'story' ? 'STORY COMPLETE' : 'TEST COMPLETE';
    return `<div class="run-top"><button class="back-link" data-action="navigate" data-screen="${lesson ? 'lessons' : 'practice'}">${icon('back')} Back to ${lesson ? 'lessons' : 'practice'}</button></div><div class="result-wrap"><section class="card result-card">
      <div class="result-emblem">${icon('spark')}</div><div class="eyebrow">${resultLabel}</div><h1>A little better, already.</h1><p>${esc(advice)}</p>
      <div class="result-metrics"><div class="result-metric"><strong>${result.wpm}</strong><span>words per minute</span></div><div class="result-metric"><strong>${result.accuracy}%</strong><span>accuracy</span></div><div class="result-metric"><strong>${info.kind === 'sprint' ? result.words : clock(result.elapsedMs, true)}</strong><span>${info.kind === 'sprint' ? 'correct words' : 'time practiced'}</span></div></div>
      <div class="result-actions"><button class="btn btn-subtle" data-action="retry">${icon('refresh')} Try again</button>${info.kind === 'story' ? `<button class="btn btn-subtle" data-action="next-story">Another story ${icon('arrow')}</button>` : ''}${next ? `<button class="btn btn-dark" data-action="lesson" data-id="${esc(next.id)}">Next lesson ${icon('arrow')}</button>` : `<button class="btn btn-dark" data-action="navigate" data-screen="progress">See your progress ${icon('arrow')}</button>`}</div>
      <div class="result-detail">${result.mistakes} mistake${result.mistakes === 1 ? '' : 's'} across ${result.attempts} character attempts; ${result.uncorrected} uncorrected. Corrected mistakes still count in accuracy.</div></section></div>`;
  }

  function render() {
    updateWarning();
    document.documentElement.dataset.practiceSize = ui.profile.settings.practiceSize;
    const page = { home: renderHome, lessons: renderLessons, practice: renderPractice, progress: renderProgress,
      settings: renderSettings, custom: renderCustom, stories: renderStories, import: renderImport, session: renderSession, result: renderResult }[ui.screen] || renderHome;
    $('view').innerHTML = page();
    ui.targetPaint = null;
    for (const node of document.querySelectorAll('.nav-item')) {
      if (node.dataset.screen === selectedScreen()) node.setAttribute('aria-current', 'page');
      else node.removeAttribute('aria-current');
    }
    if (ui.screen === 'session') {
      const input = $('typing-input');
      input.maxLength = ui.run.target.length;
      input.value = ui.run.typed;
      updateLive(currentSnapshot(), true);
      requestAnimationFrame(() => {
        if (ui.screen !== 'session' || ui.run.paused) return;
        input.focus({ preventScroll: true });
        // If a narrow preview puts the input below the fold, reveal it while
        // keeping the start of the passage on screen whenever there is room.
        const workspace = $('workspace');
        const view = workspace.getBoundingClientRect();
        const text = $('target-text').getBoundingClientRect();
        const box = input.getBoundingClientRect();
        const needed = Math.max(0, box.bottom - view.bottom + 12);
        const available = Math.max(0, text.top - view.top - 8);
        workspace.scrollTop += Math.min(needed, available);
      });
    }
  }

  function stopTimer() { if (ui.timer) { clearInterval(ui.timer); ui.timer = null; } }

  function navigate(screen, force = false) {
    if (!['home', 'lessons', 'practice', 'progress', 'settings', 'custom', 'stories', 'import'].includes(screen)) return;
    if (!force && ui.screen === 'custom' && ui.customDraft.trim()) {
      confirmDialog('Discard your text?', 'Your custom passage is not saved. Leaving will discard it.', 'Discard text', () => navigate(screen, true));
      return;
    }
    if (!force && ui.screen === 'import' && ui.fileDraft) {
      confirmDialog('Discard this file?', 'The file stays unchanged on your device, but this unsaved practice will be cleared.', 'Discard file', () => navigate(screen, true));
      return;
    }
    if (!force && ui.screen === 'session' && ui.run && ui.run.started && !ui.run.finished) {
      confirmDialog('Leave this practice?', 'Your current session is not saved until you finish it.', 'Leave practice', () => navigate(screen, true));
      return;
    }
    stopTimer();
    if (ui.screen === 'custom' || (ui.runInfo && ui.runInfo.kind === 'custom')) ui.customDraft = '';
    // Invalidate a pending read as well as clearing the selected file; a slow
    // read must not reappear after navigation or a newer selection.
    ui.fileReadToken += 1;
    ui.fileDraft = null; ui.fileError = ''; ui.fileReading = false;
    ui.run = null; ui.result = null; ui.runInfo = null;
    ui.screen = screen;
    $('workspace').scrollTop = 0;
    render();
    applyLicense(ui.license);
  }

  async function readPracticeFile(file) {
    const token = ++ui.fileReadToken;
    ui.fileDraft = null; ui.fileError = ''; ui.fileReading = false;
    const current = () => ui.screen === 'import' && token === ui.fileReadToken;
    const report = (message) => {
      if (!current()) return;
      ui.fileError = message; ui.fileReading = false;
      render(); $('file-message').focus({ preventScroll: true });
    };
    if (!file) { render(); return; }
    if (!/\.txt$/i.test(file.name)) { report('Please choose a .txt file.'); return; }
    if (file.size > E.IMPORT_MAX_BYTES) { report('This file is larger than 256 KB. Choose a smaller .txt file.'); return; }
    ui.fileReading = true;
    render();
    let bytes;
    try { bytes = await file.arrayBuffer(); }
    catch (error) { report('The file could not be read. Please choose it again.'); return; }
    if (!current()) return;
    let contents;
    try { contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (error) { report('This file is not valid UTF-8 text. Save it as UTF-8 and try again.'); return; }
    const prepared = E.prepareImportedText(contents);
    if (prepared.error) { report(prepared.error); return; }
    if (!current()) return;
    ui.fileDraft = { name: file.name, text: prepared.text, changed: prepared.changed };
    ui.fileReading = false;
    render(); $('file-message').focus({ preventScroll: true });
  }

  async function startRun(info) {
    if (ui.starting || !bridge?.license || !ui.license.allowed) return;
    const screen = ui.screen;
    ui.starting = true;
    try {
      if (!await bridge.license.allowPractice()) { applyLicense(await bridge.license.state()); return; }
      if (ui.screen !== screen || !ui.license.allowed) return;
    } catch {
      applyLicense({ ...ui.license, phase: 'offline', allowed: false, notice: 'offline' });
      return;
    } finally { ui.starting = false; }
    const lesson = info.kind === 'lesson' ? lessonById(info.lessonId) : null;
    if (info.kind === 'lesson' && !lesson) return;
    const custom = info.kind === 'custom' ? E.prepareCustomText(info.customText) : null;
    if (custom && custom.error) return;
    const imported = info.kind === 'import' ? E.prepareImportedText(info.importText) : null;
    if (imported && imported.error) return;
    const story = info.kind === 'story' ? S.all.find((item) => item.id === info.storyId) : null;
    if (info.kind === 'story' && !story) return;
    const focusedText = info.kind === 'focus' ? C.makeFocusText(info.focusKey) : '';
    if (info.kind === 'focus' && !focusedText) return;
    if (info.kind === 'test' && ![30, 60, 180, 300].includes(info.seconds)) return;
    if (info.kind === 'sprint' && info.seconds !== 45) return;
    const texts = lesson ? [lesson.text] : info.kind === 'focus' ? [focusedText] : story ? [story.text] :
      custom ? [custom.text] : imported ? [imported.text] : info.kind === 'sprint' ? C.sprintPassages : C.passages;
    stopTimer();
    ui.runInfo = custom ? { ...info, customText: custom.text } : imported ? { kind: 'import', importText: imported.text } : { ...info };
    ui.customDraft = '';
    ui.fileReadToken += 1; ui.fileDraft = null; ui.fileError = ''; ui.fileReading = false;
    ui.run = new E.TypingRun({
      kind: info.kind, texts,
      durationMs: info.kind === 'test' || info.kind === 'sprint' ? info.seconds * 1000 : null,
    });
    ui.result = null;
    ui.screen = 'session';
    $('workspace').scrollTop = 0;
    render();
    ui.timer = setInterval(() => {
      if (ui.screen !== 'session' || !ui.run) return;
      const snapshot = ui.run.tick(performance.now());
      if (snapshot.finished) finishRun(snapshot);
      else updateLive(snapshot, false);
    }, 200);
  }

  function finishRun(snapshot) {
    if (ui.screen !== 'session') return;
    stopTimer();
    ui.result = snapshot;
    ui.profile = E.addRecord(ui.profile, snapshot, new Date(), ui.runInfo.lessonId || '');
    if (snapshot.attempts) persist();
    ui.screen = 'result';
    $('workspace').scrollTop = 0;
    render();
    applyLicense(ui.license);
    if (ui.license.allowed) $('workspace').focus({ preventScroll: true });
  }

  const TARGET_WINDOW = 600;
  const TARGET_MARGIN = 80;
  function paintTarget(snapshot) {
    const input = $('typing-input');
    if (!input) return;
    const target = snapshot.target;
    const typed = snapshot.typed;
    const caret = document.activeElement === input ? input.selectionStart : typed.length;
    const targetBox = $('target-text');
    let paint = ui.targetPaint;
    const reset = !paint || paint.box !== targetBox || paint.target !== target;
    let start = reset ? 0 : paint.start;
    let end = Math.min(target.length, start + TARGET_WINDOW);
    const beyondWindow = caret < start || caret >= end ||
      (start > 0 && caret < start + TARGET_MARGIN) ||
      (end < target.length && caret >= end - TARGET_MARGIN);
    const rebuild = reset || beyondWindow;
    if (rebuild) {
      if (target.length > TARGET_WINDOW && beyondWindow) {
        start = Math.max(0, Math.min(target.length - TARGET_WINDOW, caret - 200));
      }
      end = Math.min(target.length, start + TARGET_WINDOW);
      targetBox.innerHTML = Array.from(target.slice(start, end)).map((char, offset) => {
        const index = start + offset;
        const state = index < typed.length ? (typed[index] === char ? 'correct' : 'wrong') : '';
        const current = !snapshot.finished && index === caret ? 'current' : '';
        return `<span class="target-char ${state} ${current}">${esc(char)}</span>`;
      }).join('');
      const visibleText = target.slice(start, end);
      $('target-accessible').textContent = target.length > TARGET_WINDOW ?
        `Practice text, characters ${start + 1} through ${end} of ${target.length}: ${visibleText}` : `Practice text: ${target}`;
      if ($('typing-window-note') && target.length > TARGET_WINDOW) $('typing-window-note').textContent = `Showing characters ${start + 1}–${end} around your cursor`;
      if (reset && $('full-passage-text')) $('full-passage-text').textContent = target;
    } else {
      // Most keystrokes only alter a character or two. Reuse the bounded DOM
      // instead of rebuilding thousands of spans for every key or clock tick.
      const children = targetBox.children;
      for (let index = start; index < end; index += 1) {
        if (paint.typed[index] === typed[index] && index !== paint.caret && index !== caret && paint.finished === snapshot.finished) continue;
        const state = index < typed.length ? (typed[index] === target[index] ? 'correct' : 'wrong') : '';
        const current = !snapshot.finished && index === caret ? 'current' : '';
        children[index - start].className = `target-char ${state} ${current}`;
      }
    }
    ui.targetPaint = { box: targetBox, target, typed, caret, start, end, finished: snapshot.finished };
    // Keep the current character visible without moving the page or stealing
    // focus from the typing box, including when the user moves the caret.
    const active = targetBox.querySelector('.current');
    if (active) {
      const box = targetBox.getBoundingClientRect();
      const current = active.getBoundingClientRect();
      if (current.top < box.top) targetBox.scrollTop += current.top - box.top - 4;
      else if (current.bottom > box.bottom - 8) targetBox.scrollTop += current.bottom - box.bottom + 12;
    }
    const character = target[Math.min(caret, target.length - 1)];
    const hint = keyInfo(character);
    if ($('keyboard-hint')) $('keyboard-hint').textContent = hint.hint;
    if ($('keyboard')) for (const key of $('keyboard').querySelectorAll('.key')) {
      key.classList.toggle('next', key.dataset.key === hint.key);
      key.classList.toggle('shift-needed', hint.shift && key.dataset.key.startsWith('shift-'));
    }
  }

  function updateLive(snapshot, repaint) {
    if (ui.screen !== 'session' || !$('typing-input')) return;
    $('run-wpm').textContent = snapshot.started && snapshot.elapsedMs >= 1000 ? String(snapshot.wpm) : '—';
    $('run-accuracy').textContent = snapshot.accuracy === null ? '—' : String(snapshot.accuracy);
    $('run-time').textContent = snapshot.remainingMs === null ? clock(snapshot.elapsedMs, true) : clock(snapshot.remainingMs);
    if ($('run-words')) $('run-words').textContent = String(snapshot.words);
    $('typing-count').textContent = `${snapshot.typed.length} / ${snapshot.target.length}`;
    $('typing-state').textContent = snapshot.paused ? 'Practice paused' : snapshot.started ? 'Keep going — you are doing great' : 'Your timer starts when you type';
    $('typing-status').textContent = snapshot.paused ? 'Press Resume when you are ready.' : 'You can pause whenever you need.';
    $('pause-button').innerHTML = snapshot.paused ? `${icon('play')} Resume` : `${icon('pause')} Pause`;
    $('pause-button').disabled = !snapshot.started;
    if ($('finish-early')) $('finish-early').disabled = !snapshot.started;
    const input = $('typing-input');
    input.readOnly = snapshot.paused;
    if (input.maxLength !== snapshot.target.length) input.maxLength = snapshot.target.length;
    if (input.value !== snapshot.typed) input.value = snapshot.typed;
    if (repaint) paintTarget(snapshot);
  }

  function confirmDialog(title, message, confirmLabel, action) {
    const running = ui.screen === 'session' && ui.run && ui.run.started && !ui.run.paused && !ui.run.finished ? ui.run : null;
    if (running) { running.pause(performance.now()); updateLive(running.snapshot(performance.now()), true); }
    ui.dialogAction = action;
    ui.dialogCancel = () => {
      if (running && ui.run === running && ui.screen === 'session') {
        running.resume(performance.now()); updateLive(running.snapshot(performance.now()), true);
        $('typing-input').focus();
      }
    };
    $('dialog-title').textContent = title;
    $('dialog-message').textContent = message;
    $('dialog-confirm').textContent = confirmLabel;
    $('confirm-dialog').showModal();
    $('dialog-cancel').focus();
  }

  function closeDialog(confirmed) {
    const action = confirmed ? ui.dialogAction : ui.dialogCancel;
    ui.dialogAction = null; ui.dialogCancel = null;
    $('confirm-dialog').close();
    if (typeof action === 'function') action();
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    if (action === 'license-activate' && bridge?.license) {
      const input = button.closest('.license-controls')?.querySelector('input');
      if (input) { const key = input.value; void doOnline(() => bridge.license.activate(key)); }
    } else if (action === 'license-check' && bridge?.license) void doOnline(() => bridge.license.check());
    else if (action === 'license-trial' && bridge?.license) void doOnline(() => bridge.license.useTrial());
    else if (action === 'license-release' && bridge?.license) {
      confirmDialog('Release this license?', 'This key can then be activated on another computer. Your progress stays here, but you may need a license to continue if your trial has ended.', 'Release license', () => void doOnline(() => bridge.license.release()));
    } else if (action === 'open-updates') navigate('settings');
    else if (action === 'update-check' && bridge?.updates) void doOnline(() => bridge.updates.check());
    else if (action === 'update-download' && bridge?.updates) {
      confirmDialog('Download this update?', `KeyBloom ${ui.updates.version} will be downloaded. You can choose when to restart and install it.`, 'Download', () => void doOnline(() => bridge.updates.download()));
    } else if (action === 'update-install' && bridge?.updates) {
      confirmDialog('Restart and install?', 'KeyBloom will close and run the downloaded installer, then restart. Saved progress stays on this computer.', 'Restart & install', () => void doOnline(() => bridge.updates.install()));
    } else if (action === 'navigate') navigate(button.dataset.screen);
    else if (action === 'lesson') startRun({ kind: 'lesson', lessonId: button.dataset.id });
    else if (action === 'lesson-page' && ui.screen === 'lessons') {
      const page = Number(button.dataset.page);
      if (Number.isInteger(page) && page > 0) { ui.lessonPage = page; updateLessonResults('results'); }
    } else if (action === 'clear-lessons' && ui.screen === 'lessons') {
      ui.lessonQuery = ''; ui.lessonGroup = ''; ui.lessonStatus = 'all'; ui.lessonPage = 1;
      render(); $('lesson-search').focus();
    }
    else if (action === 'start-test') { ui.testSeconds = Number($('test-duration').value); startRun({ kind: 'test', seconds: ui.testSeconds }); }
    else if (action === 'start-sprint') startRun({ kind: 'sprint', seconds: 45 });
    else if (action === 'open-custom') navigate('custom');
    else if (action === 'start-custom') startRun({ kind: 'custom', customText: ui.customDraft });
    else if (action === 'open-import') navigate('import');
    else if (action === 'start-import' && ui.screen === 'import' && ui.fileDraft) startRun({ kind: 'import', importText: ui.fileDraft.text });
    else if (action === 'open-stories' || (action === 'next-story' && ui.screen === 'result')) {
      ui.storyId = S.choose(ui.storyId).id; navigate('stories', true);
    } else if (action === 'shuffle-story' && ui.screen === 'stories') {
      ui.storyId = S.choose(ui.storyId).id; render(); $('story-title').focus({ preventScroll: true });
    } else if (action === 'start-story' && ui.screen === 'stories') startRun({ kind: 'story', storyId: ui.storyId });
    else if (action === 'start-focus') startRun({ kind: 'focus', focusKey: button.dataset.key || ($('focus-key') && $('focus-key').value) });
    else if (action === 'retry' && ui.runInfo) startRun(ui.runInfo);
    else if (action === 'finish-early' && ui.screen === 'session' && ui.run && ui.run.started) {
      confirmDialog('Finish this session?', 'A summary of your practice so far will be saved. Your place and text will not be saved.', 'Finish session', () => {
        if (ui.run && ui.screen === 'session') finishRun(ui.run.finishEarly(performance.now()));
      });
    }
    else if (action === 'toggle-keyboard') {
      ui.profile.settings.keyboard = !ui.profile.settings.keyboard; persist();
      $('keyboard-card').hidden = !ui.profile.settings.keyboard;
      $('keyboard-toggle').innerHTML = `${icon('keyboard')} ${ui.profile.settings.keyboard ? 'Hide keyboard' : 'Show keyboard'}`;
      if (ui.profile.settings.keyboard) paintTarget(currentSnapshot());
      $('typing-input').focus();
    } else if (action === 'pause' && ui.run) {
      if (ui.run.paused) ui.run.resume(performance.now()); else ui.run.pause(performance.now());
      $('run-message').textContent = ui.run.paused ? 'Paused. Press Resume when you are ready.' : '';
      updateLive(currentSnapshot(), true);
      if (!ui.run.paused) $('typing-input').focus();
    } else if (action === 'reset') {
      confirmDialog('Reset all progress?', 'This removes your lesson completions, saved sessions, and preferences from this device. This cannot be undone.', 'Reset progress', () => {
        ui.profile = E.defaultProfile(); ui.storageWarning = ''; persist(); render(); toast('Progress and settings reset on this device.');
      });
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'lesson-search' && ui.screen === 'lessons') {
      ui.lessonQuery = event.target.value.slice(0, 80); ui.lessonPage = 1; updateLessonResults();
      return;
    }
    if (event.target.id === 'custom-text' && ui.screen === 'custom') {
      ui.customDraft = event.target.value;
      const result = E.prepareCustomText(ui.customDraft);
      $('custom-count').textContent = `${ui.customDraft.length} / ${E.CUSTOM_MAX}`;
      $('custom-error').textContent = ui.customDraft ? result.error : '';
      $('start-custom').disabled = Boolean(result.error);
      return;
    }
    if (event.target.id !== 'typing-input' || ui.screen !== 'session' || !ui.run) return;
    const snapshot = ui.run.input(event.target.value, performance.now());
    if (snapshot.finished) finishRun(snapshot);
    else updateLive(snapshot, true);
  });
  document.addEventListener('change', (event) => {
    if (event.target.id === 'update-auto' && bridge?.updates) {
      const enabled = event.target.checked;
      void doOnline(async () => {
        try { await bridge.updates.setAutoCheck(enabled); }
        catch (error) { applyUpdates(await bridge.updates.state()); throw error; }
      });
    } else if (event.target.id === 'file-picker' && ui.screen === 'import') {
      const file = event.target.files && event.target.files[0];
      if (file) void readPracticeFile(file);
    } else if (event.target.id === 'lesson-page-select' && ui.screen === 'lessons') {
      const page = Number(event.target.value);
      if (Number.isInteger(page) && page > 0) { ui.lessonPage = page; updateLessonResults('page-select'); }
    } else if (event.target.id === 'lesson-group' && ui.screen === 'lessons') {
      ui.lessonGroup = LESSON_GROUPS.includes(event.target.value) ? event.target.value : '';
      ui.lessonPage = 1; updateLessonResults();
    } else if (event.target.id === 'lesson-status' && ui.screen === 'lessons') {
      ui.lessonStatus = ['all', 'new', 'practiced'].includes(event.target.value) ? event.target.value : 'all';
      ui.lessonPage = 1; updateLessonResults();
    } else if (event.target.id === 'goal-select') {
      const value = Number(event.target.value);
      if (E.GOALS.includes(value)) { ui.profile.settings.goalMinutes = value; persist(); toast('Daily goal updated.'); }
    } else if (event.target.id === 'keyboard-setting') {
      ui.profile.settings.keyboard = event.target.checked; persist(); toast('Keyboard preference saved.');
    } else if (event.target.id === 'practice-size' && E.PRACTICE_SIZES.includes(event.target.value)) {
      ui.profile.settings.practiceSize = event.target.value;
      document.documentElement.dataset.practiceSize = event.target.value;
      persist(); toast('Practice text size saved.');
    }
  });
  for (const name of ['paste', 'drop']) document.addEventListener(name, (event) => {
    if (event.target.id === 'typing-input') { event.preventDefault(); $('run-message').textContent = 'Pasting is off during practice so your results reflect your typing.'; }
  });
  document.addEventListener('beforeinput', (event) => {
    if (event.target.id === 'typing-input' && ['insertFromPaste', 'insertFromDrop'].includes(event.inputType)) event.preventDefault();
  });
  for (const name of ['click', 'keyup', 'select']) document.addEventListener(name, (event) => {
    if (event.target.id === 'typing-input' && ui.screen === 'session') paintTarget(currentSnapshot());
  });
  window.addEventListener('blur', () => {
    if (ui.screen === 'session' && ui.run && ui.run.started && !ui.run.paused && !ui.run.finished) {
      ui.run.pause(performance.now()); updateLive(currentSnapshot(), true);
      if ($('run-message')) $('run-message').textContent = 'Paused while the window was away. Press Resume when you return.';
    }
  });
  $('dialog-cancel').addEventListener('click', () => closeDialog(false));
  $('dialog-confirm').addEventListener('click', () => closeDialog(true));
  $('confirm-dialog').addEventListener('cancel', (event) => { event.preventDefault(); closeDialog(false); });

  ui.profile = loadProfile();
  $('lesson-nav-count').textContent = String(C.lessons.length);
  render();
  if (bridge?.license && bridge?.updates) {
    let licenseRevision = 0, updateRevision = 0;
    bridge.license.onChange((state) => { licenseRevision += 1; applyLicense(state); });
    bridge.updates.onChange((state) => { updateRevision += 1; applyUpdates(state); });
    const firstLicense = licenseRevision, firstUpdate = updateRevision;
    bridge.license.state().then((state) => { if (licenseRevision === firstLicense) applyLicense(state); }).catch(() => applyLicense({ ...ui.license, phase: 'offline', allowed: false, busy: false, notice: 'offline' }));
    bridge.updates.state().then((state) => { if (updateRevision === firstUpdate) applyUpdates(state); }).catch(() => {});
  } else {
    applyLicense({ ...ui.license, phase: 'unconfigured', allowed: false, busy: false });
  }
})();
