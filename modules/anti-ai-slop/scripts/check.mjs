#!/usr/bin/env node
// Détecteur statique, sans dépendance. Usage : node check.mjs <fichiers ou dossiers>
// Sortie : 0 = aucune erreur, 1 = erreurs, 2 = rien à analyser ou mauvais usage.
// Exception justifiée : commentaire « slop-ok: <règle> raison » sur la ligne ou celle du dessus.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const EXT = /\.(html?|css|scss|less|jsx|tsx|vue|svelte|astro)$/i;
const MARKUP = /\.(html?|jsx|tsx|vue|svelte|astro)$/i;
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.svelte-kit', 'coverage', 'vendor']);
const blank = s => s.replace(/[^\n]/g, ' ');

function hue(hex) {
  let h = hex.slice(1);
  if (h.length < 6) h = [...h.slice(0, 3)].map(c => c + c).join('');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d < 0.2) return null;
  const x = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (x * 60 + 360) % 360;
}
const isPurple = hex => { const h = hue(hex); return h !== null && h >= 238 && h <= 300; };

// Règles par motif : [id, niveau, regex, message, balisage seulement, filtre]
const RULES = [
  ['transition-all', 'ERREUR', /transition(?:-property)?\s*:\s*all\b|\btransition-all\b/g, 'Nommer les propriétés animées'],
  ['scale-zero', 'ERREUR', /\bscale(?:3d)?\(\s*0(?:\.0+)?\s*[,)]|(?<![\w-])scale-0(?![\w.-])/g, 'Partir de scale(0.95) avec opacity: 0'],
  ['zoom-bloque', 'ERREUR', /user-scalable\s*=\s*(?:no|0)|maximum-scale\s*=\s*1(?:\.0)?\b/g, 'Laisser le zoom actif', true],
  ['img-sans-alt', 'ERREUR', /<img\b(?:=>|[^>])*>/g, 'Ajouter alt (vide si décorative)', true, m => !/\balt\b|\{\s*\.\.\./.test(m)],
  ['faux-bouton', 'ERREUR', /<(?:div|span)\b(?:=>|[^>])*?(?:\bon-?click\b|@click\b|on:click\b)(?:=>|[^>])*>/gi, 'Utiliser un vrai <button>', true, m => !/\brole\s*=/.test(m)],
  ['texte-bidon', 'ERREUR', /lorem ipsum/gi, 'Mettre le vrai texte ou [à fournir]', true],
  ['texte-degrade', 'ALERTE', /background-clip\s*:\s*text|\bbg-clip-text\b/g, 'Texte en dégradé : jouer sur la taille ou la graisse'],
  ['degrade-violet', 'ALERTE', /gradient\([^;{}]*|(?<![\w-])(?:from|via|to)-(?:purple|violet|indigo|fuchsia)-\d+/g, 'Dégradé violet : choix du sujet ou réflexe ?', false,
    m => { // six couleurs ou plus : nuancier ou curseur de teinte, pas un décor
      const c = m.match(/#[0-9a-f]{3,8}\b/gi) || [];
      return !m.startsWith('gradient') || (c.length < 6 && c.some(isPurple));
    }],
  ['ease-in', 'ALERTE', /(?:transition|animation)[\w-]*\s*:[^;{}]*\bease-in(?!-)\b/g, 'ease-in retarde le début : préférer ease-out'],
  ['anime-layout', 'ALERTE', /transition(?:-property)?\s*:(?:[^;{}]*[\s,:])?(?:width|height|top|left|right|bottom|margin|padding)\b/g, 'Animer transform et opacity'],
  ['verre', 'ALERTE', /(?<!-webkit-)backdrop-filter\s*:\s*blur|\bbackdrop-blur(?:-\w+)?\b/g, 'Effet verre : utile ou décoratif ?'],
  ['point-median', 'ALERTE', /\s·\s/g, 'Séparer par l’espace ou des libellés', true],
  ['fleche', 'ALERTE', /(?:→|&rarr;)\s*(?:<\/\w+>\s*)?<\/(?:a|button|Link)>/g, 'Flèche décorative dans un lien ou bouton', true],
  ['lien-mort', 'ALERTE', /href\s*=\s*["']#["']/g, 'Lien sans destination', true],
  ['emoji', 'ALERTE', /\p{Emoji_Presentation}/gu, 'Emoji : utiliser une vraie icône si c’en est une', true],
  ['texte-creux', 'ALERTE', /\b(?:seamless(?:ly)?|supercharge|unlock (?:the|your)|game[- ]changer|next[- ]gen(?:eration)?|libérez (?:le|votre|tout)|passez au niveau supérieur|solution innovante|nouvelle génération)(?![\p{L}])/giu, 'Formule creuse : dire ce que ça fait', true],
];

export function check(files) { // files : [{ name, text }]
  const out = [];
  const lines = new Map();
  let all = '';
  const add = (f, index, id, level, msg) => {
    const line = f.src.slice(0, index).split('\n').length;
    const raw = lines.get(f.name);
    const near = `${raw[line - 2] ?? ''}\n${raw[line - 1] ?? ''}`;
    if (new RegExp(`slop-ok:\\s*${id}(?![\\w-])`).test(near)) return;
    if (!out.some(o => o.file === f.name && o.line === line && o.id === id)) out.push({ file: f.name, line, id, level, msg });
  };
  const parsed = files.map(({ name, text }) => {
    lines.set(name, text.split('\n'));
    const src = text.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
    all += src + '\n';
    return { name, src, markup: MARKUP.test(name) };
  });

  for (const f of parsed) {
    // Pour le balisage, neutraliser styles et scripts lorsqu'on cherche du texte visible.
    const visible = f.markup ? f.src.replace(/<(style|script|title)\b[^>]*>[\s\S]*?<\/\1>/gi, blank) : '';
    for (const [id, level, re, msg, markupOnly, filter] of RULES) {
      if (markupOnly && !f.markup) continue;
      for (const m of (markupOnly ? visible : f.src).matchAll(re)) if (!filter || filter(m[0])) add(f, m.index, id, level, msg);
    }
    // Combinaisons dans un même bloc CSS
    for (const m of f.src.matchAll(/\{([^{}]*)\}/g)) {
      const b = m[1];
      const spacing = b.match(/letter-spacing\s*:\s*(\d*\.?\d+)/);
      const up = b.search(/text-transform\s*:\s*uppercase/);
      if (up >= 0 && spacing && +spacing[1] > 0) add(f, m.index + 1 + up, 'surtitre', 'ALERTE', 'Capitales espacées : libellé en casse normale');
      const bar = b.search(/border-(?:left|right|inline-start|inline-end)\s*:\s*(?:[3-9]|\d{2,})px\s+solid/);
      if (bar >= 0 && /border-radius\s*:\s*(?!0\s*[;}]|0$)/.test(b)) add(f, m.index + 1 + bar, 'barre-laterale', 'ALERTE', 'Barre sur boîte arrondie : bordure entière ou fond teinté');
    }
    // Mêmes combinaisons en classes utilitaires
    for (const m of f.src.matchAll(/class(?:Name)?\s*=\s*\{?\s*(["'`])([\s\S]*?)\1/g)) {
      const c = m[2];
      if (/\buppercase\b/.test(c) && /\btracking-(?:wide|\[)/.test(c)) add(f, m.index, 'surtitre', 'ALERTE', 'Capitales espacées : libellé en casse normale');
      if (/\bborder-[lr]-(?:4|8)\b/.test(c) && /\brounded(?!-none)/.test(c)) add(f, m.index, 'barre-laterale', 'ALERTE', 'Barre sur boîte arrondie : bordure entière ou fond teinté');
    }
  }

  // Règles à l'échelle de l'ensemble analysé
  const first = re => { for (const f of parsed) { const i = f.src.search(re); if (i >= 0) return [f, i]; } };
  const noOutline = first(/outline\s*:\s*(?:none|0)\s*[;}!]|\boutline-none\b/);
  if (noOutline && !/focus-visible|focus(?:-within)?:ring/.test(all)) add(...noOutline, 'focus-supprime', 'ERREUR', 'Contour retiré sans :focus-visible de remplacement');
  const moves = first(/@keyframes\b|transition[\w-]*\s*:[^;{}]*\btransform\b|\banimate-(?!none)[a-z]/);
  if (moves && !/prefers-reduced-motion|useReducedMotion|motion-reduce:|motion-safe:/.test(all)) add(...moves, 'mouvement-reduit', 'ERREUR', 'Prévoir prefers-reduced-motion');
  return out.sort((a, b) => a.level === b.level ? a.file.localeCompare(b.file) || a.line - b.line : a.level === 'ERREUR' ? -1 : 1);
}

function collect(p, acc) {
  if (fs.statSync(p).isDirectory()) {
    for (const e of fs.readdirSync(p, { withFileTypes: true })) if (!SKIP.has(e.name) && !e.isSymbolicLink()) collect(path.join(p, e.name), acc);
  } else if (EXT.test(p) && !/\.min\./.test(p)) acc.push(p);
  return acc;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const missing = args.filter(a => !fs.existsSync(a));
  const found = missing.length ? [] : [...new Set(args.flatMap(a => collect(a, [])))];
  if (!found.length) {
    console.error(missing.length ? `Introuvable : ${missing.join(', ')}` : 'Aucun fichier d’interface à analyser. Usage : node check.mjs <fichiers ou dossiers>');
    process.exitCode = 2;
  } else {
    const res = check(found.map(name => ({ name, text: fs.readFileSync(name, 'utf8') })));
    for (const r of res) console.log(`${r.level}  ${r.file}:${r.line}  ${r.id}  ${r.msg}`);
    const errors = res.filter(r => r.level === 'ERREUR').length;
    console.log(`${found.length} fichier(s) : ${errors} erreur(s), ${res.length - errors} alerte(s).`);
    process.exitCode = errors ? 1 : 0;
  }
}
