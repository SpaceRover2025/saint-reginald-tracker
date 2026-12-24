const get = id => document.getElementById(id);
const put = (id, value) => {
  const node = get(id);
  if (node.textContent !== value) node.textContent = value;
};
const pad = n => String(n).padStart(2, '0');
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const utcDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const timestamp = { hour: 'numeric', minute: '2-digit', month: 'short', day: 'numeric' };
const userTime = new Intl.DateTimeFormat('en-US', timestamp);
const viewerArrival = new Intl.DateTimeFormat('en-US', { ...timestamp, second: '2-digit' });
const utcTime = new Intl.DateTimeFormat('en-US', { ...timestamp, second: '2-digit', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });

function localTime(ms, place, date = false) {
  // Route offsets are fixed for the 27-hour mission. Older device time-zone databases can disagree.
  return (date ? utcTime : clock).format(ms + place.offset * 60000);
}

function stopInfo(place, ms, estimated = false) {
  const zone = place.zone === 'UTC' ? 'UTC' : 'local';
  const time = (estimated ? 'ETA ' : '') + localTime(ms, place) + ' ' + zone;
  return place.country + ' · ' + time.replaceAll(' ', '\u00a0');
}

function countdown(ms) {
  const remaining = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(remaining / 86400);
  get('day-block').hidden = !days;
  put('days', String(days));
  put('hours', pad(Math.floor(remaining / 3600) % 24));
  put('minutes', pad(Math.floor(remaining / 60) % 60));
  put('seconds', pad(remaining % 60));
}

function locationName(place) {
  return place.region ? place.name + ', ' + place.region : place.name;
}

function placeName(id, place) {
  const name = locationName(place);
  put(id, name);
  get(id).classList.toggle('long', name.length > 16);
}

function setUnits(units, state) {
  const miles = units === 'mi';
  const multiplier = miles ? 1 / 1.609344 : 1;
  put('distance', number.format(state.distance * multiplier));
  put('distance-unit', miles ? 'mi' : 'km');
  put('speed-value', number.format(state.speed * multiplier));
  put('speed-unit', miles ? 'mph' : 'km/h');
}

function updateStatus(state) {
  const { now, current, previous, next, eta, phase, launch, finish } = state;
  const complete = phase === 'complete';
  const onGround = phase === 'countdown';
  const stop = current || previous;
  document.body.dataset.phase = phase;
  const date = new Date(now);
  put('date', utcDate.format(date));
  put('time', date.toISOString().slice(11, 19));
  placeName('origin', stop);
  put('origin-label', complete ? 'Returned to base' : onGround ? 'Standing by' : current ? 'Delivering in' : 'Departed from');
  put('origin-detail', stopInfo(stop, now));
  if (complete) {
    put('phase-title', 'Mission complete');
    put('time-note', 'All deliveries complete');
    put('next-label', 'Total flight time');
    const duration = Math.round((finish - launch) / 60000);
    put('destination', Math.floor(duration / 60) + ' hours' + (duration % 60 ? ' ' + duration % 60 + ' min' : ''));
    get('destination').classList.remove('long');
    put('destination-detail', 'Landed ' + userTime.format(finish) + ' your time');
  } else {
    put('phase-title', onGround ? 'Takeoff in' : 'Next arrival in');
    countdown((onGround ? launch : eta) - now);
    const arrival = localTime(eta, next) + (next.zone === 'UTC' ? ' UTC' : ' local time');
    put('time-note', onGround ? userTime.format(launch) + ' your time' : 'Arrival ' + arrival);
    put('next-label', onGround ? 'First stop' : 'Next stop');
    placeName('destination', next);
    put('destination-detail', stopInfo(next, onGround ? eta : now, onGround));
    const progress = Math.max(0, Math.min(1, state.progress));
    get('progress').value = progress;
    put('percent', Math.floor(progress * 100) + '%');
  }
  put('gifts', number.format(state.presents));
  put('visited', number.format(state.stopCount));
  put('total', '/ ' + number.format(state.totalStops));
  const lat = Math.abs(state.lat).toFixed(2) + '° ' + (state.lat < 0 ? 'S' : 'N');
  const lon = Math.abs(state.lon).toFixed(2) + '° ' + (state.lon < 0 ? 'W' : 'E');
  put('coordinates', lat + '   ' + lon);
}

function searchable(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/[^\p{L}\p{N}]/gu, '');
}

function indexStop(stop, index) {
  const city = searchable(stop.name);
  const country = searchable(stop.country);
  const code = searchable(stop.region || '');
  const region = searchable(stop.regionName || '');
  const usa = country === 'unitedstates' || country === 'usa';
  const countries = usa ? ['unitedstatesofamerica', 'usa'] : [country];
  const names = new Set([city, city + region, city + code]);
  for (const area of new Set(['', code, region])) {
    for (const alias of countries) names.add(city + area + alias);
  }
  return { index, country, region, code, usa, names, key: [...names].join(' ') };
}

