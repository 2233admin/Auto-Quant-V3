"""Machine-discoverable public CLI capabilities."""

from __future__ import annotations

from typing import Any

from .cross_section_contract import DECLARATION_JSON_SCHEMA, EXCLUSIONS
from .templates import PROJECT_TEMPLATE_IDS


EXIT_CODES = {"success": 0, "failure": [1], "usage": 2}


def argument(
    name: str,
    form: str,
    value: str,
    required: bool,
    description: str,
    *,
    default: Any | None = None,
    choices: list[str] | None = None,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "name": name,
        "form": form,
        "value": value,
        "required": required,
        "description": description,
    }
    if default is not None:
        result["default"] = default
    if choices is not None:
        result["choices"] = choices
    return result


JSON_ARGUMENT = argument(
    "json",
    "option",
    "boolean",
    False,
    "Emit one versioned machine-readable JSON envelope.",
    default=False,
)
PROJECT_ARGUMENT = argument(
    "project",
    "option",
    "string",
    False,
    "Project id inside a Workspace. Project-local state-changing commands "
    "require it when the Workspace contains multiple Projects; read-only "
    "commands may use the disclosed Workspace default.",
    default="Disclosed Workspace default for read-only or single-Project use",
)
PATH_ARGUMENT = argument(
    "path",
    "positional",
    "string",
    True,
    "Direct Project or Workspace directory.",
)
REVIEW_PUBLISH_PATH_ARGUMENT = argument(
    "path",
    "positional",
    "string",
    True,
    "Direct Project or Workspace directory. This entry path also declares the "
    "observed-file root: Project-relative ids require a Project path; "
    "Workspace-relative ids such as staging/comparison.json require a "
    "Workspace path plus --project.",
)
STUDY_ARGUMENT = argument(
    "study",
    "option",
    "string",
    True,
    "Project-local Study id.",
)
RUN_ARGUMENT = argument(
    "run",
    "option",
    "string",
    True,
    "Immutable Run id.",
)
SESSION_ARGUMENT = argument(
    "session",
    "option",
    "string",
    True,
    "Project-local research Session id.",
)
EXPERIMENT_ARGUMENT = argument(
    "experiment",
    "option",
    "string",
    True,
    "Immutable Experiment id inside a Session.",
)
CAMPAIGN_ARGUMENT = argument(
    "campaign",
    "option",
    "string",
    True,
    "Immutable Campaign id inside a Session.",
)
REPORT_ARGUMENT = argument(
    "report",
    "option",
    "string",
    True,
    "Immutable Research Report id inside a Session.",
)
REVIEW_ARGUMENT = argument(
    "review",
    "option",
    "string",
    False,
    "Immutable attached Independent Review id; omit only when path is a direct detached Review package.",
)
DOSSIER_ARGUMENT = argument(
    "dossier",
    "option",
    "string",
    True,
    "Immutable Project-level Research Dossier id.",
)


CONFIRM_TRIAL_ARGUMENT = argument(
    "confirm-trial",
    "option",
    "boolean",
    False,
    "Acknowledge repeating a question that other Projects already spent counted "
    "trials on. Core refuses with trial-gate.confirmation-required without it "
    "only when the trial family already has trials from another Project, and with "
    "trial-gate.budget-exhausted or trial-gate.family-declaration-required "
    "regardless of it, for any Study with an editable research surface.",
    default=False,
)


def descriptor(
    command_id: str,
    usage: str,
    description: str,
    effect: str,
    arguments: list[dict[str, Any]],
    *,
    supports_json: bool = True,
) -> dict[str, Any]:
    return {
        "id": command_id,
        "usage": usage,
        "description": description,
        "effect": effect,
        "supportsJson": supports_json,
        "exitCodes": EXIT_CODES,
        "arguments": arguments,
        "outputSections": [],
    }


RCK_BUDGET_ARGUMENTS = [
    argument(
        "alpha",
        "option",
        "number",
        True,
        "Minimum wealth fraction, strictly between 0 and 1 (0.8 = lose at most 20% of initial wealth).",
    ),
    argument(
        "beta",
        "option",
        "number",
        True,
        "Allowed probability that wealth ever falls below alpha, strictly between 0 and 1.",
    ),
    argument(
        "loss",
        "option",
        "number",
        False,
        "Repeatable loss level for the bound table; default 0.1 0.15 0.2 0.3 0.5.",
    ),
]


WINDOW_ARGUMENTS = [
    argument(
        bound,
        "option",
        "string",
        False,
        f"Inclusive daily Factor {bound} (YYYY-MM-DD).",
    )
    for bound in ("start", "end")
]
_DECLARED_FIELDS = DECLARATION_JSON_SCHEMA["properties"]
CROSS_SECTION_ARGUMENTS = [
    argument(
        "cross-section-table",
        "option",
        "string",
        False,
        "Caller-supplied dated table file.",
    ),
    argument("universe", "option", "string", False, "Universe in the caller table."),
    argument(
        "universe-coverage",
        "option",
        "string",
        False,
        "Dataset coverage of the named universe.",
        choices=_DECLARED_FIELDS["universe"]["properties"]["coverage"]["enum"],
    ),
    argument(
        "allow-static-universe",
        "option",
        "boolean",
        False,
        "Accept survivorship risk for constant membership.",
        default=False,
    ),
    argument(
        "exclude",
        "option",
        "string",
        False,
        "Repeatable signal-bar exclusion.",
        choices=list(EXCLUSIONS),
    ),
    argument(
        "min-listed-days",
        "option",
        "integer",
        False,
        "Minimum calendar age with newly-listed.",
        choices=_DECLARED_FIELDS["min_listed_days"]["enum"],
    ),
    argument(
        "winsorize-tail-bps",
        "option",
        "integer",
        False,
        "Symmetric per-bar percentile tail, basis points per side.",
        choices=_DECLARED_FIELDS["winsorize_tail_bps"]["enum"],
    ),
    argument(
        "neutralize-groups",
        "option",
        "string",
        False,
        "Demean within this caller label set.",
    ),
]


