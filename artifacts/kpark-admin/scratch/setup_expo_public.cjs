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

// 4. Update and write index.html for root Expo app with instant branded pre-loader
console.log('Writing Expo index.html with instant preloader...');
const expoHtml = fs.readFileSync(path.join(expoDist, 'index.html'), 'utf8');

const preloaderStyles = `
    <meta name="description" content="Knowledge Park - AI Powered Learning & Exam Preparation" />
    <meta name="google-site-verification" content="google291554947f1ceff4" />
    <meta name="google-site-verification" content="google4e2f7f6d23cb5603" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48x48.png" />
    <link rel="icon" type="image/png" sizes="96x96" href="/favicon-96x96.png" />
    <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192x192.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <style>
      #app-preloader {
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        background: #f4eee5;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        z-index: 999999;
        transition: opacity 0.35s ease, visibility 0.35s;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      .preloader-card {
        display: flex;
        flex-direction: column;
        align-items: center;
        padding: 32px 40px;
        background: rgba(255, 255, 255, 0.9);
        border-radius: 24px;
        box-shadow: 0 12px 36px rgba(61, 45, 39, 0.08);
        border: 1px solid rgba(223, 209, 195, 0.8);
      }
      .preloader-logo {
        height: 48px;
        width: auto;
        object-fit: contain;
        margin-bottom: 24px;
        animation: kpPulse 2s ease-in-out infinite;
      }
      .preloader-bar-bg {
        width: 180px;
        height: 5px;
        background: #dfd1c3;
        border-radius: 999px;
        overflow: hidden;
        position: relative;
      }
      .preloader-bar-fill {
        width: 45%;
        height: 100%;
        background: linear-gradient(90deg, #c85c3e, #e19a62);
        border-radius: 999px;
        position: absolute;
        animation: kpSlide 1.4s cubic-bezier(0.65, 0, 0.35, 1) infinite;
      }
      .preloader-text {
        margin-top: 14px;
        font-size: 13px;
        font-weight: 600;
        color: #76645b;
        letter-spacing: -0.2px;
      }
      @keyframes kpSlide {
        0% { left: -50%; width: 30%; }
        50% { left: 25%; width: 60%; }
        100% { left: 100%; width: 40%; }
      }
      @keyframes kpPulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.02); opacity: 0.92; }
      }
    </style>
  </head>`;

const preloaderBody = `
  <body>
    <!-- Instant Pre-loader Screen -->
    <div id="app-preloader">
      <div class="preloader-card">
        <img src="/logo.png" alt="Knowledge Park" class="preloader-logo" />
        <div class="preloader-bar-bg">
          <div class="preloader-bar-fill"></div>
        </div>
        <div class="preloader-text">Loading Knowledge Park...</div>
      </div>
    </div>
    <script>
      (function() {
        function hidePreloader() {
          var pl = document.getElementById('app-preloader');
          if (pl && !pl.classList.contains('fading')) {
            pl.classList.add('fading');
            pl.style.opacity = '0';
            pl.style.visibility = 'hidden';
            setTimeout(function() {
              if (pl && pl.parentNode) pl.parentNode.removeChild(pl);
            }, 400);
          }
        }
        var root = document.getElementById('root');
        if (root) {
          var obs = new MutationObserver(function() {
            if (root.children.length > 0) {
              hidePreloader();
              obs.disconnect();
            }
          });
          obs.observe(root, { childList: true, subtree: true });
        }
        window.addEventListener('load', function() {
          setTimeout(hidePreloader, 3000);
        });
      })();
    </script>
`;

let enhancedHtml = expoHtml.replace('</head>', preloaderStyles);
enhancedHtml = enhancedHtml.replace('<body>', preloaderBody);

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

console.log('Successfully installed Expo Web App and Instant Preloader into dist/public!');
