# Repository guidance

Read README.md before changing project scope. This project supports internal
experiments with airline operations demos and AI and agent workflows.

For implementation, review or ticket closure, read docs/agents/execution-workflow.md.
Run repository commands through scripts/agent-env.sh to select the pinned tools.

For UI changes, follow the Storybook workflow in
docs/development/ui-platform-controls.md. Inspect the catalog before building UI.
Reuse owned controls and update affected stories in the same change.

Before designing a workflow, read the relevant capture in context/source-captures/.
Check screenshots when text omits image content. Distinguish source claims,
design assumptions, and confirmed requirements.

Text references use generic demo names. Keep screenshots unchanged and local.
Use synthetic passenger records in demos. Keep interpretations in docs/.

Worldstream integration remains undecided. Read docs/research/ before proposing
its role. Record that decision before adding a kernel dependency.

Use short sentences, active voice, and consistent technical names.
