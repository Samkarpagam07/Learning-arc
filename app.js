'use strict';
/* Learning ARC front-end logic. Talks to the backend in server.js through /api/... */

const $ = (id) => document.getElementById(id);
let me = null;
let resources = [];
let activeCategory = 'All';
let fontSize = 16;
let currentResource = null;   // resource open in the reader: {id, title}
let solverResource = null;    // resource used as AI context
let material = '';            // text of an attached study file
let quizState = null;
let quizzesLoaded = false;

// ---------- API helper ----------
async function api(path, options = {}) {
  const opts = { method: options.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (options.body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(options.body);
  }
  let res;
  try { res = await fetch('/api' + path, opts); }
  catch { throw new Error('Cannot reach the server. Make sure it is running (node server.js).'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong.');
    err.status = res.status;
    throw err;
  }
  return data;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2800);
}
const pad = (n) => String(n).padStart(2, '0');

// ---------- Navigation ----------
const PAGE_NAMES = { home: 'Home', learn: 'Learn Library', reader: 'Reader', solver: 'AI Solver', tests: 'Tests & Practice', progress: 'My Progress' };

function navigate(page) {
  document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
  $(page).classList.add('active');
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $('crumb').textContent = PAGE_NAMES[page];
  $('sidebar').classList.remove('open');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (page === 'progress') loadProgress();
  if (page === 'tests') { loadQuizzes(); loadOverview(); }
}
document.querySelectorAll('.nav button').forEach((b) => b.addEventListener('click', () => navigate(b.dataset.page)));
function toggleMenu() { $('sidebar').classList.toggle('open'); }

// ---------- Login / registration ----------
let authMode = 'login';

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}
function renderAuth() {
  $('authArea').innerHTML = me
    ? `<div class="user-menu"><div class="avatar" title="${escapeHtml(me.email)}">${escapeHtml(initials(me.name))}</div><button class="btn btn-outline" onclick="logout()">Log out</button></div>`
    : `<button class="btn" onclick="openAuth('login')">Log in</button>`;
  $('solverNote').textContent = me ? '✦ Powered by Gemini' : '✦ Log in to ask the AI';
}
function setAuthMode(mode) {
  authMode = mode;
  $('tabLogin').classList.toggle('active', mode === 'login');
  $('tabRegister').classList.toggle('active', mode === 'register');
  $('nameRow').style.display = mode === 'register' ? 'grid' : 'none';
  $('authSubmit').textContent = mode === 'register' ? 'Create account' : 'Log in';
  $('authPassword').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
  $('authError').textContent = '';
}
function openAuth(mode) {
  setAuthMode(mode || 'login');
  $('authModal').classList.add('open');
  setTimeout(() => (mode === 'register' ? $('authName') : $('authEmail')).focus(), 30);
}
function closeAuth() { $('authModal').classList.remove('open'); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAuth(); });

