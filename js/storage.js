/* storage.js — сохранение прогресса и последних ответов в localStorage */
var Progress = {
  KEY_PROGRESS: 'mt.progress',
  KEY_ANSWERS: 'mt.answers',
  KEY_DAILY: 'mt.daily',

  getProgress: function () {
    try {
      var p = JSON.parse(localStorage.getItem(this.KEY_PROGRESS));
      return p && typeof p === 'object' ? p : {};
    } catch (e) { return {}; }
  },
  _write: function (key, obj) {
    try {
      localStorage.setItem(key, JSON.stringify(obj));
      return true;
    } catch (e) {
      return false;
    }
  },
  setState: function (taskId, patch) {
    var p = this.getProgress();
    p[taskId] = Object.assign({}, p[taskId] || {}, patch);
    this._write(this.KEY_PROGRESS, p);
  },
  setSolved: function (taskId, solved) { this.setState(taskId, { solved: !!solved }); },
  setHinted: function (taskId, hinted) { this.setState(taskId, { hinted: !!hinted }); },
  getState: function (taskId) { return this.getProgress()[taskId] || {}; },
  isSolved: function (taskId) { return !!this.getState(taskId).solved; },
  isHinted: function (taskId) { return !!this.getState(taskId).hinted; },

  localDay: function (now) {
    var d = new Date(now == null ? Date.now() : now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  },
  nextDay: function (now) {
    var d = new Date(this.localDay(now));
    d.setDate(d.getDate() + 1);
    return d.getTime();
  },
  isDue: function (taskId, now) {
    var s = this.getState(taskId);
    return !!s.reviewDue && s.reviewDue <= (now == null ? Date.now() : now);
  },
  attemptRound: function (s, id) {
    return s.round && s.round.id === id ? Object.assign({}, s.round)
      : { id: id, count: 0, wrong: 0, assisted: false };
  },
  markAssisted: function (taskId, roundId, revealed) {
    var s = this.getState(taskId);
    var round = this.attemptRound(s, roundId);
    round.assisted = true;
    var patch = { round: round, hinted: true };
    if (revealed) {
      patch.revealed = true;
      patch.reviewDue = s.reviewDue || this.nextDay();
    }
    this.setState(taskId, patch);
  },
  recordAttempt: function (taskId, roundId, key, pass, now) {
    now = now == null ? Date.now() : now;
    var s = this.getState(taskId);
    var round = this.attemptRound(s, roundId);
    if (round.count && round.lastKey === key) return { counted: false, wrong: round.wrong };
    var first = round.count === 0;
    round.count++;
    round.lastKey = key;
    if (!pass) round.wrong++;
    var patch = {
      round: round,
      attempts: (s.attempts || 0) + 1,
      correct: (s.correct || 0) + (pass ? 1 : 0),
      firstAttempts: (s.firstAttempts || 0) + (first ? 1 : 0),
      firstCorrect: (s.firstCorrect || 0) + (first && pass && !round.assisted ? 1 : 0),
      lastWrong: !pass
    };
    if (!pass && !s.reviewDue) patch.reviewDue = this.nextDay(now);
    if (pass) {
      patch.solved = true;
      if (s.reviewDue && s.reviewDue <= now && !round.assisted) patch.reviewDue = null;
    }
    this.setState(taskId, patch);
    return { counted: true, wrong: round.wrong };
  },

  getDaily: function () {
    try { return JSON.parse(localStorage.getItem(this.KEY_DAILY)); }
    catch (e) { return null; }
  },
  saveDaily: function (lesson) { return this._write(this.KEY_DAILY, lesson); },

  getAnswers: function () {
    try {
      var d = JSON.parse(localStorage.getItem(this.KEY_ANSWERS));
      return d && typeof d === 'object' ? d : {};
    } catch (e) { return {}; }
  },
  getAnswer: function (taskId) { return this.getAnswers()[taskId]; },
  setAnswer: function (taskId, value) {
    var d = this.getAnswers();
    d[taskId] = value;
    this._write(this.KEY_ANSWERS, d);
  },

  /* Подписи нот на грифе (по умолчанию скрыты) */
  getShowNotes: function () {
    try { return localStorage.getItem('mt.showNotes') === '1'; } catch (e) { return false; }
  },
  setShowNotes: function (on) { this._write('mt.showNotes', on ? 1 : 0); },

  resetAll: function () {
    try {
      localStorage.removeItem(this.KEY_PROGRESS);
      localStorage.removeItem(this.KEY_ANSWERS);
      localStorage.removeItem(this.KEY_DAILY);
    } catch (e) {}
  }
};