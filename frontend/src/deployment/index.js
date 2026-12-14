/**
 * What this deployment adds to the SPA — the frontend half of the extension
 * points `DEPLOYMENT_URLCONFS` and `CREATOR_POLICY` give the backend.
 *
 * A deployment with pages of its own — an operator's sign-up door, a
 * co-operative's house rules — **replaces this whole directory** rather than
 * editing `App.jsx`, `LoginPage.jsx` or the locale files. That is the point:
 * those are files upstream keeps changing, and a deployment that edits them
 * inherits a merge conflict on every update. A directory it owns outright has
 * none, forever.
 *
 * The same trick already works by accident for `legal/{lang}.js`. Here it is
 * on purpose.
 *
 * @property {Array<{path: string, Component: React.ComponentType}>} deploymentRoutes
 *   Extra SPA routes. `Component` is usually `lazy(() => import(...))` so the
 *   page ships as its own chunk, like every route in `App.jsx`. They mount
 *   **before** the catch-all — see the note there.
 * @property {?React.ComponentType} visitorHome
 *   The page a visitor with no session gets at `/`, or `null` for none (upstream).
 *   `App.jsx` hands it to the guard of that one address: with it, `/` paints this
 *   component inside the app's frame (skip link, footer) instead of redirecting to
 *   `/login`; it is also what is painted while the session is being checked (no
 *   spinner first), so someone with valid cookies but no `userCode` sees it for an
 *   instant before the dashboard. With a session `/` is the dashboard either way, and every other
 *   redirect to the login (`?next=`) is unchanged. `null` leaves `/` as it was.
 *   Usually `lazy(() => import(...))`. It gets no props, sets its own document
 *   title, and reads the language from the same hooks every component uses (the
 *   browser's, for a visitor). Anything it asks the API must be a plain `fetch` or
 *   an `apiFetch` with `optionalAuth`: otherwise a 401 sends the visitor to
 *   `/login`. What the server says about `/` to a crawler is `DEPLOYMENT_PAGES`.
 * @property {?string} popInPath
 *   Where the "new here?" button on `/login` and `/welcome` goes, or `null` for
 *   no button at all — which is the honest answer for a deployment whose only
 *   ways in are an invitation and a share link.
 * @property {?(string|Object<string, string>)} aboutPath
 *   Where a page explaining what this deployment *is* lives, or `null` for
 *   none. Two places read it: the site footer links it, and so does the second
 *   button of Home's empty state ("See how it works"), the first screen a
 *   brand-new account sees. Upstream there is no such page: what OIUEEI is
 *   belongs in the README, and a deployment's own answer belongs to the
 *   deployment.
 *
 *   One address (`'/about'`), or one per language
 *   (`{ en: '/about', es: '/es/about', ca: '/ca/about' }`) where the deployment
 *   has a page at each: the link follows the interface's language, `en` standing
 *   in for one the object has not, and the page counts as the one on screen under
 *   any of them (`utils/deploymentPath.js`).
 * @property {?(string|Object<string, string>)} faqPath
 *   Where this deployment's help/FAQ page lives, or `null` for none. Linked
 *   from `/login`, the door with the most traffic, and from the site footer —
 *   upstream has nowhere to send those links, since a FAQ answers questions about a *particular*
 *   deployment: who operates it, what it lets people create, how to ask for
 *   something it holds back. This repository has no answers to give.
 *   Same shape as `aboutPath`, one address or one per language: a link to a 404
 *   is worse than one link fewer.
 * @property {?string} curatorGuidePath
 *   Where this deployment's guide for whoever runs a group lives, or `null` for
 *   none. When it is set, two places lead to it, both worded "If you run a group":
 *   an entry in the collection menu of a curator (beside the downloads) and a
 *   link in the notice that tells a member they were made a co-curator. Upstream
 *   there is no such guide (what running a group means in practice is for the
 *   deployment to say), so nothing is shown. Same shape as `aboutPath` and
 *   `faqPath`: a link to a 404 is worse than one link fewer.
 * @property {?{contact?: ?Object<string, string>, feedback?: ?Object<string, string>, requestAccess?: ?Object<string, string>}} externalForms
 *   Forms hosted elsewhere that take the place of the app's own ways of writing to
 *   the team, or `null` for none — which is upstream, where
 *   nothing changes: `/contact` is the app's own page, "Ideas and bugs" appears only
 *   if `VITE_FEEDBACK_URL` is set, and "Request access" goes where the server's
 *   `capabilities.request_url` says. Each of the three is `{ es, ca, en }`, one URL
 *   per language, or `null` / absent for "there is none"; the page of the reader's
 *   language is opened as it is written here (no parameter is added to it) in a new
 *   tab, and a language without a URL falls back to `es`, and then to nothing.
 *   - `contact`: where the footer's "Contact us" goes, instead of `/contact`.
 *   - `feedback`: "Ideas and bugs", before `VITE_FEEDBACK_URL`.
 *   - `requestAccess`: "Request access", before `capabilities.request_url`.
 *   Core knows nothing about who hosts the forms; this is the same extension point
 *   as `popInPath`, `aboutPath` and `faqPath`.
 * @property {Object<string, string>} requestAccessPaths
 *   Where a request for access goes **inside the app**, by the value that is
 *   withheld (`LIBRARY`, `SHED`, `COMMUNITY`, `RENT_THING`…): a route of the
 *   deployment (`{ LIBRARY: '/access/library' }`). `ApprovalNotice` sends the
 *   "Request access" button there, in the same tab, for the first withheld value that
 *   has one; a withheld value with none keeps the form hosted elsewhere or the
 *   server's address. Upstream, `{}`.
 * @property {?React.ComponentType} NewCollectionNotice
 *   A notice of the deployment's own on the page where a collection is created
 *   (`/new`), or `null` for none. It is painted under the page's title and above the
 *   three cards, and gets no props: it reads its language and its session from the
 *   same hooks every component uses. Upstream has nothing to say there — what a
 *   deployment asks of whoever creates (a beta's caveats, its conditions) is for
 *   that deployment to write — so the page shows the cards and nothing else.
 * @property {Object<string, Object>} deploymentI18n
 *   Extra translations, keyed by language code, merged into the `translation`
 *   namespace at startup. A deployment's copy stays out of
 *   `i18n/locales/*.json` this way — three files upstream edits constantly.
 */

export const deploymentRoutes = [];

// No page of its own at `/` for a visitor: the address leads to /login until there is a
// session. A deployment with a front page exports its component here.
export const visitorHome = null;

// No open door here: an account arrives by invitation or by a link somebody
// chose to share, so /login is the whole of the front door and the "new here?"
// button has nowhere to go. A deployment that runs one points this at its own
// page — and it is the only file it has to write to do so.
export const popInPath = null;

export const aboutPath = null;

export const faqPath = null;

// No guide for whoever runs a group: the collection menu and the co-curator notice
// carry no link to one. A deployment that has it writes its route here.
export const curatorGuidePath = null;

// No forms of its own hosted elsewhere: the app's own pages and the server's answers
// stand (see the docstring). A deployment that has them writes the object here.
export const externalForms = null;

// Nowhere of the app's own to ask on: a request for what a deployment withholds goes
// to `externalForms.requestAccess`, then to the server's address.
export const requestAccessPaths = {};

// Nothing to say on the page where a collection is created: it opens on its title and
// the three cards. A deployment with a notice of its own exports a component here.
export const NewCollectionNotice = null;

export const deploymentI18n = {};
