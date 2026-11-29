(function () {
  const urlParams = new URLSearchParams(window.location.search);
  const mode = urlParams.get('mode');
  const isSidePanel =
    mode === 'sidepanel' ||
    mode === 'window' ||
    window.location.pathname.includes('sidepanel');
  if (isSidePanel) {
    document.documentElement.classList.remove('in-popup');
    document.documentElement.classList.add('in-sidepanel');
    if (mode === 'window') {
      document.documentElement.classList.add('in-window');
    }
  }
})();
