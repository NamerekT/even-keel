# Dictation

The microphone beside the send button of a [chat](chat.md) types what you say into the reply box, where the cursor is. It works in one of three ways, the first one that is set up:

- Live — the words appear as you say them, in any language: [through Google](#live-through-google), which needs only a key, or [through your own server](#live-through-your-own-server), which is any provider or server with OpenAI's live protocol.
- [A recording, after you stop](#a-recording-after-you-stop) — any language the model knows, but the text comes after you stop; needs a server of yours or of any provider.
- [The browser's recognition](#the-browsers-recognition) — nothing to set up, one language, not in every browser.

The first two are the two cards of **Settings** → **Dictation**, each with its own **Off**. With both on the live one is **main** and the recording is the **fallback** for when it refuses. **Check and save** says a short phrase to the service and saves only when the words come back; otherwise the reason stands under the field it is about, nothing is saved, and what you typed stays. When the service is silent, out of quota or answers with an error of its own, **Save anyway** saves without the check. It all works from the next press of the microphone; there is nothing to restart.

A card you turn off keeps its key, so you can turn it on again without typing; **Remove the key** beside it deletes the key (**Remove the keys** when both Google's and your own server's are kept).

A browser gives no microphone to a page over plain HTTP: open Even Keel over HTTPS or on `localhost`.

**Where the words go.** To the place the cursor was at when you pressed the microphone: the end of the draft, or the middle of a sentence. Selected text is replaced, as when you type. In the middle of a sentence the words come as they were heard, with their capital letter and full stop; correct those by hand. Afterwards the cursor stands right behind them, unless you moved it.

## Words and corrections

The third card of **Settings** → **Dictation** works on live dictation and recordings alike, from the next press of the microphone. The browser's own recognition is not reached by it.

- **Remove “um” and “uh”** — on by default. Only the sounds of a pause go (um, uh, äh, э-э, эм, мм), with the comma that led to them; “well”, “like” and “you know” stay.
- **Your words** — names and terms to expect, besides the common words of development and your project's name. It is a hint: the model gets them more often, but may still miss.
- **Corrections** — what dictation writes and what it should be, such as `OpenCart` → `OpenCode`. Even Keel replaces whole words and phrases itself, whatever their case. A correction does not work across the border of two phrases.

**In an answer to a selected phrase.** Its window has the same microphone at the lower left. One microphone listens at a time: opening the window stops the one of the reply box, and what you said stays there. Esc or a click outside closes the window, turns the microphone off and keeps what was said in the answer.

**By the keyboard.** Ctrl+M, on a Mac Control+M, turns the microphone on and off; change it in the gear menu, **Hotkeys**. **Send** or Enter pressed while you dictate stops the dictation, waits for the last words and only then sends, or adds the answer. If some words may have been lost, nothing is sent: the text stays, and the button's tip says why.

## Live, through Google

Make a key of the Gemini API in [Google AI Studio](https://aistudio.google.com/apikey) , then in **Settings** → **Dictation** → **Live: words at once** pick **Google**, enter the key and press **Check and save**. Even Keel picks the model itself.

- **Press and speak.** The button shows the time, and the words appear in the reply box within about a second and are corrected as the phrase goes on. The language is heard, not chosen: change it in the middle of a recording if you like. Press again to stop; the last words are written before the button is free.
- **Edit while you speak.** What you change in the field stays as you wrote it, and the next words go on in their own place, even with the cursor elsewhere.
- **Up to about ten minutes at a time.** Then it stops by itself with the text in the field; press the microphone to go on.
- **When Google refuses** — the quota is used up, the key is wrong, no answer — Even Keel first tries Google's older model, then **After you stop** with what you said since the last written phrase, if that card is on. The button's tip says what happened; on a phone or a tablet it is a yellow line over the reply box, with a button to the setting when the key is wrong. For a minute after a used up quota, and for five after another failure, the microphone works in the next way of the list above.
- **Where the sound goes:** through Even Keel to Google; the key stays in Even Keel. On the free tier Google may use the sound to improve its products, on a paid one it does not ([Google's terms](https://ai.google.dev/gemini-api/terms)). Even Keel keeps neither the sound nor the text, and sends Google a list of words to expect with it: common terms of development, your project's name and [your own words](#words-and-corrections).
- **Its tokens** are counted on `/stats` under the account `google`, without a price.

## Live, through your own server

In **Settings** → **Dictation** → **Live: words at once** pick **Own server**. It takes any server that speaks OpenAI's live protocol, `/v1/realtime`: OpenAI itself, a LiteLLM proxy, vLLM in your own network, or another one compatible with them. Enter:

- **Address** — the ordinary one, usually ending with `/v1`, such as `https://api.openai.com/v1`. Even Keel turns it into the live one and finds out which kind of server it is.
- **Key** — if the server asks for one.
- **Model** — one that transcribes live, such as OpenAI's `gpt-live-transcribe`. The list comes from the server and names all its models; not every one can do this.

Speaking, editing meanwhile and the ten minutes at a time are the same as [with Google](#live-through-google). What differs:

- **A phrase is ready at a pause** of about 0.7 seconds. Some models write words down only then, not while you speak.
- **A model of the other kind.** When the check finds that the model hears only finished recordings, press **Move to “After you stop”** under it: the address, the key and the model go to the other card, where you press **Check and save**. A live model entered there has **Move to “Live”** in the same way. Gemini behind LiteLLM is such a case: it works only as a recording; for live words take **Google**.
- **When the server refuses** or the connection breaks, **After you stop** goes on with what is not written yet, if that card is on. For a minute after a used up quota, and for five after another failure, the microphone works in the next way of the list at the top.
- **Where the sound goes:** through Even Keel to the address you entered, and from there to the model's provider if the server passes it on. With it goes a list of words to expect — common terms of development, your project's name and your own words — and your browser's languages; a server that knows neither works without them.
- **Its tokens** are counted on `/stats` under the account `own-server`. A server that counts none leaves nothing there.

## A recording, after you stop

The card **After you stop** in **Settings** → **Dictation**. The microphone records, and the text comes whole when you stop. It is used when the live card is off or refused. Pick who transcribes:

- **Classifier** — the server of the span classifier: its **Address** and **Key** are in **Settings** → **Stats**, and here you pick only the model. Left empty it is `google-gemini-3.5-flash-lite`, not the classifier's own, so a day of dictation does not eat the classifier's free quota. With the classifier set up this is on by itself.
- **Own server** — anything OpenAI-compatible, from any provider or in your own network: its **Address**, usually ending with `/v1`, a **Key** if it asks for one, and a **Model**. The model may be a transcriber such as Whisper or a chat model that hears sound: Even Keel finds out which. The list of models comes from the server; when it gives none, type the name. A new address asks for its key: a saved key is used only for the address it was saved with, on either card or in **Stats**, and never sent to another server.

A chat model hears the language itself: speak Russian, German or English, or switch between them in one phrase. The page tells it which languages to expect — the page's own, your browser's languages and English — so put the languages you speak into the browser's language settings.

- Press to record — the button shows the time — and press again to stop; the text comes a second or two after the stop, and the button spins until then. A recording stops by itself at two minutes.
- The sound goes through Even Keel to the server you picked, and from there to the model's provider if the server passes it on; the key stays in Even Keel. With it go the common terms of development and your own words.
- Each recording is one request; its tokens are counted on `/stats` under the account `litellm` for the classifier's server and `own-server` for your own. A transcriber that counts no tokens leaves nothing there.
- A server in your network must take what browsers record, WebM and MP4: whisper.cpp's server needs `ffmpeg` and `--convert` for that.
- When the quota is used up, the microphone falls back to the browser's recognition for an hour (for a few minutes after another failure), and its tip, on a phone the line over the reply box, says why the last recording was not transcribed.

## The browser's recognition

It listens in your browser's first language (not the page's) and writes as you speak; to dictate in another language, put it first in the browser's language settings. Press it again to stop; on a phone it stops by itself at a pause. Your voice goes to the browser maker's service (Google for Chrome, Microsoft for Edge, Apple for Safari).

It shows in Chrome, Edge and Safari. Firefox has no such recognition, and on an iPhone or iPad it does not work reliably, so there the button is not shown unless one of the other two ways is set up: use the keyboard's own microphone (Win+H on Windows, dictation on macOS, the microphone key on an iPhone or iPad).
