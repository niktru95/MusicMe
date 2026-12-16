// Проверка данных и чекера: node validate.js (запускается в CI, код выхода 1 при ошибках)
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const files = [
  'js/data/core.js',
  'js/data/t01-notes.js', 'js/data/t02-intervals.js', 'js/data/t03-major.js',
  'js/data/t04-minor.js', 'js/data/t05-triads.js', 'js/data/t06-sevenths.js',
  'js/data/t07-chords.js', 'js/data/t08-pentatonic.js', 'js/data/t09-circle.js',
  'js/data/t10-progressions.js', 'js/data/t11-inversions.js', 'js/data/t12-modes.js',
  'js/data/t13-rhythm.js', 'js/data/t14-ear.js', 'js/runner.js'
];
const dataCtx = { TasksDB: [], console };
let loadErrs = 0;
vm.createContext(dataCtx);
for (const f of files) {
  try {
    vm.runInContext(fs.readFileSync(path.join(process.cwd(), f), 'utf8'), dataCtx);
  } catch (e) {
    console.log('LOAD ERROR in ' + f + ': ' + e.message);
    loadErrs++;
  }
}
const fretMidi = vm.runInContext('fretMidi', dataCtx);
const fretCellsOfPitch = vm.runInContext('fretCellsOfPitch', dataCtx);
const Runner = vm.runInContext('Runner', dataCtx);

const db = dataCtx.TasksDB;
let total = 0, errs = loadErrs;
const kinds = { text: 0, choice: 0, fretboard: 0, tap: 0 };
const ids = new Set();

for (const t of db) {
  console.log('  -', t.id, '|', t.title, '| tasks:', t.tasks.length, '| theory:', Array.isArray(t.theory) ? t.theory.length : 0);
  // теория: заголовок, текст, схемы грифа (подпись-нота должна совпадать с нотой клетки)
  for (const sec of t.theory || []) {
    if (!sec.h || !sec.text) { console.log('  BAD THEORY', t.id, sec.h); errs++; }
    for (const d of sec.diagrams || []) {
      if (!d.caption || !Array.isArray(d.frets) || !Array.isArray(d.cells)) { console.log('  BAD DIAGRAM', t.id, sec.h); errs++; continue; }
      for (const c of d.cells) {
        if (c.s < 1 || c.s > 6 || c.f < d.frets[0] || c.f > d.frets[1]) { console.log('  BAD DIAGRAM CELL', t.id, d.caption, JSON.stringify(c)); errs++; }
        const m = /^([A-G])([#b]?)$/.exec(c.n || '');
        if (m && vm.runInContext(`noteMidi('${c.n}4')`, dataCtx) % 12 !== fretMidi(c.s, c.f) % 12) { console.log('  WRONG NOTE', t.id, d.caption, JSON.stringify(c)); errs++; }
      }
    }
  }
  for (const base of t.tasks) {
    total++;
    if (ids.has(base.id)) { console.log('  DUP ID', base.id); errs++; }
    ids.add(base.id);
    kinds[base.kind] = (kinds[base.kind] || 0) + 1;
    // генератор: проверяем 50 случайных вариантов
    const instances = base.generate ? Array.from({ length: 50 }, () => Object.assign({}, base, base.generate())) : [base];
    for (const task of instances) {
    if (![1, 2, 3].includes(task.difficulty)) { console.log('  BAD DIFF', task.id); errs++; }
    if (!task.question) { console.log('  NO QUESTION', task.id); errs++; }
    if (!Array.isArray(task.hints) || task.hints.length === 0) { console.log('  NO HINTS', task.id); errs++; }
    if (!task.solution) { console.log('  NO SOLUTION', task.id); errs++; }
    if (task.kind === 'text') {
      if (!Array.isArray(task.accept) || !task.accept.length) { console.log('  BAD ACCEPT', task.id); errs++; }
      else if (!Runner.check(task, task.accept[0]).pass) { console.log('  SELF CHECK', task.id); errs++; }
    } else if (task.kind === 'tap') {
      const pt = task.tap && task.tap.pattern;
      if (!task.tap || !(task.tap.bpm > 0) || !Array.isArray(pt) || !pt.length || pt.some((b, i) => i && b <= pt[i - 1])) { console.log('  BAD TAP', task.id); errs++; }
    } else if (task.kind === 'choice') {
      if (!Array.isArray(task.options) || task.options.length < 2 || typeof task.answer !== 'number' || task.answer < 0 || task.answer >= task.options.length) { console.log('  BAD CHOICE', task.id); errs++; }
    } else if (task.kind === 'fretboard') {
      if (!Array.isArray(task.board) || !task.board.length) { console.log('  BAD BOARD', task.id); errs++; }
      else {
        for (const c of task.board) if (!c || c.string < 1 || c.string > 6 || c.fret < 0 || c.fret > 12) { console.log('  BAD CELL', task.id, JSON.stringify(c)); errs++; }
        // «(лады 0–12)» в условии: в ответе должны быть все позиции тех же нот на этой струне (часто забывают 12-й лад)
        if (task.question.includes('лады 0–12')) {
          for (const c of task.board) {
            for (const need of fretCellsOfPitch(c.string, fretMidi(c.string, c.fret) % 12)) {
              if (!task.board.some(b => b.string === need.string && b.fret === need.fret)) { console.log('  MISSING CELL', task.id, need.string + ':' + need.fret); errs++; }
            }
          }
        }
        // range: [от, до] — все позиции тех же нот на всех струнах в этих ладах
        if (task.range) {
          const pcs = new Set(task.board.map(c => fretMidi(c.string, c.fret) % 12));
          for (let st = 1; st <= 6; st++) for (let f = task.range[0]; f <= task.range[1]; f++) {
            if (pcs.has(fretMidi(st, f) % 12) && !task.board.some(b => b.string === st && b.fret === f)) { console.log('  MISSING CELL', task.id, st + ':' + f); errs++; }
          }
        }
        if (!Runner.check(task, task.board).pass) { console.log('  SELF CHECK', task.id); errs++; }
      }
    } else { console.log('  BAD KIND', task.id, task.kind); errs++; }
    }
  }
}

console.log('total tasks:', total, '| errors:', errs);
console.log('kinds:', JSON.stringify(kinds));

// Проверка чекера и нотных функций
const coreCtx = { TasksDB: [] };
vm.createContext(coreCtx);
vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'js/data/core.js'), 'utf8'), coreCtx);

