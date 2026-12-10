# Contributing to OIUEEI

Thanks for looking. This file exists so nobody spends an afternoon on work that
cannot be merged.

## Pull requests are closed for now

**OIUEEI is not accepting pull requests at this time.** This is not a comment on
anyone's code — it is a deliberate decision while the project is still finding
its footing, and it comes down to two things:

1. **One maintainer.** OIUEEI is built and run by one person. Reviewing,
   testing and maintaining third-party code is real, ongoing work, and right now
   that time goes into finishing the product.
2. **The agreement is signed change by change, in an issue.** The licence is
   settled — OIUEEI is EUPL-1.2 — and the maintainer holds all copyright in the
   codebase, which is what keeps the project's options open: relicensing later,
   or granting different terms to someone who needs them. A first outside pull
   request merged without an agreement would close those options permanently
   for that code, with no way back — if a contributor moves on, there is no
   retroactive signature. So there is a [Contributor License Agreement](CLA.md),
   signed for one change at a time on the issue where it was discussed, and code
   comes in only after that conversation and that signature.

The agreement is asked for only when a change is going to be taken in as it is —
see [What happens to an improvement](#what-happens-to-an-improvement). Ideas,
reports and suggestions need none. If pull requests ever open, that will be
announced here, in this file. No timeline is promised.

## What is welcome, today

**Issues.** All of these are genuinely useful and cost you nothing but the time
to write them up:

- **Bug reports.** What you did, what you expected, what happened instead.
- **Self-hosting problems.** If `SELF_HOSTING.md` left you stuck, that is a
  documentation bug and worth reporting.
- **Accessibility findings.** Keyboard traps, screen-reader problems, contrast
  failures, focus order. These are taken seriously — see the accessibility
  commitment in `DESIGN.md`.
- **Translation corrections.** The interface ships in Catalan, Spanish and
  English. None of the translations have been reviewed by a native speaker; if
  something reads wrong to you, please say so.
- **Code improvements.** Something that works but could be done better: faster,
  safer, clearer, simpler. Say where (file and line), what you see and why it
  would be better, **in words**: please paste no code in the issue. To show it
  working, **link a fork** with the change — a branch of its own, rather than
  `main`. Code is shown there, and only there.
- **Questions about the license.** Ask. Getting this right matters more than
  getting it quickly.

The issue forms in `.github/ISSUE_TEMPLATE/` ask for the details that make each
kind of report easy to act on; anything that does not fit one can be a blank issue.

**Please do not** open an issue that is a pull request in disguise — neither a
full patch nor fragments of code pasted into the description. Code in an issue
raises exactly the copyright question this file is trying to avoid. A fork is
the right way to show code: link it, and describe the problem and the idea in
the issue itself.

## What happens to an improvement

Two paths, and you know which from the start:

1. **The idea is rewritten here.** It is written again in this codebase,
   independently, from the description in the issue — no code is copied from
   the fork or from the issue — and the commit cites the issue (`#12`). Ideas
   are free; what an agreement covers is code as it was written. This path is
   for small changes: anything beyond a few lines is taken only by path 2, at
   the maintainer's judgement. The idea is yours; the credit is in the issue.
2. **The change is taken in as it is.** If a change in your fork is wanted just
   as you wrote it, you are asked first to sign the [Contributor License
   Agreement](CLA.md) for it: a comment on the issue, from your own GitHub
   account, with the sentence in [§7](CLA.md#7-how-to-sign) naming the changes
   by a link that compares your fork's branch with the commit it started from.
   The maintainer replies, and nothing comes in before that reply;
   the commits are then brought across with you as their author, with no pull
   request. If you would rather not sign, path 1 stays open for a small change.

Either way the work you put into showing it is read and weighed on its merits;
the agreement only decides how the code can come in, not whether it is welcome.

## AI-generated content

Using tools to find or write something is fine. What is asked is that **someone
has understood and checked what is sent**. An issue or a fork that was generated
and not reviewed by whoever sends it — an automated analysis pasted as it came,
bulk changes with no explanation — is closed without a reply. A change taken in
under the agreement carries that confirmation in writing ([`CLA.md`](CLA.md) §5):
whoever used a tool has reviewed and understood what it produced.

## The bar, for when this changes

Written down now so it is not invented later, and so an issue can be argued
against something. These are the house rules the codebase already follows:

- **The service layer is the pattern.** Views are thin controllers; business
  logic lives in `core/services/`.
- **Tests come with the change.** Coverage floors are **ratchets, not targets**
  — they sit a couple of points under the suite's real coverage so a regression
  is visible, and CI fails the build below them. They are never lowered to make
  a build green. Each floor sits in a config file — `frontend/vite.config.js`
  for the frontend, `pyproject.toml` (`fail_under`) for the backend, which CI
  re-passes as `--cov-fail-under`. The house rule is that **a test names a
  behavior**; it does not cover lines.
- **HDS is the base.** UI changes extend Helsinki Design System components
  rather than replacing them, and deviate only where sharing-specific UX
  genuinely requires it.
- **An issue comes first.** For anything beyond a small fix, the approach is
  worth agreeing on before the code is written, and a fork shows it better than
  a paragraph.
- **The data model is relational.** Model a relationship as a relationship — a
  `ForeignKey` / `ManyToManyField`, not a list of IDs in a `JSONField`.
  (JSONField is used on purpose for a few things — localized owner text, small
  fixed config lists — never as a stand-in for a table.) Include the migration.

## Security

**Do not report security issues in a public issue.** How to report one, and what
is maintained, is in [`SECURITY.md`](SECURITY.md).

## About the license

OIUEEI is licensed under the **European Union Public Licence v. 1.2**
(SPDX: `EUPL-1.2`) — an OSI-approved strong copyleft licence: every line of the
product is public and auditable, self-hosting in production is allowed, and
modifications you pass on — including by running them as a service — carry the
same licence.

Two things worth stating plainly:

- **The EUPL's copyleft reaches use over a network.** Running a *modified* copy
  as a service counts as distribution, so those changes are owed to your users
  under the same licence — the same as if you shipped them a binary. An
  unmodified deployment owes nothing beyond keeping the notices.
- **Self-hosting OIUEEI in production is welcome** — for your group, your
  cooperative, your organization, with real users. The licence asks for
  reciprocity, not a fee.

**There is no separate license for the design.** The CSS, the React components,
the color palettes and the brand files are all covered by the one license
above. There is no design subtree held apart, and no fork that takes "only the
code" — here the code *is* the design. The OIUEEI name and logo are trademarks,
and the license grants no rights in them.

The full terms are in [`LICENSE`](LICENSE). The EUPL is published by the
European Commission in 23 official languages of identical legal value, Spanish
among them. Third-party design components (Helsinki Design System) retain their
original MIT license.

## Contact

`maintainer@oiueei.com` — license or CLA questions, commercial licensing, security
reports, and anything that does not fit in an issue.
