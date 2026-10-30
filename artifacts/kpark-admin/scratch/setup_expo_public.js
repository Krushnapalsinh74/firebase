const fs = require('fs');
const path = require('path');

const expoDist = 'C:\\Users\\AE\\firebase\\artifacts\\kpark-admin\\scratch\\expo-dist';
const pubDist = 'C:\\Users\\AE\\firebase\\artifacts\\kpark-admin\\dist\\public';
const srcPublic = 'C:\\Users\\AE\\firebase\\artifacts\\kpark-admin\\public';

if (!fs.existsSync(pubDist)) {
  fs.mkdirSync(pubDist, { recursive: true });
}

// 1. Copy _expo directory from expoDist to pubDist
console.log('Copying _expo directory...');
fs.cpSync(path.join(expoDist, '_expo'), path.join(pubDist, '_expo'), { recursive: true, force: true });

// 2. Copy assets directory from expoDist to pubDist
console.log('Copying assets directory...');
fs.cpSync(path.join(expoDist, 'assets'), path.join(pubDist, 'assets'), { recursive: true, force: true });

// 3. Copy metadata.json
if (fs.existsSync(path.join(expoDist, 'metadata.json'))) {
  fs.copyFileSync(path.join(expoDist, 'metadata.json'), path.join(pubDist, 'metadata.json'));
}

// 4. Update and write index.html for root Expo app
console.log('Writing Expo index.html...');
const expoHtml = fs.readFileSync(path.join(expoDist, 'index.html'), 'utf8');
const enhancedHtml = expoHtml.replace('</head>', `
    <meta name="description" content="Knowledge Park - AI Powered Learning & Exam Preparation" />
    <meta name="google-site-verification" content="google291554947f1ceff4" />
    <meta name="google-site-verification" content="google4e2f7f6d23cb5603" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png" />
    <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />
    <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
  </head>`);
fs.writeFileSync(path.join(pubDist, 'index.html'), enhancedHtml, 'utf8');

// 5. Copy branding assets
const filesToCopy = [
  'logo.png', 'favicon.svg', 'favicon.ico',
  'favicon-48x48.png', 'favicon-96x96.png', 'favicon-192x192.png',
  'apple-touch-icon.png', 'google291554947f1ceff4.html'
];
for (const f of filesToCopy) {
  const src = path.join(srcPublic, f);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(pubDist, f));
  }
}

console.log('Successfully installed Expo Web App into dist/public!');
