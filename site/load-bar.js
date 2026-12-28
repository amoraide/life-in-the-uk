// Brings the menu and footer links up to date from the main site. The page keeps its own if the file is missing or broken.
// It waits for the page to finish loading, so a slow file cannot delay anything.
addEventListener('load', () => {
  const script = document.createElement('script');
  script.src = '/shared/bar.js';
  document.head.append(script);
});
