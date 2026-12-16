/* Состав занятия не зависит от того, в каком порядке открывали задания. */
var DailyLesson = (function () {
  var route = ['notes', 'intervals', 'major', 'minor', 'triads', 'chords', 'pentatonic',
    'rhythm', 'progressions', 'ear', 'circle', 'inversions', 'sevenths', 'modes'];
  var guitar = {
    notes: 'Найди ноты G, A и C на двух толстых струнах. Назови каждую вслух до того, как сыграешь её. Затем найди G на октаву выше: 4-я струна, 5-й лад.',
    intervals: 'Сыграй открытую шестую струну E, затем G (3-й лад) и G♯ (4-й лад). Чередуй E–G и E–G♯ и сравни, как звучат малая и большая терции.',
    major: 'Сыграй гамму соль мажор на 3-й струне: лады 0–2–4–5–7–9–11–12. Назови две пары ступеней, между которыми всего один лад.',
    minor: 'Сыграй A, C и E, затем замени C на C♯. Сравни минорное и мажорное трезвучия и назови ноту, которая изменилась.',
    triads: 'Сыграй открытые Am и A по очереди. Найди ноту на 2-й струне, которая меняется с C на C♯, и послушай её отдельно.',
    chords: 'Возьми открытый E, затем сдвинь его форму на 3-й лад с баррэ. Назови корень на 6-й струне и сравни открытый G с новым G.',
    pentatonic: 'Сыграй короткую фразу из A–C–D–E–G. Повтори её дважды: сначала закончи на G, потом на A. Сравни, где слышнее возвращение к тонике.',
    rhythm: 'Поставь метроном на 70 BPM. Сыграй четыре такта по четвертям на одной заглушённой струне, затем четыре такта восьмыми, не меняя темпа.',
    progressions: 'Сыграй E–A–B7–E, по четыре доли на аккорд. Повтори без паузы на сменах и послушай, как B7 разрешается в E.',
    ear: 'Не глядя на подсказку, напой верхнюю ноту квинты от открытой E. Проверь себя нотой B на 2-м ладу 5-й струны. Повтори от A.',
    circle: 'Сыграй G–C–D–G, затем E–A–B7–E. Назови ступени корней вслух. Послушай, как последний аккорд возвращает ощущение тоники.',
    inversions: 'Сыграй открытый C, затем C с низкой E: добавь открытую 6-ю струну. Сравни два баса и назови ноты C, E и G.',
    sevenths: 'Сыграй открытые E и E7, по очереди. В варианте E7 оставь 4-ю струну открытой: её D — малая септима. Сравни звучание.',
    modes: 'Чередуй E и F над открытой 6-й струной E, используя другую струну для верхних нот. Затем сравни с E и F♯. Услышь полутон над тоникой во фригийском ладу.'
  };

  function plan(topics, progress, day, now) {
    var ordered = topics.slice().sort(function (a, b) {
      function rank(id) { var n = route.indexOf(id); return n < 0 ? route.length : n; }
      return rank(a.id) - rank(b.id);
    }).filter(function (t) { return t.tasks.length; });
    if (!ordered.length) return null;
    var review = [];
    ordered.forEach(function (topic) {
      topic.tasks.forEach(function (task) {
        var due = (progress[task.id] || {}).reviewDue;
        if (typeof due === 'number' && due > 0 && due <= now) {
          review.push({ topicId: topic.id, taskId: task.id, due: due });
        }
      });
    });
    review.sort(function (a, b) { return a.due - b.due; });
    review = review.slice(0, 2).map(function (x) { return { topicId: x.topicId, taskId: x.taskId, review: true }; });
    var reviewIds = new Set(review.map(function (x) { return x.taskId; }));
    function available(t) { return t.tasks.filter(function (task) { return !reviewIds.has(task.id); }); }
    function pending(task) { return !(progress[task.id] || {}).solved; }
    var topic = ordered.find(function (t) { return available(t).some(pending); });
    if (!topic) {
      var eligible = ordered.filter(function (t) { return available(t).length; });
      topic = eligible.length ? eligible[Math.floor(day / 86400000) % eligible.length] : ordered[0];
    }
    var open = available(topic).filter(pending);
    var practice = open.concat(available(topic).filter(function (task) { return !pending(task); })).slice(0, 3);
    /* Уже на старте полезно увидеть задачу на грифе, если она рядом по порядку. */
    if (practice.length === 3 && !practice.some(function (task) { return task.kind === 'fretboard'; })) {
      var board = open.slice(3, 6).find(function (task) { return task.kind === 'fretboard'; });
      if (board) practice[2] = board;
    }
    return {
      day: day,
      topicId: topic.id,
      tasks: practice.map(function (t) { return { topicId: topic.id, taskId: t.id, review: false }; }).concat(review),
      done: [],
      guitarDone: false
    };
  }

  return {
    plan: plan,
    guitar: function (topicId) { return guitar[topicId] || 'Выбери один пример из теории этой темы и сыграй его медленно в двух позициях.'; }
  };
})();
