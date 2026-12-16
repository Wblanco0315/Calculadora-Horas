#!/usr/bin/env node
// Release notes of a tag, taken from its Conventional Commits since the previous one.
// The update dialog of the app shows them as plain text, so no Markdown headings or bold.
import { execFileSync } from 'node:child_process';

const COMMIT = /^(\w+)(?:\(([^)]+)\))?(!)?: (.+)$/;
const SECTIONS = [
  ['Cambios importantes', ({ breaking }) => breaking],
  ['Novedades', ({ type, breaking }) => !breaking && type === 'feat'],
  ['Correcciones', ({ type, breaking }) => !breaking && type === 'fix'],
  ['Rendimiento', ({ type, breaking }) => !breaking && type === 'perf'],
];

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

function previousTag(tag) {
  try {
    return git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', `${tag}^{commit}^`);
  } catch {
    return null;
  }
}

const tag = process.argv[2];
if (!tag) throw new Error('Usage: release-notes.mjs <tag>');
const previous = previousTag(tag);
const commits = git('log', '--no-merges', '--format=%s', previous ? `${previous}..${tag}` : tag)
  .split('\n')
  .map((subject) => COMMIT.exec(subject))
  .filter(Boolean)
  .map(([, type, scope, breaking, text]) => ({ type, breaking: Boolean(breaking), line: `- ${scope ? `${scope}: ` : ''}${text}` }));

const notes = SECTIONS.map(([title, matches]) => [title, commits.filter(matches)])
  .filter(([, list]) => list.length > 0)
  .map(([title, list]) => `${title}:\n\n${list.map(({ line }) => line).join('\n')}`)
  .join('\n\n');

console.log(notes || 'Mejoras internas y de mantenimiento.');
