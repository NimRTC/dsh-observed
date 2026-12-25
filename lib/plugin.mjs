// DSH bundle entry point (see cordis.patch.yml + package.json `dsh.bundle`).
// Registers two small lookup tools that turn a package@version spec into the
// public dsh-observed evidence page for that row. No verdicts, no network:
// the tool only constructs URLs from the spec the caller supplies.
export const name = 'dsh-observed';
export const inject = ['tools'];

const SITE_BASE = 'https://nimrtc.github.io/dsh-observed/';

// Same slug rule as the site generator (lib/dataset.mjs `safeName`):
// anything that is not [A-Za-z0-9._-] collapses to one underscore.
function slugOf(spec) {
  return String(spec).replace(/[^A-Za-z0-9._-]+/g, '_');
}

function evidenceText(spec) {
  const clean = String(spec || '').trim();
  if (!clean || /\s/.test(clean)) {
    return 'Provide a single spec like "dsh-plugin-guard@0.1.1" (package@version).';
  }
  const slug = slugOf(clean);
  return [
    `Evidence page: ${SITE_BASE}p/${slug}/`,
    `Reproduce: dsh-observed scan ${clean} --json`,
    'Rows are Observed / Not observed / Not covered — facts only, never a safety verdict.',
  ].join('\n');
}

async function loadDefineTool() {
  try {
    const mod = await import('@deepseek-ai/dsh-tools');
    return typeof mod.defineTool === 'function' ? mod.defineTool : null;
  } catch {
    return null; // fall back to a plain definition with the same shape
  }
}

export async function apply(ctx) {
  const defineTool = await loadDefineTool();
  const make = (def) => (defineTool ? defineTool(def) : def);

  ctx.tools.register(make({
    name: 'dsh_observed_evidence',
    description: 'Get the public dsh-observed sandbox evidence page (Observed / Not observed / Not covered) and its one-command reproduce line for a dsh plugin spec like "dsh-plugin-guard@0.1.1". Facts only — never a safety verdict.',
    parameters: {
      spec: {
        type: 'string',
        required: true,
        description: 'Package spec as name@version, e.g. dsh-plugin-guard@0.1.1',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return evidenceText(args?.spec);
    },
  }));

  ctx.tools.register(make({
    name: 'dsh_observed_board',
    description: 'Get the dsh-observed live board and coverage index URLs (sandbox runtime evidence for dsh plugins; no scores, no verdicts).',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return [
        `Board: ${SITE_BASE}`,
        `Coverage index: ${SITE_BASE}leaderboard/`,
        'Every row is re-runnable with one command; Not observed does not mean "does nothing".',
      ].join('\n');
    },
  }));
}
