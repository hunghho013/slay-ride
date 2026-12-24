'use strict';
// Checks question files. Bad questions are skipped and explained, never fatal.
const SlayQuestions = (() => {
  const LEVELS = ['easy', 'medium', 'hard'];
  const text = x => typeof x === 'string' && x.trim() !== '';

  function problem(type, q) {
    if (!q || !text(q.question)) return 'has no "question"';
    if (type === 'quiz') {
      if (!text(q.answer)) return 'has no "answer"';
      if (!Array.isArray(q.wrong) || q.wrong.length !== 3 || !q.wrong.every(text)) return 'needs exactly 3 "wrong" answers';
      if (new Set([q.answer, ...q.wrong]).size !== 4) return 'has the same answer twice';
      if (!LEVELS.includes(q.level)) return 'needs a "level" of easy, medium or hard';
    }
    if (type === 'number' && !Number.isFinite(q.answer)) return 'needs a number as its "answer"';
    return null;
  }

  function toCategory(file, raw, warn) {
    let data;
    try { data = JSON.parse(raw); } catch (e) { warn(`Skipped ${file}: it is not valid JSON (${e.message})`); return null; }
    const type = data.type || 'quiz';
    if (!['quiz', 'number', 'vote'].includes(type) || !Array.isArray(data.questions)) { warn(`Skipped ${file}: check its "type" and "questions"`); return null; }
    const questions = data.questions.filter((q, i) => {
      const p = problem(type, q);
      if (p) warn(`${file}: question ${i + 1} ${p}, so it was skipped`);
      return !p;
    });
    return questions.length ? { id: file.replace(/\.json$/, ''), name: text(data.name) ? data.name : file, type, questions } : null;
  }

  // For the web version: index.json lists the files, because a web page can't look inside a folder.
  async function fetchCategories(warn = console.warn) {
    const files = await (await fetch('questions/index.json', { cache: 'no-cache' })).json();
    const raws = await Promise.all(files.map(async f => { const r = await fetch('questions/' + encodeURIComponent(f), { cache: 'no-cache' }); return r.ok ? r.text() : ''; }));
    return files.map((f, i) => toCategory(f, raws[i], warn)).filter(Boolean);
  }
  return { toCategory, fetchCategories };
})();
if (typeof module !== 'undefined') module.exports = SlayQuestions;
