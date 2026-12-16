/* app.js — интерфейс тренажёра: рендер, навигация, проверка ответов, прогресс. */
(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var esc = function (s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  var fmtText = function (s) { return esc(s).replace(/\n/g, '<br>'); };
/* Показать заметное сообщение, если звук не удалось воспроизвести
     (раньше клик по кнопке молча «ничего не делал»). */
  function audioWarn(container) {
    var host = typeof container === 'string' ? $(container) : container;
    if (!host) return;
    var old = host.querySelector('.audio-warn');
    if (old) old.remove();
    var w = document.createElement('div');
    w.className = 'audio-warn';
    w.textContent = '⚠️ Аудио недоступно: браузер не поддерживает Web Audio или заблокировал звук.';
    host.appendChild(w);
    setTimeout(function () { if (w.parentNode) w.parentNode.removeChild(w); }, 6000);
  }

  /* Воспроизвести пример; при неудаче — показать внятное сообщение. */
  function tryPlay(spec, container) {
    if (!spec) return;
    var result = Synth.play(spec);
    if (result && typeof result.then === 'function') {
      result.then(function (ok) { if (!ok) audioWarn(container); });
    } else if (!result) audioWarn(container);
  }

  /* Сдвинуть все ноты примера на k полутонов (для слуховых задач со случайной тоникой) */
  function transposeSpec(spec, k) {
    if (!spec || !k) return spec;
    var mv = function (v) {
      return typeof v === 'string' ? midiName(noteMidi(v) + k) : Array.isArray(v) ? v.map(mv) : v;
    };
    var out = {};
    Object.keys(spec).forEach(function (key) { out[key] = mv(spec[key]); });
    return out;
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  var DIFF = {
    1: { label: 'Легко', cls: 'diff-1' },
    2: { label: 'Средне', cls: 'diff-2' },
    3: { label: 'Сложно', cls: 'diff-3' }
  };

  /* Сессионная БД (копия тем и задач) */
  var SessionDB = TasksDB.map(function (topic) {
    return {
      id: topic.id, title: topic.title, icon: topic.icon, description: topic.description,
      theory: topic.theory,
      tasks: topic.tasks.map(function (t) { return Object.assign({}, t, { hints: t.hints || [] }); })
    };
  });

  var getTopic = function (id) {
    for (var i = 0; i < SessionDB.length; i++) if (SessionDB[i].id === id) return SessionDB[i];
    return null;
  };
  var getTask = function (topicId, taskId) {
    var t = getTopic(topicId);
    if (!t) return null;
    for (var j = 0; j < t.tasks.length; j++) if (t.tasks[j].id === taskId) return t.tasks[j];
    return null;
  };

  var state = {
    topicId: null,
    taskId: null,
    order: [],
    index: 0,
    filter: 'all',
    hintsCount: {},
    sel: {},
    perm: {},  /* порядок вариантов в задачах с выбором: перемешивается один раз за сессию */
    gen: {},   /* текущий вариант задач-генераторов */
    taps: {},
    tapTimer: null,
    tapFinished: {},
    tapRuns: {},
    reviewOpened: {},
    dailyCache: null,
    dailyTask: null,
    dailyViewDay: null
  };

  /* Ошибка: последний ответ неверный или решение подсмотрено, а сами не решили */
  function hasError(id) {
    var s = Progress.getState(id);
    return !!(s.lastWrong || (s.revealed && !s.solved));
  }

  /* Точность по теме: верных проверок / всех проверок, null — ещё не отвечали */
  function accuracy(topic) {
    var a = 0, c = 0;
    topic.tasks.forEach(function (t) { var s = Progress.getState(t.id); a += s.attempts || 0; c += s.correct || 0; });
    return a ? Math.round(c / a * 100) : null;
  }

  /* ---------- Прогресс ---------- */
  function firstTry(topic) {
    var a = 0, c = 0;
    topic.tasks.forEach(function (t) {
      var s = Progress.getState(t.id);
      a += s.firstAttempts || 0;
      c += s.firstCorrect || 0;
    });
    return a ? ' · с первого раза без подсказки: ' + c + ' / ' + a : '';
  }

  function roundId(task) {
    return String(Progress.localDay()) + ':' + (task.practiceId || 'fixed');
  }

  function totals() {
    var solved = 0, total = 0;
    SessionDB.forEach(function (topic) {
      topic.tasks.forEach(function (task) { total++; if (Progress.isSolved(task.id)) solved++; });
    });
    return { solved: solved, total: total };
  }

  function renderGlobalProgress() {
    var t = totals();
    var pct = t.total ? Math.round(t.solved / t.total * 100) : 0;
    $('#global-progress').innerHTML =
      '<div class="gprog-bar"><div class="gprog-fill" style="width:' + pct + '%"></div></div>' +
      '<span class="gprog-text">' + t.solved + ' / ' + t.total + ' решено</span>';
  }

  /* ---------- Представления ---------- */
  function showView(name) {
    ['home', 'topic', 'task', 'today'].forEach(function (v) {
      $('#view-' + v).classList.toggle('hidden', v !== name);
    });
    window.scrollTo(0, 0);
  }

  function renderHome() {
    var daily = Progress.getDaily() || state.dailyCache;
    var dailyLabel = 'Открыть занятие';
    if (validDaily(daily)) {
      if (daily.guitarDone && daily.tasks.every(function (t) { return daily.done.indexOf(t.taskId) >= 0; })) {
        dailyLabel = 'Посмотреть занятие';
      } else if (daily.done.length || daily.guitarDone) {
        dailyLabel = 'Продолжить занятие';
      }
    }
    $('#btn-today').textContent = dailyLabel;
    $('#topics-grid').innerHTML = SessionDB.map(function (topic) {
      var solved = topic.tasks.filter(function (t) { return Progress.isSolved(t.id); }).length;
      var pct = Math.round(solved / topic.tasks.length * 100);
      var acc = accuracy(topic);
      var errs = topic.tasks.filter(function (t) { return hasError(t.id); }).length;
      return '<a class="topic-card" href="#t-' + topic.id + '">' +
        '<div class="topic-icon">' + topic.icon + '</div>' +
        '<div style="flex:1">' +
        '<div class="topic-name">' + esc(topic.title) + '</div>' +
        '<div class="topic-desc">' + esc(topic.description) + '</div>' +
        '<div class="topic-progress-row">' +
        '<div class="prog-bar"><div class="prog-fill" style="width:' + pct + '%"></div></div>' +
        '<span>' + solved + ' / ' + topic.tasks.length + '</span>' +
        '</div>' +
        (acc !== null || errs ? '<div class="topic-stats">' + (acc !== null ? 'точность ' + acc + '%' : '') + (errs ? (acc !== null ? ' · ' : '') + '⚠️ ошибок: ' + errs : '') + '</div>' : '') +
        '</div></a>';
    }).join('');
    renderGlobalProgress();
  }

  /* ---------- Занятие на сегодня ---------- */
  function validDaily(lesson) {
    return !!lesson && lesson.day === Progress.localDay() && Array.isArray(lesson.tasks) &&
      Array.isArray(lesson.done) && !!getTopic(lesson.topicId) &&
      lesson.tasks.every(function (step) { return step && !!getTask(step.topicId, step.taskId); });
  }

  function dailySession() {
    var stored = Progress.getDaily();
    var lesson = validDaily(stored) ? stored : state.dailyCache;
    if (!validDaily(lesson)) {
      var now = Date.now();
      lesson = DailyLesson.plan(SessionDB, Progress.getProgress(), Progress.localDay(now), now);
      if (lesson) Progress.saveDaily(lesson);
    }
    state.dailyCache = lesson;
    return lesson;
  }

  function dailyHref(lesson, step) {
    return '#today/' + lesson.day + '/' + encodeURIComponent(step.taskId);
  }

  function renderDaily() {
    var lesson = dailySession();
    if (!lesson) {
      $('#daily-summary').textContent = 'Пока нет доступных заданий.';
      return;
    }
    state.dailyViewDay = lesson.day;
    var finished = lesson.tasks.filter(function (t) { return lesson.done.indexOf(t.taskId) >= 0; }).length;
    var total = lesson.tasks.length + 1;
    var done = finished + (lesson.guitarDone ? 1 : 0);
    var theme = getTopic(lesson.topicId).title;
    $('#daily-summary').textContent = done === total
      ? 'Занятие завершено: ' + done + ' / ' + total + '. Новый набор появится завтра.'
      : 'Тема: ' + theme + ' · Готово ' + done + ' из ' + total + ' · 10–15 минут';
    $('#daily-tasks').innerHTML = lesson.tasks.map(function (step) {
      var task = getTask(step.topicId, step.taskId);
      var solved = lesson.done.indexOf(step.taskId) >= 0;
      return '<a class="daily-step" href="' + dailyHref(lesson, step) + '">' +
        '<span>' + esc(task.title) + '<small>' + (step.review
          ? 'Повторение · ' + esc(getTopic(step.topicId).title) : 'Текущая тема') + '</small></span>' +
        (solved ? '<span class="daily-step-done">✓ Готово</span>' : '<span aria-hidden="true">→</span>') + '</a>';
    }).join('') + (lesson.tasks.some(function (step) { return step.review; })
      ? '' : '<p class="daily-note">Сегодня нет ошибок, срок повторения которых уже наступил.</p>');
    $('#daily-guitar').textContent = DailyLesson.guitar(lesson.topicId);
    $('#daily-guitar-done').checked = lesson.guitarDone;
  }

  function markDailyTask(task) {
    if (!state.dailyTask) return false;
    var lesson = dailySession();
    if (!lesson || lesson.day !== state.dailyTask.day ||
        !lesson.tasks.some(function (step) { return step.taskId === task.id; })) return false;
    if (lesson.done.indexOf(task.id) < 0) {
      lesson.done.push(task.id);
      Progress.saveDaily(lesson);
    }
    return true;
  }

  function nextDailyTask() {
    var lesson = dailySession();
    if (!state.dailyTask || !lesson || lesson.day !== state.dailyTask.day) {
      location.hash = '#today';
      return;
    }
    var index = lesson.tasks.findIndex(function (step) { return step.taskId === state.dailyTask.taskId; });
    var next = lesson.tasks.slice(index + 1).find(function (step) { return lesson.done.indexOf(step.taskId) < 0; });
    location.hash = next ? dailyHref(lesson, next) : '#today';
  }

  function currentTopic() { return getTopic(state.topicId); }
  /* Для генератора возвращает текущий вариант (создаёт новый, если его нет) */
  function currentTask() {
    var t = getTask(state.topicId, state.taskId);
    if (!t || !t.generate) return t;
    if (!state.gen[t.id]) {
      state.gen[t.id] = Object.assign({}, t, t.generate(), { practiceId: Date.now() + '-' + Math.random() });
      delete state.perm[t.id];
      state.sel[t.id] = [];
      state.hintsCount[t.id] = 0;
      Progress.setAnswer(t.id, null);
    }
    return state.gen[t.id];
  }

  function taskById(topic, id) {
    for (var i = 0; i < topic.tasks.length; i++) if (topic.tasks[i].id === id) return topic.tasks[i];
    return null;
  }

  function visibleTasks(topic) {
    var order = (state.orderTopic === topic.id && state.order.length)
      ? state.order
      : topic.tasks.map(function (t) { return t.id; });
    var out = [];
    for (var i = 0; i < order.length; i++) {
      var t = taskById(topic, order[i]);
      if (!t) continue;
      if (state.filter === 'solved' && !Progress.isSolved(t.id)) continue;
      if (state.filter === 'unsolved' && Progress.isSolved(t.id)) continue;
      if (state.filter === 'errors' && !hasError(t.id)) continue;
      if (state.filter === 'review' && !Progress.isDue(t.id)) continue;
      out.push(t);
    }
    return out;
  }

  function statusLabel(taskId) {
    var s = Progress.getState(taskId);
    if (s.solved && s.hinted) return '✨ решена с подсказкой';
    if (s.solved) return '✅ решена';
    if (s.revealed) return '📖 решение показано';
    if (s.hinted) return '💡 подсказка';
    return '';
  }

  /* Обновить статус текущей задачи (после проверки, подсказки или решения) */
  function updateTaskStatus() {
    var task = currentTask();
    if (task) $('#task-status').textContent = statusLabel(task.id);
  }

function renderTopic() {
    var topic = currentTopic();
    if (!topic) { location.hash = ''; return; }
    $('#topic-title').textContent = topic.icon + ' ' + topic.title;
    $('#topic-description').textContent = topic.description;

    var solved = topic.tasks.filter(function (t) { return Progress.isSolved(t.id); }).length;
    var pct = Math.round(solved / topic.tasks.length * 100);
    $('#topic-progress').innerHTML =
      '<div class="prog-bar wide"><div class="prog-fill" style="width:' + pct + '%"></div></div>' +
      '<span>' + solved + ' / ' + topic.tasks.length + ' решено' + (accuracy(topic) !== null ? ' · точность ' + accuracy(topic) + '%' : '') + firstTry(topic) + '</span>';

    var filters = [
      { id: 'all', label: 'Все' },
      { id: 'unsolved', label: 'Не решённые' },
      { id: 'solved', label: 'Решённые' },
      { id: 'errors', label: '⚠️ С ошибками' },
      { id: 'review', label: '🔁 Повторить сегодня: ' + topic.tasks.filter(function (t) { return Progress.isDue(t.id); }).length }
    ];
    $('#topic-filters').innerHTML = filters.map(function (f) {
      return '<button class="chip' + (state.filter === f.id ? ' active' : '') + '" data-filter="' + f.id + '">' + f.label + '</button>';
    }).join('');

    var tasks = visibleTasks(topic);

    $('#task-list').innerHTML = tasks.map(function (t, i) {
      var st = statusLabel(t.id);
      var dots = [1, 2, 3].map(function (n) {
        return '<span class="diff-dot" style="background:' + (n <= t.difficulty ? 'var(--accent)' : 'var(--border)') + '"></span>';
      }).join('');
      var icon = st.indexOf('✅') >= 0 ? '✅' : st.indexOf('✨') >= 0 ? '✨' : st.indexOf('📖') >= 0 ? '📖' : st.indexOf('💡') >= 0 ? '💡' : '';
      if (hasError(t.id)) { icon = '⚠️'; st = 'последний ответ неверный'; }
      return '<div class="task-item" data-goto="#task-' + state.topicId + '/' + t.id + '">' +
        '<div class="task-num">' + (i + 1) + '</div>' +
        '<div class="task-item-title">' + esc(t.title) + '</div>' +
        '<div class="diff-dots">' + dots + '</div>' +
        '<div class="task-item-status">' + (icon ? '<span title="' + st + '">' + icon + '</span>' : '') + '</div>' +
        '</div>';
    }).join('');
  }

  /* ---------- Гриф ---------- */
  function renderFretboard(container, selected) {
    var selKeys = (selected || []).map(function (c) { return c.string + ':' + c.fret; });
    var showNotes = Progress.getShowNotes();
    var nums = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

    var head = '<div class="fret-head"><div class="fret-fret-label">Струна</div>' +
      nums.map(function (f) { return '<div class="fret-label">' + f + '</div>'; }).join('') + '</div>';

    var rows = [];
    for (var s = 1; s <= 6; s++) {
      var cellsHtml = nums.map(function (f) {
        var key = s + ':' + f;
        var on = selKeys.indexOf(key) >= 0;
        var mark = (f === 3 || f === 5 || f === 7 || f === 9) ? '•' : f === 12 ? '◎' : '';
        return '<button class="fret-note' + (on ? ' selected' : '') + '" data-s="' + s + '" data-f="' + f + '"' +
          ' aria-pressed="' + on + '" aria-label="Струна ' + s + ', лад ' + f + (showNotes ? ', ' + fretName(s, f) : '') + '">' +
          (showNotes ? fretName(s, f) : '') + (mark ? '<span class="fret-marker">' + mark + '</span>' : '') + '</button>';
      }).join('');
      rows.push('<div class="fret-head"><div class="fret-fret-label">' + STRING_NOTES[s - 1] + '</div>' + cellsHtml + '</div>');
    }

    container.innerHTML =
      '<div class="fret-wrap"><div class="fret-board">' + head + rows.join('') + '</div></div>' +
      '<div class="play-area"><button class="btn-play" id="play-selection">🔊 Сыграть отмеченное</button>' +
      '<button class="btn ghost sm" id="toggle-notes">' + (showNotes ? '🙈 Скрыть ноты' : '🏷 Показать ноты') + '</button></div>' +
      '<div class="fretboard-hint">1-я струна (high e) сверху, 6-я (low E) снизу. Клик — отметить ноту. Подписи нот лучше включать, только если застряли.</div>';

    container.onclick = function onClick(e) {
      var btn = e.target.closest('.fret-note');
      if (btn) {
        var cell = { string: parseInt(btn.getAttribute('data-s'), 10), fret: parseInt(btn.getAttribute('data-f'), 10) };
        var arr = (state.sel[state.taskId] || []).slice();
        var i = -1;
        for (var k = 0; k < arr.length; k++) {
          if (arr[k].string === cell.string && arr[k].fret === cell.fret) { i = k; break; }
        }
        if (i >= 0) arr.splice(i, 1); else arr.push(cell);
        state.sel[state.taskId] = arr;
        Progress.setAnswer(state.taskId, arr);
        renderFretboard(container, arr);
        return;
      }
      if (e.target.closest('#toggle-notes')) {
        Progress.setShowNotes(!Progress.getShowNotes());
        if (Progress.getShowNotes()) {
          var task = currentTask();
          Progress.markAssisted(task.id, roundId(task));
          updateTaskStatus();
        }
        renderFretboard(container, state.sel[state.taskId] || []);
        return;
      }
      var playBtn = e.target.closest('#play-selection');
      if (playBtn) {
        var cur = state.sel[state.taskId] || [];
        if (cur.length) {
          var sorted = cur.slice().sort(function (a, b) { return a.string - b.string || a.fret - b.fret; });
          var notes = sorted.map(function (c) { return midiName(fretMidi(c.string, c.fret)); });
          tryPlay({ notes: notes }, container);
        }
      }
    };
  }

  /* ---------- Форма ответа ---------- */
  function renderTaskAnswer(container, task) {
    container.innerHTML = '';
    container.onclick = null;

    if (task.kind === 'text') {
      var savedTxt = Progress.getAnswer(task.id);
      container.innerHTML =
        '<input type="text" id="answer-input" class="answer-input" placeholder="Ваш ответ..." autocomplete="off" autocapitalize="off" value="' + esc(typeof savedTxt === 'string' ? savedTxt : '') + '">' +
        '<div class="answer-input-hint">Напишите ответ и нажмите Enter или кнопку «✓ Проверить».</div>';
      var input = container.querySelector('#answer-input');
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') checkCurrent(); });
      input.addEventListener('input', function () { Progress.setAnswer(task.id, input.value); });
    } else if (task.kind === 'choice') {
      var savedIdx = parseInt(Progress.getAnswer(task.id), 10);
      var order = state.perm[task.id] || (state.perm[task.id] = shuffle(task.options.map(function (_, i) { return i; })));
      container.innerHTML = '<div class="option-list">' + order.map(function (i) {
        return '<button class="option-btn' + (i === savedIdx ? ' selected' : '') + '" data-i="' + i + '" aria-pressed="' + (i === savedIdx) + '">' + esc(task.options[i]) + '</button>';
      }).join('') + '</div>';
      container.onclick = function (e) {
        var b = e.target.closest('.option-btn');
        if (!b) return;
        var i = parseInt(b.getAttribute('data-i'), 10);
        Progress.setAnswer(task.id, i);
        var all = container.querySelectorAll('.option-btn');
        for (var k = 0; k < all.length; k++) {
          var on = parseInt(all[k].getAttribute('data-i'), 10) === i;
          all[k].classList.toggle('selected', on);
          all[k].setAttribute('aria-pressed', on);
        }
      };
    } else if (task.kind === 'tap') {
      var beat = 60000 / task.tap.bpm;
      var clicks = 4 + Math.ceil(task.tap.pattern[task.tap.pattern.length - 1] + 1);
      container.innerHTML =
        '<div class="tap-area"><button class="btn" id="tap-start">▶ Старт</button>' +
        '<button class="btn primary tap-btn" id="tap-btn" disabled>👆 Тап</button></div>' +
        '<div class="answer-input-hint" id="tap-info">' + task.tap.bpm + ' BPM · 4 щелчка отсчёта, затем ' + task.tap.pattern.length + ' нажатий. Проверка — сама, после последнего щелчка.</div>';
      var tapBtn = container.querySelector('#tap-btn');
      var tap = function () {
        var arr = state.taps[task.id];
        if (!arr) return;
        arr.push(performance.now() - Synth.startedAt());
        $('#tap-info').textContent = 'Нажатий: ' + arr.length + ' из ' + task.tap.pattern.length;
      };
      tapBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); tap(); });
      tapBtn.addEventListener('keydown', function (e) {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (!e.repeat) tap(); }
      });
      container.querySelector('#tap-start').addEventListener('click', function () {
        clearTimeout(state.tapTimer);
        state.taps[task.id] = [];
        state.tapFinished[task.id] = false;
        state.tapRuns[task.id] = Date.now() + '-' + Math.random();
        tapBtn.disabled = false;
        tapBtn.focus();
        tryPlay({ click: { bpm: task.tap.bpm, beats: clicks } }, container);
        state.tapTimer = setTimeout(function () {
          tapBtn.disabled = true;
          state.tapFinished[task.id] = true;
          if (state.taskId === task.id) checkCurrent();
        }, (clicks + 1) * beat);
      });
    } else if (task.kind === 'fretboard') {
      var savedCells = Progress.getAnswer(task.id);
      if (!Array.isArray(savedCells)) savedCells = [];
      state.sel[task.id] = savedCells;
      renderFretboard(container, savedCells);
    }
  }

  function collectCurrentAnswer() {
    var task = currentTask();
    if (!task) return '';
    if (task.kind === 'text') {
      var inp = $('#answer-input');
      return inp ? inp.value : '';
    }
    if (task.kind === 'choice') {
      var idx = parseInt(Progress.getAnswer(task.id), 10);
      return isNaN(idx) ? -1 : idx;
    }
    if (task.kind === 'fretboard') return state.sel[task.id] || [];
    if (task.kind === 'tap') return state.taps[task.id] || [];
    return '';
  }

  /* ---------- Проверка ---------- */
  function checkCurrent() {
    var task = currentTask();
    if (!task) return;
    if (task.kind === 'tap' && !state.tapFinished[task.id]) return;
    var answer = collectCurrentAnswer();
    if ((task.kind === 'choice' && answer < 0) ||
        (task.kind === 'text' && !answer.trim()) ||
        (task.kind === 'fretboard' && !answer.length)) {
      renderResult(task, { pass: false, message: 'Сначала дайте ответ.' });
      return;
    }
    if (task.kind === 'fretboard' && Progress.getShowNotes()) Progress.markAssisted(task.id, roundId(task));
    var res = Runner.check(task, answer);
    var key = Runner.answerKey(task, answer);
    if (task.kind === 'tap') key = state.tapRuns[task.id] + ':' + key;
    var outcome = Progress.recordAttempt(task.id, roundId(task), key, res.pass);
    if (res.pass && state.dailyTask) {
      res.message += markDailyTask(task) ? ' Зачтено в занятии.' : ' Откройте занятие заново: начался новый день.';
    }
    if (res.pass && task.generate && !state.dailyTask) res.message += ' Жмите «🔁 Новый вариант», чтобы потренироваться ещё.';
    if (!res.pass && !res.feedback && outcome.wrong >= 2 && task.kind !== 'tap') {
      var missed = res.missingCells && res.missingCells[0];
      if (missed) res.feedback = 'Одна из пропущенных позиций: струна ' + missed.string + ', лад ' + missed.fret + '.';
      else if (task.hints.length) res.feedback = task.hints[0];
    }
    if (res.feedback) Progress.markAssisted(task.id, roundId(task));
    renderResult(task, res);
    updateTaskStatus();
    renderGlobalProgress();
  }

  function fmtAnswer(v) {
    if (v === null || typeof v === 'undefined') return '—';
    if (Array.isArray(v)) return v.length ? v.join(', ') : '—';
    return String(v);
  }

  function renderResult(task, res) {
    $('#results-card').classList.remove('hidden');
    $('#results-summary').innerHTML =
      '<div class="results-summary ' + (res.pass ? 'summary-ok' : 'summary-error') + '">' +
      (res.pass ? '✅ ' : '❌ ') + esc(res.message) + '</div>';
    if (res.pass) {
      $('#results-list').innerHTML = '';
    } else {
      $('#results-list').innerHTML =
        '<div class="result fail"><div class="result-head">Ваш ответ</div>' +
        '<div class="result-line"><code>' + esc(fmtAnswer(res.actual)) + '</code></div></div>' +
        (res.feedback ? '<div class="hint">💡 ' + esc(res.feedback) + '</div>' : '');
    }
  }
