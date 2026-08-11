/**
 * A standalone Kukuroo deployment: a notification sink and nothing else.
 *
 *   GET  /push/enroll      the enrollment page you add to your Home Screen
 *   GET  /push/public-key  the VAPID public key, for the enrollment page
 *   POST /push/subscribe   open: anyone with this URL can enroll a device
 *   POST /push/send        bearer-gated, encrypts and fans out
 *
 *   POST /test-notification  what the button on the enrolled screen calls
 *   POST /enrollment-status  does this deployment still hold this subscription?
 *   cron                     empties KUKUROO_SUBS; schedule is in wrangler.jsonc
 *
 * If you already have a Worker, you do not need this file. Import
 * `mountKukuroo` there instead and put the routes on the origin you already own.
 */

import { mountKukuroo, type KukurooEnv, type StoredSubscription } from "kukuroo";

interface Env extends KukurooEnv {
  /**
   * `triggers.crons` in wrangler.jsonc, in words, e.g. "every day at 00:00 UTC".
   * The enrollment page prints it. Set beside the cron expression it describes,
   * because nothing can derive it from one: `triggers` is deploy metadata rather
   * than a binding, so the only runtime sighting of the real schedule is
   * `controller.cron`, which exists only in the instant the wipe fires and not
   * at all when the page is being rendered.
   *
   * Optional, and the fallback below is vague on purpose. A var that failed to
   * reach the Worker should cost the reader precision, never the disclosure.
   */
  WIPE_SAYS?: string;
}

const WIPE_SAYS_FALLBACK = "on a schedule";

// `standalone: true` is what serves the bundled enrollment page. Without it
// /push/enroll is not routed at all, on the assumption that the host has its own.
//
// `requireInvite: false` means enrollment is open: anyone who reaches this URL
// can add their own device and will receive everything you send afterwards. The
// code still exists, generated and stored as KUKUROO_INVITE_CODE, so closing the
// gate is one word here and a deploy. Nothing re-enrolls.
const kukuroo = mountKukuroo({
  prefix: "/push",
  standalone: true,
  requireInvite: false,
});

const TEST_NOTIFICATION = {
  notification: {
    title: "hello from the other side",
    navigate: "https://demo.kukuroo.cc/",
  },
};

/**
 * The additions to the bundled enrollment page: the test-notification button,
 * and the disclosure that enrollments here are periodically deleted.
 *
 * The disclosure is not decoration. Deleting a subscription is the one thing
 * that stops a device receiving notifications with nothing anywhere reporting
 * it: the phone is not told, the push service is not told, and the page cannot
 * tell either, because by then it holds a browser subscription this deployment
 * simply no longer has a row for. Saying so up front is the whole mitigation.
 *
 * Appended to the page rather than patched into it: the markup above this is
 * the library's, and a string replacement against it would break silently on
 * the next version. This script only reads ids the page documents and adds
 * elements of its own, so the worst a redesign upstream can do is leave them
 * hidden.
 *
 * Which screen is showing is a thing the page already publishes, in the mark
 * the rail comes to rest on: install, blocked, invite, allow, enrolled. Read
 * that rather than the heading text, and an observer for it rather than a
 * one-time check, because the screen changes long after this script has run.
 *
 * This is also why `kukuroo` is pinned to an exact version in package.json
 * rather than carried on a caret. Nothing here patches the library and an
 * upgrade cannot clobber this file, but the ids below are the bundled page's
 * private business rather than its published API: #app, #rail, #mark, #heading,
 * #lede, #again, #status, and the "#g-<state>" glyph names. Rename any one of
 * them upstream and the script throws on the way in, taking the wipe disclosure
 * down with it while the page carries on looking correct, which is the one
 * failure here that nobody would notice. So the version moves when somebody
 * chooses to move it and re-reads this list, not when npm resolves a range.
 */
