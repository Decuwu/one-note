const $ = id => document.getElementById(id)
const STEPS = [0.5, 1, 2, 4, 8, 16, 30]
const DECADES = { "6": "60s", "7": "70s", "8": "80s", "9": "90s", "0": "2000s", "1": "2010s", "2": "2020s" }
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch {} }

const prefs = load("prefs", { genres: ["Pop"], decades: ["9", "0", "1"], mode: "medium" })
if (!MODES[prefs.mode]) prefs.mode = "medium"
const mode = () => MODES[prefs.mode]
let taste = load("taste", { artist: {}, genre: {}, blocked: [] })
const cache = new Map()
let played = load("played", [])
let ctx, gain, buffer, offset = 0, source, round, step, points = 0, rounds = 0, token = 0

function chips(box, options, isOn, tap) {
  for (const [value, label] of options) {
    const b = document.createElement("button")
    b.type = "button"; b.textContent = label; b.dataset.v = value
    b.onclick = () => { tap(value); save("prefs", prefs); paint() }
    $(box).append(b)
  }
  const paint = () => [...$(box).children].forEach(b => {
    const on = isOn(b.dataset.v); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on)
  })
  paint()
}
const toggle = (list, v) => list.includes(v) ? list.splice(list.indexOf(v), 1) : list.push(v)
chips("genres", Object.keys(ARTISTS).map(g => [g, g]), v => prefs.genres.includes(v), v => toggle(prefs.genres, v))
chips("decades", ["6", "7", "8", "9", "0", "1", "2"].map(d => [d, DECADES[d]]), v => prefs.decades.includes(v), v => toggle(prefs.decades, v))
chips("modes", Object.entries(MODES).map(([k, m]) => [k, m.name]), v => prefs.mode === v, v => { prefs.mode = v; explain() })
chips("who", [["solo", "Just me"], ["party", "Party"]], v => (prefs.party ? "party" : "solo") === v, v => { prefs.party = v === "party"; explain() })
function explain() {
  $("whoAbout").textContent = prefs.party ? "You see the answer and run the game. Everyone else guesses out loud." : ""

  const m = mode()
  $("about").textContent = `Starts at ${STEPS[m.start]}s · up to ${pointsFor(150, m, 0)} points a song · each extra listen costs ${m.cost * 100}%`
}
explain()

// Every artist that fits the chosen genres and decades.
function candidates() {
  const only = $("only").value.trim()
  if (only) return [{ name: only, genre: null, only: true }]
  return prefs.genres.flatMap(g => (ARTISTS[g] || "").split("|").map(x => {
    const [name, ds] = x.split(":")
    return { name, genre: g, decades: ds }
  })).filter(a => [...a.decades].some(d => prefs.decades.includes(d)))
}
taste.likes ??= []
// Likes saved by the earlier version boosted the artist; turn them into taste instead.
for (const [key, w] of Object.entries(taste.artist)) {
  if (w <= 1) continue
  for (const [genre, list] of Object.entries(ARTISTS))
    for (const x of list.split("|")) {
      const [name, ds] = x.split(":")
      if (norm(name) === key) taste.likes.push({ artist: key, genre, decade: ds[ds.length - 1] })
    }
  delete taste.artist[key]
}
let recent = load("recent", [])

// No server here, so ask Apple's public search straight from the page (a script tag avoids cross-site blocks).
let calls = 0
function apple(term) {
  return new Promise((ok, fail) => {
    const cb = "apple" + ++calls, tag = document.createElement("script")
    const done = () => { clearTimeout(timer); tag.remove(); delete window[cb] }
    const stopped = () => { done(); fail(new Error("search")) }
    const timer = setTimeout(stopped, 10000)
    window[cb] = data => { done(); ok(data.results || []) }
    tag.onerror = stopped
    tag.src = "https://itunes.apple.com/search?" + new URLSearchParams(
      { term, attribute: "artistTerm", entity: "song", limit: "200", country: "gb", callback: cb })
    document.head.append(tag)
  })
}

async function songsFor(act) {
  const key = (act.only ? "?" : "") + act.name
  if (!cache.has(key)) {
    const songs = (await apple(act.name)).filter(t => t.previewUrl && t.trackName).map(t => ({
      id: t.trackId, title: t.trackName, artist: t.artistName,
      year: Number(String(t.releaseDate || "").slice(0, 4)) || 0,
      preview: t.previewUrl, art: t.artworkUrl100, link: t.trackViewUrl,
    }))
    cache.set(key, tidy(songs, act.name, !act.only))
  }
  return cache.get(key)
}

// When a song was last heard (-1 = never). Older saves stored Apple's track number.
const heardAt = s => Math.max(played.lastIndexOf(songKey(s)), played.lastIndexOf(s.id))
const any = list => list[Math.floor(Math.random() * list.length)]

