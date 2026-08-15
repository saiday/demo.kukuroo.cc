/**
 * A standalone Kukuroo deployment: a notification sink and nothing else.
 *
 *   GET  /push/enroll      the enrollment page you add to your Home Screen
 *   GET  /push/public-key  the VAPID public key, for the enrollment page
 *   POST /push/subscribe   open: anyone with this URL can enroll a device
 *   POST /push/send        bearer-gated, encrypts and fans out
 *
 *   POST /test-notification  what the button on the enrolled screen calls,
 *                            scoped to the one device that asked
 *   POST /enrollment-status  does this deployment still hold this subscription?
 *   GET  /stats              bearer-gated, how many devices have ever enrolled
 *   cron                     empties KUKUROO_SUBS; schedule is in wrangler.jsonc
 *
 * If you already have a Worker, you do not need this file. Import
 * `mountKukuroo` there instead and put the routes on the origin you already own.
 */

import {
  mountKukuroo,
  subscriptionKey,
  type KukurooEnv,
  type StoredSubscription,
} from "kukuroo";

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

  /**
   * Signup tallies, and nothing else. A second namespace rather than a prefix in
   * KUKUROO_SUBS because the scheduled wipe empties that one wholesale; see the
   * comment on the binding in wrangler.jsonc.
   *
   * Optional, so a deployment that has not been redeployed since this was added
   * keeps enrolling devices instead of 500ing on a binding it does not have. The
   * cost of it being absent is counting, which is worth strictly less than the
   * enrollment it would otherwise take down.
   */
  KUKUROO_STATS?: KVNamespace;
}

const WIPE_SAYS_FALLBACK = "on a schedule";

/**
 * Where the /push routes live, in one place.
 *
 * Read by `mountKukuroo` below and by `fetch` when it looks for the subscribe
 * call it needs to count, and by sendTestNotification when it dispatches
 * internally. Three readings of one string: inlined, a typo in any of them is a
 * counter that silently never increments or a test button that 500s, neither of
 * which shows up until somebody looks.
 */
const PREFIX = "/push";