const runnerCtx = { TasksDB: [], console };
vm.createContext(runnerCtx);
vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'js/data/core.js'), 'utf8'), runnerCtx);
vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'js/runner.js'), 'utf8'), runnerCtx);
const R2 = vm.runInContext('Runner', runnerCtx);
const ok = (name, cond) => { console.log(name.padEnd(15) + ':', !!cond); if (!cond) errs++; };
ok('check text ok', R2.check({ kind: 'text', accept: ['квинта', '5'] }, ' Квинта ').pass);
ok('check text no', !R2.check({ kind: 'text', accept: ['квинта'] }, 'терция').pass);
ok('check ё/дефис', R2.check({ kind: 'text', accept: ['уменьшённый', 'си-бемоль'] }, 'уменьшенный').pass &&
  R2.check({ kind: 'text', accept: ['си-бемоль'] }, 'си бемоль').pass);
ok('notes any order', R2.check({ kind: 'text', accept: ['c e g'] }, 'G, до, ми').pass);
ok('notes H/enharm', R2.check({ kind: 'text', accept: ['b d f#'] }, 'h d gb').pass);
ok('notes ordered', !R2.check({ kind: 'text', accept: ['c f g'], ordered: true }, 'g f c').pass);
ok('notes wrong', !R2.check({ kind: 'text', accept: ['c e g'] }, 'c eb g').pass);
const tapTask = { kind: 'tap', tap: { bpm: 60, pattern: [0, 1, 2, 3] } };
ok('tap steady+lag', R2.check(tapTask, [4120, 5130, 6110, 7125]).pass);
ok('tap uneven', !R2.check(tapTask, [4000, 5000, 6200, 7000]).pass);
ok('tap count', !R2.check(tapTask, [4000, 5000]).pass);
ok('check board', R2.check({ kind: 'fretboard', board: [{ string: 6, fret: 3 }] }, [{ string: 6, fret: 3 }]).pass);
ok('board missing', /не хватает нот: 1/.test(R2.check({ kind: 'fretboard', board: [{ string: 6, fret: 0 }, { string: 6, fret: 12 }] }, [{ string: 6, fret: 0 }]).message));
console.log('fret(6,3)      :', vm.runInContext('fretName(6,3)', coreCtx), '| fret(5,3):', vm.runInContext('fretName(5,3)', coreCtx), '| fret(1,0):', vm.runInContext('fretName(1,0)', coreCtx));

