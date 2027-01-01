import * as fs from 'node:fs';

const files = [
  'package.json',
  'tsconfig.json',
  'language-configuration.json',
  'syntaxes/blood.tmLanguage.json',
  'syntaxes/blood-manifest.tmLanguage.json',
  'snippets/blood.json',
  '.vscode/launch.json',
  '.vscode/tasks.json',
];

for (const file of files) {
  const raw = fs.readFileSync(file, 'utf8');
  JSON.parse(raw);
  console.log(`  ok  ${file}`);
}

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
for (const field of ['name', 'displayName', 'version', 'publisher', 'main', 'icon', 'license']) {
  if (!pkg[field]) {
    throw new Error(`Missing required package.json field: ${field}`);
  }
}

if (!fs.existsSync(pkg.icon)) {
  throw new Error(`Icon file not found: ${pkg.icon}`);
}

console.log(`\nValidated ${files.length} JSON files for ${pkg.publisher}.${pkg.name}@${pkg.version}.`);
