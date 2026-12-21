# demo.kukuroo.cc

A live, public demo of [Kukuroo](https://github.com/saiday/kukuroo): a Cloudflare Worker
that is a self-hosted Web Push service, so Safari on iPhone, iPad and Mac, and Firefox on
macOS, Linux, Windows and Android, can receive real notifications with no server, no
vendor, and no native app.

On an iPhone or iPad, open <https://demo.kukuroo.cc/> in Safari, add the page to the Home
Screen, open it from there, and enroll. In Safari 18.5+ on a Mac or Firefox 162+, open it in
a normal tab and enroll. Then press **Send a test notification**. That is the whole demo.

Two things about this deployment specifically, before you enroll:

- **Enrollment is open.** Anyone with the URL can add their own device. There is no invite
  code on this deployment, deliberately, because a demo nobody can enroll on demonstrates
  nothing.
- **Every enrollment is deleted every day at 00:00 UTC.** A cron trigger empties the
  subscription store. When that happens your device stops receiving notifications *with no
  warning anywhere*: the phone is not told, the push service is not told, and the page
  cannot tell either, because by then it holds a browser subscription this deployment no
  longer has a row for. Open the page again and enroll to carry on. This is why the
  enrollment page says so up front and why it re-checks with the deployment on load.

## What is in here

One file, `src/worker.ts`, which is the standalone deployment that `npx kukuroo init`
scaffolds, plus the additions this particular demo needs. If you already have a Worker you
do not need any of it: import `mountKukuroo` there and put the routes on the origin you
already own.

| Route | Gate | What it does |
| --- | --- | --- |
| `GET /push/enroll` | open | the enrollment page devices enroll from |
| `GET /push/public-key` | open | the VAPID public key, for the enrollment page |
| `POST /push/subscribe` | open here | stores a subscription |
| `POST /push/send` | bearer | encrypts and fans out to every enrolled device |
| `POST /test-notification` | open | what the button calls, scoped to one device |
| `POST /enrollment-status` | open | does this deployment still hold this subscription? |
| `GET /stats` | bearer | how many devices have enrolled, and how many times |
| cron `0 0 * * *` | — | empties the subscription store |

The first four are the library's. The rest are this deployment's, and two of them are worth
explaining.

**`/test-notification` is scoped to the caller's own device.** The page posts the endpoint
of the browser it is running in, the Worker finds that one subscription, and the send runs
against a subscription store holding only it. It has to work that way here: enrollment is
open, so this deployment holds a row for every tester who has ever pressed the button, and
a test that fanned out meant one person trying the demo notified everybody. The library's
`send()` takes no target of any kind, so the narrowing happens on the store it reads rather
than by reimplementing the sender — that keeps the button on the real send path, which is
the point of a test button.

It is ungated because the endpoint is the credential: a push endpoint is a long unguessable
URL that only the device and this deployment ever held, so naming one is something only its
owner can do, and the payload is a constant either way. `/enrollment-status` is ungated for
the same reason.

**`/stats` counts two different numbers**, because the wipe makes them different questions.
`devices` is how many distinct devices have ever enrolled; `enrollments` is how many times
enrolling has happened. A tester whose phone re-enrolls after every nightly wipe is one
device and thirty enrollments. They live in a second KV namespace, because the wipe empties
the first one wholesale.

## Running it yourself

```sh
npm install
npx kukuroo init      # generates the VAPID keypair and the tokens, deploys
```

`kukuroo init` is the supported path and it will ask before it does anything that cannot be
undone. To work on this copy afterwards:

```sh
npx wrangler dev      # needs the secrets below; --test-scheduled exposes the cron
npx wrangler deploy
npx wrangler tail     # the scheduled wipe logs how many rows it deleted
```

The cron is the only trace the wipe leaves, so `tail` is where to read it.

## Credentials

Nothing secret is in this repository, and nothing secret should ever be added to it.

Three secrets live on the Worker (`wrangler secret list` names them; `put` sets them):
`KUKUROO_VAPID_PRIVATE`, `KUKUROO_SEND_TOKEN`, and `KUKUROO_INVITE_CODE` — the last one is
generated and stored even though this deployment leaves the enrollment gate open, so
closing it is one word in `src/worker.ts` and a deploy, with no device re-enrolling.

`kukuroo init` also writes `kukuroo.credentials.json` locally, which holds the VAPID private
key. It is in `.gitignore` and must stay there. **The VAPID keypair can never be rotated:**
a new key does not invalidate anything visibly, it just stops matching the key every
existing subscription was created with, and every send is accepted and then dropped for the
rest of time. Losing that file means re-enrolling every device by hand; publishing it means
anyone can notify them.

Note that `wrangler.jsonc` deliberately has no `KUKUROO_VAPID_PUBLIC`. The public half is
derived from the private key and served at `/push/public-key`, because two values that must
agree forever is a failure waiting to happen.