CLI_COMMANDS = [
    descriptor(
        "data.check",
        "aq data check <path-or-package> [--options FILE] [--calendar ID] [--timezone IANA] [--frequency INTERVAL] [--jump-threshold FRACTION] [--long-gap-bars N] [--universe-status STATUS] [--json]",
        "Inspect OHLCV quality without network or mutation. Diagnostics do not replace strict intake; unknown calendar or universe authority remains unknown.",
        "read-only",
        [
            argument(
                "path",
                "positional",
                "string",
                True,
                "Dataset package JSON, CSV file or staged CSV directory.",
            ),
            argument(
                "options",
                "option",
                "string",
                False,
                "JSON options file with mapping and declared quality authority.",
            ),
            argument(
                "options-json",
                "option",
                "string",
                False,
                "Inline JSON options, mutually exclusive with --options.",
            ),
            *[
                argument(name, "option", kind, False, description)
                for name, kind, description in [
                    (
                        "calendar",
                        "string",
                        "Explicit exchange calendar, weekdays or 24/7.",
                    ),
                    ("timezone", "string", "Declared IANA timezone."),
                    ("frequency", "string", "Declared completed bar interval."),
                    (
                        "jump-threshold",
                        "number",
                        "Positive absolute close-return threshold; default 0.3.",
                    ),
                    (
                        "long-gap-bars",
                        "integer",
                        "Consecutive missing bars; default 5.",
                    ),
                    (
                        "universe-status",
                        "string",
                        "unknown, currently-listed-only or contains-delisted; unauthenticated caller claim.",
                    ),
                ]
            ],
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "data.table.check",
        "aq data table check FILE [--dataset PKG] [--start DATE] [--end DATE] [--json]",
        "Validate a caller table; preview coverage and observed removals without creating a Study.",
        "read-only",
        [
            argument("path", "positional", "string", True, "Caller table JSON file."),
            argument(
                "dataset",
                "option",
                "string",
                False,
                "Optional daily V1/V4 dataset package.",
            ),
            *WINDOW_ARGUMENTS,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "candidate.show",
        "aq candidate show <directory> --project ID --session ID [--json]",
        "Read confined candidate source and exact optimistic source hash; initial denotes a pristine intake.",
        "read-only",
        [
            PATH_ARGUMENT,
            argument("project", "option", "string", True, "Exact Project id."),
            argument("session", "option", "string", True, "Session id or initial."),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "candidate.save",
        "aq candidate save <directory> --project ID --session ID --base-sha256 HASH --source-stdin [--json]",
        "Atomically save UTF-8 candidate source from stdin using existing source, path, Session and audit gates. Does not execute candidate code.",
        "mutates-project",
        [
            PATH_ARGUMENT,
            argument("project", "option", "string", True, "Exact Project id."),
            argument("session", "option", "string", True, "Session id or initial."),
            argument(
                "base-sha256", "option", "string", True, "Exact current source SHA256."
            ),
            argument(
                "source-stdin",
                "option",
                "boolean",
                True,
                "Read at most 200000 source bytes from stdin.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "version",
        "aq version [--json]",
        "Report the current Harness version, exact build commit, dirty state, runtime closure hash, Python version, and provenance source.",
        "read-only",
        [JSON_ARGUMENT],
    ),
    descriptor(
        "capabilities",
        "aq capabilities [COMMAND_ID | --summary] [--json]",
        "Describe every public command, argument, effect, and exit behavior; --summary lists ids, purposes and required arguments, COMMAND_ID returns one full descriptor.",
        "read-only",
        [
            argument(
                "target",
                "positional",
                "string",
                False,
                "Command id (for example run.execute) whose full descriptor to return.",
            ),
            argument(
                "summary",
                "option",
                "boolean",
                False,
                "Return only command ids, one-line purposes, effects and required arguments.",
                default=False,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "schema",
        "aq schema [kind] [--json]",
        "List or emit canonical AutoQuant JSON Schemas.",
        "read-only",
        [
            argument(
                "kind",
                "positional",
                "string",
                False,
                "Schema kind; omit to list kinds.",
                choices=[
                    "workspace",
                    "project",
                    "agent-work-brief",
                    "research-agenda",
                    "holdout-binding",
                    "holdout-result",
                    "holdout-assessment-analysis",
                    "holdout-assessment",
                    "holdout-status",
                    "study",
                    "judge-output",
                    "run-result",
                    "factor-candidate-contract",
                    "factor-diagnostics",
                    "factor-claim",
                    "event-study-policy",
                    "event-study-diagnostics",
                    "book-path-stress-policy",
                    "book-path-stress-diagnostics",
                    "allocation-policy",
                    "allocation-diagnostics",
                    "book-risk-diagnostics",
                    "portfolio-diagnostics",
                    "research-program-status",
                    "rl-policy-diagnostics",
                    "session-decision-matrix",
                    "session",
                    "session-completion",
                    "candidate-preflight",
                    "candidate-check-output",
                    "candidate-check-result",
                    "portfolio-mandate",
                    "factor-population",
                    "research-horizon",
                    "experiment",
                    "researcher-response",
                    "campaign-result",
                    "campaign-progress",
                    "research-request",
                    "ohlcv-dataset-package",
                    "factor-cross-section-table",
                    "report-analysis",
                    "review-analysis",
                    "dossier-analysis",
                    "dossier-result",
                    "dossier-status",
                    "studio-snapshot",
                    "research-handoff",
                    "strategy-report",
                    "analog-search",
                ],
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "orient",
        "aq orient <project-worktree-or-workspace-dir> [--project ID] [--json]",
        "Return one compact verified Agent work brief with focus, edit authority, evidence-driven experiment agenda, blocker, and exact next action; a locked Session worktree resolves read-only through its owning Project.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "workspace.init",
        "aq workspace init <workspace-dir> [--name NAME] [--adopt-existing] [--json]",
        "Create a multi-Project AutoQuant Workspace in an absent or empty "
        "directory, or explicitly adopt a non-empty directory while "
        "preserving caller files and refusing existing configuration or "
        "projects entries.",
        "creates-artifact",
        [
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "New Workspace directory. Keep staging outside it unless "
                "--adopt-existing is explicit.",
            ),
            argument(
                "name",
                "option",
                "string",
                False,
                "Workspace display name.",
                default="Directory name",
            ),
            argument(
                "adopt-existing",
                "option",
                "boolean",
                False,
                "Preserve existing entries and create only the Workspace "
                "manifest plus a new empty projects directory; refuse "
                "existing Workspace configuration or projects entries.",
                default=False,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "project.templates",
        "aq project templates [--json]",
        "List strict fit and anti-fit contracts for every Project construction route; Factor-to-Portfolio, Factor-to-RL, and coordinated Dossier work route to ohlcv-research-desk.",
        "read-only",
        [JSON_ARGUMENT],
    ),
    descriptor(
        "project.create",
        "aq project create <workspace-dir> <project-id> [options]",
        "Create one self-contained Project after using project.templates to distinguish single-lane Labs from the coordinated Research Desk, with English research and Project-derived Workbench-needs Markdown surfaces.",
        "creates-artifact",
        [
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "Existing AutoQuant Workspace directory.",
            ),
            argument(
                "project-id",
                "positional",
                "string",
                True,
                "Lowercase kebab-case Project id.",
            ),
            argument(
                "name",
                "option",
                "string",
                False,
                "Project display name.",
                default="Project id",
            ),
            argument(
                "description",
                "option",
                "string",
                False,
                "Initial assignment seed for the Agent-maintained research brief.",
                default="Empty",
            ),
            argument(
                "template",
                "option",
                "string",
                False,
                "Self-contained Project construction template.",
                default="blank",
                choices=list(PROJECT_TEMPLATE_IDS),
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "project.intake",
        "aq project intake <workspace-dir> <project-id> --request FILE --dataset FILE [options]",
        "Create a content-locked research Project, or hydrate an exact pristine "
        "template scaffold while preserving its Agent notes, after clarified "
        "intent has been translated into a strict request and OHLCV package.",
        "creates-artifact",
        [
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "Existing AutoQuant Workspace directory.",
            ),
            argument(
                "project-id",
                "positional",
                "string",
                True,
                "Lowercase kebab-case Project id.",
            ),
            argument(
                "request",
                "option",
                "string",
                True,
                "Strict delegated Research Request JSON. Its source "
                "artifactPath and artifactRevision must either both be "
                "non-null strings or both be null.",
            ),
            argument(
                "dataset",
                "option",
                "string",
                True,
                "Path to the external OHLCV dataset-package manifest JSON, "
                "not its directory. Asset paths resolve from the manifest "
                "directory; place the manifest at staged files' common "
                "ancestor (for example staging/dataset-package.json with "
                "raw-ohlcv/AAPL.csv) to avoid an intermediate copy. V4-V6 "
                "are ohlcv-factor-lab only; use V1 for aligned daily "
                "fixed-Lab intake. V1-V4 may declare one complete per-asset "
                "assetClass vector.",
            ),
            argument(
                "template",
                "option",
                "string",
                False,
                "Research desk or fixed Lab to bind to the snapshot.",
                default="ohlcv-research-desk",
                choices=list(PROJECT_TEMPLATE_IDS[1:]),
            ),
            argument(
                "name",
                "option",
                "string",
                False,
                "Project display name.",
                default="Request title",
            ),
            argument(
                "quantiles",
                "option",
                "integer",
                False,
                "Frozen Factor tear-sheet groups: 3, 5, 10 or 20; ohlcv-factor-lab only; absent means 3.",
                default="None",
            ),
            argument(
                "periods-per-year",
                "option",
                "number",
                False,
                "Caller-declared bars per year frozen in the Study judge, 1..525600; "
                "Factor statistics then also publish diagnostic annualized values; "
                "ohlcv-factor-lab override; otherwise fixed Factor intake uses the verified clock when available.",
                default="None",
            ),
            *[
                argument(
                    bound,
                    "option",
                    "string",
                    False,
                    f"Inclusive Factor {bound}: session date or UTC base-close timestamp ending in Z.",
                )
                for bound in ("start", "end")
            ],
            *CROSS_SECTION_ARGUMENTS,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "project.from-factor",
        "aq project from-factor <workspace-dir> <source-project> <project-id> "
        "--mandate FILE [--dataset FILE] [--name NAME] [--json]",
        "Create a research desk whose Factor and Portfolio Studies consume a "
        "tested standalone Factor Lab's exact candidate source over the same "
        "market data, recording the source Project, Runs, snapshot identity "
        "and inherited trial count by reference; the source is never modified.",
        "creates-artifact",
        [
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "Existing AutoQuant Workspace directory.",
            ),
            argument(
                "source-project",
                "positional",
                "string",
                True,
                "Request-bound ohlcv-factor-lab Project with a current successful Factor Run.",
            ),
            argument(
                "project-id",
                "positional",
                "string",
                True,
                "New lowercase kebab-case research-desk Project id.",
            ),
            argument(
                "mandate",
                "option",
                "string",
                True,
                "Caller-confirmed autoquant-strategy-mandate JSON with question, "
                "direction, a role for every source asset, benchmarkPolicy and a "
                "complete portfolioPolicy. Core never defaults these facts.",
            ),
            argument(
                "dataset",
                "option",
                "string",
                False,
                "Exact source dataset-package manifest; found under Workspace "
                "staging by its recorded hash when omitted.",
            ),
            argument(
                "name",
                "option",
                "string",
                False,
                "Project display name.",
                default="Source title + strategy",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "project.fork-desk",
        "aq project fork-desk <workspace-dir> <parent-project> <project-id> "
        "--session ID --mandate FILE (--preview | --expected-fingerprint HASH) [--json]",
        "Create a research desk from the selected Portfolio Session's verified "
        "leader and caller-confirmed mandate. Preview without writing; for "
        "creation, recheck the fingerprint. Records both ancestries; starts no Session or Run.",
        "creates-artifact",
        [
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "Existing Workspace directory.",
            ),
            argument(
                "parent-project",
                "positional",
                "string",
                True,
                "Parent research-desk Project id.",
            ),
            argument(
                "project-id",
                "positional",
                "string",
                True,
                "New research-desk Project id.",
            ),
            argument(
                "session", "option", "string", True, "Parent Portfolio Session id."
            ),
            argument(
                "mandate",
                "option",
                "string",
                True,
                "Caller-confirmed strategy mandate JSON file.",
            ),
            argument(
                "preview",
                "option",
                "boolean",
                False,
                "Read-only: return the fingerprint instead of creating a desk.",
            ),
            argument(
                "expected-fingerprint",
                "option",
                "string",
                False,
                "Required for creation: exact Core fingerprint from the preview.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "project.list",
        "aq project list <workspace-dir> [--json]",
        "List immediate self-contained Workspace Projects.",
        "read-only",
        [
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "Existing AutoQuant Workspace directory.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "project.default",
        "aq project default <workspace-dir> <project-id> [--json]",
        "Select the Workspace default Project.",
        "mutates-workspace",
        [
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "Existing AutoQuant Workspace directory.",
            ),
            argument(
                "project-id",
                "positional",
                "string",
                True,
                "Existing Project id.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "project.program",
        "aq project program <path> [--project ID] [--json]",
        "Verify coordinated Factor, Portfolio, and governed-RL lane status and exact next actions.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "validate",
        "aq validate <project-or-workspace-dir> [--project ID] [--json]",
        "Strictly validate and resolve one AutoQuant Project.",
        "read-only",
        [
            argument(
                "path",
                "positional",
                "string",
                True,
                "Direct Project or Workspace directory.",
            ),
            PROJECT_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "inspect",
        "aq inspect <project-or-workspace-dir> [--project ID] [--json]",
        "Inspect one Project's research program and owned construction surfaces.",
        "read-only",
        [
            argument(
                "path",
                "positional",
                "string",
                True,
                "Direct Project or Workspace directory.",
            ),
            PROJECT_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "study.intake",
        "aq study intake <path> <study-id> --request FILE [--dataset PACKAGE] "
        "[--project ID] [--json]",
        "Append one independently fixed request-owned Book Risk Study over "
        "an existing Project dataset or one complete newer Study-owned "
        "data vintage.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            argument(
                "study-id",
                "positional",
                "string",
                True,
                "Lowercase kebab-case Study id.",
            ),
            PROJECT_ARGUMENT,
            argument(
                "request",
                "option",
                "string",
                True,
                "Strict Book Risk Research Request preserving the retained "
                "dataset asset descriptions.",
            ),
            argument(
                "name",
                "option",
                "string",
                False,
                "Study display name.",
                default="Request title",
            ),
            argument(
                "dataset",
                "option",
                "string",
                False,
                "Complete newer OHLCV dataset-package manifest. When omitted, "
                "reuse the retained Project intake dataset.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "study.create",
        "aq study create <path> <study-id> [contract options] (--request FILE --dataset PACKAGE | manual dataset options) [--json]",
        "Create and validate one fixed Project-local quantitative Study, optionally atomically materializing its external OHLCV authority.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            argument(
                "study-id",
                "positional",
                "string",
                True,
                "Lowercase kebab-case Study id.",
            ),
            PROJECT_ARGUMENT,
            argument(
                "name",
                "option",
                "string",
                False,
                "Study display name.",
                default="Study id",
            ),
            argument(
                "description",
                "option",
                "string",
                False,
                "Bounded research question.",
                default="Empty",
            ),
            argument(
                "subject-kind",
                "option",
                "string",
                True,
                "Research subject kind.",
                choices=["strategy", "factor", "model", "research"],
            ),
            argument(
                "subject-name",
                "option",
                "string",
                False,
                "Research subject name.",
                default="Study id",
            ),
            argument(
                "subject-version",
                "option",
                "string",
                False,
                "Mutable subject version label.",
                default="working",
            ),
            argument(
                "judge",
                "option",
                "string",
                True,
                "Project-relative Python Judge entrypoint.",
            ),
            argument(
                "judge-path",
                "option",
                "string",
                False,
                "Repeatable fixed Judge file or trailing /** closure.",
                default="Judge entrypoint",
            ),
            argument(
                "judge-arg",
                "option",
                "string",
                False,
                "Repeatable fixed Judge argument.",
                default="None",
            ),
            argument(
                "quantiles",
                "option",
                "integer",
                False,
                "Frozen Factor tear-sheet groups: 3, 5, 10 or 20; absent means 3.",
                default="None",
            ),
            argument(
                "periods-per-year",
                "option",
                "number",
                False,
                "Caller-declared bars per year frozen in the Study judge, 1..525600; "
                "Factor statistics then also publish diagnostic annualized values; "
                "Core never infers it; absent means per bar only.",
                default="None",
            ),
            *CROSS_SECTION_ARGUMENTS,
            argument(
                "editable",
                "option",
                "string",
                False,
                "Repeatable Agent-editable file or trailing /** closure; exactly one of --editable or --no-editable is required.",
            ),
            argument(
                "no-editable",
                "option",
                "boolean",
                False,
                "Declare a fixed descriptive Study with no candidate Session surface; mutually exclusive with --editable.",
                default=False,
            ),
            argument(
                "dependency",
                "option",
                "string",
                False,
                "Repeatable fixed strategy, factor, or model source path or trailing /** closure.",
                default="None",
            ),
            argument(
                "request-path",
                "option",
                "string",
                False,
                "Exact Study-owned Research Request path, also declared as a fixed dependency.",
                default="None",
            ),
            argument(
                "request",
                "option",
                "string",
                False,
                "External strict Research Request to materialize under this Study; requires --dataset and excludes manual request/dataset identity options.",
                default="None",
            ),
            argument(
                "dataset",
                "option",
                "string",
                False,
                "External V1-V3 OHLCV dataset-package manifest to validate, normalize, and bind atomically; requires --request.",
                default="None",
            ),
            argument(
                "position-snapshot-path",
                "option",
                "string",
                False,
                "Optional exact position snapshot paired with --request-path and declared as a fixed dependency.",
                default="None",
            ),
            argument(
                "upstream-run",
                "option",
                "string",
                False,
                "Exact prior immutable Run supplying continuation evidence; requires at least one --upstream-artifact.",
                default="None",
            ),
            argument(
                "upstream-artifact",
                "option",
                "string",
                False,
                "Repeatable exact artifact declared by --upstream-run.",
                default="None",
            ),
            argument(
                "metric",
                "option",
                "string",
                False,
                "Primary metric name.",
                default="score",
            ),
            argument(
                "direction",
                "option",
                "string",
                False,
                "Primary metric direction.",
                default="maximize",
                choices=["maximize", "minimize"],
            ),
            argument(
                "minimum-improvement",
                "option",
                "number",
                False,
                "Minimum comparable improvement.",
                default=0,
            ),
            argument(
                "dataset-id",
                "option",
                "string",
                False,
                "Manual-form dataset identity; required unless --request/--dataset are supplied.",
            ),
            argument(
                "dataset-version",
                "option",
                "string",
                False,
                "Dataset version.",
                default="working",
            ),
            argument(
                "dataset-path",
                "option",
                "string",
                False,
                "Repeatable Project-data-relative file or trailing /** closure to content-lock.",
                default="Declarative dataset identity only",
            ),
            argument(
                "asset-class",
                "option",
                "string",
                False,
                "Manual-form dataset asset class; required unless external intake is used.",
            ),
            argument(
                "asset",
                "option",
                "string",
                False,
                "Repeatable manual-form universe member; required unless external intake is used.",
            ),
            argument(
                "start",
                "option",
                "string",
                False,
                "Required manual start; optional inclusive bound for external Factor intake.",
            ),
            argument(
                "end",
                "option",
                "string",
                False,
                "Required manual end; optional inclusive bound for external Factor intake.",
            ),
            argument(
                "timeout",
                "option",
                "integer",
                False,
                "Judge timeout in seconds.",
                default=60,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "study.list",
        "aq study list <path> [--project ID] [--json]",
        "List strict Project-local Studies.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "study.inspect",
        "aq study inspect <path> --study ID [--project ID] [--json]",
        "Inspect one fixed Study, source closure, Judge, dataset, and input identity.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, STUDY_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "run.execute",
        "aq run execute <path> --study ID [--project ID] [--confirm-trial] [--json]",
        "Execute one bounded Python Judge and publish an immutable RunResult; an editable Study spends a counted trial behind the Core trial gate.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            STUDY_ARGUMENT,
            CONFIRM_TRIAL_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.list",
        "aq run list <path> [--study ID] [--project ID] [--json]",
        "List verified immutable Runs, optionally filtered by Study.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument("study", "option", "string", False, "Optional Study id filter."),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.show",
        "aq run show <path> --run ID [--project ID] [--json]",
        "Verify and inspect one immutable RunResult.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, RUN_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "run.compare",
        "aq run compare <path> --run [PROJECT/]ID --run [PROJECT/]ID [--run ...] [--project ID] [--json]",
        "Compare 2-4 verified Runs only under the same evaluation authority; refusal lists the differing fields per Run, and per-row best/worst marks are display-only with no overall winner.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "run",
                "option",
                "string",
                True,
                "Repeat 2-4 times; RUN or PROJECT/RUN; the first Run is the reference.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.factor",
        "aq run factor <path> --run ID [--points 40..400] [--project ID] [--json]",
        "Project one verified Factor Run into bounded IC, decay, quantile, stability, and style diagnostics.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "points",
                "option",
                "integer",
                False,
                "Maximum sampled full-history Factor path points.",
                default=180,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.chart",
        "aq run chart <path> --run ID [--asset A] [--compare RUN] [--max-bars 100..200000] [--project ID] [--json]",
        "One Run's price bars with published signal, positions, equity.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "asset",
                "option",
                "string",
                False,
                "Universe asset to chart (default: first).",
            ),
            argument(
                "compare",
                "option",
                "string",
                False,
                "Second Run id; refused with the differing fields unless both Runs share evaluation authority.",
            ),
            argument(
                "max-bars",
                "option",
                "integer",
                False,
                "Latest bars returned.",
                default=50000,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.feature-space",
        "aq run feature-space <path> --run ID [--asset A] [--bar N] [--project ID] [--json]",
        "One Run's feature vectors, labels, causal neighbours of a bar.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "asset",
                "option",
                "string",
                False,
                "Asset whose bars are projected (default: first).",
            ),
            argument(
                "bar",
                "option",
                "integer",
                False,
                "Point index whose neighbours are returned (default: last).",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.portfolio",
        "aq run portfolio <path> --run ID [--points 40..400] [--project ID] [--json]",
        "Project one verified Portfolio Run into bounded performance, position, signal, attribution, target-translation robustness, executed-book risk, and OHLCV liquidity-capacity diagnostics.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "points",
                "option",
                "integer",
                False,
                "Maximum sampled full-history path points.",
                default=180,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.report",
        "aq run report <path> --run ID [--split S] [--page N] [--page-size 1..500] [--episodes-csv FILE] [--points 40..400] [--project ID] [--json]",
        "Reconciled strategy report for one verified Portfolio Run.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "split",
                "option",
                "string",
                False,
                "Restrict tables to one split.",
                choices=["train", "validation", "test"],
            ),
            argument(
                "page", "option", "integer", False, "Episode list page.", default=1
            ),
            argument(
                "page-size",
                "option",
                "integer",
                False,
                "Episodes per page.",
                default=50,
            ),
            argument(
                "episodes-csv",
                "option",
                "string",
                False,
                "Write verified episode rows to a new CSV.",
            ),
            argument(
                "points",
                "option",
                "integer",
                False,
                "Maximum sampled curve points.",
                default=180,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.book-risk",
        "aq run book-risk <path> --run ID [--points 20..400] [--project ID] [--json]",
        "Project one verified reported-book Run into covariance crowding, "
        "component-risk, pair-correlation, standardized reduction, "
        "caller-supplied complete-book comparison, caller-bounded "
        "target-position sizing, and rolling-path evidence.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "points",
                "option",
                "integer",
                False,
                "Maximum sampled rolling book-risk path points.",
                default=80,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.event-study",
        "aq run event-study <path> --run ID [--project ID] [--json]",
        "Project one verified fixed price-event Run into exact timing, "
        "event populations, unconditional and matched references, overlap, "
        "uncertainty, and no-trading conclusion evidence.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.book-path-stress",
        "aq run book-path-stress <path> --run ID [--project ID] [--json]",
        "Project one verified reported-book Path Stress Run into every "
        "complete fixed-unit window, worst non-overlapping episodes, exact "
        "holding contribution, and historical-only authority evidence.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.allocation",
        "aq run allocation <path> --run ID [--points 40..400] [--project ID] [--json]",
        "Project one verified portfolio-native Allocation Run into same-clock "
        "candidate/reference performance, split ERC construction fidelity, "
        "component-risk, constraint, implementation, and current target "
        "evidence.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "points",
                "option",
                "integer",
                False,
                "Maximum sampled full-history allocation path points.",
                default=180,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "run.rl",
        "aq run rl <path> --run ID [--points 40..400] [--project ID] [--json]",
        "Project one verified governed RL Run into bounded baseline, fold/seed, training, action, implementation, and executed-book risk evidence.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            RUN_ARGUMENT,
            argument(
                "points",
                "option",
                "integer",
                False,
                "Maximum sampled immutable action-ledger points.",
                default=180,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "session.start",
        "aq session start <path> --study ID [--request FILE] [--project ID] [--confirm-trial] [--json]",
        "Preflight a fresh first candidate when declared, establish or reuse its successful baseline, create a resumable worktree, and optionally bind one delegated Research Request.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            STUDY_ARGUMENT,
            argument(
                "request",
                "option",
                "string",
                False,
                "Strict research-request JSON supplied by OpenAlice or a local caller.",
            ),
            CONFIRM_TRIAL_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "session.list",
        "aq session list <path> [--project ID] [--json]",
        "List Project-local governed research Sessions.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "session.show",
        "aq session show <path> --session ID [--project ID] [--json]",
        "Inspect a Session Agent brief, authority, candidate, leader, history, "
        "and verified test-exposure state without inferring whether visible "
        "test evidence guided an edit.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, SESSION_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "session.check",
        "aq session check <path> --session ID [--project ID] [--json]",
        "Run one fixed bounded preflight and publish immutable non-selection evidence for the exact candidate.",
        "creates-artifact",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, SESSION_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "session.compare",
        "aq session compare <path> --session ID [--trials 1..100] [--project ID] [--json]",
        "Compare a bounded verified Session baseline, candidates, and leader across professional metric layers.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            SESSION_ARGUMENT,
            argument(
                "trials",
                "option",
                "integer",
                False,
                "Maximum candidate trials; baseline and current leader stay anchored.",
                default=24,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "session.promote",
        "aq session promote <path> --session ID [--report ID] [--project ID] [--json]",
        "Hash-check and promote the exact current KEEP into an unchanged Project base, then terminally close the Session as promoted; delegated work requires a current immutable Report.",
        "mutates-project",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            SESSION_ARGUMENT,
            argument(
                "report",
                "option",
                "string",
                False,
                "Exact current immutable Report required for delegated promotion.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "session.complete",
        "aq session complete <path> --session ID --report ID [--project ID] [--json]",
        "Terminally close one active delegated baseline-retaining Session with an exact verified current Report and no Project source mutation; not valid after KEEP promotion.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            SESSION_ARGUMENT,
            REPORT_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "experiment.evaluate",
        "aq experiment evaluate <path> --session ID --hypothesis TEXT [--project ID] [--confirm-trial] [--json]",
        "Evaluate the current worktree candidate and publish KEEP, REVERT, or CRASH evidence.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            SESSION_ARGUMENT,
            argument(
                "hypothesis",
                "option",
                "string",
                True,
                "Falsifiable description of the candidate change.",
            ),
            CONFIRM_TRIAL_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "experiment.list",
        "aq experiment list <path> --session ID [--project ID] [--json]",
        "List immutable Experiment history for one Session.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, SESSION_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "experiment.show",
        "aq experiment show <path> --session ID --experiment ID [--project ID] [--json]",
        "Verify and inspect one immutable Experiment, source change set, and candidate Run.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            SESSION_ARGUMENT,
            EXPERIMENT_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "research.run",
        "aq research run <path> --session ID (--agent-command SHELL | --local-plan FILE) [budgets] [--project ID] [--confirm-trial] [--json]",
        "Run a bounded shell or local-model Researcher against a governed Session and publish immutable Campaign evidence.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            SESSION_ARGUMENT,
            argument(
                "agent-command",
                "option",
                "string",
                False,
                "Explicit host shell command receiving a turn brief on stdin.",
            ),
            argument(
                "local-plan",
                "option",
                "string",
                False,
                "Local model and approved JSON presets. Supply this or agent-command.",
            ),
            argument(
                "max-turns",
                "option",
                "integer",
                False,
                "Maximum Researcher turns.",
                default=5,
            ),
            argument(
                "max-wall-seconds",
                "option",
                "integer",
                False,
                "Aggregate Campaign wall-clock budget.",
                default=900,
            ),
            argument(
                "turn-timeout-seconds",
                "option",
                "integer",
                False,
                "Maximum duration of one Researcher command.",
                default=300,
            ),
            argument(
                "confirm-trial",
                "option",
                "boolean",
                False,
                "Acknowledge cross-Project repetition (needed only when the family has trials from other Projects); the desk budget must have --max-turns trials remaining.",
                default=False,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "research.extract",
        "aq research extract <excerpt> --model NAME:TAG --output FILE [--json]",
        "Extract quote-checked research candidates from UTF-8 text with a local model.",
        "creates-artifact",
        [
            argument("excerpt", "positional", "string", True, "UTF-8 excerpt file."),
            argument(
                "model", "option", "string", True, "Installed local Ollama name:tag."
            ),
            argument("output", "option", "string", True, "New receipt JSON file."),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "research.list",
        "aq research list <path> --session ID [--project ID] [--json]",
        "List verified immutable Researcher Campaigns in one Session.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, SESSION_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "research.show",
        "aq research show <path> --session ID --campaign ID [--project ID] [--json]",
        "Verify and inspect one immutable Campaign and its turn evidence.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            SESSION_ARGUMENT,
            CAMPAIGN_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "report.draft",
        "aq report draft <path> (--session ID | --study ID --run ID) [--output FILE] [--project ID] [--json]",
        "Write one new confined schema-valid authoring draft with the exact leader Run and declared artifact references; draft state and reserved placeholders block publication.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "session",
                "option",
                "string",
                False,
                "Delegated active Session anchor; mutually exclusive with --study/--run.",
            ),
            argument(
                "study",
                "option",
                "string",
                False,
                "Study id for a Session-free reportable Run anchor; requires --run.",
            ),
            argument(
                "run",
                "option",
                "string",
                False,
                "Current reportable Run id; requires --study.",
            ),
            argument(
                "output",
                "option",
                "string",
                False,
                "New confined Project-relative path; defaults to report-analysis.json and never overwrites.",
                default="report-analysis.json",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "report.publish",
        "aq report publish <path> (--session ID | --study ID --run ID) --analysis FILE [--corrects REPORT --correction-review REVIEW_OR_PATH --correction-reason TEXT] [--project ID] [--json]",
        "Publish immutable analysis over either a delegated Session evidence prefix, one successful current request-bound Study Run, or one current scientific-limit Run; Run-bound Reports may extend one verified linear correction lineage.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "session",
                "option",
                "string",
                False,
                "Delegated editable Session anchor; mutually exclusive with --study/--run.",
            ),
            argument(
                "study",
                "option",
                "string",
                False,
                "Study id for a Session-free Run anchor; requires --run.",
            ),
            argument(
                "run",
                "option",
                "string",
                False,
                "Successful current Run id for a Session-free anchor; requires --study.",
            ),
            argument(
                "analysis",
                "option",
                "string",
                True,
                (
                    "Strict report-analysis JSON; every recommendation "
                    "requires action, rationale, conditions, and evidenceRefs. "
                    "The public schema includes one complete copyable example. "
                    "Run artifactPath is null or an exact "
                    "result.artifacts[].path such as "
                    "artifacts/factor-report.json; Experiment/Campaign "
                    "artifactPath is null."
                ),
            ),
            argument(
                "corrects",
                "option",
                "string",
                False,
                "Current terminal Run-bound Report corrected by this publication.",
            ),
            argument(
                "correction-review",
                "option",
                "string",
                False,
                "Attached Review id or detached Review package path that targets --corrects.",
            ),
            argument(
                "correction-reason",
                "option",
                "string",
                False,
                "Concise durable reason frozen into the correction lineage.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "report.list",
        "aq report list <path> [--session ID | --study ID] [--project ID] [--json]",
        "List verified immutable Project-owned Run Reports, optionally filtered by Study, or Reports in one Session.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "session", "option", "string", False, "Session-bound Report scope."
            ),
            argument(
                "study", "option", "string", False, "Run-bound Report Study filter."
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "report.show",
        "aq report show <path> [--session ID] --report ID [--project ID] [--json]",
        "Verify one immutable Research Report; omit --session for a Project-owned Run anchor.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "session",
                "option",
                "string",
                False,
                "Owning Session for a Session-bound Report.",
            ),
            REPORT_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "review.publish",
        "aq review publish <path> --report ID [--session ID] --analysis FILE [--output DIR] [--project ID] [--json]",
        "Publish an immutable independent evidence classification over one completed Report and anchor Run; --output creates a detached package without mutating the reviewed Workspace.",
        "creates-artifact",
        [
            REVIEW_PUBLISH_PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "session",
                "option",
                "string",
                False,
                "Owning Session when the target Report is Session-bound.",
            ),
            REPORT_ARGUMENT,
            argument(
                "analysis",
                "option",
                "string",
                True,
                "Strict review-analysis JSON using verified, declared, observed-unbound, and unverified claim classes.",
            ),
            argument(
                "output",
                "option",
                "string",
                False,
                "External parent directory for a detached Review package; omit to attach under Project reviews/.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "review.list",
        "aq review list <path> [--report ID] [--project ID] [--json]",
        "List and verify attached immutable Independent Reviews, optionally filtered by target Report.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "report", "option", "string", False, "Exact target Report id filter."
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "review.show",
        "aq review show <path> [--review ID] [--project ID] [--json]",
        "Verify an attached Independent Review by id or a direct detached Review package when --review is omitted.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, REVIEW_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "dossier.status",
        "aq dossier status <path> [--project ID] [--json]",
        "Verify Project intake and current lane Report readiness for one cross-lane Research Dossier.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "dossier.publish",
        "aq dossier publish <path> --analysis FILE [--project ID] [--json]",
        "Publish immutable JSON and Markdown synthesis over verified current Factor, Portfolio, and optional RL Reports.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "analysis",
                "option",
                "string",
                True,
                "Strict Dossier analysis with lane Report/finding references.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "dossier.list",
        "aq dossier list <path> [--project ID] [--json]",
        "List verified immutable Project-level Research Dossiers.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "dossier.show",
        "aq dossier show <path> --dossier ID [--project ID] [--json]",
        "Verify and inspect one immutable cross-lane Research Dossier.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            DOSSIER_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "holdout.create-target",
        "aq holdout create-target <source> <workspace-dir> <project-id> "
        "--dossier ID --dataset FILE [--source-project ID] [--name NAME] "
        "[--json]",
        "Atomically create and bind a strictly later target using the source "
        "Dossier's canonical request, frozen leaders, and lane-aware history "
        "floor: Factor 120, included Portfolio 180, included RL 240 rows, "
        "plus primary-horizon validation capacity.",
        "creates-artifact",
        [
            argument(
                "source",
                "positional",
                "string",
                True,
                "Source Project or Workspace path.",
            ),
            argument(
                "workspace-dir",
                "positional",
                "string",
                True,
                "Workspace that will own the new frozen target Project.",
            ),
            argument(
                "project-id",
                "positional",
                "string",
                True,
                "New lowercase kebab-case target Project id.",
            ),
            argument(
                "source-project",
                "option",
                "string",
                False,
                "Source Workspace Project id; required when the source "
                "Workspace contains multiple Projects.",
            ),
            DOSSIER_ARGUMENT,
            argument(
                "dataset",
                "option",
                "string",
                True,
                "Strictly later OHLCV dataset-package manifest JSON.",
            ),
            argument(
                "name",
                "option",
                "string",
                False,
                "Target Project display name.",
                default="Source name plus External Holdout",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "holdout.bind",
        "aq holdout bind <source> <target> --dossier ID [--source-project ID] [--target-project ID] [--json]",
        "Freeze one current Dossier's exact leader sources into a fresh strictly later compatible Project.",
        "mutates-project",
        [
            argument(
                "source",
                "positional",
                "string",
                True,
                "Source Project or Workspace path.",
            ),
            argument(
                "target",
                "positional",
                "string",
                True,
                "Fresh target Project or Workspace path.",
            ),
            argument(
                "source-project",
                "option",
                "string",
                False,
                "Source Workspace Project id; required when the source "
                "Workspace contains multiple Projects.",
            ),
            argument(
                "target-project",
                "option",
                "string",
                False,
                "Target Workspace Project id; required when the target "
                "Workspace contains multiple Projects.",
            ),
            DOSSIER_ARGUMENT,
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "holdout.status",
        "aq holdout status <path> [--project ID] [--json]",
        "Verify frozen binding, later-period identity, one-shot state, and authority.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "holdout.run",
        "aq holdout run <path> [--project ID] [--json]",
        "Execute or resume the exact bound external-period lane set and publish one immutable result.",
        "creates-artifact",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "holdout.assess",
        "aq holdout assess <path> --analysis FILE [--project ID] [--json]",
        "Publish one immutable Agent-authored interpretation over the verified "
        "source-versus-later evidence without creating a Core pass threshold.",
        "creates-artifact",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "analysis",
                "option",
                "string",
                True,
                "Strict lane-specific Holdout Assessment analysis JSON.",
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "holdout.show",
        "aq holdout show <path> [--project ID] [--json]",
        "Verify the immutable frozen result, bounded evidence, and optional Assessment.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "studio.snapshot",
        "aq studio snapshot <path> [--project ID] [--json]",
        "Build one versioned read-only Workspace or Project observation through verified Core loaders.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "studio.serve",
        "aq studio serve <path> [--project ID] [--host HOST] [--port PORT] [--no-open] [--allow-actions]",
        "Serve the packaged local read-only quant research workbench until interrupted; with --allow-actions (loopback only) it can also start the allowlisted aq experiment evaluate command.",
        "long-running-server",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "host",
                "option",
                "string",
                False,
                "Local bind address; non-loopback binding is an explicit operator choice.",
                default="127.0.0.1",
            ),
            argument(
                "port",
                "option",
                "integer",
                False,
                "Local HTTP port.",
                default=8765,
            ),
            argument(
                "no-open",
                "option",
                "boolean",
                False,
                "Do not open the default browser.",
                default=False,
            ),
            argument(
                "allow-actions",
                "option",
                "boolean",
                False,
                "Enable the opt-in local action layer (token, Host and Origin checks, audit log); refused with a non-loopback host. Default off keeps Studio read-only.",
                default=False,
            ),
        ],
        supports_json=False,
    ),
    descriptor(
        "family.list",
        "aq family list <workspace> [--json]",
        "List every desk-level trial family with its question, desk-wide trial count and member Project Studies.",
        "read-only",
        [
            argument("workspace", "positional", "string", True, "Workspace directory."),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "family.show",
        "aq family show <path> [--project ID] [--json]",
        "Show each editable Study's trial family, desk-wide count, possible related families and trial-gate budget state.",
        "read-only",
        [PATH_ARGUMENT, PROJECT_ARGUMENT, JSON_ARGUMENT],
    ),
    descriptor(
        "family.declare",
        "aq family declare <path> --study ID (--same-family FAMILY_ID | --new-hypothesis) [--project ID] [--json]",
        "Record the caller-owned answer for a possible related trial family; append-only and never defaulted.",
        "mutates-workspace",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            STUDY_ARGUMENT,
            argument(
                "same-family",
                "option",
                "string",
                False,
                "Exact existing family id this Study repeats.",
            ),
            argument(
                "new-hypothesis",
                "option",
                "boolean",
                False,
                "Declare a genuinely new hypothesis.",
                default=False,
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "handoff",
        "aq handoff <path> (--run ID | --report ID | --dossier ID) --valid-from DATE --valid-until DATE --review-date DATE [--assumption TEXT] [--unsupported-claim TEXT] [--external-holdout-digest SHA256 --external-holdout-status STATUS] [--project ID] [--json]",
        "Write the versioned handoff.json (Judge-backed verdicts, evidence ids, split distinction, desk trial family, barIds, caller-owned validity, tradingAuthority none) into the primary deliverable directory.",
        "mutates-project",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument("run", "option", "string", False, "Immutable Run id."),
            argument("report", "option", "string", False, "Session or Run Report id."),
            argument("dossier", "option", "string", False, "Dossier id."),
            argument(
                "valid-from",
                "option",
                "string",
                False,
                "Caller-owned first valid date; required, never defaulted.",
            ),
            argument(
                "valid-until",
                "option",
                "string",
                False,
                "Caller-owned last valid date; required, never defaulted.",
            ),
            argument(
                "review-date",
                "option",
                "string",
                False,
                "Caller-owned review date; required, never defaulted.",
            ),
            argument("assumption", "option", "string", False, "Repeatable assumption."),
            argument(
                "unsupported-claim",
                "option",
                "string",
                False,
                "Repeatable unsupported claim.",
            ),
            argument(
                "external-holdout-digest",
                "option",
                "string",
                False,
                "SHA-256 of the host-held external holdout.",
            ),
            argument(
                "external-holdout-status",
                "option",
                "string",
                False,
                "Host audit status.",
                choices=["pending", "passed", "failed", "inconclusive"],
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "analogs",
        "aq analogs <path> --start TIME --end TIME [--run ID] [--asset A] [--k 1..50] [--forward-bars 1..1000] [--distance znorm-euclidean|lorentzian] [--project ID] [--json]",
        "Earlier non-overlapping windows most similar to a selection, with forward-path median, IQR and hit rate.",
        "read-only",
        [
            PATH_ARGUMENT,
            PROJECT_ARGUMENT,
            argument(
                "start",
                "option",
                "string",
                True,
                "Selection start timestamp (ISO-8601).",
            ),
            argument(
                "end", "option", "string", True, "Selection end timestamp (ISO-8601)."
            ),
            argument(
                "run",
                "option",
                "string",
                False,
                "Immutable Run id whose frozen bars are searched (default: Project dataset snapshot).",
            ),
            argument(
                "asset", "option", "string", False, "Asset to search (default: first)."
            ),
            argument("k", "option", "integer", False, "Number of matches.", default=10),
            argument(
                "forward-bars",
                "option",
                "integer",
                False,
                "Forward bars summarized after each match.",
                default=24,
            ),
            argument(
                "distance",
                "option",
                "string",
                False,
                "Distance on z-normalized close windows.",
                default="znorm-euclidean",
                choices=["lorentzian", "znorm-euclidean"],
            ),
            JSON_ARGUMENT,
        ],
    ),
    descriptor(
        "rck.budget",
        "aq rck budget --alpha A --beta B [--loss FRACTION ...] [--json]",
        "Risk-constrained Kelly risk budget: lambda = ln(beta)/ln(alpha) and the bound (1-loss)^lambda on Prob(min W/W0 < 1-loss). Calculation only; loss is from initial wealth, not peak drawdown; the bound assumes IID returns; no trading authority.",
        "read-only",
        [*RCK_BUDGET_ARGUMENTS, JSON_ARGUMENT],
    ),
    descriptor(
        "rck.solve",
        "aq rck solve --scenarios CSV --alpha A --beta B [--loss FRACTION ...] [--periods N] [--paths N] [--seed N] [--json]",
        "Long-only Kelly and risk-constrained Kelly weights over a caller-supplied scenario table plus cash, with a seeded IID path simulation. No Run, no trial count, no trading authority; an exact optimum does not make the scenarios right.",
        "read-only",
        [
            argument(
                "scenarios",
                "option",
                "string",
                True,
                "CSV with one column per asset of simple period returns and an optional probability column; cash is added with zero return.",
            ),
            *RCK_BUDGET_ARGUMENTS,
            argument(
                "periods",
                "option",
                "integer",
                False,
                "Periods per simulated path.",
                default=100,
            ),
            argument(
                "paths", "option", "integer", False, "Simulated paths.", default=10000
            ),
            argument("seed", "option", "integer", False, "Simulation seed.", default=0),
            JSON_ARGUMENT,
        ],
    ),
]


def capability_for(command_id: str) -> dict[str, Any] | None:
    return next((item for item in CLI_COMMANDS if item["id"] == command_id), None)


def _purpose(description: str) -> str:
    """First sentence of a description, bounded to one short line."""
    sentence = description.split(". ")[0].rstrip(".")
    return sentence if len(sentence) <= 72 else sentence[:69].rstrip() + "..."


def capabilities_summary() -> list[dict[str, Any]]:
    """One compact row per command; full schemas stay behind `capabilities ID`."""
    rows: list[dict[str, Any]] = []
    for item in CLI_COMMANDS:
        row: dict[str, Any] = {
            "id": item["id"],
            "purpose": _purpose(item["description"]),
            "effect": item["effect"],
        }
        required = [a["name"] for a in item["arguments"] if a["required"]]
        if required:
            row["required"] = " ".join(required)
        rows.append(row)
    return rows
