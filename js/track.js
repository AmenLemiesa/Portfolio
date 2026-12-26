/*
 * track.js : which opening works better? Sends Google Analytics:
 *   opening_shown     the opening started
 *   opening_skipped   the visitor hurried it along or skipped it
 *   projects_reached  the Projects section came into view
 *   project_click     a project was opened
 * Every event carries "opening" (calm or film) and "seconds" since the page was opened.
 *
 * Nothing is sent from other addresses (local copies, previews), or when the opening was chosen by hand
 * with ?opening=calm or ?opening=film. Use those links for your own visits.
 */
(function () {
  const ID = "G-Y345NSXYSR";
  const forced = new URLSearchParams(location.search).has("opening");
  if (location.hostname !== "amenlemiesa.github.io" || forced) return;

  const opening = document.documentElement.dataset.version;
  window.dataLayer = window.dataLayer || [];
  function gtag() { dataLayer.push(arguments); }
  gtag("js", new Date());
  gtag("config", ID, { opening, allow_google_signals: false, allow_ad_personalization_signals: false });
  const tag = document.createElement("script");
  tag.async = true;
  tag.src = "https://www.googletagmanager.com/gtag/js?id=" + ID;
  document.head.append(tag);

  const sent = {};
  function send(name, more) {
    if (!more && sent[name]) return; // once per visit, except project clicks
    sent[name] = true;
    gtag("event", name, Object.assign({ opening, seconds: Math.round(performance.now() / 1000) }, more));
  }

  addEventListener("opening:shown", () => send("opening_shown"));
  addEventListener("opening:skipped", () => send("opening_skipped"));
  document.addEventListener("DOMContentLoaded", () => {
    const projects = document.querySelector("#projects .projects-grid");
    if (!projects) return;
    const seen = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      send("projects_reached");
    });
    seen.observe(projects);
    projects.addEventListener("click", (e) => {
      const card = e.target.closest("a");
      if (card) send("project_click", { project: card.querySelector(".project-title").textContent.trim() });
    });
  });
})();
