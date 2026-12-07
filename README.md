# pi-copilot-credits

Two [pi](https://github.com/earendil-works/pi) extensions for GitHub Copilot credits, shown in pi's footer:

- `credits.ts`: while the model is `github-copilot`, the cost of this session's Copilot replies in credits, with the last reply in brackets, e.g. `412 credits (+18)`. It is pi's own dollar cost × 100 (1 credit = $0.01) and makes no network call. pi's dollar amount stays next to it.
- `quota.ts`: this month's credits used and your allowance from GitHub, e.g. `Copilot 1,088 / 1,500`, read at start and after every Copilot reply. It shows `Copilot credits ?` when there is no github.com Copilot login or the request fails.

## Install

```bash
pi install git:github.com/djosh34/pi-copilot-credits@v1.0.0
```

## Setup

Log in to GitHub Copilot in pi with `/login` and pick GitHub Copilot. `quota.ts` uses that login; GitHub Enterprise logins are not supported.
