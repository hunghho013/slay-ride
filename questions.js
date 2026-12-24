'use strict';
const fs = require('fs'), path = require('path');
const { toCategory } = require('./docs/questions');
const DIR = path.join(__dirname, 'docs', 'questions');
const files = () => fs.readdirSync(DIR).filter(f => f.endsWith('.json') && f !== 'index.json').sort();

const loadCategories = (warn = console.warn) => files().map(f => toCategory(f, fs.readFileSync(path.join(DIR, f), 'utf8'), warn)).filter(Boolean);

// The web version needs a list of the question files. Run "npm run questions" after adding one.
const writeIndex = () => fs.writeFileSync(path.join(DIR, 'index.json'), JSON.stringify(files(), null, 2) + '\n');
const indexed = () => { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'index.json'), 'utf8')); } catch { return []; } };

module.exports = { loadCategories, writeIndex, indexed, files };
if (require.main === module) { writeIndex(); console.log('Question files:', files().join(', ')); }