function setupSchedule(actions, readState) {
  if (!actions.stops?.length) return;
  const panel = get('itinerary');
  const search = get('search');
  const zone = get('zone');
  const results = get('results');
  const keys = actions.stops.map(indexStop);
  const codes = new Set(keys.map(key => key.code).filter(Boolean));
  const areas = new Set(keys.flatMap(row => [row.country, row.region]).filter(Boolean));
  const pageSize = 50;
  let matches = keys;
  let pageStart = 0;
  let activeIndex;
  function filter() {
    const query = searchable(search.value);
    if (!query) matches = keys;
    else if (codes.has(query)) matches = keys.filter(row => row.code === query);
    else if (query === 'usa' || query === 'us') matches = keys.filter(row => row.usa);
    else {
      // Match Washington, DC alongside Washington state. Put Dallas ahead of Lake Dallas.
      const exact = [];
      const others = [];
      for (const row of keys) {
        if (row.names.has(query)) exact.push(row);
        else if (areas.has(query) ? row.country === query || row.region === query : row.key.includes(query)) others.push(row);
      }
      matches = exact.concat(others);
    }
    const next = readState()?.stopCount ?? 0;
    pageStart = !query && next < matches.length ? Math.floor(next / pageSize) * pageSize : 0;
    render(!query);
  }
  function render(goToNext = false) {
    const fragment = document.createDocumentFragment();
    const readOnly = !get('error').hidden;
    put('schedule-intro', readOnly ? 'Arrival times for each delivery region.' : 'Select a stop to see it on the globe.');
    const count = matches.length;
    const pageEnd = Math.min(count, pageStart + pageSize);
    for (const { index } of matches.slice(pageStart, pageEnd)) {
      const stop = actions.stops[index];
      const li = document.createElement('li');
      const row = document.createElement(readOnly ? 'div' : 'button');
      const name = document.createElement('span');
      const country = document.createElement('small');
      const when = document.createElement('time');
      row.dataset.index = index;
      name.textContent = locationName(stop);
      country.textContent = stop.country;
      name.append(country);
      when.textContent = zone.value === 'destination' ? localTime(stop.at, stop, true)
        : (zone.value === 'utc' ? utcTime : viewerArrival).format(stop.at);
      when.dateTime = new Date(stop.at).toISOString();
      row.append(name, when);
      li.append(row);
      fragment.append(li);
    }
    results.replaceChildren(fragment);
    get('empty').hidden = count !== 0;
    put('count', number.format(count) + (count === 1 ? ' stop' : ' stops'));
    get('pages').hidden = count <= pageSize;
    get('earlier').setAttribute('aria-disabled', String(pageStart === 0));
    get('later').setAttribute('aria-disabled', String(pageEnd === count));
    put('range', count <= pageSize ? '' : number.format(pageStart + 1) + '–' + number.format(pageEnd) + ' of ' + number.format(count));
    activeIndex = null;
    updateActive(readState());
    const current = results.querySelector('[aria-current]');
    if (goToNext && current) results.scrollTop = current.offsetTop;
    else results.scrollTop = 0;
  }
  function updateActive(state) {
    if (!panel.open || !state || state.stopCount === activeIndex) return;
    activeIndex = state.stopCount;
    results.querySelector('[aria-current]')?.removeAttribute('aria-current');
    results.querySelector('[data-index="' + activeIndex + '"]')?.setAttribute('aria-current', 'step');
  }
  get('schedule').hidden = false;
  get('schedule').onclick = () => {
    search.value = '';
    panel.showModal();
    filter();
  };
  get('dismiss').onclick = () => panel.close();
  search.oninput = filter;
  zone.onchange = () => {
    const top = results.scrollTop;
    render();
    results.scrollTop = top;
  };
  get('earlier').onclick = () => {
    if (pageStart === 0) return;
    pageStart -= pageSize;
    render();
  };
  get('later').onclick = () => {
    if (pageStart + pageSize >= matches.length) return;
    pageStart += pageSize;
    render();
  };
  results.onclick = event => {
    const button = event.target.closest('button');
    if (!button || !get('error').hidden) return;
    const stop = actions.stops[button.dataset.index];
    panel.close();
    actions.focus(stop.lat, stop.lon);
    get('globe').focus({ preventScroll: true });
  };
  return { updateActive, refresh() { if (panel.open) render(); } };
}

function bindZoom(button, direction, zoom) {
  let timer;
  let held = false;
  const release = () => clearTimeout(timer);
  const repeat = () => {
    if (button.disabled || document.hidden) return;
    held = true;
    zoom(1.08 ** direction);
    timer = setTimeout(repeat, 80);
  };
  button.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    button.setPointerCapture(event.pointerId);
    held = false;
    release();
    timer = setTimeout(repeat, 350);
  };
  button.onpointermove = event => {
    if (!button.hasPointerCapture(event.pointerId)) return;
    const box = button.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) {
      release();
      button.releasePointerCapture(event.pointerId);
    }
  };
  button.onpointerup = button.onpointercancel = button.onlostpointercapture = release;
  window.addEventListener('blur', release);
  button.onclick = event => {
    if (!held || event.detail === 0) zoom(1.25 ** direction);
    held = false;
  };
}

