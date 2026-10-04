# Airline Ops Lab

An internal platform for airline operations capability demos and experiments
with AI and agent workflows. Use this project to test employee tasks and
operational features in a simulation before implementation in the real tools.

The initial project contains anonymized source context and earlier research.
Application implementation, technology choices, and the role of the Worldstream
kernel remain open.

## Source context

| Source | Scope | Read first |
| --- | --- | --- |
| Airline operations notebook | 15 pages of application and domain notes | [Notebook text](context/source-captures/notebook-2026-10-04/all-pages.txt) |
| Knowledge transfer document | 85 pages of airport workflows and technical architecture | [Document text](context/source-captures/knowledge-transfer-2026-10-04/all-pages.txt) |
| Lounge overview and walkthrough | 39 slides of lounge workflows and API examples | [Slide text](context/source-captures/lounge-walkthrough-2026-10-04/all-slides.txt) |

The text, filenames, and metadata use generic demo names. Original source URLs
are removed. API examples use `airline-ops-lab.invalid` as a placeholder host.
They describe reference interfaces, not working integrations.

Read each capture's START-HERE.txt and manifest.json for its file layout and
capture limitations. Some words occur only in images. Consult the screenshots
when the text is incomplete.

Screenshots retain their original pixels and are excluded from Git. Use
synthetic passenger records in demos. Validate source rules and integration
assumptions before adopting them as application requirements.

## Existing exploration

- [Airline passenger operations](docs/research/airline-agent-use-cases.md)
- [Flight operations data generators](docs/research/flight-operations-data-generators.md)

These notes contain earlier proposals and research. They do not select a stack
or approve kernel integration. Worldstream references use the source commit
recorded in [migration provenance](context/migration.json).

## Next decisions

Select the first employee task to demonstrate. Define the simulated systems,
permitted actions, expected outcome, and failure cases. Then decide whether the
Worldstream kernel supports those requirements.