function pageAdditions(env: Env): string {
  const says = env.WIPE_SAYS?.trim() || WIPE_SAYS_FALLBACK;
  return `
<style>
  /* Outlined, not solid: on the enrolled screen it is the only button, and a
     filled one at full width reads as "you are not finished yet" to somebody
     who is. */
  #test-push { width: 100%; font: inherit; padding: .8rem .9rem; border-radius: .6rem;
               background: none; color: inherit; cursor: pointer;
               border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
               margin-bottom: 1rem }
  #test-push[disabled] { opacity: .4; cursor: default }

  /* Below everything, and quiet, but not hidden behind a disclosure triangle:
     it is the reason notifications will stop, and somebody reading it after
     they stop should find it in the same place it was before they started.

     The width is stated rather than inherited from main, because the fallback
     placement below puts this straight into body, where nothing would constrain
     a line of text. Inside main it is what main already is, so it costs the
     normal case nothing. */
  #wipe-note { margin: 2rem auto 0; max-width: 26rem; padding-top: 1.25rem;
               font-size: .875rem; opacity: .6;
               border-top: 1px solid color-mix(in srgb, currentColor 15%, transparent) }
</style>
<script type="module">
const WIPE_SAYS = ${JSON.stringify(says).replace(/</g, "\\u003c")};

// ---------------------------------------------------------------------------
// The disclosure, first and by itself.
//
// Everything after it reaches into ids that belong to the library rather than
// to us, and a renamed id there throws on the way in. Built and placed before
// any of that can happen, and against <body> if it has to be, because the order
// of these two blocks is the difference between an upgrade that costs a test
// button and an upgrade that quietly stops telling people their notifications
// are going to be deleted.
// ---------------------------------------------------------------------------
// The same disclosure, in two lengths, because it is read from two positions.
// Somebody who has not enrolled yet needs one fact: enrollment here does not
// last. The silence of the failure and the way back from it are about an
// enrollment they do not have, and spending their attention on either costs the
// fact itself. After enrolling, both are the point.
const WIPE_HEAD =
  "This is a demo deployment, and every enrollment on it is deleted " + WIPE_SAYS + ".";
const WIPE_BEFORE = WIPE_HEAD +
  " When that happens this device stops receiving notifications.";
// "With no warning anywhere" is the sentence carrying its weight. Without it,
// "stops receiving notifications" reads as an outage somebody would notice and
// wait out, and the instruction after it has no reason attached: coming back to
// check is only worth doing if nothing is going to come and tell you.
const WIPE_AFTER = WIPE_HEAD +
  " When that happens this device stops receiving notifications, with no warning " +
  "anywhere. Open this page again and enroll to carry on.";

const note = document.createElement("p");
note.id = "wipe-note";
note.textContent = WIPE_AFTER;

// Visible until something is in a position to say otherwise. Below, sync() takes
// it over and hides it on the two screens where there is no enrollment to lose;
// if that machinery cannot run, over-disclosing is the right way to be wrong.
(document.getElementById("app") || document.body).append(note);

/** Fetch an id the library owns, and say so plainly if the page has changed. */
function need(id) {
  const element = document.getElementById(id);
  if (element === null) {
    console.error(
      "kukuroo demo: no #" + id + " on the enrollment page. This deployment's " +
      "additions expect one; the bundled page has probably changed shape. See " +
      "pageAdditions() in src/worker.ts.",
    );
  }
  return element;
}

const rail = need("rail");
const mark = need("mark");
const heading = need("heading");
const lede = need("lede");
const again = need("again");
const status = need("status");

// All of it or none of it. Every piece below reads several of these and there is
// no useful half-working version: a test button on a page whose state cannot be
// read is a button that shows up on the wrong screen.
if (!rail || !mark || !heading || !lede || !again || !status) {
  console.error(
    "kukuroo demo: test button and enrollment check are disabled. The wipe " +
    "disclosure is still on the page.",
  );
} else {

const button = document.createElement("button");
button.id = "test-push";
button.type = "button";
button.hidden = true;
button.textContent = "Send a test notification";
again.before(button);

// One tap, and that is the whole contract: a test that can be repeated is a
// button somebody holds down. It comes back only if the send failed, because
// then nothing was tested and there is something to retry.
button.addEventListener("click", async () => {
  button.disabled = true;
  button.textContent = "Sending...";
  status.textContent = "";
  delete status.dataset.error;

  try {
    const response = await fetch("/test-notification", { method: "POST" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || ("HTTP " + response.status));

    button.textContent = "Test notification sent";
    // The fan-out count is the answer. Zero delivered is not a failure the
    // response can report as one, and it is the case worth seeing: it means
    // this deployment holds no subscription for anybody, this device included,
    // which is exactly what the wipe above leaves behind.
    status.textContent = body.delivered === 0
      ? "Sent to 0 devices. Nothing is enrolled on this deployment."
      : "Sent to " + body.delivered + (body.delivered === 1 ? " device." : " devices.");
  } catch (error) {
    button.disabled = false;
    button.textContent = "Send a test notification";
    status.textContent = "Failed: " + error.message;
    status.dataset.error = "";
  }
});

// The button belongs to the enrolled screen and to no other, so it goes away
// again if the reader taps "Enroll again" and steps back. The note belongs to
// every screen where enrolling is the thing about to happen or the thing that
// just did; on "install" and "blocked" there is no enrollment to lose yet.
const screen = () => (mark.getAttribute("href") || "").replace("#g-", "");

function sync() {
  const at = screen();
  button.hidden = at !== "enrolled";
  note.hidden = at !== "enrolled" && at !== "allow" && at !== "invite";
  note.textContent = at === "enrolled" ? WIPE_AFTER : WIPE_BEFORE;
}

const OBSERVED = { subtree: true, attributes: true, attributeFilter: ["href"] };
const observer = new MutationObserver(sync);
observer.observe(rail, OBSERVED);
sync();

/**
 * "This device is already enrolled" is a fact about this browser, not about
 * this deployment. The subscription lives with the installed app and survives
 * the scheduled wipe deleting its row, so a device that returns after one
 * arrives holding a subscription nothing will ever send to, and the page says
 * "already enrolled" in good faith. Ask the deployment, and correct it.
 */
async function verifyEnrollment() {
  let endpoint = null;
  try {
    const subscription = await window.pushManager.getSubscription();
    endpoint = subscription && subscription.endpoint;
  } catch {
    return;
  }
  if (!endpoint) return;

  let enrolled = null;
  try {
    const response = await fetch("/enrollment-status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
    if (response.ok) enrolled = (await response.json()).enrolled;
  } catch {
    return;
  }

  // Only false is actionable. null is the deployment saying it could not tell,
  // and a failed request is not evidence of anything; telling somebody they
  // have been unenrolled on the strength of either is the same failure as the
  // sentence this exists to correct, pointing the other way.
  if (enrolled !== false) return;

  // Disconnected across the write, which also empties the observer's queue, so
  // correcting the screen cannot be mistaken for the page having changed it.
  observer.disconnect();
  mark.setAttribute("href", "#g-allow");
  rail.removeAttribute("data-lit");
  rail.setAttribute("data-live", "");
  heading.textContent = "This device is no longer enrolled";
  lede.textContent =
    "It was, and this browser still holds the subscription, but this deployment " +
    "has deleted its record of it. That is the wipe described below, and nothing " +
    "will arrive here until you enroll again.";
  again.textContent = "Enroll this device again";
  again.hidden = false;
  observer.observe(rail, OBSERVED);
  sync();
}

// Only the screen the page loaded in. A device that reaches "enrolled" by
// submitting the form a moment ago is one whose row was just written, and KV
// is eventually consistent: re-reading it there risks answering "no" about a
// subscription that is fine, which is a worse lie than the one being fixed.
if (screen() === "enrolled") verifyEnrollment();

}
<\/script>
`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // The button's endpoint. It exists so that the page never holds
    // KUKUROO_SEND_TOKEN: /push/send is bearer-gated and refuses CORS precisely
    // because a browser carrying that token can send anything to every enrolled
    // device forever. Here the token stays in the Worker and the payload is a
    // constant, so the most a caller can do is trigger this one notification.
    if (url.pathname === "/test-notification") {
      if (request.method !== "POST") {
        return json({ error: "method not allowed" }, 405);
      }
      return sendTestNotification(request, env);
    }

    // What the enrollment page asks before it repeats "already enrolled".
    if (url.pathname === "/enrollment-status") {
      if (request.method !== "POST") {
        return json({ error: "method not allowed" }, 405);
      }
      return enrollmentStatus(request, env);
    }

    // `handle` returns null for anything outside its prefix, so a host Worker
    // keeps control of its own routing. Here there is nothing else to route.
    const response = await kukuroo.handle(request, env);
    if (response !== null) {
      return url.pathname === "/push/enroll" && request.method === "GET"
        ? withPageAdditions(response, env)
        : response;
    }

    // Send people to the page that does something, rather than a bare 404.
    if (url.pathname === "/") {
      return Response.redirect(new URL("/push/enroll", request.url).toString(), 302);
    }

    return new Response("Not found\n", { status: 404 });
  },

  /**
   * The scheduled wipe. Cloudflare invokes this on `triggers.crons`.
   *
   * Deliberately not wrapped in a try/catch: a wipe that half-finished and
   * reported success is worse than one that shows up as a failed cron
   * invocation in the dashboard, because the difference between "empty" and
   * "emptied as far as page three" is invisible from every other angle.
   */
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    if (env.KUKUROO_SUBS === undefined || env.KUKUROO_SUBS === null) {
      console.error("kukuroo: the KUKUROO_SUBS KV namespace is not bound; nothing to wipe.");
      return;
    }
    const deleted = await wipeSubscriptions(env.KUKUROO_SUBS);
    // Logged because it is the only trace the wipe leaves. Every device it just
    // unsubscribed carries on believing it is enrolled, so this line is the
    // whole audit trail: `wrangler tail` to read it.
    console.log(
      `kukuroo: scheduled wipe (${controller.cron}) deleted ${deleted} subscription(s).`,
    );
  },
} satisfies ExportedHandler<Env>;

