// job-scheduler — starts GitHub Actions jobs on time (see ../wrangler.toml).
//
// Times are New York wall-clock on weekdays, so they stay right across daylight
// saving. Every time must be a multiple of 15 minutes (the cron fires every 15).

const OWNER = 'hhhernhh3300'

// Nightly at midnight New York time, Mon–Fri: at the start of each trading day
// the previous session — including its after-hours trading — is final, and
// everything is ready hours before the open.
const PLAN = [
  { at: '00:00', repo: 'stock-tracker', workflow: 'screen.yml' },
  { at: '00:00', repo: 'stock-tracker', workflow: 'after_hours.yml' },
  // Early try for fresh positions; if the day's statement isn't ready yet, 06:45 catches it.
  { at: '00:00', repo: 'portfolio-private', workflow: 'ibkr.yml' },
  // Value screen, read by the Claude finance-agent routine at 00:35 (claude.ai).
  { at: '00:15', repo: 'portfolio-private', workflow: 'agent-screen.yml' },
  // Public analyst site: AI providers + data sources.
  { at: '00:15', repo: 'stock-tracker', workflow: 'analyst-health.yml' },
  // Did the routine publish? The 02:30 check fails loudly if not.
  { at: '01:15', repo: 'portfolio-private', workflow: 'agent-health.yml' },
  { at: '02:30', repo: 'portfolio-private', workflow: 'agent-health.yml' },
  // IBKR's statement for the previous day is reliably ready by morning.
  { at: '06:45', repo: 'portfolio-private', workflow: 'ibkr.yml' },
]

function newYorkClock(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  )
  return { weekday: parts.weekday, hhmm: `${parts.hour}:${parts.minute}` }
}

// What a failed dispatch usually means, so the log says what to fix.
const HINTS = {
  401: 'GH_DISPATCH is invalid or expired: make a new token and run `npx wrangler secret put GH_DISPATCH`',
  403: 'GH_DISPATCH lacks "Actions: Read and write" on this repo',
  404: 'GH_DISPATCH cannot see this repo or workflow (add the repo to the token)',
  422: 'the workflow has no workflow_dispatch trigger, or the ref does not exist',
}

async function dispatch(env, job) {
  const name = `${job.repo}/${job.workflow}`
  const url = `https://api.github.com/repos/${OWNER}/${job.repo}/actions/workflows/${job.workflow}/dispatches`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GH_DISPATCH}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'job-scheduler',
      },
      body: JSON.stringify({ ref: 'main' }),
    })
    // 204 = started. Log the status only — never the token.
    if (res.status === 204) {
      console.log(`${name}: HTTP 204 started`)
      return
    }
    const hint = HINTS[res.status] ? ` (${HINTS[res.status]})` : ''
    console.error(`${name}: HTTP ${res.status}${hint} ${(await res.text()).slice(0, 200)}`)
  } catch (err) {
    console.error(`${name}: request failed: ${err}`)
  }
}

export default {
  async scheduled(event, env, ctx) {
    if (!env.GH_DISPATCH) {
      console.log('GH_DISPATCH secret is not set yet; nothing dispatched.')
      return
    }
    const { weekday, hhmm } = newYorkClock(new Date(event.scheduledTime))
    if (weekday === 'Sat' || weekday === 'Sun') return
    const due = PLAN.filter((job) => job.at === hhmm)
    if (due.length) ctx.waitUntil(Promise.allSettled(due.map((job) => dispatch(env, job))))
  },
}
