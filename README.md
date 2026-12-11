# Vocab Trainer

A mobile-first vocabulary trainer. Swipe through cards drawn from a 46,000
word corpus graded by reading level, from 1st grade to doctoral. Spaced
repetition decides what comes back and when; three lists — known, not known,
skipped — are what you actually see.

Go + Fiber v3 on the server, plain browser JS on the front end, bolt for
storage, one self-contained binary when you ship it.

## Quick start

```bash
scripts/run.sh
```

The first run writes `config/config.yaml` and `config/secret.key` and prints a
one-time login link. Open it and press Sign in — that is the entire account
system; there is no signup form and no passwords. Admins mint further
links from the Account screen or with `manage reissue-login`.

There are two kinds of link. A **login link** names one person and works once
— the original flow. An **invite link** is not tied to anyone and works a set
number of times: mint one for, say, 3 people, post it in the group chat, and
each of the first three to open it picks a name and gets an account. It stops
working after that, and an admin can withdraw it earlier from the Account
screen or with `manage revoke-invite`.

Opening an invite link costs nothing — a place is taken only when someone
submits the join form. That is deliberate: chat apps and mail scanners fetch
links to build previews, and a link that was spent by being *looked at* would
be empty before anyone tapped it.

Opening a login link is just as harmless: it shows a Sign in button, and only
pressing it spends the link.

Everything is configured in `config/config.yaml` (every key and its default is
in `config/config.example.yaml`); nothing reads environment variables.
`server.secure_cookies: false` is needed on plain `http://localhost`: a
`Secure` cookie is silently dropped over http, so login appears to work and
then does nothing.

## How it works

### The word list

46,050 words, each with WordNet definitions and examples, placed in one of 15
reading levels. The corpus is generated offline and compiled into the binary,
so there is nothing to install and no runtime dependency on any of the
sources.

Levels 1–12 are US school grades, anchored on age-of-acquisition ratings —
when people report having learned a word. Levels 13–15 are undergraduate,
graduate and doctoral, and are *ranked* rather than measured: no dataset says
what makes a word doctoral, so the hardest words are ordered and cut into
three bands instead of pretending to an absolute scale.

Three signals decide a word's level: age of acquisition, frequency across a
spoken corpus and a written one, and WordNet's semantic category. That last
one matters more than it sounds — without it the hardest levels fill up with
rare *concrete nouns* ("hogfish", "overshoe") rather than the abstract
vocabulary that actually marks advanced reading. Rarity is not difficulty.

See [ATTRIBUTION.md](ATTRIBUTION.md) for sources and licences, and the
comments on `estimateTier` in [cmd/builddata/main.go](cmd/builddata/main.go)
for the model itself.

To regenerate:

```bash
./scripts/fetch-corpus-sources.sh
go run ./cmd/builddata
```

### The cards

Each card shows one side and hides the other. Which side is a setting:

- **Show the word, hide the meaning** (default) — tests recall of meaning,
  which is what reading needs.
- **Show the meaning, hide the word** — harder, and the direction that helps
  with recall of the word itself.

Every card carries a small speaker in its top corner. Pressing it reads the
word aloud through the device's own speech engine — the same one behind
VoiceOver and TalkBack. Nothing is downloaded and nothing is sent anywhere;
the word never leaves the device. Settings lists the English voices the device
has and remembers which one you picked; a voice the *next* device has never
heard of falls back to whatever that one would have used. The button is not
drawn at all on a browser with no speech engine, and in "show the meaning,
hide the word" mode it appears only once the word does, so it can never read
out an answer you have not seen.

Tap reveals the hidden side. Then:

| Gesture | Key | Meaning |
|---|---|---|
| Swipe right | `→` | I already know it |
| Swipe left | `←` | I don't know it |
| Swipe up | `↑` | Skip — set it aside, no judgement |

Those are the defaults. Each of the three can be moved onto any of the four
directions in Settings — which way a thumb travels easily depends on the hand,
the phone, and the case it is in. The three are always different; whichever
direction is left over does nothing, and its arrow key stays the browser's.
The buttons show the direction each answer is on, and the arrow keys follow
the same mapping, so all three ways of answering agree.

Answering a card you have not turned over yet **reveals the hidden side before
the card leaves**, so a wrong guess is corrected on the spot. How long that
answer stays up is a setting: three seconds by default, anything from not at
all up to fifteen seconds, or until you answer again. A skip reveals nothing:
the point of a skip is not to engage with the word at all.

"I know it" can be excused from that reveal too, with a switch in Settings.
There is no wrong guess to correct when you already knew the word, so someone
clearing familiar ones is only being held up; with it on, "I know it" goes
straight to the next card. Off by default, and the other two answers are
unaffected.

### Four grades, if you want them

Settings can swap the two answers for Anki's four — **Again, Hard, Good,
Easy** — each button printed with how long it would put the word away for, so
a grade is never given blind. A new word offers 10m / 1d / 4d / 8d; a word
seen twice offers rather more.

The swipes take the two extremes, and this is the one mode that fixes them
rather than reading them from your swipe settings: **left is Again** and
**right is Easy**, always. The grades are a scale drawn left to right, soonest
to latest, and a row whose arrows point against its own order is worse than a
row with no arrows at all — so the gestures follow the row. Skip keeps
whichever vertical direction you gave it. Your own mapping is untouched and
comes straight back when you switch to two answers.

