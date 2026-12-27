// Writes one page per look from the shared screens. Run: node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const here = new URL('.', import.meta.url);
const screens = readFileSync(new URL('_screens.html', here), 'utf8');
const looks = [
  { slug: 'sport', name: 'Sport', fonts: 'family=Saira+Condensed:wght@800&family=Albert+Sans:wght@400;500&family=JetBrains+Mono:wght@500' },
  { slug: 'wayfind', name: 'Wayfind', fonts: 'family=Chivo+Mono:wght@400;500;800' },
  { slug: 'ultraviolet', name: 'Ultraviolet', fonts: 'family=Outfit:wght@300;500&family=Onest:wght@400' },
];

for (const { slug, name, fonts } of looks) {
  writeFileSync(new URL(`${slug}.html`, here), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Krikbuzz Live demo, the ${name} look</title>
<meta name="description" content="A live cricket match centre: the score, every ball, over predictions, fan chat and questions about the match.">
<script>document.documentElement.classList.add('js')</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?${fonts}&display=swap" rel="stylesheet">
<link rel="stylesheet" href="./${slug}/app.css">
</head>
<body>
${screens}</body>
</html>
`);
}
console.log(`built ${looks.map((l) => l.slug + '.html').join(', ')}`);