/* ---------- Страница задачи ---------- */
  function showTask() {
    var task = currentTask();
    if (!task) { location.hash = '#t-' + state.topicId; return; }
    var topic = currentTopic();
    var diff = DIFF[task.difficulty] || DIFF[1];

    $('#task-difficulty').textContent = diff.label;
    $('#task-difficulty').className = 'badge ' + diff.cls;
    $('#task-topic-label').textContent = topic.icon + ' ' + topic.title;
    $('#task-title').textContent = task.title;
    $('#task-question').innerHTML = fmtText(task.question);
    $('#task-status').textContent = statusLabel(task.id);
    $('#btn-regen').classList.toggle('hidden', !task.generate || !!state.dailyTask);
    $('#btn-shuffle-task').classList.toggle('hidden', !!state.dailyTask);
    $('#btn-back-topic').textContent = state.dailyTask ? '← К занятию' : '← К списку задач';
    $('#btn-next-task').textContent = state.dailyTask ? 'Следующее в занятии →' : 'Следующая задача →';
    clearTimeout(state.tapTimer);
    state.tapFinished[task.id] = false;
    var day = Progress.localDay();
    var saved = Progress.getState(task.id);
    if (Progress.isDue(task.id) && state.reviewOpened[task.id] !== day &&
        (!saved.round || saved.round.id !== roundId(task))) {
      Progress.setAnswer(task.id, null);
      state.hintsCount[task.id] = 0;
      state.reviewOpened[task.id] = day;
    }

    $('#play-area').innerHTML = '';
    var shift = task.randomRoot ? Math.floor(Math.random() * 12) - 5 : 0;
    if (task.play) {
      var btnPlay = document.createElement('button');
      btnPlay.className = 'btn-play';
      btnPlay.textContent = '🔊 Сыграть пример';
      btnPlay.addEventListener('click', function () { tryPlay(transposeSpec(task.play, shift), $('#play-area')); });
      $('#play-area').appendChild(btnPlay);
    }

    if (typeof state.hintsCount[task.id] !== 'number') state.hintsCount[task.id] = 0;
    var hc = state.hintsCount[task.id];
    var hints = task.hints || [];
    $('#hints-block').innerHTML = hints.slice(0, hc).map(function (h) {
      return '<div class="hint">💡 ' + esc(h) + '</div>';
    }).join('');
    $('#btn-hint').disabled = hc >= hints.length && hints.length > 0;
    $('#btn-hint').textContent = (hc >= hints.length && hints.length) ? 'Подсказок больше нет' : '💡 Показать подсказку';
    $('#results-card').classList.add('hidden');

    renderTaskAnswer($('#answer-area'), task);
  }

  function showNextHint(task) {
    if (!task || !task.hints || !task.hints.length) return;
    state.hintsCount[task.id] = (state.hintsCount[task.id] || 0) + 1;
    Progress.markAssisted(task.id, roundId(task));
    var shown = task.hints.slice(0, state.hintsCount[task.id]);
    $('#hints-block').innerHTML = shown.map(function (h) {
      return '<div class="hint">💡 ' + esc(h) + '</div>';
    }).join('');
    if (state.hintsCount[task.id] >= task.hints.length) {
      $('#btn-hint').textContent = 'Подсказок больше нет';
      $('#btn-hint').disabled = true;
    }
    updateTaskStatus();
  }

  function showSolution(task) {
    if (!task) return;
    Progress.markAssisted(task.id, roundId(task), true);
    $('#hints-block').innerHTML = '';
    $('#results-summary').innerHTML = '<div class="summary-partial">Решение показано 📖 — задача не засчитана. Ответьте сами, и она станет «решена с подсказкой» ✨</div>';
    $('#results-list').innerHTML =
      '<div class="solution-title">📖 Ответ и пояснение</div>' +
      '<div class="solution-code">' + esc(task.solution) + '</div>' +
      (task.solutionNote ? '<div class="solution-note">' + esc(task.solutionNote) + '</div>' : '');
    $('#results-card').classList.remove('hidden');
    updateTaskStatus();
    renderGlobalProgress();
  }

  /* ---------- Модалки ---------- */
  var modalCb = null;
  var lastFocus = null;  /* куда вернуть фокус после закрытия окна */
  function openModal(title, body, cb) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = body;
    modalCb = cb;
    lastFocus = document.activeElement;
    $('#modal-backdrop').classList.remove('hidden');
    $('#modal-ok').focus();
  }
  function closeModal(ok) {
    if ($('#modal-backdrop').classList.contains('hidden')) return;
    $('#modal-backdrop').classList.add('hidden');
    if (lastFocus) lastFocus.focus();
    if (ok && modalCb) { var cb = modalCb; modalCb = null; cb(); }
  }

  /* ---------- Теория ---------- */
  /* Схема грифа: { caption, frets: [от, до], muted: [струны], cells: [{ s, f, n: подпись, r: корень }] } */
  function renderDiagram(d) {
    var nums = [];
    for (var f = d.frets[0]; f <= d.frets[1]; f++) nums.push(f);
    var grid = ' style="grid-template-columns: 30px repeat(' + nums.length + ', minmax(24px, 1fr))"';
    var rows = ['<div class="fret-head"' + grid + '><div></div>' + nums.map(function (f) { return '<div class="fret-label">' + f + '</div>'; }).join('') + '</div>'];
    for (var s = 1; s <= 6; s++) {
      var label = (d.muted || []).indexOf(s) >= 0 ? '×' : STRING_NOTES[s - 1].replace(/\d/, '');
      rows.push('<div class="fret-head"' + grid + '><div class="fret-fret-label">' + label + '</div>' + nums.map(function (f) {
        var c = (d.cells || []).filter(function (x) { return x.s === s && x.f === f; })[0];
        return '<div class="fret-note' + (c ? ' selected' : '') + (c && c.r ? ' root-mark' : '') + '">' + (c ? esc(c.n || '●') : '') + '</div>';
      }).join('') + '</div>');
    }
    return '<figure class="diagram"><div class="fret-wrap"><div class="fret-board diagram-board" style="max-width: ' + (30 + nums.length * 52) + 'px" role="img" aria-label="' + esc(d.caption) + '">' +
      rows.join('') + '</div></div><figcaption>' + esc(d.caption) + '</figcaption></figure>';
  }

  function openTheory(topicId) {
    var topic = getTopic(topicId);
    if (!topic) return;
    $('#theory-topic-icon').textContent = topic.icon;
    $('#theory-topic-title').textContent = topic.title;
    $('#theory-content').innerHTML = (topic.theory || []).map(function (sec, i) {
      var playHtml = sec.play ? '<button class="btn-play theory-play" data-thplay="' + i + '">🔊 Прослушать</button>' : '';
      return '<div class="theory-section"><h3 class="theory-h">' + (i + 1) + '. ' + esc(sec.h) + '</h3>' +
        fmtText(sec.text) +
        (sec.code ? '<pre class="inline-code solution-code">' + esc(sec.code) + '</pre>' : '') +
        (sec.diagrams || []).map(renderDiagram).join('') +
        playHtml + '</div>';
    }).join('');
    lastFocus = document.activeElement;
    $('#theory-backdrop').classList.remove('hidden');
    $('#theory-close').focus();
  }
  function closeTheory() {
    if ($('#theory-backdrop').classList.contains('hidden')) return;
    $('#theory-backdrop').classList.add('hidden');
    if (lastFocus) lastFocus.focus();
  }

  /* ---------- Навигация ---------- */
  function resetOrder(topic) {
    state.orderTopic = topic.id;
    state.order = topic.tasks.map(function (t) { return t.id; });
    state.index = 0;
  }

  function navigate() {
    var h = location.hash || '';
    state.dailyTask = null;
    if (h === '#today') {
      clearTimeout(state.tapTimer);
      state.topicId = null;
      state.taskId = null;
      showView('today');
      renderDaily();
    } else if (h.indexOf('#today/') === 0) {
      var lesson = dailySession();
      var dailyStep = lesson && lesson.tasks.find(function (step) { return h === dailyHref(lesson, step); });
      if (!dailyStep) { location.replace('#today'); return; }
      state.dailyTask = { day: lesson.day, taskId: dailyStep.taskId };
      state.topicId = dailyStep.topicId;
      state.taskId = dailyStep.taskId;
      showView('task');
      showTask();
    } else if (h.indexOf('#task-') === 0) {
      var parts = h.slice(6).split('/');
      var tid = parts[0], tkid = parts[1];
      var topic = getTopic(tid);
      if (!topic) { location.hash = ''; return; }
      state.topicId = tid;
      if (state.orderTopic !== tid) resetOrder(topic);
      state.taskId = tkid;
      state.index = state.order.indexOf(tkid);
      if (state.index < 0) {
        var fallback = state.order[0];
        if (fallback && fallback !== tkid) {
          location.replace('#task-' + tid + '/' + fallback);
          return;
        }
        state.index = 0;
        state.taskId = fallback || tkid;
      }
      showView('task');
      showTask();
    } else if (h.indexOf('#t-') === 0) {
      var id2 = h.slice(3);
      var t2 = getTopic(id2);
      if (!t2) { location.hash = ''; return; }
      state.topicId = id2;
      if (state.orderTopic !== id2) resetOrder(t2);
      showView('topic');
      renderTopic();
    } else {
      state.topicId = null;
      showView('home');
      renderHome();
    }
    renderGlobalProgress();
  }
