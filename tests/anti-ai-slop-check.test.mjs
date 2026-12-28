import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../modules/anti-ai-slop/scripts/check.mjs';
const ids = (text, name = 'a.html') => check([{ name, text }]).map(r => r.id);
const css = t => ids(t, 'a.css');

const hits = {
  'transition-all': ['a{transition: all .2s}', 'css'], 'scale-zero': ['a{transform:scale(0)}', 'css'],
  'zoom-bloque': ['<meta content="width=device-width, maximum-scale=1">'], 'img-sans-alt': ['<img src="a.png">'],
  'faux-bouton': ['<div class="x" onClick={() => go()}>Go</div>'], 'texte-bidon': ['<p>Lorem ipsum dolor</p>'],
  'texte-degrade': ['a{-webkit-background-clip:text}', 'css'], 'degrade-violet': ['a{background:linear-gradient(90deg,#7c3aed,#2563eb)}', 'css'],
  'ease-in': ['a{transition:opacity .2s ease-in}', 'css'], 'anime-layout': ['a{transition:opacity .2s, width .2s}', 'css'],
  'verre': ['a{backdrop-filter:blur(8px)}', 'css'], 'point-median': ['<p>Paris · 2026</p>'], 'fleche': ['<a href="/x">Voir →</a>'],
  'lien-mort': ['<a href="#">Voir</a>'], 'emoji': ['<h3>🚀 Rapide</h3>'], 'texte-creux': ['<p>Libérez votre potentiel</p>'],
  'surtitre': ['a{text-transform:uppercase;letter-spacing:.1em}', 'css'], 'barre-laterale': ['a{border-left:4px solid red;border-radius:8px}', 'css'],
  'focus-supprime': ['a:focus{outline:none}', 'css'], 'mouvement-reduit': ['@keyframes x{from{opacity:0}}', 'css'],
};
for (const [id, [text, kind]] of Object.entries(hits)) test(`détecte ${id}`, () => assert.ok((kind === 'css' ? css(text) : ids(text)).includes(id)));

test('variantes Tailwind', () => {
  const r = ids('<div className="transition-all uppercase tracking-widest border-l-4 rounded-lg from-violet-500 backdrop-blur-md">x</div>', 'a.tsx');
  for (const id of ['transition-all', 'surtitre', 'barre-laterale', 'degrade-violet', 'verre']) assert.ok(r.includes(id), id);
});
const clean = [
  ['a{transition:opacity .2s ease-in-out}'], ['a{transform:scale(0.95)}'], ['a{background:linear-gradient(#0a7,#fc0)}'],
  ['a{border-left:4px solid red;border-radius:0}'], ['a{text-transform:uppercase;letter-spacing:-0.02em}'], ['/* transition: all */ a{color:red}'],
  ['a:focus{outline:none} a:focus-visible{outline:2px solid}'], ['a{transition:border-top-color .2s}'],
  ['<img src="a.png" alt="">', 'a.html'], ['<img onLoad={() => x()} alt="Atelier" />', 'a.tsx'], ['<a href="#tarifs">Tarifs</a>', 'a.html'],
  ['<p>© 2026 Atelier™</p>', 'a.html'], ['<script>const s = "a · b"</script>', 'a.html'], ['<button onClick={() => go()}>Go</button>', 'a.tsx'],
  ['<meta content="maximum-scale=10">', 'a.html'],
  ['a{background:linear-gradient(90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}'], ['<title>Atelier · Lyon</title>', 'a.html'],
  ['<input class="focus:outline-none focus:ring-2">', 'a.tsx'],
];
for (const [text, name = 'a.css'] of clean) test(`ignore ${text}`, () => assert.deepEqual(ids(text, name), []));
test('dérogation limitée à la règle citée', () => {
  assert.deepEqual(css('/* slop-ok: verre barre sur vidéo */\na{backdrop-filter:blur(8px)}'), []);
  assert.deepEqual(css('/* slop-ok: emoji */\na{backdrop-filter:blur(8px)}'), ['verre']);
});
test('règles globales entre fichiers et numéro de ligne', () => {
  assert.deepEqual(check([{ name: 'a.css', text: '@keyframes x{}' }, { name: 'b.css', text: '@media (prefers-reduced-motion:reduce){}' }]), []);
  assert.equal(check([{ name: 'a.css', text: '/* x\ny */\na{transition:all 1s}' }])[0].line, 3);
});
