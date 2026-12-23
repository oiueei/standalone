/**
 * Where the content of a page starts, after its hero: the skip link takes the focus here, so
 * the next Tab is the first thing that can be done and not the hero's icons. An empty mark,
 * focusable by script only (`tabIndex={-1}`), and not a control: it draws no ring
 * (`.content-start:focus` in App.css). One per page, first in the `.page-container`.
 * `#main` keeps its own id and role (route changes and «Back to top» use it).
 */
export const CONTENT_START_ID = 'content-start';

export default function ContentStart() {
  return <div id={CONTENT_START_ID} className="content-start" tabIndex={-1} />;
}
