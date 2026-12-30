[Tiếng Việt](../../docs/README.md) · **English**

# Pumo documentation

[Try the API in the lab](guides/lab.md) · [HTTP contracts](guides/api-contract-guide.md) · [Documentation audit scope](audit.md)

## From requirement to evidence

```mermaid
flowchart LR
  A["Proposal"] --> B["Requirements"]
  B --> C["Use case"] --> D["Design"]
  D --> E["Test case"] --> F["Evidence"]
  B -.-> G["Traceability matrix"]
  F -.-> G
```

To look up a feature, open [the traceability matrix](../../docs/traceability/requirements-traceability-matrix.md), find the FR code and follow the links to use case, design and test case. Dated figures in reports and AI logs are historical records.

## Documentation by topic

- [Project Proposal](../../docs/template0-proposal/README.md).
- [Requirements Analysis](../../docs/template1-analysis/README.md).
- [Software Design](../../docs/template2-design/README.md).
- [Software Testing](../../docs/template3-testing/README.md).
- [Pumi Agent guide](guides/pumi-agent-guide.md).
- [Module reference](guides/modules-reference.md).
- [Handbook](guides/README.md).
- [AI Usage](ai-logs/README.md).
- [Traceability](../../docs/traceability/README.md).

The submitted reports, traceability records and individual AI logs are preserved in Vietnamese. Follow the links above to read the originals.