/* ---------- События ---------- */
  function bindEvents() {
    $('#btn-home').addEventListener('click', function () { location.hash = ''; });
    $('#btn-back-home').addEventListener('click', function () { location.hash = ''; });
    $('#btn-reset-progress').addEventListener('click', function () {
      openModal('Сбросить прогресс?', 'Все отметки «решено» и сохранённые ответы будут удалены. Это действие нельзя отменить.', function () {
        Progress.resetAll();
        state.sel = {};
        state.gen = {};
        state.hintsCount = {};
        state.reviewOpened = {};
        state.dailyCache = null;
        renderHome();
      });
    });
    $('#btn-back-topic').addEventListener('click', function () { location.hash = state.dailyTask ? '#today' : '#t-' + state.topicId; });
    $('#daily-guitar-done').addEventListener('change', function (e) {
      var lesson = dailySession();
      if (!lesson || lesson.day !== state.dailyViewDay) { renderDaily(); return; }
      lesson.guitarDone = e.target.checked;
      Progress.saveDaily(lesson);
      renderDaily();
    });

    $('#btn-shuffle').addEventListener('click', function () {
      var topic = currentTopic();
      if (!topic) return;
      state.order = shuffle(topic.tasks.map(function (t) { return t.id; }));
      state.orderTopic = topic.id;
      renderTopic();
    });
    $('#btn-shuffle-task').addEventListener('click', function () {
      var topic = currentTopic();
      if (!topic) return;
      var vis = visibleTasks(topic);
      if (vis.length < 2) return;
      var idx;
      do { idx = Math.floor(Math.random() * vis.length); } while (vis[idx].id === state.taskId);
      location.hash = '#task-' + state.topicId + '/' + vis[idx].id;
    });
    $('#btn-next-task').addEventListener('click', function () {
      if (state.dailyTask) { nextDailyTask(); return; }
      var topic = currentTopic();
      if (!topic) return;
      var vis = visibleTasks(topic);
      if (!vis.length) return;
      var pos = -1;
      for (var i = 0; i < vis.length; i++) if (vis[i].id === state.taskId) { pos = i; break; }
      var next = vis[(pos + 1) % vis.length];
      location.hash = '#task-' + state.topicId + '/' + next.id;
    });

    $('#btn-check').addEventListener('click', checkCurrent);
    $('#btn-reset').addEventListener('click', function () {
      var task = currentTask();
      if (!task) return;
      Progress.setAnswer(task.id, task.kind === 'choice' ? null : (task.kind === 'fretboard' ? [] : ''));
      state.sel[task.id] = [];
      state.taps[task.id] = null;
      state.tapFinished[task.id] = false;
      clearTimeout(state.tapTimer);
      $('#results-card').classList.add('hidden');
      renderTaskAnswer($('#answer-area'), task);
    });
    $('#btn-hint').addEventListener('click', function () { showNextHint(currentTask()); });
    $('#btn-regen').addEventListener('click', function () {
      delete state.gen[state.taskId];
      showTask();
    });
    $('#btn-solution').addEventListener('click', function () {
      openModal('Показать решение?', 'Задача не будет засчитана как решённая, пока вы не ответите сами.', function () {
        showSolution(currentTask());
      });
    });

    $('#btn-theory').addEventListener('click', function () { openTheory(state.topicId); });
    $('#btn-theory-task').addEventListener('click', function () { openTheory(state.topicId); });
    $('#theory-close').addEventListener('click', closeTheory);
    $('#theory-start').addEventListener('click', closeTheory);
    $('#theory-backdrop').addEventListener('click', function (e) { if (e.target === $('#theory-backdrop')) closeTheory(); });
    $('#theory-content').addEventListener('click', function (e) {
      var b = e.target.closest('[data-thplay]');
      if (!b) return;
      var t = getTopic(state.topicId);
      var sec = t && t.theory ? t.theory[parseInt(b.getAttribute('data-thplay'), 10)] : null;
      if (sec && sec.play) { tryPlay(sec.play, $('#theory-content')); }
    });

    $('#topic-filters').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-filter]');
      if (btn) { state.filter = btn.getAttribute('data-filter'); renderTopic(); }
    });
    $('#task-list').addEventListener('click', function (e) {
      var item = e.target.closest('[data-goto]');
      if (item) location.hash = item.getAttribute('data-goto');
    });

    $('#modal-ok').addEventListener('click', function () { closeModal(true); });
    $('#modal-cancel').addEventListener('click', function () { closeModal(false); });
    $('#modal-backdrop').addEventListener('click', function (e) { if (e.target === $('#modal-backdrop')) closeModal(false); });

    document.addEventListener('keydown', function (e) {
      if (e.ctrlKey && e.key === 'Enter' && !$('#view-task').classList.contains('hidden')) checkCurrent();
      if (e.key === 'Escape') { closeModal(false); closeTheory(); }
    });

    window.addEventListener('hashchange', navigate);
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindEvents();
    navigate();
  });
})();