// New songs first, well-known ones before deeper cuts. Only when every song that
// fits has been heard do repeats come back, longest-ago first.
async function pickSong() {
  let pool = candidates()
  const deeper = [], heard = []
  while (pool.length) {
    const act = pool[0].only ? pool[0] : pickAct(pool, taste, recent)
    if (!act) break
    const songs = (await songsFor(act))
      .filter(s => !taste.blocked.includes(s.id))
      .filter(s => act.only || prefs.decades.includes(decadeOf(s.year)))
      .map(s => ({ ...s, act }))
    const fresh = songs.slice(0, mode().top).filter(s => heardAt(s) < 0) // Apple lists the better-known songs first
    if (fresh.length) return any(fresh)
    deeper.push(...songs.slice(mode().top).filter(s => heardAt(s) < 0))
    heard.push(...songs.filter(s => heardAt(s) >= 0))
    pool = pool.filter(a => a !== act)
  }
  if (deeper.length) return any(deeper)
  if (heard.length) return any(heard.sort((a, b) => heardAt(a) - heardAt(b)).slice(0, Math.ceil(heard.length / 4)))
  throw new Error("none")
}

// iPhone ignores volume on audio elements, so the slider drives a Web Audio gain instead.
let volume = Math.min(100, Math.max(0, Number(load("volume", 100)) || 0))
const loudness = () => (volume / 100) ** 2 // squared, so the slider feels even to the ear
function setVolume(v) {
  volume = Number(v)
  if (gain) gain.gain.value = loudness()
  $("volume").value = volume
  $("volume").setAttribute("style", `--v:${volume}%`)
  $("volumeText").textContent = volume + "%"
  save("volume", volume)
}
setVolume(volume)
$("volume").oninput = e => setVolume(e.target.value)

// "playing" spins the record and drops the arm; "loading" spins it slowly.
const deck = state => { for (const s of ["playing", "loading"]) $("deck").classList.toggle(s, s === state) }
function resetRing() { $("fill").style.transition = "none"; $("fill").style.strokeDashoffset = "100" }
function stop() { try { source?.stop() } catch {} source = null; deck() }
function play() {
  if (!buffer) return
  ctx.resume(); stop()
  const length = Math.min(STEPS[step], buffer.duration - offset)
  source = ctx.createBufferSource()
  source.buffer = buffer; source.connect(gain)
  const mine = source
  mine.onended = () => { if (source === mine) deck() }
  source.start(0, offset, length)
  deck("playing")
  const ring = $("fill")
  resetRing(); ring.getBoundingClientRect()
  ring.style.transition = `stroke-dashoffset ${length}s linear`; ring.style.strokeDashoffset = "0"
}
// Skips any silence at the start so half a second isn't wasted on nothing.
function firstSound(b) {
  const d = b.getChannelData(0)
  const i = d.findIndex(v => Math.abs(v) > 0.02)
  return i > 0 ? i / b.sampleRate : 0
}

const extra = () => step - mode().start
function showSteps() {
  $("steps").innerHTML = STEPS.map((s, i) =>
    `<li class="${i === step ? "now" : i < step ? "got" : ""}">${s}s</li>`).join("")
}
function label() {
  $("play").textContent = "▶ " + STEPS[step] + "s"
  $("more").textContent = step < STEPS.length - 1 ? `${prefs.party ? "Give more time" : "Hear more"} (${STEPS[step + 1]}s)` : "That's the whole clip"
  showSteps()
}
const showScore = () => { $("score").innerHTML = `<span>Score <b>${points}</b></span><span>Songs <b>${rounds}</b></span>` }

async function nextRound() {
  const mine = ++token
  stop(); buffer = null; round = null
  step = mode().start
  $("reveal").hidden = true; $("guessForm").hidden = !!prefs.party; $("help").hidden = false
  $("host").hidden = $("judge").hidden = true; $("giveup").hidden = !!prefs.party
  $("art").removeAttribute("src"); $("answer").textContent = $("by").textContent = ""
  for (const id of ["song", "band"]) { $(id).value = ""; $(id).disabled = false }
  const only = !!$("only").value.trim()
  $("band").hidden = only
  for (const id of ["play", "go", "more", "giveup"]) $(id).disabled = true
  $("play").textContent = "…"; $("more").textContent = prefs.party ? "Give more time" : "Hear more"; $("msg").textContent = "Finding a song…"
  resetRing(); deck("loading"); showSteps()
  showScore()
  try {
    const song = await pickSong()
    const r = await fetch(song.preview)
    if (!r.ok) throw new Error("clip")
    const audio = await ctx.decodeAudioData(await r.arrayBuffer())
    if (mine !== token) return
    buffer = audio; offset = firstSound(audio)
    round = { song, gotSong: false, gotBand: false, done: false, earned: 0 }
    const k = songKey(song)
    played = [...played.filter(p => p !== k && p !== song.id), k].slice(-5000); save("played", played)
    recent = [...recent, norm(song.act.name)].slice(-8); save("recent", recent)
    for (const id of ["play", "go", "more", "giveup"]) $(id).disabled = false
    if (prefs.party) {
      $("hostSong").textContent = song.title
      $("hostBy").textContent = song.artist + (song.year ? " · " + song.year : "")
      $("host").hidden = $("judge").hidden = false
    }
    deck(); label(); $("msg").textContent = "Tap the record to play"
  } catch (e) {
    if (mine !== token) return
    deck()
    $("msg").textContent = e.message === "none"
      ? "No songs left for those picks. Choose more genres or decades."
      : "Couldn't load a song. Check your signal and try again."
    $("play").textContent = "↻"; $("play").disabled = false
  }
}

