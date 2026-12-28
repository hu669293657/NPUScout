# NPUScout

Local troubleshooting and performance analysis for Ascend workloads. Seven specialist skills cover failure logs, environment snapshots, single and multi-device profiles, comparisons, host performance and iBMC logs.

Give the ZIP to a local agent and ask it to install the project. Agents should follow [AGENTS.md](AGENTS.md). For a standalone test, extract the archive and run `node install.js --verify` with Node.js 24+ and Python 3 (3.11+ recommended). Open the HTML file listed under demo. This synthetic example requires no model.

Run `node install.js --codex` to register the user-level MCP server in Codex. For other clients use the generated configuration in config_dir. Refresh the client and call insight_skills. The host model interprets results and may send data off-device. Reports and cases remain sensitive. This build is for private evaluation pending a distribution review.
