# Saint Michael Live Translate

Phone calls translated both ways in real time, built on the Saint Michael Telnyx account.

```
Caller ──► Telnyx ──speech-to-text──► this server ──MiniMax translate──► Telnyx text-to-speech ──► Other person
       ◄──────────────────────── same thing in the other direction ◄───────────────────────────
```

The two phone legs are **not bridged**: each person hears only the translated voice, so nobody talks over the translation. While a translation is being spoken on a leg, speech from that leg is ignored, so the translation does not echo back.

## Two ways to start a call

1. **Web (click-to-call):** sign in, enter your number (or a `sip:` address, e.g. Zoiper on Telnyx), your language, the number to call and their language. We ring you, then them, introduce the call in their language, and translate.
2. **Dial-in:** ring the Telnyx number. Pick your language (keypad), type the number to call, pick their language. Only numbers in `ALLOWED_CALLERS` can use it, because outgoing calls cost money.

The dashboard shows each sentence and its translation live. You can also type a sentence and it is spoken to the other side, translated.

Languages: English, Portuguese (Portugal), Spanish, French, German, Italian, Hindi (`langs.js`).

## Setup

| Env | |
|---|---|
| `TELNYX_API_KEY` | Telnyx API key |
| `TELNYX_CONNECTION_ID` | ID of a Telnyx **Call Control application** whose webhook URL is `https://<this app>/telnyx/webhook` |
| `TELNYX_FROM_NUMBER` | Telnyx number used as caller ID (E.164, e.g. `+44…`). Assign it to the Call Control app for dial-in |
| `TELNYX_PUBLIC_KEY` | optional, verifies webhook signatures (Portal → Keys & Credentials → Public key) |
| `MINIMAX_API_KEY` | MiniMax key for translation |
| `MINIMAX_MODEL` | default `MiniMax-M3.1-Flash` |
| `ADMIN_PASSWORD` | password for the web dashboard |
| `ALLOWED_CALLERS` | comma-separated E.164 numbers allowed to use dial-in (`*` = anyone) |
| `MAX_CALL_MINUTES` | default 30 |
| `STT_ENGINE` | `Google` (default), `Telnyx`, `Deepgram`, … |
| `PUBLIC_URL` | e.g. `https://sm-translate.shipvolta.com` |
| `DATA_DIR` | call log (`calls.jsonl`), use a persistent disk |

Run: `node server.js`. Test without real calls: `npm test` (mock Telnyx and MiniMax).

## Cost per minute (rough)
Telnyx outbound call legs, Telnyx real-time transcription per leg, Telnyx TTS per character, MiniMax tokens per sentence. A translated call uses two legs.

## Next
- Plug in a speech-to-speech engine (OpenAI Realtime or DeepL Voice) through Telnyx media streaming for lower delay.
- Bill minutes through the Saint Michael calling-card balance (PIN-less caller ID).