Hard and Good sit between the extremes, on the buttons and on keys 1 to 4 —
there is nowhere sensible to put them otherwise, and they are the two answers
worth a deliberate press rather than a flick. Skip has no button in this mode:
it is not a grade, a fifth button would take a fifth of a phone's width from
four that need it, and the swipe still works with its usual hint on the card.

Off by default. One bit is what a thumb gives without stopping to think, and
a vocabulary run cannot afford much stopping; four is there for people who
would rather grade properly, and turning it off again changes nothing about
how cards are scheduled.

### What a run is built from

By default a run is the reviews that have fallen due, topped up with words you
have never seen, up to the daily limit.

Settings can narrow that to **only the words you don't know**. That deck
ignores the scheduler entirely — every word you have marked as not known, most
overdue first, and nothing new — because someone who turns it on is asking to
work through their own failures now rather than wait for a card to come round.
It is the one deck with a bottom: clear it and there is nothing left to show.

Or to **only words you have never seen**, which turns spaced repetition off
altogether: no reviews, no daily limit, and no end — run out and the next
handful arrives straight away, so there are no sessions to finish. The
progress bar and the cards-left count go with it, since neither is measuring
anything any more. Swipes are still filed in your lists, which is what keeps a
word from being drawn twice; they just never bring it round again. Spaced
repetition is a bargain, and not everyone wants it: someone reading for
breadth is served worse by yesterday's words than by the next ones.

### Scheduling

SM-2, adapted to the one bit of feedback a swipe gives. A card answered
"known" comes back in 4 days, then 10, then multiplied by an ease factor that
drifts up with success and down with lapses. A card answered "not known"
comes back in 10 minutes — inside the same session, which is most of why
relearning works — and climbs the early intervals again from the start.

The four grades are the same scheduler with two more rows in the table: Again
and Good *are* "not known" and "known", under the names Anki gives them, while
Hard takes a small fixed step and costs ease, and Easy multiplies by the ease
and a bonus on top. The delays printed on the buttons come from running that
scheduler on a copy of the card rather than from a second implementation of
it, so a button cannot promise one thing and the scheduler do another.

Reviews that are due are never withheld; only *new* words are capped, by the
daily limit in Settings. Capping reviews is how a backlog becomes permanent.

Run out and the screen offers **ten more new words**, over and above the daily
limit, so a session can carry on as long as you want it to. That is not a hole
in the pacing: the limit is there to stop someone being handed more new words
than they meant to take on, and pressing a button that asks for ten is meaning
to take them on. Press it until the reading level itself runs dry, at which
point the screen says so rather than offering again.

### The lists

Every swipe files the word somewhere, and every list can move it elsewhere:

- **Not known** — answered "I don't know it". Review them any time; promote to
  known, skip, or forget entirely. This is also the list the practice-only
  deck above is built from.
- **Known** — answered "I already know it".
- **Skipped** — set aside, out of rotation. Unskipping returns a word to
  whichever list it came from, or to the new pool if it was skipped on sight.

That is also the recovery path for a mis-swipe, which on a gesture-driven
screen is not a rare event.

The reading-level pill on each card can be turned off in Settings — it is the
same on nearly every card in a run, being what the run was drawn from, so it
is the first thing to go for anyone who finds the top of the card busy. On by
default.

All three come out as a spreadsheet from Settings — one `.xlsx` file, one
sheet per list, with the definition, the level, and how the word has gone so
far. It is written by `server/xlsx`, which is about two hundred lines of the
standard library rather than a dependency: an .xlsx is a zip of XML, and the
subset a word list needs is small enough that taking on a spreadsheet library
would cost more in every binary than it saves here.

Progress, settings and history are per user, stored server-side.

## Layout

```
main.go                  wiring, plus the manage/version subcommands
cmd/builddata/           generates the word corpus from the raw sources
server/corpus/           the embedded word list: loading, levels, sampling
server/models/           user, session, login token, invite, progress, settings, stats
server/routes/           one file per group of endpoints; routes.go is the map
server/xlsx/             a minimal .xlsx writer, standard library only
static/js/train.js       the card stack and the swipe interaction
static/js/swipe.js       gesture recognition, no app logic
static/js/speech.js      the device's own text-to-speech, behind one button
config/language.yaml     every user-facing string in the app
```

Adding a screen means a file in `static/`, a file in `static/js/` with its own
`init()`, and its strings in `config/language.yaml`. Adding an endpoint means a file
in `server/routes/` with an `// @route(...)` declaration, then
`scripts/api_docs.sh` to rewrite the route table and API docs. Nothing needs a build step —
the browser runs the files exactly as they sit on disk.

## Shipping

```bash
docker/run.sh           # hardened Alpine container; use this for a deployment
scripts/build.sh        # single-file binaries in dist/, no runtime deps
scripts/login.sh        # a fresh login link for the owner
```

Both print the first-run login link on first start — it is shown once and
cannot be recovered. The binary is also the admin CLI: `./vocab-trainer
manage list-users`, `manage reissue-login -user-id 1`,
`manage create-invite -uses 3 -label "group chat"`, `manage paths`.

State lives in one directory (`~/.config/vocab-trainer/`, or `server.app_dir`
in `config.yaml`): `control.db` (the owner and the list of instances), and one
`instances/<iid>/` directory per instance holding its own `app.db`, `storage/`
and `logs/`. Back it up together with `config/secret.key` — every database is
encrypted at rest and unreadable without it. The owner manages instances at
`/owner/instances`.