/** How many deletes are in flight at once. KV has no bulk delete from a Worker. */
const DELETE_CONCURRENCY = 50;

/**
 * Empty the namespace and report how many rows went.
 *
 * Listed to exhaustion first, then deleted, rather than deleting each page as
 * it arrives. KV's list is eventually consistent and its cursor is a position
 * in the keyspace, so mutating that keyspace mid-pagination is asking two
 * loosely-coupled views of it to agree; the failure that buys is a handful of
 * rows quietly surviving a wipe that reported success.
 *
 * No prefix filter. Kukuroo writes `sub:` keys and nothing else writes here at
 * all, but this namespace is bound to this Worker for that one purpose, and
 * "delete everything in it" is both what was asked for and the thing that stays
 * true if the library ever stores a second kind of row.
 */
async function wipeSubscriptions(kv: KVNamespace): Promise<number> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list({ cursor });
    for (const entry of page.keys) keys.push(entry.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);

  for (let i = 0; i < keys.length; i += DELETE_CONCURRENCY) {
    await Promise.all(keys.slice(i, i + DELETE_CONCURRENCY).map((key) => kv.delete(key)));
  }

  return keys.length;
}

/**
 * How many rows a single status check will read before giving up and saying so.
 *
 * A bound rather than a hope: KV reads count against the Worker's subrequest
 * limit, and blowing it throws, which reaches the page as a failed request. The
 * page treats that as "could not tell" and leaves the reader's screen alone, so
 * the cost of a namespace larger than this is a check that stops answering, not
 * one that starts answering wrongly.
 */