// `standalone: true` is what serves the bundled enrollment page. Without it
// /push/enroll is not routed at all, on the assumption that the host has its own.
//
// `requireInvite: false` means enrollment is open: anyone who reaches this URL
// can add their own device and will receive everything you send afterwards. The
// code still exists, generated and stored as KUKUROO_INVITE_CODE, so closing the
// gate is one word here and a deploy. Nothing re-enrolls.
const kukuroo = mountKukuroo({
  prefix: PREFIX,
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

/** Put the button back. Nothing was tested, so there is something to retry. */
function buttonFailed(message) {
  button.disabled = false;
  button.textContent = "Send a test notification";
  status.textContent = message;
  status.dataset.error = "";
}

// One tap, and that is the whole contract: a test that can be repeated is a
// button somebody holds down. It comes back only if the send failed, because
// then nothing was tested and there is something to retry.
button.addEventListener("click", async () => {
  button.disabled = true;
  button.textContent = "Sending...";
  status.textContent = "";
  delete status.dataset.error;

  // The endpoint of *this* browser, sent so the Worker can address the test at
  // this device and no other. Enrollment here is open and there are usually
  // several testers enrolled at once, and a test button that notifies all of
  // them is a button nobody can press twice.
  //
  // Read per click rather than once at load: the subscription can be replaced
  // while the page sits open, and a stale endpoint would send this test to
  // whoever holds the old one now.
  let endpoint = null;
  try {
    const subscription = await window.pushManager.getSubscription();
    endpoint = subscription && subscription.endpoint;
  } catch {
    // Falls through to the same message as a missing one: from here they are
    // the same fact, which is that this page cannot name its own device.
  }
  if (!endpoint) {
    buttonFailed(
      "Failed: this browser is not holding a push subscription. Reload the page " +
      "and enroll again.",
    );
    return;
  }

  try {
    const response = await fetch("/test-notification", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
    const body = await response.json().catch(() => ({}));

    // The deployment has no row for this device: the wipe has been through, or
    // the subscription was replaced. Same correction the page makes on load,
    // reached from the other direction, and it is worth more than the error
    // text because it puts the way back on the screen.
    //
    // Corrected straight from this answer rather than by calling
    // verifyEnrollment, which would ask the same question again and get a worse
    // answer: this reply is a lookup the deployment just finished, and a second
    // one moments later is a read of a namespace that has been written to since.
    if (body.enrolled === false) {
      // Except when this page watched the enrollment happen a moment ago. Then
      // the row exists -- /push/subscribe answers 2xx only after it is written
      // -- and "not enrolled" is the deployment not seeing it yet rather than a
      // fact about this device. Taking it at face value here is what put "this
      // device is no longer enrolled" in front of somebody who had just
      // enrolled, and then hid the button, so the only move left was to enroll
      // again and land in the same window. Say what is actually happening and
      // leave the screen alone; buttonFailed puts the button back to press.
      if (Date.now() - enrolledAt < SETTLING_MS) {
        buttonFailed(
          "Failed: this deployment has not caught up with the enrollment yet. Give it " +
          "a moment and press this again.",
        );
        return;
      }
      buttonFailed("Failed: this device is no longer enrolled on this deployment.");
      showUnenrolled(WIPED);
      return;
    }

    if (!response.ok) throw new Error(body.error || ("HTTP " + response.status));

    // One device was addressed, so the fan-out count is a yes or a no about
    // this phone rather than a population. "removed" is the interesting no:
    // the push service says this subscription is dead, and the row has just
    // been deleted, so the screen is wrong as well and this is the only moment
    // anything knows it. Asking /enrollment-status instead would be asking KV
    // to report a delete it performed microseconds ago, which it does not do
    // for something like half a minute -- the answer would come back "enrolled",
    // and the screen would keep saying so under a message saying otherwise.
    if (body.delivered === 1) {
      button.textContent = "Test notification sent";
      status.textContent = "Sent to this device.";
    } else if (body.removed === 1) {
      buttonFailed(
        "Failed: the push service has dropped this device's subscription. Enroll " +
        "again to carry on.",
      );
      showUnenrolled(DROPPED);
    } else {
      const failure = (body.failures && body.failures[0]) || {};
      buttonFailed(
        "Failed: the push service did not accept it" +
        (failure.status ? " (HTTP " + failure.status + ")" : "") + ".",
      );
    }
  } catch (error) {
    buttonFailed("Failed: " + error.message);
  }
});

/** Which of the library's five screens is showing, by the mark the rail rests on. */
const screen = () => (mark.getAttribute("href") || "").replace("#g-", "");

// How long after enrolling this page refuses to accept "not enrolled" as an
// answer about itself.
//
// The row is written before /push/subscribe answers 2xx, so an enrollment that
// reached the screen below is a row that exists. The deployment can still fail
// to see it: KV is eventually consistent, and the miss this page's own load
// recorded against that key can be served from cache for a while after the
// write lands. Documented at up to 60 seconds, so that is what this is, rather
// than the ~3 seconds actually measured here -- the cost of being generous is
// one honestly-worded retry, and the cost of being tight is the false alarm
// this whole window exists to prevent.
const SETTLING_MS = 60000;

// When this page last watched an enrollment finish, or 0 for never. Read by the
// button, which is the one caller that can be told "not enrolled" about a row it
// just watched get written.
let enrolledAt = 0;
// The screen sync() last saw, so a *transition* into "enrolled" can be told
// apart from having loaded on it. Loading on it means some earlier visit
// enrolled, which is the case verifyEnrollment exists to doubt; arriving on it
// means the row was written seconds ago and is not in doubt at all.
let previous = null;

// The button belongs to the enrolled screen and to no other, so it goes away
// again if the reader taps "Enroll again" and steps back. The note belongs to
// every screen where enrolling is the thing about to happen or the thing that
// just did; on "install" and "blocked" there is no enrollment to lose yet.
function sync() {
  const at = screen();
  if (at === "enrolled" && previous !== null && previous !== "enrolled") {
    enrolledAt = Date.now();
  }
  previous = at;
  button.hidden = at !== "enrolled";
  note.hidden = at !== "enrolled" && at !== "allow" && at !== "invite";
  note.textContent = at === "enrolled" ? WIPE_AFTER : WIPE_BEFORE;
}

const OBSERVED = { subtree: true, attributes: true, attributeFilter: ["href"] };
const observer = new MutationObserver(sync);
observer.observe(rail, OBSERVED);
sync();

/**
 * Put the "no longer enrolled" screen up, with the reason it happened.
 *
 * Separate from the check below because the two callers that know this for a
 * fact do not need the check, and must not be made to depend on it: both learn
 * it from a send that just deleted the row or just failed to find one, and
 * re-asking KV moments later is the one question it is least able to answer.
 * See where the button calls this.
 */
function showUnenrolled(why) {
  // Disconnected across the write, which also empties the observer's queue, so
  // correcting the screen cannot be mistaken for the page having changed it.
  observer.disconnect();
  mark.setAttribute("href", "#g-allow");
  rail.removeAttribute("data-lit");
  rail.setAttribute("data-live", "");
  heading.textContent = "This device is no longer enrolled";
  lede.textContent = why;
  again.textContent = "Enroll this device again";
  again.hidden = false;
  observer.observe(rail, OBSERVED);
  sync();
}

const WIPED =
  "It was, and this browser still holds the subscription, but this deployment " +
  "has deleted its record of it. That is the wipe described below, and nothing " +
  "will arrive here until you enroll again.";
// A different cause with the same shape, and worth saying apart: this one is
// not the wipe, so somebody who enrolls again after it has no reason to expect
// it to happen at the next midnight.
const DROPPED =
  "This browser still holds the subscription, but the push service says it is " +
  "no longer valid, so this deployment has just deleted its record of it. " +
  "Nothing will arrive here until you enroll again.";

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

  showUnenrolled(WIPED);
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
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // The button's endpoint. It exists so that the page never holds
    // KUKUROO_SEND_TOKEN: /push/send is bearer-gated and refuses CORS precisely
    // because a browser carrying that token can send anything to every enrolled
    // device forever. Here the token stays in the Worker, the payload is a
    // constant, and the fan-out is scoped to the one endpoint the caller named,
    // so the most a caller can do is trigger this one notification on a device
    // whose endpoint they already had.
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

    // The signup tallies. Gated, because enrollment here is open: anybody with
    // the URL can add a device, and how many have is not their business.
    if (url.pathname === "/stats") {
      if (request.method !== "GET") {
        return json({ error: "method not allowed" }, 405);
      }
      return stats(request, env);
    }

    // Enrollment, counted on the way past.
    //
    // Wrapped here rather than hooked inside the library because there is no
    // hook: `/push/subscribe` is the library's route and storing the row is the
    // last thing it does. So the counting keys off its answer instead, which is
    // the only signal that a subscription was actually written -- handleSubscribe
    // returns 2xx after `putSubscription` resolves and 4xx/5xx on every path
    // that does not reach it.
    if (url.pathname === PREFIX + "/subscribe" && request.method === "POST") {
      // Cloned and drained before `handle` runs. The clone is the only way to
      // read a body the library is also going to read, and it is drained now
      // rather than in the waitUntil below so that what gets deferred is a
      // string this scope already holds, not a stream whose other half has since
      // been consumed by someone else.
      let enrolled: string | null = null;
      try {
        enrolled = await request.clone().text();
      } catch {
        // Unreadable here means unreadable there too, and the library is about
        // to say so far better than this could. Count nothing, answer normally.
      }

      const subscribed = await kukuroo.handle(request, env);
      // Only reachable if PREFIX and the mount disagree, which they cannot while
      // both read the same constant. Answered here rather than fallen through,
      // because `request` has been read by now and handing it to `handle` a
      // second time throws on the consumed body.
      if (subscribed === null) {
        return json({ error: "the /push routes are not mounted on this Worker" }, 500);
      }
      if (subscribed.ok && enrolled !== null) {
        // Deferred, and deliberately not awaited. A tally that cannot be written
        // is worth less than the enrollment it would otherwise delay or fail, so
        // the device gets its answer at the speed it would have had anyway and
        // the counting happens behind it.
        ctx.waitUntil(recordEnrollment(enrolled, env));
      }
      return subscribed;
    }

    // `handle` returns null for anything outside its prefix, so a host Worker
    // keeps control of its own routing. Here there is nothing else to route.
    const response = await kukuroo.handle(request, env);
    if (response !== null) {
      // Built from PREFIX rather than written out, like every other reading of
      // it. A literal here that stopped matching would not 404 or throw: the
      // page would carry on being served, without the test button and without
      // the wipe disclosure, which is the failure pageAdditions() calls the one
      // nobody would notice.
      return url.pathname === PREFIX + "/enroll" && request.method === "GET"
        ? withPageAdditions(response, env)
        : response;
    }

    // Send people to the page that does something, rather than a bare 404.
    if (url.pathname === "/") {
      return Response.redirect(new URL(PREFIX + "/enroll", request.url).toString(), 302);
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
 * What a lookup for one endpoint can come back with.
 *
 * "absent" and "unknown" are kept apart all the way to both callers, because
 * one of them is grounds for telling somebody they have been silently
 * unenrolled -- or for refusing to send them a test -- and the other is this
 * deployment admitting it did not look properly.
 *
 * "found" carries the row it found, key and raw value both, so the test send
 * below can address that one subscription without going back to KV to re-read
 * what this lookup already held.
 */
type Enrollment =
  | { state: "found"; key: string; raw: string }
  | { state: "absent" }
  | { state: "unknown" };

/**
 * Does this deployment still hold a row for this endpoint?
 *
 * One point read at the key kukuroo stores the row under. This used to list the
 * namespace and compare `.endpoint` on every row, because the derivation was
 * not exported from the package root and copying a private detail would fail
 * silently if it ever changed. `subscriptionKey` is exported as of kukuroo
 * 0.1.3, for this, and the library's own tests now assert it names the key
 * `putSubscription` writes -- so the derivation is a contract rather than a
 * guess, and the listing can go.
 *
 * Which matters for correctness and not only for cost. KV's list is eventually
 * consistent: a device that enrolled a second ago is not reliably in it, so the
 * scan reported a fresh enrollment as absent, and the test button turned that
 * into "this device is no longer enrolled" over a row that was sitting in KV
 * the whole time. Measured on this deployment at roughly three seconds, which
 * is exactly the gap between enrolling and pressing the button.
 *
 * A read that throws is "unknown" and not a thrown exception, because both
 * callers already have somewhere sensible to put that answer and neither has
 * anywhere to put a throw: uncaught, it escapes `fetch` and reaches the
 * enrollment page as Cloudflare's 1101 error page, where the button reports it
 * as "HTTP 500" and the enrollment check reports nothing at all.
 */
async function findEnrollment(kv: KVNamespace, endpoint: string): Promise<Enrollment> {
  let key: string;
  let raw: string | null;
  try {
    key = await subscriptionKey(endpoint);
    raw = await kv.get(key);
  } catch (error) {
    // Logged, because "could not tell" is otherwise indistinguishable from a
    // deployment quietly failing every check, and the page cannot report the
    // difference: `wrangler tail` is where the reason lives.
    console.error("kukuroo: enrollment lookup failed:", error);
    return { state: "unknown" };
  }

  if (raw === null) return { state: "absent" };

  // The key is a hash of the endpoint, so a hit is this device's row rather
  // than somebody else's, and this is not re-checking that. It is that the raw
  // value is about to be handed to the sender as a subscription, and a row that
  // cannot be read is not one that can be sent to -- better found here, where
  // there is still an "absent" to report it as, than inside the fan-out.
  try {
    if ((JSON.parse(raw) as StoredSubscription).endpoint !== endpoint) {
      console.error(
        `kukuroo: the row at ${key} holds an endpoint it is not keyed by. Something ` +
          `other than putSubscription has written to KUKUROO_SUBS.`,
      );
      return { state: "absent" };
    }
  } catch {
    console.error(`kukuroo: the row at ${key} is not readable JSON; treating it as absent.`);
    return { state: "absent" };
  }

  return { state: "found", key, raw };
}

/**
 * The endpoint a caller named, or a Response saying why it is not usable.
 *
 * Shared by the two routes that take one, because they take the same thing for
 * the same reason and an endpoint that is good enough to look up is good enough
 * to send to.
 */
function readEndpoint(body: unknown): string | Response {
  const supplied = (body as Record<string, unknown> | null)?.endpoint;
  if (typeof supplied !== "string" || !supplied.startsWith("https://")) {
    return json({ error: "endpoint must be an https URL" }, 400);
  }
  return supplied;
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
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "body must be JSON" }, 400);
  }

  const endpoint = readEndpoint(body);
  if (endpoint instanceof Response) return endpoint;

  // Unbound KV is a broken deployment, not an unenrolled device. Saying "could
  // not tell" leaves the page quiet; saying `false` would announce a wipe that
  // never happened to every device at once.
  if (env.KUKUROO_SUBS === undefined || env.KUKUROO_SUBS === null) {
    console.error("kukuroo: the KUKUROO_SUBS KV namespace is not bound.");
    return json({ enrolled: null });
  }

  const found = await findEnrollment(env.KUKUROO_SUBS, endpoint);
  // `null` for "could not tell", which the page keeps distinct from `false`.
  return json({
    enrolled: found.state === "unknown" ? null : found.state === "found",
  });
}

// ---------------------------------------------------------------------------
// Signup tallies.
//
// Two numbers, because the wipe makes them different questions. `devices` is how
// many distinct devices have ever enrolled here; `enrollments` is how many times
// enrolling has happened. A tester whose phone re-enrolls after every nightly
// wipe is one device and thirty enrollments, and reporting either number alone
// would answer "how many people have registered" wrongly in a different
// direction.
//
// One marker key per device, keyed by a hash of the push endpoint so the same
// device landing here twice is recognised as itself. Hashed rather than stored:
// a push endpoint is a live credential for sending to somebody's phone, and this
// namespace outlives every wipe, so it is the one place in the deployment where
// keeping one would mean keeping it forever.
//
// The hash is computed here rather than borrowed from kukuroo's own
// `subscriptionKey`, which findEnrollment above does use. That was once because
// the library did not export it. Since 0.1.3 it does, so the reason is now a
// different one, and worth stating rather than leaving as an apparent oversight:
// the stale version of this comment invited exactly the wrong cleanup.
//
// The two derivations answer different questions. `subscriptionKey` names the
// row kukuroo stores a subscription under, and its shape is the library's to
// decide. This one names a tally marker that is only ever compared against other
// markers, so it has to be stable within this file and nowhere else, which it
// already is for every device counted so far. Adopting the library's would
// rename all of them at once, in the one namespace the wipe cannot reach, and
// `devices` would restart from zero with nothing anywhere reporting that it had.
// ---------------------------------------------------------------------------
const DEVICE_PREFIX = "device:";
const ENROLLMENTS_KEY = "enrollments:total";

async function deviceKey(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  let raw = "";
  for (const byte of new Uint8Array(digest)) raw += String.fromCharCode(byte);
  const b64url = btoa(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return DEVICE_PREFIX + b64url;
}

/**
 * Count one successful enrollment.
 *
 * Runs after the response has gone out, so nothing here can affect what the
 * enrolling device was told. Which also means nothing here can report a failure
 * to anyone: every exit logs, because the alternative is a total that stopped
 * moving with no indication of when or why.
 *
 * `body` is the raw request body the library accepted. It is re-parsed rather
 * than trusted structurally, but it has already been validated by
 * parseSubscriptionBody -- this ran because the library answered 2xx -- so the
 * defensive exits below are about the shape changing upstream, not about input.
 */
async function recordEnrollment(body: string, env: Env): Promise<void> {
  const kv = env.KUKUROO_STATS;
  if (kv === undefined || kv === null) {
    console.error(
      "kukuroo: the KUKUROO_STATS KV namespace is not bound; this enrollment was " +
        "not counted. Add the binding in wrangler.jsonc and redeploy.",
    );
    return;
  }

  // `body.subscription ?? body`, the same shape parseSubscriptionBody accepts,
  // because the enrollment page posts one and a direct caller may post the other.
  let endpoint: unknown;
  try {
    const parsed = JSON.parse(body) as Record<string, unknown> | null;
    const source = (parsed?.subscription ?? parsed) as Record<string, unknown> | null;
    endpoint = source?.endpoint;
  } catch {
    endpoint = undefined;
  }
  if (typeof endpoint !== "string" || endpoint === "") {
    console.error(
      "kukuroo: counted no endpoint on an enrollment the library accepted. The " +
        "subscribe body's shape has probably changed; see recordEnrollment().",
    );
    return;
  }

  try {
    const key = await deviceKey(endpoint);
    const seen = await kv.get(key);

    // Written every time, not only the first. The value is the last enrollment,
    // so a device that keeps coming back after each wipe can be told apart from
    // one that enrolled once in March and never returned, which is the question
    // anybody reading these rows by hand is going to have.
    const now = new Date().toISOString();
    await kv.put(key, now);

    // Read-modify-write, and therefore lossy: two enrollments landing inside the
    // same instant both read the old value and both write the same successor, so
    // this number can undercount under real concurrency. Accepted rather than
    // fixed, because fixing it means a Durable Object, and `devices` above is
    // exact regardless -- it is a count of keys, not a number anybody increments.
    // If these two ever disagree implausibly, `devices` is the one to believe.
    const previous = Number.parseInt((await kv.get(ENROLLMENTS_KEY)) ?? "0", 10);
    const total = (Number.isFinite(previous) ? previous : 0) + 1;
    await kv.put(ENROLLMENTS_KEY, String(total));

    console.log(
      `kukuroo: enrollment counted (${seen === null ? "new device" : `last seen ${seen}`}); ` +
        `${total} enrollment(s) total.`,
    );
  } catch (error) {
    console.error("kukuroo: could not count an enrollment:", error);
  }
}

/**
 * Both totals.
 *
 * `devices` is counted by listing rather than kept as a number, so no increment
 * can be lost and it needs no reconciliation to stay honest: the markers are the
 * record and this is a count of them. Listing is paginated to exhaustion with no
 * cap, which is affordable because it never reads a value -- one subrequest per
 * thousand devices, against a limit of a thousand subrequests.
 *
 * It does lag, though. KV's list is eventually consistent, so a device that
 * enrolled seconds ago is counted by `enrollments` (a read of one key) before it
 * is counted by `devices` (a listing), and the two disagree by one until it
 * propagates -- measured at roughly 30 seconds on this deployment. So `devices`
 * trailing `enrollments` by a little is this working correctly, and only a
 * sustained gap means increments have actually been lost.
 */
async function readTallies(kv: KVNamespace): Promise<{ devices: number; enrollments: number }> {
  let devices = 0;
  let cursor: string | undefined;
  do {
    const page = await kv.list({ prefix: DEVICE_PREFIX, cursor });
    devices += page.keys.length;
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor !== undefined);

  const raw = await kv.get(ENROLLMENTS_KEY);
  const parsed = raw === null ? 0 : Number.parseInt(raw, 10);
  return { devices, enrollments: Number.isFinite(parsed) ? parsed : 0 };
}

/**
 * GET /stats, behind the send token.
 *
 * The same secret that authorises sending to every enrolled device, reused
 * rather than a second one: anybody holding it can already enumerate the
 * deployment by sending to it, so a separate credential for reading a smaller
 * fact than that would be a key to manage for no gain.
 *
 * No CORS, like /push/send and for the same reason: a page that can read this
 * cross-origin is a page that had to have been given the token.
 */
async function stats(request: Request, env: Env): Promise<Response> {
  const expected = env.KUKUROO_SEND_TOKEN;
  if (typeof expected !== "string" || expected.length === 0) {
    console.error("kukuroo: KUKUROO_SEND_TOKEN is not set on this Worker.");
    return json({ error: "KUKUROO_SEND_TOKEN is not set on this Worker" }, 503);
  }

  // Parsed exactly as the library parses it for /push/send: trimmed, the scheme
  // case-insensitive as RFC 7235 says it is, and any run of whitespace after it.
  // The same token in the same header authorising one of these two routes and
  // not the other is a thing nobody would think to test for, and the difference
  // would look like the credential being wrong rather than the parsing.
  const header = (request.headers.get("authorization") ?? "").trim();
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (match === null || !secretEquals(match[1], expected)) {
    return json({ error: "unauthorized" }, 401);
  }

  if (env.KUKUROO_STATS === undefined || env.KUKUROO_STATS === null) {
    console.error("kukuroo: the KUKUROO_STATS KV namespace is not bound.");
    return json({ error: "the KUKUROO_STATS KV namespace is not bound" }, 503);
  }

  const { devices, enrollments } = await readTallies(env.KUKUROO_STATS);
  return json({
    // Named for what they are rather than "total", because the wipe means there
    // is no single total and a caller that has to guess which one this is will
    // guess wrong.
    devices,
    enrollments,
  });
}

/**
 * Length-independent compare, for the bearer check above. The library has one of
 * these and does not export it, and a token compared with `===` leaks its prefix
 * one early return at a time.
 */
function secretEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/**
 * A KUKUROO_SUBS that holds exactly one row.
 *
 * This is how the test notification reaches one device. `send()` fans out over
 * whatever `listSubscriptions` finds in `env.KUKUROO_SUBS` and takes no target
 * of any kind, so the only place to narrow it without reimplementing the send
 * is the namespace it reads. Narrowing there rather than copying the sender
 * keeps the button on the real path -- the same VAPID signing, the same
 * encryption, the same 404/410 handling -- which is the whole reason it
 * dispatches through `kukuroo.handle` instead of calling `send()` directly.
 *
 * Three methods, because the send path uses three: `list` and `get` to find the
 * subscriptions, and `delete` when a push service reports one dead. `delete`
 * goes to the real namespace, deliberately: that cleanup is correct and this
 * device's row genuinely should go. Anything else the library might one day
 * call is absent rather than stubbed, so it throws where somebody can see it
 * instead of quietly reading an empty namespace and reporting a send to nobody.
 *
 * Which is a promise the reads have to keep as well, not only the missing
 * methods: a stub that answers a question it was not really asked is the same
 * silent wrong answer arriving by a shorter route. So `get` refuses a type it
 * cannot honour rather than handing back a string to a caller that asked for
 * parsed JSON, and `list` reports only what it actually holds.
 */
function scopedToOneSubscription(kv: KVNamespace, row: { key: string; raw: string }): KVNamespace {
  const scoped = {
    list: async (options?: { prefix?: string | null; cursor?: string | null }) => {
      const prefix = options?.prefix ?? "";
      // A cursor means the caller is asking for the page after the only one
      // there is, which cannot happen below, but answering it honestly costs a
      // line and guessing wrong would resend.
      const keys =
        options?.cursor || !row.key.startsWith(prefix) ? [] : [{ name: row.key }];
      return { keys, list_complete: true, cacheStatus: null };
    },
    // `type` is what kukuroo 0.1.2 does not pass: listSubscriptions reads the
    // row as text and parses it itself. A version that starts asking for "json"
    // or "arrayBuffer" would get a string back from here, which parses to a
    // subscription with no endpoint and sends to nobody while reporting a
    // per-device failure. Refused instead, so the change surfaces as one loud
    // error rather than a test button that stops working and says why in a
    // sentence about somebody else's push service.
    get: async (key: string, type?: unknown) => {
      if (type !== undefined) {
        throw new Error(
          `kukuroo demo: scopedToOneSubscription.get cannot serve type ` +
            `${JSON.stringify(type)}; it holds one row as text. The library's read of ` +
            `KUKUROO_SUBS has changed shape -- see scopedToOneSubscription() in ` +
            `src/worker.ts.`,
        );
      }
      return key === row.key ? row.raw : null;
    },
    delete: (key: string) => kv.delete(key),
  };
  // The three methods above are the send path's whole surface on this binding.
  // The cast is what says so out loud; see the note above on what is missing.
  return scoped as unknown as KVNamespace;
}

/**
 * Run the curl the button stands in for, without leaving the Worker, addressed
 * at the one device that asked for it.
 *
 * Enrollment here is open, so at any moment this deployment holds a row for
 * every tester who has ever pressed the button, and a test that fanned out
 * meant nobody could try the demo without notifying all of them. The endpoint
 * comes from the page, is looked up in KV, and only that row is in scope for
 * the send.
 *
 * Ungated, like /enrollment-status and for the same reason: the endpoint is the
 * credential. It is a long unguessable URL that only the device and this
 * deployment ever held, so naming one is something only its owner can do, and
 * the payload is a constant either way.
 *
 * Dispatched back through `kukuroo.handle` rather than reimplemented on top of
 * `send()`, so the button tests the same path a real caller takes: the bearer
 * check, the navigate-origin check, the fan-out, and every error message they
 * produce. A test that exercises a different code path than the thing it is
 * testing is worth less than no test.
 */
async function sendTestNotification(request: Request, env: Env): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "body must be JSON" }, 400);
  }

  const endpoint = readEndpoint(body);
  if (endpoint instanceof Response) return endpoint;

  if (env.KUKUROO_SUBS === undefined || env.KUKUROO_SUBS === null) {
    console.error("kukuroo: the KUKUROO_SUBS KV namespace is not bound.");
    return json({ error: "the KUKUROO_SUBS KV namespace is not bound" }, 503);
  }

  const found = await findEnrollment(env.KUKUROO_SUBS, endpoint);
  if (found.state === "unknown") {
    // The read failed rather than missed. Sending on the strength of that is
    // not an option -- there is no row to scope to -- and reporting the device
    // unenrolled would be a false alarm, so say which of the two this is.
    return json({ error: "this deployment could not look up your enrollment" }, 503);
  }
  if (found.state === "absent") {
    // `enrolled: false` rather than only prose, because the page acts on it:
    // it is the same fact /enrollment-status returns, and the button uses it to
    // correct the screen instead of leaving "already enrolled" standing.
    return json(
      { error: "this device is not enrolled on this deployment", enrolled: false },
      409,
    );
  }

  const internal = new Request(new URL(PREFIX + "/send", request.url), {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.KUKUROO_SEND_TOKEN}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(TEST_NOTIFICATION),
  });

  const response = await kukuroo.handle(internal, {
    ...env,
    KUKUROO_SUBS: scopedToOneSubscription(env.KUKUROO_SUBS, found),
  });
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
