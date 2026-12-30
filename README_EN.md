# NPUScout

Version 1.5.0 adds a hypothesis ledger, targeted rechecks, cross-specialty causal chains and opt-in local L2/L3 case matching. Past cases guide task selection. Confirmation requires evidence from the current investigation. Run `npm run demo:expert` for a two-round synthetic replay. See the [protocol guide](docs/expert.md).

As of 1.4.0, claim each task before running it and submit with its lease ID. Independent tasks can share the same skill. See [scheduling and recovery](docs/scheduler.md). As in 1.3.0, the host creates a fresh specialist agent for each new profiling task. The lead agent checks evidence, submits results and writes the final review. Hosts without delegation support must record the fallback reason. See the [host contract](docs/delegation.md).

From version 1.2.0, run `node update.js --check --codex` to compare the configured installation with the official GitHub default branch. Run `node update.js --codex` to update, `node install.js --upgrade --codex` to use a local package, or `node update.js --rollback --codex` to switch back while retaining current case data. Backups are stored beside the client configuration. Reload the client after switching.

Local troubleshooting and performance analysis for Ascend workloads. Seven specialist skills cover failure logs, environment snapshots, single and multi-device profiles, comparisons, host performance and iBMC logs.

Give the ZIP to a local agent and ask it to install the project. Agents should follow [AGENTS.md](AGENTS.md). For a standalone test, extract the archive and run `node install.js --verify` with Node.js 24+ and Python 3 (3.11+ recommended). Open the HTML file listed under demo. This synthetic example requires no model.

Run `node install.js --codex` to register the user-level MCP server in Codex. For other clients use the generated configuration in config_dir. Refresh the client and call insight_skills. The host model interprets results and may send data off-device. Reports and cases remain sensitive. This build is for private evaluation pending a distribution review.
