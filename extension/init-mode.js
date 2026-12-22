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
    document.title = 'ZenLink 侧边栏';
    if (mode === 'window') {
      document.documentElement.classList.add('in-window');
    }
    const syncBody = () => {
      if (!document.body) return;
      document.body.classList.remove('in-popup');
      document.body.classList.add('in-sidepanel');
      if (mode === 'window') {
        document.body.classList.add('in-window');
      }
    };
    if (document.body) {
      syncBody();
    } else {
      document.addEventListener('DOMContentLoaded', syncBody, { once: true });
    }
  }
})();