export function createUI(actions) {
  let units = 'km';
  let lastState;
  const schedule = setupSchedule(actions, () => lastState);
  const globeControls = [get('zoom-in'), get('zoom-out'), get('reset-north'), get('follow')];
  const cinematic = get('cinematic');
  const canvas = get('globe');
  const normalLabel = canvas.getAttribute('aria-label');
  let locked = false;
  function syncControls() {
    const ready = get('loading').hidden && get('error').hidden;
    for (const control of globeControls) control.disabled = !ready || locked;
    cinematic.disabled = !ready;
  }
  const needle = get('needle');
  let bearing;
  syncControls();
  try { if (localStorage.getItem('reginald-units') === 'mi') units = 'mi'; } catch {}
  for (const radio of document.querySelectorAll('input[name=units]')) {
    radio.checked = radio.value === units;
    radio.addEventListener('change', () => {
      units = radio.value;
      if (lastState) setUnits(units, lastState);
      try { localStorage.setItem('reginald-units', units); } catch {}
    });
  }
  get('about').onclick = () => get('details').showModal();
  get('close').onclick = () => get('details').close();
  get('retry').onclick = () => location.reload();
  get('follow').onclick = () => actions.toggleFollow();
  cinematic.onclick = () => actions.setCinematic(!locked);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !locked || event.defaultPrevented ||
        event.repeat || event.isComposing || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    actions.setCinematic(false);
  });
  get('reset-north').onclick = () => actions.resetNorth();
  bindZoom(get('zoom-in'), 1, actions.zoom);
  bindZoom(get('zoom-out'), -1, actions.zoom);
  const full = get('fullscreen');
  full.hidden = !document.fullscreenEnabled;
  full.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { full.hidden = true; }
  };
  document.addEventListener('fullscreenchange', () => {
    const active = !!document.fullscreenElement;
    full.title = active ? 'Exit full screen' : 'Full screen';
    full.setAttribute('aria-label', full.title);
    full.querySelector('use').setAttribute('href', active ? '#shrink' : '#expand');
  });
  return {
    update(state) {
      if (lastState && state.phase === lastState.phase && Math.floor(state.now / 1000) === Math.floor(lastState.now / 1000)) return;
      lastState = state;
      updateStatus(state);
      setUnits(units, state);
      schedule?.updateActive(state);
    },
    setFollowing(following) {
      get('follow').dataset.following = String(following);
      get('follow').querySelector('use').setAttribute('href', following ? '#planet' : '#target');
      put('follow-label', following ? 'Explore globe' : 'Find Saint Reginald');
      put('follow-short', following ? 'Explore' : 'Find sleigh');
      get('follow').title = following ? 'Explore the globe' : 'Follow Saint Reginald';
    },
    setCinematic(enabled) {
      locked = !!enabled;
      if (locked && (canvas === document.activeElement || globeControls.includes(document.activeElement))) {
        cinematic.focus({ preventScroll: true });
      }
      document.body.dataset.cinematic = String(locked);
      canvas.tabIndex = locked ? -1 : 0;
      canvas.setAttribute('aria-label', locked ? "Cinematic view of Saint Reginald's sleigh" : normalLabel);
      canvas.setAttribute('aria-describedby', locked ? 'cinematic-info' : 'instructions');
      cinematic.setAttribute('aria-pressed', String(locked));
      get('angle').hidden = !locked;
      cinematic.title = locked ? 'Exit cinematic (Escape)' : 'Choose a cinematic view';
      cinematic.querySelector('use').setAttribute('href', locked ? '#exit-view' : '#movie-camera');
      put('cinematic-label', locked ? 'Exit cinematic' : 'Cinematic');
      syncControls();
    },
    setBearing(degreesClockwise) {
      if (!Number.isFinite(degreesClockwise)) return;
      const angle = Math.round(degreesClockwise * 10) / 10;
      if (angle === bearing) return;
      bearing = angle;
      // The needle turns in the opposite direction to camera rotation.
      needle.style.transform = 'rotate(' + -angle + 'deg)';
      const heading = ((Math.round(angle) % 360) + 360) % 360;
      put('bearing', 'Map bearing ' + heading + ' degrees');
    },
    setReady() {
      get('loading').hidden = true;
      get('error').hidden = true;
      syncControls();
      schedule?.refresh();
    },
    setError(message) {
      get('loading').hidden = true;
      get('error').hidden = false;
      put('error-message', message);
      syncControls();
      schedule?.refresh();
    }
  };
}
