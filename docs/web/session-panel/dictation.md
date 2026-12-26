# The chat: dictation

The microphone of a chat's message field and of its reply window: `DictateButton` in `web/src/pages/DictateButton.tsx`, pressed by hand or by Ctrl+M (`dictate`, [`hotkeys.md`](../hotkeys.md#actions)). What a person does with it is in [the guide](../../guide/dictation.md). A press takes the first way that is there and not resting after a refusal: live through Google or a server of one's own, a recording through a model, the browser's recognition.

## The settings

BTN-2379. Settings → Dictation (`DictationSettings.tsx`, its pure parts in `dictationForm.ts`): a card a way, `live` (Google, a server of one's own (BTN-2380), or off) and `recording` (the classifier, a server of one's own, or off). The variables are `DICTATION` and `DICTATION_KEY` of `src/secrets/catalog.ts`; why they are in `.env` is in [`inventory.md`](../../settings/inventory.md).

- **No mode written** is an installation from before the section, and what is set decides (`liveModeOf`, `recordingModeOf` in `src/dictation/modes.ts`): a Google key — live through Google, the classifier's address and key — recordings through it. A save writes a mode only when it differs from the one in force.
- **`dictation/setup`** (`DictationSetup` in `src/dictation/setup.ts`, `hub.settings`) takes a card's form, sends a real phrase ("Hello world, this is a test.") and writes everything at once when words come back; a trouble writes nothing. `phrase.webm` is what a browser records: a model that takes WAV alone would pass with WAV and fail every recording. Live dictation gets `phrase.wav` at the speed of speech, and the first words back are the proof (`checkLine` in `live-check.ts`, for Google through `google-check.ts`). A recording's check wants two of the three words "hello", "world", "test", since a model that hears nothing answers "Hello!" too. The check writes no spend.
- **The way of a server** (`askSpeech` in `src/dictation/ask.ts`): `/audio/transcriptions`, then `/chat/completions` with the sound as `input_audio`, then as a `file` part, until one gives words. In this order, since a chat model refuses the first, while a model that hears nothing may answer the others. The found way is saved with the server; a server saved unchecked finds it at its first recording. The classifier's is always `file`, as LiteLLM passes it to Gemini.
- **The dialect of a live server** is found the same way: `checkOwn` tries the [three](#live-through-ones-own-server) in turn, 15 s each at the most, and the found one is saved as `liveWay`. A wrong key, a used up quota and silence end the search, since no dialect would change them.
- **A saved key goes only to its own address** (`keyFor`): with another address in the form a blank key is no key, in the check and in the list of models alike. The key is looked for at that address in both cards and the classifier's settings (`keyHolders`), so a model moved to the other card needs no typing.
- **The models** (`dictation/models`, the server's `/models`) are asked for when the Model field takes the focus, not at every keystroke, which would send half a key.
- **A model of the other kind** (BTN-2380). When the live check fails for a reason that may be the live way's alone (`OTHER_WAY`), the same server is asked with a recording, and a recording's `model` trouble is followed by the live check. If the other way hears the phrase, the trouble is `kind`, and its button moves the address, the key and the model to the other card as an unsaved edit (`moveOf`); the card they leave turns to "Off", also unsaved, when they were its saved ones. Nothing is written until that card's own "Check and save".
- **A trouble** is `key`, `silent`, `address`, `failed`, `quota`, `model` or `kind` (`CheckTrouble`), each under its own field (`troubleAt`). `FORCEABLE` ones say nothing of the settings themselves, so they offer "Save anyway" (`force`), only when something was changed.
- **The role** on a card, main or fallback, and the line under the cards count only a card that can work: a Google card without its key and the classifier without its address are as good as off (`roleOf`, `browserOnly`).
- **The kept key.** A card turned off keeps its key and address; "Remove the key" shows once "Off" is saved. The live card may keep two, Google's and the server's; they go in one `secrets/update`.

## Words, corrections and pause sounds

BTN-2565. The third card (`DictationWords.tsx`) is a part of the shared settings' draft, not a form of its own: the keys `dictation.words`, `.fixes` and `.fillers` are in the state database, not `.env`. The service reads them at each press and each recording (`text` of `LiveDictations` and `Dictation`).

- **The words to expect** (`vocabularyOf`, `src/dictation/words.ts`): the built-in `WORDS`, the page's (the project's name and key) and the person's own, 1,000 at most. They go into Google's `customVocabulary`, `keywords` of one's own server and the prompt of a recording (`promptOf`; without the project's name, which a recording is not told).
- **Cleaning** (`cleanDictated`, `src/dictation/clean.ts`) is the service's, the same for an open phrase and a ready one, since the page counts words to tell a person's edit from new ones. Pause sounds go first, then the corrections, so a phrase is found once the sound inside it is gone. A recording's text is cleaned in `transcribe.ts` and not again by the live session that asked for it.
- **Pause sounds** are a closed list (`FILLER`). The comma before one goes with it, unless the next word opens a clause (`CLAUSE`). For a speaker of German "um" is a word unless a comma or a stop sets it off; "мм" after a number is millimetres.
- **A phrase of pause sounds alone** is empty: nothing is put into the field.