function reveal() {
  const { song } = round
  round.done = true; rounds++
  const g = grade(round.gotSong, round.gotBand, extra(), song.act.only)
  $("grade").textContent = g; $("grade").dataset.g = g
  $("earned").textContent = `+${round.earned} points`
  $("art").src = song.art.replace("100x100", "400x400")
  $("answer").textContent = song.title
  $("by").textContent = song.artist + (song.year ? " · " + song.year : "")
  $("link").href = song.link
  $("reveal").hidden = false; $("guessForm").hidden = true; $("help").hidden = true
  $("host").hidden = $("judge").hidden = true
  $("like").disabled = $("dislike").disabled = false
  showScore()
}

$("start").onclick = () => {
  if (!$("only").value.trim() && (!prefs.genres.length || !prefs.decades.length))
    return void ($("status").textContent = "Pick at least one genre and one decade.")
  $("status").textContent = ""
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)()
    gain = ctx.createGain(); gain.gain.value = loudness(); gain.connect(ctx.destination)
  }
  if (navigator.audioSession) navigator.audioSession.type = "playback" // plays even with the silent switch on
  ctx.resume()
  points = rounds = 0
  $("setup").hidden = true; $("game").hidden = false
  nextRound()
}
$("play").onclick = () => round ? play() : nextRound()
$("more").onclick = () => {
  if (step < STEPS.length - 1) step++
  $("more").disabled = step === STEPS.length - 1
  label(); play()
}
$("guessForm").onsubmit = e => {
  e.preventDefault()
  if (!round || round.done) return
  const { song } = round, s = $("song").value.trim(), b = $("band").value.trim(), said = []
  if (!s && !b) return
  if (!round.gotSong && s) {
    if (titleRight(s, song.title)) { round.gotSong = true; const p = pointsFor(100, mode(), extra()); points += p; round.earned += p; $("song").disabled = true; said.push("Song right, +" + p) }
    else said.push("Not that song")
  }
  if (!round.gotBand && b && !song.act.only) {
    if (artistRight(b, song.artist)) { round.gotBand = true; const p = pointsFor(50, mode(), extra()); points += p; round.earned += p; $("band").disabled = true; said.push("Artist right, +" + p) }
    else said.push("Not that artist")
  }
  $("msg").textContent = said.join(" · "); showScore()
  if (round.gotSong) {
    if (!round.gotBand && !b && !song.act.only) { $("msg").textContent += " · Add the artist for more, or show the answer"; return }
    reveal()
  }
}
$("giveup").onclick = () => { if (round && !round.done) { $("msg").textContent = ""; reveal() } }
// Party mode: the person holding the phone decides whether the guess was right.
function judge(right) {
  if (!round || round.done) return
  if (right) {
    round.gotSong = round.gotBand = true
    round.earned = pointsFor(150, mode(), extra()); points += round.earned
  }
  $("msg").textContent = ""; reveal()
}
$("gotit").onclick = () => judge(true)
$("missed").onclick = () => judge(false)
$("swap").onclick = () => { ctx.resume(); nextRound() }
$("next").onclick = () => { ctx.resume(); nextRound() }

function rate(up) {
  const { song } = round, a = norm(song.act.name), g = song.act.genre
  if (up) {
    delete taste.artist[a] // liking one lifts an earlier dislike
    if (g) taste.likes = [...taste.likes, { artist: a, genre: g, decade: decadeOf(song.year) }].slice(-40)
  } else {
    taste.artist[a] = (taste.artist[a] ?? 1) < 1 ? 0 : 0.1
    taste.likes = taste.likes.filter(l => l.artist !== a)
  }
  if (g) taste.genre[g] = up ? Math.min(1, (taste.genre[g] ?? 1) / 0.85) : Math.max(0.2, (taste.genre[g] ?? 1) * 0.85)
  if (!up) taste.blocked.push(song.id)
  save("taste", taste)
  $("like").disabled = $("dislike").disabled = true
  $("msg").textContent = up ? "Noted. I'll mix in more that fits"
    : taste.artist[a] === 0 ? `No more ${song.act.name}` : `${song.act.name} will be rare now`
}
$("like").onclick = () => rate(true)
$("dislike").onclick = () => rate(false)
$("back").onclick = () => { token++; stop(); $("game").hidden = true; $("setup").hidden = false }
$("reset").onclick = () => { taste = { artist: {}, genre: {}, blocked: [], likes: [] }; recent = []; save("taste", taste); save("recent", []); $("status").textContent = "Likes and dislikes cleared." }
