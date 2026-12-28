// Pure helpers, shared by the game and the tests.
function norm(s) {
  return String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " and ").replace(/\$/g, "s").replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/^the /, "").replace(/ /g, "")
}
const cleanTitle = t => t.replace(/\s*[([].*?[)\]]/g, "").replace(/\s+-\s+.*$/, "")
  .replace(/\s+(feat|ft)\.? .*$/i, "").trim() || t
function distance(a, b) {
  let row = [...Array(b.length + 1).keys()]
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]; row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j]
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = keep
    }
  }
  return row[b.length]
}
// Allows about one typo per five letters; very short answers must be exact.
const close = (guess, answer) => !!guess && !!answer &&
  distance(guess, answer) <= (answer.length < 4 ? 0 : Math.max(1, Math.floor(answer.length / 5)))
const titleRight = (g, title) => [cleanTitle(title), title, title.replace(/[()[\]]/g, "")]
  .some(a => close(norm(g), norm(a)))
const artistRight = (g, artist) => [artist, ...artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)]
  .some(a => norm(a).length > 1 && close(norm(g), norm(a)))
const JUNK = /karaoke|tribute|instrumental|commentary|sped up|slowed|remix|\blive\b|acoustic|\bdemo\b|interlude|\bintro\b|\bskit\b|re-?record/i
// One entry per song, earliest year kept (remasters carry later dates), most popular first.
// strict: the band itself or a credited collaborator, so "Europe" doesn't pull in "D-Block Europe".
const byAct = (credit, name, strict) => strict
  ? [credit, ...credit.split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)].some(a => norm(a) === norm(name))
  : norm(credit).includes(norm(name))
const songKey = s => norm(s.artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?)\s*/i)[0]) + "|" + norm(cleanTitle(s.title))
function tidy(songs, artist, strict) {
  const seen = new Map()
  for (const s of songs) {
    if (!byAct(s.artist, artist, strict)) continue
    const key = norm(cleanTitle(s.title))
    const had = seen.get(key)
    if (had) { if (s.year && s.year < had.year) had.year = s.year }
    else if (!JUNK.test(s.title)) seen.set(key, { ...s })
  }
  return [...seen.values()]
}
const decadeOf = y => String(Math.floor((y % 100) / 10))
function weighted(items, weight, rand = Math.random) {
  let r = rand() * items.reduce((n, x) => n + weight(x), 0)
  return items.find(x => (r -= weight(x)) < 0) ?? items[items.length - 1]
}
// start = index of the first clip length; cost = share of points lost per extra listen; top = how deep into each artist's songs.
const MODES = {
  easy:   { name: "Easy",   start: 2, times: 1, cost: 0.10, top: 8 },
  medium: { name: "Medium", start: 1, times: 2, cost: 0.15, top: 20 },
  hard:   { name: "Hard",   start: 0, times: 3, cost: 0.20, top: 40 },
}
const pointsFor = (base, mode, extra) => Math.round(base * mode.times * Math.max(0.2, 1 - mode.cost * extra))
// With one artist chosen there is no artist to guess, so the song alone counts as a full answer.
function grade(song, band, extra, only) {
  if (song && (band || only)) return ["SS", "S", "A"][extra] ?? "B"
  if (song) return extra === 0 ? "A" : "B"
  return band ? "C" : "D"
}
// Likes describe a taste (genres and decades); they never boost the liked artist directly.
const FOR_YOU = 0.6
function dislikeWeight(a, taste) {
  const w = taste.artist[norm(a.name)] ?? 1
  return (w < 1 ? Math.min(w, 0.1) : 1) * Math.min(1, taste.genre[a.genre] ?? 1)
}
function matchScore(a, likes) {
  const share = test => likes.filter(test).length / likes.length
  const genre = likes.length ? share(l => l.genre === a.genre) : 0
  return genre ? 2 * genre + share(l => a.decades.includes(l.decade)) : 0
}
// Most rounds follow the taste; the rest (and any round with nothing to match) try something else.
function pickAct(acts, taste, recent, rand = Math.random) {
  const allowed = acts.filter(a => dislikeWeight(a, taste) > 0)
  if (!allowed.length) return null
  const gap = Math.min(8, Math.floor(allowed.length / 2)) // no artist again within this many songs
  const rested = gap ? recent.slice(-gap) : []
  const fresh = allowed.filter(a => !rested.includes(norm(a.name)))
  const pool = fresh.length ? fresh : allowed
  const matches = pool.filter(a => matchScore(a, taste.likes) > 0)
  if (matches.length && rand() < FOR_YOU)
    return weighted(matches, a => dislikeWeight(a, taste) * matchScore(a, taste.likes), rand)
  return weighted(pool, a => dislikeWeight(a, taste), rand)
}
if (typeof module !== "undefined") module.exports = { songKey, norm, cleanTitle, titleRight, artistRight, tidy, decadeOf, weighted, MODES, pointsFor, grade, pickAct, dislikeWeight, matchScore }
