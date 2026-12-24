# Dictation

The microphone beside the send button of a [chat](chat.md) types what you say into the reply box, where the cursor is. It works in one of three ways, the first one that is set up:

- [Live, through Google](#live-through-google) — the words appear as you say them, in any language; needs a Google key.
- [A recording through LiteLLM](#a-recording-through-litellm) — any language too, but the text comes after you stop; needs your LiteLLM.
- [The browser's recognition](#the-browsers-recognition) — nothing to set up, one language, not in every browser.

A browser gives no microphone to a page over plain HTTP: open Even Keel over HTTPS or on `localhost`.

**Where the words go.** To the place the cursor was at when you pressed the microphone: the end of the draft, or the middle of a sentence. Selected text is replaced, as when you type. In the middle of a sentence the words come as they were heard, with their capital letter and full stop; correct those by hand. Afterwards the cursor stands right behind them, unless you moved it.

**In an answer to a selected phrase.** Its window has the same microphone at the lower left. One microphone listens at a time: opening the window stops the one of the reply box, and what you said stays there. Esc or a click outside closes the window, turns the microphone off and keeps what was said in the answer.

**By the keyboard.** Ctrl+M, on a Mac Control+M, turns the microphone on and off; change it in the gear menu, **Hotkeys**. **Send** or Enter pressed while you dictate stops the dictation, waits for the last words and only then sends, or adds the answer. If some words may have been lost, nothing is sent: the text stays, and the button's tip says why.

## Live, through Google

Make a key of the Gemini API in [Google AI Studio](https://aistudio.google.com/apikey) and put it into Settings → **Stats** → **Span classifier** → **Google key**. It works from the next press; there is nothing to restart. **Remove** under the field takes it out again.

- **Press and speak.** The button shows the time, and the words appear in the reply box within about a second and are corrected as the phrase goes on. The language is heard, not chosen: change it in the middle of a recording if you like. Press again to stop; the last words are written before the button is free.
- **Edit while you speak.** What you change in the field stays as you wrote it, and the next words go on in their own place, even with the cursor elsewhere.
- **Up to about ten minutes at a time.** Then it stops by itself with the text in the field; press the microphone to go on.
- **When Google refuses** — the quota is used up, the key is wrong, no answer — Even Keel first tries Google's older model, then your LiteLLM with what you said since the last written phrase, if it is set up. The button's tip says what happened; on a phone or a tablet it is a yellow line over the reply box, with a button to the setting when the key is wrong. For a minute after a used up quota, and for five after another failure, the microphone works in the next way of the list above.
- **Where the sound goes:** through Even Keel to Google; the key stays in Even Keel. On the free tier Google may use the sound to improve its products, on a paid one it does not ([Google's terms](https://ai.google.dev/gemini-api/terms)). Even Keel keeps neither the sound nor the text, and sends Google a list of words to expect with it: common terms of development and your project's name.
- **Its tokens** are counted on `/stats` under the account `google`, without a price.

## A recording through LiteLLM

It is on once Settings → **Stats** → **Span classifier** has its **Address** and **Key**, and no Google key is set or Google refused. The microphone records, and the model hears the language itself: speak Russian, German or English, or switch between them in one phrase. The page tells it which languages to expect — the page's own, your browser's languages and English — so put the languages you speak into the browser's language settings.

- Press to record — the button shows the time — and press again to stop; the text comes a second or two after the stop, and the button spins until then. A recording stops by itself at two minutes.
- The sound goes through Even Keel to your LiteLLM and from there to the model's provider (Google for Gemini); the key stays in Even Keel.
- The model is the **Dictation model** of the same section, by default `google-gemini-3.5-flash-lite`, not the classifier's, so a day of dictation does not eat the classifier's free quota. Each recording is one request; its tokens are counted on `/stats` under the account `litellm`.
- When the free quota is used up, the microphone falls back to the browser's recognition for an hour (for a few minutes after another failure), and its tip, on a phone the line over the reply box, says why the last recording was not transcribed.

## The browser's recognition

It listens in your browser's first language (not the page's) and writes as you speak; to dictate in another language, put it first in the browser's language settings. Press it again to stop; on a phone it stops by itself at a pause. Your voice goes to the browser maker's service (Google for Chrome, Microsoft for Edge, Apple for Safari).

It shows in Chrome, Edge and Safari. Firefox has no such recognition, and on an iPhone or iPad it does not work reliably, so there the button is not shown unless one of the other two ways is set up: use the keyboard's own microphone (Win+H on Windows, dictation on macOS, the microphone key on an iPhone or iPad).
