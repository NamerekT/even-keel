# A kept secret typed by its name (BTN-2210)

A session's browser ([browser.md](../browser.md)) signs in with a secret the person gave Even Keel ([sessions/secrets.md](../sessions/secrets.md)) without the model seeing it: the step `{do: "type", on: "#password", secret: "shop-password"}` of `tab_act` names it, and the answer says only `typed the secret shop-password on https://shop.example.com`.

A page could talk a session into typing a secret where it does not belong, so **a secret is bound to addresses**: it is typed only on an origin a person allowed it on.

## The step

`Tab.secret` (`src/browser/tab.ts`):

1. The element is held as it is now, with its document. It must be a text field or its label.
2. The origin is read from the document of the frame the field stands in, not from the tab's address. A frame without an origin of its own (sandboxed, `about:srcdoc`) is refused.
3. The hub is asked for the value on that origin (`Gate.secret`, `askSecret`). It is asked anew at every step.
4. The value is typed in one call inside the page (`TYPE_SECRET`), which looks at the origin once more. The held element belongs to the old document, so a page that went elsewhere meanwhile, or gave the focus to another field, gets nothing.

No key is pressed: a key goes to whatever has the focus by then. The page gets the events `input` and `change`.

| The hub says | The session gets |
| --- | --- |
| allowed here | the value is typed |
| not allowed here (409), the field on the page's own site | a card to the person, then the hub is asked again |
| not allowed here, the field in a frame of another site | a refusal: nobody is asked for a frame a page put in |
| no such secret (404), or one of another chat or task, or a package's key | a refusal that names `secret_request` of the `secrets` package |
| no answer in 10 s, an error, an answer without the origin asked about | a refusal: nothing was typed, try again |

`tab_grid` asks nobody: it types a secret only where it is allowed already.

## The yes

The card is of the kind `secret` ([consent.md](consent.md)): "The session wants to type the secret … on …", with the whole origin, since `http` and another port are another address. It has **Allow** and **Decline** only. Allow is for good (the answer `project`): the hub binds the origin first (`bindSecret`, `src/service/secret-requests.ts`), then lets the machine go on, and the tab asks for the value again. `once` is refused by the hub. Unattended, a task's session is refused at once, as with any card.

- **Where it is kept**: `asked_secrets.origins` (step 100), a JSON list. **Replace** in the settings keeps the list; a new value given on a session's request clears it, since the name may be another service's by then.
- **Taking it back**: project settings → Sessions, under the secret, each address with a ✕ (`secret/unbind {project, name, origin}`). The next step asks again; what is typed already stays in the page.

## The way of the value

`askSecret` (`src/browser/secret-answer.ts`) posts `{key, name, origin}` to `/api/secrets/use`, the route of `ek-secret`, with a launch key made for the tab's task or chat. On a machine elsewhere it goes through the machine's hooks receiver as a request with an answer: it is in no event or command that is kept until confirmed. The machine writes it nowhere; the browser's `Hidden` holds it in memory to scrub it, until the browser closes.

`useSecret` answers with the origin it checked. An answer without it comes from a hub that knows no origins, and the value is not used; `API_VERSION` 34 keeps such a pair apart as well.

## Where it is hidden

- **In every text of an answer** (the list, titles, addresses, console errors, reasons), and in a card's button and address: `Hidden.keep`, the same scrubbing as for passwords. The field is marked, so its value is covered whatever its type. The value is found encoded too, by the code `ek-secret` masks with ([what is masked](../sessions/secrets.md#what-is-masked)).
- **In a picture**: text can be scrubbed, pixels cannot. `tab_shot` and `tab_motion` look at the page's text and open fields before and after, and refuse the picture when they show the secret (`Tab.unseen`). The field it was typed into is drawn as dots.
- **In the logs**: the hub's line names the secret, the session and the origin. The event log has the card and the decision with the same.

## What it does not stop

- The allowed page itself gets the value and may do with it what it likes.
- After the browser closes nothing remembers the value: a page that shows it later shows it in plain text.
- A value the page changed or split (upper case, a space in the middle, one letter an element, an encoding outside [the masked ones](../sessions/secrets.md#what-is-masked)) is not recognized.
- A value drawn on a canvas, or shown only between the two looks of a `tab_motion`, is in the picture.
- A site that listens to real key presses does not take the value; the session is told when the field did not keep it.

**One-time codes** are not kept for this: the person types one into the tab themselves ([live.md](live.md)), or gives it on a `secret_request`, and it lives as any secret does.

## Tests

`secret-step.test.ts` on the real Chromium with two sites: another origin, a foreign frame, a page that leaves between the check and the typing, the value printed by the page, a hub that is away; it looks for the value in every answer, card and log line. `secret-answer.test.ts` covers the hub's answers, `run-key.test.ts` the hub's side of the route, `database-asked-secrets.test.ts` the bindings, `src/service/consents.test.ts` the order of the yes. Fake data: `?consent=secret`, `?asked=chat` for the list.