## The button

- **Its look.** While it listens the button is `aria-pressed`, lit in `--accent` with a breathing icon; recording and live dictation widen it into a pill with the microphone in `--lamp-error` and the time (`chat__dictate--recording`); while the last words or the transcript are waited for a spinner stands in the icon's place (`chat__dictate--waiting`, disabled). An error leaves it amber with the reason and what to do in its tip.
- **No tip on a touch screen** (`off` while `useCoarsePointer`, BTN-1898): a press there only opened "Stop dictating", and on an iPhone with the keyboard open it stood under the chat's head, far from the button.
- **A refusal on a touch screen** is a band over the field instead (`DictationBanner`, BTN-2372), only a refusal, never "listening". The button hands it up through `onTrouble`. A notice with a way to mend it has its button there (`noticeFixOf`: a refused key and recordings that are off open Settings → Dictation). ✕ forgets the refusal and the button gets its own look back; a new press and another draft do the same. When Google refused but the recording goes on (`recorded`), the band says so too, and ✕ only hides it.
- **No button** where none of the three ways works: the page is not a secure context, or both cards of [the settings](#the-settings) are off or not filled in and the browser has no recognition of its own.

## Where the words go

BTN-2371, the same for all three ways: `useDictationField` (`web/src/pages/useDictationField.ts`) holds the field, `LiveText` (`liveText.ts`) its text while a dictation goes on, `dictated` (`dictation.ts`) is the one insertion.

- **At the caret of the press**, over what was selected. The selected text goes with the first word: nothing heard leaves it. A field that never had the focus is written at its end, since the browser gives 0 as the caret of a draft just restored; one the focus has left keeps its last caret.
- **The page inserts by itself.** Neither the field's text nor the caret goes to a model, and the words keep their case and full stop inside a sentence too: a guess would spoil names and German nouns.
- **Gaps.** A space before the words unless a space, a new line, an opening bracket or an opening quote stands there, or the words begin with punctuation themselves (`gemini-transcribe-live-1` may begin a phrase with the full stop of the last one); after them unless a space, a new line, punctuation or a closing quote does. A straight quote opens where a word could begin; a dot with a letter behind it (`.env`) is no punctuation.
- **An edit meanwhile** is found by comparing the texts, and the caret tells apart two of the same outcome. Before the words or after them it is kept and the phrase goes on being corrected in its place. Inside the open phrase, or right behind it, the words on view become the person's and only the ones said later are added, told apart by their count, behind what is left. The browser's recognition stops at any edit.
- **The caret** goes on with the words and stands behind them at the end. Put elsewhere it stays at its letters, and the words go on in their own place.
- **The scroll** is kept, given back after each write since Safari loses it, and moves only as far as the caret that goes with the words needs to be seen (`revealCaret`).

Another field takes the same hook: `text`, an `onText` that stays the same function for the same draft (another one is another draft: the live dictation is dropped), and its textarea.

## Sending waits for the last words

BTN-2370, the same for all three ways. **Send** while a dictation goes on stops it, and the message goes once its last words are in the field: the button holds the form's `submit`. Nothing is sent when words may be missing, which is after any refusal but silence, `dictation.limit` and `dictation.empty`; the text stays and the button says why. Another draft that came under the button meanwhile is not sent either.

## Two fields, one microphone

BTN-2370. The reply window ([`reply.md`](reply.md)) has the same button, given its field by props:

- `field` names the textarea, and `handle` gives the window `finish(then)`: it stops the dictation and runs `then` after the last words. The window's Enter, Ctrl+Enter, check mark and send go through it.
- **One microphone at a time.** A press turns off the one pressed before (`turnOff`). An open reply window stops the message field's dictation, whose last words still go to that field, and takes the key over (`yields`).
- **The window closed while it listens** keeps what is on view. Words of a recording come only later: `onLate` hands them to `late` of `useReplies`, which puts them at the end of that reply, open again or not. A reply dropped or sent meanwhile does not come back.
- The window's field is not drawn by React: `write` of `ReplyEditor` puts the words into it and lets it glide. A press on a button of the window leaves the focus and the caret in the field.

## Live, through Google

BTN-1532. On with Google picked and its key `EVEN_KEEL_DICTATION_KEY` set (`liveTarget`, the state's `dictationLive`), read on every press.

**The way of the sound.** The page → the service → Gemini Transcribe Live over a WebSocket, so the key never reaches the browser. Between the page and the service it is plain HTTP, not a WebSocket: the guard, the rights (`hub.use`) and a signed-out device already work there, and `ws` is only a dev dependency.

- `POST /api/dictation/live` (`src/server-dictation.ts`) answers with a stream of `LiveEvent` lines (`src/dictation/live-model.ts`): `start` with the dictation's id, `interim`, `final`, `recorded`, `stopped`, `end`. The end of the stream is the end of the dictation, on both sides.
- `POST /api/dictation/audio` takes the sound under that id, from the same device only; `gone` in its answer says that the dictation is over. One post at a time keeps the order; what is said meanwhile goes with the next, ten seconds of sound at the most. A post that fails is not repeated: the dictation ends with `request.noAnswer`, and the text stays.

**The microphone** (`web/src/live/microphone.ts`, `web/public/pcm-worklet.js`). An `AudioWorklet` cuts the sound into 100 ms pieces of 16 bit PCM, mono, 16 kHz. The button says "Turning the microphone on…" until the first sound really comes, so a first syllable is not lost; what is heard before Google is ready is held and goes after. A browser that refuses a microphone in an `AudioContext` of 16 kHz (Firefox) gets one of its own rate, and the worklet converts.

**The models** (`LiveDictations` in `src/dictation/live.ts`, Google's part in `google.ts`). `gemini-transcribe-live-1`, and `gemini-3.5-transcribe-live` once it refuses, by the same protocol. The service holds the sound that no ready phrase covers yet and plays it to the next model, so what was said is not lost.

- A refusal rests the model: a minute after a quota, five after anything else; a wrong key rests neither, since it is one for both. The rest belongs to the key, so a new key is tried at once.
- With both refused and recordings on the page gets `recorded`: the dictation goes on as a recording of what is not written yet, two minutes at the most, and its words come after the stop. The button's tip then adds why, on a touch screen the band. Without recordings the dictation ends with the notice, and the page works another way for as long as the model rests (`liveOffUntil`).
- The setup names `customVocabulary`: [the words to expect](#words-corrections-and-pause-sounds), among them common terms of development and the project's name and key from the page. Without it "worktree" came out as "work tree". The languages are left empty: they are heard. The mode is not sent: `VERBATIM` is the default, and `SMART` rewrites the text and obeys commands said in it.
- `gemini-4-live`, `gemini-3.8-live` and `gemini-3.1-flash-live-preview` do not fit: their text comes only after a pause, and they answer what is said.

**The text in the field** (`useLiveDictation.ts`). `interim` brings the open phrase whole each time and replaces it, `final` settles it and opens the next; a person's edit is never overwritten ([above](#where-the-words-go)).

**The end.** A second press sends `audioStreamEnd` and waits for the ready phrase, 3 s with a phrase open and 1 s without; when it does not come the interim text stays. The service stops by itself, telling the page `stopped`, at 9.5 minutes (Google ends a session at ten), after 30 s without any sound from the page, and at the two minutes of a recording. Another draft under the button, the message sent some other way or the field gone drops the dictation without the last words.

**The log** has one line a dictation, never its text: the length of the sound, the model (or `as a recording`), the time to ready and to the last words, the tokens and the count of characters. A refusal is a line with the service's code and reason. The spend is in [`docs/tally/time.md`](../../tally/time.md#other-litellm-spend).

## Live, through one's own server

BTN-2380. The page, the two routes, the held sound, the recording that takes over and the log are those of Google; only the line differs. A `Line` (`live-line.ts`) takes chunks of sound and gives `ready`, `interim`, `final` and `end`; `Voices` say which line is next once one refused. The only protocol is OpenAI's realtime one, others are left to the community. It has three dialects (`own-line.ts`), written from the documentation and the sources of LiteLLM and vLLM 0.35.0, and [not checked on a real server](../../unverified/page.md#live-dictation-through-ones-own-server-btn-2380):

| | `litellm` | `openai` | `vllm` |
| --- | --- | --- | --- |
| Address, `ws` or `wss` | `/realtime?model=…&intent=transcription` | `/realtime?intent=transcription` | `/realtime` |
| Model | in the address and in `session.update` | `session.update`, `audio.input.transcription.model` | `session.update`, `model` at the top |
| Sound, PCM16 | 24 kHz | 24 kHz | 16 kHz |
| End of a phrase | `commit` | `commit` | `commit` with `final: true`; a plain one begins it |
| Words | `conversation.item.input_audio_transcription.delta`, `completed`, `failed`, by `item_id` | the same | `transcription.delta`, `transcription.done` |

- **The order** while the dialect is not known is that of the table. LiteLLM goes first: without a model in the address it would take one of its own and pass the check with it. A server of the other family is told by `session.created`: OpenAI's has a `session` object, vLLM's has none.
- **A refused handshake** shows no status, and many servers answer a wrong key and a missing route alike, so `/models` of the same server is asked and its answer gives the trouble (`unopened`): no answer — `silent`, 401 or 403 — `key`, 429 — `quota`, 5xx — `failed`, a list — `model`, anything else — `address`.
- **The hints** (`keywords`: `WORDS` and the project's names; `languages`: the browser's and English, five at the most) go in a second `session.update` with an id of its own, so that a server that does not know them refuses only them. vLLM has none.
- **The rate.** The page sends 16 kHz; `Upsampler` (`sound.ts`) makes three samples of two, carrying what is cut between chunks.
- **The ends of phrases** are ours: `gpt-live-transcribe` finds none and `turn_detection` is `null`. `PauseFinder` ends a phrase after 0.7 s quieter than three times the room's own noise, or after 45 s without a pause, since the sound kept for a recording is a minute. A `delta` counts as speech too: the model may hear what the loudness does not show.
- **Phrases may be ready out of order**: they are written in the order of their `item_id`s, and each `final` says how much of the sound it covers.
- **vLLM hears one phrase at a time**, ignores a `commit` while it writes and empties its queue after `transcription.done`. So the sound that comes meanwhile waits here and goes 50 ms after that event.
- **The last words** are waited for 8 s, longer than Google's: here the end of a phrase is a transcription of its own. Sound that gave no words by then goes to the recording.
- **The rests** are Google's: a minute after a quota, five after another failure, none after a wrong key; they belong to the address, the key and the model together. A server saved unchecked has its dialect looked for as the dictation goes; the found one is kept in memory only.

## A recording, after the stop

BTN-1391, BTN-2379; the state's `dictation`. `recordingTarget` reads live where a recording goes: the classifier's LiteLLM with dictation's own model, or the user's server with its key, model and way.

- **A press records** (`useRecording` in `web/src/pages/useRecording.ts`, the pure parts in `recording.ts`): `MediaRecorder` in `audio/webm;codecs=opus` or `audio/mp4` (Safari). A second press, two minutes (`MAX_RECORDING_MS`), sending or closing the chat stops it (a press before the browser gave the microphone calls it off), and the sound goes in base64 to `POST /api/dictation/transcribe` (`Dictation` in `src/dictation/transcribe.ts`, `docs/tally.md`); the text goes to the caret of the press, wherever it has moved by then. Firefox and iOS get the button in this mode, since they record.
- **The model's hint and the log** (BTN-1905): the body carries `languages` — the interface's language and `navigator.languages` — and `ms`, the recording's length by the page's clock (`recordingDetailsOf`, either left out when malformed). `speakerLanguages` turns the tags into English names by their primary subtags, once each, at most five, English always last, and the prompt names them as the languages to expect, "another may occur too", so a German phrase of a Russian speaker stays German. The prompt also forbids writing a part as a close language (Ukrainian for Russian) and dropping a part in another language. No setting: the browser's language list is the speaker's own. Every recording logs one line, never its text: `dictation: audio/mp4, 81234 bytes, 12.3 s, <model>, answered in 2.4 s, 87 chars`; a failure logs the same head with its reason and the wait.
- **A refusal** is a notice code (`dictation.*`) in the button's tip or [the band](#the-button) and, for the quota, an hour of the browser's recognition, five minutes after another failure (`fallbackUntil`); a refused key has its own, `dictation.refusedKey`, with the way to the settings; an empty or too long recording keeps the model.

## The browser's recognition

BTN-1343, the pure parts in `web/src/pages/dictation.ts`: `SpeechRecognition` or `webkitSpeechRecognition`, no server part.

- **Its language** is the browser's first one, region and all (`navigator.languages[0]`, `recognitionLanguage`), the page's language only when the browser names none (BTN-1898): the page's language may be the hub's configured one, and an English interface turned Russian speech into random English.
- **A press** keeps the field's text and writes at its caret every result as it comes, interim ones included (`saidText`). A second press, the recognizer's own end, typing into the field, sending and closing the chat stop it.
- **Pointer kinds.** A fine pointer listens continuously, a touch screen stops at the first pause (Chrome on Android repeats phrases in a continuous session).
- **Not there** in Firefox and on iOS (`speechRecognitionOf`). An iPhone or an iPad — `iPhone`/`iPad`/`iPod` in the user agent, or `MacIntel` with touch points for an iPad asking for the desktop page — has `webkitSpeechRecognition`, but on an iPhone it gave nothing for English speech (BTN-1898), and every iOS browser is WebKit with the same recognizer; the keyboard's own microphone dictates in the keyboard's language there.

## dev:fake

`?dictation=on` turns recordings on, `slow`, `quota` and `failed` answer late or refuse; `live` turns live dictation on without a real sound, with `liveSlow`, `liveQuota`, `liveKey`, `liveRecorded` and `liveLimit`, and for a server of one's own `liveOwn` (it fails) and `liveOwnRecorded` (the recording goes on) (`web/src/live/fakeDictation.ts`). `npm run shot` gives Chromium a fake microphone; `--touch` shows the band of a refusal, which comes 2 s after the press. The settings have `?dictationSaved=`, `?dictationCheck=` and `?dictationModels=` ([setup-limits-accounts.md](../fake-states/setup-limits-accounts.md)).
