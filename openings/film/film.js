/*
 * film.js : the opening film, then the live 3D logo.
 *
 * On arrival the film plays without sound (browsers only allow sound after a click). "Sound on" adds
 * the score, "Skip" goes straight to the logo, and >> INITIALIZE replays the film with sound.
 *
 * The end is one unbroken shot. From STILL on, the film's camera stands perfectly still, and the live logo
 * is drawn underneath it from the same spot (hero3d.match). The film fades off it, and on the last
 * chord the live camera swings round to the page's own view (hero3d.glide).
 *
 * It does not play by itself for visitors who prefer reduced motion, who save data, who follow a link
 * to a section (#projects), or whose browser blocks autoplay. They get the 3D logo as before.
 */
(function () {
  const STILL = 17.4;         // seconds: the film's camera has come to rest
  const GONE = 18.35;         // seconds: the film has faded off, through the last chord at 18.0
  const START_TIMEOUT = 7000; // ms to wait for the first frame on a slow connection
  const FILMS = {
    wide: { aspect: 16 / 9, name: "assets/film/intro-wide" },
    tall: { aspect: 9 / 16, name: "assets/film/intro-tall" },
  };
  // sharpest first: the browser takes the first one it can play
  const FORMATS = [
    ["-hevc.mp4", 'video/mp4; codecs="hvc1.2.4.L150.90, mp4a.40.2"'],
    ["-av1.mp4", 'video/mp4; codecs="av01.0.12M.10, mp4a.40.2"'],
    [".mp4", "video/mp4"],
  ];

  const hero = document.getElementById("hero");
  const root = document.getElementById("film");
  const video = document.getElementById("film-video");
  const soundBtn = document.getElementById("film-sound");
  const skipBtn = document.getElementById("film-skip");
  const stage = document.getElementById("hero3d");
  if (!hero || !root || !video || !video.canPlayType("video/mp4")) return;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const saveData = !!(navigator.connection && navigator.connection.saveData);
  const deepLink = location.hash.length > 1 && location.hash !== "#hero";

  let on = false, raf = 0, watchdog = 0, tidy = 0, shape = null, live = null, fading = false, fade = 0, byUser = false;

  // The 3D scene loads on its own time: act on it now, or as soon as it is ready. (Until hero3d.js runs,
  // window.hero3d is the <div id="hero3d"> itself, so look for the API's promise.)
  function logo(fn) {
    const go = () => window.hero3d && window.hero3d.ready && window.hero3d.ready.then(fn);
    if (!go()) document.addEventListener("DOMContentLoaded", go, { once: true });
  }

  function label() {
    soundBtn.textContent = video.muted ? "Sound on" : "Sound off";
  }

  const liveReady = () => live && live.match && stage.classList.contains("h3d-live");

  function watch() {
    if (!on) return;
    const t = video.currentTime;
    if (!fading && t >= STILL - 0.5 && liveReady() && !hero.classList.contains("film-match")) {
      hero.classList.add("film-match");
      live.match(shape.aspect); // start drawing a little early, so it is up to speed when it shows
    }
    if (!fading && t >= STILL && hero.classList.contains("film-match")) {
      // normally this runs through the last chord; if the 3D scene came late, the last frame has been waiting
      fading = true;
      const ms = Math.max(700, (GONE - t) * 1000);
      root.style.transition = `opacity ${ms}ms cubic-bezier(0.45, 0, 0.55, 1)`;
      root.classList.add("is-over");
      fade = setTimeout(() => {
        if (!on) return;
        leave(); glide(live);
        if (video.ended || video.paused) setTimeout(() => { if (!on) root.hidden = true; }, 200);
      }, ms - 120); // the glide starts from rest, so it can begin under the last of the fade
      return;
    }
    // no 3D here at all: go to the page without it
    if (video.ended && live && !liveReady()) { finish(true); return; }
    raf = requestAnimationFrame(watch);
  }

  function leave() {
    on = false;
    cancelAnimationFrame(raf);
    clearTimeout(watchdog);
    clearTimeout(fade);
    window.heroHeld = false;
  }

  function glide(api) {
    settle(7000); // in case the scene is out of sight and not moving
    api.glide(() => { if (!on) settle(0); });
  }

  // the page's button and arrow come back once the logo is nearly in place
  function settle(ms) {
    clearTimeout(tidy);
    tidy = setTimeout(() => {
      hero.classList.remove("film-on", "film-match");
      hero.classList.add("film-done");
      const btn = document.getElementById("animationBtn");
      if (!btn) return;
      btn.classList.add("show");
      // whoever pressed INITIALIZE with the keyboard gets their place back
      if (byUser && (document.activeElement === document.body || root.contains(document.activeElement))) btn.focus({ preventScroll: true });
    }, ms);
  }

  // Leave early: straight to the logo.
  function finish(skipped) {
    if (!on) return;
    leave();
    root.style.transition = "opacity 500ms ease";
    root.classList.add("is-over");
    if (fading) glide(live);
    else { logo((api) => { if (!on) (api.reveal || api.replay)(); }); settle(600); }
    if (skipped) setTimeout(() => { if (!on) { video.pause(); root.hidden = true; } }, 520);
  }

  // The film can't run here: leave the page as it was without it.
  function giveUp() {
    if (!on) return;
    leave();
    video.pause();
    video.removeAttribute("src");
    video.load();
    shape = null;
    root.hidden = true;
    hero.classList.remove("film-on", "film-match");
    logo((api) => { if (on) return; if (api.hold) api.hold(false); api.replay(); });
  }

  function play({ sound = false } = {}) {
    if (on) return true;
    on = true;
    clearTimeout(tidy);
    fading = false;
    const want = innerWidth < innerHeight ? FILMS.tall : FILMS.wide;
    if (shape !== want) {
      shape = want;
      const fit = FORMATS.find(([, type]) => video.canPlayType(type) === "probably") || FORMATS[FORMATS.length - 1];
      video.src = want.name + fit[0];
    } else { video.pause(); video.currentTime = 0; }
    video.preload = "auto";
    video.muted = !sound;
    label();
    root.style.transition = "";
    root.classList.remove("is-over", "is-playing");
    hero.classList.remove("film-done", "film-match");
    root.hidden = false;
    hero.classList.add("film-on");
    byUser = sound;
    if (sound) skipBtn.focus({ preventScroll: true });
    window.heroHeld = true;
    logo((api) => { live = api; if (on && api.hold && !hero.classList.contains("film-match")) api.hold(true); });
    watchdog = setTimeout(giveUp, START_TIMEOUT);
    const started = video.play();
    if (started) started.catch((e) => { if (e.name === "NotAllowedError") giveUp(); });
    return true;
  }

  video.addEventListener("playing", () => {
    if (!on) return;
    clearTimeout(watchdog);
    root.classList.add("is-playing");
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(watch);
  });
  // a browser may claim a format and still fail on it: fall back to the plain one once
  video.addEventListener("error", () => {
    if (!on) return;
    const plain = shape.name + ".mp4";
    if (!video.src.endsWith("/" + plain)) { video.src = plain; video.play().catch(() => {}); } else giveUp();
  });
  // the last chord rings on under the live logo
  video.addEventListener("ended", () => {
    if (!on) { root.hidden = true; return; }
    // the last frame is waiting for the 3D scene; don't let it wait for ever
    setTimeout(() => { if (on && video.ended && !liveReady()) finish(true); }, 5000);
  });

  soundBtn.addEventListener("click", () => {
    video.muted = !video.muted;
    if (!video.muted && video.currentTime < 6) video.currentTime = 0; // hear it from the top
    label();
  });
  skipBtn.addEventListener("click", () => finish(true));
  addEventListener("keydown", (e) => { if (e.key === "Escape") finish(true); });

  document.addEventListener("visibilitychange", () => {
    if (!on) return;
    if (document.hidden) video.pause();
    else if (!video.ended) video.play().catch((e) => { if (e.name === "NotAllowedError") finish(true); });
  });
  // scrolled past it: the film is over
  new IntersectionObserver((es) => {
    if (on && es[es.length - 1].intersectionRatio < 0.15) finish(true);
  }, { threshold: [0, 0.15, 0.5] }).observe(hero);

  window.film = { play, skip: () => finish(true) };

  if (!reduced && !saveData && !deepLink) {
    if (stage) stage.dataset.autostart = "false"; // the logo waits for the film
    if (!document.hidden) play();
    else document.addEventListener("visibilitychange", () => play(), { once: true }); // opened in a background tab
  }
})();