// Тональное написание и проверка независимых попыток.
const major = db.find(t => t.id === 'major').tasks;
const spelling = major.find(t => t.id === 'ma-19');
const spellingError = Runner.check(spelling, 'G#');
ok('reject same sound / wrong spelling', !spellingError.pass && /Ab/.test(spellingError.feedback));
ok('accept flat spelling and RU', ['Ab', 'A♭', 'ля-бемоль'].every(a => Runner.check(spelling, a).pass));
ok('enharmonics outside spelling tasks', Runner.check({ kind: 'text', accept: ['ab'] }, 'G#').pass);
ok('keys preserve spelling', Runner.answerKey(spelling, 'A♭') === Runner.answerKey(spelling, 'ля бемоль') &&
  Runner.answerKey(spelling, 'G#') !== Runner.answerKey(spelling, 'Ab'));
ok('keys ignore fret click order', Runner.answerKey({ kind: 'fretboard' }, [{ string: 1, fret: 3 }, { string: 2, fret: 2 }]) ===
  Runner.answerKey({ kind: 'fretboard' }, [{ string: 2, fret: 2 }, { string: 1, fret: 3 }]));
ok('fret checker identifies missing position', Runner.check({ kind: 'fretboard', board: [{ string: 6, fret: 3 }] }, []).missingCells[0].fret === 3);
const memorystore = new Map();
const progressCtx = vm.createContext({ localStorage: {
  getItem: key => memorystore.get(key) || null,
  setItem: (key, value) => memorystore.set(key, value),
  removeItem: key => memorystore.delete(key)
}});
vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'js/storage.js'), 'utf8'), progressCtx);
const P = vm.runInContext('Progress', progressCtx);
const afternoon = new Date(2026, 11, 16, 15).getTime();
const tomorrow = new Date(2026, 11, 17, 0).getTime();
P.recordAttempt('a', 'day-one', 'wrong', false, afternoon);
ok('same submission not counted', !P.recordAttempt('a', 'day-one', 'wrong', false, afternoon).counted);
P.recordAttempt('a', 'day-one', 'right', true, afternoon);
ok('same correct answer not counted', !P.recordAttempt('a', 'day-one', 'right', true, afternoon).counted);
ok('retry does not become first-try success', P.getState('a').attempts === 2 && P.getState('a').firstAttempts === 1 && P.getState('a').firstCorrect === 0);
ok('fixed mistake still due tomorrow', !P.isDue('a', afternoon) && P.isDue('a', tomorrow));
P.markAssisted('a', 'day-two');
P.recordAttempt('a', 'day-two', 'right', true, tomorrow);
ok('assisted review stays due', P.isDue('a', tomorrow) && P.getState('a').firstCorrect === 0);
P.recordAttempt('a', 'fresh-variant', 'right', true, tomorrow);
ok('unassisted review clears due', !P.isDue('a', tomorrow) && P.getState('a').firstCorrect === 1);
P.markAssisted('b', 'day-one', true);
ok('revealed solution queues review without an attempt', !!P.getState('b').reviewDue && !P.getState('b').attempts);
vm.runInContext(fs.readFileSync(path.join(process.cwd(), 'js/daily.js'), 'utf8'), dataCtx);
const Daily = vm.runInContext('DailyLesson', dataCtx);
const day = P.localDay(afternoon);
const beginner = Daily.plan(db, {}, day, afternoon);
ok('daily starts with notes and a fretboard task', beginner.topicId === 'notes' &&
  beginner.tasks.length === 3 && beginner.tasks.some(step => db[0].tasks.find(t => t.id === step.taskId).kind === 'fretboard'));
const mixed = Daily.plan(db, {
  'n-01': { reviewDue: day - 500 },
  'it-04': { solved: true, reviewDue: day - 1000 },
  'n-02': { reviewDue: day },
  'n-03': { reviewDue: tomorrow }
}, day, afternoon);
ok('daily review oldest first, at most two', mixed.tasks.filter(t => t.review).map(t => t.taskId).join(',') === 'it-04,n-01');
ok('daily assignments are unique', mixed.tasks.length === 5 && new Set(mixed.tasks.map(t => t.taskId)).size === 5);
const notesDone = Object.fromEntries(db[0].tasks.map(t => [t.id, { solved: true }]));
const nextLesson = Daily.plan(db, notesDone, tomorrow, tomorrow);
ok('daily advances after finishing a topic', nextLesson.day === tomorrow && nextLesson.topicId === 'intervals');
ok('daily works after all topics are solved', Daily.plan(db, Object.fromEntries(db.flatMap(t => t.tasks.map(x => [x.id, { solved: true }]))), day, afternoon).tasks.length === 3);
mixed.done.push('n-01');
mixed.guitarDone = true;
P.saveDaily(mixed);
ok('daily progress survives serialization', P.getDaily().done[0] === 'n-01' && P.getDaily().guitarDone);
P.resetAll();
ok('reset clears the daily lesson', P.getDaily() === null);
console.log('errors:', errs);
process.exit(errs ? 1 : 0);