async function submitAuth(event) {
  event.preventDefault();
  const btn = $('authSubmit');
  btn.disabled = true;
  $('authError').textContent = '';
  try {
    const body = { email: $('authEmail').value, password: $('authPassword').value };
    if (authMode === 'register') body.name = $('authName').value;
    const data = await api(authMode === 'register' ? '/register' : '/login', { method: 'POST', body });
    me = data.user;
    $('authPassword').value = '';
    closeAuth();
    renderAuth();
    toast(authMode === 'register' ? `Welcome to Learning ARC, ${me.name}!` : `Welcome back, ${me.name}!`);
    afterAuthChange();
  } catch (e) {
    $('authError').textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}
async function logout() {
  try { await api('/logout', { method: 'POST', body: {} }); } catch { /* ignore */ }
  me = null;
  renderAuth();
  toast('You have been logged out.');
  afterAuthChange();
}
function afterAuthChange() {
  loadHomeStats();
  loadOverview();
  if ($('progress').classList.contains('active')) loadProgress();
}
function requireLogin(message) {
  if (me) return true;
  toast(message);
  openAuth('login');
  return false;
}

// ---------- Library ----------
function renderResources(items, target) {
  const el = $(target);
  el.innerHTML = items.length
    ? items.map((r) => `
      <div class="resource" onclick="openResource(${r.id})">
        <div class="cover ${escapeHtml(r.color)}"><span>${escapeHtml(r.title)}</span></div>
        <div class="resource-body">
          <div class="tag">${escapeHtml(r.type)}</div>
          <h3>${escapeHtml(r.title)}</h3>
          <p>${escapeHtml(r.desc)}</p>
          ${r.reason ? `<div class="reason">✦ ${escapeHtml(r.reason)}</div>` : ''}
          <div class="resource-foot"><span>${escapeHtml(r.time)}</span><span class="open-link">Read now ↗</span></div>
        </div>
      </div>`).join('')
    : '<div class="empty">No resources found. Try another search or category.</div>';
}
function showCount(n) { $('resourceCount').textContent = `${n} resource${n === 1 ? '' : 's'} found`; }

async function loadResources() {
  try {
    resources = (await api('/resources')).resources;
  } catch (e) {
    $('resourceGrid').innerHTML = `<div class="empty">${escapeHtml(e.message)}</div>`;
    $('homeResources').innerHTML = '';
    return;
  }
  renderResources(resources.slice(0, 3), 'homeResources');
  filterResources();
  $('statResources').textContent = pad(resources.length);
}

// Instant keyword filter while typing
function filterResources() {
  const q = $('librarySearch').value.trim().toLowerCase();
  $('searchNote').textContent = '';
  const list = resources.filter((r) => (activeCategory === 'All' || r.cat === activeCategory) && (r.title + ' ' + r.desc + ' ' + r.cat).toLowerCase().includes(q));
  renderResources(list, 'resourceGrid');
  showCount(list.length);
}
document.querySelectorAll('.chip[data-cat]').forEach((b) => b.addEventListener('click', () => {
  activeCategory = b.dataset.cat;
  document.querySelectorAll('.chip[data-cat]').forEach((x) => x.classList.toggle('active', x === b));
  filterResources();
}));

// AI search: understands meaning, not just matching words
async function runAISearch() {
  const q = $('librarySearch').value.trim();
  if (!q) { filterResources(); return; }
  const btn = $('aiSearchBtn');
  btn.disabled = true;
  btn.textContent = 'Searching…';
  $('searchNote').textContent = '✦ Asking the AI to find the best matches…';
  try {
    const data = await api('/ai/search', { method: 'POST', body: { query: q } });
    activeCategory = 'All';
    document.querySelectorAll('.chip[data-cat]').forEach((x) => x.classList.toggle('active', x.dataset.cat === 'All'));
    renderResources(data.results, 'resourceGrid');
    showCount(data.results.length);
    $('searchNote').textContent = data.mode === 'ai'
      ? `✦ AI picked these results for “${q}”.`
      : (data.note || 'Showing keyword matches.');
  } catch (e) {
    $('searchNote').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = '✦ AI search';
  }
}

function applyFont() { document.querySelectorAll('.reader p').forEach((p) => (p.style.fontSize = fontSize + 'px')); }
function changeFont(n) { fontSize = Math.max(13, Math.min(22, fontSize + n)); applyFont(); }

function renderContent(text) {
  return text.split(/\n{1,}/).map((line) => line.trim()).filter(Boolean)
    .map((line) => line.startsWith('## ') ? `<h2 style="font-size:18px">${escapeHtml(line.slice(3))}</h2>` : `<p>${escapeHtml(line)}</p>`).join('');
}
function setBookmarkButton(on) { $('bookmarkBtn').textContent = on ? '★ Bookmarked' : '☆ Bookmark'; }

async function openResource(id) {
  try {
    const { resource: r } = await api('/resources/' + id);
    currentResource = { id: r.id, title: r.title };
    $('readerTitle').textContent = r.title;
    $('readerCategory').textContent = r.cat.toUpperCase() + ' · ' + r.type;
    $('readerIntro').textContent = r.desc;
    $('readerBody').innerHTML = renderContent(r.content);
    setBookmarkButton(r.bookmarked);
    applyFont();
    navigate('reader');
    if (me) loadHomeStats();
  } catch (e) { toast(e.message); }
}
function randomResource() {
  if (!resources.length) return;
  const r = resources[Math.floor(Math.random() * resources.length)];
  toast('Your discovery: ' + r.title);
  openResource(r.id);
}
async function toggleBookmark() {
  if (!currentResource) { toast('Open a resource first.'); return; }
  if (!requireLogin('Log in to save bookmarks.')) return;
  try {
    const { bookmarked } = await api('/bookmarks/' + currentResource.id, { method: 'POST', body: {} });
    setBookmarkButton(bookmarked);
    toast(bookmarked ? 'Bookmark saved.' : 'Bookmark removed.');
  } catch (e) { toast(e.message); }
}

// ---------- AI Solver ----------
function renderContext() {
  const el = $('solverContext');
  if (solverResource) {
    el.style.display = 'flex';
    el.innerHTML = `<span>Using “${escapeHtml(solverResource.title)}” as context</span><button type="button" onclick="clearContext()" aria-label="Remove context">✕</button>`;
  } else {
    el.style.display = 'none';
  }
}
function clearContext() { solverResource = null; renderContext(); }
function askAboutResource() {
  if (!currentResource) { toast('Open a resource first.'); return; }
  solverResource = currentResource;
  renderContext();
  navigate('solver');
  $('question').focus();
}
function setPrompt(v) { $('question').value = v; $('question').focus(); }

function formatAnswer(text) {
  return escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
}
async function askAI() {
  const question = $('question').value.trim();
  if (!question) { toast('Type a question first.'); return; }
  if (!requireLogin('Log in to ask the AI.')) return;
  const btn = $('askBtn');
  const box = $('answer');
  btn.disabled = true;
  btn.textContent = 'Thinking…';
  box.innerHTML = '<span class="muted-small">✦ Thinking…</span>';
  box.classList.add('show');
  try {
    const body = { question };
    if (solverResource) body.resourceId = solverResource.id;
    if (material) body.material = material;
    const { answer } = await api('/ai/ask', { method: 'POST', body });
    box.innerHTML = '<b>Explanation</b><p>' + formatAnswer(answer) + '</p>';
  } catch (e) {
    box.innerHTML = '<b>Could not get an answer</b><p>' + escapeHtml(e.message) + '</p>';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generate explanation →';
  }
}

async function fileChosen(input) {
  const file = input.files[0];
  const label = $('fileName');
  if (!file) { material = ''; label.textContent = 'No file selected'; return; }
  const okType = /\.(txt|md)$/i.test(file.name) || file.type.startsWith('text/');
  if (!okType) { toast('Only .txt and .md files are supported for now.'); input.value = ''; return; }
  if (file.size > 300_000) { toast('That file is too large (limit 300 KB).'); input.value = ''; return; }
  material = (await file.text()).slice(0, 30000);
  label.innerHTML = `${escapeHtml(file.name)} attached · <button type="button" class="text-btn" onclick="removeFile()">Remove</button>`;
  toast('File attached. Ask a question about it.');
}
function removeFile() { material = ''; $('fileInput').value = ''; $('fileName').textContent = 'No file selected'; }

// ---------- Tests ----------
async function loadQuizzes() {
  if (quizzesLoaded) return;
  try {
    const { quizzes } = await api('/quizzes');
    $('quizList').innerHTML = quizzes.map((q) => `
      <div class="quiz">
        <div><h4>${escapeHtml(q.title)}</h4><p>${q.count} questions · ${escapeHtml(q.level)} · ${q.minutes} min</p></div>
        <span class="pill">${escapeHtml(q.level)}</span>
        <button class="btn" onclick="startQuiz(${q.id})">Start</button>
      </div>`).join('');
    $('statTests').textContent = pad(quizzes.length);
    quizzesLoaded = true;
  } catch (e) { $('quizList').innerHTML = `<div class="empty">${escapeHtml(e.message)}</div>`; }
}

async function startQuiz(id) {
  try {
    const { quiz } = await api('/quizzes/' + id);
    quizState = { quiz, index: 0, answers: new Array(quiz.questions.length).fill(null) };
    $('nextQuestion').style.display = '';
    $('quizArea').style.display = 'block';
    showQuestion();
    $('quizArea').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) { toast(e.message); }
}
function showQuestion() {
  const { quiz, index, answers } = quizState;
  const q = quiz.questions[index];
  $('quizHeading').textContent = quiz.title;
  $('quizNumber').textContent = `Question ${index + 1} of ${quiz.questions.length}`;
  $('quizQuestion').textContent = q.text;
  $('quizFeedback').textContent = '';
  $('nextQuestion').textContent = index === quiz.questions.length - 1 ? 'Finish quiz' : 'Next question →';
  $('quizOptions').innerHTML = q.options.map((o, i) =>
    `<button class="chip opt${answers[index] === i ? ' selected' : ''}" onclick="selectOption(${i})">${String.fromCharCode(65 + i)}. ${escapeHtml(o)}</button>`).join('');
}
function selectOption(i) {
  quizState.answers[quizState.index] = i;
  document.querySelectorAll('#quizOptions .opt').forEach((b, j) => b.classList.toggle('selected', j === i));
}
async function nextQuizQuestion() {
  if (!quizState) return;
  if (quizState.answers[quizState.index] === null) { toast('Choose an answer first.'); return; }
  if (quizState.index < quizState.quiz.questions.length - 1) { quizState.index++; showQuestion(); return; }
  const btn = $('nextQuestion');
  btn.disabled = true;
  try {
    const r = await api(`/quizzes/${quizState.quiz.id}/submit`, { method: 'POST', body: { answers: quizState.answers } });
    showQuizResult(r);
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; }
}
function showQuizResult(r) {
  const { quiz } = quizState;
  $('quizHeading').textContent = 'Quiz complete';
  $('quizNumber').textContent = `${r.score} / ${r.total}`;
  $('quizQuestion').textContent = `You scored ${r.score} out of ${r.total}.`;
  $('quizFeedback').textContent = r.saved ? 'Your score has been saved.' : 'Log in to save your scores.';
  $('nextQuestion').style.display = 'none';
  $('quizOptions').innerHTML = '<div class="review">' + r.results.map((res, i) => {
    const q = quiz.questions[i];
    const yours = res.chosen >= 0 ? q.options[res.chosen] : 'No answer';
    return `<div class="review-item ${res.correct ? 'ok' : 'bad'}">
      <b>${i + 1}. ${escapeHtml(q.text)}</b><br>
      Your answer: ${escapeHtml(yours)}${res.correct ? ' ✓' : ` ✗ · Correct: ${escapeHtml(q.options[res.correctIndex])}`}<br>
      <span class="muted-small">${escapeHtml(res.explanation)}</span></div>`;
  }).join('') + `</div><div style="margin-top:14px"><button class="btn" onclick="startQuiz(${quiz.id})">Try again</button></div>`;
  if (r.saved) { loadOverview(); loadHomeStats(); }
}

async function loadOverview() {
  const box = $('practiceOverview');
  if (!box) return;
  if (!me) {
    $('overviewHint').textContent = 'Log in to save scores and track your practice.';
    box.innerHTML = '<button class="btn" onclick="openAuth(\'login\')">Log in</button>';
    return;
  }
  try {
    const p = await api('/progress');
    $('overviewHint').textContent = 'Saved to your account.';
    box.innerHTML = `
      <div class="progress-row"><span>Quizzes attempted</span><b>${p.quizzesAttempted}</b></div>
      <div class="bar"><span style="width:${Math.min(100, p.quizzesAttempted * 20)}%"></span></div>
      <div class="progress-row"><span>Average score</span><b>${p.averageScore}%</b></div>
      <div class="bar"><span style="width:${p.averageScore}%"></span></div>`;
  } catch (e) { box.innerHTML = `<p class="muted-small">${escapeHtml(e.message)}</p>`; }
}

// ---------- Progress & home stats ----------
function goalRow(label, value, target) {
  const pct = Math.min(100, Math.round((value / target) * 100));
  return `<div class="progress-row"><span>${escapeHtml(label)}</span><b>${Math.min(value, target)}/${target}</b></div><div class="bar"><span style="width:${pct}%"></span></div>`;
}
async function loadProgress() {
  $('progressLocked').style.display = me ? 'none' : 'block';
  $('progressData').style.display = me ? 'block' : 'none';
  if (!me) return;
  try {
    const p = await api('/progress');
    $('pResources').textContent = pad(p.resourcesRead);
    $('attempted').textContent = pad(p.quizzesAttempted);
    $('average').textContent = p.averageScore + '%';
    $('pBookmarks').textContent = pad(p.bookmarks);
    const max = Math.max(1, ...p.activity.map((a) => a.count));
    $('activityBars').innerHTML = p.activity.map((a) => `<div title="${a.count} activities" style="height:${Math.max(4, Math.round((a.count / max) * 100))}%;${a.count ? '' : 'opacity:.35'}"></div>`).join('');
    $('activityLabels').innerHTML = p.activity.map((a) => `<span>${escapeHtml(a.day)}</span>`).join('');
    const topics = new Set(resources.map((r) => r.cat)).size || 5;
    $('goalsBox').innerHTML = goalRow(`Read ${resources.length || 8} resources`, p.resourcesRead, resources.length || 8)
      + goalRow('Complete 5 quizzes', p.quizzesAttempted, 5) + goalRow(`Explore ${topics} topics`, p.topicsRead, topics);
    $('recentList').innerHTML = p.recent.length
      ? p.recent.map((a) => `<div class="recent-row"><span>${escapeHtml(a.title)}</span><b>${a.score}/${a.total}</b></div>`).join('')
      : '<p class="muted-small">No quizzes taken yet. Try one from Tests &amp; Practice.</p>';
  } catch (e) { toast(e.message); }
}
async function loadHomeStats() {
  if (!me) { $('statStreak').textContent = '—'; $('statTopics').textContent = '—'; return; }
  try {
    const p = await api('/progress');
    $('statStreak').textContent = `${pad(p.streak)} day${p.streak === 1 ? '' : 's'}`;
    $('statTopics').textContent = pad(p.topicsRead);
  } catch { /* stats are optional */ }
}

// ---------- Start ----------
(async function init() {
  try { me = (await api('/me')).user; } catch { /* server offline: pages still render */ }
  renderAuth();
  await loadResources();
  loadQuizzes();
  loadHomeStats();
})();
