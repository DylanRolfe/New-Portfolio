import { createPaintMotion } from './paint-motion.js?v=14';
import { skyTime } from './sky-clock.js?v=9';

function startHero(hero) {
  const video = hero.querySelector('.cinematic-video');
  const held = hero.querySelector('.cinematic-hold');
  const art = hero.querySelector('.cinematic-art');
  const painting = art.querySelector('img');
  const mobile = art.querySelector('source');
  const status = hero.querySelector('[role="status"]');
  const portrait = matchMedia(mobile.media);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const allowed = () => !reduced.matches;
  const selected = () => portrait.matches ? mobile : painting;
  // Listen on document so the sky keeps receiving the pointer after this hero
  // node is left behind during a tab change.
  const scene = createPaintMotion(hero, art, painting, selected, allowed, document, true, skyTime);
  let filmVersion = 0;
  let resumeTime = 0;
  let handoff = false;
  let preparing = false;
  let frameRequest = 0;
  let playPending = false;
  let retryTimer = 0;
  let retryCount = 0;
  let filmStarted = false;
  let stallTimer = 0;
  let refilling = false;
  // The films are trimmed to what plays. A start time in the URL (#t=…) and a
  // data-photo-end are still honoured if a longer cut is ever used.
  const startOf = url => Number((String(url).split('#t=')[1] || '').split(/[,&]/)[0]) || 0;
  const introStartNow = () => startOf(selected().dataset.intro) || Number(video.dataset.introStart) || 0;
  const sameFilm = (a, b) => a.split('#')[0] === b.split('#')[0];
  // End the displayed cut here; never seek/reload at handoff.
  const cutEnd = () => Math.min(Number(video.dataset.photoEnd) || Infinity, video.duration || Infinity);
  const atEnd = () => video.ended || (video.currentTime > 0 && video.currentTime >= cutEnd());

  function holdFrame() {
    if (hero.hasAttribute('data-held-frame') || video.readyState < 2) return;
    try {
      const scale = Math.min(1,1920/Math.max(video.videoWidth,video.videoHeight));
      held.width = Math.round(video.videoWidth*scale);
      held.height = Math.round(video.videoHeight*scale);
      held.getContext('2d').drawImage(video,0,0,held.width,held.height);
      hero.dataset.heldFrame = '';
    } catch { /* The paused video remains the fallback if capture is unavailable. */ }
  }
  function watchFrames() {
    if (!video.requestVideoFrameCallback || frameRequest || handoff) return;
    frameRequest = video.requestVideoFrameCallback((now, frame) => {
      frameRequest = 0;
      if (frame.mediaTime >= cutEnd()) beginReveal();
      else watchFrames();
    });
  }

  function away() {
    return document.hidden;
  }
  function onScreen() {
    const box = art.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && box.bottom > 0 && box.top < window.innerHeight;
  }

  function announce() {
    if (status) status.textContent = 'Starry Night campsite painting.';
  }
  function rememberPainting() {
    try { sessionStorage.setItem('dylan-home-campsite-painted', '1'); }
    catch { /* In-place navigation can still preserve the painted surface. */ }
  }
  function wasPainted() {
    try { return sessionStorage.getItem('dylan-home-campsite-painted') === '1'; }
    catch { return false; }
  }
  function showStill() {
    clearTimeout(retryTimer);
    clearTimeout(stallTimer);
    handoff = true;
    filmVersion++;
    video.pause();
    if (frameRequest) video.cancelVideoFrameCallback(frameRequest);
    frameRequest = 0;
    video.style.opacity = '';
    video.style.transition = '';
    scene.cancel();
    hero.dataset.stage = 'painted';
    rememberPainting();
    announce();
    scene.refresh();
  }
  // Without WebGL there are no brush strokes. Fade the painting in over the last
  // photo instead of cutting to it.
  function fadeToStill() {
    showStill();
    if (!art.animate) return;
    hero.dataset.fading = '';
    const done = () => { delete hero.dataset.fading; };
    art.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1800, easing: 'ease-in-out' }).finished.then(done, done);
  }
  function allBuffered() {
    const { buffered, duration } = video;
    return buffered.length > 0 && buffered.end(buffered.length - 1) >= duration - .1;
  }
  function releaseFilm() {
    video.autoplay = false;
    video.querySelectorAll('source').forEach(source => source.remove());
    if (!video.hasAttribute('src') && !video.currentSrc) return;
    video.removeAttribute('src');
    video.load();
  }
  async function beginReveal() {
    if (preparing || handoff || hero.dataset.stage === 'revealing' || hero.dataset.stage === 'painted') return;
    if (away() || !onScreen()) return;
    preparing = true;
    clearTimeout(retryTimer);
    const version = filmVersion;
    video.pause();
    holdFrame();
    // Giving up on a film that is still arriving leaves the whole connection to
    // the painting. The held frame, or the poster, stays on screen meanwhile.
    if (!allBuffered()) releaseFilm();
    const ok = await scene.prime();
    preparing = false;
    if (version !== filmVersion || !allowed()) return;
    if (away() || !onScreen()) return;
    if (!ok) { fadeToStill(); return; }
    handoff = true;
    const started = scene.startReveal(() => {
      if (version !== filmVersion) return;
      hero.dataset.stage = 'painted';
      rememberPainting();
      // The painted surface now owns the view; release the decoder and held frame.
      releaseFilm();
      held.width = held.height = 1;
    });
    if (!started) { fadeToStill(); return; }
    hero.dataset.stage = 'revealing';
    announce();
  }
  function playback() {
    if (hero.dataset.stage !== 'playing' || preparing || playPending || refilling || atEnd()) return;
    if (away() || !onScreen()) { video.pause(); return; }
    const version = filmVersion;
    clearTimeout(retryTimer);
    playPending = true;
    video.play().catch(error => {
      if (version !== filmVersion || hero.dataset.stage !== 'playing') return;
      // Mobile browsers can reject play while loading or becoming visible.
      // A policy rejection is not the end of the film: keep the opening and
      // retry rather than skipping straight into the finished scene.
      if (error.name === 'NotSupportedError') { beginReveal(); return; }
      if (retryCount++ < 3) retryTimer = setTimeout(playback, 500);
    }).finally(() => {
      if (version === filmVersion) playPending = false;
    });
    watchFrames();
  }
  function loadCut(time) {
    filmVersion++;
    playPending = false;
    retryCount = 0;
    clearTimeout(retryTimer);
    if (frameRequest) video.cancelVideoFrameCallback(frameRequest);
    frameRequest = 0;
    resumeTime = time;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.poster = selected().dataset.poster;
    const intro = new URL(selected().dataset.intro, document.baseURI).href;
    // Let HTML's muted inline autoplay start the first cut. Replacing src and
    // calling load() here would abort that initial browser-managed playback.
    // Only reload when rotating to a different cut.
    if (time > 0 || (video.currentSrc && !sameFilm(video.currentSrc, intro))) {
      video.src = intro;
      video.load();
    }
    playback();
  }
  function seekToStart() {
    // Browsers honour #t=… themselves. This covers one that ignores it, when
    // the server allows seeking; otherwise the film simply plays from the top.
    const introStart = introStartNow();
    if (!introStart || hero.dataset.stage !== 'playing' || video.currentTime >= introStart - 0.25) return;
    const seekable = video.seekable;
    if (seekable.length && seekable.end(seekable.length - 1) >= introStart) video.currentTime = introStart;
  }
  video.addEventListener('loadedmetadata', () => {
    if (resumeTime > 0 && hero.dataset.stage === 'playing') {
      video.currentTime = Math.min(resumeTime, video.duration);
      resumeTime = 0;
    } else seekToStart();
  });
  video.addEventListener('canplay', playback);
  video.addEventListener('playing', () => {
    filmStarted = true;
    clearTimeout(stallTimer);
    retryCount = 0;
    watchFrames();
  });
  // A film that starts and then runs dry (a connection that cannot keep up)
  // pauses once until the rest has arrived, instead of stuttering. If that
  // takes too long, the painting starts over the frame it stopped on.
  function refill() {
    if (!refilling || !allBuffered()) return;
    refilling = false;
    clearTimeout(stallTimer);
    playback();
  }
  video.addEventListener('waiting', () => {
    if (!filmStarted || refilling || handoff || preparing || hero.dataset.stage !== 'playing' || allBuffered()) return;
    refilling = true;
    video.pause();
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (refilling && hero.dataset.stage === 'playing' && !preparing && !handoff) beginReveal();
    }, 4500);
  });
  for (const name of ['progress', 'suspend', 'canplaythrough']) video.addEventListener(name, refill);
  // Keep the paused last frame on screen until the brush canvas is ready.
  video.addEventListener('ended', () => {
    const version = filmVersion;
    requestAnimationFrame(() => { if (version === filmVersion) beginReveal(); });
  });
  // Older browsers without video-frame callbacks still stop on the photo cut.
  video.addEventListener('timeupdate', () => { if (atEnd()) beginReveal(); });
  video.addEventListener('error', () => { if (hero.dataset.stage === 'playing') beginReveal(); });
  // A file that cannot be fetched reports its error on the <source>, not the
  // <video>. When the last candidate fails there is no film: go
  // straight to painting over the opening photo.
  const lastSource = video.querySelector('source:last-of-type');
  if (lastSource) lastSource.addEventListener('error', () => {
    if (hero.dataset.stage === 'playing' && video.readyState === 0) beginReveal();
  });
  painting.addEventListener('load', () => scene.refresh());
  portrait.addEventListener('change', () => {
    if (hero.dataset.stage === 'playing' && !hero.hasAttribute('data-held-frame')) loadCut(video.currentTime || resumeTime);
    // During the reveal keep the held frame and elapsed brush progress. The
    // responsive image's load event refreshes its textures when decoding ends.
    scene.refresh();
  });
  reduced.addEventListener('change', () => {
    if (!allowed()) showStill();
    else scene.refresh();
  });
  function parkedSky() {
    return art.isConnected && !art.closest('[data-cinematic-hero]');
  }
  function visibility() {
    playback();
    if (away()) { scene.sleep(); return; }
    // Once the painting lives in the fixed backdrop, tab changes must not
    // pause it just because the original hero is gone.
    if (parkedSky() || onScreen()) {
      scene.resume();
      if (!parkedSky() && atEnd() && hero.dataset.stage === 'playing') beginReveal();
      return;
    }
    scene.sleep();
  }
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pageshow', visibility);
  document.addEventListener('hero:finish', () => {
    if (hero.dataset.stage !== 'painted') showStill();
  });
  // A history restore may bring back a document left midway through its intro.
  window.addEventListener('pageshow', () => {
    if (wasPainted() && hero.dataset.stage !== 'painted') showStill();
  });
  // Some phone power-saving policies require a gesture. Retry on ordinary
  // page interaction without introducing an extra control or skipping film.
  document.addEventListener('touchend', playback, { passive: true });
  document.addEventListener('click', playback);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(() => visibility()).observe(art);
  }
  if (!allowed() || wasPainted() || navigator.connection?.saveData) showStill();
  else {
    // Play the opening only until completion or the first subpage departure.
    hero.dataset.stage = 'playing';
    loadCut(0);
    // Fetch the painting's extra textures once the film is in, or shortly after.
    video.addEventListener('canplaythrough', () => scene.prime(), { once: true });
    setTimeout(() => { if (!handoff) scene.prime(); }, 2500);
    // Every candidate file had already failed before this module ran.
    if (video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) beginReveal();
    // A connection too slow to have the film playable after four seconds paints
    // over the opening photo instead of waiting. This only applies to a film that
    // never started: one that is playing is left alone, and blocked autoplay is
    // not affected, because there the film is buffered and waits for a tap.
    setTimeout(() => {
      if (hero.dataset.stage === 'playing' && !filmStarted && !preparing && !handoff && video.readyState < 3) beginReveal();
    }, 4000);
  }
}
document.querySelectorAll('[data-cinematic-hero]').forEach(startHero);