const SCAN_LIMIT = 2000;

/**
 * Does this deployment still hold a row for this endpoint?
 *
 * `true`, `false`, or `null` for "could not tell", which the page needs kept
 * distinct from `false`: one of them is grounds for telling somebody they have
 * been silently unenrolled and the other is not.
 *
 * Scanned and compared on `endpoint` rather than looked up by key. Kukuroo
 * derives its keys by hashing the endpoint, but neither that function nor its
 * prefix is exported from the package root, so reproducing the derivation here
 * would mean copying a private detail: if it ever changed, this would not fail
 * loudly, it would report every device unenrolled and put a false alarm on the
 * enrollment page. `StoredSubscription` *is* exported, so the row's shape is a
 * contract and `.endpoint` can be trusted to keep meaning what it means.
 */
async function findEnrollment(kv: KVNamespace, endpoint: string): Promise<boolean | null> {
  let cursor: string | undefined;
  let scanned = 0;

  do {
    const page = await kv.list({ cursor });
    for (const entry of page.keys) {
      if (++scanned > SCAN_LIMIT) return null;
      const raw = await kv.get(entry.name);
      if (raw === null) continue; // deleted between list and get, so not this device
      try {
        if ((JSON.parse(raw) as StoredSubscription).endpoint === endpoint) return true;
      } catch {
        // An unreadable row is not the row being asked about. Skipping it is
        // the same call kukuroo's own reader makes, for the same reason.
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);

  return false;
}

/**
 * Answer for one endpoint.
 *
 * Ungated, like /test-notification. What it discloses is whether a given push
 * endpoint is enrolled here, and a push endpoint is a long unguessable URL that
 * only the device and this deployment ever held: anybody in a position to ask
 * the question already had to have been given the answer's subject.
 */
async function enrollmentStatus(request: Request, env: Env): Promise<Response> {
  let body: Record<string, unknown> | null;
  try {
    body = (await request.json()) as Record<string, unknown> | null;
  } catch {
    return json({ error: "body must be JSON" }, 400);
  }

  const endpoint = body === null ? undefined : body.endpoint;
  if (typeof endpoint !== "string" || !endpoint.startsWith("https://")) {
    return json({ error: "endpoint must be an https URL" }, 400);
  }

  // Unbound KV is a broken deployment, not an unenrolled device. Saying "could
  // not tell" leaves the page quiet; saying `false` would announce a wipe that
  // never happened to every device at once.
  if (env.KUKUROO_SUBS === undefined || env.KUKUROO_SUBS === null) {
    console.error("kukuroo: the KUKUROO_SUBS KV namespace is not bound.");
    return json({ enrolled: null });
  }

  return json({ enrolled: await findEnrollment(env.KUKUROO_SUBS, endpoint) });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * Run the curl the button stands in for, without leaving the Worker.
 *
 * Dispatched back through `kukuroo.handle` rather than reimplemented on top of
 * `send()`, so the button tests the same path a real caller takes: the bearer
 * check, the navigate-origin check, the fan-out, and every error message they
 * produce. A test that exercises a different code path than the thing it is
 * testing is worth less than no test.
 */
async function sendTestNotification(request: Request, env: Env): Promise<Response> {
  const internal = new Request(new URL("/push/send", request.url), {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.KUKUROO_SEND_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(TEST_NOTIFICATION),
  });

  const response = await kukuroo.handle(internal, env);
  // Only reachable if the prefix above and the path here disagree, which is a
  // deploy-time mistake rather than a caller's, so say so instead of 404ing.
  if (response === null) {
    return json({ error: "the /push routes are not mounted on this Worker" }, 500);
  }
  return response;
}

/** Append the button and the wipe disclosure to the enrollment page on its way out. */
async function withPageAdditions(response: Response, env: Env): Promise<Response> {
  return new Response((await response.text()) + pageAdditions(env), response);
}
