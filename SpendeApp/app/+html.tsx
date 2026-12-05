import { ScrollViewStyleReset } from 'expo-router/html';
import type { ReactNode } from 'react';

export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <title>Spende Together</title>
        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: modernStyles }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

const modernStyles = `
@font-face {
  font-family: 'ionicons';
  src: url('/fonts/Ionicons.ttf') format('truetype');
  font-display: swap;
}

* {
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

input:focus, textarea:focus {
  outline: none !important;
}

body {
  background-color: #f4f6fb;
  background-image:
    radial-gradient(circle at 15% 10%, rgba(10, 132, 255, 0.08), transparent 40%),
    radial-gradient(circle at 85% 20%, rgba(255, 159, 10, 0.07), transparent 40%);
  background-attachment: fixed;
}

@media (prefers-color-scheme: dark) {
  body {
    background-color: #08090e;
    background-image:
      radial-gradient(circle at 12% 8%, rgba(10, 132, 255, 0.16), transparent 42%),
      radial-gradient(circle at 88% 14%, rgba(255, 159, 10, 0.11), transparent 38%),
      radial-gradient(circle at 50% 90%, rgba(175, 82, 222, 0.09), transparent 45%);
    background-attachment: fixed;
  }
}

/* Smooth modern hover & press transitions on interactive elements */
[role="button"], button, a {
  transition: transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1),
              opacity 150ms ease,
              background-color 180ms ease,
              border-color 180ms ease,
              box-shadow 180ms ease;
  cursor: pointer;
}

[role="button"]:hover {
  filter: brightness(1.06);
}

/* Subtle custom scrollbars on web */
::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
::-webkit-scrollbar-track {
  background: transparent;
}
::-webkit-scrollbar-thumb {
  background: rgba(142, 142, 147, 0.28);
  border-radius: 999px;
}
`;
