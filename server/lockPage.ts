/**
 * The lock screen, served by the middleware before any of the app loads.
 * Self-contained (no scripts, nothing from other sites) so it works under its
 * own strict Content-Security-Policy. Fonts come from /fonts, which the
 * middleware leaves unlocked.
 */
export function lockPage({ failed, days, field, tooMany = false }: { failed: boolean; days: number; field: string; tooMany?: boolean }): string {
  const months = Math.round(days / 30);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#eeede8" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#12151c" media="(prefers-color-scheme: dark)">
<title>Longbox is locked</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
@font-face{font-family:'Zilla Slab';src:url('/fonts/zilla-slab-600.woff2') format('woff2');font-weight:600;font-display:swap}
@font-face{font-family:'IBM Plex Sans';src:url('/fonts/ibm-plex-sans.woff2') format('woff2-variations');font-weight:100 700;font-display:swap}
@font-face{font-family:'IBM Plex Mono';src:url('/fonts/ibm-plex-mono-500.woff2') format('woff2');font-weight:500;font-display:swap}
:root{--desk:#eeede8;--card:#fffefb;--mat:#fff;--ink:#1c2333;--ink-2:#474e60;--ink-3:#626979;--line:#d9d6cc;--line-strong:#b5b1a4;--rule:#d6e2f0;--red:#e07a72;--ribbon:#d6453d;--blue:#2353b8;--alert:#c0332a;--on-ink:#fffefb}
@media (prefers-color-scheme:dark){:root{--desk:#12151c;--card:#1a1e28;--mat:#252a37;--ink:#ece8dc;--ink-2:#c2bfb4;--ink-3:#969389;--line:#2d3343;--line-strong:#474e61;--rule:#222d42;--red:#a9524b;--ribbon:#e0645a;--blue:#86abff;--alert:#ff8073;--on-ink:#12151c}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:32px 16px;background:var(--desk);color:var(--ink);font:15px/1.5 'IBM Plex Sans',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif}
.card{width:100%;max-width:400px;background:var(--card);border:1px solid var(--line);box-shadow:0 1px 0 var(--line-strong),0 12px 32px rgba(28,35,51,.12)}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 24px 12px;border-bottom:2px solid var(--red)}
.brand{display:flex;align-items:center;gap:10px}
.brand svg{width:28px;height:28px;flex:none}
.brand .r{stroke:var(--ribbon)}
.brand span{font-family:'Zilla Slab',Georgia,serif;font-weight:600;font-size:22px;line-height:1}
.label,.fine,label{font-family:'IBM Plex Mono',ui-monospace,Menlo,monospace;font-weight:500;letter-spacing:.08em;text-transform:uppercase}
.label{font-size:11px;color:var(--ink-3)}
.body{padding:22px 24px 26px;background-image:repeating-linear-gradient(to bottom,transparent 0 31px,var(--rule) 31px 32px);background-position:0 22px}
h1{margin:0;font-family:'Zilla Slab',Georgia,serif;font-weight:600;font-size:26px;line-height:32px}
.lede{margin:0 0 32px;line-height:32px;color:var(--ink-2)}
form{display:grid;gap:10px}
label{font-size:11.5px;color:var(--ink-3)}
.field{width:100%;height:48px;padding:0 14px;font:inherit;font-size:16px;color:var(--ink);background:var(--mat);border:1.5px solid var(--ink);border-radius:0}
.field:focus{outline:2px solid var(--blue);outline-offset:2px}
.field[aria-invalid=true]{border-color:var(--alert)}
.error{margin:0;color:var(--alert);font-weight:600;font-size:14px}
button{margin-top:6px;height:48px;font:inherit;font-weight:600;font-size:16px;color:var(--on-ink);background:var(--ink);border:1.5px solid var(--ink);border-radius:0;cursor:pointer}
button:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.fine{margin:22px 0 0;font-size:11px;line-height:1.6;color:var(--ink-3)}
.hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
</style>
</head>
<body>
<main class="card">
<div class="top">
<div class="brand">
<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2.5" y="5.5" width="27" height="21" rx="1.5" fill="none" stroke="currentColor" stroke-width="3"/><rect x="11" y="10" width="10" height="4" rx="2" fill="currentColor"/><path class="r" d="M7 20h4M13 20h2M17 20h8" stroke-width="2.4" stroke-linecap="square"/></svg>
<span>Longbox</span>
</div>
<span class="label">Private file</span>
</div>
<div class="body">
<h1>This longbox is locked</h1>
<p class="lede">Enter the password to open your comics.</p>
<form method="post">
<input class="hidden" type="text" name="username" value="Longbox" autocomplete="username" tabindex="-1" aria-hidden="true">
<label for="password">Password</label>
<input class="field" id="password" type="password" name="${field}" autocomplete="current-password" required autofocus${failed ? ' aria-invalid="true" aria-describedby="error"' : ''}>
${tooMany ? '<p class="error" id="error" role="alert">Too many wrong passwords from here. Wait ten minutes, then try again.</p>' : failed ? '<p class="error" id="error" role="alert">That password didn&rsquo;t work. Try again.</p>' : ''}
<button type="submit">Unlock</button>
</form>
<p class="fine">This device stays unlocked for ${months} months, or until you lock it in Settings.</p>
</div>
</main>
</body>
</html>`;
}
